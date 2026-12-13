/** Разбор времени с meshok.net и расчёт момента выстрела. */

/** Москва — UTC+3, перехода на летнее время нет. */
export const MSK_OFFSET_MINUTES = 180;

const NAIVE_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * Приводит дату к ISO-строке UTC.
 * Поддерживает `YYYY-MM-DD HH:MM:SS` (MSK), ISO с зоной и Unix-время в секундах.
 */
export function parseMeshokDateTime(raw: unknown): Date | null {
  if (raw == null) return null;

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Unix-время в секундах (meshok иногда отдаёт так) либо миллисекунды.
    const ms = raw > 1e12 ? raw : raw * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.toUpperCase() === 'NA') return null;

  if (/^\d{10,13}$/.test(value)) {
    return parseMeshokDateTime(Number(value));
  }

  const naive = NAIVE_DATETIME.exec(value);
  if (naive) {
    const [, y, mo, d, h, mi, s] = naive;
    const utcMs =
      Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? '0')) -
      MSK_OFFSET_MINUTES * 60_000;
    return new Date(utcMs);
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function toIso(date: Date | null): string | null {
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

export function computeFireTime(endTime: Date, secondsBefore: number): Date {
  return new Date(endTime.getTime() - Math.max(0, secondsBefore) * 1000);
}

export function isDue(fireTime: Date, now: Date): boolean {
  return fireTime.getTime() <= now.getTime();
}

/** Время до конца в минутах (может быть отрицательным). */
export function minutesLeft(endTime: Date, now: Date): number {
  return (endTime.getTime() - now.getTime()) / 60_000;
}
