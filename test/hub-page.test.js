const {test} = require("node:test");
const assert = require("node:assert");
const path = require("path");

// Подмена слоя базы: hub_stats отдаём из памяти, без сети
const ROWS = [
  {kind:"make", k1:"140", k2:"", live:13017, sold:52947, med:4200, p25:2050, p75:8200, extra:{years:{2019:120, 2020:90, 2008:5}, fuel:{4:10}}, updated_at:"2026-12-22T20:15:00Z"},
  {kind:"make", k1:"187", k2:"", live:3, sold:2, med:8500, p25:5800, p75:12450, extra:null, updated_at:"2026-12-22T20:15:00Z"},
  {kind:"model", k1:"906", k2:"140", live:900, sold:5000, med:5000},
  {kind:"model", k1:"872", k2:"140", live:800, sold:6000, med:4500},
  {kind:"state", k1:"fl", k2:"", live:7711, sold:27829, med:2950, p25:1200, p75:7000},
  {kind:"state", k1:"hi", k2:"", live:1, sold:2, med:1500},
  {kind:"damage", k1:"hail", k2:"", live:1706, sold:9787, med:3450, p25:1500, p75:7100},
  {kind:"damage", k1:"vandalism", k2:"", live:1, sold:3, med:100},
  {kind:"make_damage", k1:"140", k2:"hail", live:10, sold:400, med:3000, p25:1500, p75:6000}
];
const supPath = require.resolve("../server/supabase");
require.cache[supPath] = {id:supPath, filename:supPath, loaded:true, exports:{rest:async url => { const m = /offset=(\d+)/.exec(url); const o = m ? Number(m[1]) : 0; return ROWS.slice(o, o + 1000); }}};
const handler = require("../api/hub-page");
const sitemap = require("../api/hubs-sitemap");

function call(h, query){
  return new Promise(resolve => {
    const res = {headers:{}, setHeader(k, v){ this.headers[k.toLowerCase()] = v; return this; }, status(c){ this.code = c; return this; }, send(b){ resolve({code:this.code, headers:this.headers, body:String(b)}); }};
    h({query, headers:{host:"apexauto.md"}}, res);
  });
}

test("страница марки: цифры, таблицы, FAQ, canonical и hreflang", async () => {
  const r = await call(handler, {kind:"make", slug:"toyota"});
  assert.strictEqual(r.code, 200);
  assert.match(r.body, /<h1>Toyota с аукционов США/);
  assert.match(r.body, /13 017/);
  assert.match(r.body, /<link rel="canonical" href="https:\/\/apexauto\.md\/makes\/toyota">/);
  assert.match(r.body, /hreflang="en" href="https:\/\/apexauto\.md\/makes\/toyota\?lang=en"/);
  assert.match(r.body, /Toyota RAV4/);                              // имя модели из справочника
  assert.match(r.body, /\/auctions\?make=140&model=906/);
  assert.match(r.body, /\/damage\/hail/);                           // повреждения марки
  assert.ok(!/noindex/.test(r.body));
  assert.match(r.body, /FAQPage/);
});

test("страница марки на английском и румынском", async () => {
  const en = await call(handler, {kind:"make", slug:"toyota", lang:"en"});
  assert.match(en.body, /<html lang="en"/);
  assert.match(en.body, /Toyota from US auctions/);
  assert.match(en.body, /<link rel="canonical" href="https:\/\/apexauto\.md\/makes\/toyota\?lang=en">/);
  const ro = await call(handler, {kind:"make", slug:"toyota", lang:"ro"});
  assert.match(ro.body, /de la licitațiile din SUA/);
});

test("мало данных → noindex; неизвестный slug → 404", async () => {
  const thin = await call(handler, {kind:"make", slug:"tesla"});
  assert.strictEqual(thin.code, 200);
  assert.match(thin.body, /<meta name="robots" content="noindex">/);
  const nf = await call(handler, {kind:"make", slug:"no-such-make"});
  assert.strictEqual(nf.code, 404);
  assert.match(nf.body, /noindex/);
  const nd = await call(handler, {kind:"damage", slug:"nope"});
  assert.strictEqual(nd.code, 404);
});

test("штат: площадки из locations.js и доставка до порта", async () => {
  const r = await call(handler, {kind:"state", slug:"florida"});
  assert.strictEqual(r.code, 200);
  assert.match(r.body, /Копарт|Copart/);
  assert.match(r.body, /Флорида/);
  assert.match(r.body, /Порт отправки/);
  assert.match(r.body, /\/auctions\?state=fl/);
  const thin = await call(handler, {kind:"state", slug:"hawaii"});
  assert.match(thin.body, /noindex/);
});

test("повреждение: описание, статистика, марки, ссылка в каталог", async () => {
  const r = await call(handler, {kind:"damage", slug:"hail", lang:"en"});
  assert.strictEqual(r.code, 200);
  assert.match(r.body, /Hail damage/);
  assert.match(r.body, /1 706/);
  assert.match(r.body, /\/makes\/toyota\?lang=en/);
  assert.match(r.body, /damage=Hail%20%2F%20Storm/);
  const thin = await call(handler, {kind:"damage", slug:"vandalism"});
  assert.match(thin.body, /noindex/);
});

test("хабы /makes /states /damage перечисляют только проиндексируемые страницы", async () => {
  const m = await call(handler, {kind:"make"});
  assert.match(m.body, /\/makes\/toyota/);
  assert.ok(!/\/makes\/tesla/.test(m.body));
  const s = await call(handler, {kind:"state"});
  assert.match(s.body, /\/states\/florida/);
  assert.ok(!/\/states\/hawaii/.test(s.body));
  const d = await call(handler, {kind:"damage"});
  assert.match(d.body, /\/damage\/hail/);
  assert.ok(!/\/damage\/vandalism/.test(d.body));
});

test("sitemap-hubs: только индексируемые адреса с hreflang", async () => {
  const r = await call(sitemap, {});
  assert.strictEqual(r.code, 200);
  assert.match(r.body, /<loc>https:\/\/apexauto\.md\/makes\/toyota<\/loc>/);
  assert.match(r.body, /<loc>https:\/\/apexauto\.md\/states\/florida<\/loc>/);
  assert.match(r.body, /<loc>https:\/\/apexauto\.md\/damage\/hail<\/loc>/);
  assert.ok(!/makes\/tesla/.test(r.body) && !/states\/hawaii/.test(r.body) && !/damage\/vandalism/.test(r.body));
  assert.match(r.body, /hreflang="en" href="https:\/\/apexauto\.md\/makes\/toyota\?lang=en"/);
});
