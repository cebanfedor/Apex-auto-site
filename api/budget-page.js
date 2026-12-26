const fs = require("fs");
const path = require("path");
const {selfOrigin} = require("../server/origin");
const {lotSlug} = require("../server/slug");

// SSR-страницы «Авто из США под ключ до $N» (/budget, /budget/<N>) — 26.12.2026.
// Зачем: в Google массово ищут «авто из сша под ключ до 5000 / 7000 / 10000 долларов». Бюджетный фильтр каталога уже считает
// цену под ключ (лот + сборы + доставка + растаможка + комиссия); здесь — серверная страница с текстом, живым числом лотов и 12 лотами.
// Цифры — только из нашего API (/api/auctions?action=search&budget=N), ничего не придумываем. Шаблон — vin.html (как у /makes). RU/RO/EN через ?lang=.
const BUDGETS = [5000, 7000, 8000, 10000, 12000, 15000, 20000];
const escAttr = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escHtml = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeJson = o => JSON.stringify(o).replace(/</g, "\\u003c");
let NUMSEP = " ";
const num = n => Math.round(Number(n) || 0).toLocaleString("en-US").replace(/,/g, NUMSEP);

async function getJson(url, ms){
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), ms);
  try{ const r = await fetch(url, {signal:ctrl.signal, headers:{accept:"application/json"}}); return r.ok ? await r.json().catch(() => null) : null; }
  catch(e){ return null; }
  finally{ clearTimeout(timer); }
}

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
  const langQ = String(req.query.lang || "").toLowerCase();
  const lang = langQ.startsWith("ro") ? "ro" : langQ.startsWith("en") ? "en" : "ru";
  const L3 = (ru, ro, en) => lang === "ro" ? ro : lang === "en" ? en : ru;
  NUMSEP = lang === "en" ? "," : " ";
  const langQs = lang === "ru" ? "" : `?lang=${lang}`;
  const n = req.query.n ? Number(String(req.query.n).replace(/\D/g, "")) : 0;
  const origin = selfOrigin(req);
  const ogImage = `https://apexauto.md/assets/og/${lang === "ru" ? "auctions.jpg" : `auctions-${lang}.jpg`}`;
  const base = `https://apexauto.md/budget${n ? "/" + n : ""}`;
  const canonical = lang === "ru" ? base : `${base}?lang=${lang}`;
  const alts = `\n  <link rel="alternate" hreflang="ru" href="${base}">\n  <link rel="alternate" hreflang="ro" href="${base}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${base}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${base}">`;
  const send = (status, payload, cache) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.setHeader("Cache-Control", cache); res.status(status).send(render(html, payload)); };
  const crumbs = cur => `<nav class="auctionCrumbsV1" aria-label="breadcrumb"><span class="crumbRootV1"><a href="/">${L3("Главная", "Acasă", "Home")}</a> / ${cur ? `<a href="/budget${langQs}">${L3("Под ключ по бюджету", "La cheie după buget", "Turnkey by budget")}</a> / ` : ""}</span><span class="crumbCurV1">${escHtml(cur || L3("Под ключ по бюджету", "La cheie după buget", "Turnkey by budget"))}</span></nav>`;
  const crumbLd = cur => ({"@context":"https://schema.org", "@type":"BreadcrumbList", itemListElement:[
    {"@type":"ListItem", position:1, name:L3("Главная", "Acasă", "Home"), item:"https://apexauto.md/"},
    {"@type":"ListItem", position:2, name:L3("Под ключ по бюджету", "La cheie după buget", "Turnkey by budget"), item:`https://apexauto.md/budget`},
    ...(cur ? [{"@type":"ListItem", position:3, name:cur, item:canonical}] : [])]});
  const tiers = `<p class="vhLeadV1" style="display:flex;gap:8px;flex-wrap:wrap">${BUDGETS.map(b => `<a class="dbBtnPrimary" style="${b === n ? "" : "background:#fff;color:#14181f;border:1px solid #d5dae2"}" href="/budget/${b}${langQs}">${L3("до", "până la", "up to")} $${num(b)}</a>`).join("")}</p>`;

  // ---------- /budget — общий список
  if(!n){
    const title = L3("Авто из США под ключ по бюджету: до $5 000, $10 000, $15 000 | Apex Auto", "Mașini din SUA la cheie după buget: până la $5 000, $10 000, $15 000 | Apex Auto", "US cars turnkey by budget: up to $5,000, $10,000, $15,000 | Apex Auto");
    const description = L3("Авто с аукционов Copart и IAAI, чья цена под ключ в Молдове (лот, сборы, доставка, растаможка) не выше вашего бюджета: подборки до $5 000, $7 000, $10 000, $15 000 и выше.", "Mașini de la licitațiile Copart și IAAI al căror preț la cheie în Moldova (lot, taxe, transport, vămuire) nu depășește bugetul dumneavoastră: selecții până la $5 000, $7 000, $10 000, $15 000 și mai mult.", "Cars from Copart and IAAI auctions whose turnkey price in Moldova (lot, fees, delivery, customs) stays within your budget: collections up to $5,000, $7,000, $10,000, $15,000 and more.");
    const counts = await Promise.all(BUDGETS.map(b => getJson(`${origin}/api/auctions?action=search&per_page=1&budget=${b}`, 7000)));
    const body = `${crumbs("")}<h1>${escHtml(L3("Авто из США под ключ по бюджету", "Mașini din SUA la cheie după buget", "US cars turnkey by budget"))}</h1>
      <p class="vhLeadV1">${escHtml(L3("Выберите сумму, которую готовы потратить «под ключ» в Молдове: в неё входят лот, сборы аукциона, доставка, растаможка и комиссия Apex Auto — как в нашем калькуляторе. Ремонт в цену не входит.", "Alegeți suma pe care sunteți gata să o cheltuiți „la cheie” în Moldova: include lotul, taxele licitației, transportul, vămuirea și comisionul Apex Auto — ca în calculatorul nostru. Reparația nu este inclusă.", "Choose the amount you are ready to spend turnkey in Moldova: it includes the lot, auction fees, delivery, customs and the Apex Auto fee — as in our calculator. Repair is not included."))}</p>
      <table class="vhTableV1"><thead><tr><th>${escHtml(L3("Бюджет под ключ", "Buget la cheie", "Turnkey budget"))}</th><th>${escHtml(L3("Лотов сейчас", "Loturi acum", "Lots now"))}</th></tr></thead><tbody>${BUDGETS.map((b, i) => `<tr><td><a href="/budget/${b}${langQs}">${escHtml(L3("до", "până la", "up to"))} $${num(b)}</a></td><td>${counts[i] && counts[i].total != null ? `${counts[i].totalApprox ? "≈ " : ""}${num(counts[i].total)}` : "—"}</td></tr>`).join("")}</tbody></table>
      <p><a class="dbBtnPrimary" href="/auctions${langQs}">${escHtml(L3("Весь каталог", "Tot catalogul", "Full catalogue"))} →</a></p>`;
    send(200, {lang, title, description, canonical, alts, ogImage, body, robots:"", ld:[crumbLd("")]}, "public, s-maxage=1800, max-age=120, stale-while-revalidate=86400");
    return;
  }

  if(!BUDGETS.includes(n)){
    send(404, {lang, title:"404 | Apex Auto", description:"", canonical, alts:"", ogImage, body:"", robots:"noindex"}, "public, s-maxage=300, max-age=60");
    return;
  }

  // ---------- /budget/<N>
  const D = await getJson(`${origin}/api/auctions?action=search&per_page=12&exactCount=1&budget=${n}`, 12000);
  const items = D && Array.isArray(D.items) ? D.items.filter(it => it && it.lot && it.make) : [];
  const total = D && D.total != null && D.total >= 0 ? Number(D.total) : null;
  if(!D || !items.length || total == null){
    send(503, {lang, title:"Apex Auto", description:"", canonical, alts:"", ogImage, body:`<p>${escHtml(L3("Страница временно недоступна, обновите через минуту.", "Pagina este temporar indisponibilă, reîncărcați peste un minut.", "This page is temporarily unavailable, please reload in a minute."))}</p>`, robots:"noindex"}, "public, s-maxage=30, max-age=0");
    return;
  }
  const bTxt = `$${num(n)}`;
  const totalTxt = `${D.totalApprox === true ? L3("более ", "peste ", "over ") : ""}${num(total)}`;
  const title = L3(`Авто из США под ключ до ${bTxt} в Молдову: лоты Copart и IAAI | Apex Auto`, `Mașini din SUA la cheie până la ${bTxt} în Moldova: loturi Copart și IAAI | Apex Auto`, `US cars turnkey up to ${bTxt} to Moldova: Copart and IAAI lots | Apex Auto`);
  const description = L3(`${totalTxt} лотов Copart и IAAI, чья цена под ключ до Кишинёва (лот, сборы, доставка, растаможка) не выше ${bTxt}. Фото, история по VIN, расчёт и сопровождение сделки.`, `${totalTxt} loturi Copart și IAAI al căror preț la cheie până la Chișinău (lot, taxe, transport, vămuire) nu depășește ${bTxt}. Poze, istoric după VIN, calcul și însoțirea tranzacției.`, `${totalTxt} Copart and IAAI lots whose turnkey price to Chisinau (lot, fees, delivery, customs) does not exceed ${bTxt}. Photos, VIN history, calculation and deal support.`);
  const dmg = s => String(s || "").replace(/_/g, " ").toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  const card = it => {
    const nm = [it.year, it.make, String(it.model || "").trim()].filter(Boolean).join(" ");
    const img = (it.images && it.images[0]) || it.image || "";
    const bid = Number(it.currentBid) > 0 ? `${L3("Ставка", "Ofertă", "Bid")} $${num(it.currentBid)}` : L3("Ставок пока нет", "Încă fără oferte", "No bids yet");
    const meta = [String(it.auction || "").toUpperCase(), it.stateCode, dmg(it.primaryDamage || it.damage)].filter(Boolean).join(" · ");
    return `<a href="/auctions/${escAttr(lotSlug(it))}${langQs}" style="display:block;border:1px solid var(--aLine,#e6eaf0);border-radius:14px;overflow:hidden;background:#fff;text-decoration:none;color:inherit">
      ${/^https:\/\//.test(img) ? `<img src="${escAttr(img)}" alt="${escAttr(nm)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#eef0f4">` : ""}
      <div style="padding:10px 12px"><b style="display:block;font-size:15px">${escHtml(nm)}</b><span style="display:block;margin-top:3px;font-size:12.5px;color:var(--aMuted,#6b7280)">${escHtml(meta)}</span><span style="display:block;margin-top:6px;font-size:13.5px;font-weight:700">${escHtml(bid)}</span></div></a>`;
  };
  const faq = [
    [L3("Что входит в цену «под ключ»?", "Ce include prețul „la cheie”?", "What does the turnkey price include?"),
     L3("Цена лота на торгах, сборы аукциона, доставка по США, море, растаможка в Молдове и комиссия Apex Auto — так, как это считает наш калькулятор. Ремонт машины в цену не входит.", "Prețul lotului la licitație, taxele licitației, transportul prin SUA, marea, vămuirea în Moldova și comisionul Apex Auto — așa cum le calculează calculatorul nostru. Reparația mașinii nu este inclusă.", "The lot price at auction, auction fees, delivery across the USA, sea freight, customs in Moldova and the Apex Auto fee — as our calculator works it out. Repair of the car is not included.")],
    [L3(`Можно ли купить авто до ${bTxt} под ключ?`, `Se poate cumpăra o mașină la cheie până la ${bTxt}?`, `Can I buy a car turnkey for up to ${bTxt}?`),
     L3(`Да: сейчас в каталоге ${totalTxt} лотов, чья расчётная цена под ключ не выше ${bTxt}. Список меняется ежедневно, а итог зависит от финальной ставки на торгах.`, `Da: acum în catalog sunt ${totalTxt} loturi al căror preț calculat la cheie nu depășește ${bTxt}. Lista se schimbă zilnic, iar totalul depinde de oferta finală la licitație.`, `Yes: the catalogue currently has ${totalTxt} lots whose calculated turnkey price does not exceed ${bTxt}. The list changes daily and the final amount depends on the winning bid.`)],
    [L3("Какие машины попадают в такой бюджет?", "Ce mașini intră în acest buget?", "What cars fit this budget?"),
     L3("Чем ниже бюджет, тем чаще это более старые годы, машины с повреждениями или большим пробегом. Смотрите фото, тип повреждения, документ и историю по VIN, а ремонт закладывайте отдельно.", "Cu cât bugetul e mai mic, cu atât sunt mai des ani mai vechi, mașini avariate sau cu kilometraj mare. Urmăriți pozele, tipul daunei, documentul și istoricul după VIN, iar reparația includeți separat.", "The lower the budget, the more often these are older model years, damaged cars or high mileage. Check the photos, damage type, title and VIN history, and budget for repair separately.")],
    [L3("Насколько точен расчёт?", "Cât de exact este calculul?", "How accurate is the calculation?"),
     L3("Расчёт ориентировочный: итог зависит от ставки на торгах, курса и выбранных опций. Точную цифру показывает калькулятор на странице лота.", "Calculul este orientativ: totalul depinde de oferta la licitație, de curs și de opțiunile alese. Cifra exactă o arată calculatorul de pe pagina lotului.", "The calculation is indicative: the total depends on the auction bid, the exchange rate and the options chosen. The exact figure is shown by the calculator on the lot page.")]
  ];
  const catHref = `/auctions?budget=${n}${lang === "ru" ? "" : "&lang=" + lang}`;
  const body = `${crumbs(`${L3("до", "până la", "up to")} ${bTxt}`)}<h1>${escHtml(L3(`Авто из США под ключ до ${bTxt} в Молдову`, `Mașini din SUA la cheie până la ${bTxt} în Moldova`, `US cars turnkey up to ${bTxt} to Moldova`))}</h1>
    <p class="vhLeadV1">${escHtml(L3(`Сейчас в торгах Copart и IAAI — ${totalTxt} лотов, цена которых «под ключ» в Кишинёве (лот, сборы, доставка, растаможка, комиссия) не превышает ${bTxt}. Ремонт в цену не входит.`, `Acum la licitațiile Copart și IAAI sunt ${totalTxt} loturi al căror preț „la cheie” la Chișinău (lot, taxe, transport, vămuire, comision) nu depășește ${bTxt}. Reparația nu este inclusă.`, `Right now Copart and IAAI have ${totalTxt} lots whose turnkey price in Chișinău (lot, fees, delivery, customs, fee) does not exceed ${bTxt}. Repair is not included.`))}</p>
    ${tiers}
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0 14px"><a class="dbBtnPrimary" href="${escAttr(catHref)}">${escHtml(L3("Смотреть все лоты", "Vezi toate loturile", "See all lots"))} →</a><a class="dbBtnPrimary" href="/#calculator" style="background:#14181f">${escHtml(L3("Рассчитать под ключ", "Calculează la cheie", "Calculate turnkey price"))}</a><a class="dbBtnPrimary" href="https://t.me/fedukusa" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">${escHtml(L3("Написать в Telegram", "Scrie pe Telegram", "Message on Telegram"))}</a></div>
    <h2 class="vhH2V1">${escHtml(L3("Примеры лотов в этом бюджете", "Exemple de loturi în acest buget", "Example lots in this budget"))}</h2>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;margin:10px 0 20px">${items.map(card).join("")}</div>
    <section class="vhFaqV1"><h2>${escHtml(L3("Частые вопросы", "Întrebări frecvente", "FAQ"))}</h2>${faq.map(f => `<details><summary>${escHtml(f[0])}</summary><p>${escHtml(f[1])}</p></details>`).join("")}</section>
    <p style="margin-top:18px;font-size:12.5px;color:var(--aMuted,#6b7280)">${escHtml(L3("Данные — наш каталог лотов Copart и IAAI; цена под ключ — расчёт калькулятора Apex Auto, обновляется ежедневно. Это не оферта: итог зависит от ставки.", "Datele provin din catalogul nostru de loturi Copart și IAAI; prețul la cheie este calculul calculatorului Apex Auto, actualizat zilnic. Nu este o ofertă: totalul depinde de ofertă.", "Data comes from our Copart and IAAI lot catalogue; the turnkey price is the Apex Auto calculator’s estimate, updated daily. Not an offer: the total depends on the bid."))}</p>`;
  const ld = [crumbLd(`${L3("до", "până la", "up to")} ${bTxt}`),
    {"@context":"https://schema.org", "@type":"CollectionPage", name:title, description, url:canonical, isPartOf:{"@type":"WebSite", name:"Apex Auto", url:"https://apexauto.md"},
      mainEntity:{"@type":"ItemList", itemListElement:items.map((it, i) => ({"@type":"ListItem", position:i + 1, url:`https://apexauto.md/auctions/${lotSlug(it)}`, name:[it.year, it.make, String(it.model || "").trim()].filter(Boolean).join(" ")}))}},
    {"@context":"https://schema.org", "@type":"FAQPage", mainEntity:faq.map(f => ({"@type":"Question", name:f[0], acceptedAnswer:{"@type":"Answer", text:f[1]}}))}];
  send(200, {lang, title, description, canonical, alts, ogImage, body, robots:total < 20 ? "noindex" : "", ld}, "public, s-maxage=1800, max-age=120, stale-while-revalidate=86400");
};
