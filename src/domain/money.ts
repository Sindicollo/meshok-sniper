/** Работа с деньгами. Внутри проекта суммы хранятся в копейках (integer). */

export function rubToCents(value: number | string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Некорректная сумма');
    return Math.round(value * 100);
  }
  const normalized = value.replace(/\s/g, '').replace(',', '.');
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) throw new Error(`Некорректная сумма: ${value}`);
  return Math.round(parsed * 100);
}

export function centsToRub(cents: number): number {
  return Math.round(cents) / 100;
}

export function formatRub(cents: number): string {
  const rub = centsToRub(cents);
  return new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency: 'RUB',
    minimumFractionDigits: 2,
  }).format(rub);
}

/** Минимально допустимая ставка: текущая цена + минимальный шаг. */
export function minAllowedBidCents(currentPriceCents: number, stepCents: number): number {
  return currentPriceCents + stepCents;
}

/**
 * Разбирает сумму из ответа API («1 234,56 ₽», 42, "42.00") в копейки.
 * Возвращает null, если число извлечь не удалось.
 */
export function parseMoneyToCents(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value * 100);
  }
  if (typeof value !== 'string') return null;

  const cleaned = value
    .replace(/[\s\u00a0]/g, '')
    .replace(',', '.')
    .replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}
