import type { Logger } from '../logger.js';
import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';
import { MESHOK } from '../site/meshok.js';
import { CookieJar } from './cookie-jar.js';
import { solvePow } from './pow.js';

export interface SiteConfig {
  version?: string;
  pow?: {
    isEnabled?: boolean;
    complexity?: number;
    salt?: string;
  };
  axios?: {
    baseURL?: string;
  };
}

interface CommandEnvelope<T> {
  correlationId?: string;
  result?: T;
  error?: {
    name?: string;
    message?: string;
    code?: number;
    httpCode?: number;
    info?: { code?: number };
    errors?: Array<{ message?: string; path?: string[] }>;
  };
}

export interface LotInfo {
  id: number;
  title: string;
  type: string;
  status: number;
  availability: number;
  currency: string;
  endDate: string | null;
  beginDate: string | null;
  price: number;
  normalizedPrice: number | null;
  startPrice: number;
  strikePrice: number;
  bidsCount: number;
  isAntisniperEnabled: boolean;
  isEndDateExtended: boolean;
  minRating: number;
  banned: boolean;
  blocked: boolean;
  delisted: boolean;
  seller?: { id?: number; nick?: string };
}

export class MeshokApiError extends Error {
  constructor(
    message: string,
    readonly errorName: string,
    readonly httpStatus = 500,
    readonly commandType?: string,
    readonly code?: number,
    readonly info?: { code?: number },
  ) {
    super(message);
    this.name = 'MeshokApiError';
  }
}

export interface MeshokApiOptions {
  baseUrl: string;
  userAgent: string;
  cookiePath: string;
  timeoutMs: number;
  proxyUrl?: string | null;
  logger: Logger;
}

const CONFIG_PATTERN = /<script type="application\/json" id="__CONFIG__">([\s\S]*?)<\/script>/;

/** Общий минимум, который нужен от Response (глобальный fetch и undici). */
interface HttpResponse {
  status: number;
  headers: { getSetCookie?: () => string[] };
  text(): Promise<string>;
  json(): Promise<unknown>;
}

/**
 * Клиент внутреннего JSON-API meshok.net (POST /api/command/<type>).
 * Работает по обычному HTTP: Cloudflare не требует браузерной проверки,
 * поэтому это основной способ чтения лотов и ставок.
 */
export class MeshokApi {
  private readonly config: MeshokApiOptions;
  private siteConfig: SiteConfig | null = null;
  private authorizationFlag = false;
  private readonly dispatcher: Dispatcher | null;

  readonly cookies: CookieJar;

  constructor(options: MeshokApiOptions) {
    this.config = options;
    this.cookies = new CookieJar(options.cookiePath);
    this.dispatcher = options.proxyUrl ? new ProxyAgent(options.proxyUrl) : null;
  }

  get isProbablyAuthorized(): boolean {
    return this.authorizationFlag;
  }

  async getSiteConfig(force = false): Promise<SiteConfig> {
    if (this.siteConfig && !force) return this.siteConfig;

    const response = await this.request(`${this.config.baseUrl}/`, { method: 'GET', json: false });
    const html = await response.text();
    if (looksLikeChallenge(html, response.status)) {
      throw new MeshokApiError(
        'Cloudflare требует проверку для IP сервера. Укажите MESHOK_PROXY_URL (HTTP/HTTPS-прокси с чистым IP) или запустите снайпер с другого IP.',
        'BotChallenge',
        403,
      );
    }

    const match = CONFIG_PATTERN.exec(html);
    if (!match?.[1]) {
      throw new MeshokApiError(
        'Не удалось найти конфигурацию сайта (__CONFIG__)',
        'ConfigNotFound',
        502,
      );
    }

    this.siteConfig = JSON.parse(match[1]) as SiteConfig;
    return this.siteConfig;
  }

  async login(email: string, password: string): Promise<void> {
    const site = await this.getSiteConfig();
    let pow = '';

    if (site.pow?.isEnabled) {
      const complexity = site.pow.complexity ?? 0;
      const salt = site.pow.salt ?? '';
      if (complexity > 0) {
        const timecode = await this.timecode();
        pow = solvePow(email, timecode, { complexity, salt });
      }
    }

    await this.command(MESHOK.commands.login, { email, password, pow });
    this.authorizationFlag = true;
  }

  async getUser(): Promise<Record<string, unknown> | null> {
    try {
      return await this.command<Record<string, unknown>>(MESHOK.commands.getUser, {});
    } catch (error) {
      if (isAuthorizationError(error)) {
        this.authorizationFlag = false;
        return null;
      }
      throw error;
    }
  }

