const fs = require("fs");
const path = require("path");
const {cleanQuery, isFiltered, describeCatalog} = require("../server/og-catalog");
const {PAGES} = require("../server/og-pages");
const {lotSlug} = require("../server/slug");

// /auctions: страница каталога. С фильтрами (?make=…&model=…&fuel=5) — своё превью ссылки: «Ford Fusion — 7 328 лотов на аукционах…»
// и картинка /og/catalog?… (фото первого лота + название + число лотов). Без фильтров — страница как есть.
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

module.exports = async function(req, res){
  let html;
  try{ html = fs.readFileSync(path.join(__dirname, "../auctions.html"), "utf8"); }
  catch(e){ res.status(500).send("auctions.html not found"); return; }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const p = cleanQuery(req.query);
  const lang = /^ro/i.test(String(req.query.lang || "")) ? "ro" : /^en/i.test(String(req.query.lang || "")) ? "en" : "ru";
  const suffix = lang === "ru" ? "" : `lang=${lang}`;
  // Каталог без фильтров, но на RO/EN — готовые тексты страницы
  if(lang !== "ru" && (!isFiltered(p) || req.query.vin || req.query.q)){
    const tr = PAGES.auctions[lang], url = `https://apexauto.md/auctions?lang=${lang}`, img = `https://apexauto.md/assets/og/auctions-${lang}.jpg?v=5`;
    html = html.replace(/<html lang="[a-z-]*"/, `<html lang="${lang}"`).replace(/<meta property="og:locale"[^>]*>/, `<meta property="og:locale" content="${({ro:"ro_RO",en:"en_US"})[lang]||"ru_RU"}">`).replace(/<title>[^<]*<\/title>/, `<title>${esc(tr.t)}</title>`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(tr.d)}">`)
      .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(tr.t)}">`).replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(tr.d)}">`)
      .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${esc(url)}">`).replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${esc(img)}">`)
      .replace(/<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${esc(tr.t)}">`).replace(/<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${esc(tr.d)}">`)
      .replace(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${esc(img)}">`);
    res.setHeader("Cache-Control", "public, s-maxage=1800, max-age=60, stale-while-revalidate=86400");
    res.status(200).send(html);
    return;
  }
  if(!isFiltered(p) || req.query.vin || req.query.q){
    res.setHeader("Cache-Control", "public, s-maxage=300, max-age=60, stale-while-revalidate=3600");
    res.status(200).send(html);
    return;
  }
  const {selfOrigin} = require("../server/origin");
  const origin = selfOrigin(req);
  let d = null;
  try{ d = await describeCatalog(origin, p, lang); }catch(e){ d = null; }
  if(!d){ res.setHeader("Cache-Control", "public, s-maxage=60, max-age=0"); res.status(200).send(html); return; }
  const X = d.X;
  const title = `${d.headline}${d.totalTxt ? " — " + d.totalTxt + " " + X.onAuctions : " — " + X.auctionsCatalog} | Apex Auto`;
  const desc = `${d.headline}: ${d.totalTxt ? d.totalTxt + " " + X.descWith + ", " : X.descNo + ", "}${X.descTail}`;
  const img = `https://apexauto.md/og/catalog?${p.toString()}${suffix ? "&" + suffix : ""}&v=2`;
  const url = `https://apexauto.md/auctions?${p.toString()}${suffix ? "&" + suffix : ""}`;
  html = html
    .replace(/<html lang="[a-z-]*"/, `<html lang="${lang}"`).replace(/<meta property="og:locale"[^>]*>/, `<meta property="og:locale" content="${({ro:"ro_RO",en:"en_US"})[lang]||"ru_RU"}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}">`)
    // ⚠️ 07.10.2026: canonical раньше оставался захардкожен на голый /auctions (из шаблона) — Google
    // видел противоречие с og:url/JSON-LD (те уже указывали на фильтрованный адрес) и отказывался
    // индексировать эти страницы отдельно (GSC: «Вариант страницы с тегом canonical», Федор со
    // скриншота Search Console). Теперь canonical = сама фильтрованная страница, БЕЗ ?lang= (та же
    // логика, что у og:url ниже, но без суффикса языка — у каждого языка свой hreflang, не отдельный canonical).
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${esc(`https://apexauto.md/auctions?${p.toString()}`)}">`)
    // ⚠️ 27.10.2026: hreflang в шаблоне auctions.html указывает на НЕфильтрованный /auctions (верно для
    // обычной страницы каталога, но для фильтрованной — противоречие с canonical выше, который теперь
    // указывает на САМУ фильтрованную страницу). Переписываем все 3 hreflang на тот же query, с нужным ?lang=
    // (как у og:url выше) — иначе Google видел бы «ro/en-версия» этой страницы = общий каталог без фильтров.
    .replace(/<link rel="alternate" hreflang="ru" href="[^"]*">/, `<link rel="alternate" hreflang="ru" href="${esc(`https://apexauto.md/auctions?${p.toString()}`)}">`)
    .replace(/<link rel="alternate" hreflang="ro" href="[^"]*">/, `<link rel="alternate" hreflang="ro" href="${esc(`https://apexauto.md/auctions?${p.toString()}&lang=ro`)}">`)
    .replace(/<link rel="alternate" hreflang="en" href="[^"]*">/, `<link rel="alternate" hreflang="en" href="${esc(`https://apexauto.md/auctions?${p.toString()}&lang=en`)}">`)
    .replace(/<link rel="alternate" hreflang="x-default" href="[^"]*">/, `<link rel="alternate" hreflang="x-default" href="${esc(`https://apexauto.md/auctions?${p.toString()}`)}">`)
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(title)}">`)
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(desc)}">`)
    .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${esc(url)}">`)
    .replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${esc(img)}">`)
    .replace(/<meta property="og:image:type"[^>]*>/, `<meta property="og:image:type" content="image/jpeg">\n  <meta property="og:image:alt" content="${esc(d.headline)}">`)
    .replace(/<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${esc(title)}">`)
    .replace(/<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${esc(desc)}">`)
    .replace(/<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${esc(img)}">`);
  // JSON-LD CollectionPage: фильтрованная страница каталога (make/model) — сущность-коллекция
  // для поисковиков/LLM (эти страницы в sitemap). Breadcrumb уже есть в шаблоне — не дублируем.
  // mainEntity ItemList — реальные лоты текущей выдачи (до 12, те же, что пришли для превью/названия) —
  // даёт Google/LLM структуру «что внутри» этой конкретной страницы, не только её заголовок.
  try{
    const itemListElement = (d.items || []).slice(0, 12).map((it, i) => ({
      "@type":"ListItem", position:i + 1,
      url:`https://apexauto.md/auctions/${lotSlug(it)}`,
      name:[it.year, it.make, it.model].filter(Boolean).join(" ") || it.title || undefined
    }));
    const ld = JSON.stringify({
      "@context":"https://schema.org", "@type":"CollectionPage",
      name: title, description: desc, url,
      isPartOf: {"@type":"WebSite", name:"Apex Auto", url:"https://apexauto.md"},
      ...(itemListElement.length ? {mainEntity:{"@type":"ItemList", itemListElement}} : {})
    }).replace(/</g, "\\u003c");
    html = html.replace("</head>", `<script type="application/ld+json">${ld}</script>\n</head>`);
  }catch(e){ /* schema не критично */ }
  res.setHeader("Cache-Control", "public, s-maxage=600, max-age=60, stale-while-revalidate=3600");
  res.status(200).send(html);
};
