import { describe, expect, it, vi } from 'vitest';
import { BidExecutor } from '../../src/bid/bid-executor.js';
import type { MeshokApi } from '../../src/http/meshok-api.js';
import { MeshokApiError } from '../../src/http/meshok-api.js';
import type { SnipeRow } from '../../src/db/repositories.js';
import { createLogger } from '../../src/logger.js';

const snipe: SnipeRow = {
  id: 1,
  account_id: null,
  url: 'https://meshok.net/item/1',
  item_id: '1',
  title: 'Лот',
  max_price_cents: 100_000,
  seconds_before: 30,
  status: 'scheduled',
  end_time: null,
  current_price_cents: null,
  bids_count: null,
  antisniper: null,
  strike_price_cents: null,
  next_fire_time: null,
  fired_at: null,
  last_error: null,
  last_checked_at: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function makeExecutor(result: unknown | Error) {
  const api = {
    makeBid: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  } as unknown as MeshokApi;
  return new BidExecutor(api, createLogger('silent'));
}

describe('BidExecutor: разбор ответа lots/make-bid', () => {
  it('код 4 — ставка принята', async () => {
    const result = await makeExecutor({ code: 4, ok: true }).place(snipe, 100_000);
    expect(result.status).toBe('placed');
    expect(result.message).toContain('принята');
  });

  it('код 2 — ставку сразу перебили', async () => {
    const result = await makeExecutor({ code: 2, ok: true }).place(snipe, 100_000);
    expect(result.status).toBe('error');
    expect(result.message).toContain('перебили');
  });

  it('неизвестный код — ошибка, а не успех', async () => {
    const result = await makeExecutor({ code: 99 }).place(snipe, 100_000);
    expect(result.status).toBe('error');
    expect(result.message).toContain('Неизвестный код');
  });

  it('объект с ok:true без кода — успех', async () => {
    const result = await makeExecutor({ ok: true, message: 'Ставка поставлена' }).place(
      snipe,
      100_000,
    );
    expect(result.status).toBe('placed');
  });

  it('пустой ответ — ошибка', async () => {
    const result = await makeExecutor({}).place(snipe, 100_000);
    expect(result.status).toBe('error');
    expect(result.message).toContain('Неожиданный ответ');
  });

  it('AuthorizationError — понятная ошибка сессии', async () => {
    const result = await makeExecutor(
      new MeshokApiError('unauthorized', 'AuthorizationError', 401),
    ).place(snipe, 100_000);
    expect(result.status).toBe('error');
    expect(result.message).toContain('Сессия meshok истекла');
  });

  it('BotChallenge — статус captcha', async () => {
    const result = await makeExecutor(
      new MeshokApiError('challenge', 'BotChallenge', 403),
    ).place(snipe, 100_000);
    expect(result.status).toBe('captcha');
  });
});
