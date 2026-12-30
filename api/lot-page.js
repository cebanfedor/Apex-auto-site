const fs = require("fs");
const path = require("path");
const {lotSlug, parseLotSlug} = require("../server/slug");
const ogLot = require("../server/og-lot");
const {lotJsonLd} = require("../server/lot-jsonld");

// SSR-обёртка страницы лота: OG-теги для шаринга + данные лота, вшитые
// в HTML (window.__ssrLot) — фронт рендерит мгновенно, без второго запроса.
// Данные берём через СВОЙ /api/auctions (общий CDN/Supabase-кеш и полная
// нормализация), а не напрямую из auctionsapi: при прогретом кеше это
// миллисекунды. Ждём не дольше 4с — иначе отдаём HTML без данных, и фронт
// подгрузит их сам, как раньше.
const SSR_FETCH_MS = 4000;

async function fetchOwnDetail(req, auction, lotId){
  const {selfOrigin} = require("../server/origin");
  const url = `${selfOrigin(req)}/api/auctions?action=detail&auction=${encodeURIComponent(auction)}&lot=${encodeURIComponent(lotId)}&db=1`;   // fresh: без устаревшего кэша detail (превью/SEO у проданного лота)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SSR_FETCH_MS);
  try{
    const r = await fetch(url, {headers:{accept:"application/json", ...(process.env.CRON_SECRET ? {"x-internal":process.env.CRON_SECRET} : {})}, signal:controller.signal});
    const payload = await r.json().catch(() => null);
    // 404 от своего API = лота нет ни в фиде, ни в архиве (не таймаут и не сбой).
    if(r.status === 404) return {lot:null, notFound:true};
    return {lot:r.ok && payload && payload.ok !== false ? payload.lot : null, notFound:false};
  }finally{ clearTimeout(timer); }
}

