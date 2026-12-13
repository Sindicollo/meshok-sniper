import { useEffect, useMemo, useState, type FormEvent, type JSX } from 'react';
import type { Snipe, SnipeStatus } from '@shared/types';
import { formatCountdown, formatDateTime, formatMoney } from '../format';

const STATUS_LABELS: Record<SnipeStatus, string> = {
  scheduled: 'Ожидает',
  firing: 'Ставим…',
  placed: 'Ставка сделана',
  finished: 'Завершён',
  captcha: 'Нужна CAPTCHA',
  error: 'Ошибка',
  cancelled: 'Отменён',
};

interface Props {
  snipes: Snipe[];
  now: number;
  busyId: number | null;
  defaultSecondsBefore: number;
  onCreate: (input: { url: string; maxPrice: number; secondsBefore: number }) => Promise<void>;
  onUpdate: (id: number, patch: { maxPrice?: number; secondsBefore?: number }) => void;
  onFire: (id: number) => void;
  onResume: (id: number) => void;
  onCancel: (id: number) => void;
  onDelete: (id: number) => void;
}

export function SnipesPanel(props: Props): JSX.Element {
  const { snipes, now, busyId, defaultSecondsBefore } = props;

  const sorted = useMemo(
    () =>
      [...snipes].sort((a, b) => {
        const rank = (snipe: Snipe) =>
          snipe.status === 'captcha' ? 0 : snipe.status === 'scheduled' ? 1 : 2;
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return (a.endTime ?? a.createdAt).localeCompare(b.endTime ?? b.createdAt);
      }),
    [snipes],
  );

  return (
    <div className="stack">
      <AddSnipeForm defaultSecondsBefore={defaultSecondsBefore} onCreate={props.onCreate} />

      {sorted.length === 0 ? (
        <p className="empty">Пока нет снайпов. Вставьте ссылку на лот и укажите максимум.</p>
      ) : (
        <div className="snipe-grid">
          {sorted.map((snipe) => (
            <SnipeCard
              key={snipe.id}
              snipe={snipe}
              now={now}
              busy={busyId === snipe.id}
              onUpdate={props.onUpdate}
              onFire={props.onFire}
              onResume={props.onResume}
              onCancel={props.onCancel}
              onDelete={props.onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function AddSnipeForm({
  defaultSecondsBefore,
  onCreate,
}: {
  defaultSecondsBefore: number;
  onCreate: Props['onCreate'];
}): JSX.Element {
  const [url, setUrl] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [seconds, setSeconds] = useState(String(defaultSecondsBefore));
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setLocalError(null);

    if (!/\/item\/\d+|\bid=\d+/.test(url)) {
      setLocalError('Ссылка должна указывать на лот meshok.net (…/item/123456_…)');
      return;
    }
    const price = Number(maxPrice.replace(',', '.'));
    if (!Number.isFinite(price) || price <= 0) {
      setLocalError('Укажите максимальную цену больше нуля');
      return;
    }
    const secondsBefore = Number(seconds);
    if (!Number.isInteger(secondsBefore) || secondsBefore < 3 || secondsBefore > 600) {
      setLocalError('Ставка делается за 3–600 секунд до конца');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({ url: url.trim(), maxPrice: price, secondsBefore });
      setUrl('');
      setMaxPrice('');
    } catch {
      // Ошибка показывается наверху страницы.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="card form-row" onSubmit={(event) => void submit(event)}>
      <label className="field field-grow">
        <span>Ссылка на лот</span>
        <input
          type="url"
          inputMode="url"
          placeholder="https://meshok.net/item/372108161_…"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          required
        />
      </label>

      <label className="field">
        <span>Максимум, ₽</span>
        <input
          type="number"
          min="0.01"
          step="0.01"
          placeholder="1500"
          value={maxPrice}
          onChange={(event) => setMaxPrice(event.target.value)}
          required
        />
      </label>

      <label className="field field-narrow">
        <span>За, сек</span>
        <input
          type="number"
          min="3"
          max="600"
          step="1"
          value={seconds}
          onChange={(event) => setSeconds(event.target.value)}
          required
        />
      </label>

      <button type="submit" className="btn btn-primary" disabled={submitting}>
        {submitting ? 'Добавляем…' : 'Добавить'}
      </button>

      {localError && <p className="form-error">{localError}</p>}
    </form>
  );
}

function SnipeCard({
  snipe,
  now,
  busy,
  onUpdate,
  onFire,
  onResume,
  onCancel,
  onDelete,
}: {
  snipe: Snipe;
  now: number;
  busy: boolean;
  onUpdate: Props['onUpdate'];
  onFire: Props['onFire'];
  onResume: Props['onResume'];
  onCancel: Props['onCancel'];
  onDelete: Props['onDelete'];
}): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState(String(snipe.maxPrice));
  const [seconds, setSeconds] = useState(String(snipe.secondsBefore));
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setPrice(String(snipe.maxPrice));
    setSeconds(String(snipe.secondsBefore));
  }, [snipe.maxPrice, snipe.secondsBefore]);

  const active = snipe.status === 'scheduled' || snipe.status === 'firing';
  const noBids = snipe.bidsCount === 0;
  const strikeRisk = snipe.strikePrice !== null && snipe.maxPrice >= snipe.strikePrice;
  const priceTooLow = snipe.currentPrice !== null && snipe.currentPrice >= snipe.maxPrice;

  const saveEdit = (event: FormEvent): void => {
    event.preventDefault();
    const nextPrice = Number(price.replace(',', '.'));
    const nextSeconds = Number(seconds);
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      setEditError('Укажите цену больше нуля');
      return;
    }
    if (!Number.isInteger(nextSeconds) || nextSeconds < 3 || nextSeconds > 600) {
      setEditError('Секунды должны быть целым числом от 3 до 600');
      return;
    }

    setEditError(null);
    onUpdate(snipe.id, { maxPrice: nextPrice, secondsBefore: nextSeconds });
    setEditing(false);
  };

  return (
    <article className={`card snipe card-${snipe.status}`}>
      <header className="snipe-head">
        <div className="snipe-head-main">
          <a
            className="snipe-title"
            href={snipe.url}
            target="_blank"
            rel="noreferrer"
            title={snipe.title ?? snipe.url}
          >
            {snipe.title ?? `Лот ${snipe.itemId}`}
          </a>
          <span className="snipe-id">#{snipe.itemId}</span>
        </div>
        <span className={`status status-${snipe.status}`}>
          {busy ? 'Выполняется…' : STATUS_LABELS[snipe.status]}
        </span>
      </header>

      <dl className="facts">
        <div>
          <dt>Максимум</dt>
          <dd>{formatMoney(snipe.maxPrice)}</dd>
        </div>
        <div>
          <dt>Текущая цена</dt>
          <dd>{formatMoney(snipe.currentPrice)}</dd>
        </div>
        <div>
          <dt>Ставок</dt>
          <dd>{snipe.bidsCount ?? '—'}</dd>
        </div>
        <div>
          <dt>Окончание (МСК)</dt>
          <dd>{formatDateTime(snipe.endTime)}</dd>
        </div>
        <div>
          <dt>До конца</dt>
          <dd>{formatCountdown(snipe.endTime, now)}</dd>
        </div>
        <div>
          <dt>Выстрел через</dt>
          <dd>{formatCountdown(snipe.nextFireTime, now)}</dd>
        </div>
      </dl>

      <div className="badges">
        {snipe.antiSniper === true && <span className="badge badge-warn">Автопродление</span>}
        {noBids && (
          <span className="badge badge-info">Ставок нет — возможна продление на 15 мин</span>
        )}
        {strikeRisk && (
          <span className="badge badge-danger">
            Максимум ≥ блиц-цены {formatMoney(snipe.strikePrice)} — мгновенный выкуп
          </span>
        )}
        {priceTooLow && <span className="badge badge-danger">Текущая цена уже выше максимума</span>}
      </div>

      {snipe.lastError && <p className="snipe-error">{snipe.lastError}</p>}

      {editing && (
        <form className="edit-row" onSubmit={saveEdit}>
          <label className="field field-narrow">
            <span>Максимум, ₽</span>
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              required
            />
          </label>
          <label className="field field-narrow">
            <span>За, сек</span>
            <input
              type="number"
              min="3"
              max="600"
              value={seconds}
              onChange={(event) => setSeconds(event.target.value)}
              required
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Сохранить и включить
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
            Отмена
          </button>
          {editError && <p className="form-error">{editError}</p>}
        </form>
      )}

      <footer className="snipe-actions">
        {snipe.status !== 'firing' && !editing && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              setEditError(null);
              setEditing(true);
            }}
          >
            Изменить максимум
          </button>
        )}
        {snipe.status === 'captcha' && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => onResume(snipe.id)}
          >
            Продолжить после CAPTCHA
          </button>
        )}
        {active && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              const confirmed = window.confirm(
                `Сделать реальную ставку на ${formatMoney(snipe.maxPrice)} по лоту ${snipe.itemId}?`,
              );
              if (confirmed) onFire(snipe.id);
            }}
          >
            Стрелять сейчас
          </button>
        )}
        {(active || snipe.status === 'captcha') && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => onCancel(snipe.id)}
          >
            Отменить
          </button>
        )}
        {!active && snipe.status !== 'captcha' && (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Удалить снайп по лоту ${snipe.itemId}?`)) onDelete(snipe.id);
            }}
          >
            Удалить
          </button>
        )}
      </footer>
    </article>
  );
}
