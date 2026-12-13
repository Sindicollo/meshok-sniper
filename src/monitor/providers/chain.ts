import type { ItemProvider, ItemSnapshot } from '../../domain/item-snapshot.js';
import { hasUsefulData } from '../../domain/item-snapshot.js';
import type { Logger } from '../../logger.js';
import { SellerApiProvider } from './seller-api-provider.js';

interface SettingsReader {
  settings: { get(key: string): string | null };
}

/**
 * Цепочка источников. По умолчанию — внутренний JSON-API.
 * В режиме `seller` сначала пробуем официальный seller-API (если задан ключ),
 * затем всё равно падаем на JSON-API: он работает и для чужих лотов.
 */
export class ProviderChain implements ItemProvider {
  readonly name = 'chain';

  constructor(
    private readonly httpProvider: ItemProvider,
    private readonly sellerKey: string | null,
    private readonly repos: SettingsReader,
    private readonly defaultMethod: 'auto' | 'seller',
    private readonly logger: Logger,
  ) {}

  async fetch(url: string, itemId: string): Promise<ItemSnapshot> {
    const method = this.repos.settings.get('monitor_method') ?? this.defaultMethod;
    const errors: string[] = [];

    if (method === 'seller' && this.sellerKey) {
      try {
        const snapshot = await new SellerApiProvider(this.sellerKey).fetch(url, itemId);
        if (hasUsefulData(snapshot)) return snapshot;
        errors.push('seller-api: пустые данные');
      } catch (error) {
        errors.push(`seller-api: ${error instanceof Error ? error.message : String(error)}`);
        this.logger.debug({ err: error, itemId }, 'seller-API не сработал, переходим к JSON-API');
      }
    }

    try {
      const snapshot = await this.httpProvider.fetch(url, itemId);
      if (hasUsefulData(snapshot)) return snapshot;
      errors.push('http-api: данные не найдены');
    } catch (error) {
      errors.push(`http-api: ${error instanceof Error ? error.message : String(error)}`);
    }

    throw new Error(errors.join('; ') || 'Не удалось получить данные лота');
  }
}
