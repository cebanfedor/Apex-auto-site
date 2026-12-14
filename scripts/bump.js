#!/usr/bin/env node
// Поднять ?v= у ресурсов во ВСЕХ html разом: node scripts/bump.js auctions.css auctions.js i18n.js
// Берёт максимальную версию среди всех html (параллельные сессии разводят номера) и ставит максимум+1 везде — иначе immutable-кэш (год) отдаёт старый файл.
// Без аргументов — показывает текущие версии. Формат версии: <префикс><число>, префикс любой (v, auctions-v, calc-v, multilang-v, hh-v …).
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const files = fs.readdirSync(root).filter(f => f.endsWith(".html"));
const names = process.argv.slice(2);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const all = {};
for(const f of files){
  const s = fs.readFileSync(path.join(root, f), "utf8");
  for(const m of s.matchAll(/(?:src|href)="\/?([A-Za-z0-9_.\-]+\.(?:js|css))\?v=([A-Za-z\-]*?)(\d+)"/g)){
    (all[m[1]] = all[m[1]] || {prefix:m[2], max:0, n:0}); all[m[1]].max = Math.max(all[m[1]].max, +m[3]); all[m[1]].n++;
  }
}
if(!names.length){ for(const [k, v] of Object.entries(all).sort()) console.log(`${k}  ${v.prefix}${v.max}  (${v.n})`); process.exit(0); }
for(const name of names){
  const info = all[name]; if(!info){ console.error("нет такого ресурса в html: " + name); process.exitCode = 1; continue; }
  const next = info.max + 1; let changed = 0;
  const re = new RegExp(`((?:src|href)="\\/?${esc(name)}\\?v=)[A-Za-z\\-]*?\\d+(")`, "g");
  for(const f of files){
    const p = path.join(root, f), s = fs.readFileSync(p, "utf8"), n = s.replace(re, `$1${info.prefix}${next}$2`);
    if(n !== s){ fs.writeFileSync(p, n); changed++; }
  }
  console.log(`${name}: ${info.prefix}${info.max} → ${info.prefix}${next} (${changed} файлов)`);
}
