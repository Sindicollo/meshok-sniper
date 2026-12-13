import type { Db } from './client.js';

export interface AccountRow {
  id: number;
  login: string;
  password_enc: string | null;
  session_state: 'ok' | 'expired' | 'unknown';
  last_login_at: string | null;
  last_check_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface SnipeRow {
  id: number;
  account_id: number | null;
  url: string;
  item_id: string;
  title: string | null;
  max_price_cents: number;
  seconds_before: number;
  status: string;
  end_time: string | null;
  current_price_cents: number | null;
  bids_count: number | null;
  antisniper: number | null;
  strike_price_cents: number | null;
  next_fire_time: string | null;
  fired_at: string | null;
  last_error: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BidRow {
  id: number;
  snipe_id: number;
  amount_cents: number;
  status: string;
  message: string | null;
  screenshot_path: string | null;
  requested_at: string;
  completed_at: string | null;
}

export interface BidWithSnipeRow extends BidRow {
  snipe_title: string | null;
  snipe_item_id: string | null;
  snipe_url: string | null;
}

export interface EventRow {
  id: number;
  level: 'info' | 'warn' | 'error';
  type: string;
  snipe_id: number | null;
  amount_cents: number | null;
  message: string;
  created_at: string;
}

export interface EventWithSnipeRow extends EventRow {
  snipe_title: string | null;
  snipe_item_id: string | null;
  snipe_url: string | null;
}

export type SnipePatch = Partial<
  Pick<
    SnipeRow,
    | 'title'
    | 'status'
    | 'end_time'
    | 'current_price_cents'
    | 'bids_count'
    | 'antisniper'
    | 'strike_price_cents'
    | 'next_fire_time'
    | 'fired_at'
    | 'last_error'
    | 'last_checked_at'
    | 'max_price_cents'
    | 'seconds_before'
  >
>;

const SNIPE_PATCHABLE = new Set<keyof SnipePatch>([
  'title',
  'status',
  'end_time',
  'current_price_cents',
  'bids_count',
  'antisniper',
  'strike_price_cents',
  'next_fire_time',
  'fired_at',
  'last_error',
  'last_checked_at',
  'max_price_cents',
  'seconds_before',
]);

export class Repositories {
  readonly accounts: {
    getPrimary(): AccountRow | null;
    upsert(login: string, passwordEnc: string | null): AccountRow;
    setSession(
      id: number,
      patch: {
        state?: AccountRow['session_state'];
        lastError?: string | null;
        touchLogin?: boolean;
        touchCheck?: boolean;
      },
    ): void;
  };

  readonly snipes: {
    create(input: {
      url: string;
      itemId: string;
      title?: string | null;
      maxPriceCents: number;
      secondsBefore: number;
      accountId: number | null;
    }): SnipeRow;
    list(): SnipeRow[];
    get(id: number): SnipeRow | null;
    update(id: number, patch: SnipePatch): SnipeRow | null;
    remove(id: number): boolean;
    listForMonitor(): SnipeRow[];
    listDue(nowIso: string): SnipeRow[];
    resumeInterrupted(): number;
  };

  readonly bids: {
    create(snipeId: number, amountCents: number): BidRow;
    finish(
      id: number,
      patch: {
        status: string;
        message?: string | null;
        screenshotPath?: string | null;
      },
    ): void;
    list(limit?: number): BidWithSnipeRow[];
  };

  readonly events: {
    add(
      level: EventRow['level'],
      type: string,
      message: string,
      snipeId?: number | null,
      amountCents?: number | null,
    ): void;
    list(limit?: number): EventWithSnipeRow[];
  };

  readonly settings: {
    get(key: string): string | null;
    set(key: string, value: string): void;
    all(): Record<string, string>;
  };

  constructor(private readonly db: Db) {
    this.accounts = {
      getPrimary: () =>
        (db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 1').get() as
          AccountRow | undefined) ?? null,

      upsert: (login, passwordEnc) => {
        const now = new Date().toISOString();
        const existing = this.accounts.getPrimary();
        if (existing) {
          // Уникального логина может не быть, но аккаунт у нас один.
          db.prepare(
            `UPDATE accounts
                SET login = ?, password_enc = COALESCE(?, password_enc), updated_at = ?
              WHERE id = ?`,
          ).run(login, passwordEnc, now, existing.id);
          return this.accounts.getPrimary()!;
        }
        db.prepare(
          `INSERT INTO accounts (login, password_enc, session_state, created_at, updated_at)
           VALUES (?, ?, 'unknown', ?, ?)`,
        ).run(login, passwordEnc, now, now);
        return this.accounts.getPrimary()!;
      },

      setSession: (id, patch) => {
        const sets: string[] = ['updated_at = ?'];
        const values: unknown[] = [new Date().toISOString()];
        if (patch.state !== undefined) {
          sets.push('session_state = ?');
          values.push(patch.state);
        }
        if (patch.lastError !== undefined) {
          sets.push('last_error = ?');
          values.push(patch.lastError);
        }
        if (patch.touchLogin) {
          sets.push('last_login_at = ?');
          values.push(new Date().toISOString());
        }
        if (patch.touchCheck) {
          sets.push('last_check_at = ?');
          values.push(new Date().toISOString());
        }
        values.push(id);
        db.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`).run(...values);
      },
    };

    this.snipes = {
      create: (input) => {
        const now = new Date().toISOString();
        const result = db
          .prepare(
            `INSERT INTO snipes (account_id, url, item_id, title, max_price_cents, seconds_before, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, ?)`,
          )
          .run(
            input.accountId,
            input.url,
            input.itemId,
            input.title ?? null,
            input.maxPriceCents,
            input.secondsBefore,
            now,
            now,
          );
        return this.snipes.get(Number(result.lastInsertRowid))!;
      },

      list: () =>
        db
          .prepare('SELECT * FROM snipes ORDER BY COALESCE(end_time, created_at) ASC')
          .all() as SnipeRow[],

      get: (id) =>
        (db.prepare('SELECT * FROM snipes WHERE id = ?').get(id) as SnipeRow | undefined) ?? null,

      update: (id, patch) => {
        const entries = Object.entries(patch).filter(
          ([key, value]) => value !== undefined && SNIPE_PATCHABLE.has(key as keyof SnipePatch),
        );
        if (entries.length === 0) return this.snipes.get(id);

        const sets = entries.map(([key]) => `${key} = ?`);
        const values = entries.map(([, value]) => value as string | number | null);
        sets.push('updated_at = ?');
        values.push(new Date().toISOString());
        values.push(id);

        db.prepare(`UPDATE snipes SET ${sets.join(', ')} WHERE id = ?`).run(...values);
        return this.snipes.get(id);
      },

      remove: (id) => {
        const result = db.prepare('DELETE FROM snipes WHERE id = ?').run(id);
        return result.changes > 0;
      },

      /* Мониторим всё, что ещё живо: включая ошибочные — чтобы показывать актуальную цену и заголовок. */
      listForMonitor: () =>
        db
          .prepare(
            `SELECT * FROM snipes
              WHERE status IN ('scheduled', 'firing', 'captcha', 'placed', 'error')
              ORDER BY next_fire_time IS NULL, next_fire_time ASC`,
          )
          .all() as SnipeRow[],

      listDue: (nowIso) =>
        db
          .prepare(
            `SELECT * FROM snipes
              WHERE status IN ('scheduled')
                AND next_fire_time IS NOT NULL
                AND next_fire_time <= ?
              ORDER BY next_fire_time ASC`,
          )
          .all(nowIso) as SnipeRow[],

      /* Процесс перезапустился, пока шла ставка — не оставляем «firing» навсегда. */
      resumeInterrupted: () => {
        const result = db
          .prepare(
            `UPDATE snipes
                SET status = 'scheduled', last_error = 'Прервано рестартом сервера', updated_at = ?
              WHERE status = 'firing'`,
          )
          .run(new Date().toISOString());
        return result.changes;
      },
    };

    this.bids = {
      create: (snipeId, amountCents) => {
        const now = new Date().toISOString();
        const result = db
          .prepare(
            `INSERT INTO bids (snipe_id, amount_cents, status, requested_at)
             VALUES (?, ?, 'pending', ?)`,
          )
          .run(snipeId, amountCents, now);
        return db
          .prepare('SELECT * FROM bids WHERE id = ?')
          .get(Number(result.lastInsertRowid)) as BidRow;
      },

      finish: (id, patch) => {
        db.prepare(
          `UPDATE bids
              SET status = ?, message = ?, screenshot_path = ?, completed_at = ?
            WHERE id = ?`,
        ).run(
          patch.status,
          patch.message ?? null,
          patch.screenshotPath ?? null,
          new Date().toISOString(),
          id,
        );
      },

      list: (limit = 100) =>
        db
          .prepare(
            `SELECT b.*, s.title AS snipe_title, s.item_id AS snipe_item_id, s.url AS snipe_url
               FROM bids b
               LEFT JOIN snipes s ON s.id = b.snipe_id
              ORDER BY b.id DESC
              LIMIT ?`,
          )
          .all(Math.min(Math.max(limit, 1), 500)) as BidWithSnipeRow[],
    };

    this.events = {
      add: (level, type, message, snipeId = null, amountCents = null) => {
        db.prepare(
          'INSERT INTO events (level, type, snipe_id, amount_cents, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(level, type, snipeId, amountCents, message.slice(0, 2000), new Date().toISOString());
      },
      list: (limit = 100) =>
        db
          .prepare(
            `SELECT e.*, s.title AS snipe_title, s.item_id AS snipe_item_id, s.url AS snipe_url
               FROM events e
               LEFT JOIN snipes s ON s.id = e.snipe_id
              ORDER BY e.id DESC
              LIMIT ?`,
          )
          .all(Math.min(Math.max(limit, 1), 500)) as EventWithSnipeRow[],
    };

    this.settings = {
      get: (key) =>
        (
          db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
            { value: string } | undefined
        )?.value ?? null,
      set: (key, value) => {
        db.prepare(
          `INSERT INTO settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        ).run(key, value);
      },
      all: () => {
        const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
          key: string;
          value: string;
        }>;
        return Object.fromEntries(rows.map((row) => [row.key, row.value]));
      },
    };
  }
}
