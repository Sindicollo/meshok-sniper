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

    const response = await this.withRetry(() =>
      this.request(`${this.config.baseUrl}/`, { method: 'GET', json: false }),
    );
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
    try {
      await this.loginViaApi(email, password);
    } catch (error) {
      // API-вход требует reCAPTCHA-токен для «подозрительных» сессий (LoginError code 3).
      // Legacy-форма /profile.php умеет логинить без токена — используем её как фолбэк.
      if (isCaptchaLoginError(error)) {
        this.config.logger.warn('API-вход запросил CAPTCHA, пробуем legacy-форму /profile.php');
        await this.loginViaLegacyForm(email, password);
        return;
      }
      throw error;
    }
  }

  private async loginViaApi(email: string, password: string): Promise<void> {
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

  /**
   * Вход через старую форму профиля: обычный POST без reCAPTCHA.
   * Сессия (sup_ses) общая для сайта и внутреннего API.
   */
  private async loginViaLegacyForm(email: string, password: string): Promise<void> {
    // Сначала открываем форму: забираем cookies и точный набор hidden-полей.
    const page = await this.request(`${this.config.baseUrl}/profile.php`, {
      method: 'GET',
      json: false,
    });
    const formHtml = await page.text();
    if (looksLikeChallenge(formHtml, page.status)) {
      throw new MeshokApiError(
        'Cloudflare требует проверку для IP сервера. Укажите MESHOK_PROXY_URL с чистым IP.',
        'BotChallenge',
        403,
        MESHOK.commands.login,
      );
    }

    const hidden = extractAuthFormHiddenInputs(formHtml);
    if (hidden.size === 0) {
      // Формы нет — возможно, сессия уже активна.
      const user = await this.getUser().catch(() => null);
      if (user) {
        this.authorizationFlag = true;
        return;
      }
    }

    const body = new URLSearchParams(hidden);
    body.set('LOGIN', email);
    body.set('password', password);
    body.set('dremember', 'on');

    const response = await this.request(`${this.config.baseUrl}/profile.php`, {
      method: 'POST',
      body: body.toString(),
      json: false,
      contentType: 'application/x-www-form-urlencoded',
      referer: `${this.config.baseUrl}/profile.php`,
    });

    const html = await response.text();
    if (looksLikeChallenge(html, response.status)) {
      throw new MeshokApiError(
        'Cloudflare требует проверку для IP сервера. Укажите MESHOK_PROXY_URL с чистым IP.',
        'BotChallenge',
        403,
        MESHOK.commands.login,
      );
    }

    const user = await this.getUser().catch(() => null);
    if (!user) {
      throw new MeshokApiError(
        html.includes('капч') || html.toLowerCase().includes('captcha')
          ? 'Мешок требует CAPTCHA при входе'
          : 'Мешок не принял логин или пароль (проверьте e-mail и пароль)',
        html.includes('капч') || html.toLowerCase().includes('captcha')
          ? 'CaptchaRequired'
          : 'LoginError',
        401,
        MESHOK.commands.login,
      );
    }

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

  /**
   * Импортирует cookies, скопированные из браузера (где пользователь уже вошёл),
   * и проверяет сессию. Позволяет работать без пароля и без CAPTCHA.
   */
  async importSessionCookie(cookieHeader: string): Promise<Record<string, unknown> | null> {
    const imported = this.cookies.importHeader(cookieHeader, this.config.baseUrl);
    if (imported === 0) {
      throw new MeshokApiError('Пустой или некорректный cookie', 'InvalidArgument', 422);
    }

    const user = await this.getUser();
    this.authorizationFlag = user !== null;
    return user;
  }

  async getLot(lotId: number | string): Promise<LotInfo> {
    const id = typeof lotId === 'number' ? lotId : Number.parseInt(lotId, 10);
    if (!Number.isInteger(id) || id <= 0) {
      throw new MeshokApiError(`Некорректный id лота: ${lotId}`, 'InvalidArgument', 400);
    }
    return this.withRetry(() =>
      this.command<LotInfo>(MESHOK.commands.getLot, { lotId: id }),
    );
  }

  async makeBid(itemId: number, bidRubles: number): Promise<unknown> {
    return this.command(MESHOK.commands.makeBid, { itemId, bid: bidRubles });
  }

  /** Повторяет только идемпотентные операции при сетевых сбоях. */
  private async withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        const retryable = error instanceof MeshokApiError && error.errorName === 'NetworkError';
        if (!retryable || attempt === attempts - 1) throw error;
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
      }
    }

    throw lastError;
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
    options: {
      method: 'GET' | 'POST';
      body?: string;
      json: boolean;
      contentType?: string;
      referer?: string;
    },
  ): Promise<HttpResponse> {
    const headers: Record<string, string> = {
      'user-agent': this.config.userAgent,
      accept: options.json ? 'application/json' : 'text/html,application/xhtml+xml',
      'accept-language': 'ru-RU,ru;q=0.9',
      referer: options.referer ?? `${this.config.baseUrl}/`,
    };
    if (options.json) headers['content-type'] = 'application/json';
    else if (options.contentType) headers['content-type'] = options.contentType;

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
    let response: HttpResponse;
    try {
      response = this.dispatcher
        ? await undiciFetch(url, {
            ...base,
            dispatcher: this.dispatcher,
          } as unknown as Parameters<typeof undiciFetch>[1])
        : await fetch(url, base);
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new MeshokApiError('Таймаут запроса к meshok.net', 'TimeoutError', 504);
      }
      throw new MeshokApiError(
        `Сеть недоступна: ${error instanceof Error ? error.message : String(error)}`,
        'NetworkError',
        502,
      );
    }

    this.cookies.setFromResponse(response.headers, url);
    return response;
  }
}

export function isAuthorizationError(error: unknown): boolean {
  return error instanceof MeshokApiError && error.errorName === 'AuthorizationError';
}

/**
 * Достаёт hidden-поля формы входа (`#authForm`) со страницы /profile.php.
 * Собираем их из HTML, чтобы не зависеть от дрейфа разметки.
 */
export function extractAuthFormHiddenInputs(html: string): Map<string, string> {
  const result = new Map<string, string>();
  const start = html.indexOf('id="authForm"');
  if (start < 0) return result;

  const end = html.indexOf('</form>', start);
  const form = html.slice(start, end < 0 ? undefined : end);

  for (const match of form.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/type\s*=\s*["']?hidden/i.test(tag)) continue;

    const name = /\bname\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!name) continue;

    const value =
      /\bvalue\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ??
      /\bvalue\s*=\s*'([^']*)'/i.exec(tag)?.[1] ??
      /\bvalue\s*=\s*([^\s>]+)/i.exec(tag)?.[1] ??
      '';

    result.set(decodeHtmlEntities(name), decodeHtmlEntities(value));
  }

  return result;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** LoginError с кодом 3 означает «требуется CAPTCHA», а не неверный пароль. */
export function isCaptchaLoginError(error: unknown): boolean {
  return (
    error instanceof MeshokApiError &&
    error.errorName === 'LoginError' &&
    error.info?.code === 3
  );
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
