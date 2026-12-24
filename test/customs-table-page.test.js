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
test("страница сумм растаможки: 200 на трёх языках, FAQPage, таблицы, noindex пока не опубликована", async () => {
  for(const lang of ["", "ro", "en"]){
    const r = await page(lang);
    assert.strictEqual(r.c, 200);
    assert.match(r.b, /FAQPage/); assert.match(r.b, /BreadcrumbList/); assert.match(r.b, /<h1>/);
    assert.strictEqual((r.b.match(/<table/g) || []).length, 4);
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
