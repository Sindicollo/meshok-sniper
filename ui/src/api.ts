import type {
  Bid,
  EventEntry,
  ProbeResult,
  SessionInfo,
  Settings,
  Snipe,
  SnipesResponse,
} from '@shared/types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    const payload = data as { error?: string; code?: string; details?: unknown } | null;
    throw new ApiError(
      payload?.error ?? `Запрос завершился с HTTP ${response.status}`,
      payload?.code,
      payload?.details,
    );
  }

  return data as T;
}

export const api = {
  session: () => request<SessionInfo>('/api/session'),
  login: (login: string, password?: string) =>
    request<SessionInfo>('/api/session/login', {
      method: 'POST',
      body: JSON.stringify(password ? { login, password } : { login }),
    }),
  checkSession: () => request<SessionInfo>('/api/session/check', { method: 'POST' }),

  settings: () => request<Settings>('/api/settings'),
  saveSettings: (patch: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  snipes: () => request<SnipesResponse>('/api/snipes'),
  createSnipe: (input: { url: string; maxPrice: number; secondsBefore?: number }) =>
    request<Snipe>('/api/snipes', { method: 'POST', body: JSON.stringify(input) }),
  updateSnipe: (id: number, patch: { maxPrice?: number; secondsBefore?: number }) =>
    request<Snipe>(`/api/snipes/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  cancelSnipe: (id: number) => request<Snipe>(`/api/snipes/${id}/cancel`, { method: 'POST' }),
  fireSnipe: (id: number) => request<{ ok: boolean }>(`/api/snipes/${id}/fire`, { method: 'POST' }),
  resumeSnipe: (id: number) =>
    request<{ ok: boolean }>(`/api/snipes/${id}/resume`, { method: 'POST' }),
  deleteSnipe: (id: number) => request<{ ok: boolean }>(`/api/snipes/${id}`, { method: 'DELETE' }),

  bids: () => request<{ items: Bid[] }>('/api/bids'),
  events: () => request<{ items: EventEntry[] }>('/api/events'),
  probe: (url: string) =>
    request<ProbeResult>(`/api/diagnostics/probe?url=${encodeURIComponent(url)}`),
  telegramTest: () =>
    request<{ ok: boolean }>('/api/diagnostics/telegram-test', { method: 'POST' }),
};
