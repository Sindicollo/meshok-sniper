import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MeshokApi,
  MeshokApiError,
  extractAuthFormHiddenInputs,
} from '../../src/http/meshok-api.js';
import { createLogger } from '../../src/logger.js';

const BASE = 'https://meshok.test';

function htmlWithConfig(config: unknown): Response {
  const html = `<!doctype html><html><body><script type="application/json" id="__CONFIG__">${JSON.stringify(
    config,
  )}</script></body></html>`;
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
}

function jsonResponse(payload: unknown, status = 200, setCookies: string[] = []): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of setCookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(payload), { status, headers });
}

const dirs: string[] = [];

function makeApi(): MeshokApi {
  const dir = mkdtempSync(join(tmpdir(), 'meshok-api-'));
  dirs.push(dir);
  return new MeshokApi({
    baseUrl: BASE,
    userAgent: 'test-agent',
    cookiePath: join(dir, 'cookies.json'),
    timeoutMs: 5_000,
    logger: createLogger('silent'),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('MeshokApi', () => {
  it('читает лот через команду lots/get-lot-by-id', async () => {
    const fetchMock = vi.fn(async (url: string | URL, _init?: RequestInit) => {
      const href = String(url);
      if (href === `${BASE}/`) {
        return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
      }
      if (href.endsWith('/command/lots/get-lot-by-id')) {
        return jsonResponse({
          result: {
            id: 1,
            type: 'auction',
            price: 4593,
            bidsCount: 35,
            endDate: '2026-12-13T16:16:00.000Z',
          },
        });
      }
      throw new Error(`Неожиданный URL: ${href}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const lot = await makeApi().getLot(1);
    expect(lot.price).toBe(4593);
    expect(lot.endDate).toBe('2026-12-13T16:16:00.000Z');

    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ lotId: 1 });
  });

  it('сохраняет cookies от login и отправляет их дальше', async () => {
    const fetchMock = vi.fn(async (url: string | URL, _init?: RequestInit) => {
      const href = String(url);
      if (href === `${BASE}/`) {
        return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
      }
      if (href.endsWith('/command/auth/login')) {
        return jsonResponse({ result: { ok: true } }, 200, [
          'sup_ses=secret; Domain=.meshok.test; Path=/; HttpOnly',
        ]);
      }
      if (href.endsWith('/command/lots/get-lot-by-id')) {
        return jsonResponse({ result: { id: 2, type: 'auction', price: 10, bidsCount: 0 } });
      }
      throw new Error(`Неожиданный URL: ${href}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const api = makeApi();
    await api.login('buyer@example.com', 'password');
    await api.getLot(2);

    const [, init] = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.cookie).toContain('sup_ses=secret');
  });

  it('решает PoW, если он включён в конфиге', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href === `${BASE}/`) {
        return htmlWithConfig({
          pow: { isEnabled: true, complexity: 6, salt: 'salt' },
          axios: { baseURL: '/api' },
        });
      }
      if (href === `${BASE}/timecode`) {
        return jsonResponse({ code: 12345 });
      }
      if (href.endsWith('/command/auth/login')) {
        const body = JSON.parse(String(init?.body)) as { pow?: string };
        expect(typeof body.pow).toBe('string');
        expect(body.pow).toHaveLength(32);
        return jsonResponse({ result: { ok: true } });
      }
      throw new Error(`Неожиданный URL: ${href}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    await makeApi().login('buyer@example.com', 'password');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('бросает типизированную ошибку при AuthorizationError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const href = String(url);
        if (href === `${BASE}/`) {
          return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
        }
        return jsonResponse(
          {
            error: {
              name: 'AuthorizationError',
              message: 'User is not authorized',
              httpCode: 401,
            },
          },
          401,
        );
      }),
    );

    const api = makeApi();
    await expect(api.makeBid(1, 100)).rejects.toMatchObject({
      errorName: 'AuthorizationError',
      httpStatus: 401,
    });
    await expect(api.getUser()).resolves.toBeNull();
  });

  it('входит через legacy-форму, если API требует CAPTCHA (код 3)', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if (href === `${BASE}/`) {
        return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
      }
      if (href.endsWith('/command/auth/login')) {
        return jsonResponse(
          {
            error: {
              name: 'LoginError',
              message: 'User is not authorized',
              httpCode: 401,
              info: { code: 3 },
            },
          },
          401,
        );
      }
      if (href === `${BASE}/profile.php` && init?.method === 'GET') {
        return new Response(
          `<html><body><form action="/profile.php" method="POST" id="authForm">
             <input type="hidden" name="auth" value="1">
             <input type="hidden" name="what" value="">
             <input type="hidden" name="good" value="0">
           </form></body></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      if (href === `${BASE}/profile.php`) {
        const body = String(init?.body);
        expect(body).toContain('LOGIN=buyer%40example.com');
        expect(body).toContain('password=secret');
        expect(body).toContain('auth=1');
        expect(body).toContain('good=0');
        return new Response('<html><body>Выход</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (href.endsWith('/command/auth/get-user')) {
        return jsonResponse({ result: { id: 1, email: 'buyer@example.com' } });
      }
      throw new Error(`Неожиданный URL: ${href}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(makeApi().login('buyer@example.com', 'secret')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('импортирует cookie сессии и проверяет пользователя', async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href === `${BASE}/`) {
        return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
      }
      if (href.endsWith('/command/auth/get-user')) {
        return jsonResponse({ result: { id: 1, email: 'buyer@example.com' } });
      }
      throw new Error(`Неожиданный URL: ${href}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const api = makeApi();
    const user = await api.importSessionCookie('sup_ses=abc; PHPSESSID=def');

    expect(user).toMatchObject({ email: 'buyer@example.com' });
    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).cookie).toContain('sup_ses=abc');
  });

  it('извлекает hidden-поля формы входа', () => {
    const html = `<form action="/profile.php" method="POST" id="authForm">
      <input type="hidden" name="auth" value="1">
      <input type="hidden" name="good" value="0">
      <input type="hidden" name='what' value='b&amp;c'>
      <input type="email" name="LOGIN" value="">
    </form>`;

    const fields = extractAuthFormHiddenInputs(html);
    expect(fields.get('auth')).toBe('1');
    expect(fields.get('good')).toBe('0');
    expect(fields.get('what')).toBe('b&c');
    expect(fields.has('LOGIN')).toBe(false);
  });

  it('превращает сетевой сбой в NetworkError и повторяет чтение', async () => {
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url) === `${BASE}/`) {
        return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
      }
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(makeApi().getLot(1)).rejects.toMatchObject({
      errorName: 'NetworkError',
      httpStatus: 502,
    });
    // 1 запрос конфигурации + 3 попытки чтения лота.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('распознаёт Cloudflare-челлендж вместо JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('Выполнение проверки безопасности', {
            status: 403,
            headers: { 'content-type': 'text/html' },
          }),
      ),
    );

    await expect(makeApi().getLot(1)).rejects.toBeInstanceOf(MeshokApiError);
  });

  it('распознаёт английскую страницу «Just a moment…»', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<html><head><title>Just a moment...</title></head><body></body></html>', {
            status: 403,
            headers: { 'content-type': 'text/html' },
          }),
      ),
    );

    await expect(makeApi().getSiteConfig()).rejects.toMatchObject({
      errorName: 'BotChallenge',
      httpStatus: 403,
    });
  });

  it('сохраняет cookie-файл на диск', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'meshok-api-'));
    dirs.push(dir);
    const cookiePath = join(dir, 'cookies.json');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        if (String(url) === `${BASE}/`) {
          return htmlWithConfig({ pow: { isEnabled: false }, axios: { baseURL: '/api' } });
        }
        return jsonResponse({ result: {} }, 200, ['a=b; Path=/']);
      }),
    );

    const api = new MeshokApi({
      baseUrl: BASE,
      userAgent: 'test',
      cookiePath,
      timeoutMs: 5_000,
      logger: createLogger('silent'),
    });
    await api.login('a@b.c', 'x');
    api.cookies.flush();

    const stored = JSON.parse(readFileSync(cookiePath, 'utf8')) as Array<{ name: string }>;
    expect(stored.some((cookie) => cookie.name === 'a')).toBe(true);
  });
});
