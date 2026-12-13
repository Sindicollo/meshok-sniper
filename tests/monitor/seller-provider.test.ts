import { afterEach, describe, expect, it, vi } from 'vitest';
import { SellerApiProvider } from '../../src/monitor/providers/seller-api-provider.js';

function mockJsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
  } as unknown as Response;
}

describe('SellerApiProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('преобразует ответ sAPI в снимок лота', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockJsonResponse({
        success: 1,
        result: {
          endDateTime: '2026-03-08 22:14:34',
          currentPrice: '42.00',
          bids: '5',
          antisniper: 'Y',
          strikePrice: '333.00',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const snapshot = await new SellerApiProvider('test-key').fetch('', '328059');

    expect(snapshot.endTime?.toISOString()).toBe('2026-03-08T19:14:34.000Z');
    expect(snapshot.currentPriceCents).toBe(4200);
    expect(snapshot.bidsCount).toBe(5);
    expect(snapshot.antiSniper).toBe(true);
    expect(snapshot.strikePriceCents).toBe(33300);
    expect(snapshot.source).toBe('seller-api');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('id=328059');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
  });

  it('бросает ошибку, если success отрицательный', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(mockJsonResponse({ success: -1, error: 'Нет доступа' })),
    );

    await expect(new SellerApiProvider('key').fetch('', '1')).rejects.toThrow('Нет доступа');
  });

  it('бросает ошибку при HTTP 500', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockJsonResponse({}, false, 500)));

    await expect(new SellerApiProvider('key').fetch('', '1')).rejects.toThrow('HTTP 500');
  });
});
