const fs = require("fs");
const path = require("path");
const calc = require("../calc-core.js");
const {LOCATIONS} = require("../locations.js");

// Страницы «Авто из США в <страну>» (24.12.2026, Федор: «страницы импорта для разных стран»): /import и /import/<страна>.
// Только страны, для которых у нас есть порт с ценой моря (calc-core.js DEST_PORTS): Румыния, Германия, Литва, Нидерланды, Грузия.
// Все цифры считает тот же calc-core, что и калькулятор сайта (пример: седан с Copart в Техасе → порт Хьюстон), поэтому не расходятся с ним.
// Налоги регистрации страны (CO₂/BPM/акциз) не упоминаем нигде — правило Федора. Шаблон — vin.html (как у /makes).
const escAttr = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escHtml = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeJson = o => JSON.stringify(o).replace(/</g, "\\u003c");
const num = n => Math.round(Number(n) || 0).toLocaleString("en-US").replace(/,/g, " ");
const usd = n => "$" + num(n);

const COUNTRIES = {
  // via — машина идёт морем в порт ports[0] (решение Федора 24.12.2026: Румыния — через Роттердам, Польша — через Клайпеду; Канада → Констанца не имеет смысла: только целый контейнер),
  // растаможка — по ставкам страны клиента (customs): НДС страны, брокер — порта.
  romania:     {iso:"RO", ports:["rotterdam"], via:true, customs:{country:"RO", name:"Румыния", vat:21}, name:["Румыния", "România", "Romania"], in:["в Румынию", "în România", "to Romania"]},
  poland:      {iso:"PL", ports:["klaipeda"], via:true, customs:{country:"PL", name:"Польша", vat:23}, name:["Польша", "Polonia", "Poland"], in:["в Польшу", "în Polonia", "to Poland"]},
  germany:     {iso:"DE", ports:["bremerhaven"],            name:["Германия", "Germania", "Germany"], in:["в Германию", "în Germania", "to Germany"]},
  lithuania:   {iso:"LT", ports:["klaipeda"],               name:["Литва", "Lituania", "Lithuania"], in:["в Литву", "în Lituania", "to Lithuania"]},
  netherlands: {iso:"NL", ports:["rotterdam"],              name:["Нидерланды", "Țările de Jos", "Netherlands"], in:["в Нидерланды", "în Țările de Jos", "to the Netherlands"]},
  georgia:     {iso:"GE", ports:["poti"],                   name:["Грузия", "Georgia", "Georgia"], in:["в Грузию", "în Georgia", "to Georgia"]}
};
const PORT_NAME = {
  klaipeda:["Клайпеда", "Klaipeda", "Klaipeda"], bremerhaven:["Бремерхафен", "Bremerhaven", "Bremerhaven"], rotterdam:["Роттердам", "Rotterdam", "Rotterdam"],
  constanta:["Констанца", "Constanța", "Constanța"], poti:["Поти", "Poti", "Poti"]
};
const SLUGS = Object.keys(COUNTRIES);
const SAMPLE_LOTS = [6000, 10000, 15000];
const sampleLoc = LOCATIONS.find(l => /ABILENE, TX/i.test(l.location) && /copart/i.test(l.auction)) || {autoPort:"houston", landPrice:490};

function sample(port, lotPrice, customs){
  const r = calc.computePort({lotPrice, auction:"copart", vehicleType:"sedan", fuel:"gasoline", location:sampleLoc, dest:port, usdMdl:0.86, eurMdl:1, customsRule:customs});
  const cu = r.customs;
  return {lot:lotPrice, toPort:r.totalUsd, customs:cu ? cu.totalUsd : null, total:r.totalWithCustomsUsd, cu};
}

