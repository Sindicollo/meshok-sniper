import type { Logger } from '../logger.js';
import type { SnipeRow } from '../db/repositories.js';
import type { MeshokApi } from '../http/meshok-api.js';
import { MeshokApiError } from '../http/meshok-api.js';
import { centsToRub } from '../domain/money.js';

export interface BidExecutionResult {
  status: 'placed' | 'captcha' | 'error' | 'skipped';
  message: string;
  screenshotPath: string | null;
}

/** Коды результата ставки, которые возвращает lots/make-bid. */
const BID_RESULT_CODES: Record<number, { status: BidExecutionResult['status']; message: string }> =
  {
    1: { status: 'placed', message: 'Автоставка обновлена' },
    2: { status: 'error', message: 'Ставку сразу перебили — максимум ниже лидера' },
    3: { status: 'error', message: 'Ставка ниже текущего лидера и не принята' },
    4: { status: 'placed', message: 'Ставка принята' },
    5: { status: 'placed', message: 'Ваша прежняя автоставка выиграла' },
    6: { status: 'placed', message: 'Сделана первая автоставка' },
    7: { status: 'placed', message: 'Сделана первая ставка' },
  };

const CAPTCHA_ERRORS = new Set(['CaptchaRequired', 'CaptchaError', 'CaptchaCheckRequired']);

const ERROR_MESSAGES: Record<string, string> = {
  ItemNotFoundError: 'Лот не найден',
  AccessForbiddenError: 'Мешок запретил ставку (ограничения покупателя или продавца)',
  AuctionNotAllowedToBid: 'Лот не принимает ставки',
  AuctionPriceWithBidsChangeNotAllowed: 'Цена лота изменилась — ставка не принята',
  BidOutOfDate: 'Ставка устарела, обновите лот',
  BidValueError: 'Некорректная сумма ставки',
  BidOverbidden: 'Ставку перебили',
  LotFinished: 'Торги уже завершены',
  LotNotBelongToAuction: 'Лот не относится к аукциону',
};

/**
 * Ставка через внутренний JSON-API. Отправляем максимальную цену —
 * дальше автоставка Мешка сама повышает её минимальным шагом.
 */
export class BidExecutor {
  constructor(
    private readonly api: MeshokApi,
    private readonly logger: Logger,
  ) {}

  async place(snipe: SnipeRow, amountCents: number): Promise<BidExecutionResult> {
    const rubles = centsToRub(amountCents);
    const itemId = Number.parseInt(snipe.item_id, 10);

    if (!Number.isInteger(itemId) || itemId <= 0) {
      return {
        status: 'error',
        message: `Некорректный id лота: ${snipe.item_id}`,
        screenshotPath: null,
      };
    }

    try {
      const result = await this.api.makeBid(itemId, rubles);
      this.logger.info({ snipeId: snipe.id, itemId, rubles, result }, 'Ответ API на ставку');

      const mapped = mapBidResult(result);
      return { ...mapped, screenshotPath: null };
    } catch (error) {
      return { ...this.mapError(error), screenshotPath: null };
    }
  }

  /** Повторная попытка после ручного вмешательства (например, капчи). */
  async resume(snipe: SnipeRow, amountCents: number): Promise<BidExecutionResult> {
    return this.place(snipe, amountCents);
  }

  private mapError(error: unknown): Omit<BidExecutionResult, 'screenshotPath'> {
    if (error instanceof MeshokApiError) {
      this.logger.warn(
        { errorName: error.errorName, message: error.message, commandType: error.commandType },
        'API отклонил ставку',
      );

      if (error.errorName === 'AuthorizationError') {
        return { status: 'error', message: 'Сессия meshok истекла — требуется повторный вход' };
      }
      if (error.errorName === 'BotChallenge') {
        return {
          status: 'captcha',
          message:
            'Cloudflare запросил проверку. Откройте meshok.net в браузере, пройдите проверку и повторите.',
        };
      }
      if (CAPTCHA_ERRORS.has(error.errorName)) {
        return { status: 'captcha', message: `Мешок требует CAPTCHA: ${error.message}` };
      }

      const known = ERROR_MESSAGES[error.errorName];
      return { status: 'error', message: known ?? error.message };
    }

    if (error instanceof Error && error.name === 'TimeoutError') {
      return { status: 'error', message: 'Таймаут запроса к meshok.net' };
    }

    return {
      status: 'error',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function mapBidResult(result: unknown): Omit<BidExecutionResult, 'screenshotPath'> {
  const code = extractCode(result);
  if (code !== null) {
    const known = BID_RESULT_CODES[code];
    if (known) return known;
    return { status: 'error', message: `Неизвестный код ответа ставки: ${code}` };
  }

  // API вернул объект с явным флагом успеха.
  if (result && typeof result === 'object' && (result as Record<string, unknown>)['ok'] === true) {
    const payload = result as Record<string, unknown>;
    const message =
      typeof payload['message'] === 'string'
        ? payload['message']
        : `Ставка отправлена: ${JSON.stringify(payload).slice(0, 200)}`;
    return { status: 'placed', message };
  }

  return {
    status: 'error',
    message: `Неожиданный ответ API ставки: ${JSON.stringify(result)?.slice(0, 200) ?? String(result)}`,
  };
}

function extractCode(result: unknown): number | null {
  if (typeof result === 'number' && Number.isFinite(result)) return result;
  if (result && typeof result === 'object') {
    const code = (result as Record<string, unknown>)['code'];
    if (typeof code === 'number' && Number.isFinite(code)) return code;
  }
  return null;
}
