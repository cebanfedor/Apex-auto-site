const {MAKES, STATE_NAMES, yardsOf, DAMAGES, slugify} = require("../server/hub-index");
const {loadAll, indexableMake, indexableState, indexableDamage} = require("../server/hub-data");

// Карта сайта хабов /makes, /states, /damage (только страницы, прошедшие порог по данным), hreflang ru/ro/en.
const BASE = "https://apexauto.md";
module.exports = async function(req, res){
  let D;
  try{ D = await loadAll(); }catch(e){ res.status(503).setHeader("Retry-After", "60"); res.send("unavailable"); return; }
  if(D.empty){ res.status(503).setHeader("Retry-After", "60"); res.send("unavailable"); return; }
  const day = (D.updated || new Date().toISOString()).slice(0, 10);
  const url = (path, prio) => `  <url>
    <loc>${BASE}${path}</loc>
    <xhtml:link rel="alternate" hreflang="ru" href="${BASE}${path}"/>
    <xhtml:link rel="alternate" hreflang="ro" href="${BASE}${path}?lang=ro"/>
    <xhtml:link rel="alternate" hreflang="en" href="${BASE}${path}?lang=en"/>
    <lastmod>${day}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${prio}</priority>
  </url>`;
  const {by} = D;
  const list = [
    url("/makes", "0.7"), url("/budget", "0.7"), ...[5000, 7000, 8000, 10000, 12000, 15000, 20000].map(b => url(`/budget/${b}`, "0.7")), url("/states", "0.6"), url("/damage", "0.6"),
    url("/faq", "0.8"), url("/customs-table", "0.8"), url("/pmr", "0.8"), ...require("./pmr-page").SLUGS.map(s => url(`/pmr/${s}`, "0.7")),
    url("/import", "0.7"), ...require("./import-page").SLUGS.map(s => url(`/import/${s}`, "0.7")),
    ...MAKES.filter(m => indexableMake(by.make.get(m.id))).map(m => url(`/makes/${m.slug}`, "0.6")),
    ...Object.keys(STATE_NAMES).filter(c => indexableState(by.state.get(c)) && yardsOf(c).length).map(c => url(`/states/${slugify(STATE_NAMES[c][0])}`, "0.5")),
    ...DAMAGES.filter(d => indexableDamage(by.damage.get(d.slug))).map(d => url(`/damage/${d.slug}`, "0.5"))
  ];
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=21600, stale-while-revalidate=86400");
  res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${list.join("\n")}\n</urlset>\n`);
};