function escapeAttr(str){
  return String(str || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeHtml(str){
  return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// 30.09.2026 (SEO/AEO-аудит): раньше страница лота отдавала JS-краулеру только meta-теги + JSON-LD —
// сам факт-текст (VIN/пробег/состояние/локация/цена) собирался ЦЕЛИКОМ на клиенте (renderDetail в
// auctions.js), поэтому не-JS краулер (большинство AEO-ботов — GPTBot/PerplexityBot и т.п. — HTML не
// рендерят) видел пустую страницу с общим заголовком каталога. Кладём краткий факт-блок ПРЯМО в
// #auctionDetail (он у страницы и так `hidden` — реальный браузер тут же перезапишет innerHTML тем же
// JS, как и раньше, визуально ничего не меняется), используя ту же facts()/description(), что уже
// питают og:description — числа гарантированно совпадают, ничего не придумываем заново.
function factsBlock(lot, title, description, lang){
  const f = ogLot.facts(lot, lang);
  const t = f.t;
  const vin = /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(lot.vin || "")) ? String(lot.vin).toUpperCase() : "";
  const rows = [
    vin && `<li>VIN: ${escapeHtml(vin)}</li>`,
    `<li>${escapeHtml(t.lot)}: ${escapeHtml(String(lot.auction || "").toUpperCase())} ${escapeHtml(String(lot.lot || ""))}</li>`,
    f.odo && `<li>${escapeHtml(t.odo)}: ${escapeHtml(f.odo)}</li>`,
    f.cond && `<li>${escapeHtml(t.cond)}: ${escapeHtml(f.cond)}</li>`,
    f.loc && `<li>${escapeHtml(t.loc)}: ${escapeHtml(f.loc)}</li>`,
    f.dateShort && `<li>${escapeHtml(t.date)}: ${escapeHtml(f.dateShort)}</li>`,
    f.price && `<li>${escapeHtml(f.priceLabel)}: ${escapeHtml(f.price)}</li>`
  ].filter(Boolean).join("");
  return `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p><ul>${rows}</ul><p><a href="/auctions">Каталог аукционов Copart и IAAI — Apex Auto</a></p>`;
}

module.exports = async function(req, res){
  const slug = String(req.query.slug || "").replace(/[^a-zA-Z0-9_-]/g, "");

  // Языковые версии для поиска: ?lang=ro|en — свой title/description, <html lang>, каноникал на
  // себя и hreflang-связки. Без этого Google видел только русскую версию (язык переключался
  // скриптом уже в браузере), и румыноязычные запросы шли мимо.
  const langQ = String(req.query.lang || "").toLowerCase();
  const lang = langQ.startsWith("ro") ? "ro" : langQ.startsWith("en") ? "en" : "ru";
  // 22.12.2026 (Федор: «по VIN из Google человек должен попадать на такую же страницу машины, как из каталога»):
  // /vin/<VIN> отдаёт ТУ ЖЕ страницу лота (api/vin-page.js вызывает этот обработчик с req.vinMode), но под своим адресом.
  const vinMode = req.vinMode ? String(req.vinMode).replace(/[^A-Z0-9]/gi, "").toUpperCase() : "";
  const baseUrl = vinMode ? `https://apexauto.md/vin/${vinMode}` : `https://apexauto.md/auctions/${slug}`;
  const ogUrl = lang === "ru" ? baseUrl : `${baseUrl}?lang=${lang}`;
  const TXT = {
    ru:{t:"Аукционы Copart и IAAI — каталог авто из США | Apex Auto",
        d:"Каталог авто с аукционов Copart и IAAI: поиск по VIN и лоту, фильтры, фото, страница лота и заявка. Расчёт под ключ до Кишинёва от Apex Auto.",
        tail:"Доставка под ключ до Кишинёва от Apex Auto.", lot:"лот"},
    ro:{t:"Licitații Copart și IAAI — catalog auto din SUA | Apex Auto",
        d:"Catalog de mașini de la licitațiile Copart și IAAI: căutare după VIN și lot, filtre, fotografii, pagina lotului și cerere. Calcul la cheie până la Chișinău de la Apex Auto.",
        tail:"Livrare la cheie până la Chișinău de la Apex Auto.", lot:"lot"},
    en:{t:"Copart and IAAI auctions — cars from the USA | Apex Auto",
        d:"Catalog of cars from Copart and IAAI auctions: search by VIN and lot, filters, photos, lot page and request. Turnkey estimate to Chișinău by Apex Auto.",
        tail:"Turnkey delivery to Chișinău by Apex Auto.", lot:"lot"}
  }[lang];
  let ogTitle = TXT.t;
  let ogDesc = TXT.d;
  // Запасная картинка (лот не нашёлся/не успел загрузиться) — брендовая карточка каталога,
  // не случайная машина (Федор 27.09.2026: одно и то же авто на разных лотах — плохо смотрится).
  const OG_FALLBACK = {ru:"auctions.jpg", ro:"auctions-ro.jpg", en:"auctions-en.jpg"};
  let ogImage = `https://apexauto.md/assets/og/${OG_FALLBACK[lang]}`;
  let ogHasCard = false;

  const parsed = parseLotSlug(slug);
  const match = parsed ? [null, parsed.auction, parsed.lot] : null;
  let lot = null;
  let notFound = false;
  let debugError = null;
  let plainTitle = "";
  if(match){
    try{
      const got = await fetchOwnDetail(req, match[1].toLowerCase(), match[2]);
      lot = got.lot; notFound = got.notFound;
      if(lot && lot.title){
        plainTitle = [lot.year, lot.make, lot.model].filter(Boolean).join(" ") || lot.title;
        ogTitle = `${plainTitle} — ${match[1].toUpperCase()} ${TXT.lot} ${match[2]} | Apex Auto`;
        // 14.12.2026 (SEO): у проданного лота в title — цена продажи («… — продан $39 500, COPART лот …»): по запросу про конкретную машину/VIN это
        // главное, что хочет увидеть человек, и повод кликнуть. Не проданным лотам title не меняем (цена там меняется ставками).
        try{
          const f0 = ogLot.facts(lot, lang);
          if(f0.sold && f0.price) ogTitle = `${plainTitle} — ${f0.t.sold} ${f0.price}, ${match[1].toUpperCase()} ${TXT.lot} ${match[2]} | Apex Auto`;
        }catch(_){}
        if(vinMode){
          // как у прежней VIN-страницы: VIN в начале, а для проданной — цена продажи
          let sp = "";
          try{ const f1 = ogLot.facts(lot, lang); if(f1.sold && f1.price) sp = `: ${f1.t.sold} ${f1.price}`; }catch(_){}
          ogTitle = `VIN ${vinMode} — ${plainTitle}${sp} | Apex Auto`;
        }
        ogDesc = ogLot.description(lot, lang);
        // Своя картинка-карточка (фото + название + цена + бренд), а не сырое фото аукциона
        ogImage = lot.id ? `https://apexauto.md/og/lot/${lot.id}?v=5${lang === "ru" ? "" : "&lang=" + lang}` : (lot.image || ogImage);
        ogHasCard = !!lot.id;
      }
    }catch(e){
      debugError = e.message;
    }
  }else{
    debugError = "slug did not match";
    notFound = true;
  }

  // Канонический адрес со ссылкой-описанием (название + VIN): старые ссылки /auctions/iaai-123 ведём на него 301-м
  if(vinMode && !lot) return "fallback";   // лота не загрузили — vin-page покажет прежнюю страницу истории
  if(!vinMode && lot && lot.lot && lot.auction){
    const pretty = lotSlug(lot);
    if(pretty && slug !== pretty && req.query.debug !== "1"){
      res.setHeader("Cache-Control", "public, s-maxage=3600, max-age=300");
      const qs = [lang === "ru" ? "" : `lang=${lang}`, req.query.post === "1" ? "post=1" : ""].filter(Boolean).join("&");   // post=1 — «Лот дня» из Telegram менеджера
      res.setHeader("Location", `/auctions/${pretty}${qs ? "?" + qs : ""}`);
      res.status(301).end();
      return;
    }
  }

  if(req.query.debug === "1"){
    const {isAuthenticated} = require("../server/auth");
    if(!isAuthenticated(req)){
      res.status(401).json({ok:false,error:"Unauthorized"});
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.status(200).send(JSON.stringify({slug, match:!!match, hasLot:!!lot, ogTitle, ogImage, error:debugError}));
    return;
  }

  let html;
  try{
    html = fs.readFileSync(path.join(__dirname, "../auctions.html"), "utf8");
  }catch(e){
    res.status(500).send("auctions.html not found");
    return;
  }

  // 30.12.2026 (Search Console: 274 тыс. непроиндексированных, «Дубликат / Google выбрал другой canonical» 11,5 тыс., «Вариант с canonical» 89 тыс.):
  // /auctions/<слаг> и /vin/<VIN> отдают ТУ ЖЕ страницу машины, и обе были canonical на себя — Google видел два адреса одного контента.
  // Теперь у машины с валидным VIN единственный индексируемый адрес — /vin/<VIN> (он же в sitemap); адрес со слагом ссылается на него canonical-ом.
  const vinCanon = (!vinMode && lot && /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(lot.vin || ""))) ? String(lot.vin).toUpperCase() : "";
  const canonBase = vinCanon ? `https://apexauto.md/vin/${vinCanon}` : baseUrl;
  const canonUrl = lang === "ru" ? canonBase : `${canonBase}?lang=${lang}`;
  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(ogTitle)}</title>`)
    .replace(/<html lang="[a-z-]*"/, `<html lang="${lang}"`).replace(/<meta property="og:locale"[^>]*>/, `<meta property="og:locale" content="${({ro:"ro_RO",en:"en_US"})[lang]||"ru_RU"}">`)
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${escapeAttr(canonUrl)}">\n  <link rel="alternate" hreflang="ru" href="${escapeAttr(canonBase)}">\n  <link rel="alternate" hreflang="ro" href="${escapeAttr(canonBase)}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${escapeAttr(canonBase)}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${escapeAttr(canonBase)}">`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${escapeAttr(ogDesc)}">`)
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${escapeAttr(ogTitle)}">`)
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${escapeAttr(ogDesc)}">`)
    .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${escapeAttr(canonUrl)}">`)
    .replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${escapeAttr(ogImage)}">${ogHasCard ? `\n  <meta property="og:image:width" content="1200">\n  <meta property="og:image:height" content="630">\n  <meta property="og:image:type" content="image/jpeg">\n  <meta property="og:image:alt" content="${escapeAttr(ogTitle)}">` : ""}`)
    .replace(/<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${escapeAttr(ogTitle)}">`)
    .replace(/<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${escapeAttr(ogDesc)}">`)
    .replace(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${escapeAttr(ogImage)}">`);

  // Вшиваем нормализованный лот: фронт рендерит без второго запроса к API.
  // </script> внутри JSON экранируем, чтобы не разорвать тег.
  if(vinMode){
    const vslug = lot && lot.auction && lot.lot ? lotSlug(lot) : slug;
    html = html.replace("</head>", `<meta name="apex-lot-slug" content="${escapeAttr(vslug)}">\n</head>`);
    const L3v = (ru, ro, en) => lang === "ro" ? ro : lang === "en" ? en : ru;
    const rmHref = `/vin-remove?vin=${vinMode}${lang !== "ru" ? "&lang=" + lang : ""}`;
    const top = `<section id="vhAbroadV1" class="vhAbroadV1" data-vin="${escapeAttr(vinMode)}" data-no-i18n="true" hidden></section>\n    <p class="vhRmTopV1" data-no-i18n="true">${escapeHtml(L3v("Это ваш автомобиль и страница не нужна?", "Aceasta este mașina dumneavoastră și nu doriți pagina?", "Is this your car and you want the page removed?"))} <a href="${escapeAttr(rmHref)}" rel="nofollow">${escapeHtml(L3v("Удалить страницу", "Ștergeți pagina", "Delete this page"))}</a></p>\n    `;
    html = html.replace('<section id="auctionDetail"', () => top + '<section id="auctionDetail"');
    html = html.replace("</body>", () => `<script src="/vin-abroad.js?v=v3" defer></script>\n</body>`);
  }

  if(lot){
    const json = JSON.stringify(lot).replace(/</g, "\\u003c");
    // type=application/json — блок данных, а не исполняемый скрипт: его не режет CSP
    // (инлайн <script>window.__ssrLot=…</script> блокировался — хеш у него каждый раз новый,
    // и SSR-ускорение молча не работало). Клиент читает #ssrLotV1.
    html = html.replace("</head>", `<script type="application/json" id="ssrLotV1">${json}</script>\n</head>`);
    // JSON-LD Car+Offer для страницы лота (SEO/AEO): факты авто для поисковиков и LLM.
    try{
      const ld = JSON.stringify(lotJsonLd(lot, {url:canonUrl, lang, description:ogDesc})).replace(/</g, "\\u003c");
      html = html.replace("</head>", `<script type="application/ld+json">${ld}</script>\n</head>`);
    }catch(e){ /* schema — не критично, страница всё равно отдаётся */ }
    // Факт-текст в САМ HTML (не только meta/JSON-LD) — для не-JS краулеров (большинство AEO-ботов).
    // #auctionDetail и так `hidden` в шаблоне — реальный браузер тут же перезапишет innerHTML этим же
    // JS (renderDetail), визуально ничего не меняется.
    try{
      const fb = factsBlock(lot, plainTitle || ogTitle, ogDesc, lang);
      html = html.replace('<section id="auctionDetail" class="auctionDetailV1" hidden></section>', `<section id="auctionDetail" class="auctionDetailV1" hidden>${fb}</section>`);
      // 14.12.2026 (SEO-аудит): у страницы лота было ДВА <h1> — «Текущие аукционы» из скрытого шаблона каталога и заголовок лота. Текст h1 каталога
      // убираем (в режиме лота каталог скрыт; при показе каталога updateCatalogH1() сам подставляет заголовок вкладки).
      html = html.replace('<span id="auctionH1TextV1">Текущие аукционы</span>', '<span id="auctionH1TextV1"></span>');
    }catch(e){ /* факт-блок — не критично, страница всё равно отдаётся */ }

    // 14.12.2026 (AEO/SEO): видимый блок «сколько стоит привезти / цены на модель» + «Частые вопросы» с разметкой FAQPage (разметка = видимому тексту).
    // Данные — те же, что на /vin/<VIN> (server/vin-extra.js: расчёт под ключ и статистика продаж модели из нашей базы), без блока «Состояние» и «Похожие»
    // (они есть на самой странице лота). Блок стоит сразу после #auctionDetail и скрыт, пока деталь скрыта (режим каталога). Best-effort, ≤3,5 с.
    try{
      const L3 = (ru, ro, en) => lang === "ro" ? ro : lang === "en" ? en : ru;
      const vinOk = /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(lot.vin || "")) ? String(lot.vin).toUpperCase() : "";
      const vx = require("../server/vin-extra");
      const extra = await Promise.race([vx.gather(req, lot, vinOk, {noSimilar:true}), new Promise(resolve => setTimeout(() => resolve(null), 3500))]);
      if(extra && (extra.turnkey || extra.market)){
        const name = /^\d{4}\s/.test(String(lot.title || "")) ? String(lot.title) : (plainTitle || ogTitle);   // «2023 BMW 330e», а не «2023 BMW 3er»
        const f1 = ogLot.facts(lot, lang);
        const lean = {...lot, primaryDamage:"", secondaryDamage:"", damage:"", document:"", condition:"", keys:"", airbags:"", repairCost:0, estimatedRetailValue:0};   // блок «Состояние» не нужен — он на странице
        const ex = vx.render({turnkey:extra.turnkey, market:extra.market, similar:[]}, lean, {lang, L3, name, vin:vinOk, isSold:!!f1.sold});
        const faq = [];
        faq.push([L3(`Сколько стоит ${name} с аукциона?`, `Cât costă ${name} la licitație?`, `How much is ${name} at auction?`),
          f1.sold ? L3(`${name} (лот ${String(lot.auction || "").toUpperCase()} ${lot.lot}) продана на аукционе за ${f1.price} — цена без сборов, доставки и растаможки.`, `${name} (lot ${String(lot.auction || "").toUpperCase()} ${lot.lot}) s-a vândut la licitație cu ${f1.price} — preț fără taxe, transport și vămuire.`, `${name} (lot ${String(lot.auction || "").toUpperCase()} ${lot.lot}) sold at auction for ${f1.price} — hammer price without fees, delivery or customs.`)
            : f1.price ? L3(`Сейчас на аукционе: ${f1.price} (без сборов, доставки и растаможки).`, `Acum la licitație: ${f1.price} (fără taxe, transport și vămuire).`, `Currently at auction: ${f1.price} (without fees, delivery or customs).`)
            : L3("Ставок по этому лоту пока нет.", "Încă nu sunt oferte pentru acest lot.", "There are no bids on this lot yet.")]);
        ex.faq.forEach(q => faq.push(q));
        faq.push([L3("Можно ли привезти эту машину в Молдову?", "Se poate aduce această mașină în Moldova?", "Can this car be shipped to Moldova?"),
          L3("Да. Apex Auto покупает автомобили на Copart и IAAI, организует доставку в порт, морем в Европу и в Кишинёв и растаможку. Расчёт под ключ — на странице лота.", "Da. Apex Auto cumpără mașini la Copart și IAAI, organizează transportul până în port, pe mare în Europa și la Chișinău, plus vămuirea. Calculul la cheie este pe pagina lotului.", "Yes. Apex Auto buys cars at Copart and IAAI and arranges delivery to the port, sea freight to Europe, delivery to Chișinău and customs clearance. The turnkey estimate is on this lot page.")]);
        const faqHtml = `<div class="vhColV1 vhFaqColV1"><h2 class="vhH2V1">${escapeHtml(L3("Частые вопросы", "Întrebări frecvente", "FAQ"))}</h2><div class="vhFaqV1">${faq.map(q => `<details><summary>${escapeHtml(q[0])}</summary><p>${escapeHtml(q[1])}</p></details>`).join("")}</div></div>`;
        const decodeHtml = `<p class="vhDecodeV1">${escapeHtml(L3("Что значат символы в VIN этой машины?", "Ce înseamnă caracterele din VIN-ul acestei mașini?", "What do the characters in this car’s VIN mean?"))} <a href="${lang === "ro" ? "/ro/decodare-vin" : lang === "en" ? "/en/how-to-decode-vin" : "/vin-decoder"}">${escapeHtml(L3("Как расшифровать VIN-код →", "Cum decodezi codul VIN →", "How to decode a VIN →"))}</a> · <a href="${lang === "ro" ? "/ro/copart-iaai-in-romana" : lang === "en" ? "/en/copart-iaai-glossary" : "/copart-iaai-na-russkom"}">${escapeHtml(L3("Copart и IAAI на русском: словарь терминов →", "Copart și IAAI în română: dicționar →", "Copart and IAAI terms explained →"))}</a></p>`;
        const seo = `<section class="lotSeoV1" data-no-i18n="true">${ex.html}${faqHtml}${decodeHtml}</section>`;
        html = html.replace(/(<section id="auctionDetail"[^>]*>[\s\S]*?<\/section>)/, m => m + seo);   // функция, не строка: в тексте есть «$1,900» — иначе подстановка группы
        const faqLd = JSON.stringify({"@context":"https://schema.org", "@type":"FAQPage", mainEntity:faq.map(q => ({"@type":"Question", name:q[0], acceptedAnswer:{"@type":"Answer", text:q[1]}}))}).replace(/</g, "\\u003c");
        html = html.replace("</head>", () => `<script type="application/ld+json">${faqLd}</script>\n</head>`);
      }
    }catch(e){ /* AEO-блок — не критично */ }
  }

  // Лота не существует → честный 404 + noindex. Раньше отдавали 200 с общей страницей
  // каталога и каноникалом на себя — Google копил это как «soft 404» и дубли.
  if(notFound && !lot){
    html = html.replace("</head>", `<meta name="robots" content="noindex">\n</head>`);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=300, max-age=60");
    res.status(404).send(html);
    return;
  }

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  // Лот не загрузился (таймаут/сбой, не 404) или история по VIN не загрузилась → страницу в CDN почти не держим (клиент к тому же сам перезапросит лот)
  res.setHeader("Cache-Control", (!lot || lot.vinChecked === false) ? "public, s-maxage=20, max-age=0" : "public, s-maxage=900, max-age=120, stale-while-revalidate=3600");
  res.status(200).send(html);
};
