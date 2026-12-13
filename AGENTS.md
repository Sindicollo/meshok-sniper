# AGENTS.md — Meshok Sniper

Снайпер для аукционов **meshok.net**: ставит заданную максимальную цену за N секунд
до окончания торгов. Серверный сервис с браузерным UI, деплой в Docker Compose.

## Стек (фактический, не менять без причины)

| Слой           | Технология                                                     |
| -------------- | -------------------------------------------------------------- |
| Runtime        | Node.js 22 (ESM, `"type": "module"`)                           |
| Язык           | TypeScript 5.9, `strict`, `moduleResolution: bundler`          |
| HTTP-сервер    | Fastify 5 (`@fastify/static`, `@fastify/helmet`)               |
| Внешний HTTP   | встроенный `fetch` (undici) + собственный cookie-jar           |
| API meshok.net | внутренний JSON-API `POST /api/command/<type>` + proof-of-work |
| БД             | SQLite через `better-sqlite3` (синхронный, WAL)                |
| Валидация      | Zod 4                                                          |
| Логи           | pino (через Fastify)                                           |
| UI             | React 19 + Vite 8 (статическая сборка, отдаётся Fastify)       |
| Тесты          | Vitest                                                         |
| Деплой         | Docker Compose + Caddy (HTTPS + basic auth)                    |

Playwright/Chromium **не используется**: Cloudflare отдаёт автоматизированному браузеру
челлендж, а обычные HTTP-запросы к `meshok.net` проходят свободно.

## Команды

```bash
npm run dev          # API + UI dev-сервер (tsx watch)
npm run dev:ui       # только Vite dev-сервер
npm run build        # сборка UI + серверный бандл
npm start            # запуск собранного сервера
npm run typecheck    # tsc --noEmit (сервер + UI)
npm run lint         # eslint
npm run test         # vitest run
npm run test:watch   # vitest
```

Перед сдачей задачи обязательны: `npm run typecheck && npm run lint && npm run test`.

## Структура

```
src/
  index.ts               точка входа: сервисы + сервер + graceful shutdown
  server.ts              сборка Fastify, статика UI, обработчик ошибок
  config.ts              env → типизированный конфиг (zod), fail fast
  logger.ts              pino
  crypto.ts              AES-256-GCM для паролей на диске
  errors.ts              доменные ошибки с HTTP-статусами
  site/meshok.ts         URL и команды meshok.net — единственное место правок
  http/
    cookie-jar.ts        cookies с персистом в data/cookies.json
    pow.ts               решение proof-of-work (sha256, complexity/salt)
    meshok-api.ts        клиент /api/command: логин, лот, ставка
  auth/account-service.ts  вход по паролю, health-check, ensureLoggedIn
  monitor/
    monitor-service.ts   опрос лотов, расчёт fireTime, детект продлений
    providers/           http-provider (основной), seller-api, chain
  scheduler/
    scheduler.ts         тик раз в секунду, постановка задач в очередь
    queue.ts             последовательная очередь ставок
  bid/bid-executor.ts    lots/make-bid + разбор кодов результата
  notify/telegram.ts     события в Telegram
  api/routes.ts          REST
  domain/                чистые функции: шаг ставки, деньги, время, снапшот
  db/                    SQLite: schema.ts, client.ts, repositories.ts
ui/                      React-приложение (Vite)
deploy/                  Dockerfile, Caddyfile
```

## Внутренний API meshok.net (проверено)

Транспорт: `POST {baseUrl}/api/command/{commandType}`, тело — JSON, ответ — JSON
`{correlationId, result}` либо `{correlationId, error}`.

Источники служебных данных:

- `GET /` — HTML с `<script type="application/json" id="__CONFIG__">`, оттуда
  `axios.baseURL` (обычно `/api`) и `pow: {isEnabled, complexity, salt}`.
- `GET /timecode` → `{code: <uint32>}` для PoW.

Команды (`src/site/meshok.ts → MESHOK.commands`):

| Команда | Payload | Результат |
|---|---|---|
| `auth/login` | `{email, password, pow}` | сессия в cookies (`sup_ses` и др.) |
| `auth/get-user` | `{}` | пользователь; без сессии — `AuthorizationError` |
| `lots/get-lot-by-id` | `{lotId}` | лот: `endDate` (ISO UTC), `price`, `bidsCount`, `isAntisniperEnabled`, `strikePrice`, `type` |
| `lots/make-bid` | `{itemId, bid}` | код результата (см. ниже) |

