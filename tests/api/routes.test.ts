import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../../src/server.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { openDatabase, type Db } from '../../src/db/client.js';
import { Repositories } from '../../src/db/repositories.js';
import type { AccountService } from '../../src/auth/account-service.js';
import type { Scheduler } from '../../src/scheduler/scheduler.js';
import type { MonitorService } from '../../src/monitor/monitor-service.js';
import type { TelegramNotifier } from '../../src/notify/telegram.js';
import type { ItemSnapshot } from '../../src/domain/item-snapshot.js';

const SAMPLE_URL =
  'https://meshok.net/item/372108161_%D0%93%D0%B5%D1%80%D0%BC%D0%B0%D0%BD%D0%B8%D1%8F_2_%D0%BC%D0%B0%D1%80%D0%BA%D0%B8_1913_%D0%90_MS65_%D0%A1%D0%B5%D1%80%D0%B5%D0%B1%D1%80%D0%BE_%D1%81_%D1%80%D1%83%D0%B1%D0%BB%D1%8F';

describe('API снайпера', () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let db: Db;
  let repos: Repositories;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: join(tmpdir(), 'meshok-sniper-test'),
      DB_PATH: ':memory:',
      UI_DIR: join(tmpdir(), 'meshok-sniper-no-ui'),
      LOG_LEVEL: 'silent',
    } as NodeJS.ProcessEnv);

    const logger = createLogger('silent');
    db = openDatabase(':memory:');
    repos = new Repositories(db);

    const accountService = {
      getSessionInfo: () => ({
        login: null,
        passwordSet: false,
        state: 'unknown' as const,
        lastLoginAt: null,
        lastCheckAt: null,
        lastError: null,
      }),
      saveCredentials: vi.fn(),
      login: vi.fn().mockResolvedValue({
        login: 'buyer',
        passwordSet: true,
        state: 'ok' as const,
        lastLoginAt: null,
        lastCheckAt: null,
        lastError: null,
      }),
      checkSession: vi.fn().mockResolvedValue({
        login: null,
        passwordSet: false,
        state: 'unknown' as const,
        lastLoginAt: null,
        lastCheckAt: null,
        lastError: null,
      }),
      importSession: vi.fn().mockResolvedValue({
        login: 'buyer@example.com',
        passwordSet: true,
        state: 'ok' as const,
        lastLoginAt: null,
        lastCheckAt: null,
        lastError: null,
      }),
    } as unknown as AccountService;

    const scheduler = {
      queueSize: 0,
      trigger: vi.fn().mockReturnValue({ queued: true }),
      resume: vi.fn().mockReturnValue({ queued: true }),
    } as unknown as Scheduler;

    const monitor = {
      probeOne: vi.fn().mockResolvedValue(undefined),
    } as unknown as MonitorService;

    const notifier = {
      isEnabled: () => false,
      notify: vi.fn().mockResolvedValue(undefined),
    } as unknown as TelegramNotifier;

    app = await buildServer({
      config,
      logger,
      repos,
      accountService,
      scheduler,
      monitor,
      notifier,
      probe: async (url: string) => ({
        url,
        itemId: '372108161',
        snapshot: {
          endTime: null,
          currentPrice: null,
          bidsCount: null,
          antiSniper: null,
          strikePrice: null,
          source: 'test',
        },
        attempts: [{ provider: 'test', ok: true, durationMs: 1 }],
        pageTitle: null,
        screenshotPath: null,
      }),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    db.close();
  });

  it('создаёт снайп по ссылке с кириллицей и канонизирует URL', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: SAMPLE_URL, maxPrice: 1500, secondsBefore: 25 },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.itemId).toBe('372108161');
    expect(body.url).toBe('https://meshok.net/item/372108161');
    expect(body.maxPrice).toBe(1500);
    expect(body.secondsBefore).toBe(25);
    expect(body.status).toBe('scheduled');
  });

  it('не даёт создать второй активный снайп на тот же лот', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: SAMPLE_URL, maxPrice: 2000 },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('duplicate_snipe');
  });

  it('отклоняет ссылку без id лота', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: 'https://meshok.net/listing', maxPrice: 100 },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().code).toBe('invalid_url');
  });

  it('валидирует максимальную цену', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: SAMPLE_URL, maxPrice: -5 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('Некорректные данные');
  });

  it('возвращает список снайпов', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/snipes' });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(1);
  });

  it('обновляет максимум существующего снайпа', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/snipes' });
    const id = list.json().items[0].id as number;

    const response = await app.inject({
      method: 'PATCH',
      url: `/api/snipes/${id}`,
      payload: { maxPrice: 1700.5 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().maxPrice).toBe(1700.5);
  });

  it('отменяет снайп', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/snipes' });
    const id = list.json().items[0].id as number;

    const response = await app.inject({ method: 'POST', url: `/api/snipes/${id}/cancel` });
    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('cancelled');
  });

  it('перевзводит отменённый снайп при изменении максимума', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/snipes' });
    const cancelled = (list.json().items as Array<{ id: number; status: string }>).find(
      (item) => item.status === 'cancelled',
    );
    expect(cancelled).toBeDefined();

    const response = await app.inject({
      method: 'PATCH',
      url: `/api/snipes/${cancelled!.id}`,
      payload: { maxPrice: 3100 },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().status).toBe('scheduled');
    expect(response.json().maxPrice).toBe(3100);
  });

  it('запрещает отмену и удаление во время ставки', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: 'https://meshok.net/item/559', maxPrice: 100 },
    });
    const id = created.json().id as number;
    repos.snipes.update(id, { status: 'firing' });

    const cancel = await app.inject({ method: 'POST', url: `/api/snipes/${id}/cancel` });
    expect(cancel.statusCode).toBe(409);
    expect(cancel.json().code).toBe('bid_in_flight');

    const remove = await app.inject({ method: 'DELETE', url: `/api/snipes/${id}` });
    expect(remove.statusCode).toBe(409);

    repos.snipes.remove(id);
  });

  it('сохраняет и читает настройки', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { defaultSecondsBefore: 45, telegramChatId: '12345' },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().defaultSecondsBefore).toBe(45);

    const fetched = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(fetched.json().telegramChatId).toBe('12345');
  });

  it('пишет события в журнал', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/events' });
    expect(response.statusCode).toBe(200);
    const types = (response.json().items as Array<{ type: string }>).map((item) => item.type);
    expect(types).toContain('snipe_created');
    expect(types).toContain('snipe_cancelled');
  });

  it('отдаёт 404 для неизвестного API', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/unknown' });
    expect(response.statusCode).toBe(404);
  });

  it('импортирует сессию через API', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/session/import',
      payload: { cookie: 'sup_ses=abc123def456' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().state).toBe('ok');
  });

  it('отклоняет слишком короткий cookie', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/session/import',
      payload: { cookie: 'abc' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('возвращает 400 на пустое JSON-тело, а не 500', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/session/check',
      headers: { 'content-type': 'application/json' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('Body cannot be empty');
  });

  it('проверяет доступность в health', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json().ok).toBe(true);
  });

  it('прокидывает probe в диагностику', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/api/diagnostics/probe?url=${encodeURIComponent(SAMPLE_URL)}`,
    });
    expect(response.statusCode).toBe(200);
    expect((response.json() as { itemId: string }).itemId).toBe('372108161');
  });

  it('отдаёт снимок лота в диагностике', async () => {
    const fake = await app.inject({
      method: 'GET',
      url: `/api/diagnostics/probe?url=${encodeURIComponent('https://meshok.net/item/1')}`,
    });
    const body = fake.json() as { snapshot: ItemSnapshot; attempts: unknown[] };
    expect(body.snapshot).toBeDefined();
    expect(Array.isArray(body.attempts)).toBe(true);
  });

  it('не запускает ставку без настроенного аккаунта', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: 'https://meshok.net/item/556', maxPrice: 100 },
    });
    const id = created.json().id as number;

    const response = await app.inject({ method: 'POST', url: `/api/snipes/${id}/fire` });
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('account_not_configured');
  });

  it('разрешает ручную ставку при импортированной сессии без пароля', async () => {
    const account = repos.accounts.upsert('session@example.com', null);
    repos.accounts.setSession(account.id, { state: 'ok' });

    const created = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: 'https://meshok.net/item/558', maxPrice: 100 },
    });
    const id = created.json().id as number;

    const response = await app.inject({ method: 'POST', url: `/api/snipes/${id}/fire` });
    expect(response.statusCode).toBe(200);
  });

  it('прокидывает ручную ставку в планировщик', async () => {
    repos.accounts.upsert('buyer@example.com', 'test-encrypted-password');
    const created = await app.inject({
      method: 'POST',
      url: '/api/snipes',
      payload: { url: 'https://meshok.net/item/555', maxPrice: 100 },
    });
    const id = created.json().id as number;
    await app.inject({ method: 'POST', url: `/api/snipes/${id}/cancel` });

    const response = await app.inject({ method: 'POST', url: `/api/snipes/${id}/fire` });
    expect(response.statusCode).toBe(200);
    expect(response.json().ok).toBe(true);
  });
});
