// /api/catalog — отдельный backend-for-frontend для НОВОГО каталога (api.auctionsapi.com, Encar
// и др. источники). 04.11.2026. Один serverless-файл, экшены через ?action= — как у api/auctions.js,
// чтобы не плодить функции (на проекте уже 22+ файла в api/, лимит плана никто не проверял).
// НЕ смешивать с api/auctions.js / api/korea.js (другой хост, другой ключ, другие поля — см. бриф
// Федора и server/catalog-api.js). Ключ никогда не уходит в браузер: только через этот эндпоинт.
const {sendJson, methodNotAllowed, getQuery} = require("../server/http");
const cat = require("../server/catalog-api");
const {fetchCadUsdRate} = require("../server/cad-rate");
const {fetchT} = require("../server/fetchx");
const pt = require("../server/powertrain");
const car_ = require("../server/ca-results");
const sbr = require("../server/supabase");
const clients = require("../server/clients");

const LANGS = new Set(["en", "ru", "uk", "pl", "bg", "sq"]);
const SORTS = new Set(["newest", "oldest", "cheaper", "expensive", "odometer_asc", "odometer_desc", "year_asc", "year_desc", "auction_nearest"]);

function pickLang(q){
  const raw = String(q.get("lang") || "").toLowerCase();
  // §2.1: наш UI ru/ro/en — ro не поддержан апстримом, шлём en и переводим сами на фронте.
  if(LANGS.has(raw)) return raw;
  if(raw === "ro") return "en";
  return "ru";
}

