// «Следить за лотом» для целых авто Канады: день торгов, за час, перенос, итог (09.12.2026)
const test = require("node:test");
const assert = require("node:assert");

function setup(sub, car){
  process.env.ALERTS_BOT_TOKEN = "TEST";
  const patches = [], sent = [];
  const sb = async (path, opt = {}) => {
    const m = String(opt.method || "GET").toUpperCase();
    if(path.startsWith("/alert_links")) return [{token:sub.token, chat_id:77, lang:"ru"}];
    if(path.startsWith("/alert_subs")){ if(m === "PATCH"){ patches.push(JSON.parse(opt.body)); return []; } return [sub]; }
    return [];
  };
  global.fetch = async (url, init) => { sent.push({method:String(url).split("/").pop(), body:JSON.parse(init.body || "{}")}); return {json: async () => ({ok:true})}; };
  const api = require("../server/alerts").create({sb, searchFromDb: async () => ({items:[]}), sendJson:() => {}, readBody: async r => r.body,
    catSearch: async () => ({items:[]}), catRates: async () => ({usdCad:1.4}), catCar: async () => car});
  return {api, patches, sent};
}
const mk = (endsMs, bid, start) => ({id:"l_abcdef123456", year:2022, vin:"1HGCM82633A004352", brand:{name:"Toyota"}, model:{name:"RAV4"},
  listings:[{auction_at:new Date(endsMs).toISOString(), current_bid:bid, source_data:{starting_bid:start}}]});

test("за час до торгов — одно напоминание со ставкой, повтор не шлётся", async () => {
  const now = Date.now(), end = now + 40 * 60e3;
  const sub = {id:5, token:"t".repeat(24), kind:"lot", lot_id:"ca-l_abcdef123456", lot_title:"RAV4", sale_date:new Date(end).toISOString(), state:{}};
  const s = setup(sub, mk(end, 9000, 3000));
  const out = {};
  await s.api.processCaLots(now, out, 10000);
  const msg = s.sent.find(x => x.method === "sendMessage");
  assert.ok(msg && /Через ~40 мин/.test(msg.body.text) && /Ставка: 9[  ]?000 CAD/.test(msg.body.text) && /canada\//.test(msg.body.text), msg && msg.body.text);
  const st = s.patches.find(p => p.state).state;
  assert.strictEqual(st.hour, String(end));
  // повторный прогон с сохранённым состоянием (позже, чем gap) — второго «за час» нет
  sub.state = st; s.sent.length = 0;
  await s.api.processCaLots(now + 13 * 60e3, out, 10000);
  assert.strictEqual(s.sent.filter(x => x.method === "sendMessage" && /Через ~/.test(x.body.text)).length, 0);
});

test("после торгов — итог с последней ставкой и подписка закрывается", async () => {
  const now = Date.now(), end = now - 30 * 60e3;
  const sub = {id:6, token:"t".repeat(24), kind:"lot", lot_id:"ca-l_abcdef123456", lot_title:"RAV4", sale_date:new Date(end).toISOString(), state:{}};
  const s = setup(sub, mk(end, 12000, 3000));
  await s.api.processCaLots(now, {}, 10000);
  const msg = s.sent.find(x => x.method === "sendMessage");
  assert.ok(msg && /Торги прошли\. Последняя ставка/.test(msg.body.text) && /не подтверждённая цена/.test(msg.body.text), msg && msg.body.text);
  const p = s.patches.find(x => x.active === false);
  assert.ok(p && p.state.res === true);
});
