// «Выгодные лоты» (06.12.2026, Федор: «сам кидай в телеграм интересные лоты, где ориентир ставки сильно ниже,
// чем средняя цена на похожие»). Чистая логика без сети: отбор кандидатов, сравнение «ориентира» с типичной ценой
// похожих проданных, текст сообщения менеджеру. Данные приносит api/auctions.js (runBargainScan).
"use strict";

// Пороги (настраиваются в одном месте)
const CFG = {
  minYear: 2018,                 // старше — не интересно (правило сайта: фокус 2017+)
  minLeadMs: 90 * 60e3,          // торги не раньше чем через 1,5 ч — успеть открыть лот и решить
  maxLeadMs: 30 * 3600e3,        // и не дальше 30 ч — иначе сообщение устареет
  minSimilar: 8,                 // сколько проданных похожих нужно для уверенной «средней цены»
  minGapPct: 0.22,               // ориентир ниже средней цены похожих минимум на 22%
  minGapUsd: 1500,               // и минимум на $1500 в деньгах
  maxRepairToAcv: 0.30,          // оценка ремонта ≤ 30% ACV (если известна)
  bidMaxOfBandHi: 1.0            // текущая ставка не выше верха вилки (иначе уже не выгодно)
};

const NOT_CAR = /bike|motorcycle|moped|scooter|atv|quad|snowmobile|watercraft|jet ?ski|trailer|boat/i;
const HEAVY = /all over|roll ?over|undercarriage|frame|burn|fire|flood|water|strip|biohazard|mechanical|stripped/i;
const JUNK_DOC = /non-?repairable|cert(ificate)?\s*of\s*destruction|junk|parts?\s*only|for\s*parts|dismantle|scrap|bill\s*of\s*sale/i;

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// Можно ли лот вообще рассматривать. Возвращает null (подходит) или короткую причину отказа.
function reject(lot, nowMs){
  nowMs = nowMs || Date.now();
  if(!lot || !lot.id) return "no_id";
  if(String(lot.auction || "").toLowerCase() !== "copart" && String(lot.auction || "").toLowerCase() !== "iaai") return "auction";
  if(num(lot.year) < CFG.minYear) return "year";
  if(!lot.makeId || !lot.modelId) return "no_model";
  if(NOT_CAR.test(`${lot.body || ""} ${lot.vehicleType || ""} ${lot.title || ""}`)) return "not_car";
  if(/,\s*canada\s*$|\b(ontario|quebec|alberta|british columbia|manitoba|saskatchewan|nova scotia|new brunswick)\b/i.test(String(lot.location || "")) || String(lot.currency || "").toUpperCase() === "CAD") return "canada";
  const ms = Date.parse(lot.auctionDate || "");
  if(!Number.isFinite(ms)) return "no_date";
  if(ms - nowMs < CFG.minLeadMs) return "too_soon";
  if(ms - nowMs > CFG.maxLeadMs) return "too_far";
  if(String(lot.condition || "").toLowerCase() !== "run_and_drives") return "not_running";
  const dmg = `${lot.primaryDamage || ""} ${lot.secondaryDamage || ""} ${lot.damage || ""}`;
  if(HEAVY.test(dmg)) return "heavy_damage";
  if(JUNK_DOC.test(`${lot.document || ""} ${lot.title || ""}`)) return "junk_title";
  const acv = num(lot.estimatedRetailValue), rep = num(lot.repairCost);
  if(acv > 1000 && rep > 0 && rep / acv > CFG.maxRepairToAcv) return "repair_high";
  return null;
}

