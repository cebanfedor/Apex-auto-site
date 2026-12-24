const fs = require("fs");
const path = require("path");
const calc = require("../calc-core.js");
const {LOCATIONS} = require("../locations.js");
const {escAttr, escHtml, usd, render} = require("../server/page-shell");

// Страницы для клиентов из ПМР (Приднестровье; Федор: «обычно используют аббревиатуру ПМР») (24.12.2026): /pmr и города /pmr/<tiraspol|bendery|ribnita>.
// Схема (ответы Федора): растаможка в Молдове, молдавские номера; готовую машину довозим в Приднестровье за отдельную плату
// (цена довоза — Федор 25.12.2026: Кишинёв→Тирасполь $120, →Бендеры $120, →Рыбница $150). Ничего сверх этого не утверждаем: про приднестровские правила/номера — ни слова.
// Цифры — тот же calc-core.compute, что и в калькуляторе (под ключ в Кишинёве). Расстояния — ориентировочные, по дорогам от Кишинёва.
const CITIES = {
  tiraspol: {name:["Тирасполь", "Tiraspol", "Tiraspol"], in:["в Тирасполь", "la Tiraspol", "to Tiraspol"], km:70, fee:120},
  bendery:  {name:["Бендеры", "Bender", "Bender"],       in:["в Бендеры", "la Bender", "to Bender"],       km:60, fee:120},
  ribnita:  {name:["Рыбница", "Rîbnița", "Rybnitsa"],     in:["в Рыбницу", "la Rîbnița", "to Rybnitsa"],     km:120, fee:150}
};
const SLUGS = Object.keys(CITIES);
const sampleLoc = LOCATIONS.find(l => /ABILENE, TX/i.test(l.location) && /copart/i.test(l.auction)) || {autoPort:"houston", landPrice:490};
const SAMPLE_LOTS = [6000, 10000, 15000];
const sampleMd = lot => calc.compute({lotPrice:lot, location:sampleLoc, vehicleType:"sedan", fuel:"gasoline", year:2021, engineLiters:2, auction:"copart"}).totalUsd;

