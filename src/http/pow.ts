import { createHash, randomInt } from 'node:crypto';

export interface PowParameters {
  /** Сколько старших бит хеша должны быть нулевыми. */
  complexity: number;
  /** Серверная соль из конфигурации сайта. */
  salt: string;
}

/**
 * Proof-of-work meshok.net: ищем 16-байтовый nonce, у которого
 * sha256(salt + prefix + nonce) начинается с `complexity` нулевых бит.
 * Первые 8 байт nonce — timecode (uint32 BE high/low), остальные случайные.
 */
export function solvePow(prefix: string, timecode: number, params: PowParameters): string {
  if (!Number.isInteger(params.complexity) || params.complexity < 0 || params.complexity > 64) {
    throw new Error(`Некорректная сложность PoW: ${params.complexity}`);
  }
  if (!Number.isFinite(timecode) || timecode < 0) {
    throw new Error(`Некорректный timecode: ${timecode}`);
  }

  const prefixed = Buffer.from(Uint8Array.from(saltWithPrefix(params.salt, prefix)));
  const high = Math.floor(timecode / 2 ** 32);
  const low = timecode >>> 0;
  const nonce = Buffer.alloc(16);

  // Ограничение на случай неправильной сложности, чтобы не зациклиться навсегда.
  const maxAttempts = 20_000_000;
  const hash = createHash('sha256');

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    nonce.writeUInt32BE(high, 0);
    nonce.writeUInt32BE(low, 4);
    nonce.writeUInt32BE(randomInt(0, 2 ** 32) >>> 0, 8);
    nonce.writeUInt32BE(randomInt(0, 2 ** 32) >>> 0, 12);

    const digest = hash.copy().update(prefixed).update(nonce).digest();
    if (hasLeadingZeroBits(digest, params.complexity)) {
      return [...nonce].map((byte) => byte.toString(36).padStart(2, '0')).join('');
    }
  }

  throw new Error(`Не удалось решить PoW за ${maxAttempts} попыток`);
}

/**
 * В браузерном коде соль и email склеиваются как JS-строка, а затем каждый
 * символ переводится в байт `charCodeAt % 256`. Повторяем это поведение.
 */
function saltWithPrefix(salt: string, prefix: string): number[] {
  const combined = `${salt}${prefix.trim()}`;
  return [...combined].map((char) => char.charCodeAt(0) % 256);
}

export function hasLeadingZeroBits(hash: Buffer, complexity: number): boolean {
  let checked = 0;
  for (const byte of hash) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      if (checked >= complexity) return true;
      if (((byte >> bit) & 1) === 1) return false;
      checked += 1;
    }
  }
  return true;
}
