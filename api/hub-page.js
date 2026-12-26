const fs = require("fs");
const path = require("path");
const {MAKES, MAKE_BY_SLUG, MAKE_BY_ID, STATE_NAMES, STATE_SLUGS, stateName, yardsOf, DAMAGES, DAMAGE_BY_SLUG, slugify} = require("../server/hub-index");
const {MODELS} = require("../server/model-index");
const GM = require("../server/gen-models");
const {loadAll, indexableMake, indexableState, indexableDamage} = require("../server/hub-data");
const {money} = require("../server/og-card");

// SSR-хабы /makes, /states, /damage (23.12.2026): «Toyota с аукционов США», «Copart во Флориде», «Град: авто с повреждениями градом».
// Шаблон — vin.html (как у /models). RU/RO/EN через ?lang=. Цифры — только из hub_stats; мало данных → noindex.
const escAttr = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escHtml = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeJson = o => JSON.stringify(o).replace(/</g, "\\u003c");
const num = n => Math.round(Number(n) || 0).toLocaleString("en-US").replace(/,/g, " ");
const titleCase = s => String(s || "").toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase());

const MODEL_BY_ID = new Map(MODELS.map(m => [m.modelId, m]));
const statBox = (k, v) => `<div style="flex:1 1 150px;min-width:140px;padding:14px 16px;border:1px solid var(--aLine,#e6eaf0);border-radius:14px;background:#fff"><div style="font-size:12px;color:var(--aMuted,#6b7280);text-transform:uppercase;letter-spacing:.04em">${escHtml(k)}</div><div style="font-size:22px;font-weight:800;margin-top:4px">${escHtml(v)}</div></div>`;

