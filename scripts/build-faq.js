#!/usr/bin/env node
// Сборка faq-data.json для страницы /faq («Вопрос — короткий ответ») — 24.12.2026.
// Берём ТОЛЬКО уже опубликованные FAQPage-блоки страниц сайта (их тексты проверял Федор) — ничего не придумываем.
// Языковые версии: RU-страница → RO/EN через hreflang alternate в её <head>; для главной (переводится i18n-dict.js) — через словарь.
//   node scripts/build-faq.js
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(ROOT, f), "utf8");

const TOPICS = [
  {id:"cost", title:{ru:"Стоимость и сборы", ro:"Costuri și taxe", en:"Costs and fees"}, files:["import-cost", "auction-fees"]},
  {id:"customs", title:{ru:"Растаможка и документы", ro:"Vămuire și documente", en:"Customs and documents"}, files:["customs", "deal-documents", "title-types"]},
  {id:"delivery", title:{ru:"Доставка и сроки", ro:"Livrare și termene", en:"Delivery and timing"}, files:["delivery-stages", "shipping", "ship-my-car", "how-we-work"]},
  {id:"auctions", title:{ru:"Аукционы, лоты и проверка авто", ro:"Licitații, loturi și verificarea mașinii", en:"Auctions, lots and car checks"}, files:["copart-vs-iaai", "lot-card-guide", "guide", "damages", "vin-check", "resale-check", "usa-vs-europe", "canada-cars", "korea-cars"]},
  {id:"repair", title:{ru:"Повреждения и ремонт", ro:"Daune și reparații", en:"Damage and repair"}, files:["airbag", "body-panels", "car-electronics", "car-interior", "engine-transmission", "frame-rails", "painting", "rear-quarter", "repair-guide", "suspension"]},
  {id:"models", title:{ru:"Популярные модели", ro:"Modele populare", en:"Popular models"}, files:["tesla-model-3", "toyota-rav4"]},
  {id:"general", title:{ru:"Общие вопросы", ro:"Întrebări generale", en:"General questions"}, files:["index"]}
];

function faqOf(file){
  const s = rd(file);
  const out = [];
  for(const m of s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)){
    let j; try{ j = JSON.parse(m[1]); }catch(_){ continue; }
    for(const o of (Array.isArray(j) ? j : [j])) if(o && o["@type"] === "FAQPage") for(const q of o.mainEntity) out.push([q.name, q.acceptedAnswer.text]);
  }
  return out;
}
function altFile(ruFile, lang){
  const s = rd(ruFile);
  const m = new RegExp(`hreflang="${lang}"\\s+href="https://apexauto\\.md/${lang}/([^"?#]+)"`).exec(s);
  return m ? `${lang}-${m[1]}.html` : null;
}
let DICT = null;
function dict(){
  if(DICT) return DICT;
  const w = {}; new Function("window", "self", "document", rd("i18n-dict.js"))(w, w, {});
  return DICT = w.__APEX_DICT.dict;
}

// Списки по языкам строятся независимо: у RO-страниц иногда меньше вопросов, чем у RU, — подгонять по индексу нельзя.
const topics = [];
const total = {ru:0, ro:0, en:0};
const seen = {ru:new Set(), ro:new Set(), en:new Set()};
for(const t of TOPICS){
  const items = {ru:[], ro:[], en:[]};
  for(const base of t.files){
    const ruFile = base + ".html";
    if(!fs.existsSync(path.join(ROOT, ruFile))) continue;
    const ru = faqOf(ruFile);
    const page = base === "index" ? "" : "/" + base;
    for(const [q, a] of ru) if(!seen.ru.has(q)){ seen.ru.add(q); items.ru.push({q, a, page}); }
    for(const l of ["ro", "en"]){
      let list;
      if(base === "index"){
        const d = dict()[l] || {};
        list = ru.filter(([q, a]) => d[q] && d[a]).map(([q, a]) => [d[q], d[a]]);
      } else {
        const f = altFile(ruFile, l);
        list = f && fs.existsSync(path.join(ROOT, f)) ? faqOf(f) : [];
      }
      const lpage = base === "index" ? "/" + l : (() => { const f = altFile(ruFile, l); return f ? "/" + l + "/" + f.slice(l.length + 1, -5) : page; })();
      for(const [q, a] of list) if(!seen[l].has(q)){ seen[l].add(q); items[l].push({q, a, page:lpage}); }
    }
  }
  for(const l of ["ru", "ro", "en"]) total[l] += items[l].length;
  topics.push({id:t.id, title:t.title, items});
}
fs.writeFileSync(path.join(ROOT, "faq-data.json"), JSON.stringify({built:new Date().toISOString().slice(0, 10), topics}));
console.log("вопросов:", JSON.stringify(total));
