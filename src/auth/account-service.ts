import type { Repositories } from '../db/repositories.js';
import type { SecretBox } from '../crypto.js';
import type { Logger } from '../logger.js';
import type { SessionInfo } from '../../shared/types.js';
import type { MeshokApi } from '../http/meshok-api.js';
import { MeshokApiError, isAuthorizationError } from '../http/meshok-api.js';
import { AppError, CaptchaRequiredError, NotLoggedInError } from '../errors.js';

const LOGIN_ERROR_CODES: Record<number, string> = {
  2: 'Неверный e-mail или пароль',
  3: 'Мешок запросил CAPTCHA при входе. Попробуйте ещё раз через минуту или войдите с другого IP.',
  4: 'Слишком давно не входили в аккаунт — требуется подтверждение',
  5: 'Требуется код подтверждения по SMS',
  6: 'Требуется код подтверждения по e-mail',
  7: 'Превышено число попыток ввода кода',
  8: 'Неверный код подтверждения',
  9: 'Не удалось отправить SMS с кодом',
  10: 'Аккаунт заблокирован администрацией',
  11: 'Домен e-mail запрещён на Мешке',
  12: 'Требуется подтверждение звонком',
  13: 'Требуется привязать номер телефона',
};

/**
 * Авторизация на meshok.net по логину и паролю через внутренний API.
 * Вход через Google не автоматизируется — пользователю нужно задать пароль в профиле.
 */
export class AccountService {
  constructor(
    private readonly api: MeshokApi,
    private readonly repos: Repositories,
    private readonly secretBox: SecretBox,
    private readonly logger: Logger,
  ) {}

  getSessionInfo(): SessionInfo {
    const account = this.repos.accounts.getPrimary();
    return {
      login: account?.login ?? null,
      passwordSet: Boolean(account?.password_enc),
      state: account?.session_state ?? 'unknown',
      lastLoginAt: account?.last_login_at ?? null,
      lastCheckAt: account?.last_check_at ?? null,
      lastError: account?.last_error ?? null,
    };
  }

  saveCredentials(login: string, password: string | undefined): SessionInfo {
    const normalizedLogin = login.trim();
    if (!normalizedLogin) throw new AppError('Логин не может быть пустым', 'invalid_login');

    const encrypted = password && password.length > 0 ? this.secretBox.encrypt(password) : null;
    this.repos.accounts.upsert(normalizedLogin, encrypted);
    return this.getSessionInfo();
  }

  async login(passwordOverride?: string): Promise<SessionInfo> {
    const account = this.repos.accounts.getPrimary();
    if (!account) throw new AppError('Сначала укажите логин и пароль', 'credentials_missing', 409);

    const password = passwordOverride ?? this.decryptPassword(account.password_enc);
    if (!password) {
      throw new AppError(
        'Пароль не сохранён. Задайте пароль meshok в настройках (вход через Google не автоматизируется).',
        'password_missing',
        409,
      );
    }

    try {
      await this.api.login(account.login, password);
      this.repos.accounts.setSession(account.id, {
        state: 'ok',
        lastError: null,
        touchLogin: true,
        touchCheck: true,
      });
      this.logger.info({ login: account.login }, 'Успешный вход на meshok.net');
      return this.getSessionInfo();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.repos.accounts.setSession(account.id, {
        state: 'expired',
        lastError: message,
        touchCheck: true,
      });
      this.logger.warn({ err: error }, 'Ошибка входа на meshok.net');

      if (error instanceof MeshokApiError) {
        if (error.errorName === 'CaptchaRequired') {
          throw new CaptchaRequiredError(message);
        }
        if (error.errorName === 'LoginError') {
          const code = error.info?.code ?? error.code ?? null;
          throw new NotLoggedInError(
            code !== null ? (LOGIN_ERROR_CODES[code] ?? message) : message,
          );
        }
        if (error.errorName === 'BotChallenge') {
          throw new AppError(
            'Cloudflare требует проверку браузера. Откройте meshok.net в браузере, пройдите проверку и повторите вход.',
            'bot_challenge',
            502,
          );
        }
      }
      throw error;
    }
  }

  async checkSession(): Promise<SessionInfo> {
    const account = this.repos.accounts.getPrimary();
    if (!account) return this.getSessionInfo();

    try {
      const user = await this.api.getUser();
      this.repos.accounts.setSession(account.id, {
        state: user ? 'ok' : 'expired',
        lastError: user ? null : 'Сессия истекла — требуется повторный вход',
        touchCheck: true,
      });
    } catch (error) {
      this.repos.accounts.setSession(account.id, {
        state: 'expired',
        lastError: error instanceof Error ? error.message : String(error),
        touchCheck: true,
      });
    }

    return this.getSessionInfo();
  }

  /**
   * Вход без пароля: импорт cookies из браузера, где пользователь уже авторизован.
   * Решает случаи Google-входа и CAPTCHA на API-логине.
   */
  async importSession(cookieHeader: string): Promise<SessionInfo> {
    const header = cookieHeader.trim();
    if (!header) {
      throw new AppError('Вставьте cookie из браузера', 'cookie_required', 422);
    }

    const account = this.repos.accounts.getPrimary();

    try {
      const user = await this.api.importSessionCookie(header);
      if (!user) {
        throw new NotLoggedInError(
          'Cookie не подтвердили сессию. Скопируйте заголовок Cookie из запроса к meshok.net заново.',
        );
      }

      const login = extractUserLogin(user) ?? account?.login ?? 'session';
      const saved = this.repos.accounts.upsert(login, null);
      this.repos.accounts.setSession(saved.id, {
        state: 'ok',
        lastError: null,
        touchLogin: true,
        touchCheck: true,
      });
      this.logger.info({ login }, 'Сессия meshok импортирована из браузера');
      return this.getSessionInfo();
    } catch (error) {
      if (account) {
        this.repos.accounts.setSession(account.id, {
          state: 'expired',
          lastError: error instanceof Error ? error.message : String(error),
          touchCheck: true,
        });
      }
      this.logger.warn({ err: error }, 'Не удалось импортировать сессию meshok');
      throw error;
    }
  }

  /** Гарантирует авторизацию перед ставкой. */
  async ensureLoggedIn(): Promise<void> {
    const account = this.repos.accounts.getPrimary();
    if (!account) throw new NotLoggedInError('Аккаунт meshok не настроен');

    if (account.session_state === 'ok') return;
    await this.login();
  }

  /** Проверяет, действительно ли сессия жива (без записи в БД). */
  async isAuthorized(): Promise<boolean> {
    try {
      return (await this.api.getUser()) !== null;
    } catch (error) {
      if (isAuthorizationError(error)) return false;
      throw error;
    }
  }

  private decryptPassword(encrypted: string | null): string | null {
    if (!encrypted) return null;
    try {
      return this.secretBox.decrypt(encrypted);
    } catch (error) {
      this.logger.error({ err: error }, 'Не удалось расшифровать пароль meshok');
      return null;
    }
  }
}

function extractUserLogin(user: Record<string, unknown>): string | null {
  for (const key of ['email', 'login', 'nick', 'nickname']) {
    const value = user[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