function clampInt(v, min, max, def){
  const n = parseInt(v, 10);
  if(!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function csvInts(v){
  return String(v || "").split(",").map(s => parseInt(s, 10)).filter(Number.isFinite);
}

function parseModelPairs(v){
  // "88:120,88:130" -> {88:[120,130]}
  const map = {};
  for(const pair of String(v || "").split(",")){
    const [b, m] = pair.split(":").map(x => parseInt(x, 10));
    if(!Number.isFinite(b) || !Number.isFinite(m)) continue;
    (map[b] = map[b] || []).push(m);
  }
  return map;
}

function buildBrandsParam(q){
  // Приоритет: vehicle_selection (полная иерархия с поколениями) > brand_id/model_id (плоско).
  const vs = q.get("vehicle_selection");
  if(vs){
    try{
      const parsed = JSON.parse(vs);
      if(Array.isArray(parsed?.brands) && parsed.brands.length) return parsed.brands;
    }catch(e){ /* битый JSON в адресе — игнорируем, попробуем плоские параметры */ }
  }
  const brandIds = csvInts(q.get("brand_id"));
  if(!brandIds.length) return null;
  const modelMap = parseModelPairs(q.get("model_id"));
  return brandIds.map(id => ({id, models:(modelMap[id] || []).map(mid => ({id:mid}))}));
}


// ---- Поколения (15.11.2026) ----
// Справочник провайдера: (1) обрывается на 2022 — у свежего поколения to_year=2022 (Sportage V «2021–2022»,
// Tesla Model Y «2020–2022»), (2) приходит вперемешку, (3) generation_id у машин в каталоге часто null
// (Корея ≈50%, Канада/OpenLane 100%) — фильтр по id терял машины. Поэтому: список — новые первыми, верх
// у самого свежего поколения открыт; фильтр по поколению — по диапазону лет (как на /auctions).
function normGens(rows){
  const items = (Array.isArray(rows) ? rows : []).filter(g => g && g.id != null).map(g => ({
    id:g.id, name:g.name || "", brand_id:g.brand_id, model_id:g.model_id, vehicle_type:g.vehicle_type,
    from_year:g.from_year || null, to_year:g.to_year || null, ordinal:g.ordinal || null, code:g.code || null
  }));
  const dated = items.filter(g => g.from_year);
  if(dated.length){
    const newest = dated.reduce((a, b) => (b.from_year > a.from_year ? b : a));
    if(newest.to_year == null || newest.to_year >= 2021) newest.to_year = null;
  }
  return items.sort((a, b) => (b.from_year || 0) - (a.from_year || 0));
}
// Выбрано ровно одно «модель + поколения» → убираем generation_id из запроса, возвращаем диапазон лет.
async function genYearRange(brands, src){
  if(!Array.isArray(brands)) return null;
  const picks = [];
  let withGen = 0;
  for(const b of brands) for(const m of (b && b.models) || []) if(m && Array.isArray(m.generations) && m.generations.length){ withGen++; picks.push(m); }
  if(withGen !== 1) return null;
  const m = picks[0];
  let rows;
  try{ rows = normGens(await cat.listGenerations(String(m.id), "en", src)); }catch(e){ return null; }
  const want = new Set(m.generations.map(g => String(g.id)));
  const sel = rows.filter(g => want.has(String(g.id)) && g.from_year);
  if(!sel.length || sel.length !== want.size) return null;
  const asc = sel.slice().sort((a, b) => a.from_year - b.from_year);
  let to = asc[0].to_year;
  for(let i = 1; i < asc.length; i++){
    if(to != null && asc[i].from_year > to + 1) return null;   // разрыв между выбранными поколениями — оставляем фильтр по id
    to = (to == null || asc[i].to_year == null) ? null : Math.max(to, asc[i].to_year);
  }
  return {model:m, from:asc[0].from_year, to};
}

// Источник: kr — Encar (Корея, по умолчанию), ca — OpenLane (Канада). 06.11.2026.
function pickSrc(q){ return cat.srcOf(String(q.get("src") || "").toLowerCase()); }

async function buildSearchQuery(q, {forCount}){
  const parts = [];
  const lang = pickLang(q);
  parts.push(`lang=${encodeURIComponent(lang)}`);

  const domainId = await cat.resolveDomainId(pickSrc(q));
  cat.qsArray(parts, "domains", [domainId]);

  const vehicleType = q.get("vehicle_type") === "motorcycle" ? "motorcycle" : null;
  if(vehicleType) cat.qsPush(parts, "vehicle_type", vehicleType);

  const vin = String(q.get("vin") || "").trim();
  if(vin) cat.qsPush(parts, "vin", vin.slice(0, 19));

  const brands = buildBrandsParam(q);
  let yFrom = clampInt(q.get("year_from"), 1800, 3000, undefined);
  let yTo = clampInt(q.get("year_to"), 1800, 3000, undefined);
  const gr = await genYearRange(brands, pickSrc(q));
  if(gr){
    gr.model.generations = [];   // по id не фильтруем — только модель + годы
    yFrom = yFrom == null ? gr.from : Math.max(yFrom, gr.from);
    if(gr.to != null) yTo = yTo == null ? gr.to : Math.min(yTo, gr.to);
  }
  if(brands) cat.qsBrands(parts, brands);

  cat.qsPush(parts, "price_from", clampInt(q.get("price_from"), 0, 9_000_000_000_000, undefined));
  cat.qsPush(parts, "price_to", clampInt(q.get("price_to"), 1, 9_000_000_000_000, undefined));
  const currency = String(q.get("currency") || "").trim().toLowerCase();
  if(/^[a-z]{3}$/.test(currency)) cat.qsPush(parts, "currency", currency);

  cat.qsPush(parts, "year_from", yFrom);
  cat.qsPush(parts, "year_to", yTo);
  cat.qsPush(parts, "odometer_from", clampInt(q.get("odometer_from"), 0, 999_999_999, undefined));
  cat.qsPush(parts, "odometer_to", clampInt(q.get("odometer_to"), 0, 999_999_999, undefined));
  cat.qsPush(parts, "engine_volume_from", clampInt(q.get("engine_volume_from"), 0, 999_999_999, undefined));
  cat.qsPush(parts, "engine_volume_to", clampInt(q.get("engine_volume_to"), 0, 999_999_999, undefined));
  cat.qsPush(parts, "power_hp_from", clampInt(q.get("power_hp_from"), 0, 100_000, undefined));
  cat.qsPush(parts, "power_hp_to", clampInt(q.get("power_hp_to"), 0, 100_000, undefined));
  cat.qsPush(parts, "seats", clampInt(q.get("seats"), 1, 200, undefined));

  cat.qsArray(parts, "body_types", csvInts(q.get("body_type_id")));
  cat.qsArray(parts, "fuels", csvInts(q.get("fuel_id")));
  cat.qsArray(parts, "damages", csvInts(q.get("damage_id")));
  cat.qsArray(parts, "conditions", csvInts(q.get("condition_id")));
  cat.qsArray(parts, "availabilities", csvInts(q.get("availability_id")));
  cat.qsArray(parts, "emissions", csvInts(q.get("emission_id")));
  cat.qsArray(parts, "drive_wheels", csvInts(q.get("drive_wheel_id")));
  cat.qsArray(parts, "colors", csvInts(q.get("color_id")));
  cat.qsArray(parts, "interior_colors", csvInts(q.get("interior_color_id")));
  cat.qsArray(parts, "cylinders", csvInts(q.get("cylinders")));

  for(const [uiKey, upKey] of [["transmission", "transmission"], ["seller_type", "seller_type"], ["steering_wheel_position", "steering_wheel_position"], ["airbags", "airbags"]]){
    const v = clampInt(q.get(uiKey), 0, 99, undefined);
    if(v !== undefined) cat.qsPush(parts, upKey, v);
  }

  for(const flag of ["is_auction", "is_leasing"]){
    const raw = q.get(flag);
    if(raw === "1" || raw === "0") cat.qsPush(parts, flag, raw === "1");
  }
  // Корея: машины в лизинге (≈5,5%) не показываем — цена в объявлении не цена авто (платёж/остаток), клиенты просят «авто за $200» (Федор 07.12.2026).
  // Увидеть их можно только явным фильтром «В лизинге → Только лизинг» (is_leasing=1).
  if(pickSrc(q) === "kr" && q.get("is_leasing") !== "1" && q.get("is_leasing") !== "0") cat.qsPush(parts, "is_leasing", false);
  for(const [uiKey, upKey] of [["keys_available", "keys_available"], ["manufacturer_certified", "is_manufacturer_certified"], ["has_inspections", "has_inspections"], ["has_history_reports", "has_history_reports"]]){
    const raw = q.get(uiKey);
    if(raw === "1" || raw === "0") cat.qsPush(parts, upKey, raw);
  }

  if(!forCount){
    const sort = SORTS.has(q.get("sort")) ? q.get("sort") : "newest";
    cat.qsPush(parts, "sort", sort);
    const perPage = clampInt(q.get("per_page"), 2, 50, 24);
    const page = clampInt(q.get("page"), 1, Math.floor(10000 / perPage), 1);
    cat.qsPush(parts, "perPage", perPage);
    cat.qsPush(parts, "page", page);
  }else{
    const sort = SORTS.has(q.get("sort")) ? q.get("sort") : "newest";
    cat.qsPush(parts, "sort", sort); // §5.3.2: тот же sort для совпадающего count (auction_nearest фильтрует набор).
  }

  return {query:parts.join("&"), lang};
}

// §5.3.2: count кэшируем 60с по хэшу фильтра (без page) — чтобы листание страниц не пересчитывало.
const countCache = new Map();
function cacheCount(key, promise){
  const hit = countCache.get(key);
  if(hit && hit.exp > Date.now()) return hit.promise;
  const exp = Date.now() + 60 * 1000;
  countCache.set(key, {promise, exp});
  return promise;
}

async function doSearch(q){
  const {query: searchQ} = await buildSearchQuery(q, {forCount:false});
  const {query: countQ} = await buildSearchQuery(q, {forCount:true});

  const src = pickSrc(q);
  const searchP = cat.catalogFetch("/search", searchQ, {src});
  const countP = cacheCount(src + "|" + countQ, cat.catalogFetch("/search/count", countQ, {src}).catch(e => ({__failed:true, error:e})));

  // Канада (OpenLane): sort=auction_nearest у провайдера не просто сортирует, а ОТСЕКАЕТ машины без торгов впереди
  // (41 тыс. → 3 тыс.). Поэтому для CA всегда считаем оба числа — «все» и «торги впереди» — и клиент показывает переключатель.
  let scope = null;
  if(src === "ca"){
    try{
      const mk = async sortName => {
        const qq = new URLSearchParams(q.toString()); qq.set("sort", sortName);
        const {query: cq} = await buildSearchQuery(qq, {forCount:true});
        const r = await cacheCount(src + "|" + cq, cat.catalogFetch("/search/count", cq, {src}).catch(e => ({__failed:true, error:e})));
        return r && !r.__failed && Number.isFinite(Number(r.count)) ? Number(r.count) : null;
      };
      const [all, upcoming] = await Promise.all([mk("newest"), mk("auction_nearest")]);
      if(all != null || upcoming != null) scope = {all, upcoming};
    }catch(e){ scope = null; }
  }

  const [searchRes, countRes] = await Promise.all([searchP, countP]);

  let total;
  let countFailed = false;
  if(countRes && countRes.__failed){
    countFailed = true;
    total = Math.min(10000, Number(searchRes?.meta?.total) || 0);
  }else{
    total = Number(countRes?.count);
    if(!Number.isFinite(total)) total = Math.min(10000, Number(searchRes?.meta?.total) || 0);
  }

  const perPage = Number(searchRes?.meta?.per_page) || 24;
  const items = Array.isArray(searchRes?.data) ? searchRes.data.slice(0, perPage) : [];

  return {
    ok:true,
    items,
    total,
    countApprox:countFailed,
    scope,
    page:Number(searchRes?.meta?.current_page) || 1,
    perPage,
    lastReachablePage:Math.max(1, Math.floor(10000 / perPage)),
  };
}

// Курс USD→KRW/EUR для показа цен Encar в $ (05.11.2026). Считает сервер (у браузера frankfurter режет CORS).
// Основной источник — Naver (решение Федора 05.11.2026): курс калькулятора валют Naver = базовый курс KEB Hana
// (매매기준율), тот же, что в поиске naver.com «usd». Запас RATE_MARGIN в нашу пользу: делим вон на чуть МЕНЬШИЙ
// курс → цена в $ на сайте чуть выше рыночной (покрывает движение курса до оплаты). Запасные — рыночные API.
const RATE_MARGIN = 0.02; // 2%: 1 356.5 ₩/$ на Naver → считаем по 1 329.4
const naverUrl = to => "https://m.search.naver.com/p/csearch/content/qapirender.nhn?key=calculator&pkid=141&q=%ED%99%98%EC%9C%A8&where=m&u1=keb&u6=standardUnit&u7=0&u3=USD&u4=" + to + "&u8=down&u2=1";
async function naverRate(to){
  const r = await fetchT(naverUrl(to), {headers:{accept:"application/json", "user-agent":"Mozilla/5.0"}}, 5000);
  if(!r.ok) return 0;
  const d = await r.json();
  const row = d && Array.isArray(d.country) ? d.country[1] : null;
  return row ? Number(String(row.value || "").replace(/,/g, "")) || 0 : 0;
}
let ratesCache = null;
async function getRates(){
  if(ratesCache && Date.now() - ratesCache.t < 3600e3) return ratesCache.v;
  const sources = [
    ["m.search.naver.com", async () => { const [krw, eur, cad] = await Promise.all([naverRate("KRW"), naverRate("EUR").catch(() => 0), naverRate("CAD").catch(() => 0)]); return {krw, eur, cad}; }],
    ["api.frankfurter.app", async () => { const r = await fetchT("https://api.frankfurter.app/latest?from=USD&to=KRW,EUR,CAD", {headers:{accept:"application/json"}}, 5000); const d = r.ok ? await r.json() : null; return d && d.rates && {krw:d.rates.KRW, eur:d.rates.EUR, cad:d.rates.CAD}; }],
    ["open.er-api.com", async () => { const r = await fetchT("https://open.er-api.com/v6/latest/USD", {headers:{accept:"application/json"}}, 5000); const d = r.ok ? await r.json() : null; return d && d.rates && {krw:d.rates.KRW, eur:d.rates.EUR, cad:d.rates.CAD}; }],
  ];
  for(const [src, get] of sources){
    try{
      const v = await get();
      if(v && v.krw > 100 && v.krw < 10000){
        // CAD (Канада): тот же курс TD Bank, что у калькулятора лота на странице аукционов (server/cad-rate.js), БЕЗ своего запаса —
        // иначе одна и та же машина в каталоге Канады и на аукционах стоила бы по-разному. usdCad = CAD за 1 $ (= 1 / cadUsd).
        const cadUsd = await fetchCadUsdRate().catch(() => 0);
        const cad = cadUsd > 0.3 && cadUsd < 2 ? Math.round(10000 / cadUsd) / 10000 : 0;
        const out = {usdKrw:Math.round(v.krw * (1 - RATE_MARGIN) * 100) / 100, marketKrw:v.krw, margin:RATE_MARGIN, usdEur:v.eur || 0,
          usdCad:cad, marketCad:cad, cadUsd:cadUsd || 0, cadSrc:"td", src, at:new Date().toISOString()};
        ratesCache = {t:Date.now(), v:out};
        return out;
      }
    }catch(e){ /* следующий источник */ }
  }
  return ratesCache ? ratesCache.v : null;
}

// Факты для карточки в шапке /korea и /canada (06.11.2026, Федор: «в Корее про Корею, в Канаде про Канаду»).
// Только реальные подсчёты /search/count с фильтрами каталога; кэш 30 мин в памяти (+ CDN), запросы — параллельно.
const FRESH_YEAR = () => new Date().getFullYear() - 2;
const CAT_FACTS = {
  kr:[["total", p => {}], ["inspections", p => cat.qsPush(p, "has_inspections", "1")], ["history", p => cat.qsPush(p, "has_history_reports", "1")],
      ["hybrids", p => cat.qsArray(p, "fuels", [3])], ["ev", p => cat.qsArray(p, "fuels", [2])],
      ["fresh", p => cat.qsPush(p, "year_from", FRESH_YEAR())], ["lowkm", p => cat.qsPush(p, "odometer_to", 30000)]],
  ca:[["total", p => {}], ["auctionSoon", p => {}, "auction_nearest"], ["inspections", p => cat.qsPush(p, "has_inspections", "1")],
      ["fresh", p => cat.qsPush(p, "year_from", FRESH_YEAR())], ["ev", p => cat.qsArray(p, "fuels", [2])], ["hybrids", p => cat.qsArray(p, "fuels", [3])],
      ["pickups", p => cat.qsArray(p, "body_types", [4])], ["lowkm", p => cat.qsPush(p, "odometer_to", 50000)]]
};
const catFactsCache = new Map();
async function catalogFacts(src){
  const c = catFactsCache.get(src);
  if(c && Date.now() - c.t < 30 * 60e3) return c.v;
  const dom = await cat.resolveDomainId(src).catch(() => null);
  const out = {ok:true, src, freshYear:FRESH_YEAR()};
  await Promise.all(CAT_FACTS[src].map(async ([k, add, sort]) => {
    const parts = ["lang=en"];
    if(dom) cat.qsArray(parts, "domains", [dom]);
    add(parts);
    cat.qsPush(parts, "sort", sort || "newest");
    try{
      const r = await cat.catalogFetch("/search/count", parts.join("&"), {src, timeoutMs:8000, retries:0});
      const n = Number(r && r.count);
      if(Number.isFinite(n) && n > 0) out[k] = n;
    }catch(_){}
  }));
  // «Живое» (06.11.2026, Федор: «самые дорогие, эксклюзивные, новости — будь уникальным»): самая дорогая машина, только что
  // добавленное объявление, суперкары, курс валюты. Всё — из того же каталога/курса, что на странице, ничего не выдумываем.
  await Promise.all([
    carFact(src, dom, "expensive").then(v => { if(v) out.topCar = v; }).catch(() => {}),
    carFact(src, dom, "newest").then(v => { if(v) out.newest = v; }).catch(() => {}),
    brandCount(src, dom, EXOTIC_BRANDS).then(n => { if(n > 0) out.exotic = n; }).catch(() => {}),
    brandCount(src, dom, ["Porsche"]).then(n => { if(n > 0) out.porsche = n; }).catch(() => {}),
    getRates().then(r => { if(r){ if(src === "kr" && r.marketKrw) out.rate = {cur:"KRW", v:r.marketKrw}; if(src === "ca" && r.marketCad) out.rate = {cur:"CAD", v:r.marketCad}; } }).catch(() => {})
  ]);
  if(Object.keys(out).length > 3){ catFactsCache.set(src, {t:Date.now(), v:out}); return out; }
  return c ? c.v : out;
}
const EXOTIC_BRANDS = ["Ferrari", "Lamborghini", "Rolls-Royce", "Bentley", "McLaren", "Aston Martin", "Maybach", "Bugatti"];
const ogc = require("../server/og-catcar");
const {catSlug} = require("../server/slug");
async function brandCount(src, dom, names){
  const all = await cat.listBrands("en", "automobile", src);
  const want = new Set(names.map(n => n.toLowerCase()));
  const ids = (all || []).filter(b => b && want.has(String(b.name || "").toLowerCase())).map(b => ({id:b.id}));
  if(!ids.length) return 0;
  const parts = ["lang=en"]; if(dom) cat.qsArray(parts, "domains", [dom]);
  cat.qsBrands(parts, ids); cat.qsPush(parts, "sort", "newest");
  const r = await cat.catalogFetch("/search/count", parts.join("&"), {src, timeoutMs:8000, retries:0});
  return Number(r && r.count) || 0;
}
async function carFact(src, dom, sort){
  const parts = ["lang=en"]; if(dom) cat.qsArray(parts, "domains", [dom]);
  cat.qsPush(parts, "sort", sort); cat.qsPush(parts, "perPage", 12); cat.qsPush(parts, "page", 1);
  const r = await cat.catalogFetch("/search", parts.join("&"), {src, timeoutMs:8000, retries:0});
  const rates = await getRates().catch(() => null);
  const cands = [];
  for(const car of (Array.isArray(r && r.data) ? r.data : [])){
    if(!(car.brand && car.brand.name && car.model && car.model.name && car.year)) continue;   // без модели («2023 BMW») не показываем
    const title = [car.year, car.brand.name, car.model.name].join(" ");
    const ls = ogc.defaultListing(car), p = ogc.priceOf(ls, src);
    if(!p) continue;
    const c = String(p.cur || "").toLowerCase();
    const usd = c === "usd" ? p.amount : c === "krw" && rates && rates.usdKrw ? p.amount / rates.usdKrw : c === "cad" && rates && rates.usdCad ? p.amount / rates.usdCad : 0;
    // заглушки и ошибки цены («999 999 999 ₩», BMW 7 за $748k): обычная марка — до $300k, суперкар — до $900k
    const exo = EXOTIC_BRANDS.concat(["Porsche"]).some(n => n.toLowerCase() === String(car.brand.name).toLowerCase());
    if(!(usd > 300) || usd > (exo ? 900000 : 300000)) continue;
    cands.push({title, usd:Math.round(usd), href:(src === "ca" ? "/canada/" : "/korea/") + catSlug(car), at:(ls && ls.created_at) || null});
  }
  if(sort === "expensive"){
    // выброс: цена больше чем вдвое выше следующей — скорее ошибка продавца, берём следующую
    for(let i = 0; i < cands.length; i++) if(!cands[i + 1] || cands[i].usd <= cands[i + 1].usd * 2) return cands[i];
    return null;
  }
  return cands[0] || null;
}


// Витрина для главной (06.11.2026, блок «Авто из Кореи»): свежие объявления с техосмотром и историей, обычный
// ценовой диапазон. Сервер отдаёт уже ГОТОВЫЕ карточки (цена в $ по нашему курсу, без вложенных листингов) и
// кэширует на 15 мин (память + CDN) — главная не дёргает платный поиск на каждый заход. Цена — цена в Корее,
// НЕ «под ключ» (доставки и растаможки в ней нет), так и подписывается на странице.
const SHOWCASE_MIN_USD = 6000, SHOWCASE_MAX_USD = 45000;
const showcaseCache = new Map();
// «5er» → «5 Series», «C-klasse» → «C-Class» — как displayModel на странице аукционов (названия моделей BMW/Mercedes в справочнике немецкие)
function niceModel(m){
  m = String(m || "").trim();
  const ser = m.match(/^(\d)er\b(.*)$/i);
  if(ser) return (ser[1] + " Series" + ser[2]).trim();
  return m.replace(/-klasse\b/i, "-Class");
}
function showcaseItem(car, rates, src){
  if(!(car && car.id && car.year && car.brand && car.brand.name && car.model && car.model.name)) return null;
  const ls = ogc.defaultListing(car);
  const imgs = ls && Array.isArray(ls.images) ? ls.images : [];
  const im = imgs.map(i => i && (i.preview || i.original || i.downloaded)).find(Boolean);
  if(!im) return null;
  const p = ogc.priceOf(ls, src);
  if(!p) return null;
  const c = String(p.cur || "").toLowerCase();
  const usd = c === "usd" ? p.amount : c === "krw" && rates && rates.usdKrw ? p.amount / rates.usdKrw : 0;
  if(!(usd >= SHOWCASE_MIN_USD && usd <= SHOWCASE_MAX_USD)) return null;   // заглушки («999 999 999 ₩») и выбросы не показываем
  const ev = car.fuel && car.fuel.id === 2;
  return {
    href:"/korea/" + catSlug(car),
    title:[car.year, car.brand.name, niceModel(car.model.name)].join(" "),
    img:im,
    usd:Math.round(usd / 10) * 10,
    km:ls && Number(ls.odometer) > 0 ? Number(ls.odometer) : 0,
    fuel:car.fuel ? car.fuel.id : 0,
    engine:!ev && Number(car.engine_volume) > 0 ? Math.round(car.engine_volume / 100) / 10 : 0,
    trans:car.transmission ? car.transmission.id : 0,
    insp:!!car.has_inspections, hist:!!car.has_history_reports
  };
}
async function catalogShowcase(src){
  const c = showcaseCache.get(src);
  if(c && Date.now() - c.t < 15 * 60e3) return c.v;
  const dom = await cat.resolveDomainId(src);
  const parts = ["lang=en"];
  cat.qsArray(parts, "domains", [dom]);
  cat.qsPush(parts, "has_inspections", "1");
  cat.qsPush(parts, "has_history_reports", "1");
  cat.qsPush(parts, "year_from", new Date().getFullYear() - 6);
  cat.qsPush(parts, "currency", "usd");
  cat.qsPush(parts, "price_from", SHOWCASE_MIN_USD);
  cat.qsPush(parts, "price_to", SHOWCASE_MAX_USD);
  cat.qsPush(parts, "sort", "newest");
  cat.qsPush(parts, "perPage", 50);
  cat.qsPush(parts, "page", 1);
  const countParts = ["lang=en"]; cat.qsArray(countParts, "domains", [dom]); cat.qsPush(countParts, "sort", "newest");
  const [res, cnt, rates] = await Promise.all([
    cat.catalogFetch("/search", parts.join("&"), {src, timeoutMs:9000, retries:1}),
    cat.catalogFetch("/search/count", countParts.join("&"), {src, timeoutMs:6000, retries:0}).catch(() => null),
    getRates().catch(() => null)
  ]);
  const seenModel = new Set(), perBrand = {};
  const items = [];
  for(const car of (Array.isArray(res && res.data) ? res.data : [])){
    const it = showcaseItem(car, rates, src);
    if(!it) continue;
    const bk = car.brand.name, mk = bk + "|" + car.model.name;
    if(seenModel.has(mk) || (perBrand[bk] || 0) >= 3) continue;   // разнообразие: одна модель — одна карточка, марка — до трёх
    seenModel.add(mk); perBrand[bk] = (perBrand[bk] || 0) + 1;
    items.push(it);
    if(items.length >= 12) break;
  }
  const total = Number(cnt && cnt.count) || 0;
  const v = {ok:true, items, total};
  if(items.length >= 4){ showcaseCache.set(src, {t:Date.now(), v}); return v; }
  return c ? c.v : v;
}


// ---- Канада: собственный архив итогов торгов (крон) и статистика «как уходили похожие» (09.12.2026) ----
let caOverall = {at: 0, v: null};
async function caOverallStats(){
  if(caOverall.v && Date.now() - caOverall.at < 30 * 60e3) return caOverall.v;
  const since = new Date(Date.now() - 90 * 24 * 3600e3).toISOString(), until = new Date(Date.now() - 60 * 60e3).toISOString();
  const rows = await sbr.rest(`/ca_results?ends_at=gte.${encodeURIComponent(since)}&ends_at=lt.${encodeURIComponent(until)}&select=had_bids,last_bid,market_avg&order=ends_at.desc&limit=5000`);
  caOverall = {at: Date.now(), v: car_.summarize(Array.isArray(rows) ? rows : [])};
  return caOverall.v;
}
async function caArchiveTick(res){
  const search = async page => {
    const qq = new URLSearchParams({src:"ca", sort:"auction_nearest", per_page:"50", page:String(page), lang:"en"});
    const {query} = await buildSearchQuery(qq, {forCount:false});
    const r = await cat.catalogFetch("/search", query, {src:"ca"});
    return Array.isArray(r && r.data) ? r.data : [];
  };
  const upsert = rows => sbr.rest(`/ca_results?on_conflict=id`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify(rows)});
  let out;
  try{ out = await car_.collect({search, upsert}); }
  catch(e){ return sendJson(res, 200, {ok:false, error:String(e && e.message || e).slice(0, 200)}, {"cache-control":"no-store"}); }
  // «Выгодный лот»: ставка ≤ нижней четверти исторических долей от рынка, торги заканчиваются в ближайший час → менеджеру в Telegram
  let deals = 0;
  try{
    const overall = await caOverallStats();
    const soon = out.rows.filter(r => r.year >= 2016 && Date.parse(r.ends_at) - Date.now() < 60 * 60e3 && Date.parse(r.ends_at) > Date.now() && car_.dealVerdict(r, overall));
    if(soon.length){
      const ids = soon.map(r => `"${r.id}"`).join(",");
      const done = await sbr.rest(`/ca_results?id=in.(${encodeURIComponent(ids)})&notified=eq.true&select=id`).catch(() => []);
      const skip = new Set((done || []).map(x => x.id));
      const rates = await getRates().catch(() => null);
      for(const r of soon.filter(x => !skip.has(x.id)).slice(0, 4)){
        const v = car_.dealVerdict(r, overall);
        const usd = rates && rates.usdCad ? ` ≈ $${Math.round(r.last_bid / rates.usdCad / 10) * 10}` : "";
        const mins = Math.max(1, Math.round((Date.parse(r.ends_at) - Date.now()) / 60000));
        const link = `${clients.SITE}/canada/${encodeURIComponent(catSlug({id:r.car_id, vin:r.vin, year:r.year, brand:{name:r.brand}, model:{name:r.model}}))}`;
        const text = `💎 <b>Канада: ставка ниже типичной</b>\n${clients.esc([r.year, r.brand, r.model, r.badge].filter(Boolean).join(" "))}${r.odometer ? " · " + r.odometer.toLocaleString("ru-RU") + " км" : ""}\nСтавка ${r.last_bid.toLocaleString("ru-RU")} CAD${usd} — ${Math.round(v.ratio * 100)}% от рынка (обычно уходят от ${Math.round(v.p25 * 100)}%, медиана ${Math.round(v.median * 100)}%)\nТорги закончатся через ~${mins} мин`;
        const ok = await clients.notifyManager(sbr.rest, "cadeal", text, [{text:"Открыть лот", url:link}]).catch(() => false);
        if(ok){ await sbr.rest(`/ca_results?id=eq.${encodeURIComponent(r.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({notified:true})}).catch(() => {}); deals++; }
      }
    }
  }catch(_){}
  return sendJson(res, 200, {ok:true, pages:out.pages, seen:out.seen, written:out.written, deals}, {"cache-control":"no-store"});
}
// Как уходили похожие (последние ставки): та же марка+модель, год ±1 (если мало — все годы), сводка + 6 последних
async function caResultsStats(q, res){
  const brand = String(q.get("brand") || "").slice(0, 60), model = String(q.get("model") || "").slice(0, 60), year = Number(q.get("year")) || 0;
  if(!brand || !model) return sendJson(res, 400, {ok:false, error:"bad_params"});
  let rows;
  try{
    rows = await sbr.rest(`/ca_results?brand=eq.${encodeURIComponent(brand)}&model=eq.${encodeURIComponent(model)}&select=year,odometer,ends_at,start_bid,last_bid,market_avg,had_bids&order=ends_at.desc&limit=400`);
  }catch(e){ return sendJson(res, 200, {ok:false, error:"unavailable"}, {"cache-control":"public, max-age=60"}); }
  rows = Array.isArray(rows) ? rows : [];
  const near = year ? rows.filter(r => Math.abs((r.year || 0) - year) <= 1) : rows;
  const use = near.length >= 8 ? near : rows;
  const sum = car_.summarize(use);
  const overall = await caOverallStats().catch(() => null);
  const recent = use.filter(r => r.had_bids && r.last_bid > 0).slice(0, 6).map(r => ({year:r.year, odometer:r.odometer, bid:r.last_bid, ends_at:r.ends_at, market:r.market_avg}));
  return sendJson(res, 200, {ok:true, scope: use === near ? "year" : "all", sum, recent, overall: overall && overall.ratio ? {ratio: overall.ratio} : null, dealReady: !!(overall && overall.ratio && overall.ratio.n >= car_.MIN_SAMPLES_DEAL)}, {"cache-control":"public, max-age=600, s-maxage=1800"});
}

module.exports = async function handler(req, res){
  if(req.method !== "GET") return methodNotAllowed(res);
  const q = getQuery(req);
  const action = String(q.get("action") || "search");
  const src = pickSrc(q);

  try{
    if(action === "caarchive"){
      const sec = process.env.CRON_SECRET, auth = String(req.headers.authorization || "");
      if(!sec || auth !== "Bearer " + sec) return sendJson(res, 401, {ok:false, error:"unauthorized"}, {"cache-control":"no-store"});
      return await caArchiveTick(res);
    }
    if(action === "caresults") return await caResultsStats(q, res);
    if(action === "search"){
      const data = await doSearch(q);
      return sendJson(res, 200, data, {"cache-control":"no-store, private"});
    }

    if(action === "car"){
      const id = String(q.get("id") || "").trim();
      if(!id) return sendJson(res, 400, {ok:false, error:"missing_id"});
      const lang = pickLang(q);
      const data = await cat.catalogFetch(`/cars/${encodeURIComponent(id)}`, `lang=${encodeURIComponent(lang)}`, {src});
      return sendJson(res, 200, {ok:true, car:data?.data || data}, {"cache-control":"no-store, private"});
    }

    if(action === "vin"){
      const vin = String(q.get("vin") || "").trim();
      if(!/^[A-Za-z0-9]{10,19}$/.test(vin)) return sendJson(res, 400, {ok:false, error:"bad_vin"});
      const lang = pickLang(q);
      const data = await cat.catalogFetch(`/cars/vin/${encodeURIComponent(vin)}`, `lang=${encodeURIComponent(lang)}`, {src});
      return sendJson(res, 200, {ok:true, car:data?.data || data}, {"cache-control":"no-store, private"});
    }

    // Тип силовой установки и объём по VIN (NHTSA vPIC, без ключа). Нужен Канаде: API дилерских площадок
    // иногда отдаёт plug-in гибрид (BMW X5 xDrive45e) как «электро», а engine_volume у такого — мусор.
    if(action === "vpic"){
      const vin = String(q.get("vin") || "").trim().toUpperCase();
      if(!pt.validVin(vin)) return sendJson(res, 400, {ok:false, error:"bad_vin"}, {"cache-control":"no-store"});
      const m = await pt.vpicBatch([vin], 8000);
      const d = m && m.get(vin);
      if(!d) return sendJson(res, 200, {ok:false, error:m ? "not_decoded" : "unavailable"}, {"cache-control":"public, max-age=60"});
      const k = pt.kindFromVpic(d);
      const l = Number(d.DisplacementL);
      return sendJson(res, 200, {ok:true, kind:k ? k.x : null, level:k ? k.level : "", liters:l > 0 ? Math.round(l * 10) / 10 : 0, cyl:Number(d.EngineNumberofCylinders) || 0,
        make:String(d.Make || ""), model:String(d.Model || ""), trim:String(d.Trim || "")}, {"cache-control":"public, max-age=86400, s-maxage=604800"});
    }

    if(action === "listing"){
      const domainId = String(q.get("domain_id") || "").trim();
      const listingId = String(q.get("listing_id") || "").trim();
      if(!domainId || !listingId) return sendJson(res, 400, {ok:false, error:"missing_listing_ref"});
      const lang = pickLang(q);
      const data = await cat.catalogFetch(`/listing/${encodeURIComponent(domainId)}/${encodeURIComponent(listingId)}`, `lang=${encodeURIComponent(lang)}`, {src});
      return sendJson(res, 200, {ok:true, car:data?.data || data}, {"cache-control":"no-store, private"});
    }

    if(action === "brands"){
      const lang = pickLang(q);
      const vehicleType = q.get("vehicle_type") === "motorcycle" ? "motorcycle" : "automobile";
      const rows = await cat.listBrands(lang, vehicleType, src);
      return sendJson(res, 200, {ok:true, items:rows}, {"cache-control":"public, max-age=3600"});
    }

    if(action === "models"){
      const brandId = String(q.get("brand_id") || "").trim();
      if(!brandId) return sendJson(res, 400, {ok:false, error:"missing_brand_id"});
      const lang = pickLang(q);
      const rows = await cat.listModels(brandId, lang, src);
      return sendJson(res, 200, {ok:true, items:rows}, {"cache-control":"public, max-age=3600"});
    }

    if(action === "options"){
      const ids = String(q.get("ids") || "").split(",").map(s => parseInt(s, 10)).filter(Number.isFinite).slice(0, 100);
      if(!ids.length) return sendJson(res, 200, {ok:true, items:[]});
      const lang = pickLang(q);
      const data = await cat.catalogFetch("/car-options", `ids=${encodeURIComponent(ids.join(","))}&per_page=${ids.length}&lang=${encodeURIComponent(lang)}`, {src});
      const rows = Array.isArray(data?.data) ? data.data : [];
      return sendJson(res, 200, {ok:true, items:rows}, {"cache-control":"public, max-age=3600"});
    }

    if(action === "facts"){
      const src = pickSrc(q) === "ca" ? "ca" : "kr";
      const v = await catalogFacts(src);
      return sendJson(res, 200, v, {"cache-control":Object.keys(v).length > 3 ? "public, max-age=300, s-maxage=900, stale-while-revalidate=3600" : "no-store"});
    }
    if(action === "showcase"){
      // только Корея: у Канады (дилерские аукционы) своя логика цены, витрины для неё пока нет
      const v = await catalogShowcase("kr");
      return sendJson(res, 200, v, {"cache-control":(v.items && v.items.length >= 4) ? "public, max-age=300, s-maxage=900, stale-while-revalidate=3600" : "no-store"});
    }
    if(action === "rates"){
      const r = await getRates();
      if(!r) return sendJson(res, 503, {ok:false, error:"rates_unavailable"}, {"cache-control":"no-store"});
      return sendJson(res, 200, {ok:true, ...r}, {"cache-control":"public, max-age=900, s-maxage=3600, stale-while-revalidate=21600"});
    }

    if(action === "generations"){
      const modelId = String(q.get("model_id") || "").trim();
      if(!modelId) return sendJson(res, 400, {ok:false, error:"missing_model_id"});
      const lang = pickLang(q);
      const rows = normGens(await cat.listGenerations(modelId, lang, src));
      return sendJson(res, 200, {ok:true, items:rows}, {"cache-control":"public, max-age=3600"});
    }

    return sendJson(res, 400, {ok:false, error:"unknown_action"});
  }catch(e){
    if(e instanceof cat.CatalogApiError){
      // Детали — только в серверный лог (без ключа, см. redact() в catalog-api.js), наружу — безопасный текст.
      console.error("[catalog]", action, e.kind, e.detail || e.message);
      if(e.kind === "no_key" || e.kind === "auth" || e.kind === "unavailable"){
        return sendJson(res, 503, {ok:false, error:"catalog_unavailable", message:"The catalog is temporarily unavailable", retryAfterMs:e.retryAfterMs || 0});
      }
      if(e.kind === "not_found"){
        return sendJson(res, 404, {ok:false, error:"not_found", message:e.message});
      }
      if(e.kind === "validation"){
        return sendJson(res, 422, {ok:false, error:"validation", message:e.message, fieldErrors:e.fieldErrors});
      }
      return sendJson(res, 502, {ok:false, error:"upstream", message:"Catalog API is unavailable"});
    }
    console.error("[catalog] unexpected", action, e && e.message || e);
    return sendJson(res, 500, {ok:false, error:"internal"});
  }
};
module.exports.getRates = getRates;
module.exports.doSearch = doSearch;
module.exports.fetchCar = async (id, src) => { const d = await cat.catalogFetch(`/cars/${encodeURIComponent(id)}`, "lang=en", {src:src || "ca"}); return (d && d.data) || d || null; };
module.exports.catalogFacts = catalogFacts;
module.exports.catalogShowcase = catalogShowcase;
module.exports.showcaseItem = showcaseItem;
module.exports.niceModel = niceModel;
module.exports.normGens = normGens;
module.exports.genYearRange = genYearRange;
