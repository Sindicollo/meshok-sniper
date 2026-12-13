import type { AppServer } from '../app-server.js';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Repositories } from '../db/repositories.js';
import type { AccountService } from '../auth/account-service.js';
import type { Scheduler } from '../scheduler/scheduler.js';
import type { MonitorService } from '../monitor/monitor-service.js';
import type { TelegramNotifier } from '../notify/telegram.js';
import type { ProbeResult } from '../../shared/types.js';
import { AppError } from '../errors.js';
import { extractItemId, MESHOK, normalizeItemUrl } from '../site/meshok.js';
import { formatRub, rubToCents } from '../domain/money.js';
import { computeFireTime } from '../domain/timing.js';
import { toBid, toEvent, toSettings, toSnipe } from './mappers.js';

export interface RouteDeps {
  config: Config;
  repos: Repositories;
  accountService: AccountService;
  scheduler: Scheduler;
  monitor: MonitorService;
  notifier: TelegramNotifier;
  probe: (url: string) => Promise<ProbeResult>;
}

const idParam = z.object({ id: z.coerce.number().int().positive() });

const createSnipeSchema = z.object({
  url: z.string().trim().min(8),
  maxPrice: z.coerce.number().positive().max(100_000_000),
  secondsBefore: z.coerce.number().int().min(3).max(600).optional(),
});

const patchSnipeSchema = z
  .object({
    maxPrice: z.coerce.number().positive().max(100_000_000).optional(),
    secondsBefore: z.coerce.number().int().min(3).max(600).optional(),
  })
  .refine((data) => data.maxPrice !== undefined || data.secondsBefore !== undefined, {
    message: 'Нужно передать maxPrice и/или secondsBefore',
  });

const loginSchema = z.object({
  login: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200).optional(),
});

const importSessionSchema = z.object({
  cookie: z.string().trim().min(10).max(8000),
});

const settingsSchema = z
  .object({
    defaultSecondsBefore: z.coerce.number().int().min(3).max(600).optional(),
    telegramChatId: z.string().max(200).optional(),
    telegramEnabled: z.boolean().optional(),
    monitorMethod: z.enum(['auto', 'seller']).optional(),
  })
  .strict();

const probeQuery = z.object({ url: z.string().trim().min(8) });
const limitQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const SENSITIVE_RATE_LIMIT = {
  rateLimit: { max: 10, timeWindow: '1 minute' },
} as const;

const FIRE_RATE_LIMIT = {
  rateLimit: { max: 20, timeWindow: '1 minute' },
} as const;

