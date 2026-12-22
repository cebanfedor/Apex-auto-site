#!/usr/bin/env node
// Связка языковых версий «ручных» страниц (не из build-articles): RU ↔ RO ↔ EN.
//   node scripts/lang-links.js
// Что делает (идемпотентно):
//  1) в <head> каждой из трёх версий ставит одинаковый набор <link rel="alternate" hreflang> (ru, ro, en, x-default=ru);
//  2) добавляет в vercel.json rewrites /ro/<сегмент> → /ro-<сегмент>.html и /en/<сегмент> → /en-<сегмент>.html;
//  3) добавляет адреса в sitemap.xml (RU, RO, EN, а также главную /ro и /en);
//  4) в RO/EN-файлах чинит ссылки на разделы приложения, у которых нет путей /ro/…, /en/… (about, contacts, in-transit,
//     tracking, korea, canada): они живут как «страница?lang=xx».
// Источник списка — PAGES ниже: сюда дописывать каждую новую пару/тройку страниц.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const rd = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const wr = (f, s) => fs.writeFileSync(path.join(ROOT, f), s);
const SITE = "https://apexauto.md";

// ru — путь RU-страницы (файл <ru>.html); ro/en — сегмент после /ro/ и /en/
const PAGES = [
  { ru: "customs", ro: "vamuirea-auto", en: "customs-clearance-moldova" },
  { ru: "auction-fees", ro: "taxele-licitatiilor", en: "auction-fees" },
  { ru: "guide", ro: "ghid-auto-sua", en: "buying-cars-from-usa" },
  { ru: "vin-check", ro: "verificare-vin", en: "vin-check" },
  { ru: "damages", ro: "daune-auto", en: "car-damage-types" },
  { ru: "ship-my-car", ro: "transport-masina-personala", en: "ship-my-car" },
  { ru: "shipping", ro: "transport-maritim", en: "shipping-from-usa" },
  { ru: "tesla-model-3", ro: "tesla-model-3", en: "tesla-model-3" },
  { ru: "blog", ro: "blog", en: "blog" },
  { ru: "toyota-rav4", ro: "toyota-rav4", en: "toyota-rav4" },
  { ru: "usa-vs-europe", ro: "sua-vs-europa", en: "usa-vs-europe" },
  { ru: "cases", ro: "cazuri", en: "cases" },
  { ru: "privacy", ro: "confidentialitate", en: "privacy" }
];

const exists = (f) => fs.existsSync(path.join(ROOT, f));
let changed = 0;

// ---- 1) hreflang
for (const p of PAGES) {
  const files = { ru: `${p.ru}.html`, ro: `ro-${p.ro}.html`, en: `en-${p.en}.html` };
  const urls = { ru: `${SITE}/${p.ru}`, ro: `${SITE}/ro/${p.ro}`, en: `${SITE}/en/${p.en}` };
  const have = Object.keys(files).filter((l) => exists(files[l]));
  if (have.length < 3) { console.log("пропуск (нет файлов):", p.ru, "→", Object.keys(files).filter((l) => !exists(files[l])).join(",")); continue; }
  const block = [`<link rel="alternate" hreflang="ru" href="${urls.ru}">`, `<link rel="alternate" hreflang="ro" href="${urls.ro}">`, `<link rel="alternate" hreflang="en" href="${urls.en}">`, `<link rel="alternate" hreflang="x-default" href="${urls.ru}">`].join("\n  ");
  for (const l of have) {
    let s = rd(files[l]);
    const before = s;
    s = s.replace(/[ \t]*<link rel="alternate" hreflang="[^"]*" href="[^"]*">\r?\n?/g, "");
    if (!/<link rel="canonical"[^>]*>/.test(s)) { console.log("нет canonical:", files[l]); continue; }
    s = s.replace(/(<link rel="canonical"[^>]*>)/, `$1\n  ${block}`);
    if (s !== before) { wr(files[l], s); changed++; }
  }
}

// ---- 2) vercel.json
{
  let s = rd("vercel.json");
  const lines = [];
  for (const p of PAGES) for (const l of ["ro", "en"]) {
    const file = `${l}-${p[l]}.html`;
    if (!exists(file)) continue;
    const src = `/${l}/${p[l]}`;
    if (!s.includes(`"source": "${src}", "destination"`)) lines.push(`    { "source": "${src}", "destination": "/${file}" },`);
  }
  if (lines.length) {
    const anchor = '    { "source": "/en/how-we-work", "destination": "/en-how-we-work.html" },\n';
    if (!s.includes(anchor)) throw new Error("нет якоря в vercel.json");
    s = s.replace(anchor, anchor + lines.join("\n") + "\n");
    JSON.parse(s);
    wr("vercel.json", s);
    changed++;
    console.log("vercel.json: +", lines.length);
  }
}

// ---- 3) sitemap
{
  let s = rd("sitemap.xml");
  const add = [`${SITE}/ro`, `${SITE}/en`];
  for (const p of PAGES) for (const l of ["ro", "en"]) if (exists(`${l}-${p[l]}.html`)) add.push(`${SITE}/${l}/${p[l]}`);
  let n = 0;
  for (const loc of add) {
    if (s.includes(`<loc>${loc}</loc>`)) continue;
    const pr = /\/(ro|en)$/.test(loc) ? "0.9" : "0.7";
    s = s.replace("</urlset>", `  <url><loc>${loc}</loc><lastmod>2026-12-24</lastmod><changefreq>${/\/(ro|en)$/.test(loc) ? "weekly" : "monthly"}</changefreq><priority>${pr}</priority></url>\n</urlset>`);
    n++;
  }
  if (n) { wr("sitemap.xml", s); changed++; console.log("sitemap: +", n); }
}

// ---- 4) ссылки на разделы приложения в RO/EN-страницах
{
  const APP = "about|contacts|in-transit|tracking|korea|canada";
  const files = fs.readdirSync(ROOT).filter((f) => /^(ro|en)-.*\.html$/.test(f));
  let n = 0;
  for (const f of files) {
    let s = rd(f);
    const before = s;
    s = s.replace(new RegExp(`href="/(ro|en)/(${APP})(["#?/])`, "g"), (m, l, pg, tail) => tail === '"' ? `href="/${pg}?lang=${l}"` : tail === "?" ? m : `href="/${pg}?lang=${l}${tail === "#" ? "#" : ""}`);
    s = s.replace(/href="\/(ro|en)\/(["#])/g, (m, l, t) => `href="/${l}${t}`);   // главная: /en/ → /en
    if (/^en-/.test(f)) s = s.replace(/Fedor Cheban/g, "Fedor Ceban");
    if (s !== before) { wr(f, s); n++; }
  }
  if (n) console.log("исправлены ссылки в файлах:", n);
}
console.log("готово, изменений:", changed);
