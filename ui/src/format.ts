const MSK = 'Europe/Moscow';

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: MSK,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const dateTimeShortFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: MSK,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const moneyFormatter = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormatter.format(date);
}

export function formatDateTimeShort(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeShortFormatter.format(date);
}

export function formatMoney(value: number | null): string {
  if (value === null) return '—';
  return `${moneyFormatter.format(value)} ₽`;
}

/** Остаток до момента; отрицательный — уже прошёл. */
export function formatCountdown(iso: string | null, now: number): string {
  if (!iso) return '—';
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '—';

  const diff = Math.round((target - now) / 1000);
  const sign = diff < 0 ? '−' : '';
  const abs = Math.abs(diff);

  const seconds = abs % 60;
  const minutes = Math.floor(abs / 60) % 60;
  const hours = Math.floor(abs / 3600) % 24;
  const days = Math.floor(abs / 86400);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}д`);
  if (days > 0 || hours > 0) parts.push(`${hours}ч`);
  parts.push(`${minutes}м`);
  parts.push(`${String(seconds).padStart(2, '0')}с`);

  return `${sign}${parts.join(' ')}`;
}