export async function registerRoutes(app: AppServer, deps: RouteDeps): Promise<void> {
  const { repos } = deps;

  const requireAccount = (): void => {
    const account = repos.accounts.getPrimary();
    if (!account || (!account.password_enc && account.session_state !== 'ok')) {
      throw new AppError(
        'Сначала настройте аккаунт meshok: логин/пароль или импорт cookie в настройках.',
        'account_not_configured',
        409,
      );
    }
  };

  app.get('/api/health', async () => ({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    queue: deps.scheduler.queueSize,
    monitor: deps.config.monitorMethod,
  }));

  app.get('/api/session', async () => deps.accountService.getSessionInfo());

  app.post('/api/session/login', { config: SENSITIVE_RATE_LIMIT }, async (request) => {
    const body = loginSchema.parse(request.body ?? {});
    deps.accountService.saveCredentials(body.login, body.password);
    return deps.accountService.login(body.password);
  });

  app.post('/api/session/check', async () => deps.accountService.checkSession());

  app.post('/api/session/import', { config: SENSITIVE_RATE_LIMIT }, async (request) => {
    const body = importSessionSchema.parse(request.body ?? {});
    return deps.accountService.importSession(body.cookie);
  });

  app.get('/api/settings', async () => toSettings(deps.config, repos));

  app.put('/api/settings', async (request) => {
    const body = settingsSchema.parse(request.body ?? {});
    if (body.defaultSecondsBefore !== undefined) {
      repos.settings.set('default_seconds_before', String(body.defaultSecondsBefore));
    }
    if (body.telegramChatId !== undefined) {
      repos.settings.set('telegram_chat_id', body.telegramChatId.trim());
    }
    if (body.telegramEnabled !== undefined) {
      repos.settings.set('telegram_enabled', String(body.telegramEnabled));
    }
    if (body.monitorMethod !== undefined) {
      repos.settings.set('monitor_method', body.monitorMethod);
    }
    return toSettings(deps.config, repos);
  });

  app.get('/api/snipes', async () => ({ items: repos.snipes.list().map(toSnipe) }));

  app.post('/api/snipes', async (request, reply) => {
    const body = createSnipeSchema.parse(request.body ?? {});
    const itemId = extractItemId(body.url);
    if (!itemId) {
      throw new AppError('Не удалось найти id лота в ссылке', 'invalid_url', 422);
    }

    const duplicate = repos.snipes
      .list()
      .find(
        (row) => row.item_id === itemId && ['scheduled', 'firing', 'captcha'].includes(row.status),
      );
    if (duplicate) {
      throw new AppError(
        `Снайп на этот лот уже активен (#${duplicate.id})`,
        'duplicate_snipe',
        409,
      );
    }

    const settings = repos.settings.get('default_seconds_before');
    const secondsBefore =
      body.secondsBefore ?? (settings ? Number(settings) : deps.config.defaultSecondsBefore);

    const account = repos.accounts.getPrimary();
    const row = repos.snipes.create({
      url: normalizeItemUrl(body.url) ?? MESHOK.urls.item(itemId),
      itemId,
      maxPriceCents: rubToCents(body.maxPrice),
      secondsBefore,
      accountId: account?.id ?? null,
    });

    repos.events.add('info', 'snipe_created', `Добавлен лот ${itemId}`, row.id, row.max_price_cents);
    void deps.monitor.probeOne(row).catch(() => {});

    reply.code(201);
    return toSnipe(row);
  });

  app.patch('/api/snipes/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const body = patchSnipeSchema.parse(request.body ?? {});
    const existing = repos.snipes.get(id);
    if (!existing) throw new AppError('Снайп не найден', 'not_found', 404);

    const patch: Parameters<typeof repos.snipes.update>[1] = {};
    if (body.maxPrice !== undefined) patch.max_price_cents = rubToCents(body.maxPrice);
    if (body.secondsBefore !== undefined) patch.seconds_before = body.secondsBefore;

    const secondsBefore = body.secondsBefore ?? existing.seconds_before;
    const rearmable = ['scheduled', 'error', 'cancelled'].includes(existing.status);

    if (rearmable) {
      if (existing.end_time && new Date(existing.end_time).getTime() <= Date.now()) {
        throw new AppError('Торги уже завершены — менять ставку поздно', 'auction_finished', 422);
      }

      patch.status = 'scheduled';
      patch.last_error = null;
      patch.fired_at = null;
      patch.next_fire_time = existing.end_time
        ? computeFireTime(new Date(existing.end_time), secondsBefore).toISOString()
        : null;

      if (patch.next_fire_time && new Date(patch.next_fire_time).getTime() < Date.now()) {
        patch.next_fire_time = new Date().toISOString();
      }

      const nextMaxCents =
        body.maxPrice !== undefined ? rubToCents(body.maxPrice) : existing.max_price_cents;
      repos.events.add(
        'info',
        'snipe_rearmed',
        `Снайп обновлён: максимум ${formatRub(nextMaxCents)}`,
        id,
        nextMaxCents,
      );
    } else if (existing.end_time && existing.status === 'scheduled') {
      patch.next_fire_time = computeFireTime(
        new Date(existing.end_time),
        secondsBefore,
      ).toISOString();
    }

    const updated = repos.snipes.update(id, patch);
    return toSnipe(updated!);
  });

  app.post('/api/snipes/:id/cancel', async (request) => {
    const { id } = idParam.parse(request.params);
    const existing = repos.snipes.get(id);
    if (!existing) throw new AppError('Снайп не найден', 'not_found', 404);
    if (existing.status === 'firing') {
      throw new AppError('Ставка выполняется — дождитесь результата', 'bid_in_flight', 409);
    }

    const updated = repos.snipes.update(id, {
      status: 'cancelled',
      next_fire_time: null,
    });
    repos.events.add(
      'info',
      'snipe_cancelled',
      'Снайп отменён пользователем',
      id,
      existing.max_price_cents,
    );
    return toSnipe(updated!);
  });

  app.post('/api/snipes/:id/fire', { config: FIRE_RATE_LIMIT }, async (request) => {
    const { id } = idParam.parse(request.params);
    if (!repos.snipes.get(id)) throw new AppError('Снайп не найден', 'not_found', 404);
    requireAccount();
    const result = deps.scheduler.trigger(id);
    if (!result.queued)
      throw new AppError(result.reason ?? 'Не удалось поставить в очередь', 'fire_rejected', 409);
    return { ok: true };
  });

  app.post('/api/snipes/:id/resume', { config: FIRE_RATE_LIMIT }, async (request) => {
    const { id } = idParam.parse(request.params);
    if (!repos.snipes.get(id)) throw new AppError('Снайп не найден', 'not_found', 404);
    requireAccount();
    const result = deps.scheduler.resume(id);
    if (!result.queued)
      throw new AppError(result.reason ?? 'Не удалось поставить в очередь', 'resume_rejected', 409);
    return { ok: true };
  });

  app.delete('/api/snipes/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const existing = repos.snipes.get(id);
    if (existing?.status === 'firing') {
      throw new AppError('Ставка выполняется — удаление запрещено', 'bid_in_flight', 409);
    }
    const removed = repos.snipes.remove(id);
    if (!removed) throw new AppError('Снайп не найден', 'not_found', 404);
    return { ok: true };
  });

  app.get('/api/bids', async (request) => {
    const query = limitQuery.parse(request.query ?? {});
    return { items: repos.bids.list(query.limit).map(toBid) };
  });

  app.get('/api/events', async (request) => {
    const query = limitQuery.parse(request.query ?? {});
    return { items: repos.events.list(query.limit).map(toEvent) };
  });

  app.get('/api/diagnostics/probe', async (request) => {
    const { url } = probeQuery.parse(request.query ?? {});
    const itemId = extractItemId(url);
    if (!itemId) throw new AppError('Не удалось найти id лота в ссылке', 'invalid_url', 422);
    try {
      return await deps.probe(MESHOK.urls.item(itemId));
    } catch (error) {
      throw new AppError(
        error instanceof Error ? error.message : String(error),
        'probe_failed',
        502,
      );
    }
  });

  app.post('/api/diagnostics/telegram-test', async () => {
    if (!deps.notifier.isEnabled()) {
      throw new AppError(
        'Telegram не настроен: укажите TELEGRAM_BOT_TOKEN в env и chatId в настройках',
        'telegram_disabled',
        409,
      );
    }
    await deps.notifier.notify('🔔 Проверка связи: снайпер на meshok.net работает.');
    return { ok: true };
  });
}
