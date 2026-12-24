// Общая обёртка серверных страниц на шаблоне vin.html (/import, /pridnestrovie…): экранирование и подстановка мета/тела в шаблон.
const escAttr = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escHtml = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeJson = o => JSON.stringify(o).replace(/</g, "\\u003c");
const num = n => Math.round(Number(n) || 0).toLocaleString("en-US").replace(/,/g, " ");
const usd = n => "$" + num(n);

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

module.exports = {escAttr, escHtml, safeJson, num, usd, render};
