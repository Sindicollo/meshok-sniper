import { useEffect, useState, type FormEvent, type JSX } from 'react';
import type { ProbeResult, SessionInfo, Settings } from '@shared/types';
import { api } from '../api';
import { formatDateTime, formatMoney } from '../format';

interface Props {
  settings: Settings;
  session: SessionInfo;
  onSaveSettings: (patch: Partial<Settings>) => Promise<void>;
  onLogin: (login: string, password?: string) => Promise<void>;
  onCheckSession: () => Promise<void>;
  onImportSession: (cookie: string) => Promise<void>;
  onTelegramTest: () => Promise<void>;
}

export function SettingsPanel(props: Props): JSX.Element {
  const { session } = props;

  return (
    <div className="stack">
      <AccountSection {...props} />
      <SessionImportSection {...props} />
      <SniperSection {...props} />
      <MonitoringSection {...props} />
      <TelegramSection {...props} />
      <ProbeSection />

      <section className="card">
        <h2>CAPTCHA и ограничения площадки</h2>
        <p className="muted">
          Снайпер работает через внутренний HTTP-API Мешка, без браузера. Если сайт потребует
          CAPTCHA (при входе или ставке), снайп остановится и придёт уведомление. В этом случае
          сделайте ставку вручную в браузере на meshok.net, а снайп удалите или отмените.
        </p>
      </section>

      <section className="card">
        <h2>Состояние сессии</h2>
        <dl className="facts">
          <div>
            <dt>Логин</dt>
            <dd>{session.login ?? 'не задан'}</dd>
          </div>
          <div>
            <dt>Пароль сохранён</dt>
            <dd>{session.passwordSet ? 'да' : 'нет'}</dd>
          </div>
          <div>
            <dt>Состояние</dt>
            <dd>
              {session.state === 'ok'
                ? 'активна'
                : session.state === 'expired'
                  ? 'требуется вход'
                  : 'неизвестно'}
            </dd>
          </div>
          <div>
            <dt>Последний вход</dt>
            <dd>{formatDateTime(session.lastLoginAt)}</dd>
          </div>
          <div>
            <dt>Последняя проверка</dt>
            <dd>{formatDateTime(session.lastCheckAt)}</dd>
          </div>
        </dl>
        {session.lastError && <p className="snipe-error">{session.lastError}</p>}
        <div className="row">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void props.onCheckSession()}
          >
            Проверить сессию
          </button>
        </div>
      </section>
    </div>
  );
}

function AccountSection({ session, onLogin }: Props): JSX.Element {
  const [login, setLogin] = useState(session.login ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setLogin(session.login ?? '');
  }, [session.login]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setMessage(null);
    setBusy(true);
    try {
      await onLogin(login.trim(), password || undefined);
      setPassword('');
      setMessage('Вход выполнен, сессия сохранена');
    } catch {
      // Общая ошибка показывается баннером.
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Аккаунт meshok.net</h2>
      <p className="muted">
        Вход через Google автоматизировать нельзя: задайте в профиле meshok обычный пароль и
        используйте его здесь. Пароль хранится зашифрованным (AES-256-GCM).
      </p>
      <form className="form-row" onSubmit={(event) => void submit(event)}>
        <label className="field field-grow">
          <span>Логин</span>
          <input
            value={login}
            onChange={(event) => setLogin(event.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label className="field field-grow">
          <span>Пароль {session.passwordSet ? '(оставьте пустым, чтобы не менять)' : ''}</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            placeholder={session.passwordSet ? '••••••••' : ''}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !login.trim()}>
          {busy ? 'Входим…' : 'Сохранить и войти'}
        </button>
      </form>
      {message && <p className="form-success">{message}</p>}
    </section>
  );
}

function SessionImportSection({ session, onImportSession }: Props): JSX.Element {
  const [cookie, setCookie] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    try {
      await onImportSession(cookie.trim());
      setCookie('');
      setMessage('Сессия импортирована и подтверждена');
    } catch {
      // Ошибка показывается общим баннером.
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Вход без пароля: импорт сессии из браузера</h2>
      <p className="muted">
        Если вход по паролю не проходит (Google-аккаунт или CAPTCHA в API), войдите на
        meshok.net в браузере и скопируйте cookie оттуда. В снайпере это заменит логин и
        пароль.
      </p>
      <ol className="muted helper-list">
        <li>Откройте meshok.net в браузере — вы должны быть авторизованы.</li>
        <li>F12 → вкладка Network → обновите страницу → выберите любой запрос к meshok.net.</li>
        <li>
          В Request Headers найдите <code>cookie</code>, скопируйте всё значение (строка вида
          <code> sup_ses=…; PHPSESSID=…</code>).
        </li>
        <li>Вставьте в поле ниже и нажмите «Импортировать».</li>
      </ol>

      <label className="field">
        <span>Заголовок Cookie</span>
        <textarea
          rows={3}
          value={cookie}
          onChange={(event) => setCookie(event.target.value)}
          placeholder="sup_ses=...; PHPSESSID=...; la=..."
        />
      </label>

      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || cookie.trim().length < 10}
          onClick={() => void submit()}
        >
          {busy ? 'Проверяем…' : 'Импортировать и проверить'}
        </button>
        <span className="muted">
          Текущий статус:{' '}
          {session.state === 'ok' ? 'сессия активна' : 'нет активной сессии'}
        </span>
      </div>

      {message && <p className="form-success">{message}</p>}
    </section>
  );
}

