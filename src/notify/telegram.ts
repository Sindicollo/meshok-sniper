import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import type { Repositories } from '../db/repositories.js';

const TELEGRAM_API = 'https://api.telegram.org';

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Уведомления в Telegram. Токен — только из env (секрет), chatId можно
 * задать в настройках UI. Ошибки отправки не должны ломать снайп.
 */
export class TelegramNotifier {
  constructor(
    private readonly config: Config,
    private readonly repos: Repositories,
    private readonly logger: Logger,
  ) {}

  isEnabled(): boolean {
    const enabled = this.repos.settings.get('telegram_enabled') !== 'false';
    return enabled && Boolean(this.config.telegramBotToken) && Boolean(this.chatId());
  }

  private chatId(): string {
    return this.repos.settings.get('telegram_chat_id') ?? this.config.telegramChatId ?? '';
  }

  async notify(text: string): Promise<void> {
    if (!this.isEnabled()) return;

    const token = this.config.telegramBotToken;
    if (!token) return;

    try {
      const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.chatId(),
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        this.logger.warn(
          { status: response.status, body: await response.text().catch(() => '') },
          'Telegram ответил ошибкой',
        );
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'Не удалось отправить уведомление в Telegram');
    }
  }
}
