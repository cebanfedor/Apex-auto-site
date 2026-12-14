# Apex Auto — project notes (handoff)

Multi-page static site (vanilla HTML/CSS/JS) + Vercel serverless API + Supabase + admin CRM.
Brand: **Apex Auto** — доставка авто из США/Канады в Молдову под ключ. Founder: Федор Чебан.
Public pages in Russian; multilang RU/RO/EN via `i18n.js`.

> **15.12.2026: CLAUDE.md был ~1 МБ (≈250k токенов на каждую сессию) — хронология правок вынесена в `docs/history/`.**
> Здесь остались только правила проекта (запуск, структура, CSS, JS-хуки, деплой, API провайдера, достоверность цен, как отдавать SQL).
> **Новые записи о правках дописывай в `docs/history/current.md`, а не сюда.** Перед работой над областью — найди историю: `git grep -n "ключевое слово" docs/history/` или `grep -n "^## " docs/history/*.md`.
> Части: 
- `docs/history/part-01.md` — 73 разделов: от «Рыночная оценка (comps) — как считается» до «Публикация лота в Telegram-канал со страницы лота (28.09.»
- `docs/history/part-02.md` — 52 разделов: от «Hero-виджет «Быстрый поиск авто» — панель «Выбрать модель» до «Чекбоксы «Марка» в фильтре — сминались в кучу при прокрут»
- `docs/history/part-03.md` — 46 разделов: от «Листинг `/catalog` — реальный размер страницы вдвое уже э» до «Проверка страницы авто Кореи глазами (12.11.2026, Федор: »
- `docs/history/part-04.md` — 74 разделов: от «Полный аудит сайта 13.11.2026 (Федор: «аудит моб. и ПК ве» до «Канада/Корея (целые авто): сохранённые поиски и уведомлен»
- `docs/history/part-05.md` — 43 разделов: от ««В Telegram» на странице машины Канады/Кореи (04.12.2026,» до «Аудит 14–15.12.2026 и пакет доработок («делаем всё подряд»

## Run locally
```
node local-server.js            # serves static + /api on http://localhost:8081 (PORT overridable)
```
No build step. Files are served as-is. (For /api + admin you need env vars — see ADMIN_README.md.)

## Structure
- `index.html` — home: hero, calculator, economy band, "Как мы работаем", "Почему мы", lead form, free-VIN check, hot lots, reviews, FAQ.
- `auctions.html` (+`auctions.css`, `auctions.js`) — Copart/IAAI catalog via auctionsapi.com; lot detail; lead modal.
- `in-transit.html` (+`transit.js`) — «Продажа авто в пути» (бывш. `hot.html`/«Горячие», `/hot` → 301). `about.html`, `contacts.html` — inner pages.
- `styles.css` — **the whole design system** (see below).
- `script.js` — calculator logic (the core). `locations.js` — auction locations/ports data.
- `i18n.js` — translations + RU/RO/EN switcher (injected into `.mainNavV82`).
- `site-content.js` — pulls admin-editable content from `/api/content` and injects it.
- `api/`, `server/`, `supabase/`, `admin/` — backend (serverless functions, Supabase, admin CRM). **Do not break.**

## CSS conventions (IMPORTANT)
- `styles.css` was fully rewritten from scratch (v300): ~530 clean lines replacing the old 9.7k-line legacy.
- It reuses the legacy **class names / ids** (e.g. `heroV45`, `lotImportV118`, `glassSelectV152`, `apexHdrV201`, `apexProcessV205`, `apexFaqV205`) because JS depends on them — **keep these hooks when editing markup**.
- `auctions.css` is a separate stylesheet for the auctions page only.
- **Версии `?v=` — одной командой:** `node scripts/bump.js auctions.css auctions.js i18n.js` (поднимает во всех html разом до максимума+1; без аргументов — список версий). Ресурсы, подключаемые из JS (`newbie.js` в site-nav.js, `admin/*`), — вручную.
- **Cache busting:** HTML links CSS as `styles.css?v=vNNN`. After editing CSS, bump the `?v=` query in all HTML (`index/auctions/hot/about/contacts/admin`) so browsers fetch the new file. Same for `auctions.css?v=`.
- Design tokens at top of `styles.css` (`--red:#ed0012`, neutral light bg, white cards, dark graphite accent cards, Manrope font).

## JS hooks not to break
- Calculator ids: `auction, location, vehicleType, fuel, lotPrice, auctionFeeView, engineLiters, year, portView, landView, insurance, exportDocs, offsite, usdMdl, eurMdl, total, subTotal, breakdown, copyBtn, tgBtn, parseLotBtn`. Duplicate display fields (`auctionFeeView`, `portView`, `landView`) are intentionally hidden via CSS `:has()`.
- `.mainNavV82` must exist (i18n injects lang switcher). `.headerBrand img`, `.heroMainV45 h1/p`, `.telegramHotChecksV88` are admin-content hooks (`site-content.js`).
- Mobile burger: CSS checkbox toggle `#navToggleV210` + `.burgerV210` (no JS).

## Deploy (Vercel)
Vercel-ready (`vercel.json`, `api/` functions, `package.json`). Set env vars in Vercel
(see ADMIN_README.md): `AUCTIONS_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`SUPABASE_ANON_KEY`, `ADMIN_PASSWORD`, `BLOB_READ_WRITE_TOKEN`, etc.

## Done
Modern dark-accent/light design, clean header + burger, calculator polished, 3D globe removed,
"Как работаем" timeline, "Почему мы", reviews, FAQ (single block), SEO (meta/OG/sitemap/robots/schema),
hot-car photos (`assets/hot/`), lightweight SVG-ish logo, full CSS rewrite (v300).

## API (auctionsapi.com) — важно
- Подписка активна **только на LEGACY** API: хост `https://auctionsapi.com/api`,
  авторизация заголовком `x-api-key`, эндпоинты `/cars`(+фильтры), `/manufacturers`,
  `/models/{id}`, `/generations/{id}`, `/search-lot`, `/search-vin`, `/statistics`,
  `/archived-lots`, `/usa/*`. Наш ключ на платном тарифе: `/cars` отдаёт до **1000**
  записей/страницу (не 50 — то был демо-лимит).
- НОВЫЙ API (`api.auctionsapi.com`: `/search`, отчёты истории авто, инспекции,
  опции) нам НЕдоступен — ключ отвечает `"you don't have any data in your
  subscription"`. Для миграции нужен апгрейд подписки у провайдера.
- Финальные цены проданных = поле `final_bid`/`bid` фида один-в-один; расхождение
  с DreamBid/BidCars — разница источников (timed-закрытие), не наш баг.

## Perf-заметки (что сделано)
- about/contacts/hot больше НЕ грузят `locations.js`+`script.js` (там нет калькулятора).
- index: калькуляторные скрипты с `defer`. Каталог: словари фильтров грузятся лениво,
  `updateTabCounts`/`updateCardForecasts` отложены на `requestIdleCallback`.
- Hero/hot-фото в WebP (+ `.jpg`-фолбэк через `onerror`); аватар автора — `founder-avatar.webp`.
- `vercel.json`: immutable-кэш для `.js/.css` (все ссылки версионированы `?v=`), 30д для картинок.

## Достоверность цен из фида (22.09.2026) — ОБЯЗАТЕЛЬНО учитывать
- Фид ставит статус `sold` (6) лотам, чьи торги ЕЩЁ НЕ ПРОШЛИ, а в `final_bid` кладёт пред-ставку. Правило: **торги в будущем →
  лот не продан**. `normalizeLot`: `preBidSold` → активный лот (`statusId 3`, пред-ставка в `currentBid`, `finalBid=0`). Синк такие
  не архивирует; старые записи базы чинит `sanitizeStoredLot` при чтении. Архив (DB и live-фолбэк) — только `auctionDate ≤ now`.
- `finalBid` НИКОГДА не додумывать из истории со статусом `not_sold` (так у BMW M4 64624966 появились «$78 000»). Только из записи со статусом продажи.
- История ставок: `not_sold` со «ставкой» >115% оценки авто или >1.5× текущего Buy Now — отбрасывать (`absurdBid`): продавец не откажется от 78k, чтобы выставить выкуп за 41.5k.
- Карточки (главная, витрины): показывать только текущую ставку / Buy Now; `finalBid` — только у лотов со статусом «продан» и прошедшей датой.
- Прежде чем объяснять пользователю «откуда цифра» — открыть сырые данные лота (detail + priceHistory) и сверить с логикой, не гадать.
- **История продаж — ТОЛЬКО по VIN** (`attachVinHistory`, `/search-vin`): номер лота пересекается между машинами и аукционами и
  меняется при перевыставлении. На странице лота priceHistory и finalBid пересобираются из VIN-данных; в списке карточек (нет VIN-
  запросов) — подпись «по этому лоту нет · полная — на странице лота», не «ранее не продавалась».
- **Одометр Канады**: Copart CA показывает КМ, а фид кладёт то же число в `odometer.mi` и «пересчитывает» в km (двойной пересчёт).
  `normalizeLot`: для канадских лотов (`location.country.iso=ca` или провинция в локации) число = км, `odometer` (мили) = ÷1.609,
  `odometerText` = «N km», `odometerUnit:"km"`. Клиент `dbOdo` показывает «км ≈ миль». В базу уходят корректные мили.
- **Правила Федора 22.09.2026 (вечер)**: (1) весь сайт проверяет историю ПО VIN в первую очередь, номер лота — второстепенно:
  карточки каталога подтягивают `action=vinhist&vins=…` (пачка ≤30, кэш 6ч) и перерисовывают строку «История»; (2) «Рекомендованные» —
  только для витрины без фильтров: любой применённый фильтр (кнопка «Найти» или ссылка с фильтрами) → сортировка «Скоро торги»;
  (3) архив — строго по дате торгов, только что сыгравшие — первыми (`sale_date.desc`, синк ежечасно + лоты с прошедшей датой).
- **Свежесть архива (22.09.2026)**: поисковые ответы кэшируются ≤3 мин (память, `api_cache`, CDN `s-maxage=180`); раньше живой ответ
  лежал в `api_cache` 6ч → сыгравшие лоты не попадали в архив часами. Закрытые торги догоняет `action=syncclosed`
  (GitHub Actions каждые 10 мин, `/archived-lots?minutes=90`). Итоговый лаг «сыгралась → в архиве» ≤ ~13 мин.
- `action=syncsettle` (каждые 10 мин): лоты базы с прошедшей за 3ч датой торгов и archived=false → точечный /search-lot →
  проданные сразу в архив (`upsertClosedLot`), перенесённые — обновить дату. Закрывает пропуски `/archived-lots`.
- **Резерв продавца** (22.09.2026): фид отдаёт `seller_reserve` как объект `{price, updated_at}` (раньше — число). `saleStatusInfo`
  парсит оба вида → `lot.sellerReserve` ($) и `sellerReserveAt`; показывается в карточке (`.dbReserveV1`) и на странице лота (блок «Аукцион»).
- **Призраки в архиве (22.09.2026, RAV4 62012166)**: `/archived-lots` отдаёт и НЕПРОДАННЫЕ раунды; синк писал их `archived=true`,
  а старый нормализатор «додумывал» finalBid из not_sold → в архиве «продан $7 500» у живого лота с Buy Now. Правила теперь:
  архив = `status_id 6` + `final_bid>0` + дата прошла; всё остальное синк пишет живым (statusId 3, finalBid 0). Живой лот при
  открытии страницы/VIN перезаписывает свою строку (`upsertClosedLot` → PATCH archived=false). `action=syncghosts&day=N` —
  оживление по дням (индекс archived+sale_date; без окна дат — statement timeout). `vinhist` отдаёт ВСЕ записи, продажи первыми
  (был срез 12 → продажа под другим лотом терялась → «единственная продажа»).
- Подписи истории: «Единственная продажа (по VIN)» / «Продавалась ранее: $X · дата» / «Выставлялась ранее: N записей, не продана»
  / «Ранее не продавалась (по VIN)». Запись ТЕКУЩЕГО номера лота — не «ранее».

## Как отдавать SQL Федору (26.11.2026, Федор: «по SQL всегда кидай запросы сразу сюда, иначе я не понимаю как их открывать»)
- Любой SQL, который должен выполнить Федор в Supabase SQL Editor, **пиши в чат целиком блоком кода** (готовый к копированию), а не ссылкой на файл миграции в репозитории — файлы он открыть не умеет. Кратко: куда вставить (Supabase → SQL Editor → New query → вставить → Run) и что должно получиться. Несколько VACUUM — по одному запросу.
