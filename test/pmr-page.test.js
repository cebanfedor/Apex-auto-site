// Страницы для Приднестровья (24.12.2026): 200 во всех языках, схема Федора (растаможка в Молдове, молдавские номера, довоз за плату), без выдумок про приднестровские номера/правила
const test = require("node:test");
const assert = require("node:assert");
const handler = require("../api/pmr-page.js");
async function page(slug, lang){
  const res = {setHeader(){}, status(c){ this.c = c; return this; }, send(b){ this.b = b; }};
  await handler({query:{slug, lang}}, res);
  return res;
}
test("страницы ПМР: 200, FAQ, hreflang; неизвестный город — 404", async () => {
  for(const slug of ["", ...handler.SLUGS]) for(const lang of ["", "ro", "en"]){
    const r = await page(slug, lang);
    assert.strictEqual(r.c, 200, slug + lang);
    assert.match(r.b, /FAQPage/);
    assert.match(r.b, /hreflang="ro"/);
    assert.match(r.b, /<h1>/);
  }
  const ru = (await page("tiraspol", "")).b;
  assert.match(ru, /молдавск/i);
  assert.match(ru, /за отдельную плату/);
  assert.doesNotMatch(ru, /приднестровск(ие|ий|ая|ое) (номера|растаможк)/i);
  assert.strictEqual((await page("narnia", "")).c, 404);
});
test("цены довоза из Кишинёва (Федор 25.12.2026): Тирасполь/Бендеры $120, Рыбница $150", async () => {
  const hub = (await page("", "")).b;
  assert.match(hub, /Довоз готовой машины из Кишинёва/);
  assert.match(hub, /\$\s?120/); assert.match(hub, /\$\s?150/);
  const rib = (await page("ribnita", "")).b;
  assert.match(rib, /Довоз из Кишинёва в Рыбницу — \$\s?150/);
  assert.match(rib, /Авто из США и Канады в Рыбницу/);
  assert.match((await page("tiraspol", "ro")).b, /120/);
});
