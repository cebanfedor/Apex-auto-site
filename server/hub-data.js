// Данные SEO-хабов: читаем сводную таблицу hub_stats (её раз в сутки пересчитывает pg_cron, см. supabase/migrations/20261223_hub_stats.sql).
// Страницы никогда не считают статистику на лету — только читают ~3 тыс. готовых строк. Кэш в памяти 30 минут.
const supabase = require("./supabase");

const TTL_MS = 30 * 60e3;
let cache = null;

// Пороги: ниже — страница отдаётся с noindex и не попадает в карту сайта и списки (тонкий контент).
const MIN = {make:{sold:50, live:100}, state:{total:100}, damage:{sold:100}};

async function loadAll(){
  if(cache && Date.now() - cache.at < TTL_MS) return cache;
  // PostgREST отдаёт не больше 1000 строк за запрос (max-rows) — читаем страницами по 1000 в стабильном порядке
  const rows = [];
  for(let off = 0; off < 10000; off += 1000){
    const part = await supabase.rest(`/hub_stats?select=kind,k1,k2,live,sold,med,p25,p75,extra,updated_at&order=kind,k1,k2&limit=1000&offset=${off}`);
    if(!Array.isArray(part)) throw new Error("hub_stats unavailable");
    rows.push(...part);
    if(part.length < 1000) break;
  }
  const by = {make:new Map(), model:[], state:new Map(), damage:new Map(), make_damage:[]};
  let updated = "";
  for(const r of rows){
    if(r.updated_at && r.updated_at > updated) updated = r.updated_at;
    if(r.kind === "make") by.make.set(Number(r.k1), r);
    else if(r.kind === "state") by.state.set(r.k1, r);
    else if(r.kind === "damage") by.damage.set(r.k1, r);
    else if(r.kind === "model") by.model.push(r);
    else if(r.kind === "make_damage") by.make_damage.push(r);
  }
  cache = {at:Date.now(), by, updated, empty:rows.length === 0};
  return cache;
}

const indexableMake = r => !!r && ((r.sold || 0) >= MIN.make.sold || (r.live || 0) >= MIN.make.live);
const indexableState = r => !!r && ((r.sold || 0) + (r.live || 0)) >= MIN.state.total;
const indexableDamage = r => !!r && (r.sold || 0) >= MIN.damage.sold;

module.exports = {loadAll, indexableMake, indexableState, indexableDamage, MIN};
