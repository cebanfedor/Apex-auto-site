const test = require("node:test");
const assert = require("node:assert");
const handler = require("../api/budget-page");

function call(query, fetchImpl){
  const orig = global.fetch; global.fetch = fetchImpl;
  return new Promise(resolve => {
    const res = {code:200, headers:{}, status(c){ this.code = c; return this; }, setHeader(k, v){ this.headers[k] = v; }, send(b){ global.fetch = orig; resolve({code:this.code, body:String(b), headers:this.headers}); }};
    handler({query, headers:{host:"apexauto.md"}}, res);
  });
}
const lot = (i) => ({lot:String(1000 + i), auction:"copart", make:"Toyota", model:"Camry", year:2015, vin:"4T1BF1FK5FU00000" + i, stateCode:"FL", primaryDamage:"FRONT END", currentBid:1500, images:["https://img.example/a.jpg"]});
const okFetch = total => async () => ({ok:true, json:async () => ({total, items:Array.from({length:12}, (_, i) => lot(i))})});

test("бюджетная страница: заголовок, число лотов, ссылки на лоты, FAQPage", async () => {
  const r = await call({n:"7000"}, okFetch(1234));
  assert.equal(r.code, 200);
  assert.match(r.body, /<h1>Авто из США под ключ до \$7 000 в Молдову<\/h1>/);
  assert.match(r.body, /1 234 лотов/);
  assert.match(r.body, /"@type":"FAQPage"/);
  assert.ok(!/name="robots" content="noindex"/.test(r.body));
});
test("мало лотов → noindex; неизвестный бюджет → 404; нет данных → 503", async () => {
  assert.match((await call({n:"10000"}, okFetch(5))).body, /name="robots" content="noindex"/);
  assert.equal((await call({n:"999"}, okFetch(500))).code, 404);
  assert.equal((await call({n:"5000"}, async () => ({ok:false}))).code, 503);
});
test("RO и EN: язык и формат чисел", async () => {
  const ro = await call({n:"5000", lang:"ro"}, okFetch(300));
  assert.match(ro.body, /Mașini din SUA la cheie până la \$5 000/);
  const en = await call({n:"5000", lang:"en"}, okFetch(300));
  assert.match(en.body, /US cars turnkey up to \$5,000/);
  assert.match(en.body, /hreflang="ro" href="https:\/\/apexauto.md\/budget\/5000\?lang=ro"/);
});
