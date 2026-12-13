import { describe, expect, it } from 'vitest';
import { isTransientMonitorError } from '../../src/monitor/monitor-service.js';

describe('isTransientMonitorError', () => {
  it('распознаёт сетевые и Cloudflare-ошибки', () => {
    expect(
      isTransientMonitorError(
        'chain: http-api: Cloudflare требует проверку для IP сервера. Укажите MESHOK_PROXY_URL',
      ),
    ).toBe(true);
    expect(isTransientMonitorError('http-api: Сеть недоступна: fetch failed')).toBe(true);
    expect(isTransientMonitorError('http-api: Таймаут запроса к meshok.net')).toBe(true);
    expect(isTransientMonitorError('chain: http-api: ECONNRESET')).toBe(true);
  });

  it('не считает временными бизнес-ошибки', () => {
    expect(
      isTransientMonitorError('Текущая цена 3 448,00 ₽ не ниже максимума 3 300,00 ₽'),
    ).toBe(false);
    expect(isTransientMonitorError('Вас перебили: текущая цена выше максимума')).toBe(false);
    expect(isTransientMonitorError(null)).toBe(false);
    expect(isTransientMonitorError('')).toBe(false);
  });
});
