import { useEffect, useState, type JSX } from 'react';
import type { Bid, BidStatus } from '@shared/types';
import { api } from '../api';
import { formatDateTime, formatMoney } from '../format';

const STATUS_LABELS: Record<BidStatus, string> = {
  pending: 'В процессе',
  placed: 'Принята',
  skipped: 'Пропущена',
  error: 'Ошибка',
  captcha: 'CAPTCHA',
};

export function BidsPanel(): JSX.Element {
  const [bids, setBids] = useState<Bid[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const data = await api.bids();
        if (!cancelled) {
          setBids(data.items);
          setError(null);
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    const timer = setInterval(() => void load(), 4_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  if (loading) return <p className="muted">Загружаем историю ставок…</p>;
  if (error) return <p className="banner banner-error">{error}</p>;
  if (bids.length === 0) return <p className="empty">Ставок ещё не было.</p>;

  return (
    <div className="card table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Время (МСК)</th>
            <th>Лот</th>
            <th>Сумма</th>
            <th>Статус</th>
            <th>Сообщение</th>
          </tr>
        </thead>
        <tbody>
          {bids.map((bid) => (
            <tr key={bid.id}>
              <td>{formatDateTime(bid.requestedAt)}</td>
              <td className="cell-lot">
                {bid.snipeUrl ? (
                  <a href={bid.snipeUrl} target="_blank" rel="noreferrer">
                    {bid.snipeTitle ?? `#${bid.snipeId}`}
                  </a>
                ) : (
                  (bid.snipeTitle ?? `#${bid.snipeId}`)
                )}
                {bid.snipeItemId && <div className="lot-id">#{bid.snipeItemId}</div>}
              </td>
              <td>{formatMoney(bid.amount)}</td>
              <td>
                <span className={`status status-${bid.status}`}>{STATUS_LABELS[bid.status]}</span>
              </td>
              <td className="cell-message">{bid.message ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
