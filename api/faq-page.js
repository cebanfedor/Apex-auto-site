const fs = require("fs");
const path = require("path");
const DATA = require("../faq-data.json");
const {escAttr, escHtml, render} = require("../server/page-shell");

// /faq — «Вопрос — короткий ответ» (24.12.2026): все ответы со страниц сайта в одном месте — для людей, поисковиков и ИИ-ассистентов.
// Тексты берутся из faq-data.json, который собирает scripts/build-faq.js из УЖЕ опубликованных FAQPage-блоков (ничего нового не пишем).
module.exports = async function(req, res){
  let html;
  try{ html = fs.readFileSync(path.join(__dirname, "../vin.html"), "utf8"); }
  catch(e){ res.status(500).send("template not found"); return; }
  const langQ = String(req.query.lang || "").toLowerCase();
  const lang = langQ.startsWith("ro") ? "ro" : langQ.startsWith("en") ? "en" : "ru";
  const L3 = (ru, ro, en) => lang === "ro" ? ro : lang === "en" ? en : ru;
  const langQs = lang === "ru" ? "" : `?lang=${lang}`;
  const base = "https://apexauto.md/faq";
  const canonical = lang === "ru" ? base : `${base}?lang=${lang}`;
  const alts = `\n  <link rel="alternate" hreflang="ru" href="${base}">\n  <link rel="alternate" hreflang="ro" href="${base}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${base}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${base}">`;
  const ogImage = `https://apexauto.md/assets/og/${lang === "ru" ? "auctions.jpg" : lang === "ro" ? "auctions-ro.jpg" : "auctions-en.jpg"}`;

  const topics = DATA.topics.map(t => ({id:t.id, title:t.title[lang], items:t.items[lang] || []})).filter(t => t.items.length);
  const all = topics.flatMap(t => t.items);
  const title = L3("Вопросы и ответы: авто из США, Канады и Кореи в Молдову — растаможка, цены, доставка | Apex Auto", "Întrebări și răspunsuri: mașini din SUA, Canada și Coreea în Moldova — vămuire, prețuri, livrare | Apex Auto", "FAQ: importing cars from the USA, Canada and Korea to Moldova — customs, prices, delivery | Apex Auto");
  const description = L3(`${all.length} коротких ответов про импорт авто в Молдову: растаможка и документы, сборы аукционов, доставка и сроки, проверка лота, ремонт после аварии. Apex Auto, Кишинёв.`, `${all.length} răspunsuri scurte despre importul auto în Moldova: vămuire și documente, taxe de licitație, livrare și termene, verificarea lotului, reparații după accident. Apex Auto, Chișinău.`, `${all.length} short answers on importing cars to Moldova: customs and documents, auction fees, delivery and timing, lot checks, post-crash repair. Apex Auto, Chișinău.`);
  const nav = topics.map(t => `<a href="#${t.id}" style="display:inline-block;margin:0 8px 8px 0;padding:6px 12px;border:1px solid #d5dae2;border-radius:999px;font-size:13.5px;text-decoration:none;color:inherit">${escHtml(t.title)} · ${t.items.length}</a>`).join("");
  const sections = topics.map(t => `<section id="${t.id}"><h2 style="margin:26px 0 8px">${escHtml(t.title)}</h2>${t.items.map(i => `<h3 style="margin:16px 0 4px;font-size:16.5px">${escHtml(i.q)}</h3><p style="margin:0 0 4px;line-height:1.6">${escHtml(i.a)} <a href="${escAttr(i.page)}" style="font-size:13px;white-space:nowrap">${escHtml(L3("Подробнее →", "Detalii →", "More →"))}</a></p>`).join("")}</section>`).join("");
  const crumbs = `<nav class="auctionCrumbsV1" aria-label="breadcrumb"><span class="crumbRootV1"><a href="/">${L3("Главная", "Acasă", "Home")}</a> / ${L3("Вопросы и ответы", "Întrebări și răspunsuri", "FAQ")}</span></nav>`;
  const cta = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 8px">
      <a class="dbBtnPrimary" href="/#calculator">${escHtml(L3("Рассчитать мою машину", "Calculează mașina mea", "Calculate my car"))} →</a>
      <a class="dbBtnPrimary" href="https://t.me/fedukusa" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">${escHtml(L3("Задать свой вопрос в Telegram", "Pune o întrebare pe Telegram", "Ask your own question on Telegram"))}</a>
      <a class="dbBtnPrimary" href="https://wa.me/37368832032" target="_blank" rel="noopener" style="background:#fff;color:#14181f;border:1px solid #d5dae2">WhatsApp</a></div>`;
  const h1 = L3("Вопросы и ответы про авто из США, Канады и Кореи в Молдову", "Întrebări și răspunsuri despre mașinile din SUA, Canada și Coreea în Moldova", "Questions and answers: cars from the USA, Canada and Korea to Moldova");
  const lead = L3("Apex Auto — Кишинёв, в автомобильном бизнесе с 2016 года, более 2000 привезённых авто. Здесь собраны короткие ответы на частые вопросы; у каждого — ссылка на подробную статью.", "Apex Auto — Chișinău, în afacerea auto din 2016, peste 2000 de mașini aduse. Aici sunt răspunsuri scurte la întrebările frecvente; fiecare are un link către articolul detaliat.", "Apex Auto is based in Chișinău, in the car business since 2016, with 2,000+ cars imported. Short answers to common questions are collected here, each linking to the full article.");
  const body = `${crumbs}<h1>${escHtml(h1)}</h1><p class="vhLeadV1">${escHtml(lead)}</p>${cta}<p style="margin:14px 0 4px">${nav}</p>${sections}${cta}`;
  const ld = [
    {"@context":"https://schema.org", "@type":"FAQPage", inLanguage:lang, mainEntity:all.map(i => ({"@type":"Question", name:i.q, acceptedAnswer:{"@type":"Answer", text:i.a}}))},
    {"@context":"https://schema.org", "@type":"BreadcrumbList", itemListElement:[
      {"@type":"ListItem", position:1, name:L3("Главная", "Acasă", "Home"), item:"https://apexauto.md/"},
      {"@type":"ListItem", position:2, name:L3("Вопросы и ответы", "Întrebări și răspunsuri", "FAQ"), item:canonical}]}
  ];
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=21600, max-age=300, stale-while-revalidate=86400");
  res.status(200).send(render(html, {lang, title, description, canonical, alts, ogImage, body, ld}));
};
