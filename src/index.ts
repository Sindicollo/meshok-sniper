import { chmodSync, mkdirSync } from 'node:fs';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { SecretBox, resolveEncryptionKey } from './crypto.js';
import { openDatabase } from './db/client.js';
import { Repositories } from './db/repositories.js';
import { MeshokApi } from './http/meshok-api.js';
import { AccountService } from './auth/account-service.js';
import { HttpItemProvider } from './monitor/providers/http-provider.js';
import { ProviderChain } from './monitor/providers/chain.js';
import { MonitorService } from './monitor/monitor-service.js';
import { BidExecutor } from './bid/bid-executor.js';
import { Scheduler } from './scheduler/scheduler.js';
import { TelegramNotifier } from './notify/telegram.js';
import { buildServer } from './server.js';
import { extractItemId } from './site/meshok.js';
import { AppError } from './errors.js';
import type { ProbeResult } from '../shared/types.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);

  // Секреты и БД должны быть доступны только владельцу процесса.
  process.umask(0o077);
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(config.dataDir, 0o700);
  } catch {
    // На некоторых bind-mount'ах chmod недоступен — не критично.
  }

  const encryptionKey = resolveEncryptionKey(config.dataDir, config.encryptionKey);
  const secretBox = new SecretBox(encryptionKey);

  const db = openDatabase(config.dbPath);
  const repos = new Repositories(db);
  const resumed = repos.snipes.resumeInterrupted();
  if (resumed > 0) {
    logger.warn({ count: resumed }, 'Восстановлены снайпы, прерванные рестартом');
  }

  const api = new MeshokApi({
    baseUrl: config.meshokBaseUrl,
    userAgent: config.userAgent,
    cookiePath: config.cookiePath,
    timeoutMs: config.httpTimeoutMs,
    proxyUrl: config.proxyUrl,
    logger,
  });

  const accountService = new AccountService(api, repos, secretBox, logger);
  const notifier = new TelegramNotifier(config, repos, logger);

  const httpProvider = new HttpItemProvider(api);
  const chain = new ProviderChain(
    httpProvider,
    config.sellerApiKey,
    repos,
    config.monitorMethod,
    logger,
  );

  const monitor = new MonitorService(repos, [chain], config, logger, notifier);
  const bidExecutor = new BidExecutor(api, logger);
  const scheduler = new Scheduler(repos, bidExecutor, accountService, notifier, logger);

  const probe = async (url: string): Promise<ProbeResult> => {
    const itemId = extractItemId(url);
    if (!itemId) throw new AppError('Не удалось найти id лота в ссылке', 'invalid_url', 422);

    const startedAt = Date.now();
    const lot = await api.getLot(itemId);

    return {
      url,
      itemId,
      snapshot: {
        endTime: lot.endDate,
        currentPrice: Number.isFinite(lot.price) ? lot.price : null,
        bidsCount: lot.bidsCount ?? null,
        antiSniper: Boolean(lot.isAntisniperEnabled),
        strikePrice: lot.strikePrice > 0 ? lot.strikePrice : null,
        source: 'http-api',
      },
      attempts: [{ provider: 'http-api', ok: true, durationMs: Date.now() - startedAt }],
      pageTitle: lot.title ?? null,
      screenshotPath: null,
    };
  };

  const app = await buildServer({
    config,
    logger,
    repos,
    accountService,
    scheduler,
    monitor,
    notifier,
    probe,
  });

  await app.listen({ host: config.host, port: config.port });
  logger.info({ port: config.port, env: config.env }, 'Сервер снайпера запущен');

  scheduler.start();
  monitor.start();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Останавливаем снайпер');
    await scheduler.stopAndDrain(8_000);
    await monitor.stop();
    await app.close().catch(() => {});
    api.cookies.flush();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('Не удалось запустить снайпер:', error);
  process.exit(1);
});
