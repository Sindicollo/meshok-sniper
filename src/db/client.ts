import Database from 'better-sqlite3';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA_SQL } from './schema.js';

export type Db = Database.Database;

export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path);

  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(SCHEMA_SQL);

  // Аддитивные миграции для баз, созданных до появления колонки.
  migrateColumns(db);

  if (path !== ':memory:') {
    for (const file of [path, `${path}-wal`, `${path}-shm`]) {
      try {
        chmodSync(file, 0o600);
      } catch {
        // Файл мог ещё не создаться или ФС не поддерживает chmod.
      }
    }
  }
  return db;
}

function migrateColumns(db: Db): void {
  const columns = db.prepare('PRAGMA table_info(snipes)').all() as Array<{ name: string }>;
  const names = new Set(columns.map((column) => column.name));

  if (!names.has('title')) {
    db.exec('ALTER TABLE snipes ADD COLUMN title TEXT');
  }

  const eventColumns = db.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>;
  const eventNames = new Set(eventColumns.map((column) => column.name));
  if (!eventNames.has('amount_cents')) {
    db.exec('ALTER TABLE events ADD COLUMN amount_cents INTEGER');

    // Разовая подсветка старых событий по ставкам: берём сумму ближайшей
    // предшествующей ставки того же снайпа.
    db.exec(`
      UPDATE events
         SET amount_cents = (
           SELECT b.amount_cents
             FROM bids b
            WHERE b.snipe_id = events.snipe_id
              AND b.requested_at <= events.created_at
            ORDER BY b.id DESC
            LIMIT 1
         )
       WHERE amount_cents IS NULL
         AND snipe_id IS NOT NULL
         AND type IN ('bid_started', 'bid_placed', 'bid_failed', 'bid_exception', 'captcha')
    `);
  }

  backfillEventAmounts(db);
}

/**
 * Разовая дозаливка сумм для событий, созданных до появления amount_cents:
 * создание/перевзвод/отмена снайпа и предупреждения о цене.
 */
function backfillEventAmounts(db: Db): void {
  const marker = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('events_amount_backfill_v1') as { value: string } | undefined;
  if (marker) return;

  db.exec(`
    UPDATE events
       SET amount_cents = (
         SELECT s.max_price_cents
           FROM snipes s
          WHERE s.id = events.snipe_id
       )
     WHERE amount_cents IS NULL
       AND snipe_id IS NOT NULL
       AND type IN ('snipe_created', 'snipe_rearmed', 'snipe_cancelled', 'max_price_too_low', 'strike_price_risk')
  `);

  // «Вас перебили»: сумма — наша ставка, ближайшая до события.
  db.exec(`
    UPDATE events
       SET amount_cents = (
         SELECT b.amount_cents
           FROM bids b
          WHERE b.snipe_id = events.snipe_id
            AND b.requested_at <= events.created_at
          ORDER BY b.id DESC
          LIMIT 1
       )
     WHERE amount_cents IS NULL
       AND snipe_id IS NOT NULL
       AND type = 'outbid'
  `);

  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run('events_amount_backfill_v1', new Date().toISOString());
}