Коды результата `lots/make-bid` (разбираются в `bid-executor.ts`):
`1 AutobidUpdated`, `2 BidOverbidden`, `3 LesserBidPlaced`, `4 BidPlaced`,
`5 OldAutobidWon`, `6 FirstBidAutobid`, `7 FirstBidPlaced`.

Формат ошибки:
```json
{"error":{"name":"AuthorizationError","message":"...","httpCode":401,"info":{"code":3}}}
```

### Proof-of-work

`sha256(salt + email.trim() + nonce)`, первые `complexity` бит — нули.
nonce — 16 байт: первые 8 — `timecode` (high/low uint32 BE), остальные случайные;
кодируется как base36 по 2 символа на байт (32 символа). Реализация: `src/http/pow.ts`.

### Cloudflare

`curl`/`fetch` с обычным User-Agent получают HTML без челленджа с «чистых» IP
(например, домашний интернет). Автоматизированный Chromium (Playwright, включая
`channel: chrome`) получает «Выполнение проверки безопасности» — поэтому браузерная
автоматизация удалена.

Датацентровые IP (в том числе egress Docker Desktop) могут получать 403
`Just a moment...`. Клиент распознаёт и русскую, и английскую страницу челленджа и
бросает `BotChallenge`. Обходной путь — `MESHOK_PROXY_URL` с чистым IP.
С прокси используется `undici.fetch` (глобальный `fetch` не принимает
`dispatcher` из пакета `undici`: `UND_ERR_INVALID_ARG`).

## Правила проекта

1. **Никаких магических URL/команд meshok.net вне `src/site/meshok.ts`.**
2. **Деньги — integer копейки в БД (`*_cents`)**, наружу — рубли (`number`).
   Никогда не сравнивать float напрямую.
3. **Время:** в БД — ISO-8601 UTC; в UI — Europe/Moscow (MSK, UTC+3, без DST).
   `endDate` API уже в UTC.
4. **SQL — только параметризованные запросы.**
5. **HTTP — всегда с таймаутом** (`AbortSignal.timeout`), ошибки не глотать:
   pino с контекстом (`snipeId`, `itemId`), событие в `events`, явный статус в API.
6. **Секреты:** пароль meshok шифруется (`crypto.ts`), в логи и ответы API не попадает;
   в API — только `passwordSet: boolean`. Cookie-файл (`data/cookies.json`) — секрет.
7. **Scheduler и monitor — синглтоны**, стартуют/останавливаются вместе с сервером.
8. **Ставки строго последовательны** (очередь `TaskQueue`), без параллельных запросов.
9. **Тесты:** доменная логика, PoW, HTTP-клиент и провайдеры — обязательны; сеть мокать.
10. **UI:** поведение, а не реализация. В списках всегда `key`, ошибки/loading явные.
11. **Не коммитить без явной команды.** По завершении показать `git status`/`git diff`.

## Бизнес-правила meshok (учтено в коде)

- Ставка = **максимальная цена** (proxy bidding).
- Минимальный шаг: `<20₽ → 1₽`, `<60 → 2`, `<140 → 4`, `<350 → 8`, `<750 → 15`,
  `≥750 → 2%`. Реализация: `domain/bid-step.ts`.
- Аукцион продлевается, если ставка сделана в последние 15 мин; `antisniper` —
  дополнительно на каждую ставку в последние 3 мин. Поэтому после выставления
  `fireTime` мониторинг продолжается и пересчитывает момент.
- `maxPrice >= strikePrice` (блиц) → мгновенный выкуп; UI предупреждает.
- `maxPrice <= currentPrice` → ставка невозможна; снайп помечается ошибкой заранее.

## Известные ограничения

- Команды и поля API не документированы официально: при изменении сайта правки в
  `src/http/meshok-api.ts` и `src/site/meshok.ts`.
- CAPTCHA не обходится: снайп останавливается, пользователь ставит вручную.
- Cloudflare может начать блокировать и HTTP-запросы (с нашего IP пока проходит).
- Один аккаунт и один инстанс, без горизонтального масштабирования.
