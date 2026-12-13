import { describe, expect, it } from 'vitest';
import {
  computeFireTime,
  isDue,
  minutesLeft,
  parseMeshokDateTime,
  toIso,
} from '../../src/domain/timing.js';

describe('parseMeshokDateTime', () => {
  it('трактует дату без зоны как московское время', () => {
    const date = parseMeshokDateTime('2026-03-08 22:14:34');
    expect(date?.toISOString()).toBe('2026-03-08T19:14:34.000Z');
  });

  it('понимает ISO с зоной', () => {
    const date = parseMeshokDateTime('2026-12-12T18:00:00+03:00');
    expect(date?.toISOString()).toBe('2026-12-12T15:00:00.000Z');
  });

  it('понимает Unix-время в секундах и миллисекундах', () => {
    expect(parseMeshokDateTime(1_767_225_600)?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(parseMeshokDateTime(1_767_225_600_000)?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('возвращает null для пустых и некорректных значений', () => {
    expect(parseMeshokDateTime(null)).toBeNull();
    expect(parseMeshokDateTime(undefined)).toBeNull();
    expect(parseMeshokDateTime('NA')).toBeNull();
    expect(parseMeshokDateTime('')).toBeNull();
    expect(parseMeshokDateTime('не дата')).toBeNull();
  });
});

describe('расчёт выстрела', () => {
  const end = new Date('2026-12-12T15:00:00.000Z');

  it('вычитает секунды из времени окончания', () => {
    expect(computeFireTime(end, 30).toISOString()).toBe('2026-12-12T14:59:30.000Z');
  });

  it('не допускает отрицательное смещение', () => {
    expect(computeFireTime(end, -10).toISOString()).toBe(end.toISOString());
  });

  it('считает время наступившим', () => {
    expect(isDue(new Date('2026-12-12T14:59:30Z'), new Date('2026-12-12T14:59:31Z'))).toBe(true);
    expect(isDue(new Date('2026-12-12T14:59:30Z'), new Date('2026-12-12T14:59:29Z'))).toBe(false);
  });

  it('измеряет остаток в минутах', () => {
    expect(minutesLeft(new Date('2026-12-12T15:00:00Z'), new Date('2026-12-12T14:55:00Z'))).toBe(5);
  });

  it('сериализует дату либо null', () => {
    expect(toIso(end)).toBe('2026-12-12T15:00:00.000Z');
    expect(toIso(null)).toBeNull();
    expect(toIso(new Date('broken'))).toBeNull();
  });
});
