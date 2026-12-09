// Канада (OpenLane): собственный архив итогов торгов и «типичная доля ставки от рынка» (09.12.2026).
// Провайдер цену продажи не отдаёт — копим последнюю ставку лотов перед окончанием торгов (крон caarchive, каждые 10 мин).
const ogc = require("./og-catcar");

const HORIZON_MS = 100 * 60e3;        // собираем лоты, у которых торги закончатся в ближайшие 100 минут
const MAX_PAGES = 8;                  // 8 × 50 = 400 лотов за прогон (торги идут пачками по времени окончания)
const MIN_SAMPLES_DEAL = 100;         // пока в архиве меньше таких записей — «выгодные» не объявляем

function num(x){ const n = Number(x); return Number.isFinite(n) && n > 0 ? n : 0; }

function rowOf(car){
  const ls = ogc.defaultListing(car);
  if(!ls || !car || !car.id) return null;
  const sd = ls.source_data || {}, oa = sd.openlane_auction || {};
  const t = Date.parse(ls.auction_at || oa.ends_at || "");
  if(!Number.isFinite(t)) return null;
  const ends = new Date(t).toISOString();
  const start = num(sd.starting_bid || oa.start_price);
  const bid = num(ls.current_bid);
  const grade = Number(sd.condition_grade);
  return {
    id: `${car.id}|${ends.slice(0, 16)}`, car_id: String(car.id), vin: car.vin ? String(car.vin).toUpperCase().slice(0, 19) : null,
    year: Number(car.year) || null, brand: car.brand && car.brand.name || null, model: car.model && car.model.name || null,
    badge: car.badge ? String(car.badge).slice(0, 60) : null, odometer: num(ls.odometer) || null, ends_at: ends,
    channel: sd.auction_channel || oa.channel || null, listing_type: oa.listing_type || null,
    start_bid: start || null, last_bid: bid || null, reserve: num(sd.reserve_price || oa.reserve_price) || null,
    market_avg: num(sd.market_price_average) || null, market_min: num(sd.market_price_min) || null, market_max: num(sd.market_price_max) || null,
    grade: Number.isFinite(grade) && grade > 0 ? grade : null, has_accident: sd.has_accident == null ? null : !!sd.has_accident,
    fuel_id: car.fuel && car.fuel.id || null, had_bids: bid > 0 && bid > start, updated_at: new Date().toISOString(),
  };
}

function quantile(sorted, p){
  if(!sorted.length) return null;
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
// Сводка по строкам архива: доли ставки от рынка и сами ставки
function summarize(rows){
  const bids = rows.filter(r => r.had_bids && r.last_bid > 0);
  const ratios = bids.filter(r => r.market_avg > 0).map(r => r.last_bid / r.market_avg).filter(x => x > 0.03 && x < 2.5).sort((a, b) => a - b);
  const vals = bids.map(r => r.last_bid).sort((a, b) => a - b);
  return {
    n: rows.length, withBids: bids.length, bidShare: rows.length ? bids.length / rows.length : 0,
    bid: vals.length ? {p25: Math.round(quantile(vals, .25)), median: Math.round(quantile(vals, .5)), p75: Math.round(quantile(vals, .75))} : null,
    ratio: ratios.length >= 5 ? {n: ratios.length, p25: quantile(ratios, .25), median: quantile(ratios, .5), p75: quantile(ratios, .75)} : null,
  };
}

// Выгодность лота: текущая ставка / рыночная ≤ нижней четверти исторических долей (и в архиве достаточно данных)
function dealVerdict(row, overall){
  if(!row || !row.had_bids || !(row.market_avg > 0) || !overall || !overall.ratio || overall.ratio.n < MIN_SAMPLES_DEAL) return null;
  const ratio = row.last_bid / row.market_avg;
  if(!(ratio > 0.03) || ratio > overall.ratio.p25) return null;
  return {ratio, p25: overall.ratio.p25, median: overall.ratio.median};
}

// Один прогон сборщика. search(page) → массив машин (по sort=auction_nearest, по возрастанию времени окончания).
async function collect({search, upsert, now = Date.now(), budgetMs = 35000}){
  const t0 = Date.now(), out = {pages: 0, seen: 0, written: 0, rows: []};
  for(let page = 1; page <= MAX_PAGES && Date.now() - t0 < budgetMs; page++){
    const items = await search(page);
    if(!Array.isArray(items) || !items.length) break;
    out.pages++; out.seen += items.length;
    const rows = items.map(rowOf).filter(r => r && Date.parse(r.ends_at) <= now + HORIZON_MS && Date.parse(r.ends_at) > now - 5 * 60e3);
    if(rows.length){ await upsert(rows); out.written += rows.length; out.rows.push(...rows); }
    const lastEnd = rowOf(items[items.length - 1]);
    if(lastEnd && Date.parse(lastEnd.ends_at) > now + HORIZON_MS) break;     // дальше — торги позже горизонта
  }
  return out;
}

module.exports = {rowOf, summarize, dealVerdict, collect, quantile, HORIZON_MS, MIN_SAMPLES_DEAL};
