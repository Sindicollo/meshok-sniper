/**
 * Единственное место, где живут знания о meshok.net.
 * При изменении сайта правим только этот файл.
 */

export const MESHOK = {
  baseUrl: 'https://meshok.net',
  urls: {
    item: (itemId: string) => `https://meshok.net/item/${itemId}`,
    /** Официальный API для продавцов (только собственные лоты). */
    sellerApi: 'https://api.meshok.net/sAPIv1/getItemInfo',
    /** Внутренний JSON-API сайта: POST /api/command/<commandType>. */
    command: (baseUrl: string, apiBase: string, commandType: string) =>
      `${baseUrl}${apiBase}/command/${commandType}`,
    timecode: (baseUrl: string) => `${baseUrl}/timecode`,
  },
  commands: {
    login: 'auth/login',
    getUser: 'auth/get-user',
    getLot: 'lots/get-lot-by-id',
    makeBid: 'lots/make-bid',
  },
} as const;

/** Достаёт id лота из ссылки. Поддерживает /item/123_name и /item/123?x=1. */
export function extractItemId(rawUrl: string): string | null {
  const value = rawUrl.trim();
  const direct = /\/item\/(\d+)/i.exec(value);
  if (direct?.[1]) return direct[1];

  try {
    const url = new URL(value);
    const byQuery = url.searchParams.get('id');
    if (byQuery && /^\d+$/.test(byQuery)) return byQuery;
  } catch {
    return null;
  }
  return null;
}

export function normalizeItemUrl(rawUrl: string): string | null {
  const itemId = extractItemId(rawUrl);
  return itemId ? MESHOK.urls.item(itemId) : null;
}
