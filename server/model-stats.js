// Сводка по проданным лотам модели (для страницы /models/<slug>). Чистые функции — без сети и базы.

function pct(sorted, p){
  if(!sorted.length) return 0;
  if(sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
const round50 = n => Math.round(n / 50) * 50;
const stat = vals => {
  const s = vals.slice().sort((a, b) => a - b);
  return {n:s.length, median:round50(pct(s, 0.5)), p25:round50(pct(s, 0.25)), p75:round50(pct(s, 0.75))};
};

// Группы повреждений (как пишет площадка в «Primary Damage») → ключ для сводки
function damageKey(raw){
  const d = String(raw || "").toLowerCase().trim();
  if(!d || d === "unknown") return "";
  if(/front/.test(d)) return "front";
  if(/rear/.test(d)) return "rear";
  if(/side/.test(d)) return "side";
  if(/hail/.test(d)) return "hail";
  if(/mechanical|engine|transmission/.test(d)) return "mechanical";
  if(/normal wear|minor dent|scratch|vandal|stripped|top/.test(d)) return "minor";
  return "other";
}

/**
 * rows: [{final_bid, year, odometer_mi, damage, sale_date}] — проданные лоты (цена молотка, без сборов).
 * Возвращает null, если данных меньше minN.
 */
function summarize(rows, {minN = 30, minYearN = 5, minDamageN = 8} = {}){
  const sales = (rows || []).filter(r => Number(r.final_bid) > 0);
  if(sales.length < minN) return null;
  const all = stat(sales.map(r => Number(r.final_bid)));
  const miles = sales.map(r => Number(r.odometer_mi)).filter(m => m > 100 && m < 500000).sort((a, b) => a - b);
  const byYear = new Map();
  for(const r of sales){
    const y = Number(r.year);
    if(!(y >= 1990 && y <= 2100)) continue;
    if(!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(Number(r.final_bid));
  }
  const years = [...byYear.entries()].filter(([, v]) => v.length >= minYearN)
    .map(([year, v]) => ({year, ...stat(v)})).sort((a, b) => b.year - a.year).slice(0, 12);
  const byDmg = new Map();
  for(const r of sales){
    const k = damageKey(r.damage);
    if(!k) continue;
    if(!byDmg.has(k)) byDmg.set(k, []);
    byDmg.get(k).push(Number(r.final_bid));
  }
  const damages = [...byDmg.entries()].filter(([, v]) => v.length >= minDamageN)
    .map(([key, v]) => ({key, ...stat(v), share:Math.round(v.length / sales.length * 100)}))
    .sort((a, b) => b.n - a.n).slice(0, 6);
  const dates = sales.map(r => Date.parse(r.sale_date)).filter(Number.isFinite).sort((a, b) => a - b);
  const auctions = {copart:0, iaai:0};
  for(const r of sales){ const a = String(r.auction || "").toLowerCase(); if(a in auctions) auctions[a]++; }
  // Последние продажи (строки приходят от новых к старым): ссылки на страницы лотов — внутренняя перелинковка и свежий уникальный контент
  const recent = sales.filter(r => r.lot && /^(copart|iaai)$/i.test(String(r.auction || ""))).slice(0, 10)
    .map(r => ({price:round50(Number(r.final_bid)), year:Number(r.year) || 0, miles:Number(r.odometer_mi) > 100 ? Math.round(Number(r.odometer_mi) / 100) * 100 : 0,
      date:String(r.sale_date || "").slice(0, 10), damage:damageKey(r.damage), auction:String(r.auction).toLowerCase(), lot:String(r.lot), title:String(r.title || ""), vin:String(r.vin || "")}));
  return {
    n:all.n, median:all.median, p25:all.p25, p75:all.p75,
    medianMiles:miles.length >= 10 ? Math.round(pct(miles, 0.5) / 100) * 100 : 0,
    years, damages, auctions, recent,
    from:dates.length ? new Date(dates[0]).toISOString().slice(0, 10) : "",
    to:dates.length ? new Date(dates[dates.length - 1]).toISOString().slice(0, 10) : ""
  };
}

/**
 * Статистика продаж ПОХОЖИХ машин для страницы лота (внизу, на всю ширину).
 * pool: строки пула проданных ({final_bid, year, odometer_mi, fuel_id, fuel_x, dmg, auction, lot, ca, date}).
 * Берём тот же кузов (диапазон лет поколения), страну (США / Канада — валюты разные) и топливо (если таких ≥8).
 * null — если похожих меньше 5.
 */
function lotStats(pool, {year = 0, odo = 0, country = "us", genFrom = 0, genTo = 0, fuelId = 0, effFuel = r => Number(r.fuel_x) || Number(r.fuel_id) || 0, coef = 0, rowCoef = null, modelId = 0} = {}){
  let rows = (pool || []).filter(r => Number(r.final_bid) > 0 && !!r.ca === (country === "ca"));
  if(genFrom){
    const top = genTo || 9999;
    rows = rows.filter(r => r.year >= genFrom && r.year <= top);
  }else if(year){
    rows = rows.filter(r => Math.abs(r.year - year) <= 2);
  }
  let fuelNote = "";
  if(fuelId){
    const same = rows.filter(r => effFuel(r) === Number(fuelId));
    if(same.length >= 8) rows = same;
    else if(rows.some(r => effFuel(r) && effFuel(r) !== Number(fuelId))) fuelNote = "mixed";
  }
  if(rows.length < 5) return null;
  // Рестайлинг: сравниваем дорестайлинг с дорестайлингом, рестайлинг с рестайлингом (≥ 6 продаж на своей стороне, иначе не режем)
  const FL = require("./facelifts");
  const flNarrow = year && modelId ? FL.narrow(rows, modelId, year, 6) : {rows, matched:false};
  if(flNarrow.matched) rows = flNarrow.rows;
  const flLabel = year && modelId ? FL.label(modelId, year, genFrom, genTo) : "";
  const genRows = rows;
  // 06.12.2026 (Федор: «медиана по всей модели, а нужно по ПОХОЖЕЙ машине — год как минимум»): основная статистика — по самым похожим продажам.
  // Ступени: тот же год + близкий пробег → тот же год → год ±1 (с пробегом) → год ±1 → год ±2 → весь кузов. Берём первую, где ≥ MIN_SIM продаж.
  const MIN_SIM = 10;
  const miLo = odo > 0 ? Math.max(0, Math.round(odo * 0.6 - 8000)) : 0, miHi = odo > 0 ? Math.round(odo * 1.5 + 8000) : 0;
  const byMi = r => odo > 0 && Number(r.odometer_mi) > 100 && Number(r.odometer_mi) >= miLo && Number(r.odometer_mi) <= miHi;
  const within = d => genRows.filter(r => Math.abs((Number(r.year) || 0) - year) <= d);
  let scoped = genRows, scope = {kind:"gen"};
  if(year){
    const tiers = [
      [within(0).filter(byMi), {kind:"ymi", yearFrom:year, yearTo:year, miFrom:miLo, miTo:miHi}],
      [within(0), {kind:"y", yearFrom:year, yearTo:year}],
      [within(1).filter(byMi), {kind:"ymi", yearFrom:year - 1, yearTo:year + 1, miFrom:miLo, miTo:miHi}],
      [within(1), {kind:"y", yearFrom:year - 1, yearTo:year + 1}],
      [within(2), {kind:"y", yearFrom:year - 2, yearTo:year + 2}]
    ];
    // Состояние (06.12.2026, Федор: «ориентир ставки правильный, а статистика ниже» — в выборке были сильно битые лоты за $1–2 тыс.):
    // сужаем по шкале conditionCoef (та же, что у «Ориентира»), окно 0.1 → 0.2 → 0.35, если осталось ≥ MIN_COND. Сначала ступени С состоянием, потом без.
    const MIN_COND = 8;
    const narrow = list => {
      if(!(coef > 0) || typeof rowCoef !== "function") return null;
      const withC = list.map(r => [r, rowCoef(r)]).filter(x => x[1] != null);
      if(withC.length < MIN_COND) return null;
      for(const w of [0.1, 0.2, 0.35]){ const near = withC.filter(x => Math.abs(x[1] - coef) <= w).map(x => x[0]); if(near.length >= MIN_COND) return {rows:near, win:w}; }
      return null;
    };
    let done = false;
    if(coef > 0 && typeof rowCoef === "function"){
      for(const [list, sc] of tiers){
        if(odo <= 0 && sc.kind === "ymi") continue;
        const nr = narrow(list);
        if(nr){ scoped = nr.rows; scope = {...sc, cond:true}; done = true; break; }
      }
    }
    if(!done) for(const [list, sc] of tiers){ if(odo <= 0 && sc.kind === "ymi") continue; if(list.length >= MIN_SIM){ scoped = list; scope = sc; break; } }
  }
  rows = scoped;
  const vals = rows.map(r => Number(r.final_bid)).sort((a, b) => a - b);
  const cut = Math.floor(vals.length * 0.05);
  const trimmed = vals.slice(cut, vals.length - cut);
  const mean = trimmed.reduce((a, b) => a + b, 0) / trimmed.length;
  const pick = (r) => r ? {price:Number(r.final_bid), year:r.year, lot:r.lot, auction:r.auction, date:r.date, miles:r.odometer_mi, damage:r.dmg} : null;
  let hi = rows[0], lo = rows[0];
  for(const r of rows){ if(r.final_bid > hi.final_bid) hi = r; if(r.final_bid < lo.final_bid) lo = r; }
  // Распределение цен: 8 корзин между 2-м и 98-м перцентилем (выбросы не растягивают шкалу)
  const lowB = pct(vals, 0.02), highB = Math.max(pct(vals, 0.98), lowB + 1);
  const buckets = 8, step = (highB - lowB) / buckets;
  const counts = new Array(buckets).fill(0);
  for(const v of vals){ counts[Math.max(0, Math.min(buckets - 1, Math.floor((v - lowB) / step)))]++; }
  // По годам выпуска (≥3 продаж) — по ВСЕМУ кузову: контекст «как цена зависит от года»
  const byYear = new Map();
  for(const r of genRows){ if(!(r.year >= 1990)) continue; if(!byYear.has(r.year)) byYear.set(r.year, []); byYear.get(r.year).push(Number(r.final_bid)); }
  const years = [...byYear.entries()].filter(([, v]) => v.length >= 3).map(([y, v]) => ({year:y, ...stat(v)})).sort((a, b) => b.year - a.year).slice(0, 8);
  // Самые похожие недавние продажи (год и пробег ближе — выше), 8 шт.
  const score = r => Math.abs((r.year || year) - year) + (odo && r.odometer_mi ? Math.abs(r.odometer_mi - odo) / 40000 : 0);
  const recentPool = rows.length >= 8 ? rows : genRows;
  const recent = recentPool.filter(r => r.lot && r.auction).slice().sort((a, b) => score(a) - score(b) || String(b.date).localeCompare(String(a.date))).slice(0, 8).map(pick);
  const dates = rows.map(r => Date.parse(r.date)).filter(Number.isFinite).sort((a, b) => a - b);
  const yearAgo = Date.now() - 365 * 86400e3;
  const genVals = genRows.map(r => Number(r.final_bid)).sort((a, b) => a - b);
  // 16.12.2026 (Федор: «лоты подешевели или держатся в цене»): динамика медианы — последние 6 мес. против предыдущих 6 мес. + по кварталам.
  // Берём самые похожие продажи, если их ≥ 12, иначе весь кузов. Окна по ≥ 5 продаж, иначе тренд не показываем (null).
  const trendRows = (rows.length >= 12 ? rows : genRows).filter(r => Number.isFinite(Date.parse(r.date)));
  const trend = (() => {
    const DAY = 86400e3, now = Date.now();
    const inWin = (a, b) => trendRows.filter(r => { const t = Date.parse(r.date); return t > now - b * DAY && t <= now - a * DAY; }).map(r => Number(r.final_bid)).sort((x, y) => x - y);
    const cur = inWin(0, 183), prev = inWin(183, 366);
    if(cur.length < 5 || prev.length < 5) return null;
    const mc = pct(cur, 0.5), mp = pct(prev, 0.5);
    if(!(mp > 0)) return null;
    const change = Math.round((mc / mp - 1) * 100);
    const quarters = [];
    for(let q = 3; q >= 0; q--){
      const v = inWin(q * 91, (q + 1) * 91);
      if(v.length >= 3) quarters.push({from:new Date(now - (q + 1) * 91 * DAY).toISOString().slice(0, 10), n:v.length, median:round50(pct(v, 0.5))});
    }
    return {basis:rows.length >= 12 ? "similar" : "gen", recent:{n:cur.length, median:round50(mc)}, prev:{n:prev.length, median:round50(mp)}, pct:change,
      dir:change <= -4 ? "down" : change >= 4 ? "up" : "flat", quarters};
  })();
  return {
    n:rows.length, median:round50(pct(vals, 0.5)), mean:round50(mean), p25:round50(pct(vals, 0.25)), p75:round50(pct(vals, 0.75)),
    max:pick(hi), min:pick(lo), last12m:dates.filter(t => t >= yearAgo).length,
    from:dates.length ? new Date(dates[0]).toISOString().slice(0, 10) : "", to:dates.length ? new Date(dates[dates.length - 1]).toISOString().slice(0, 10) : "",
    hist:{from:Math.round(lowB), to:Math.round(highB), counts}, years, near:null,
    scope:{...scope, facelift:flNarrow.matched ? flLabel : ""}, gen:{n:genRows.length, median:round50(pct(genVals, 0.5))},
    genFrom, genTo, fuelNote, recent, trend
  };
}

module.exports = {summarize, damageKey, pct, lotStats};