  async getLot(lotId: number | string): Promise<LotInfo> {
    const id = typeof lotId === 'number' ? lotId : Number.parseInt(lotId, 10);
    if (!Number.isInteger(id) || id <= 0) {
      throw new MeshokApiError(`Некорректный id лота: ${lotId}`, 'InvalidArgument', 400);
    }
    return this.command<LotInfo>(MESHOK.commands.getLot, { lotId: id });
  }

  async makeBid(itemId: number, bidRubles: number): Promise<unknown> {
    return this.command(MESHOK.commands.makeBid, { itemId, bid: bidRubles });
  }

  async timecode(): Promise<number> {
    const response = await this.request(MESHOK.urls.timecode(this.config.baseUrl), {
      method: 'GET',
      json: false,
    });
    const payload = (await response.json()) as { code?: number };
    if (typeof payload.code !== 'number') {
      throw new MeshokApiError('Некорректный ответ /timecode', 'InvalidTimecode', 502);
    }
    return payload.code;
  }

  async command<T = unknown>(type: string, payload: Record<string, unknown>): Promise<T> {
    const site = await this.getSiteConfig();
    const apiBase = site.axios?.baseURL ?? '/api';
    const url = MESHOK.urls.command(this.config.baseUrl, apiBase, type);

    const response = await this.request(url, {
      method: 'POST',
      body: JSON.stringify(payload),
      json: true,
    });

    const text = await response.text();
    if (looksLikeChallenge(text, response.status)) {
      throw new MeshokApiError(
        'Cloudflare требует проверку для IP сервера. Укажите MESHOK_PROXY_URL (HTTP/HTTPS-прокси с чистым IP) или запустите снайпер с другого IP.',
        'BotChallenge',
        403,
        type,
      );
    }

    let envelope: CommandEnvelope<T>;
    try {
      envelope = JSON.parse(text) as CommandEnvelope<T>;
    } catch {
      throw new MeshokApiError(
        `Ответ API не является JSON (${response.status}): ${text.slice(0, 200)}`,
        'InvalidResponse',
        502,
        type,
      );
    }

    if (envelope.error) {
      const details = envelope.error.errors
        ?.map((issue) => issue.message ?? issue.path?.join('.'))
        .filter(Boolean)
        .join('; ');
      const message = details
        ? `${envelope.error.message ?? 'Ошибка API'}: ${details}`
        : (envelope.error.message ?? 'Ошибка API');

      if (envelope.error.name === 'AuthorizationError') {
        this.authorizationFlag = false;
      }

      throw new MeshokApiError(
        message,
        envelope.error.name ?? 'UnknownError',
        envelope.error.httpCode ?? response.status,
        type,
        envelope.error.code,
        envelope.error.info,
      );
    }

    this.config.logger.debug(
      { type, correlationId: envelope.correlationId },
      'Команда API выполнена',
    );
    return envelope.result as T;
  }

  private async request(
    url: string,
    options: { method: 'GET' | 'POST'; body?: string; json: boolean },
  ): Promise<HttpResponse> {
    const headers: Record<string, string> = {
      'user-agent': this.config.userAgent,
      accept: options.json ? 'application/json' : 'text/html,application/xhtml+xml',
      'accept-language': 'ru-RU,ru;q=0.9',
    };
    if (options.json) headers['content-type'] = 'application/json';

    const cookieHeader = this.cookies.headerFor(url);
    if (cookieHeader) headers.cookie = cookieHeader;

    const base = {
      method: options.method,
      headers,
      body: options.body,
      redirect: 'follow' as const,
      signal: AbortSignal.timeout(this.config.timeoutMs),
    };

    // С прокси обязательно используем undici-fetch: глобальный fetch не принимает
    // dispatcher из другого экземпляра undici (UND_ERR_INVALID_ARG).
    const response: HttpResponse = this.dispatcher
      ? await undiciFetch(url, {
          ...base,
          dispatcher: this.dispatcher,
        } as unknown as Parameters<typeof undiciFetch>[1])
      : await fetch(url, base);

    this.cookies.setFromResponse(response.headers, url);
    return response;
  }
}

export function isAuthorizationError(error: unknown): boolean {
  return error instanceof MeshokApiError && error.errorName === 'AuthorizationError';
}

/**
 * Cloudflare-челлендж выглядит по-разному: русская страница проверки,
 * английская «Just a moment…», либо служебные маркеры challenge-platform.
 */
export function looksLikeChallenge(body: string, status?: number): boolean {
  if (body.includes('Выполнение проверки безопасности')) return true;
  if (body.includes('cf-mitigated')) return true;
  if (/<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(body)) return true;
  if (body.includes('cf-challenge') || body.includes('challenge-platform')) return true;
  if (body.includes('__cf_chl')) return true;
  return status === 403 && /cloudflare/i.test(body);
}
