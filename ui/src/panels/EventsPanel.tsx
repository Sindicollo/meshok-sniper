import { useEffect, useState, type JSX } from 'react';
import type { EventEntry } from '@shared/types';
import { api } from '../api';
import { formatDateTime, formatMoney } from '../format';

const LEVEL_LABELS: Record<EventEntry['level'], string> = {
  info: 'Инфо',
  warn: 'Внимание',
  error: 'Ошибка',
};

export function EventsPanel(): JSX.Element {
  const [events, setEvents] = useState<EventEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<void> => {
      try {
        const data = await api.events();
        if (!cancelled) {
          setEvents(data.items);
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

  if (loading) return <p className="muted">Загружаем журнал…</p>;
  if (error) return <p className="banner banner-error">{error}</p>;
  if (events.length === 0) return <p className="empty">Журнал пуст.</p>;

  return (
    <ul className="event-list card">
      {events.map((event) => (
        <li key={event.id} className={`event event-${event.level}`}>
          <span className="event-time">{formatDateTime(event.createdAt)}</span>
          <span className="event-level">{LEVEL_LABELS[event.level]}</span>
          <span className="event-type">{event.type}</span>
          <span className="event-message">
            {event.snipeId !== null && (
              <strong>
                {event.snipeUrl ? (
                  <a href={event.snipeUrl} target="_blank" rel="noreferrer">
                    {event.snipeTitle ?? `#${event.snipeId}`}
                  </a>
                ) : (
                  (event.snipeTitle ?? `#${event.snipeId}`)
                )}{' '}
              </strong>
            )}
            {event.amount !== null && (
              <span className="event-amount">{formatMoney(event.amount)}</span>
            )}
            {event.message}
          </span>
        </li>
      ))}
    </ul>
  );
}
