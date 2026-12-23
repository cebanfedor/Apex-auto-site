// Страницы «Авто из США в <страну>» (24.12.2026): все страны × языки отдают 200, в тексте нет налогов регистрации (правило Федора) и 0% «сделано в США»
const test = require("node:test");
const assert = require("node:assert");
const handler = require("../api/import-page.js");

async function page(slug, lang){
  const res = {headers:{}, setHeader(k, v){ this.headers[k] = v; }, status(c){ this.c = c; return this; }, send(b){ this.b = b; }};
  await handler({query:{slug, lang}}, res);
  return res;
}

test("страницы стран: 200, h1, FAQ-схема, hreflang; неизвестная страна — 404", async () => {
  for(const slug of ["", ...handler.SLUGS]) for(const lang of ["", "ro", "en"]){
    const r = await page(slug, lang);
    assert.strictEqual(r.c, 200, slug + lang);
    assert.match(r.b, /<h1>/);
    assert.match(r.b, /hreflang="ro"/);
    if(slug) assert.match(r.b, /FAQPage/);
    const own = (r.b.match(/<section id="vinDetailV1"[\s\S]*?<\/section>\s*(?=<)/) || [r.b])[0] + (r.b.match(/application\/ld\+json">[^<]*FAQPage[^<]*/) || [""])[0];
    assert.doesNotMatch(own, /CO₂|CO2|BPM|акциз|accize|excise|\b0 ?%/i, slug + lang);
  }
  assert.strictEqual((await page("narnia", "")).c, 404);
});