// Параметры для computeCompsForQ — зеркало клиентского compsParamsFor (auctions.js), только нужное для оценки.
function compsQuery(lot){
  const dmg = String(lot.damage || "").split(/\s+\/\s+/);
  const d1 = lot.primaryDamage || dmg[0] || "", d2 = lot.secondaryDamage || dmg[1] || "";
  const dmgTxt = `${d1} ${d2}`.toLowerCase();
  const cornerHit = /\bfront end\b/.test(String(d1).toLowerCase()) && /\b(left|right) front\b/.test(String(d2).toLowerCase())
    || /\brear end\b/.test(String(d1).toLowerCase()) && /\b(left|right) rear\b/.test(String(d2).toLowerCase());
  const d2ok = d2 && d2 !== "-" && !/unknown|none|normal/.test(String(d2).toLowerCase());
  const multi = !cornerHit && (/&|,|\band\b|\+/.test(dmgTxt) || d2ok);
  const cq = !multi ? "good" : "mid";          // кандидаты уже «на ходу» и без тяжёлого (см. reject)
  const o = {
    action: "comps", manufacturer_id: String(lot.makeId), model_id: String(lot.modelId),
    year: String(lot.year || ""), odometer: lot.odometer ? String(lot.odometer) : "",
    fuel: lot.fuel ? String(lot.fuel) : "", fuel_x: lot.fuelKind ? String(lot.fuelKind) : "",
    generation_id: lot.generationId ? String(lot.generationId) : "",
    run: "1", cq,
    dmg: String(d1).slice(0, 60), dmg2: d2ok ? String(d2).slice(0, 60) : "",
    cond: String(lot.condition || "").slice(0, 40), doc: String(lot.document || "").slice(0, 60),
    make_name: String(lot.make || "").slice(0, 40), model_name: String(lot.model || "").slice(0, 40),
    title: String(lot.title || "").slice(0, 80), gen: String(lot.generationName || "").slice(0, 60),
    lot_id: String(lot.id).slice(0, 80), auction: String(lot.auction || "").slice(0, 10),
    state: String(lot.stateCode || "").slice(0, 10), loc: String(lot.location || "").slice(0, 80)
  };
  if(num(lot.estimatedRetailValue) > 500) o.acv = String(Math.round(num(lot.estimatedRetailValue)));
  else if(num(lot.cleanWholesalePrice) > 500 && String(lot.auction || "").toLowerCase() === "copart") o.acv = String(Math.round(num(lot.cleanWholesalePrice) * 0.94));
  if(lot.airbags) o.airbags = String(lot.airbags).slice(0, 30);
  if(lot.keys) o.keys = String(lot.keys).slice(0, 20);
  if(num(lot.repairCost) > 0) o.repair = String(Math.round(num(lot.repairCost)));
  // bid/reserve намеренно НЕ шлём: иначе computeCompsForQ пишет «опровержения» в guide_miss от нашего сканера
  return o;
}

// band — ответ computeCompsForQ ({p25,p75,median}); typical — computeComps без состояния ({count,trueMedian,...}).
// Возвращает описание «выгодного» лота или null.
function evaluate(lot, band, typical){
  if(!band || !(band.median > 0) || !typical || !(typical.count >= CFG.minSimilar) || !(typical.trueMedian > 0)) return null;
  const mid = band.median, avg = typical.trueMedian;
  const gapUsd = avg - mid, gapPct = gapUsd / avg;
  if(gapPct < CFG.minGapPct || gapUsd < CFG.minGapUsd) return null;
  const bid = num(lot.currentBid);
  if(bid > 0 && band.p75 > 0 && bid > band.p75 * CFG.bidMaxOfBandHi) return null;
  return {
    lo: band.p25, hi: band.p75, mid, avg: Math.round(avg), similar: typical.count,
    gapUsd: Math.round(gapUsd), gapPct: Math.round(gapPct * 100),
    bid, bidBelow: bid > 0 && bid <= band.p25,
    score: gapUsd * (typical.count >= 20 ? 1 : 0.8)
  };
}

const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const usd = v => "$" + Math.round(num(v)).toLocaleString("en-US");
function whenText(ms){
  try{
    return new Date(ms).toLocaleString("ru-RU", {timeZone: "Europe/Chisinau", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
  }catch(_){ return ""; }
}

function message(lot, d){
  const ms = Date.parse(lot.auctionDate || "");
  const odo = num(lot.odometer) ? Math.round(num(lot.odometer)).toLocaleString("en-US") + " миль" : "пробег не указан";
  const dmg = [lot.primaryDamage, lot.secondaryDamage].filter(x => x && x !== "-").join(" / ") || lot.damage || "—";
  const L = [];
  L.push(`💎 <b>Возможная выгодная покупка</b>`);
  L.push(`<b>${esc(lot.title || (lot.year + " " + lot.make + " " + lot.model))}</b> · ${esc(String(lot.auction || "").toUpperCase())} ${esc(lot.lot || "")}`);
  L.push(`${esc(odo)} · ${esc(dmg)}${lot.location ? " · " + esc(lot.location) : ""}`);
  L.push(`Торги: ${esc(whenText(ms))}${d.bid ? " · ставка сейчас " + usd(d.bid) + (d.bidBelow ? " (ниже ориентира)" : "") : " · ставок пока нет"}`);
  L.push("");
  L.push(`Ориентир ставки: <b>${usd(d.lo)}–${usd(d.hi)}</b>`);
  L.push(`Похожие проданные (тот же год и пробег, ${d.similar} шт.): в среднем <b>${usd(d.avg)}</b>`);
  L.push(`Разница: <b>−${usd(d.gapUsd)} (−${d.gapPct}%)</b>`);
  L.push("");
  L.push("Проверьте фото и оценку ремонта: ориентир может быть ниже и из-за состояния, которого цифры не видят.");
  return L.join("\n");
}

module.exports = {CFG, reject, compsQuery, evaluate, message};
