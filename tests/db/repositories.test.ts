import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/db/client.js';
import { Repositories } from '../../src/db/repositories.js';

let db: Db | null = null;

function makeRepos(): Repositories {
  db = openDatabase(':memory:');
  return new Repositories(db);
}

afterEach(() => {
  db?.close();
  db = null;
});

describe('Repositories: связь ставок и событий с лотом', () => {
  it('возвращает заголовок и ссылку лота для ставки', () => {
    const repos = makeRepos();
    const snipe = repos.snipes.create({
      url: 'https://meshok.net/item/123',
      itemId: '123',
      title: 'Тестовый лот',
      maxPriceCents: 100_000,
      secondsBefore: 30,
      accountId: null,
    });

    const bid = repos.bids.create(snipe.id, 100_000);
    repos.bids.finish(bid.id, { status: 'placed', message: 'ок' });

    const [row] = repos.bids.list();
    expect(row).toMatchObject({
      snipe_id: snipe.id,
      snipe_title: 'Тестовый лот',
      snipe_item_id: '123',
      snipe_url: 'https://meshok.net/item/123',
    });
  });

  it('добавляет лот в события и переживает его отсутствие', () => {
    const repos = makeRepos();
    const snipe = repos.snipes.create({
      url: 'https://meshok.net/item/456',
      itemId: '456',
      title: 'Второй лот',
      maxPriceCents: 5000,
      secondsBefore: 30,
      accountId: null,
    });

    repos.events.add('info', 'with_snipe', 'с лотом', snipe.id, 12_345);
    repos.events.add('warn', 'orphan', 'без лота', null);

    const events = repos.events.list();
    expect(events[0]).toMatchObject({
      type: 'orphan',
      snipe_id: null,
      snipe_title: null,
      snipe_item_id: null,
    });
    expect(events[1]).toMatchObject({
      type: 'with_snipe',
      snipe_title: 'Второй лот',
      snipe_item_id: '456',
      amount_cents: 12_345,
    });
  });

  it('обновляет заголовок лота при мониторинге', () => {
    const repos = makeRepos();
    const snipe = repos.snipes.create({
      url: 'https://meshok.net/item/789',
      itemId: '789',
      maxPriceCents: 1000,
      secondsBefore: 30,
      accountId: null,
    });
    expect(snipe.title).toBeNull();

    const updated = repos.snipes.update(snipe.id, { title: 'Новое название' });
    expect(updated?.title).toBe('Новое название');
  });
});
