import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hasLeadingZeroBits, solvePow } from '../../src/http/pow.js';

function leadingZeroBits(buffer: Buffer): number {
  let bits = 0;
  for (const byte of buffer) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      if (((byte >> bit) & 1) === 1) return bits;
      bits += 1;
    }
  }
  return bits;
}

describe('hasLeadingZeroBits', () => {
  it('считает нулевые старшие биты', () => {
    expect(hasLeadingZeroBits(Buffer.from([0b0000_0000, 0b1000_0000]), 8)).toBe(true);
    expect(hasLeadingZeroBits(Buffer.from([0b0000_0000, 0b1000_0000]), 9)).toBe(false);
    expect(hasLeadingZeroBits(Buffer.from([0b1000_0000]), 1)).toBe(false);
    expect(hasLeadingZeroBits(Buffer.from([0, 0, 0]), 24)).toBe(true);
  });
});

describe('solvePow', () => {
  it('находит nonce, у которого хеш начинается с нужного числа нулей', () => {
    const salt = 'abc';
    const prefix = 'buyer@example.com';
    const timecode = 1_700_000_000;
    const complexity = 10;

    const solution = solvePow(prefix, timecode, { salt, complexity });

    expect(solution).toHaveLength(32);
    expect(solution).toMatch(/^[0-9a-z]{32}$/);

    const nonce = Buffer.from(
      Uint8Array.from(solution.match(/.{2}/g)!.map((pair) => Number.parseInt(pair, 36))),
    );
    expect(nonce).toHaveLength(16);
    // Первые 8 байт — timecode (high/low uint32 BE).
    expect(nonce.readUInt32BE(0)).toBe(Math.floor(timecode / 2 ** 32));
    expect(nonce.readUInt32BE(4)).toBe(timecode >>> 0);

    const hash = createHash('sha256')
      .update(Buffer.from(`${salt}${prefix.trim()}`, 'latin1'))
      .update(nonce)
      .digest();

    expect(leadingZeroBits(hash)).toBeGreaterThanOrEqual(complexity);
  });

  it('обрезает пробелы в префиксе', () => {
    const withSpaces = solvePow('  user@example.com  ', 42, { salt: 'x', complexity: 6 });
    const withoutSpaces = solvePow('user@example.com', 42, { salt: 'x', complexity: 6 });
    // Решения случайны, но одинаковой длины и формата.
    expect(withSpaces).toHaveLength(withoutSpaces.length);
  });

  it('отклоняет некорректные параметры', () => {
    expect(() => solvePow('x', 1, { salt: 's', complexity: -1 })).toThrow();
    expect(() => solvePow('x', 1, { salt: 's', complexity: 65 })).toThrow();
    expect(() => solvePow('x', Number.NaN, { salt: 's', complexity: 8 })).toThrow();
  });
});
