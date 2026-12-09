// Подписка на поиск каталога целых авто (Канада/Корея): снимок при создании, уведомление только о новых машинах (04.12.2026)
const test = require("node:test");
const assert = require("node:assert");

function setup({subs = [], catItems = [], bound = true} = {}){
  process.env.ALERTS_BOT_TOKEN = "TEST";
  const tok = "t".repeat(24);
  const inserted = [], patches = [], sent = [];
  const sb = async (path, opt = {}) => {
    const m = String(opt.method || "GET").toUpperCase();
    if(path.startsWith("/alert_links")) return [{token:tok, chat_id:bound ? 77 : null, lang:"ru"}];
    if(path.startsWith("/alert_subs")){
      if(m === "POST"){ inserted.push(JSON.parse(opt.body)); return []; }
      if(m === "PATCH"){ patches.push({path, body:JSON.parse(opt.body)}); return []; }
      if(path.includes("active=eq.true&select=id,kind,qs,lot_id")) return [];
      return subs;
    }
    if(path.startsWith("/alert_meta")) return [];
    return [];
  };
  global.fetch = async (url, init) => { sent.push({method:String(url).split("/").pop(), body:JSON.parse(init.body || "{}")}); return {json: async () => ({ok:true})}; };
  let reply = null;
  const calls = [];
  const api = require("../server/alerts").create({
    sb, searchFromDb: async () => ({items:[]}), sendJson:(r, code, body) => { reply = body; }, readBody: async req => req.body,
    catSearch: async p => { calls.push(p.toString()); return {items:catItems}; }, catRates: async () => ({usdCad:1.4})
  });
  return {api, tok, inserted, patches, sent, calls, reply: () => reply};
}
const car = (id, brand = "BMW", model = "X5") => ({id, year:2021, brand:{name:brand}, model:{name:model}, vin:"", listings:[{price:{price:35000, currency:{name:"cad"}}, odometer:42000, images:[]}]});

test("alertsub: поиск Канады сохраняется со снимком текущих машин и без sort", async () => {
  const s = setup({catItems:[car("a1"), car("a2")]});
  const res = await s.api.handle("alertsub", {method:"POST", body:{token:s.tok, kind:"search", qs:"src=ca&brand_id=5&sort=auction_nearest&page=3", name:"BMW X5"}}, {}, new URLSearchParams());
  assert.ok(res);
  const row = s.inserted[0][0];
  assert.strictEqual(row.kind, "search");
  assert.ok(!/sort=/.test(row.qs) && !/page=/.test(row.qs), row.qs);
  assert.ok(/src=ca/.test(row.qs));
  assert.deepStrictEqual(row.state.seen, ["a1", "a2"]);
  assert.ok(/sort=newest/.test(s.calls[0]) && /src=ca/.test(s.calls[0]));
});

test("processSearches: сообщение только о новых машинах, «виденные» обновляются", async () => {
  const old = new Date(Date.now() - 3600e3).toISOString();
  const sub = {id:9, token:"t".repeat(24), kind:"search", qs:"src=ca&brand_id=5", name:"BMW X5", last_check:old, state:{seen:["a1", "a2"]}};
  const s = setup({subs:[sub], catItems:[car("n1"), car("a1"), car("a2")]});
  const out = {searchErr:0, newMsgs:0};
  await s.api.processSearches(Date.now(), out, 20000);
  const msg = s.sent.find(x => x.method === "sendMessage");
  assert.ok(msg, "сообщение отправлено");
  assert.ok(/Новые авто по поиску/.test(msg.body.text), msg.body.text);
  assert.ok(/2021 BMW X5/.test(msg.body.text) && /canada\//.test(msg.body.text));
  assert.ok(!/a1/.test(msg.body.text));
  const upd = s.patches.find(p => p.body.state);
  assert.deepStrictEqual(upd.body.state.seen.slice(0, 3), ["n1", "a1", "a2"]);
  assert.strictEqual(out.newMsgs, 1);
});

test("processSearches: без снимка (state пуст) — только запоминаем, ничего не шлём", async () => {
  const sub = {id:9, token:"t".repeat(24), kind:"search", qs:"src=ca", name:"Все", last_check:new Date(Date.now() - 3600e3).toISOString(), state:{}};
  const s = setup({subs:[sub], catItems:[car("a1")]});
  await s.api.processSearches(Date.now(), {searchErr:0, newMsgs:0}, 20000);
  assert.strictEqual(s.sent.filter(x => x.method === "sendMessage").length, 0);
  assert.deepStrictEqual(s.patches.find(p => p.body.state).body.state.seen, ["a1"]);
});

test("processSearches: проверка не чаще раза в 20 минут", async () => {
  const sub = {id:9, token:"t".repeat(24), kind:"search", qs:"src=ca", name:"Все", last_check:new Date(Date.now() - 6 * 60e3).toISOString(), state:{seen:[]}};
  const s = setup({subs:[sub], catItems:[car("a1")]});
  await s.api.processSearches(Date.now(), {searchErr:0, newMsgs:0}, 20000);
  assert.strictEqual(s.calls.length, 0);
});

const carAt = (id, createdIso, auctionIso) => ({id, year:2022, brand:{name:"Toyota"}, model:{name:"RAV4"}, vin:"", listings:[{price:{price:20000, currency:{name:"cad"}}, odometer:30000, images:[], created_at:createdIso, auction_at:auctionIso, source_data:{market_price_average:28000}}]});

test("Канада: старые по created_at и с прошедшими торгами НЕ приходят как новые, новое — с датой торгов и рынком", async () => {
  const now = Date.now(), hourAgo = new Date(now - 3600e3).toISOString();
  const sub = {id:9, token:"t".repeat(24), kind:"search", qs:"src=ca", name:"Все", created_at:new Date(now - 7200e3).toISOString(), last_check:new Date(now - 3600e3).toISOString(), state:{seen:["a1"]}};
  const items = [
    carAt("old-reimport", "2026-01-01T10:00:00Z", new Date(now + 86400e3).toISOString()),        // перезалив старого объявления
    carAt("ended", hourAgo, new Date(now - 6 * 3600e3).toISOString()),                          // торги уже прошли
    carAt("good", hourAgo, new Date(now + 5 * 3600e3).toISOString()),                           // настоящая новинка
  ];
  const s = setup({subs:[sub], catItems:items});
  await s.api.processSearches(now, {searchErr:0, newMsgs:0}, 20000);
  const msg = s.sent.find(x => x.method === "sendMessage");
  assert.ok(msg, "сообщение о новинке отправлено");
  assert.ok(/Toyota RAV4/.test(msg.body.text) && /торги:/.test(msg.body.text) && /рынок ≈ \$20/.test(msg.body.text), msg.body.text);
  assert.strictEqual((msg.body.text.match(/•/g) || []).length, 1, msg.body.text);
  const upd = s.patches.find(p => p.body.state);
  assert.ok(upd.body.state.seen.includes("old-reimport") && upd.body.state.seen.includes("ended"));   // запомнены, чтобы не вернуться к ним
});
