import { useCallback, useEffect, useState, type JSX } from 'react';
import type { SessionInfo, Settings, Snipe } from '@shared/types';
import { api } from './api';
import { SnipesPanel } from './panels/SnipesPanel';
import { BidsPanel } from './panels/BidsPanel';
import { EventsPanel } from './panels/EventsPanel';
import { SettingsPanel } from './panels/SettingsPanel';

type Tab = 'snipes' | 'bids' | 'events' | 'settings';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'snipes', label: 'Снайпы' },
  { id: 'bids', label: 'Ставки' },
  { id: 'events', label: 'Журнал' },
  { id: 'settings', label: 'Настройки' },
];

export function App(): JSX.Element {
  const [tab, setTab] = useState<Tab>('snipes');
  const [snipes, setSnipes] = useState<Snipe[]>([]);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const fail = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause));
  }, []);

  const refreshSnipes = useCallback(async () => {
    try {
      const data = await api.snipes();
      setSnipes(data.items);
    } catch (cause) {
      // Поллинг не должен засорять экран одинаковыми ошибками.
      console.warn('Не удалось обновить снайпы', cause);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      setSession(await api.session());
    } catch (cause) {
      console.warn('Не удалось обновить сессию', cause);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      setSettings(await api.settings());
    } catch (cause) {
      fail(cause);
    }
  }, [fail]);

  useEffect(() => {
    void refreshSnipes();
    void refreshSession();
    void loadSettings();

    const poll = setInterval(() => {
      void refreshSnipes();
      void refreshSession();
    }, 3_000);
    const tick = setInterval(() => setNow(Date.now()), 1_000);

    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refreshSnipes, refreshSession, loadSettings]);

  const withBusy = useCallback(
    async (id: number, action: () => Promise<unknown>) => {
      setBusyId(id);
      setError(null);
      try {
        await action();
        await refreshSnipes();
      } catch (cause) {
        fail(cause);
      } finally {
        setBusyId(null);
      }
    },
    [fail, refreshSnipes],
  );

  const activeCount = snipes.filter((snipe) =>
    ['scheduled', 'firing', 'captcha'].includes(snipe.status),
  ).length;

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">🎯</span>
          <div>
            <h1>Снайпер · meshok.net</h1>
            <p className="muted">Автоматическая ставка в последние секунды торгов</p>
          </div>
        </div>

        <div className="header-side">
          {session && (
            <span className={`pill ${session.state === 'ok' ? 'pill-ok' : 'pill-warn'}`}>
              {session.state === 'ok' ? 'Сессия активна' : 'Нужен вход'}
              {session.login ? ` · ${session.login}` : ''}
            </span>
          )}
          <span className="pill pill-neutral">Активных: {activeCount}</span>
          <a
            className="btn btn-ghost"
            href="https://meshok.net/profile.php"
            target="_blank"
            rel="noreferrer"
          >
            Кабинет Мешка
          </a>
        </div>
      </header>

      <nav className="tabs">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`tab ${tab === item.id ? 'tab-active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {error && (
        <div className="banner banner-error" role="alert">
          <span>{error}</span>
          <button type="button" className="banner-close" onClick={() => setError(null)}>
            ✕
          </button>
        </div>
      )}

      <main className="content">
        {tab === 'snipes' && (
          <SnipesPanel
            snipes={snipes}
            now={now}
            busyId={busyId}
            defaultSecondsBefore={settings?.defaultSecondsBefore ?? 30}
            onCreate={async (input) => {
              setError(null);
              try {
                await api.createSnipe(input);
                await refreshSnipes();
              } catch (cause) {
                fail(cause);
                throw cause;
              }
            }}
            onUpdate={(id, patch) => withBusy(id, () => api.updateSnipe(id, patch))}
            onFire={(id) => withBusy(id, () => api.fireSnipe(id))}
            onResume={(id) => withBusy(id, () => api.resumeSnipe(id))}
            onCancel={(id) => withBusy(id, () => api.cancelSnipe(id))}
            onDelete={(id) => withBusy(id, () => api.deleteSnipe(id))}
          />
        )}
        {tab === 'bids' && <BidsPanel />}
        {tab === 'events' && <EventsPanel />}
        {tab === 'settings' && settings && session && (
          <SettingsPanel
            settings={settings}
            session={session}
            onSaveSettings={async (patch) => {
              setError(null);
              try {
                setSettings(await api.saveSettings(patch));
              } catch (cause) {
                fail(cause);
                throw cause;
              }
            }}
            onLogin={async (login, password) => {
              setError(null);
              try {
                setSession(await api.login(login, password));
              } catch (cause) {
                fail(cause);
                throw cause;
              }
            }}
            onCheckSession={async () => {
              setError(null);
              try {
                setSession(await api.checkSession());
              } catch (cause) {
                fail(cause);
                throw cause;
              }
            }}
            onImportSession={async (cookie) => {
              setError(null);
              try {
                setSession(await api.importSession(cookie));
              } catch (cause) {
                fail(cause);
                throw cause;
              }
            }}
            onTelegramTest={async () => {
              setError(null);
              try {
                await api.telegramTest();
              } catch (cause) {
                fail(cause);
                throw cause;
              }
            }}
          />
        )}
      </main>

      <footer className="app-footer muted">
        Ставка — это ваша максимальная цена. При продлении торгов снайпер пересчитает момент
        автоматически. Данные берутся из внутреннего API Мешка.
      </footer>
    </div>
  );
}
