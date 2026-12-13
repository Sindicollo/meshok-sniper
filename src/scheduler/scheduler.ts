import type { Logger } from '../logger.js';
import type { Repositories, SnipeRow } from '../db/repositories.js';
import type { BidExecutor } from '../bid/bid-executor.js';
import type { AccountService } from '../auth/account-service.js';
import type { TelegramNotifier } from '../notify/telegram.js';
import { escapeHtml } from '../notify/telegram.js';
import { centsToRub, formatRub } from '../domain/money.js';
import { TaskQueue } from './queue.js';

const TICK_MS = 1_000;
const PREFLIGHT_WINDOW_MS = 15 * 60_000;
const LATE_GRACE_MS = 60_000;

/**
 * Следит за расписанием и запускает ставки. Ставки выполняются строго
 * последовательно через очередь (один HTTP-клиент).
 */
export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private readonly inFlight = new Set<number>();
  private readonly preflighted = new Set<number>();
  private readonly queue: TaskQueue;

  constructor(
    private readonly repos: Repositories,
    private readonly bidExecutor: BidExecutor,
    private readonly accountService: AccountService,
    private readonly notifier: TelegramNotifier,
    private readonly logger: Logger,
  ) {
    this.queue = new TaskQueue(logger);
  }

  get queueSize(): number {
    return this.queue.size + this.inFlight.size;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.logger.info('Планировщик запущен');
    this.loop();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Останавливает приём задач и ждёт завершения текущих ставок. */
  async stopAndDrain(timeoutMs = 10_000): Promise<void> {
    this.stop();
    await this.queue.drain(timeoutMs);
  }

  private loop(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      try {
        this.tick();
      } catch (error) {
        this.logger.error({ err: error }, 'Ошибка тика планировщика');
      } finally {
        this.loop();
      }
    }, TICK_MS);
  }

  private tick(): void {
    const now = new Date();
    const activeScheduled = new Set(
      this.repos.snipes
        .listForMonitor()
        .filter((snipe) => snipe.status === 'scheduled' && snipe.next_fire_time)
        .map((snipe) => snipe.id),
    );
    for (const id of this.preflighted) {
      if (!activeScheduled.has(id)) this.preflighted.delete(id);
    }

    // Предварительная проверка авторизации за 15 минут до выстрела.
    for (const snipe of this.repos.snipes.listForMonitor()) {
      if (snipe.status !== 'scheduled' || !snipe.next_fire_time) continue;
      if (this.preflighted.has(snipe.id)) continue;

      const fireAt = new Date(snipe.next_fire_time).getTime();
      if (fireAt - now.getTime() > PREFLIGHT_WINDOW_MS) continue;

      this.preflighted.add(snipe.id);
      this.queue.enqueue(`preflight-${snipe.id}`, async () => {
        try {
          await this.accountService.checkSession();
          await this.accountService.ensureLoggedIn();
        } catch (error) {
          this.logger.warn({ err: error, snipeId: snipe.id }, 'Не удалось заранее авторизоваться');
        }
      });
    }

    const due = this.repos.snipes.listDue(now.toISOString());
    for (const snipe of due) {
      if (this.inFlight.has(snipe.id)) continue;
      this.inFlight.add(snipe.id);
      this.queue.enqueue(`bid-${snipe.id}`, async () => {
        try {
          await this.fire(snipe, false);
        } finally {
          this.inFlight.delete(snipe.id);
        }
      });
    }
  }

  /** Немедленная ставка (кнопка «Стрелять сейчас» / проверка лота). */
  trigger(snipeId: number): { queued: boolean; reason?: string } {
    const snipe = this.repos.snipes.get(snipeId);
    if (!snipe) return { queued: false, reason: 'Снайп не найден' };
    if (this.inFlight.has(snipeId)) return { queued: false, reason: 'Ставка уже выполняется' };
    if (snipe.status === 'cancelled' || snipe.status === 'finished') {
      return { queued: false, reason: `Статус ${snipe.status} не предполагает ставку` };
    }

    this.inFlight.add(snipeId);
    this.queue.enqueue(`manual-${snipeId}`, async () => {
      try {
        await this.fire(snipe, false);
      } finally {
        this.inFlight.delete(snipeId);
      }
    });
    return { queued: true };
  }

  /** Продолжение после ручного решения CAPTCHA. */
  resume(snipeId: number): { queued: boolean; reason?: string } {
    const snipe = this.repos.snipes.get(snipeId);
    if (!snipe) return { queued: false, reason: 'Снайп не найден' };
    if (this.inFlight.has(snipeId)) return { queued: false, reason: 'Ставка уже выполняется' };

    this.inFlight.add(snipeId);
    this.queue.enqueue(`resume-${snipeId}`, async () => {
      try {
        await this.fire(snipe, true);
      } finally {
        this.inFlight.delete(snipeId);
      }
    });
    return { queued: true };
  }

  private async fire(snipe: SnipeRow, resume: boolean): Promise<void> {
    const fresh = this.repos.snipes.get(snipe.id);
    if (!fresh) return;

    if (fresh.end_time && Date.now() > new Date(fresh.end_time).getTime() + LATE_GRACE_MS) {
      this.repos.snipes.update(fresh.id, {
        status: 'error',
        next_fire_time: null,
        last_error: 'Торги уже завершены — ставка не отправлена',
      });
      this.repos.events.add(
        'error',
        'too_late',
        'Торги завершены до выстрела',
        fresh.id,
        fresh.max_price_cents,
      );
      return;
    }

    const label = formatRub(fresh.max_price_cents);
    this.repos.snipes.update(fresh.id, { status: 'firing', last_error: null });
    const bid = this.repos.bids.create(fresh.id, fresh.max_price_cents);
    this.repos.events.add(
      'info',
      'bid_started',
      `Отправляем ставку ${label}`,
      fresh.id,
      fresh.max_price_cents,
    );

    try {
      await this.accountService.ensureLoggedIn();

      const result = resume
        ? await this.bidExecutor.resume(fresh, fresh.max_price_cents)
        : await this.bidExecutor.place(fresh, fresh.max_price_cents);

      this.repos.bids.finish(bid.id, {
        status: result.status === 'placed' ? 'placed' : result.status,
        message: result.message,
        screenshotPath: result.screenshotPath,
      });

      if (result.status === 'placed') {
        this.repos.snipes.update(fresh.id, {
          status: 'placed',
          fired_at: new Date().toISOString(),
          next_fire_time: null,
          last_error: null,
        });
        this.repos.events.add(
          'info',
          'bid_placed',
          result.message,
          fresh.id,
          fresh.max_price_cents,
        );
        void this.notifier.notify(
          `✅ <b>Ставка сделана</b> (лот ${fresh.item_id}) на ${label}. ${escapeHtml(result.message)}`,
        );
      } else if (result.status === 'captcha') {
        this.repos.snipes.update(fresh.id, {
          status: 'captcha',
          last_error: result.message,
        });
        this.repos.events.add('warn', 'captcha', result.message, fresh.id, fresh.max_price_cents);
        void this.notifier.notify(
          `🛑 <b>Требуется CAPTCHA</b> (лот ${fresh.item_id}). Поставьте вручную на meshok.net или повторите после проверки.`,
        );
      } else {
        this.repos.snipes.update(fresh.id, {
          status: 'error',
          next_fire_time: null,
          last_error: result.message,
        });
        this.repos.events.add('error', 'bid_failed', result.message, fresh.id, fresh.max_price_cents);
        void this.notifier.notify(
          `❌ <b>Ставка не прошла</b> (лот ${fresh.item_id}): ${escapeHtml(result.message)}`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isCaptcha = error instanceof Error && error.name === 'CaptchaRequiredError';

      this.repos.bids.finish(bid.id, { status: isCaptcha ? 'captcha' : 'error', message });
      this.repos.snipes.update(fresh.id, {
        status: isCaptcha ? 'captcha' : 'error',
        next_fire_time: null,
        last_error: message,
      });
      this.repos.events.add(
        isCaptcha ? 'warn' : 'error',
        'bid_exception',
        message,
        fresh.id,
        fresh.max_price_cents,
      );
      void this.notifier.notify(
        `${isCaptcha ? '🛑' : '❌'} <b>Лот ${fresh.item_id}</b>: ${escapeHtml(message)}`,
      );
      this.logger.error({ err: error, snipeId: fresh.id }, 'Исключение при ставке');
    } finally {
      // После попытки сумма в копейках не нужна, но оставим лог для отладки.
      this.logger.debug(
        { snipeId: fresh.id, amount: centsToRub(fresh.max_price_cents) },
        'Ставка завершена',
      );
    }
  }
}
