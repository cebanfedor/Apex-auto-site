// IndexNow (Bing, Yandex, Seznam, Naver): сообщить поисковикам о новых/изменённых страницах.
// Запуск ПОСЛЕ деплоя: node scripts/indexnow.js [url ...]  (без аргументов — список ниже). Ключ — файл <ключ>.txt в корне сайта.
const fs = require("fs");
const key = fs.readdirSync(__dirname + "/..").map(f => /^([0-9a-f]{32})\.txt$/.exec(f)).filter(Boolean)[0]?.[1];
if(!key){ console.error("нет файла с ключом IndexNow в корне"); process.exit(1); }
const B = "https://apexauto.md";
const DEFAULT = ["/", "/import", "/pridnestrovie", ...["romania", "poland", "germany", "lithuania", "netherlands", "georgia"].map(s => "/import/" + s), ...["tiraspol", "bendery", "ribnita"].map(s => "/pridnestrovie/" + s), "/llms.txt"];
const urls = (process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT).map(u => u.startsWith("http") ? u : B + u);
fetch("https://api.indexnow.org/indexnow", {method:"POST", headers:{"content-type":"application/json; charset=utf-8"}, body:JSON.stringify({host:"apexauto.md", key, keyLocation:`${B}/${key}.txt`, urlList:urls})})
  .then(r => console.log("IndexNow:", r.status, r.statusText, urls.length + " URL")).catch(e => { console.error(e.message); process.exit(1); });