function render(html, {lang, title, description, canonical, alts, ogImage, body, robots, ld}){
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${escHtml(title)}</title>`)
    .replace(/<html lang="[a-z-]*"/, `<html lang="${lang}"`).replace(/<meta property="og:locale"[^>]*>/, `<meta property="og:locale" content="${({ro:"ro_RO",en:"en_US"})[lang]||"ru_RU"}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${escAttr(canonical)}">${alts}`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${escAttr(description)}">`)
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escAttr(title)}">`)
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escAttr(description)}">`)
    .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${escAttr(canonical)}">`)
    .replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${escAttr(ogImage)}">`)
    .replace(/<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${escAttr(title)}">`)
    .replace(/<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${escAttr(description)}">`)
    .replace(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${escAttr(ogImage)}">`)
    .replace(`<section id="vinDetailV1" class="vinDetailV1"></section>`, `<section id="vinDetailV1" class="vinDetailV1"><div data-no-i18n="true">${body}</div></section>`)
    .replace("</head>", `${robots ? `<meta name="robots" content="${robots}">\n` : ""}${(ld || []).map(o => `<script type="application/ld+json">${safeJson(o)}</script>\n`).join("")}</head>`);
}

module.exports = async function(req, res){
  let html;
  try{ html = fs.readFileSync(path.join(__dirname, "../vin.html"), "utf8"); }
  catch(e){ res.status(500).send("template not found"); return; }

  const kind = ["make", "state", "damage"].includes(String(req.query.kind)) ? String(req.query.kind) : "";
  const langQ = String(req.query.lang || "").toLowerCase();
  const lang = langQ.startsWith("ro") ? "ro" : langQ.startsWith("en") ? "en" : "ru";
  const L3 = (ru, ro, en) => lang === "ro" ? ro : lang === "en" ? en : ru;
  const slug = String(req.query.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const langQs = lang === "ru" ? "" : `?lang=${lang}`;
  const sendHtml = (status, payload, cache) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", cache);
    res.status(status).send(render(html, payload));
  };
  const ogImage = `https://apexauto.md/assets/og/${lang === "ru" ? "auctions.jpg" : lang === "ro" ? "auctions-ro.jpg" : "auctions-en.jpg"}`;
  const ROOT = {make:"/makes", state:"/states", damage:"/damage"}[kind];
  const base = `https://apexauto.md${ROOT}${slug ? "/" + slug : ""}`;
  const canonical = lang === "ru" ? base : `${base}?lang=${lang}`;
  const alts = `\n  <link rel="alternate" hreflang="ru" href="${base}">\n  <link rel="alternate" hreflang="ro" href="${base}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${base}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${base}">`;
  const HUBNAME = {make:L3("Марки", "Mărci", "Makes"), state:L3("Штаты", "State", "States"), damage:L3("Повреждения", "Daune", "Damage types")};
  const crumbsFor = cur => `<nav class="auctionCrumbsV1" aria-label="breadcrumb"><span class="crumbRootV1"><a href="/">${L3("Главная", "Acasă", "Home")}</a> / ${cur ? `<a href="${ROOT}${langQs}">${HUBNAME[kind]}</a> / ` : ""}</span><span class="crumbCurV1">${escHtml(cur || HUBNAME[kind])}</span></nav>`;
  const crumbLd = cur => ({"@context":"https://schema.org", "@type":"BreadcrumbList", itemListElement:[
    {"@type":"ListItem", position:1, name:L3("Главная", "Acasă", "Home"), item:"https://apexauto.md/"},
    {"@type":"ListItem", position:2, name:HUBNAME[kind], item:`https://apexauto.md${ROOT}`},
    ...(cur ? [{"@type":"ListItem", position:3, name:cur, item:canonical}] : [])]});
  const unavailable = () => sendHtml(503, {lang, title:"Apex Auto", description:"", canonical, alts:"", ogImage, body:`<p>${escHtml(L3("Страница временно недоступна, обновите через минуту.", "Pagina este temporar indisponibilă, reîncărcați peste un minut.", "This page is temporarily unavailable, please refresh in a minute."))}</p>`, robots:"noindex"}, "no-store");
  const notFound = () => sendHtml(404, {lang, title:"404 | Apex Auto", description:"", canonical, alts:"", ogImage, body:"", robots:"noindex"}, "public, s-maxage=300, max-age=60");
  const CACHE_OK = "public, s-maxage=21600, max-age=300, stale-while-revalidate=86400";
  const CACHE_THIN = "public, s-maxage=1800, max-age=120, stale-while-revalidate=86400";

  if(!kind){ notFound(); return; }

  let D;
  try{ D = await loadAll(); }catch(e){ unavailable(); return; }
  if(D.empty){ unavailable(); return; }
  const {by} = D;

  const sourceNote = `<p style="margin-top:18px;font-size:12.5px;color:var(--aMuted,#6b7280)">${escHtml(L3(
    "Источник — наша база лотов Copart и IAAI (США). «В торгах» — лоты с предстоящей датой торгов. Цены продаж — цена торгов без сборов аукциона, доставки и растаможки; учтены США, годы выпуска 2010+, без лотов на запчасти, огонь и воду. Обновляется раз в сутки.",
    "Sursa — baza noastră de loturi Copart și IAAI (SUA). „În licitație” — loturi cu dată de licitație viitoare. Prețurile de vânzare sunt prețul de licitație fără taxe, transport și vămuire; SUA, anii 2010+, fără loturi pentru piese, foc și apă. Se actualizează zilnic.",
    "Source: our database of Copart and IAAI lots (USA). “In auction” means lots with an upcoming sale date. Sale prices are the auction price excluding auction fees, shipping and customs; USA only, model years 2010+, excluding parts-only, fire and water lots. Updated daily."))}</p>`;
  const cta = (catalogHref, catalogLabel) => `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 8px">
      <a class="dbBtnPrimary" href="${escAttr(catalogHref)}${/\?/.test(catalogHref) && langQs ? "&" + langQs.slice(1) : langQs}">${escHtml(catalogLabel)} →</a>
      <a class="dbBtnPrimary" href="/#calculator" style="background:#14181f">${escHtml(L3("Рассчитать под ключ", "Calculează la cheie", "Calculate turnkey price"))}</a>
      <a class="dbBtnPrimary" href="https://t.me/fedukusa" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">${escHtml(L3("Написать в Telegram", "Scrie pe Telegram", "Message on Telegram"))}</a></div>`;
  const abroadFaq = [L3("Доставляете ли вы авто не только в Молдову?", "Livrați mașini și în afara Moldovei?", "Do you deliver cars outside Moldova?"),
    L3("Да. Кроме Молдовы под ключ мы доставляем автомобили из США в порты Европы и Грузии (например, Клайпеда, Бремерхафен, Роттердам, Поти) — цену до порта назначения рассчитаем по запросу. В калькуляторе на сайте есть поле «Куда доставить».", "Da. Pe lângă Moldova la cheie, livrăm mașini din SUA în porturi din Europa și Georgia (de exemplu Klaipeda, Bremerhaven, Rotterdam, Poti) — prețul până în portul de destinație se calculează la cerere. În calculatorul de pe site există câmpul „Unde livrăm”.", "Yes. Besides turnkey delivery to Moldova we ship cars from the USA to ports in Europe and Georgia (for example Klaipeda, Bremerhaven, Rotterdam, Poti) — the price to the destination port is quoted on request. The calculator on the site has a “Deliver to” field.")];
  const faqHtml = faq => `<section class="vhFaqV1"><h2>${escHtml(L3("Частые вопросы", "Întrebări frecvente", "FAQ"))}</h2>${faq.map(f => `<details><summary>${escHtml(f[0])}</summary><p>${escHtml(f[1])}</p></details>`).join("")}</section>`;
  const faqLd = faq => ({"@context":"https://schema.org", "@type":"FAQPage", mainEntity:faq.map(f => ({"@type":"Question", name:f[0], acceptedAnswer:{"@type":"Answer", text:f[1]}}))});
  const th = (...cols) => `<thead><tr>${cols.map(c => `<th>${escHtml(c)}</th>`).join("")}</tr></thead>`;
  const rangeTxt = r => r.p25 && r.p75 ? `${money(r.p25)}–${money(r.p75)}` : "—";

  // ======================= МАРКИ =======================
  if(kind === "make"){
    if(!slug){
      const rows = MAKES.map(m => ({m, r:by.make.get(m.id)})).filter(x => indexableMake(x.r)).sort((a, b) => (b.r.live + b.r.sold) - (a.r.live + a.r.sold));
      const title = L3("Авто с аукционов США по маркам: каталог и цены | Apex Auto", "Mașini de la licitațiile din SUA pe mărci: catalog și prețuri | Apex Auto", "US auction cars by make: catalog and prices | Apex Auto");
      const description = L3("Toyota, Honda, Ford, BMW и другие марки на Copart и IAAI: сколько лотов в торгах, реальные цены продаж, доставка в Молдову, Европу и Грузию.", "Toyota, Honda, Ford, BMW și alte mărci la Copart și IAAI: câte loturi sunt în licitație, prețuri reale de vânzare, livrare în Moldova, Europa și Georgia.", "Toyota, Honda, Ford, BMW and other makes at Copart and IAAI: lots in auction, real sale prices, delivery to Moldova, Europe and Georgia.");
      const body = `${crumbsFor("")}<h1>${escHtml(L3("Авто с аукционов США по маркам", "Mașini de la licitațiile din SUA pe mărci", "US auction cars by make"))}</h1>
        <p class="vhLeadV1">${escHtml(L3("Выберите марку: покажем, сколько машин сейчас в торгах, за сколько они реально продавались на Copart и IAAI и какие модели берут чаще всего.", "Alegeți marca: arătăm câte mașini sunt acum în licitație, cu cât s-au vândut de fapt la Copart și IAAI și ce modele se cumpără cel mai des.", "Pick a make to see how many cars are in auction now, what they actually sold for at Copart and IAAI, and which models are bought most often."))}</p>
        <table class="vhTableV1">${th(L3("Марка", "Marca", "Make"), L3("В торгах", "În licitație", "In auction"), L3("Продано", "Vândute", "Sold"), L3("Медиана цены", "Preț median", "Median price"))}<tbody>${rows.map(({m, r}) => `<tr><td><a href="/makes/${m.slug}${langQs}">${escHtml(m.name)}</a></td><td>${num(r.live)}</td><td>${num(r.sold)}</td><td>${r.med ? money(r.med) : "—"}</td></tr>`).join("")}</tbody></table>
        <p style="margin-top:14px">${escHtml(L3("Подбор по бюджету:", "Selecție după buget:", "By budget:"))} ${[5000, 7000, 10000, 15000].map(b => `<a href="/budget/${b}${langQs}">${escHtml(L3("до", "până la", "up to"))} $${num(b)}</a>`).join(" · ")}</p>
        ${sourceNote}`;
      sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[crumbLd("")]}, CACHE_OK);
      return;
    }
    const mk = MAKE_BY_SLUG.get(slug);
    if(!mk){ notFound(); return; }
    const r = by.make.get(mk.id);
    const idx = indexableMake(r);
    const name = mk.name;
    const live = (r && r.live) || 0, sold = (r && r.sold) || 0;
    const title = L3(`${name} с аукционов США: цены продаж, лоты и доставка | Apex Auto`, `${name} de la licitațiile din SUA: prețuri, loturi și livrare | Apex Auto`, `${name} from US auctions: sale prices, lots and delivery | Apex Auto`);
    const description = idx
      ? L3(`${name} на Copart и IAAI: ${num(live)} лотов в торгах, ${num(sold)} продаж, медиана ${r.med ? money(r.med) : "—"}. Доставка в Молдову, Европу и Грузию — Apex Auto.`, `${name} la Copart și IAAI: ${num(live)} loturi în licitație, ${num(sold)} vânzări, mediană ${r.med ? money(r.med) : "—"}. Livrare în Moldova, Europa și Georgia — Apex Auto.`, `${name} at Copart and IAAI: ${num(live)} lots in auction, ${num(sold)} sales, median ${r.med ? money(r.med) : "—"}. Delivery to Moldova, Europe and Georgia — Apex Auto.`)
      : L3(`${name} на аукционах Copart и IAAI: текущие лоты и расчёт под ключ.`, `${name} la licitațiile Copart și IAAI: loturi curente și calcul la cheie.`, `${name} at Copart and IAAI auctions: current lots and turnkey calculation.`);
    const catalogHref = `/auctions?make=${mk.id}`;
    if(!idx){
      const body = `${crumbsFor(name)}<h1>${escHtml(L3(`${name} с аукционов США`, `${name} de la licitațiile din SUA`, `${name} from US auctions`))}</h1>${cta(catalogHref, L3(`Смотреть лоты ${name}`, `Vezi loturile ${name}`, `Browse ${name} lots`))}`;
      sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"noindex"}, CACHE_THIN);
      return;
    }
    // модели марки
    const models = by.model.filter(x => Number(x.k2) === mk.id && GM[Number(x.k1)])
      .map(x => { const g = GM[Number(x.k1)]; const mm = MODEL_BY_ID.get(Number(x.k1)); return {id:Number(x.k1), name:mm ? mm.model : String(g[2]).replace(/\s*\(.*$/, "").trim(), slug:mm && (mm.n == null || mm.n >= 60) ? mm.slug : "", live:x.live || 0, sold:x.sold || 0, med:x.med}; })
      .filter(x => x.live + x.sold >= 10).sort((a, b) => (b.live + b.sold) - (a.live + a.sold)).slice(0, 24);
    const modelsHtml = models.length ? `<h2 class="vhH2V1">${escHtml(L3(`Модели ${name} на аукционах`, `Modele ${name} la licitații`, `${name} models at auction`))}</h2>
      <table class="vhTableV1">${th(L3("Модель", "Model", "Model"), L3("В торгах", "În licitație", "In auction"), L3("Продано", "Vândute", "Sold"), L3("Медиана", "Mediană", "Median"), "")}<tbody>${models.map(x => `<tr><td>${escHtml(name + " " + x.name)}</td><td>${num(x.live)}</td><td>${num(x.sold)}</td><td>${x.med ? money(x.med) : "—"}</td><td>${x.slug ? `<a href="/models/${x.slug}${langQs}">${escHtml(L3("Цены →", "Prețuri →", "Prices →"))}</a> ` : ""}<a href="/auctions?make=${mk.id}&model=${x.id}${langQs ? "&" + langQs.slice(1) : ""}">${escHtml(L3("Лоты →", "Loturi →", "Lots →"))}</a></td></tr>`).join("")}</tbody></table>` : "";
    // годы в торгах
    const yrs = r.extra && r.extra.years ? Object.entries(r.extra.years).map(([y, c]) => ({y:Number(y), c:Number(c)})).filter(x => x.c >= 3).sort((a, b) => b.y - a.y).slice(0, 10) : [];
    const yearsHtml = yrs.length ? `<h2 class="vhH2V1">${escHtml(L3(`Какие годы ${name} сейчас в торгах`, `Ce ani de ${name} sunt acum în licitație`, `Which ${name} model years are in auction now`))}</h2>
      <table class="vhTableV1">${th(L3("Год выпуска", "An", "Model year"), L3("Лотов в торгах", "Loturi în licitație", "Lots in auction"), "")}<tbody>${yrs.map(x => `<tr><td>${x.y}</td><td>${num(x.c)}</td><td><a href="/auctions?make=${mk.id}&yearFrom=${x.y}&yearTo=${x.y}${langQs ? "&" + langQs.slice(1) : ""}">${escHtml(L3("Смотреть →", "Vezi →", "Browse →"))}</a></td></tr>`).join("")}</tbody></table>` : "";
    // повреждения марки
    const dmg = by.make_damage.filter(x => Number(x.k1) === mk.id && DAMAGE_BY_SLUG.has(x.k2) && (x.sold || 0) >= 8).sort((a, b) => b.sold - a.sold).slice(0, 8);
    const dmgHtml = dmg.length ? `<h2 class="vhH2V1">${escHtml(L3(`Какие повреждения чаще у ${name} и сколько они стоят`, `Ce daune apar mai des la ${name} și cât costă`, `Common damage on ${name} and what it sells for`))}</h2>
      <table class="vhTableV1">${th(L3("Повреждение", "Daună", "Damage"), L3("Продано", "Vândute", "Sold"), L3("Медиана", "Mediană", "Median"), L3("Диапазон", "Interval", "Range"))}<tbody>${dmg.map(x => { const d = DAMAGE_BY_SLUG.get(x.k2); return `<tr><td><a href="/damage/${d.slug}${langQs}">${escHtml(d.name[lang === "ru" ? 1 : lang === "ro" ? 2 : 0])}</a></td><td>${num(x.sold)}</td><td>${x.med ? money(x.med) : "—"}</td><td>${rangeTxt(x)}</td></tr>`; }).join("")}</tbody></table>` : "";
    const lead = L3(
      `${name} на аукционах Copart и IAAI (США): сейчас в торгах ${num(live)} лотов, в нашем архиве ${num(sold)} проданных автомобилей, медианная цена продажи ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, обычно ${money(r.p25)}–${money(r.p75)}` : ""}. Это цена торгов без сборов аукциона, доставки и растаможки — итог «под ключ» в Молдову считает калькулятор.`,
      `${name} la licitațiile Copart și IAAI (SUA): acum sunt în licitație ${num(live)} loturi, în arhiva noastră ${num(sold)} mașini vândute, prețul median de vânzare ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, de obicei ${money(r.p25)}–${money(r.p75)}` : ""}. Este prețul de licitație fără taxe, transport și vămuire — totalul la cheie în Moldova îl calculează calculatorul.`,
      `${name} at Copart and IAAI (USA): ${num(live)} lots are in auction now, our archive holds ${num(sold)} sold cars, the median sale price is ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, typically ${money(r.p25)}–${money(r.p75)}` : ""}. This is the auction price without auction fees, shipping and customs — the turnkey total for Moldova comes from the calculator.`);
    const top3 = models.slice(0, 3).map(x => `${name} ${x.name}`).join(", ");
    const faq = [
      [L3(`Сколько стоит ${name} на аукционе в США?`, `Cât costă ${name} la licitație în SUA?`, `How much does a ${name} cost at a US auction?`),
        L3(`По нашему архиву продаж медианная цена ${name} — ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, чаще всего ${money(r.p25)}–${money(r.p75)}` : ""}. Цена сильно зависит от модели, года и повреждения — смотрите таблицы выше.`, `Conform arhivei noastre, prețul median pentru ${name} este ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, de obicei ${money(r.p25)}–${money(r.p75)}` : ""}. Prețul depinde mult de model, an și daună — vedeți tabelele de mai sus.`, `By our sales archive the median price of a ${name} is ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, typically ${money(r.p25)}–${money(r.p75)}` : ""}. It depends heavily on model, year and damage — see the tables above.`)],
      ...(top3 ? [[L3(`Какие модели ${name} чаще всего на аукционах?`, `Care modele ${name} apar cel mai des la licitații?`, `Which ${name} models appear at auctions most often?`),
        L3(`Чаще всего встречаются: ${top3}.`, `Cel mai des apar: ${top3}.`, `The most common are: ${top3}.`)]] : []),
      [L3(`Во сколько ${name} обойдётся под ключ в Молдове?`, `Cât costă ${name} la cheie în Moldova?`, `What does a ${name} cost turnkey in Moldova?`),
        L3("К цене лота добавляются сборы аукциона, доставка по США и морем, страховка, растаможка и комиссия. Точная сумма зависит от года, объёма двигателя и топлива — её считает калькулятор на сайте.", "La prețul lotului se adaugă taxele licitației, transportul în SUA și pe mare, asigurarea, vămuirea și comisionul. Suma exactă depinde de an, capacitatea motorului și combustibil — o calculează calculatorul de pe site.", "On top of the lot price come auction fees, US and sea freight, insurance, customs and our fee. The exact amount depends on year, engine size and fuel — the calculator on the site works it out.")],
      abroadFaq
    ];
    const others = MAKES.map(m => ({m, r:by.make.get(m.id)})).filter(x => x.m.id !== mk.id && indexableMake(x.r)).sort((a, b) => (b.r.live + b.r.sold) - (a.r.live + a.r.sold)).slice(0, 12);
    const othersHtml = `<h2 class="vhH2V1">${escHtml(L3("Другие марки", "Alte mărci", "Other makes"))}</h2><p>${others.map(x => `<a href="/makes/${x.m.slug}${langQs}" style="display:inline-block;margin:0 14px 8px 0">${escHtml(x.m.name)}</a>`).join("")}<a href="/makes${langQs}">${escHtml(L3("Все марки →", "Toate mărcile →", "All makes →"))}</a></p>`;
    const body = `${crumbsFor(name)}<h1>${escHtml(L3(`${name} с аукционов США: лоты, цены продаж и доставка`, `${name} de la licitațiile din SUA: loturi, prețuri și livrare`, `${name} from US auctions: lots, sale prices and delivery`))}</h1>
      <p class="vhLeadV1">${escHtml(lead)}</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin:6px 0 22px">${statBox(L3("В торгах сейчас", "În licitație acum", "In auction now"), num(live))}${statBox(L3("Продано в архиве", "Vândute în arhivă", "Sold in archive"), num(sold))}${statBox(L3("Медиана цены", "Preț median", "Median price"), r.med ? money(r.med) : "—")}${statBox(L3("Типичный диапазон", "Interval tipic", "Typical range"), rangeTxt(r))}</div>
      ${cta(catalogHref, L3(`Смотреть лоты ${name}`, `Vezi loturile ${name}`, `Browse ${name} lots`))}
      ${modelsHtml}${yearsHtml}${dmgHtml}
      ${faqHtml(faq)}${othersHtml}${sourceNote}`;
    sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[faqLd(faq), crumbLd(name)]}, CACHE_OK);
    return;
  }

  // ======================= ШТАТЫ =======================
  if(kind === "state"){
    if(!slug){
      const rows = Object.keys(STATE_NAMES).map(code => ({code, r:by.state.get(code), yards:yardsOf(code).length})).filter(x => indexableState(x.r) && x.yards > 0).sort((a, b) => (b.r.live + b.r.sold) - (a.r.live + a.r.sold));
      const title = L3("Аукционы Copart и IAAI по штатам США: площадки и доставка | Apex Auto", "Licitațiile Copart și IAAI pe state SUA: locații și livrare | Apex Auto", "Copart and IAAI auctions by US state: locations and shipping | Apex Auto");
      const description = L3("Площадки Copart и IAAI во всех штатах США: сколько лотов, цены продаж и стоимость доставки до порта (Нью-Джерси, Саванна, Хьюстон, Лос-Анджелес).", "Locațiile Copart și IAAI din toate statele SUA: câte loturi, prețuri de vânzare și costul transportului până la port (New Jersey, Savannah, Houston, Los Angeles).", "Copart and IAAI locations in every US state: lots, sale prices and inland shipping cost to the port (New Jersey, Savannah, Houston, Los Angeles).");
      const body = `${crumbsFor("")}<h1>${escHtml(L3("Аукционы Copart и IAAI по штатам США", "Licitațiile Copart și IAAI pe state SUA", "Copart and IAAI auctions by US state"))}</h1>
        <p class="vhLeadV1">${escHtml(L3("Выберите штат: покажем площадки аукционов, сколько лотов в торгах и сколько стоит довезти машину до порта отправки.", "Alegeți statul: arătăm locațiile licitațiilor, câte loturi sunt în licitație și cât costă transportul până la portul de expediere.", "Pick a state to see its auction locations, lots in auction and the inland cost to the departure port."))}</p>
        <table class="vhTableV1">${th(L3("Штат", "Stat", "State"), L3("Площадок", "Locații", "Locations"), L3("В торгах", "În licitație", "In auction"), L3("Продано", "Vândute", "Sold"), L3("Медиана цены", "Preț median", "Median price"))}<tbody>${rows.map(x => `<tr><td><a href="/states/${slugify(STATE_NAMES[x.code][0])}${langQs}">${escHtml(stateName(x.code, lang))}</a></td><td>${x.yards}</td><td>${num(x.r.live)}</td><td>${num(x.r.sold)}</td><td>${x.r.med ? money(x.r.med) : "—"}</td></tr>`).join("")}</tbody></table>${sourceNote}`;
      sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[crumbLd("")]}, CACHE_OK);
      return;
    }
    const code = STATE_SLUGS.get(slug);
    if(!code){ notFound(); return; }
    const r = by.state.get(code);
    const yards = yardsOf(code);
    const idx = indexableState(r) && yards.length > 0;
    const name = stateName(code, lang);
    const live = (r && r.live) || 0, sold = (r && r.sold) || 0;
    const title = L3(`Аукционы Copart и IAAI в штате ${name}: площадки, цены, доставка | Apex Auto`, `Licitații Copart și IAAI în ${name}: locații, prețuri, livrare | Apex Auto`, `Copart and IAAI auctions in ${name}: locations, prices, shipping | Apex Auto`);
    const description = L3(`Площадки Copart и IAAI в штате ${name}: ${yards.length} адресов, ${num(live)} лотов в торгах${r && r.med ? `, медиана продаж ${money(r.med)}` : ""}. Стоимость доставки до порта и в Молдову.`, `Locații Copart și IAAI în ${name}: ${yards.length} adrese, ${num(live)} loturi în licitație${r && r.med ? `, mediană ${money(r.med)}` : ""}. Costul transportului până la port și în Moldova.`, `Copart and IAAI locations in ${name}: ${yards.length} yards, ${num(live)} lots in auction${r && r.med ? `, median sale ${money(r.med)}` : ""}. Inland shipping to port and delivery to Moldova.`);
    const catalogHref = `/auctions?state=${code}`;
    if(!idx){
      const body = `${crumbsFor(name)}<h1>${escHtml(L3(`Аукционы в штате ${name}`, `Licitații în ${name}`, `Auctions in ${name}`))}</h1>${cta(catalogHref, L3(`Смотреть лоты: ${name}`, `Vezi loturile din ${name}`, `Browse lots in ${name}`))}`;
      sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"noindex"}, CACHE_THIN);
      return;
    }
    const sorted = yards.slice().sort((a, b) => String(a.city).localeCompare(String(b.city)) || String(a.auction).localeCompare(String(b.auction)));
    const yardsHtml = `<h2 class="vhH2V1">${escHtml(L3(`Площадки аукционов в штате ${name}`, `Locațiile licitațiilor din ${name}`, `Auction locations in ${name}`))}</h2>
      <table class="vhTableV1">${th(L3("Город", "Oraș", "City"), L3("Аукцион", "Licitație", "Auction"), L3("Порт отправки", "Port de expediere", "Departure port"), L3("До порта, $", "Până la port, $", "To port, $"))}<tbody>${sorted.slice(0, 60).map(y => `<tr><td>${escHtml(titleCase(y.city))}</td><td>${escHtml(y.auction)}</td><td>${escHtml(y.portLabel || "")}</td><td>${y.landPrice ? money(y.landPrice) : "—"}</td></tr>`).join("")}</tbody></table>
      <p style="font-size:12.5px;color:var(--aMuted,#6b7280)">${escHtml(L3("Ориентировочная стоимость доставки седана с площадки до порта; точную цену по конкретному лоту показывает калькулятор.", "Cost orientativ de transport al unui sedan de la locație până la port; prețul exact pentru un lot îl arată calculatorul.", "Indicative cost to move a sedan from the yard to the port; the calculator shows the exact price for a given lot."))}</p>`;
    const lead = L3(
      `В штате ${name} работает ${yards.length} площадок Copart и IAAI. Сейчас в торгах ${num(live)} лотов${sold ? `, в нашем архиве ${num(sold)} проданных машин${r.med ? ` с медианной ценой ${money(r.med)}` : ""}` : ""}. Ниже — адреса площадок и стоимость доставки до порта отправки: она входит в итоговую цену «под ключ».`,
      `În ${name} funcționează ${yards.length} locații Copart și IAAI. Acum sunt în licitație ${num(live)} loturi${sold ? `, în arhiva noastră ${num(sold)} mașini vândute${r.med ? ` cu prețul median ${money(r.med)}` : ""}` : ""}. Mai jos sunt adresele și costul transportului până la portul de expediere, inclus în prețul la cheie.`,
      `${name} has ${yards.length} Copart and IAAI locations. ${num(live)} lots are in auction now${sold ? `, and our archive holds ${num(sold)} sold cars${r.med ? ` with a median price of ${money(r.med)}` : ""}` : ""}. Below are the yards and the inland cost to the departure port, which is part of the turnkey price.`);
    const faq = [
      [L3(`Сколько стоит доставка машины из ${name} в порт?`, `Cât costă transportul unei mașini din ${name} până la port?`, `How much does it cost to ship a car from ${name} to the port?`),
        L3("Зависит от площадки и порта отправки; цифры по площадкам — в таблице выше. По конкретному лоту точная сумма рассчитывается в калькуляторе.", "Depinde de locație și de portul de expediere; cifrele pe locații sunt în tabelul de mai sus. Pentru un lot concret, suma exactă o calculează calculatorul.", "It depends on the yard and the departure port; yard figures are in the table above. The calculator gives the exact amount for a specific lot.")],
      abroadFaq
    ];
    const others = Object.keys(STATE_NAMES).map(c => ({c, r:by.state.get(c)})).filter(x => x.c !== code && indexableState(x.r) && yardsOf(x.c).length).sort((a, b) => (b.r.live + b.r.sold) - (a.r.live + a.r.sold)).slice(0, 12);
    const othersHtml = `<h2 class="vhH2V1">${escHtml(L3("Другие штаты", "Alte state", "Other states"))}</h2><p>${others.map(x => `<a href="/states/${slugify(STATE_NAMES[x.c][0])}${langQs}" style="display:inline-block;margin:0 14px 8px 0">${escHtml(stateName(x.c, lang))}</a>`).join("")}<a href="/states${langQs}">${escHtml(L3("Все штаты →", "Toate statele →", "All states →"))}</a></p>`;
    const body = `${crumbsFor(name)}<h1>${escHtml(L3(`Аукционы Copart и IAAI в штате ${name}`, `Licitații Copart și IAAI în ${name}`, `Copart and IAAI auctions in ${name}`))}</h1>
      <p class="vhLeadV1">${escHtml(lead)}</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin:6px 0 22px">${statBox(L3("Площадок", "Locații", "Locations"), String(yards.length))}${statBox(L3("В торгах сейчас", "În licitație acum", "In auction now"), num(live))}${statBox(L3("Продано в архиве", "Vândute în arhivă", "Sold in archive"), num(sold))}${statBox(L3("Медиана цены", "Preț median", "Median price"), r && r.med ? money(r.med) : "—")}</div>
      ${cta(catalogHref, L3(`Смотреть лоты: ${name}`, `Vezi loturile din ${name}`, `Browse lots in ${name}`))}
      ${yardsHtml}${faqHtml(faq)}${othersHtml}${sourceNote}`;
    sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[faqLd(faq), crumbLd(name)]}, CACHE_OK);
    return;
  }

  // ======================= ПОВРЕЖДЕНИЯ =======================
  const li = lang === "ru" ? 1 : lang === "ro" ? 2 : 0;
  const wi = lang === "ru" ? 0 : lang === "ro" ? 1 : 2;
  if(!slug){
    const rows = DAMAGES.map(d => ({d, r:by.damage.get(d.slug)})).filter(x => indexableDamage(x.r)).sort((a, b) => b.r.sold - a.r.sold);
    const title = L3("Авто с повреждениями с аукционов США: виды и цены | Apex Auto", "Mașini avariate de la licitațiile din SUA: tipuri și prețuri | Apex Auto", "Damaged cars from US auctions: types and prices | Apex Auto");
    const description = L3("Передний и задний удар, град, боковые и механические повреждения на Copart и IAAI: что это значит, сколько лотов в торгах и за сколько продаются.", "Lovitură față și spate, grindină, daune laterale și mecanice la Copart și IAAI: ce înseamnă, câte loturi sunt în licitație și cu cât se vând.", "Front and rear impact, hail, side and mechanical damage at Copart and IAAI: what it means, lots in auction and what they sell for.");
    const body = `${crumbsFor("")}<h1>${escHtml(L3("Авто с повреждениями с аукционов США", "Mașini avariate de la licitațiile din SUA", "Damaged cars from US auctions"))}</h1>
      <p class="vhLeadV1">${escHtml(L3("Тип повреждения сильно влияет на цену и на стоимость ремонта. Выберите тип — покажем, что он означает, сколько лотов в торгах и за сколько такие машины продаются.", "Tipul daunei influențează mult prețul și costul reparației. Alegeți tipul — arătăm ce înseamnă, câte loturi sunt în licitație și cu cât se vând.", "Damage type strongly affects price and repair cost. Pick a type to see what it means, how many lots are in auction and what such cars sell for."))}</p>
      <table class="vhTableV1">${th(L3("Повреждение", "Daună", "Damage"), L3("В торгах", "În licitație", "In auction"), L3("Продано", "Vândute", "Sold"), L3("Медиана цены", "Preț median", "Median price"))}<tbody>${rows.map(({d, r}) => `<tr><td><a href="/damage/${d.slug}${langQs}">${escHtml(d.name[li])}</a></td><td>${num(r.live)}</td><td>${num(r.sold)}</td><td>${r.med ? money(r.med) : "—"}</td></tr>`).join("")}</tbody></table>
      <p style="margin-top:14px">${L3(`Как читать повреждения и какие из них опасны — в статье <a href="/damages">«Какие повреждения опасны, а какие нет»</a>.`, `Cum se citesc daunele și care sunt periculoase — în articolul <a href="/ro/daune-auto">„Ce daune sunt periculoase”</a>.`, `How to read damage types and which are dangerous — see <a href="/damages?lang=en">the damage guide</a>.`)}</p>${sourceNote}`;
    sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[crumbLd("")]}, CACHE_OK);
    return;
  }
  const dd = DAMAGE_BY_SLUG.get(slug);
  if(!dd){ notFound(); return; }
  const r = by.damage.get(dd.slug);
  const idx = indexableDamage(r);
  const name = dd.name[li];
  const live = (r && r.live) || 0, sold = (r && r.sold) || 0;
  const title = L3(`${name}: авто с аукционов США — лоты и цены | Apex Auto`, `${name}: mașini de la licitațiile din SUA — loturi și prețuri | Apex Auto`, `${name}: US auction cars — lots and prices | Apex Auto`);
  const description = idx
    ? L3(`${name} на Copart и IAAI: ${num(live)} лотов в торгах, ${num(sold)} продаж, медиана ${r.med ? money(r.med) : "—"}. Что это значит и на что смотреть перед ставкой.`, `${name} la Copart și IAAI: ${num(live)} loturi în licitație, ${num(sold)} vânzări, mediană ${r.med ? money(r.med) : "—"}. Ce înseamnă și la ce să vă uitați înainte de ofertă.`, `${name} at Copart and IAAI: ${num(live)} lots in auction, ${num(sold)} sales, median ${r.med ? money(r.med) : "—"}. What it means and what to check before bidding.`)
    : L3(`${name} на аукционах Copart и IAAI.`, `${name} la licitațiile Copart și IAAI.`, `${name} at Copart and IAAI auctions.`);
  const catalogHref = `/auctions?damage=${encodeURIComponent(dd.label)}`;
  if(!idx){
    const body = `${crumbsFor(name)}<h1>${escHtml(name)}</h1><p>${escHtml(dd.what[wi])}</p>${cta(catalogHref, L3("Смотреть лоты", "Vezi loturile", "Browse lots"))}`;
    sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"noindex"}, CACHE_THIN);
    return;
  }
  const topMakes = by.make_damage.filter(x => x.k2 === dd.slug && MAKE_BY_ID.has(Number(x.k1)) && (x.sold || 0) >= 8).sort((a, b) => b.sold - a.sold).slice(0, 15);
  const makesHtml = topMakes.length ? `<h2 class="vhH2V1">${escHtml(L3(`Какие марки чаще всего продаются с этим повреждением`, `Ce mărci se vând cel mai des cu această daună`, `Which makes sell most often with this damage`))}</h2>
    <table class="vhTableV1">${th(L3("Марка", "Marca", "Make"), L3("Продано", "Vândute", "Sold"), L3("Медиана", "Mediană", "Median"), L3("Диапазон", "Interval", "Range"))}<tbody>${topMakes.map(x => { const m = MAKE_BY_ID.get(Number(x.k1)); return `<tr><td><a href="/makes/${m.slug}${langQs}">${escHtml(m.name)}</a></td><td>${num(x.sold)}</td><td>${x.med ? money(x.med) : "—"}</td><td>${rangeTxt(x)}</td></tr>`; }).join("")}</tbody></table>` : "";
  const lead = L3(
    `${dd.what[0]} На Copart и IAAI сейчас в торгах ${num(live)} таких лотов; в нашем архиве ${num(sold)} продаж с медианной ценой ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? ` (обычно ${money(r.p25)}–${money(r.p75)})` : ""}.`,
    `${dd.what[1]} La Copart și IAAI sunt acum în licitație ${num(live)} loturi; în arhiva noastră — ${num(sold)} vânzări cu prețul median ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? ` (de obicei ${money(r.p25)}–${money(r.p75)})` : ""}.`,
    `${dd.what[2]} ${num(live)} such lots are in auction at Copart and IAAI now; our archive holds ${num(sold)} sales with a median price of ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? ` (typically ${money(r.p25)}–${money(r.p75)})` : ""}.`);
  const faq = [
    [L3(`Что означает «${name}» на аукционе?`, `Ce înseamnă „${name}” la licitație?`, `What does “${name}” mean at an auction?`), dd.what[wi]],
    [L3(`На что смотреть перед ставкой, если у лота «${name}»?`, `La ce să mă uit înainte de ofertă dacă lotul are „${name}”?`, `What should I check before bidding on a lot with “${name}”?`), dd.check[wi]],
    [L3(`Сколько стоят авто с таким повреждением?`, `Cât costă mașinile cu această daună?`, `How much do cars with this damage cost?`),
      L3(`По нашему архиву медианная цена продажи — ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, чаще всего ${money(r.p25)}–${money(r.p75)}` : ""}. Это цена торгов без сборов, доставки и растаможки.`, `Conform arhivei noastre, prețul median de vânzare este ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, de obicei ${money(r.p25)}–${money(r.p75)}` : ""}. Este prețul de licitație fără taxe, transport și vămuire.`, `By our archive the median sale price is ${r.med ? money(r.med) : "—"}${r.p25 && r.p75 ? `, typically ${money(r.p25)}–${money(r.p75)}` : ""}. That is the auction price excluding fees, shipping and customs.`)],
    abroadFaq
  ];
  const others = DAMAGES.filter(d => d.slug !== dd.slug && indexableDamage(by.damage.get(d.slug)));
  const othersHtml = `<h2 class="vhH2V1">${escHtml(L3("Другие типы повреждений", "Alte tipuri de daune", "Other damage types"))}</h2><p>${others.map(d => `<a href="/damage/${d.slug}${langQs}" style="display:inline-block;margin:0 14px 8px 0">${escHtml(d.name[li])}</a>`).join("")}<a href="/damage${langQs}">${escHtml(L3("Все типы →", "Toate tipurile →", "All types →"))}</a></p>`;
  const body = `${crumbsFor(name)}<h1>${escHtml(L3(`${name}: авто с аукционов США`, `${name}: mașini de la licitațiile din SUA`, `${name}: cars from US auctions`))}</h1>
    <p class="vhLeadV1">${escHtml(lead)}</p>
    <div style="display:flex;gap:12px;flex-wrap:wrap;margin:6px 0 22px">${statBox(L3("В торгах сейчас", "În licitație acum", "In auction now"), num(live))}${statBox(L3("Продано в архиве", "Vândute în arhivă", "Sold in archive"), num(sold))}${statBox(L3("Медиана цены", "Preț median", "Median price"), r.med ? money(r.med) : "—")}${statBox(L3("Типичный диапазон", "Interval tipic", "Typical range"), rangeTxt(r))}</div>
    ${cta(catalogHref, L3("Смотреть лоты с этим повреждением", "Vezi loturile cu această daună", "Browse lots with this damage"))}
    <h2 class="vhH2V1">${escHtml(L3("На что смотреть перед ставкой", "La ce să vă uitați înainte de ofertă", "What to check before bidding"))}</h2><p style="margin:0 0 8px"><b>${escHtml(L3("Вердикт Apex Auto: ", "Verdictul Apex Auto: ", "Apex Auto verdict: "))}${escHtml(dd.verdict[wi])}</b></p><p>${escHtml(dd.check[wi])}</p>
    <p style="font-size:12.5px;color:var(--aMuted,#6b7280)">${L3(`Общая памятка — в статье <a href="/damages">«Какие повреждения опасны, а какие нет»</a>. Решение по конкретному лоту принимайте по фото и после консультации.`, `Un ghid general — în articolul <a href="/ro/daune-auto">„Ce daune sunt periculoase”</a>. Decizia pentru un lot concret se ia după fotografii și consultare.`, `A general guide is in <a href="/damages?lang=en">the damage guide</a>. Decide on a specific lot from its photos and after a consultation.`)}</p>
    ${makesHtml}${faqHtml(faq)}${othersHtml}${sourceNote}`;
  sendHtml(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[faqLd(faq), crumbLd(name)]}, CACHE_OK);
};
