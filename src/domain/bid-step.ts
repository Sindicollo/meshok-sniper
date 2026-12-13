/**
 * Минимальный шаг торгов на meshok.net.
 * Источник: справка площадки (см. AGENTS.md → Бизнес-правила).
 */
export function minBidStepCents(currentPriceCents: number): number {
  if (!Number.isFinite(currentPriceCents) || currentPriceCents < 0) {
    throw new Error(`Некорректная текущая цена: ${currentPriceCents}`);
  }

  const rub = currentPriceCents / 100;
  if (rub < 20) return 100; // 1 ₽
  if (rub < 60) return 200; // 2 ₽
  if (rub < 140) return 400; // 4 ₽
  if (rub < 350) return 800; // 8 ₽
  if (rub < 750) return 1500; // 15 ₽
  return Math.max(100, Math.round(currentPriceCents * 0.02)); // 2%
}
