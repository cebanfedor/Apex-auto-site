// /customs-table (25.12.2026): готовые суммы акциза считаются calc-core (не перепечатка); пока PUBLISHED=false — noindex.
const test = require("node:test");
const assert = require("node:assert");
const handler = require("../api/customs-table-page.js");
const calc = require("../calc-core.js");
async function page(lang){
  const res = {setHeader(){}, status(c){ this.c = c; return this; }, send(b){ this.b = b; }};
  await handler({query:{lang}}, res);
  return res;
}
test("страница сумм растаможки: 200 на трёх языках, FAQPage, таблицы (бензин, дизель, PHEV, электро, 2026 vs 2027)", async () => {
  for(const lang of ["", "ro", "en"]){
    const r = await page(lang);
    assert.strictEqual(r.c, 200);
    assert.match(r.b, /FAQPage/); assert.match(r.b, /BreadcrumbList/); assert.match(r.b, /<h1>/);
    assert.strictEqual((r.b.match(/<table/g) || []).length, 5);
    if(!handler.PUBLISHED) assert.match(r.b, /name="robots" content="noindex/);
  }
});
test("суммы в таблице = calc.customsMdl (бензин 2.0 л, 2020 г., правила 2027 → 47 360 лей)", async () => {
  const expected = calc.customsMdl(0, 0, {vehicleType:"sedan", fuel:"gasoline", engineLiters:2, year:2020, rules:"2027"}).baseExcise;
  assert.strictEqual(Math.round(expected), 47360);
  const ru = (await page("")).b;
  assert.ok(ru.includes("47 360"), "в таблице/FAQ должна быть сумма 47 360");
  assert.doesNotMatch(ru, /CO₂|BPM/);
});
test("ставки 2026 и 2027 сверены с независимым источником (rapidasig.md, 25.12.2026)", () => {
  // пример источника: бензин 1 600 см³, 10 лет → 31,26 лей/см³ (2026) и 34,39 (2027) = 50 016 и 55 024 лей акциза
  const e = (rules, year) => Math.round(calc.customsMdl(0, 0, {vehicleType:"sedan", fuel:"gasoline", engineLiters:1.6, year, rules}).baseExcise);
  // возраст считается от текущего года → «10 лет» = (текущий год − 10); с 01.01.2027 тест был привязан к 2026 и падал
  const y10 = new Date().getFullYear() - 10;
  assert.strictEqual(e("2026", y10), 50016);
  assert.strictEqual(e("2027", y10), 55024);
});
