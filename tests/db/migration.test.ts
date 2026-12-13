import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/client.js';
import { SCHEMA_SQL } from '../../src/db/schema.js';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeOldDatabase(path: string): void {
  const db = new Database(path);
  db.exec(SCHEMA_SQL);

  // Имитируем базу, созданную до появления этих колонок.
  db.exec('ALTER TABLE snipes DROP COLUMN title');
  db.exec('ALTER TABLE events DROP COLUMN amount_cents');

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO snipes (id, url, item_id, max_price_cents, seconds_before, status, created_at, updated_at)
     VALUES (1, 'https://meshok.net/item/1', '1', 440000, 30, 'scheduled', ?, ?)`,
  ).run(now, now);
  db.prepare(
    "INSERT INTO events (level, type, snipe_id, message, created_at) VALUES ('info', 'snipe_created', 1, 'Добавлен лот', ?)",
  ).run(now);
  db.close();
}

describe('миграции БД', () => {
  it('добавляет title и дозаливает сумму в старые события', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meshok-migrate-'));
    dirs.push(dir);
    const path = join(dir, 'sniper.db');

    makeOldDatabase(path);
    const db = openDatabase(path);

    const snipeColumns = db.prepare('PRAGMA table_info(snipes)').all() as Array<{ name: string }>;
    expect(snipeColumns.some((column) => column.name === 'title')).toBe(true);

    const event = db.prepare('SELECT amount_cents, type FROM events WHERE id = 1').get() as {
      amount_cents: number | null;
      type: string;
    };
    expect(event.type).toBe('snipe_created');
    expect(event.amount_cents).toBe(440000);

    db.close();
  });

  it('не перезаписывает дозалитые суммы при повторном старте', () => {
    const dir = mkdtempSync(join(tmpdir(), 'meshok-migrate-'));
    dirs.push(dir);
    const path = join(dir, 'sniper.db');

    makeOldDatabase(path);
    openDatabase(path).close();

    const second = openDatabase(path);
    second.prepare('UPDATE snipes SET max_price_cents = 999900 WHERE id = 1').run();
    second
      .prepare(
        "INSERT INTO events (level, type, snipe_id, message, created_at) VALUES ('info', 'snipe_created', 1, 'new event', '2000-01-01T00:00:00.000Z')",
      )
      .run();
    second.close();

    const third = openDatabase(path);
    const filled = third.prepare('SELECT amount_cents FROM events WHERE id = 1').get() as {
      amount_cents: number;
    };
    expect(filled.amount_cents).toBe(440000);

    // Событие, созданное уже после миграции, не должно дозаливаться.
    const newEvent = third.prepare('SELECT amount_cents FROM events WHERE message = ?').get(
      'new event',
    ) as { amount_cents: number | null };
    expect(newEvent.amount_cents).toBeNull();

    third.close();
  });
});