function render(html, {lang, title, description, canonical, alts, ogImage, body, robots, ld}){
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${escHtml(title)}</title>`)
    .replace(/<html lang="[a-z-]*"/, `<html lang="${lang}"`)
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
  const li = lang === "ro" ? 1 : lang === "en" ? 2 : 0;
  const L3 = (ru, ro, en) => li === 1 ? ro : li === 2 ? en : ru;
  const slug = String(req.query.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
  const langQs = lang === "ru" ? "" : `?lang=${lang}`;
  const base = `https://apexauto.md/import${slug ? "/" + slug : ""}`;
  const canonical = lang === "ru" ? base : `${base}?lang=${lang}`;
  const alts = `\n  <link rel="alternate" hreflang="ru" href="${base}">\n  <link rel="alternate" hreflang="ro" href="${base}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${base}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${base}">`;
  const ogImage = `https://apexauto.md/assets/og/${lang === "ru" ? "auctions.jpg" : lang === "ro" ? "auctions-ro.jpg" : "auctions-en.jpg"}`;
  const send = (status, payload, cache) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", cache || "public, s-maxage=21600, max-age=300, stale-while-revalidate=86400");
    res.status(status).send(render(html, payload));
  };
  if(slug && !COUNTRIES[slug]){ send(404, {lang, title:"404 | Apex Auto", description:"", canonical, alts:"", ogImage, body:"", robots:"noindex"}, "public, s-maxage=300, max-age=60"); return; }

  const crumbs = cur => `<nav class="auctionCrumbsV1" aria-label="breadcrumb"><span class="crumbRootV1"><a href="/">${L3("Главная", "Acasă", "Home")}</a> / ${cur ? `<a href="/import${langQs}">${L3("Доставка по миру", "Livrare în lume", "Delivery abroad")}</a> / ${escHtml(cur)}` : escHtml(L3("Доставка по миру", "Livrare în lume", "Delivery abroad"))}</span></nav>`;
  const crumbLd = cur => ({"@context":"https://schema.org", "@type":"BreadcrumbList", itemListElement:[
    {"@type":"ListItem", position:1, name:L3("Главная", "Acasă", "Home"), item:"https://apexauto.md/"},
    {"@type":"ListItem", position:2, name:L3("Доставка по миру", "Livrare în lume", "Delivery abroad"), item:"https://apexauto.md/import"},
    ...(cur ? [{"@type":"ListItem", position:3, name:cur, item:canonical}] : [])]});
  const th = (...cols) => `<thead><tr>${cols.map(c => `<th>${escHtml(c)}</th>`).join("")}</tr></thead>`;
  const faqHtml = faq => `<section class="vhFaqV1"><h2>${escHtml(L3("Частые вопросы", "Întrebări frecvente", "FAQ"))}</h2>${faq.map(f => `<details><summary>${escHtml(f[0])}</summary><p>${escHtml(f[1])}</p></details>`).join("")}</section>`;
  const faqLd = faq => ({"@context":"https://schema.org", "@type":"FAQPage", mainEntity:faq.map(f => ({"@type":"Question", name:f[0], acceptedAnswer:{"@type":"Answer", text:f[1]}}))});
  const cta = (port) => `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 8px">
      <a class="dbBtnPrimary" href="/?dest=${port}${langQs ? "&" + langQs.slice(1) : ""}#calculator">${escHtml(L3("Рассчитать мою машину", "Calculează mașina mea", "Calculate my car"))} →</a>
      <a class="dbBtnPrimary" href="/auctions${langQs}" style="background:#14181f">${escHtml(L3("Каталог аукционов", "Catalog licitații", "Auction catalog"))}</a>
      <a class="dbBtnPrimary" href="https://t.me/fedukusa" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">${escHtml(L3("Написать в Telegram", "Scrie pe Telegram", "Message on Telegram"))}</a>
      <a class="dbBtnPrimary" href="https://wa.me/37368832032" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">WhatsApp</a></div>`;

  // ---------- индекс /import ----------
  if(!slug){
    const title = L3("Доставка авто из США в Европу и Грузию: Румыния, Германия, Литва, Нидерланды | Apex Auto", "Livrare auto din SUA în Europa și Georgia: România, Germania, Lituania, Țările de Jos | Apex Auto", "Car shipping from the USA to Europe and Georgia: Romania, Germany, Lithuania, Netherlands | Apex Auto");
    const description = L3("Покупаем авто на Copart и IAAI и доставляем в порты Европы и Грузии. Примеры цены до порта и оценка растаможки по каждой стране.", "Cumpărăm mașini la Copart și IAAI și le livrăm în porturi din Europa și Georgia. Exemple de preț până în port și estimarea vămuirii pentru fiecare țară.", "We buy cars at Copart and IAAI and ship them to ports in Europe and Georgia. Sample prices to the port and customs estimates for each country.");
    const rows = SLUGS.map(s => { const c = COUNTRIES[s], p = c.ports[0], x = sample(p, 10000, c.customs);
      return `<tr><td><a href="/import/${s}${langQs}">${escHtml(c.name[li])}</a></td><td>${escHtml(c.ports.map(k => PORT_NAME[k][li]).join(", "))}</td><td>${usd(x.total)}</td></tr>`; }).join("");
    const body = `${crumbs("")}<h1>${escHtml(L3("Доставка авто из США в Европу и Грузию", "Livrare auto din SUA în Europa și Georgia", "Car shipping from the USA to Europe and Georgia"))}</h1>
      <p class="vhLeadV1">${escHtml(L3("Apex Auto — из Молдовы: покупаем машины на Copart и IAAI под ключ. Для клиентов из других стран довозим автомобиль до порта назначения и показываем ориентир по растаможке. Выберите страну.", "Apex Auto — din Moldova: cumpărăm mașini la Copart și IAAI la cheie. Pentru clienții din alte țări livrăm mașina până în portul de destinație și arătăm o estimare a vămuirii. Alegeți țara.", "Apex Auto is based in Moldova: we buy cars at Copart and IAAI turnkey. For customers in other countries we deliver the car to the destination port and show a customs estimate. Choose your country."))}</p>
      <table class="vhTableV1">${th(L3("Страна", "Țara", "Country"), L3("Порт", "Port", "Port"), L3("Пример: лот $10 000, итого с растаможкой", "Exemplu: lot 10 000 $, total cu vămuire", "Example: $10,000 lot, total incl. customs"))}<tbody>${rows}</tbody></table>
      <p style="margin-top:14px;font-size:12.5px;color:var(--aMuted,#6b7280)">${escHtml(L3("Пример: седан, Copart, Техас → порт Хьюстон. Ориентир, точная сумма зависит от машины и подтверждается перед торгами.", "Exemplu: sedan, Copart, Texas → portul Houston. Orientativ; suma exactă depinde de mașină și se confirmă înainte de licitație.", "Example: sedan, Copart, Texas → Houston port. Indicative only; the exact amount depends on the car and is confirmed before bidding."))}</p>
      ${cta("rotterdam")}`;
    send(200, {lang, title, description, canonical, alts, ogImage, body, ld:[crumbLd("")]});
    return;
  }

  // ---------- страница страны ----------
  const c = COUNTRIES[slug], name = c.name[li], inn = c.in[li];
  const mainPort = c.ports[0];
  const portsTxt = c.ports.map(k => PORT_NAME[k][li]).join(L3(" и ", " și ", " and "));
  const title = L3(`Авто из США ${inn}: цена до порта ${PORT_NAME[mainPort][li]} и растаможка | Apex Auto`, `Mașini din SUA ${inn}: preț până în portul ${PORT_NAME[mainPort][li]} și vămuire | Apex Auto`, `Cars from the USA ${inn}: price to ${PORT_NAME[mainPort][li]} port and customs | Apex Auto`);
  const description = L3(`Покупка на Copart и IAAI и доставка ${inn}: примеры итоговой цены до порта (${portsTxt}) и оценка растаможки. Расчёт под вашу машину — в калькуляторе.`, `Cumpărare la Copart și IAAI și livrare ${inn}: exemple de preț final până în port (${portsTxt}) și estimarea vămuirii. Calculul pentru mașina dvs. — în calculator.`, `Buying at Copart and IAAI and delivery ${inn}: sample prices to the port (${portsTxt}) and a customs estimate. Calculate your own car in the calculator.`);

  const portBlocks = c.ports.map(port => {
    const xs = SAMPLE_LOTS.map(l => sample(port, l, c.customs)), first = xs[0], hasCu = !!first.cu, pn = PORT_NAME[port][li];
    const rows = xs.map(x => `<tr><td>${usd(x.lot)}</td><td>${usd(x.toPort)}</td>${hasCu ? `<td>${usd(x.customs)}</td><td><b>${usd(x.total)}</b></td>` : ""}</tr>`).join("");
    const head = hasCu
      ? th(L3("Цена лота", "Preț lot", "Lot price"), L3("До порта", "Până în port", "To the port"), L3("Растаможка (оценка)", "Vămuire (estimare)", "Customs (estimate)"), L3("Итого", "Total", "Total"))
      : th(L3("Цена лота", "Preț lot", "Lot price"), L3("До порта (всё включено)", "Până în port (tot inclus)", "To the port (all included)"));
    const cu = first.cu;
    const cuNote = cu ? `<p style="margin:10px 0 0;font-size:13.5px;color:var(--aMuted,#6b7280)">${escHtml(L3(
      `Растаможка (ориентир): пошлина ${cu.dutyPct}% от таможенной стоимости (пикапы — 22%), НДС ${cu.vatPct}% (${cu.countryName}), портовые сборы и брокер ≈ ${cu.brokerEur} €. Таможенная стоимость = лот + сборы аукциона + доставка по США + море. Точный расчёт подтверждает брокер.`,
      `Vămuire (orientativ): taxă vamală ${cu.dutyPct}% din valoarea în vamă (pickup — 22%), TVA ${cu.vatPct}%, taxe portuare și broker ≈ ${cu.brokerEur} €. Valoarea în vamă = lot + comisioane licitație + transport în SUA + transport maritim. Calculul exact îl confirmă brokerul.`,
      `Customs (indicative): ${cu.dutyPct}% duty on the customs value (pickups 22%), ${cu.vatPct}% VAT, port fees and broker ≈ €${cu.brokerEur}. Customs value = lot + auction fees + US inland + ocean freight. The exact amount is confirmed by the broker.`))}</p>`
      : `<p style="margin:10px 0 0;font-size:13.5px;color:var(--aMuted,#6b7280)">${escHtml(L3("Растаможку в Грузии считаем отдельно под конкретную машину — напишите, подскажем.", "Vămuirea în Georgia o calculăm separat pentru fiecare mașină — scrieți-ne.", "Customs in Georgia are calculated separately for each car — message us."))}</p>`;
    return `<h2 style="margin:22px 0 6px">${escHtml(L3("Порт", "Portul", "Port"))} ${escHtml(pn)}</h2>
      <div style="overflow-x:auto"><table class="vhTableV1">${head}<tbody>${rows}</tbody></table></div>${cuNote}`;
  }).join("");

  const incl = [
    L3("цена лота и сбор аукциона (Copart или IAAI)", "prețul lotului și comisionul licitației (Copart sau IAAI)", "lot price and auction fee (Copart or IAAI)"),
    L3("доставка по США до порта отправки", "transport în SUA până în portul de plecare", "US inland transport to the departure port"),
    L3("морская перевозка в контейнере до порта назначения", "transport maritim în container până în portul de destinație", "ocean freight in a container to the destination port"),
    L3("страховка груза и комиссия Apex Auto", "asigurarea mărfii și comisionul Apex Auto", "cargo insurance and the Apex Auto fee")
  ];
  const portList = c.ports.map(k => PORT_NAME[k][li]).join(", ");
  const faq = [
    [L3(`Сколько стоит привезти авто из США ${inn}?`, `Cât costă să aduci o mașină din SUA ${inn}?`, `How much does it cost to ship a car from the USA ${inn}?`),
     L3(`Цена складывается из лота, сбора аукциона, доставки по США, морской перевозки и нашей комиссии, плюс растаможка в порту назначения. Примеры выше посчитаны по тем же формулам, что и калькулятор на сайте — для вашей машины точную сумму покажет калькулятор или мы в Telegram.`, `Prețul se compune din lot, comisionul licitației, transportul în SUA, transportul maritim și comisionul nostru, plus vămuirea în portul de destinație. Exemplele de mai sus sunt calculate cu aceleași formule ca și calculatorul de pe site — pentru mașina dvs. suma exactă o arată calculatorul sau noi pe Telegram.`, `The price is the lot, the auction fee, US inland transport, ocean freight and our fee, plus customs at the destination port. The examples above use the same formulas as the site calculator — for your car the calculator, or we on Telegram, will give the exact amount.`)],
    [L3("В какой порт вы доставляете?", "În ce port livrați?", "Which port do you deliver to?"),
     L3(`${c.via ? "Считаем через " : "Для этой страны: "}${portList}. Из США машины идут контейнером (по 4 авто), порт отправки зависит от штата аукциона.`, `${c.via ? "Calculăm prin " : "Pentru această țară: "}${portList}. Din SUA mașinile merg în container (4 mașini), portul de plecare depinde de statul licitației.`, `${c.via ? "We calculate via " : "For this country: "}${portList}. From the USA cars travel in a container (4 cars), the departure port depends on the auction state.`)],
    [L3("Можно ли привезти авто из Канады?", "Se pot aduce mașini din Canada?", "Can you ship a car from Canada?"),
     L3("Да, для портов с ценой из Канады калькулятор на странице лота показывает расчёт — выберите порт в поле «Куда доставить».", "Da, pentru porturile cu preț din Canada calculatorul de pe pagina lotului arată calculul — alegeți portul în câmpul „Unde livrăm”.", "Yes — for ports with a Canada price the calculator on the lot page shows the estimate; choose the port in the “Deliver to” field.")],
    [L3("Кто оформляет растаможку?", "Cine face vămuirea?", "Who handles customs?"),
     L3("Растаможку в порту назначения делает таможенный брокер. Мы показываем ориентир заранее и уточняем итоговую сумму перед отправкой.", "Vămuirea în portul de destinație o face un broker vamal. Arătăm din timp o estimare și confirmăm suma finală înainte de expediere.", "A customs broker clears the car at the destination port. We show an estimate up front and confirm the final amount before shipping.")]
  ];
  const others = SLUGS.filter(s => s !== slug).map(s => `<a href="/import/${s}${langQs}">${escHtml(COUNTRIES[s].name[li])}</a>`).join(" · ");
  const body = `${crumbs(name)}<h1>${escHtml(L3(`Авто из США ${inn}`, `Mașini din SUA ${inn}`, `Cars from the USA ${inn}`))}</h1>
    <p class="vhLeadV1">${escHtml(L3(`Покупаем автомобили на аукционах Copart и IAAI и доставляем ${inn}: до порта (${portsTxt}) с понятной ценой и оценкой растаможки. Ниже — примеры итоговой стоимости, дальше — расчёт под вашу машину.`, `Cumpărăm mașini la licitațiile Copart și IAAI și le livrăm ${inn}: până în port (${portsTxt}) cu preț clar și estimarea vămuirii. Mai jos — exemple de cost final, apoi calculul pentru mașina dvs.`, `We buy cars at Copart and IAAI auctions and deliver them ${inn}: to the port (${portsTxt}) with a clear price and a customs estimate. Below are sample totals, then a calculation for your own car.`))}</p>
    ${c.via ? `<p style="margin:0 0 10px;font-size:14.5px;line-height:1.55;padding:12px 14px;border:1px solid #dde2ea;border-radius:12px;background:#f2f4f8;color:#2b3340">${escHtml(L3(
      `Считаем доставку через порт ${PORT_NAME[mainPort][li]}: машина идёт контейнером в ${PORT_NAME[mainPort][li]}, растаможка — по ставкам страны назначения. Дальше до вашего города — наземная доставка, её стоимость уточним под ваш город.`,
      `Calculăm livrarea prin portul ${PORT_NAME[mainPort][li]}: mașina merge în container până în ${PORT_NAME[mainPort][li]}, vămuirea se face la tarifele țării de destinație. Apoi până în orașul dvs. — transport terestru, al cărui cost îl stabilim pentru orașul dvs.`,
      `We calculate delivery via the port of ${PORT_NAME[mainPort][li]}: the car goes by container to ${PORT_NAME[mainPort][li]}, customs follow the rates of the destination country. From there to your city it is inland transport, which we quote for your city.`))}</p>` : ""}
    ${cta(mainPort)}
    <p style="margin:0 0 4px;font-size:13px;color:var(--aMuted,#6b7280)">${escHtml(L3("Пример: седан, Copart, Техас → порт Хьюстон → порт назначения. Курс ориентировочный.", "Exemplu: sedan, Copart, Texas → portul Houston → portul de destinație. Curs orientativ.", "Example: sedan, Copart, Texas → Houston port → destination port. Exchange rate is indicative."))}</p>
    ${portBlocks}
    <h2 style="margin:24px 0 6px">${escHtml(L3("Что входит в цену до порта", "Ce include prețul până în port", "What the price to the port includes"))}</h2>
    <ul style="margin:0 0 6px 18px;line-height:1.7">${incl.map(t => `<li>${escHtml(t)}</li>`).join("")}</ul>
    <h2 style="margin:24px 0 6px">${escHtml(L3("Как это работает", "Cum funcționează", "How it works"))}</h2>
    <ol style="margin:0 0 6px 18px;line-height:1.7"><li>${escHtml(L3("Выбираете лот в каталоге или присылаете ссылку на Copart/IAAI.", "Alegeți un lot din catalog sau trimiteți linkul Copart/IAAI.", "Pick a lot in the catalog or send a Copart/IAAI link."))}</li><li>${escHtml(L3("Считаем цену до порта и растаможку — вы видите итог до торгов.", "Calculăm prețul până în port și vămuirea — vedeți totalul înainte de licitație.", "We calculate the price to the port and customs — you see the total before bidding."))}</li><li>${escHtml(L3("Делаем ставку, выкупаем и отправляем машину контейнером.", "Facem oferta, răscumpărăm și expediem mașina în container.", "We bid, buy and ship the car in a container."))}</li><li>${escHtml(L3("Машина приходит в порт назначения, брокер оформляет растаможку.", "Mașina ajunge în portul de destinație, brokerul face vămuirea.", "The car arrives at the destination port and the broker clears customs."))}</li></ol>
    ${cta(mainPort)}
    ${faqHtml(faq)}
    <p style="margin-top:18px;font-size:13.5px"><b>${escHtml(L3("Другие страны:", "Alte țări:", "Other countries:"))}</b> ${others}</p>`;
  send(200, {lang, title, description, canonical, alts, ogImage, body, ld:[crumbLd(name), faqLd(faq)]});
};

module.exports.SLUGS = SLUGS;
