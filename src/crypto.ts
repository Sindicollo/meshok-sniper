import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_FILE = '.encryption-key';

function deriveKey(secret: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(secret)) {
    throw new Error(
      'ENCRYPTION_KEY должен содержать 64 hex-символа (32 байта). Парольные фразы не поддерживаются.',
    );
  }
  return Buffer.from(secret, 'hex');
}

export class SecretBox {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (!secret) throw new Error('Пустой ключ шифрования');
    this.key = deriveKey(secret);
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decrypt(payload: string): string {
    const parts = payload.split('.');
    if (parts.length !== 4 || parts[0] !== VERSION) {
      throw new Error('Неподдерживаемый формат секрета');
    }
    const [, ivB64, tagB64, dataB64] = parts as [string, string, string, string];
    const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}

/**
 * Ключ берётся из env; если его нет — создаётся и сохраняется в data-каталоге.
 * Файл с ключом нельзя терять: иначе сохранённые секреты не расшифровать.
 */
export function resolveEncryptionKey(dataDir: string, fromEnv: string | null): string {
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();

  const keyPath = join(dataDir, KEY_FILE);
  if (existsSync(keyPath)) return readFileSync(keyPath, 'utf8').trim();

  mkdirSync(dirname(keyPath), { recursive: true });
  const generated = randomBytes(32).toString('hex');
  writeFileSync(keyPath, generated, { mode: 0o600 });
  return generated;
}
