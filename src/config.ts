import { z } from 'zod';

const booleanish = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((value) => value === 'true' || value === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATA_DIR: z.string().default('./data'),
  DB_PATH: z.string().optional(),
  UI_DIR: z.string().default('./public'),

  /** Ключ шифрования секретов: 64 hex-символа. */
  ENCRYPTION_KEY: z.string().optional(),

  /** Базовый URL сайта и User-Agent для HTTP-запросов к meshok.net. */
  MESHOK_BASE_URL: z.string().url().default('https://meshok.net'),
  MESHOK_USER_AGENT: z
    .string()
    .default(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36',
    ),
  HTTP_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(20_000),
  /** Доверять X-Forwarded-* только за обратным прокси (Caddy). */
  TRUST_PROXY: booleanish,

  /** HTTP(S)-прокси на случай, если Cloudflare блокирует IP сервера. */
  MESHOK_PROXY_URL: z.string().url().optional(),

  /** Как получать состояние лота: auto (внутренний JSON-API) или seller (sAPI). */
  MESHOK_MONITOR_METHOD: z.enum(['auto', 'seller']).default('auto'),
  MESHOK_SELLER_API_KEY: z.string().optional(),

  MONITOR_INTERVAL_MS: z.coerce.number().int().min(1_000).default(8_000),
  MONITOR_FAST_INTERVAL_MS: z.coerce.number().int().min(250).default(1_500),
  /** За сколько минут до конца переходить на быстрый опрос. */
  MONITOR_FAST_WINDOW_MINUTES: z.coerce.number().positive().default(2),

  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),

  DEFAULT_SECONDS_BEFORE: z.coerce.number().int().min(3).max(600).default(30),
});

export type Config = {
  env: 'development' | 'production' | 'test';
  host: string;
  port: number;
  logLevel: string;
  dataDir: string;
  dbPath: string;
  uiDir: string;
  encryptionKey: string | null;
  meshokBaseUrl: string;
  userAgent: string;
  httpTimeoutMs: number;
  proxyUrl: string | null;
  trustProxy: boolean;
  monitorMethod: 'auto' | 'seller';
  sellerApiKey: string | null;
  monitorIntervalMs: number;
  monitorFastIntervalMs: number;
  monitorFastWindowMinutes: number;
  telegramBotToken: string | null;
  telegramChatId: string | null;
  defaultSecondsBefore: number;
  cookiePath: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse(env);
  const dataDir = parsed.DATA_DIR;

  return {
    env: parsed.NODE_ENV,
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    dataDir,
    dbPath: parsed.DB_PATH ?? `${dataDir}/sniper.db`,
    uiDir: parsed.UI_DIR,
    encryptionKey: parsed.ENCRYPTION_KEY ?? null,
    meshokBaseUrl: parsed.MESHOK_BASE_URL.replace(/\/+$/, ''),
    userAgent: parsed.MESHOK_USER_AGENT,
    httpTimeoutMs: parsed.HTTP_TIMEOUT_MS,
    proxyUrl: parsed.MESHOK_PROXY_URL ?? null,
    trustProxy: parsed.TRUST_PROXY,
    monitorMethod: parsed.MESHOK_MONITOR_METHOD,
    sellerApiKey: parsed.MESHOK_SELLER_API_KEY ?? null,
    monitorIntervalMs: parsed.MONITOR_INTERVAL_MS,
    monitorFastIntervalMs: parsed.MONITOR_FAST_INTERVAL_MS,
    monitorFastWindowMinutes: parsed.MONITOR_FAST_WINDOW_MINUTES,
    telegramBotToken: parsed.TELEGRAM_BOT_TOKEN ?? null,
    telegramChatId: parsed.TELEGRAM_CHAT_ID ?? null,
    defaultSecondsBefore: parsed.DEFAULT_SECONDS_BEFORE,
    cookiePath: `${dataDir}/cookies.json`,
  };
}
