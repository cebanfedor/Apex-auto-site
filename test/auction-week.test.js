const test = require("node:test"), assert = require("node:assert");
const aw = require("../server/auction-week");

const S = {days:7, sold:12000, sold_prev:10000, median:7200, median_prev:7500,
  by_auction:[{auction:"iaai", n:5000, median:6100}, {auction:"copart", n:7000, median:8000}],
  top_priced:[{id:"copart-1", auction:"copart", title:"2023 Porsche 911 <GT3>", year:2023, final_bid:98000}],
  top_models:[{n:300, med:9000, make:"Toyota", model:"Camry"}, {n:200, med:5000, make:null, model:null}],
  brackets:{lt5:3000, b5_10:4800, b10_20:3000, ge20:1200},
  damage:{front:4200, rear:2400, side:1200, water:600, fire:0, hail:100, minor:900}, fuel:{electric:360, hybrid:1200}};

test("auction-week: текст итогов — цифры, дельты, экранирование", () => {
  const t = aw.buildText(S, {channel:true});
  assert.match(t, /Продано легковых \(2015\+\): <b>12 000<\/b> \(▲20%/);
  assert.match(t, /\$7 200<\/b> \(▼4%/);
  assert.ok(!/Copart|IAAI/.test(t.split("🌍")[0].split("💎")[0]));   // без разбивки по площадкам: цифры общие
  assert.match(t, /1\. Toyota Camry — 300 шт\./);
  assert.ok(!/null/.test(t));                           // модель без названия пропущена
  assert.match(t, /&lt;GT3&gt;/);                       // HTML в названии экранирован
  assert.match(t, /удар спереди — 35%/);
  assert.match(t, /apexauto\.md\/auctions/);            // в канальной версии — ссылка на сайт
  assert.ok(!aw.buildText(S).includes("apexauto.md/auctions"));
});

test("auction-week: неправдоподобный скачок к прошлой неделе не показываем", () => {
  const t = aw.buildText({...S, sold:58000, sold_prev:16000}, {});
  assert.match(t, /Продано легковых \(2015\+\): <b>58 000<\/b>\n/);
});

test("auction-week: пустая неделя → пустой текст", () => {
  assert.strictEqual(aw.buildText({sold:0}), "");
  assert.strictEqual(aw.buildText(null), "");
});

test("auction-week: нет функции в базе → понятная ошибка", async () => {
  await assert.rejects(aw.fetchStats(async () => { throw new Error("404 PGRST202 auction_week_stats"); }, 7), /20261215_auction_week/);
});

test("auction-week: страны покупателей — доля известных, США отдельно, зарубеж топ", () => {
  const b = {copart_sold:10000, known:2500, top:[{cc:"US", n:1500}, {cc:"MX", n:300}, {cc:"GE", n:200}, {cc:"CA", n:150}, {cc:"LY", n:100}]};
  const t = aw.buildText({...S, buyers:b}, {});
  assert.match(t, /25% продаж/);
  assert.match(t, /Покупатель из США: 60% · из-за рубежа: 40%/);
  assert.match(t, /🇲🇽 Мексика — 12%/);
  assert.ok(!aw.buildText({...S, buyers:{copart_sold:100, known:10, top:[]}}, {}).includes("🌍"));   // слишком мало данных — не показываем
  assert.ok(!aw.buildText(S, {}).includes("🌍"));
});

test("auction-week: страны читаются из суточного снимка alert_meta; старый/пустой снимок — блок пропущен, итоги целы", async () => {
  const calls = [];
  const mk = row => async (p, o) => { calls.push(p); if(p.startsWith("/rpc/auction_week_stats")) return {...S}; if(p.startsWith("/alert_meta")) return row; };
  const snap = {copart_sold:10000, known:2500, top:[{cc:"US", n:1500}, {cc:"GE", n:300}]};
  const fresh = await aw.build(mk([{v:snap, updated_at:new Date().toISOString()}]), 7, {});
  assert.match(fresh.text, /Грузия — 12%/);
  const old = await aw.build(mk([{v:snap, updated_at:new Date(Date.now() - 5 * 864e5).toISOString()}]), 7, {});
  assert.ok(!old.text.includes("🌍") && old.text.includes("Продано легковых"));
  const none = await aw.build(mk([]), 7, {});
  assert.ok(!none.text.includes("🌍"));
  assert.ok(!calls.some(c => c.startsWith("/rpc/auction_week_buyers")));    // тяжёлую функцию с сайта не вызываем
});
