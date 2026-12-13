import { describe, expect, it, vi } from 'vitest';
import { HttpItemProvider } from '../../src/monitor/providers/http-provider.js';
import type { MeshokApi, LotInfo } from '../../src/http/meshok-api.js';

function makeApi(lot: Partial<LotInfo>): MeshokApi {
  return {
    getLot: vi.fn().mockResolvedValue({
      id: 1,
      title: 'Тестовый лот',
      type: 'auction',
      status: 0,
      availability: 0,
      currency: 'RUB',
      endDate: '2026-12-13T16:16:00.000Z',
      beginDate: '2026-12-10T16:16:00.000Z',
      price: 4593,
      normalizedPrice: 4593,
      startPrice: 1,
      strikePrice: 0,
      bidsCount: 35,
      isAntisniperEnabled: true,
      isEndDateExtended: false,
      minRating: 0,
      banned: false,
      blocked: false,
      delisted: false,
      ...lot,
    }),
  } as unknown as MeshokApi;
}

describe('HttpItemProvider', () => {
  it('преобразует ответ API в снимок лота', async () => {
    const snapshot = await new HttpItemProvider(makeApi({})).fetch('', '1');

    expect(snapshot.endTime?.toISOString()).toBe('2026-12-13T16:16:00.000Z');
    expect(snapshot.title).toBe('Тестовый лот');
    expect(snapshot.currentPriceCents).toBe(459300);
    expect(snapshot.bidsCount).toBe(35);
    expect(snapshot.antiSniper).toBe(true);
    expect(snapshot.strikePriceCents).toBeNull();
    expect(snapshot.source).toBe('http-api');
  });

  it('передаёт блиц-цену, если она задана', async () => {
    const snapshot = await new HttpItemProvider(makeApi({ strikePrice: 9999 })).fetch('', '1');
    expect(snapshot.strikePriceCents).toBe(999900);
  });

  it('отклоняет лот с фиксированной ценой', async () => {
    await expect(new HttpItemProvider(makeApi({ type: 'sale' })).fetch('', '1')).rejects.toThrow(
      'не является аукционом',
    );
  });
});
