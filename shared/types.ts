/**
 * Типы, общие для API и UI. Единственный источник правды по контракту.
 */

export type SnipeStatus =
  'scheduled' | 'firing' | 'placed' | 'finished' | 'captcha' | 'error' | 'cancelled';

export type BidStatus = 'pending' | 'placed' | 'skipped' | 'error' | 'captcha';

export type MonitorMethod = 'auto' | 'seller';

export interface Snipe {
  id: number;
  url: string;
  itemId: string;
  title: string | null;
  maxPrice: number;
  secondsBefore: number;
  status: SnipeStatus;
  endTime: string | null;
  currentPrice: number | null;
  bidsCount: number | null;
  antiSniper: boolean | null;
  strikePrice: number | null;
  nextFireTime: string | null;
  firedAt: string | null;
  lastError: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Bid {
  id: number;
  snipeId: number;
  snipeTitle: string | null;
  snipeItemId: string | null;
  snipeUrl: string | null;
  amount: number;
  status: BidStatus;
  message: string | null;
  screenshotPath: string | null;
  requestedAt: string;
  completedAt: string | null;
}

export interface EventEntry {
  id: number;
  level: 'info' | 'warn' | 'error';
  type: string;
  snipeId: number | null;
  snipeTitle: string | null;
  snipeItemId: string | null;
  snipeUrl: string | null;
  amount: number | null;
  message: string;
  createdAt: string;
}

export interface SessionInfo {
  login: string | null;
  passwordSet: boolean;
  state: 'ok' | 'expired' | 'unknown';
  lastLoginAt: string | null;
  lastCheckAt: string | null;
  lastError: string | null;
}

export interface Settings {
  defaultSecondsBefore: number;
  telegramChatId: string;
  telegramEnabled: boolean;
  telegramTokenSet: boolean;
  monitorMethod: MonitorMethod;
  sellerApiKeySet: boolean;
}

export interface ProbeResult {
  url: string;
  itemId: string | null;
  snapshot: {
    endTime: string | null;
    currentPrice: number | null;
    bidsCount: number | null;
    antiSniper: boolean | null;
    strikePrice: number | null;
    source: string;
  };
  attempts: Array<{ provider: string; ok: boolean; error?: string; durationMs: number }>;
  pageTitle: string | null;
  screenshotPath: string | null;
}

export interface SnipeInput {
  url: string;
  maxPrice: number;
  secondsBefore?: number;
}

export interface SnipesResponse {
  items: Snipe[];
}

export interface ApiError {
  error: string;
  details?: unknown;
}
