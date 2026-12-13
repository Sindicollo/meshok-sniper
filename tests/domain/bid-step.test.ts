import { describe, expect, it } from 'vitest';
import { minBidStepCents } from '../../src/domain/bid-step.js';
import {
  formatRub,
  minAllowedBidCents,
  parseMoneyToCents,
  rubToCents,
  centsToRub,
} from '../../src/domain/money.js';

describe('minBidStepCents', () => {
  it('использует шаг 1 ₽ до 20 ₽', () => {
    expect(minBidStepCents(0)).toBe(100);
    expect(minBidStepCents(rubToCents(19.99))).toBe(100);
  });

  it('переключается на 2, 4, 8 и 15 ₽ по порогам', () => {
    expect(minBidStepCents(rubToCents(20))).toBe(200);
    expect(minBidStepCents(rubToCents(59.99))).toBe(200);
    expect(minBidStepCents(rubToCents(60))).toBe(400);
    expect(minBidStepCents(rubToCents(139))).toBe(400);
    expect(minBidStepCents(rubToCents(140))).toBe(800);
    expect(minBidStepCents(rubToCents(349))).toBe(800);
    expect(minBidStepCents(rubToCents(350))).toBe(1500);
    expect(minBidStepCents(rubToCents(749))).toBe(1500);
  });

  it('для цен от 750 ₽ берёт 2%', () => {
    expect(minBidStepCents(rubToCents(750))).toBe(1500);
    expect(minBidStepCents(rubToCents(1000))).toBe(2000);
    expect(minBidStepCents(rubToCents(2500))).toBe(5000);
  });

  it('не даёт шаг меньше рубля на больших суммах', () => {
    expect(minBidStepCents(100)).toBe(100);
  });

  it('отбрасывает некорректные значения', () => {
    expect(() => minBidStepCents(Number.NaN)).toThrow();
    expect(() => minBidStepCents(-1)).toThrow();
  });
});

describe('деньги', () => {
  it('переводит рубли со строкой и запятой в копейки', () => {
    expect(rubToCents('1 234,56')).toBe(123456);
    expect(rubToCents('42')).toBe(4200);
    expect(rubToCents(19.99)).toBe(1999);
  });

  it('округляет до копеек, а не усекает', () => {
    expect(rubToCents(0.005)).toBe(1);
    expect(centsToRub(1999)).toBe(19.99);
  });

  it('форматирует сумму в рублях', () => {
    expect(formatRub(123456)).toContain('1');
    expect(formatRub(123456)).toContain('₽');
  });

  it('считает минимально допустимую ставку', () => {
    expect(minAllowedBidCents(12000, 400)).toBe(12400);
  });
});

describe('parseMoneyToCents', () => {
  it('понимает числа, строки с пробелами и запятой', () => {
    expect(parseMoneyToCents(42)).toBe(4200);
    expect(parseMoneyToCents('42.00')).toBe(4200);
    expect(parseMoneyToCents('1 234,56 ₽')).toBe(123456);
    expect(parseMoneyToCents('1\u00a0234,56')).toBe(123456);
  });

  it('возвращает null для мусора', () => {
    expect(parseMoneyToCents('нет цены')).toBeNull();
    expect(parseMoneyToCents(null)).toBeNull();
    expect(parseMoneyToCents(-5)).toBeNull();
  });
});
