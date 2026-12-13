import type { ItemProvider, ItemSnapshot } from '../../domain/item-snapshot.js';
import type { MeshokApi } from '../../http/meshok-api.js';

/**
 * Основной источник данных: внутренний JSON-API meshok.net.
 * Один HTTP-запрос на лот, без браузера и без риска Cloudflare-челленджа.
 */
export class HttpItemProvider implements ItemProvider {
  readonly name = 'http-api';

  constructor(private readonly api: MeshokApi) {}

  async fetch(_url: string, itemId: string): Promise<ItemSnapshot> {
    const lot = await this.api.getLot(itemId);

    if (lot.type !== 'auction') {
      throw new Error(`Лот не является аукционом (type=${lot.type})`);
    }

    return {
      itemId,
      title: lot.title ?? null,
      endTime: lot.endDate ? new Date(lot.endDate) : null,
      currentPriceCents: toCents(lot.price),
      bidsCount: Number.isFinite(lot.bidsCount) ? lot.bidsCount : null,
      antiSniper: Boolean(lot.isAntisniperEnabled),
      strikePriceCents: lot.strikePrice > 0 ? toCents(lot.strikePrice) : null,
      source: this.name,
    };
  }
}

function toCents(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(value * 100);
}
