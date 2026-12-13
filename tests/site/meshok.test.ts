import { describe, expect, it } from 'vitest';
import { extractItemId, normalizeItemUrl } from '../../src/site/meshok.js';

const SAMPLE =
  'https://meshok.net/item/372108161_%D0%93%D0%B5%D1%80%D0%BC%D0%B0%D0%BD%D0%B8%D1%8F_2_%D0%BC%D0%B0%D1%80%D0%BA%D0%B8_1913_%D0%90_MS65_%D0%A1%D0%B5%D1%80%D0%B5%D0%B1%D1%80%D0%BE_%D1%81_%D1%80%D1%83%D0%B1%D0%BB%D1%8F';

describe('extractItemId', () => {
  it('достаёт id из «грязной» ссылки с кириллицей', () => {
    expect(extractItemId(SAMPLE)).toBe('372108161');
  });

  it('работает без протокола и с query-параметрами', () => {
    expect(extractItemId('meshok.net/item/12345')).toBe('12345');
    expect(extractItemId('https://meshok.net/item/12345?foo=bar')).toBe('12345');
  });

  it('принимает id в query', () => {
    expect(extractItemId('https://meshok.net/item.php?id=98765')).toBe('98765');
  });

  it('возвращает null, если id нет', () => {
    expect(extractItemId('https://meshok.net/listing?a_o=8')).toBeNull();
    expect(extractItemId('не ссылка')).toBeNull();
  });
});

describe('normalizeItemUrl', () => {
  it('приводит ссылку к каноническому виду', () => {
    expect(normalizeItemUrl(SAMPLE)).toBe('https://meshok.net/item/372108161');
  });

  it('возвращает null для ссылок без лота', () => {
    expect(normalizeItemUrl('https://meshok.net/')).toBeNull();
  });
});
