import type { ItemProvider, ItemSnapshot } from '../../domain/item-snapshot.js';
import { parseMoneyToCents } from '../../domain/money.js';
import { parseMeshokDateTime } from '../../domain/timing.js';
import { MESHOK } from '../../site/meshok.js';

interface SellerApiResponse {
  success?: number;
  error?: string;
  result?: {
    endDateTime?: string;
    currentPrice?: string | number;
    bids?: string | number;
    antisniper?: string;
    strikePrice?: string | number;
    saleType?: string;
  };
}

/**
 * Официальный seller-API meshok. Надёжный JSON, но ключ действует
 * только на лоты собственного аккаунта — поэтому это опциональный источник.
 */
export class SellerApiProvider implements ItemProvider {
  readonly name = 'seller-api';

  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs = 15_000,
  ) {}

  async fetch(_url: string, itemId: string): Promise<ItemSnapshot> {
    const response = await fetch(MESHOK.urls.sellerApi, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ id: itemId }).toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`seller-API ответил HTTP ${response.status}`);
    }

    const data = (await response.json()) as SellerApiResponse;
    if (data.success !== 1 || !data.result) {
      throw new Error(`seller-API вернул ошибку: ${data.error ?? 'без описания'}`);
    }

    const result = data.result;
    const bidsRaw = result.bids;
    const bidsCount =
      typeof bidsRaw === 'number'
        ? bidsRaw
        : typeof bidsRaw === 'string' && /^\d+$/.test(bidsRaw.trim())
          ? Number(bidsRaw)
          : null;

    return {
      itemId,
      title: null,
      endTime: parseMeshokDateTime(result.endDateTime),
      currentPriceCents: parseMoneyToCents(result.currentPrice),
      bidsCount,
      antiSniper: result.antisniper === 'Y' ? true : result.antisniper === 'N' ? false : null,
      strikePriceCents: parseMoneyToCents(result.strikePrice),
      source: this.name,
    };
  }
}
