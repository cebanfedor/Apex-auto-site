// «Скрытые VIN» (13.12.2026, Федор: «чтобы можно было удалить историю вин кода с нашего сайта — всю инфу по вину, если необходимо»).
// Список лежит в alert_meta k=`vin_hidden` v={vins:{VIN:{at,note}}} (миграций нет). Любой ответ API, где встречается такой VIN
// (лот, карточка каталога, история, страница /vin/…), превращается в 404 / вырезается — это делает обёртка в handler (api/auctions.js).
// Полное удаление строк (api_lots, vin_hist) — отдельный режим purge в админке.
const KEY = "vin_hidden";
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
let cache = {set: new Set(), map: {}, at: 0};

const clean = v => String(v || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const isVin = v => VIN_RE.test(clean(v));

function fromRows(rows){
  const map = {};
  const v = rows && rows[0] && rows[0].v;
  const src = v && typeof v === "object" ? (v.vins || {}) : {};
  for(const k of Object.keys(src)) if(isVin(k)) map[clean(k)] = src[k] && typeof src[k] === "object" ? src[k] : {};
  return map;
}
// sbFetch(path) → массив строк (syncSbFetch). Кэш 60 с; при сбое базы держим прежний список.
async function load(sbFetch, force){
  if(!force && Date.now() - cache.at < 60e3) return cache.set;
  try{
    const rows = await sbFetch(`/alert_meta?k=eq.${KEY}&select=v&limit=1`);
    const map = fromRows(rows);
    cache = {set: new Set(Object.keys(map)), map, at: Date.now()};
  }catch(_){ cache.at = Date.now() - 50e3; }   // повтор через ~10 с
  return cache.set;
}
const current = () => cache.set;
const currentMap = () => cache.map;
function remember(map){ cache = {set: new Set(Object.keys(map)), map, at: Date.now()}; }

const vinOf = o => (o && typeof o === "object" && typeof o.vin === "string") ? clean(o.vin) : "";
// Весь ответ про скрытую машину (лот/VIN-страница) → true
function blocked(payload, set){
  if(!set || !set.size || !payload || typeof payload !== "object") return false;
  if(set.has(vinOf(payload))) return true;
  return !!(payload.lot && typeof payload.lot === "object" && set.has(vinOf(payload.lot)));
}
// Из списков вырезаем записи со скрытым VIN, из объектов «VIN → данные» — ключи
function scrub(node, set, depth){
  depth = depth || 0;
  if(!set || !set.size || !node || typeof node !== "object" || depth > 5) return node;
  if(Array.isArray(node)) return node.filter(x => !(x && typeof x === "object" && !Array.isArray(x) && set.has(vinOf(x)))).map(x => scrub(x, set, depth + 1));
  const out = {};
  for(const k of Object.keys(node)){
    if(VIN_RE.test(k) && set.has(k)) continue;
    out[k] = scrub(node[k], set, depth + 1);
  }
  return out;
}
// Оборачивает response.json так, чтобы ответ проходил через blocked/scrub
function guardResponse(response, set){
  if(!set || !set.size || typeof response.json !== "function") return;
  const orig = response.json.bind(response);
  response.json = payload => {
    try{
      if(blocked(payload, set)){ response.status(404); return orig({ok:false, notFound:true, error:"not found"}); }
      return orig(scrub(payload, set));
    }catch(_){ return orig(payload); }
  };
}
module.exports = {KEY, clean, isVin, fromRows, load, current, currentMap, remember, blocked, scrub, guardResponse};
