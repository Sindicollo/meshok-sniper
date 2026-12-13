import type {
  Bid,
  BidStatus,
  EventEntry,
  Snipe,
  SnipeStatus,
  Settings,
} from '../../shared/types.js';
import type { BidWithSnipeRow, EventWithSnipeRow, SnipeRow } from '../db/repositories.js';
import type { Config } from '../config.js';
import { centsToRub } from '../domain/money.js';

const SNIPE_STATUSES: SnipeStatus[] = [
  'scheduled',
  'firing',
  'placed',
  'finished',
  'captcha',
  'error',
  'cancelled',
];

const BID_STATUSES: BidStatus[] = ['pending', 'placed', 'skipped', 'error', 'captcha'];

function asSnipeStatus(value: string): SnipeStatus {
  return (SNIPE_STATUSES as string[]).includes(value) ? (value as SnipeStatus) : 'error';
}

function asBidStatus(value: string): BidStatus {
  return (BID_STATUSES as string[]).includes(value) ? (value as BidStatus) : 'error';
}

export function toSnipe(row: SnipeRow): Snipe {
  return {
    id: row.id,
    url: row.url,
    itemId: row.item_id,
    title: row.title,
    maxPrice: centsToRub(row.max_price_cents),
    secondsBefore: row.seconds_before,
    status: asSnipeStatus(row.status),
    endTime: row.end_time,
    currentPrice: row.current_price_cents === null ? null : centsToRub(row.current_price_cents),
    bidsCount: row.bids_count,
    antiSniper: row.antisniper === null ? null : row.antisniper === 1,
    strikePrice: row.strike_price_cents === null ? null : centsToRub(row.strike_price_cents),
    nextFireTime: row.next_fire_time,
    firedAt: row.fired_at,
    lastError: row.last_error,
    lastCheckedAt: row.last_checked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toBid(row: BidWithSnipeRow): Bid {
  return {
    id: row.id,
    snipeId: row.snipe_id,
    snipeTitle: row.snipe_title,
    snipeItemId: row.snipe_item_id,
    snipeUrl: row.snipe_url,
    amount: centsToRub(row.amount_cents),
    status: asBidStatus(row.status),
    message: row.message,
    screenshotPath: row.screenshot_path,
    requestedAt: row.requested_at,
    completedAt: row.completed_at,
  };
}

export function toEvent(row: EventWithSnipeRow): EventEntry {
  return {
    id: row.id,
    level: row.level,
    type: row.type,
    snipeId: row.snipe_id,
    snipeTitle: row.snipe_title,
    snipeItemId: row.snipe_item_id,
    snipeUrl: row.snipe_url,
    amount: row.amount_cents === null ? null : centsToRub(row.amount_cents),
    message: row.message,
    createdAt: row.created_at,
  };
}

export function toSettings(
  config: Config,
  repos: {
    settings: { get(key: string): string | null };
  },
): Settings {
  const defaultSecondsBefore = Number(
    repos.settings.get('default_seconds_before') ?? config.defaultSecondsBefore,
  );
  const method = repos.settings.get('monitor_method') ?? config.monitorMethod;

  return {
    defaultSecondsBefore: Number.isFinite(defaultSecondsBefore)
      ? defaultSecondsBefore
      : config.defaultSecondsBefore,
    telegramChatId: repos.settings.get('telegram_chat_id') ?? config.telegramChatId ?? '',
    telegramEnabled: (repos.settings.get('telegram_enabled') ?? 'true') !== 'false',
    telegramTokenSet: Boolean(config.telegramBotToken),
    monitorMethod: method === 'seller' ? 'seller' : 'auto',
    sellerApiKeySet: Boolean(config.sellerApiKey),
  };
}
