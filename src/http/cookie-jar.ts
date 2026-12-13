import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  expires: number | null;
  secure: boolean;
  httpOnly: boolean;
}

interface SetCookieHeaders {
  getSetCookie?: () => string[];
}

/**
 * Минимальный cookie-jar для API meshok.net.
 * Сохраняется на диск, чтобы сессия переживала рестарт сервера.
 */
export class CookieJar {
  private readonly cookies = new Map<string, StoredCookie>();
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(private readonly filePath: string | null = null) {
    this.load();
  }

  get size(): number {
    return this.cookies.size;
  }

  /** Разбирает Set-Cookie ответа и обновляет хранилище. */
  setFromResponse(headers: SetCookieHeaders, requestUrl: string): void {
    const raw = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    if (raw.length === 0) return;

    const url = new URL(requestUrl);
    let changed = false;

    for (const line of raw) {
      const parsed = this.parse(line, url.hostname);
      if (!parsed) continue;

      const key = `${parsed.domain}|${parsed.path}|${parsed.name}`;
      const expired = parsed.expires !== null && parsed.expires <= Date.now();
      if (expired) {
        changed = this.cookies.delete(key) || changed;
      } else {
        this.cookies.set(key, parsed);
        changed = true;
      }
    }

    if (changed) this.schedulePersist();
  }

  /** Заголовок Cookie для указанного URL. */
  headerFor(url: string): string {
    const host = new URL(url).hostname;
    const now = Date.now();
    const parts: string[] = [];

    for (const cookie of this.cookies.values()) {
      if (cookie.expires !== null && cookie.expires <= now) continue;
      if (!this.matchesHost(host, cookie)) continue;
      parts.push(`${cookie.name}=${cookie.value}`);
    }
    return parts.join('; ');
  }

  /**
   * Импортирует cookies из строки `name=value; name2=value2`, скопированной
   * из браузера. Домен берётся из URL (host-only + поддомены).
   */
  importHeader(header: string, url: string): number {
    const host = new URL(url).hostname;
    let imported = 0;

    for (const part of header.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;

      const name = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!name || /[\s]/.test(name)) continue;

      this.cookies.set(`${host}|/|${name}`, {
        name,
        value,
        domain: host,
        hostOnly: false,
        path: '/',
        expires: null,
        secure: true,
        httpOnly: true,
      });
      imported += 1;
    }

    if (imported > 0) this.schedulePersist();
    return imported;
  }

  /** Принудительный сброс на диск (вызывать при остановке приложения). */
  flush(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persist();
  }

  clear(): void {
    this.cookies.clear();
    this.flush();
  }

  private matchesHost(host: string, cookie: StoredCookie): boolean {
    if (cookie.hostOnly) return host === cookie.domain;
    return host === cookie.domain || host.endsWith(`.${cookie.domain}`);
  }

  private parse(line: string, defaultHost: string): StoredCookie | null {
    const segments = line.split(';');
    const first = segments.shift()?.trim();
    if (!first) return null;

    const eq = first.indexOf('=');
    if (eq <= 0) return null;

    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) return null;

    let domain = defaultHost;
    let hostOnly = true;
    let path = '/';
    let expires: number | null = null;
    let secure = false;
    let httpOnly = false;

    for (const segment of segments) {
      const [attrRaw, ...rest] = segment.split('=');
      const attr = attrRaw?.trim().toLowerCase();
      const attrValue = rest.join('=').trim();

      switch (attr) {
        case 'domain':
          if (attrValue) {
            domain = attrValue.replace(/^\./, '').toLowerCase();
            hostOnly = false;
          }
          break;
        case 'path':
          if (attrValue.startsWith('/')) path = attrValue;
          break;
        case 'expires': {
          const parsed = Date.parse(attrValue);
          if (!Number.isNaN(parsed)) expires = parsed;
          break;
        }
        case 'max-age': {
          const seconds = Number.parseInt(attrValue, 10);
          if (Number.isFinite(seconds)) expires = Date.now() + seconds * 1000;
          break;
        }
        case 'secure':
          secure = true;
          break;
        case 'httponly':
          httpOnly = true;
          break;
        default:
          break;
      }
    }

    return { name, value, domain, hostOnly, path, expires, secure, httpOnly };
  }

  private load(): void {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as StoredCookie[];
      for (const cookie of raw) {
        if (!cookie?.name || !cookie.domain) continue;
        this.cookies.set(`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie);
      }
    } catch {
      // Повреждённый файл — начинаем с пустых cookies.
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persist();
    }, 5_000);
    this.persistTimer.unref?.();
  }

  private persist(): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      writeFileSync(this.filePath, JSON.stringify([...this.cookies.values()], null, 2), {
        mode: 0o600,
      });
    } catch {
      // Не критично: cookies останутся в памяти.
    }
  }
}
