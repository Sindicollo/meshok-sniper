import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import type { Repositories, SnipePatch, SnipeRow } from '../db/repositories.js';
import type { ItemProvider, ItemSnapshot } from '../domain/item-snapshot.js';
import { hasUsefulData } from '../domain/item-snapshot.js';
import { computeFireTime, minutesLeft, toIso } from '../domain/timing.js';
import type { TelegramNotifier } from '../notify/telegram.js';
import { escapeHtml } from '../notify/telegram.js';
import { formatRub } from '../domain/money.js';

const PROVIDER_ERROR_MARKERS =
  /cloudflare|challenge|проверк|сеть недоступна|таймаут|fetch failed|http-api:|chain:|ECONN|ETIMEDOUT/i;

/**
 * Отличает временные ошибки источника (сеть/Cloudflare) от бизнес-ошибок
 * снайпа (цена выше максимума, ставку перебили и т.п.).
 */
export function isTransientMonitorError(message: string | null | undefined): boolean {
  return Boolean(message && PROVIDER_ERROR_MARKERS.test(message));
}

/**
 * Опрашивает лоты, обновляет состояние в БД и пересчитывает момент выстрела.
 * Продление аукциона обрабатывается автоматически: следующий тик увидит новый endTime.
 */
export class MonitorService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = true;
  private currentTick: Promise<void> | null = null;
  private readonly warned = new Set<number>();

  constructor(
    private readonly repos: Repositories,
    private readonly providers: ItemProvider[],
    private readonly config: Config,
    private readonly logger: Logger,
    private readonly notifier: TelegramNotifier,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.logger.info('Мониторинг лотов запущен');
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    // Дожидаемся текущего опроса, чтобы не закрыть БД под запросом.
    if (this.currentTick) {
      await this.currentTick.catch(() => {});
    }
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.schedule(this.nextDelay());
      return;
    }

    this.running = true;
    const run = this.pollAll();
    this.currentTick = run;
    try {
      await run;
    } catch (error) {
      this.logger.error({ err: error }, 'Ошибка тика мониторинга');
    } finally {
      this.running = false;
      this.currentTick = null;
      this.schedule(this.nextDelay());
    }
  }

  /** Быстрый опрос, когда до конца лота меньше заданного окна. */
  private nextDelay(): number {
    const now = new Date();
    const snipes = this.repos.snipes.listForMonitor();
    const hasImminent = snipes.some((snipe) => {
      if (!snipe.end_time) return false;
      return minutesLeft(new Date(snipe.end_time), now) <= this.config.monitorFastWindowMinutes;
    });
    return hasImminent ? this.config.monitorFastIntervalMs : this.config.monitorIntervalMs;
  }

  private async pollAll(): Promise<void> {
    const snipes = this.repos.snipes.listForMonitor();
    if (snipes.length === 0) return;

    const concurrency = 2;
    for (let i = 0; i < snipes.length; i += concurrency) {
      if (this.stopped) return;
      await Promise.allSettled(
        snipes.slice(i, i + concurrency).map((snipe) => this.pollOne(snipe)),
      );
    }
  }

  private async pollOne(snipe: SnipeRow): Promise<void> {
    const now = new Date();

    // Завершённые торги: фиксируем итог и снимаем с мониторинга.
    if (snipe.end_time && new Date(snipe.end_time).getTime() + 2 * 60_000 < now.getTime()) {
      this.repos.snipes.update(snipe.id, {
        status: snipe.status === 'error' ? 'error' : 'finished',
        next_fire_time: null,
      });
      return;
    }

    let lastError: string | null = null;

    for (const provider of this.providers) {
      try {
        const snapshot = await provider.fetch(snipe.url, snipe.item_id);
        if (!hasUsefulData(snapshot)) {
          lastError = `${provider.name}: данные лота не найдены`;
          continue;
        }

        this.applySnapshot(snipe, snapshot, now);
        return;
      } catch (error) {
        lastError = `${provider.name}: ${error instanceof Error ? error.message : String(error)}`;
        this.logger.debug(
          { err: error, snipeId: snipe.id, provider: provider.name },
          'Провайдер не сработал',
        );
      }
    }

    const failurePatch: SnipePatch = { last_checked_at: now.toISOString() };
    // Не затираем бизнес-причину ошибки временным сбоем источника.
    if (snipe.status === 'scheduled' || snipe.status === 'firing' || !snipe.last_error) {
      failurePatch.last_error = lastError;
    }
    this.repos.snipes.update(snipe.id, failurePatch);
    this.logger.warn({ snipeId: snipe.id, lastError }, 'Не удалось обновить лот');
  }

  private applySnapshot(snipe: SnipeRow, snapshot: ItemSnapshot, now: Date): void {
    const previousEnd = snipe.end_time ? new Date(snipe.end_time).getTime() : null;
    const nextEnd = snapshot.endTime ? snapshot.endTime.getTime() : null;
    const endTime = toIso(snapshot.endTime);

    const staleProviderError = isTransientMonitorError(snipe.last_error);

    const patch: SnipePatch = {
      last_checked_at: now.toISOString(),
      // Не стираем причину бизнес-ошибки у error/captcha/placed, но убираем
      // устаревшие сетевые/Cloudflare-ошибки после успешного опроса.
      ...(snipe.status === 'scheduled' || snipe.status === 'firing' || staleProviderError
        ? { last_error: null }
        : {}),
      ...(snapshot.title ? { title: snapshot.title } : {}),
      ...(endTime ? { end_time: endTime } : {}),
      ...(snapshot.currentPriceCents !== null
        ? { current_price_cents: snapshot.currentPriceCents }
        : {}),
      ...(snapshot.bidsCount !== null ? { bids_count: snapshot.bidsCount } : {}),
      ...(snapshot.antiSniper !== null ? { antisniper: snapshot.antiSniper ? 1 : 0 } : {}),
      ...(snapshot.strikePriceCents !== null
        ? { strike_price_cents: snapshot.strikePriceCents }
        : {}),
    };

    if (previousEnd && nextEnd && nextEnd > previousEnd) {
      const shiftedMinutes = Math.round((nextEnd - previousEnd) / 60_000);
      // Пересчитываем выстрел только если он ещё не состоялся: после собственной
      // ставки повторять её не нужно — цену держит автоставка Мешка.
      if (snipe.status === 'scheduled') {
        patch.status = 'scheduled';
        patch.next_fire_time = null;
        patch.fired_at = null;
      }
      this.repos.events.add(
        'warn',
        'auction_extended',
        `Торги продлены на ~${shiftedMinutes} мин. Новое окончание: ${endTime}`,
        snipe.id,
      );
      void this.notifier.notify(
        `⏱ <b>Торги продлены</b> (лот ${snipe.item_id}) на ~${shiftedMinutes} мин.`,
      );
    }

    // Снайп ещё не стрелял: пересчитываем момент выстрела.
    if ((patch.status ?? snipe.status) === 'scheduled' && endTime && !snipe.fired_at) {
      const fireTime = computeFireTime(snapshot.endTime!, snipe.seconds_before);
      patch.next_fire_time = fireTime.toISOString();

      if (fireTime.getTime() < now.getTime()) {
        // Уже позже нужного момента — стреляем на ближайшем тике, если торги не кончились.
        patch.next_fire_time = now.toISOString();
      }
    }

    // Связь восстановилась: у error-снайпа показываем актуальную бизнес-причину.
    if (staleProviderError && snipe.status === 'error') {
      patch.last_error =
        snapshot.currentPriceCents !== null &&
        snapshot.currentPriceCents >= snipe.max_price_cents
          ? `Текущая цена ${formatRub(snapshot.currentPriceCents)} не ниже максимума ${formatRub(
              snipe.max_price_cents,
            )} — ставка невозможна`
          : 'Ошибка снайпа — проверьте параметры и нажмите «Изменить максимум»';
    }

    // Ставка заведомо невозможна: текущая цена уже не ниже нашего максимума.
    if (
      snipe.status === 'scheduled' &&
      snapshot.currentPriceCents !== null &&
      snapshot.currentPriceCents >= snipe.max_price_cents
    ) {
      patch.status = 'error';
      patch.next_fire_time = null;
      patch.last_error = `Текущая цена ${formatRub(snapshot.currentPriceCents)} не ниже максимума ${formatRub(
        snipe.max_price_cents,
      )} — ставка невозможна`;
      this.repos.events.add(
        'error',
        'max_price_too_low',
        patch.last_error,
        snipe.id,
        snipe.max_price_cents,
      );
      void this.notifier.notify(`⚠️ <b>Лот ${snipe.item_id}</b>: ${escapeHtml(patch.last_error ?? '')}`);
    }

    // Нас перебили после собственной ставки: цена ушла выше максимума.
    if (
      snipe.status === 'placed' &&
      snapshot.currentPriceCents !== null &&
      snapshot.currentPriceCents > snipe.max_price_cents
    ) {
      patch.status = 'error';
      patch.next_fire_time = null;
      patch.last_error = `Вас перебили: текущая цена ${formatRub(
        snapshot.currentPriceCents,
      )} выше максимума ${formatRub(snipe.max_price_cents)}`;
      this.repos.events.add('error', 'outbid', patch.last_error, snipe.id, snipe.max_price_cents);
      void this.notifier.notify(`⚠️ <b>Лот ${snipe.item_id}</b>: ${escapeHtml(patch.last_error ?? '')}`);
    }

    // Блиц-цена: ставка мгновенно выкупает лот.
    if (
      snapshot.strikePriceCents === null ||
      snipe.max_price_cents < snapshot.strikePriceCents
    ) {
      this.warned.delete(snipe.id);
    }

    if (
      !this.warned.has(snipe.id) &&
      snapshot.strikePriceCents !== null &&
      snipe.max_price_cents >= snapshot.strikePriceCents
    ) {
      this.warned.add(snipe.id);
      const message = `Максимум ${formatRub(snipe.max_price_cents)} не ниже блиц-цены ${formatRub(
        snapshot.strikePriceCents,
      )}: лот будет выкуплен сразу`;
      this.repos.events.add(
        'warn',
        'strike_price_risk',
        message,
        snipe.id,
        snipe.max_price_cents,
      );
      void this.notifier.notify(`💸 <b>Лот ${snipe.item_id}</b>: ${escapeHtml(message)}`);
    }

    this.repos.snipes.update(snipe.id, patch);
  }

  /** Немедленный опрос одного лота (для импорта/диагностики). */
  async probeOne(snipe: SnipeRow): Promise<void> {
    await this.pollOne(snipe);
  }
}
