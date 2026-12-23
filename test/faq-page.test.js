// /faq (24.12.2026): все ответы — из уже опубликованных FAQPage; 200 на трёх языках, FAQPage + hreflang, ссылки «Подробнее».
const test = require("node:test");
const assert = require("node:assert");
const handler = require("../api/faq-page.js");
async function page(lang){
  const res = {setHeader(){}, status(c){ this.c = c; return this; }, send(b){ this.b = b; }};
  await handler({query:{lang}}, res);
  return res;
}
test("/faq: 200 ru/ro/en, FAQPage, hreflang, темы и ссылки на статьи", async () => {
  for(const lang of ["", "ro", "en"]){
    const r = await page(lang);
    assert.strictEqual(r.c, 200);
    assert.match(r.b, /"@type":"FAQPage"/);
    assert.match(r.b, /hreflang="ro"/);
    assert.match(r.b, /<h1>/);
    assert.ok((r.b.match(/<h3/g) || []).length >= 100, lang + " вопросов мало");
  }
  const ru = (await page("")).b;
  assert.match(ru, /id="customs"/);
  assert.match(ru, /href="\/customs"/);
  assert.match(ru, /Что такое акциз при ввозе авто в Молдову\?/);
  assert.doesNotMatch(ru, /CO₂|BPM/);   // правило: про регистрационные налоги не пишем
});