function SniperSection({ settings, onSaveSettings }: Props): JSX.Element {
  const [seconds, setSeconds] = useState(String(settings.defaultSecondsBefore));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSeconds(String(settings.defaultSecondsBefore));
  }, [settings.defaultSecondsBefore]);

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      await onSaveSettings({ defaultSecondsBefore: Number(seconds) });
    } catch {
      // Баннер.
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card">
      <h2>Параметры снайпера</h2>
      <div className="form-row">
        <label className="field field-narrow">
          <span>За сколько секунд до конца</span>
          <input
            type="number"
            min="3"
            max="600"
            value={seconds}
            onChange={(event) => setSeconds(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Сохраняем…' : 'Сохранить'}
        </button>
      </div>
      <p className="muted">
        Значение по умолчанию для новых снайпов. У каждого лота его можно переопределить.
      </p>
    </section>
  );
}

function MonitoringSection({ settings, onSaveSettings }: Props): JSX.Element {
  const [method, setMethod] = useState(settings.monitorMethod);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setMethod(settings.monitorMethod);
  }, [settings.monitorMethod]);

  const save = async (value: 'auto' | 'seller'): Promise<void> => {
    setMethod(value);
    setSaving(true);
    try {
      await onSaveSettings({ monitorMethod: value });
    } catch {
      // Баннер.
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card">
      <h2>Источник данных о лоте</h2>
      <div className="row">
        <label className="radio">
          <input
            type="radio"
            name="monitor-method"
            checked={method === 'auto'}
            disabled={saving}
            onChange={() => void save('auto')}
          />
          <span>
            JSON-API сайта / страница <span className="muted">(по умолчанию, без затрат)</span>
          </span>
        </label>
        <label className="radio">
          <input
            type="radio"
            name="monitor-method"
            checked={method === 'seller'}
            disabled={saving}
            onChange={() => void save('seller')}
          />
          <span>
            seller-API ключ{' '}
            <span className="muted">
              ({settings.sellerApiKeySet ? 'ключ задан' : 'ключ не задан в env'})
            </span>
          </span>
        </label>
      </div>
      <p className="muted">
        seller-API работает только с лотами вашего аккаунта; при ошибке снайпер автоматически
        вернётся к чтению страницы.
      </p>
    </section>
  );
}

function TelegramSection({ settings, onSaveSettings, onTelegramTest }: Props): JSX.Element {
  const [enabled, setEnabled] = useState(settings.telegramEnabled);
  const [chatId, setChatId] = useState(settings.telegramChatId);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(settings.telegramEnabled);
    setChatId(settings.telegramChatId);
  }, [settings.telegramChatId, settings.telegramEnabled]);

  const save = async (): Promise<void> => {
    setSaving(true);
    setMessage(null);
    try {
      await onSaveSettings({ telegramEnabled: enabled, telegramChatId: chatId.trim() });
      setMessage('Настройки сохранены');
    } catch {
      // Баннер.
    } finally {
      setSaving(false);
    }
  };

  const test = async (): Promise<void> => {
    setMessage(null);
    try {
      await onTelegramTest();
      setMessage('Тестовое сообщение отправлено');
    } catch {
      // Баннер.
    }
  };

  return (
    <section className="card">
      <h2>Telegram-уведомления</h2>
      <p className="muted">
        Токен бота задаётся переменной окружения <code>TELEGRAM_BOT_TOKEN</code>{' '}
        {settings.telegramTokenSet ? '(задан)' : '(не задан)'}. Chat ID можно указать здесь.
      </p>
      <div className="form-row">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span>Включить уведомления</span>
        </label>
        <label className="field field-grow">
          <span>Chat ID</span>
          <input value={chatId} onChange={(event) => setChatId(event.target.value)} />
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Сохраняем…' : 'Сохранить'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => void test()}>
          Проверить
        </button>
      </div>
      {message && <p className="form-success">{message}</p>}
    </section>
  );
}

function ProbeSection(): JSX.Element {
  const [url, setUrl] = useState('');
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.probe(url.trim()));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2>Диагностика лота</h2>
      <p className="muted">
        Открывает лот в браузере сервера и показывает, что удалось прочитать. Помогает, если сайт
        изменил разметку.
      </p>
      <div className="form-row">
        <label className="field field-grow">
          <span>Ссылка на лот</span>
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://meshok.net/item/…"
          />
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !url.trim()}
          onClick={() => void run()}
        >
          {busy ? 'Проверяем…' : 'Проверить'}
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}
      {result && (
        <div className="probe">
          <p>
            <strong>{result.pageTitle ?? 'Без заголовка'}</strong>
          </p>
          <dl className="facts">
            <div>
              <dt>Окончание (МСК)</dt>
              <dd>{formatDateTime(result.snapshot.endTime)}</dd>
            </div>
            <div>
              <dt>Текущая цена</dt>
              <dd>{formatMoney(result.snapshot.currentPrice)}</dd>
            </div>
            <div>
              <dt>Ставок</dt>
              <dd>{result.snapshot.bidsCount ?? '—'}</dd>
            </div>
            <div>
              <dt>Автопродление</dt>
              <dd>
                {result.snapshot.antiSniper === null
                  ? '—'
                  : result.snapshot.antiSniper
                    ? 'включено'
                    : 'выключено'}
              </dd>
            </div>
            <div>
              <dt>Источник</dt>
              <dd>{result.snapshot.source}</dd>
            </div>
          </dl>
        </div>
      )}
    </section>
  );
}