module.exports = async function(req, res){
  let html;
  try{ html = fs.readFileSync(path.join(__dirname, "../vin.html"), "utf8"); }
  catch(e){ res.status(500).send("template not found"); return; }
  const langQ = String(req.query.lang || "").toLowerCase();
  const lang = langQ.startsWith("ro") ? "ro" : langQ.startsWith("en") ? "en" : "ru";
  const li = lang === "ro" ? 1 : lang === "en" ? 2 : 0;
  const L3 = (ru, ro, en) => li === 1 ? ro : li === 2 ? en : ru;
  const slug = String(req.query.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const langQs = lang === "ru" ? "" : `?lang=${lang}`;
  const base = `https://apexauto.md/pmr${slug ? "/" + slug : ""}`;
  const canonical = lang === "ru" ? base : `${base}?lang=${lang}`;
  const alts = `\n  <link rel="alternate" hreflang="ru" href="${base}">\n  <link rel="alternate" hreflang="ro" href="${base}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${base}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${base}">`;
  const ogImage = `https://apexauto.md/assets/og/${lang === "ru" ? "auctions.jpg" : lang === "ro" ? "auctions-ro.jpg" : "auctions-en.jpg"}`;
  const send = (status, payload, cache) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", cache || "public, s-maxage=21600, max-age=300, stale-while-revalidate=86400");
    res.status(status).send(render(html, payload));
  };
  if(slug && !CITIES[slug]){ send(404, {lang, title:"404 | Apex Auto", description:"", canonical, alts:"", ogImage, body:"", robots:"noindex"}, "public, s-maxage=300, max-age=60"); return; }

  const city = slug ? CITIES[slug] : null;
  const PMR = L3("ПМР", "Transnistria", "Transnistria");
  const where = city ? city.name[li] : PMR;
  const crumbsCur = city ? city.name[li] : "";
  const crumbs = `<nav class="auctionCrumbsV1" aria-label="breadcrumb"><span class="crumbRootV1"><a href="/">${L3("Главная", "Acasă", "Home")}</a> / ${city ? `<a href="/pmr${langQs}">${escHtml(PMR)}</a> / ${escHtml(crumbsCur)}` : escHtml(PMR)}</span></nav>`;
  const crumbLd = {"@context":"https://schema.org", "@type":"BreadcrumbList", itemListElement:[
    {"@type":"ListItem", position:1, name:L3("Главная", "Acasă", "Home"), item:"https://apexauto.md/"},
    {"@type":"ListItem", position:2, name:PMR, item:"https://apexauto.md/pmr"},
    ...(city ? [{"@type":"ListItem", position:3, name:crumbsCur, item:canonical}] : [])]};
  const th = (...cols) => `<thead><tr>${cols.map(c => `<th>${escHtml(c)}</th>`).join("")}</tr></thead>`;
  const faqHtml = faq => `<section class="vhFaqV1"><h2>${escHtml(L3("Частые вопросы", "Întrebări frecvente", "FAQ"))}</h2>${faq.map(f => `<details><summary>${escHtml(f[0])}</summary><p>${escHtml(f[1])}</p></details>`).join("")}</section>`;
  const faqLd = faq => ({"@context":"https://schema.org", "@type":"FAQPage", mainEntity:faq.map(f => ({"@type":"Question", name:f[0], acceptedAnswer:{"@type":"Answer", text:f[1]}}))});
  const cta = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 8px">
      <a class="dbBtnPrimary" href="/#calculator">${escHtml(L3("Рассчитать мою машину", "Calculează mașina mea", "Calculate my car"))} →</a>
      <a class="dbBtnPrimary" href="/auctions${langQs}" style="background:#14181f">${escHtml(L3("Каталог аукционов", "Catalog licitații", "Auction catalog"))}</a>
      <a class="dbBtnPrimary" href="https://t.me/fedukusa" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">${escHtml(L3("Написать в Telegram", "Scrie pe Telegram", "Message on Telegram"))}</a>
      <a class="dbBtnPrimary" href="https://wa.me/37368832032" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">WhatsApp</a></div>`;

  const title = city
    ? L3(`Авто из США и Канады ${city.in[0]} (ПМР): цена под ключ, растаможка в Молдове | Apex Auto`, `Mașini din SUA și Canada ${city.in[1]}: preț la cheie, vămuire în Moldova | Apex Auto`, `Cars from the USA and Canada ${city.in[2]}: turnkey price, customs in Moldova | Apex Auto`)
    : L3("Авто из США, Канады и Кореи в ПМР (Приднестровье): цена под ключ и доставка | Apex Auto", "Mașini din SUA, Canada și Coreea în Transnistria: preț la cheie și livrare | Apex Auto", "Cars from the USA, Canada and Korea to Transnistria: turnkey price and delivery | Apex Auto");
  const description = city
    ? L3(`Покупаем авто на Copart и IAAI и привозим клиентам из ${city.name[0]}а: растаможка и молдавские номера в Молдове, готовую машину довозим ${city.in[0]} за отдельную плату. Цена под ключ — в калькуляторе.`.replace("Тирасполя а", "Тирасполя"), `Cumpărăm mașini la Copart și IAAI pentru clienți din ${city.name[1]}: vămuire și numere moldovenești în Moldova, mașina gata o livrăm ${city.in[1]} contra cost. Prețul la cheie — în calculator.`, `We buy cars at Copart and IAAI for customers in ${city.name[2]}: customs and Moldovan plates in Moldova, the finished car is delivered ${city.in[2]} for an extra fee. Turnkey price in the calculator.`)
    : L3("Авто из США, Канады и Кореи для клиентов из ПМР (Приднестровья): растаможка и молдавские номера в Молдове, довоз готовой машины в Тирасполь, Бендеры, Рыбницу. Цена под ключ — в калькуляторе.", "Mașini din SUA, Canada și Coreea pentru clienți din Transnistria: vămuire și numere moldovenești în Moldova, livrarea mașinii gata la Tiraspol, Bender, Rîbnița. Prețul la cheie — în calculator.", "Cars from the USA, Canada and Korea for customers in Transnistria: customs and Moldovan plates in Moldova, delivery of the finished car to Tiraspol, Bender, Rybnitsa. Turnkey price in the calculator.");
  // «Тирасполя»: родительный для описания
  const genitive = {tiraspol:"Тирасполя", bendery:"Бендер", ribnita:"Рыбницы"};
  const descFinal = city && lang === "ru" ? `Покупаем авто на Copart и IAAI и привозим клиентам из ${genitive[slug]}: растаможка и молдавские номера в Молдове, готовую машину довозим ${city.in[0]} за отдельную плату. Цена под ключ — в калькуляторе.` : description;

  const rows = SAMPLE_LOTS.map(l => `<tr><td>${usd(l)}</td><td><b>${usd(sampleMd(l))}</b></td>${city ? `<td><b>${usd(sampleMd(l) + city.fee)}</b></td>` : ""}</tr>`).join("");
  const feeUsd = city ? usd(city.fee) : "";
  const feeRows = SLUGS.map(sl => `<tr><td><a href="/pmr/${sl}${langQs}">${escHtml(CITIES[sl].name[li])}</a></td><td>~${CITIES[sl].km} ${L3("км", "km", "km")}</td><td><b>${usd(CITIES[sl].fee)}</b></td></tr>`).join("");
  const steps = [
    L3("Выбираете лот в каталоге или присылаете ссылку на Copart / IAAI — считаем цену под ключ до торгов.", "Alegeți un lot din catalog sau trimiteți linkul Copart / IAAI — calculăm prețul la cheie înainte de licitație.", "Pick a lot in the catalog or send a Copart / IAAI link — we calculate the turnkey price before bidding."),
    L3("Делаем ставку, выкупаем лот, организуем доставку по США и морем до порта.", "Facem oferta, răscumpărăm lotul, organizăm transportul în SUA și pe mare până în port.", "We bid, buy the lot and arrange US inland and ocean transport to the port."),
    L3("Растаможка и регистрация — в Молдове, на молдавские номера.", "Vămuirea și înmatricularea — în Moldova, cu numere moldovenești.", "Customs and registration are done in Moldova, on Moldovan plates."),
    L3(`Готовую машину вы забираете в Кишинёве или мы довозим её ${city ? city.in[0] : "в Тирасполь, Бендеры, Рыбницу и другие города ПМР"} — ${city ? feeUsd : "от $120"}.`, `Mașina gata o ridicați din Chișinău sau o livrăm noi ${city ? city.in[1] : "la Tiraspol, Bender, Rîbnița și alte orașe din Transnistria"} — ${city ? feeUsd : "de la $120"}.`, `You pick the finished car up in Chișinău or we deliver it ${city ? city.in[2] : "to Tiraspol, Bender, Rybnitsa and other cities in Transnistria"} — ${city ? feeUsd : "from $120"}.`)
  ];
  const faq = [
    [L3(`Можно ли заказать авто из США, если я живу ${city ? "в " + (slug === "ribnita" ? "Рыбнице" : slug === "tiraspol" ? "Тирасполе" : "Бендерах") + " (ПМР)" : "в ПМР (Приднестровье)"}?`, `Pot comanda o mașină din SUA dacă locuiesc ${city ? city.in[1].replace("la ", "în ") : "în Transnistria"}?`, `Can I order a car from the USA if I live in ${where}?`),
     L3("Да. Растаможка и регистрация проходят в Молдове, на молдавские номера. Подбор лота, торги, доставку и документы мы берём на себя.", "Da. Vămuirea și înmatricularea se fac în Moldova, cu numere moldovenești. Ne ocupăm de alegerea lotului, licitație, transport și documente.", "Yes. Customs and registration are done in Moldova, on Moldovan plates. We handle lot selection, bidding, shipping and paperwork.")],
    [L3("Где растаможивается машина и какие будут номера?", "Unde se vămuiește mașina și ce numere va avea?", "Where is the car cleared and what plates will it get?"),
     L3("Растаможка — в Молдове, номера — молдавские.", "Vămuirea se face în Moldova, numerele sunt moldovenești.", "Customs are cleared in Moldova and the plates are Moldovan.")],
    [L3(`Довезёте ли вы машину ${city ? city.in[0] : "в ПМР"}?`, `Livrați mașina ${city ? city.in[1] : "în Transnistria"}?`, `Do you deliver the car ${city ? city.in[2] : "to Transnistria"}?`),
     L3(`Да, готовую машину довозим${city ? ` ${city.in[0]} (около ${city.km} км от Кишинёва)` : " в Тирасполь, Бендеры, Рыбницу и другие города"} — ${city ? `${feeUsd} из Кишинёва` : "Тирасполь и Бендеры — $120, Рыбница — $150"}. Можно и забрать машину в Кишинёве.`, `Da, livrăm mașina gata${city ? ` ${city.in[1]} (la aproximativ ${city.km} km de Chișinău)` : " la Tiraspol, Bender, Rîbnița și în alte orașe"} — ${city ? `${feeUsd} din Chișinău` : "Tiraspol și Bender — 120 $, Rîbnița — 150 $"}. Puteți ridica mașina și din Chișinău.`, `Yes, we deliver the finished car${city ? ` ${city.in[2]} (about ${city.km} km from Chișinău)` : " to Tiraspol, Bender, Rybnitsa and other cities"} — ${city ? `${feeUsd} from Chișinău` : "Tiraspol and Bender $120, Rybnitsa $150"}. You can also pick the car up in Chișinău.`)],
    [L3("Сколько стоит авто из США под ключ?", "Cât costă o mașină din SUA la cheie?", "How much does a car from the USA cost turnkey?"),
     L3("Цена складывается из лота, сборов аукциона, доставки по США и морем, растаможки в Молдове и нашей комиссии. Примеры — в таблице выше, точную цену под вашу машину покажет калькулятор.", "Prețul se compune din lot, comisioanele licitației, transportul în SUA și pe mare, vămuirea în Moldova și comisionul nostru. Exemple în tabelul de mai sus; prețul exact pentru mașina dvs. îl arată calculatorul.", "The price is the lot, auction fees, US and ocean transport, customs in Moldova and our fee. See the examples in the table; the calculator shows the exact price for your car.")],
    [L3("С каких аукционов вы покупаете?", "De la ce licitații cumpărați?", "Which auctions do you buy from?"),
     L3("Copart и IAAI (США и Канада), дилерские аукционы Канады и Кореи, а также европейские дилерские площадки. Каталог доступен на сайте.", "Copart și IAAI (SUA și Canada), licitații de dealeri din Canada și Coreea, precum și platforme europene. Catalogul este disponibil pe site.", "Copart and IAAI (USA and Canada), dealer auctions in Canada and Korea, and European dealer platforms. The catalog is available on the site.")]
  ];
  const others = SLUGS.filter(s => s !== slug).map(s => `<a href="/pmr/${s}${langQs}">${escHtml(CITIES[s].name[li])}</a>`).join(" · ");
  const h1 = city ? L3(`Авто из США и Канады ${city.in[0]}`, `Mașini din SUA și Canada ${city.in[1]}`, `Cars from the USA and Canada ${city.in[2]}`) : L3("Авто из США, Канады и Кореи в ПМР", "Mașini din SUA, Canada și Coreea în Transnistria", "Cars from the USA, Canada and Korea to Transnistria");
  const lead = L3(`Apex Auto — Кишинёв, в автомобильном бизнесе с 2016 года. Покупаем машины на аукционах Copart и IAAI, ведём сделку от ставки до выдачи и привозим клиентам из ${city ? genitive[slug] + " (ПМР)" : "ПМР (Приднестровья)"}: растаможка и молдавские номера — в Молдове, готовую машину довозим ${city ? city.in[0] : "в Тирасполь, Бендеры, Рыбницу"} за отдельную плату.`,
    `Apex Auto — Chișinău, în afacerea auto din 2016. Cumpărăm mașini la licitațiile Copart și IAAI, conducem tranzacția de la ofertă până la predare și aducem mașini clienților din ${city ? city.name[1] : "Transnistria"}: vămuirea și numerele moldovenești — în Moldova, mașina gata o livrăm ${city ? city.in[1] : "la Tiraspol, Bender, Rîbnița"} contra cost.`,
    `Apex Auto is based in Chișinău and has been in the car business since 2016. We buy cars at Copart and IAAI auctions, run the deal from bid to handover and bring cars to customers in ${city ? city.name[2] : "Transnistria"}: customs and Moldovan plates are done in Moldova, and we deliver the finished car ${city ? city.in[2] : "to Tiraspol, Bender, Rybnitsa"} for an extra fee.`);
  const body = `${crumbs}<h1>${escHtml(h1)}</h1>
    <p class="vhLeadV1">${escHtml(lead)}</p>
    ${cta}
    <h2 style="margin:22px 0 6px">${escHtml(L3("Сколько стоит под ключ", "Cât costă la cheie", "Turnkey price examples"))}</h2>
    <p style="margin:0 0 6px;font-size:13px;color:var(--aMuted,#6b7280)">${escHtml(L3(`Пример: седан 2021 г., 2.0 бензин, Copart, Техас → Кишинёв (растаможка в Молдове включена). ${city ? `Довоз из Кишинёва ${city.in[0]} — ${feeUsd}, он добавлен в третью колонку.` : "Довоз в ПМР — отдельно (цены ниже)."}`, `Exemplu: sedan 2021, 2.0 benzină, Copart, Texas → Chișinău (vămuirea în Moldova inclusă). ${city ? `Livrarea ${city.in[1]} din Chișinău — ${feeUsd}, adăugată în a treia coloană.` : "Livrarea în Transnistria — separat (prețuri mai jos)."}`, `Example: 2021 sedan, 2.0 petrol, Copart, Texas → Chișinău (customs in Moldova included). ${city ? `Delivery ${city.in[2]} from Chișinău is ${feeUsd}, added in the third column.` : "Delivery to Transnistria is extra (prices below)."}`))}</p>
    <div style="overflow-x:auto"><table class="vhTableV1">${th(L3("Цена лота", "Preț lot", "Lot price"), L3("Под ключ в Кишинёве", "La cheie în Chișinău", "Turnkey in Chișinău"), ...(city ? [L3(`Под ключ ${city.in[0]}`, `La cheie ${city.in[1]}`, `Turnkey ${city.in[2]}`)] : []))}<tbody>${rows}</tbody></table></div>
    <h2 style="margin:22px 0 6px">${escHtml(L3("Довоз готовой машины из Кишинёва", "Livrarea mașinii gata din Chișinău", "Delivery of the finished car from Chișinău"))}</h2>
    <div style="overflow-x:auto"><table class="vhTableV1">${th(L3("Город", "Oraș", "City"), L3("От Кишинёва", "De la Chișinău", "From Chișinău"), L3("Стоимость", "Preț", "Price"))}<tbody>${feeRows}</tbody></table></div>
    <h2 style="margin:24px 0 6px">${escHtml(L3("Как это работает", "Cum funcționează", "How it works"))}</h2>
    <ol style="margin:0 0 6px 18px;line-height:1.7">${steps.map(t => `<li>${escHtml(t)}</li>`).join("")}</ol>
    ${cta}
    ${faqHtml(faq)}
    <p style="margin-top:18px;font-size:13.5px"><b>${escHtml(city ? L3("Другие города:", "Alte orașe:", "Other cities:") : L3("Города:", "Orașe:", "Cities:"))}</b> ${city ? `<a href="/pmr${langQs}">${escHtml(PMR)}</a> · ` : ""}${others}</p>`;
  const service = {"@context":"https://schema.org", "@type":"Service", name:h1, serviceType:L3("Доставка автомобилей из США, Канады и Кореи", "Livrare mașini din SUA, Canada și Coreea", "Car delivery from the USA, Canada and Korea"),
    provider:{"@type":"LocalBusiness", name:"Apex Auto", url:"https://apexauto.md", telephone:"+37368832032", address:{"@type":"PostalAddress", streetAddress:"Strada Bucovinei 9F", addressLocality:"Chișinău", addressCountry:"MD"}},
    areaServed: city ? [{"@type":"City", name:city.name[2]}] : [{"@type":"AdministrativeArea", name:"Transnistria", alternateName:["ПМР","Приднестровье"]}, ...SLUGS.map(s => ({"@type":"City", name:CITIES[s].name[2]}))]};
  send(200, {lang, title, description:descFinal, canonical, alts, ogImage, body, ld:[crumbLd, faqLd(faq), service]});
};
module.exports.SLUGS = SLUGS;
