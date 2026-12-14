// «Выгодные лоты» (06.12.2026, Федор: «сам кидай в телеграм интересные лоты, где ориентир ставки сильно ниже,
// чем средняя цена на похожие»). Чистая логика без сети: отбор кандидатов, сравнение «ориентира» с типичной ценой
// похожих проданных, текст сообщения менеджеру. Данные приносит api/auctions.js (runBargainScan).
"use strict";
const priceGuide = require("./price-guide");

// Пороги (настраиваются в одном месте)
const CFG = {
  minYear: 2018,                 // старше — не интересно (правило сайта: фокус 2017+)
  minLeadMs: 90 * 60e3,          // торги не раньше чем через 1,5 ч — успеть открыть лот и решить
  maxLeadMs: 30 * 3600e3,        // и не дальше 30 ч — иначе сообщение устареет
  minSimilar: 8,                 // сколько проданных похожих нужно для уверенной «средней цены»
  minGapPct: 0.22,               // ориентир ниже средней цены похожих минимум на 22%
  minGapUsd: 1500,               // и минимум на $1500 в деньгах
  maxRepairToAcv: 0.30,          // оценка ремонта ≤ 30% ACV (если известна)
  minMid: 4000,                  // середина вилки ориентира не ниже $4 000
  bidMaxOfBandHi: 1.0            // текущая ставка не выше верха вилки (иначе уже не выгодно)
};

const NOT_CAR = /bike|motorcycle|moped|scooter|atv|quad|snowmobile|watercraft|jet ?ski|trailer|boat/i;
const HEAVY = /all over|roll ?over|undercarriage|frame|burn|fire|flood|water|strip|biohazard|mechanical|stripped/i;
const JUNK_DOC = /non-?repairable|cert(ificate)?\s*of\s*destruction|junk|parts?\s*only|for\s*parts|dismantle|scrap|bill\s*of\s*sale/i;

// 09.12.2026 (Федор: «ты кидаешь хлам: перекупы, пустая комплектация, большой двигатель — пойми, что интересно молдавскому рынку»).
// Профиль спроса Молдовы: ходовые марки, двигатель до 3.0 л (акциз растёт с объёмом), не базовая комплектация, не грузовые/пикапы/фургоны,
// только настоящие страховые продавцы (не дилеры/частники/прокат) и машины без богатой истории перепродаж.
const MD_MAKES = /^(toyota|lexus|honda|acura|hyundai|kia|genesis|volkswagen|vw|audi|bmw|mercedes|mercedes-benz|porsche|mini|mazda|subaru|tesla|volvo|nissan|ford|chevrolet)$/i;
// из «широких» марок берём только то, что реально покупают в Молдове
const MD_MODEL_ONLY = {
  ford: /\b(escape|edge|fusion|mustang mach|mach-e|bronco sport|focus|fiesta|kuga)\b/i,
  chevrolet: /\b(bolt|volt|equinox|malibu|cruze)\b/i,
  nissan: /\b(leaf|rogue|altima|qashqai|x-trail|juke|sentra)\b/i
};
const NOT_MD_BODY = /pickup|truck|van\b|cargo|chassis|bus|cutaway/i;
const NOT_MD_TITLE = /cargo|promaster|transit|express|sprinter|\bnv\d|savana|ram \d|sierra|silverado|f-?\d{3}|ranger|colorado|canyon|frontier|tacoma|tundra|ridgeline|titan|maverick|santa cruz|gladiator|raptor|\bsrt\b|hellcat|trackhawk/i;
// базовые комплектации (последний значимый токен названия): L/LS/LX/S/XL/WT/Base …
const BASE_TRIM = new Set(["base", "l", "ls", "lx", "s", "xl", "wt", "st", "e", "dx", "ce", "work", "tradesman", "standard"]);
const DRIVE_TOK = new Set(["awd", "fwd", "rwd", "4wd", "2wd", "4x4", "2x4", "4matic", "xdrive", "quattro", "sdrive", "4motion", "automatic", "manual", "cvt"]);
const MD_MAX_L = 3.0;
function engineLiters(lot){
  const m = String(lot.engine || "").match(/(\d{1,2}\.\d)\s*l\b/i);
  return m ? Number(m[1]) : 0;
}
function isElectric(lot){ return Number(lot.fuelKind) === 2 || /electric/i.test(String(lot.fuel || lot.engine || "")); }
function baseTrim(lot){
  const toks = String(lot.title || "").toLowerCase().replace(/[^a-z0-9+\- ]/g, " ").split(/\s+/).filter(Boolean);
  while(toks.length && DRIVE_TOK.has(toks[toks.length - 1])) toks.pop();
  const last = toks[toks.length - 1] || "";
  const model = String(lot.model || "").toLowerCase().split(/\s+/).pop();
  return toks.length > 3 && last !== model && BASE_TRIM.has(last);
}
function marketReject(lot){
  const make = String(lot.make || "").trim().toLowerCase();
  if(!MD_MAKES.test(make)) return "md_make";
  const only = MD_MODEL_ONLY[make];
  if(only && !only.test(`${lot.model || ""} ${lot.title || ""}`)) return "md_model";
  if(NOT_MD_BODY.test(String(lot.body || "")) || NOT_MD_TITLE.test(String(lot.title || ""))) return "md_body";
  if(!isElectric(lot)){
    const l = engineLiters(lot);
    if(!(l > 0)) return "md_engine_unknown";
    if(l > MD_MAX_L) return "md_engine_big";
  }
  if(baseTrim(lot)) return "md_base_trim";
  // только страховые: у дилеров/частников/проката много перепродаж и «пустых» машин
  const st = String(lot.sellerType || "");
  if(!(/insurance/i.test(st) && !/non.?insurance/i.test(st))) return "md_seller";
  if(/\b(sixt|turo|avis|hertz|enterprise|budget rent|national car|alamo|thrifty|zipcar|getaround|u-?haul|ryder|penske|firefly|payless|fox rent)/i.test(String(lot.seller || ""))) return "md_seller";
  if(lot.resale === 1 || lot.resale === 2) return "resale";
  return null;
}
// История VIN из vin_hist: прошлые заходы, кроме текущего дня. Перекуп = были продажи или ≥2 непроданных захода.
function historyReject(entries, curDayIso, nowMs){
  nowMs = nowMs || Date.now();
  const cur = String(curDayIso || "").slice(0, 10);
  let rounds = 0, sold = 0;
  for(const e of Array.isArray(entries) ? entries : []){
    if(!e) continue;
    const t = Date.parse(e.date || "");
    if(String(e.date || "").slice(0, 10) === cur || (Number.isFinite(t) && t > nowMs)) continue;
    rounds++;
    const st = String(e.status || "");
    if(/sold/i.test(st) && !/not.?sold|unsold/i.test(st)) sold++;
  }
  if(sold > 0) return "resold";
  if(rounds >= 2) return "many_rounds";
  return null;
}

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// Можно ли лот вообще рассматривать. Возвращает null (подходит) или короткую причину отказа.
function reject(lot, nowMs, opts){
  nowMs = nowMs || Date.now();
  const maxLead = (opts && opts.maxLeadMs) || CFG.maxLeadMs;
  if(!lot || !lot.id) return "no_id";
  if(String(lot.auction || "").toLowerCase() !== "copart" && String(lot.auction || "").toLowerCase() !== "iaai") return "auction";
  if(num(lot.year) < CFG.minYear) return "year";
  if(!lot.makeId || !lot.modelId) return "no_model";
  if(NOT_CAR.test(`${lot.body || ""} ${lot.vehicleType || ""} ${lot.title || ""}`)) return "not_car";
  if(/,\s*canada\s*$|\b(ontario|quebec|alberta|british columbia|manitoba|saskatchewan|nova scotia|new brunswick)\b/i.test(String(lot.location || "")) || String(lot.currency || "").toUpperCase() === "CAD") return "canada";
  const ms = Date.parse(lot.auctionDate || "");
  if(!Number.isFinite(ms)) return "no_date";
  if(ms - nowMs < CFG.minLeadMs) return "too_soon";
  if(ms - nowMs > maxLead) return "too_far";
  if(String(lot.condition || "").toLowerCase() !== "run_and_drives") return "not_running";
  const dmg = `${lot.primaryDamage || ""} ${lot.secondaryDamage || ""} ${lot.damage || ""}`;
  if(HEAVY.test(dmg)) return "heavy_damage";
  // 08.12.2026 (Федор, Camry 2026 IAAI 46171161: удар спереди + обе стороны, а бот прислал «выгодную покупку»): тяжёлый удар — не кандидат
  if(priceGuide.severeHit(lot.primaryDamage, lot.secondaryDamage)) return "severe_hit";
  if(JUNK_DOC.test(`${lot.document || ""} ${lot.title || ""}`)) return "junk_title";
  const acv = num(lot.estimatedRetailValue), rep = trustedRep(lot);
  if(acv > 1000 && rep > 0 && rep / acv > CFG.maxRepairToAcv) return "repair_high";
  return marketReject(lot);
}

// Параметры для computeCompsForQ — зеркало клиентского compsParamsFor (auctions.js), только нужное для оценки.
function compsQuery(lot, extra){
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
  // якорь по прошлым торгам этой машины: ubid — макс. ставка в непроданных раундах, areserve — резерв (не «reserve»: тот пишет опровержения в guide_miss)
  if(extra && extra.ubid > 0) o.ubid = String(Math.round(extra.ubid));
  if(num(lot.sellerReserve) > 0) o.areserve = String(Math.round(num(lot.sellerReserve)));
  // bid/reserve намеренно НЕ шлём: иначе computeCompsForQ пишет «опровержения» в guide_miss от нашего сканера
  return o;
}

// Сигналы выгоды (06.12.2026, Федор выбрал «оба сигнала»; первое правило «ориентир ниже средней цены похожих» на 31 лоте не нашло ничего —
// ориентир у «хороших» лотов выше средней, т.к. в средней есть и убитые машины):
//  A) цена ниже ориентира: Buy Now ≤ 70% низа вилки (можно взять сразу), либо за ≤6 ч до торгов ставка ≤ 50% низа вилки, запас ≥ $1000;
//  B) запас до ACV: (ориентир + оценка ремонта) ≤ 25% ACV и запас ≥ $8000 (обычно отношение 0.28–0.45, медиана 0.35) — целая машина стоит намного больше, чем мы за неё заплатим.
// 08.12.2026 (Федор: «увеличить список вариантов выгодных»): + резерв продавца ниже ориентира, лёгкий ремонт, цена ниже средней по архиву похожих.
// Биты в api_lots.deal_mask (фильтр «Выгодные» на сайте и подписки в Telegram).
const BIT = {buynow:1, bid:2, acv:4, reserve:8, light:16, arch:32};
const KINDS = Object.keys(BIT);
const SIG = {reserveSaving: 1500, lightRepairMax: 0.12, lightRatioMax: 0.40, lightMargin: 5000, lightAcvMin: 10000, archMax: 0.65, archSaving: 1500, buyNowMax: 0.7, bidMax: 0.5, bidWindowMs: 6 * 3600e3, acvRatioMax: 0.25, acvMarginMin: 8000, acvMin: 12000, savingMin: 1000};   // пороги по debug-прогону 06.12: при 0.85/0.35 срабатывало ~50% лотов
// Оценка ремонта из фида, которой можно верить (у тяжёлых ударов она часто неполная — см. priceGuide.trustedRepair)
function trustedRep(lot){ return priceGuide.trustedRepair(lot.repairCost, num(lot.estimatedRetailValue), lot.primaryDamage, lot.secondaryDamage); }
// Макс. ставка в НЕпроданных раундах той же машины (по VIN) за ~5 мес., без текущего раунда — якорь для ориентира (priceGuide.historyAnchor).
function ubidFromEntries(entries, curDayIso, nowMs){
  nowMs = nowMs || Date.now();
  const cur = String(curDayIso || "").slice(0, 10);
  let best = 0;
  for(const e of Array.isArray(entries) ? entries : []){
    if(!e || !/not.?sold|unsold/i.test(String(e.status || "")) || !(num(e.bid) > 0)) continue;
    const t = Date.parse(e.date || "");
    if(Number.isFinite(t) && (t > nowMs || nowMs - t > 150 * 864e5 || String(e.date).slice(0, 10) === cur)) continue;
    best = Math.max(best, num(e.bid));
  }
  return best >= 800 ? Math.round(best) : 0;
}
function acvOf(lot){
  const a = num(lot.estimatedRetailValue);
  if(a > 1000) return a;
  return num(lot.cleanWholesalePrice) > 500 && String(lot.auction || "").toLowerCase() === "copart" ? Math.round(num(lot.cleanWholesalePrice) * 0.94) : 0;
}
// band — ответ computeCompsForQ ({p25,p75,median}); typical (необязательно) — computeComps без состояния ({count,trueMedian}).
function evaluate(lot, band, typical, nowMs){
  if(!band || !(band.median > 0) || !(band.p25 > 0)) return null;
  nowMs = nowMs || Date.now();
  const lo = band.p25, hi = band.p75, mid = band.median;
  if(mid < CFG.minMid) return null;   // дешёвые лоты (середина вилки < $4 000): экономия копеечная, риск разбитой машины высокий
  const bn = num(lot.buyNow), bid = num(lot.currentBid), acv = acvOf(lot), rep = trustedRep(lot);
  const left = Date.parse(lot.auctionDate || "") - nowMs;
  const sig = [];
  if(bn > 0 && bn <= lo * SIG.buyNowMax && mid - bn >= SIG.savingMin) sig.push({kind:"buynow", price:bn, saving:Math.round(mid - bn)});
  // 08.12.2026 (Федор: «убирай сигнал ставки»): у обычных онлайн-торгов ставка до аукциона — стартовая ($25–$250), цену решают в самом торге;
  // ставке верим только у Timed (там ставки идут в реальном времени)
  const bidMeaningful = !!lot.timed;
  if(bidMeaningful && bid > 0 && left > 0 && left <= SIG.bidWindowMs && bid <= lo * SIG.bidMax && mid - bid >= SIG.savingMin) sig.push({kind:"bid", price:bid, saving:Math.round(mid - bid)});
  const ratio = acv > 0 ? (mid + rep) / acv : 0;
  if(acv >= SIG.acvMin && ratio > 0 && ratio <= SIG.acvRatioMax && acv - (mid + rep) >= SIG.acvMarginMin) sig.push({kind:"acv", acv, repair:rep, margin:Math.round(acv - (mid + rep)), ratio:+ratio.toFixed(2)});
  const res = num(lot.sellerReserve);
  // резерв продавца ниже низа вилки: лот уйдёт около резерва, а не по ожидаемой цене
  if(res > 0 && res <= lo && mid - res >= SIG.reserveSaving) sig.push({kind:"reserve", price:res, saving:Math.round(mid - res)});
  // лёгкий ремонт при дешёвом ориентире: целая машина стоит намного больше, а чинить почти нечего (не дублируем сигнал acv)
  if(!sig.some(x => x.kind === "acv") && rep > 0 && acv >= SIG.lightAcvMin && rep / acv <= SIG.lightRepairMax && mid / acv <= SIG.lightRatioMax && acv - (mid + rep) >= SIG.lightMargin)
    sig.push({kind:"light", acv, repair:rep, margin:Math.round(acv - (mid + rep)), ratio:+((mid + rep) / acv).toFixed(2)});
  const t = typical && typical.count >= CFG.minSimilar && typical.trueMedian > 0 ? {avg:Math.round(typical.trueMedian), similar:typical.count} : null;
  // цена (выкуп / ставка / резерв) заметно ниже средней по архиву похожих проданных
  const price = bn > 0 ? bn : res > 0 ? res : bidMeaningful ? bid : 0;
  if(t && price > 0 && price <= t.avg * SIG.archMax && t.avg - price >= SIG.archSaving) sig.push({kind:"arch", price, avg:t.avg, saving:t.avg - price, similar:t.similar});
  if(!sig.length) return null;
  if(bid > 0 && hi > 0 && bid > hi) return null;   // ставка уже выше вилки — не выгодно
  let mask = 0, pct = 0;
  for(const x of sig){
    mask |= BIT[x.kind];
    const p = x.kind === "acv" || x.kind === "light" ? x.margin / Math.max(1, acv) : x.kind === "arch" ? x.saving / Math.max(1, t.avg) : x.saving / Math.max(1, mid);
    pct = Math.max(pct, Math.round(p * 100));
  }
  return {lo, hi, mid, bid, bn, left, sig, typical:t, mask, pct:Math.max(1, Math.min(99, pct)), score:Math.max(...sig.map(x => x.saving || x.margin || 0))};
}
// для debug: показатели лота без решения
function metrics(lot, band, nowMs){
  nowMs = nowMs || Date.now();
  const acv = acvOf(lot), rep = trustedRep(lot), mid = band && band.median || 0;
  return {bid:num(lot.currentBid), bn:num(lot.buyNow), acv, repair:rep, hoursLeft:Math.round((Date.parse(lot.auctionDate || "") - nowMs) / 360000) / 10, band:band ? [band.p25, band.p75] : null,
    acvRatio:acv > 0 && mid > 0 ? +((mid + rep) / acv).toFixed(2) : null, bidRatio:band && band.p25 > 0 && num(lot.currentBid) > 0 ? +(num(lot.currentBid) / band.p25).toFixed(2) : null};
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
  L.push(`Торги: ${esc(whenText(ms))}${d.bid ? " · ставка сейчас " + usd(d.bid) : " · ставок пока нет"}${d.bn ? " · Buy Now " + usd(d.bn) : ""}`);
  L.push("");
  L.push(`Ориентир ставки: <b>${usd(d.lo)}–${usd(d.hi)}</b>`);
  for(const x of d.sig){
    if(x.kind === "buynow") L.push(`🟢 Buy Now ${usd(x.price)} — ниже ориентира, можно взять сразу (запас ≈ ${usd(x.saving)})`);
    else if(x.kind === "bid") L.push(`🟢 Ставка ${usd(x.price)} за несколько часов до торгов — сильно ниже ориентира`);
    else if(x.kind === "reserve") L.push(`🟢 Резерв продавца ${usd(x.price)} ниже ориентира — лот может уйти около резерва (запас ≈ ${usd(x.saving)})`);
    else if(x.kind === "arch") L.push(`🟢 ${usd(x.price)} против средней ${usd(x.avg)} по ${x.similar} проданным похожим`);
    else if(x.kind === "light") L.push(`🟠 Лёгкий ремонт (${usd(x.repair)}) при цене целой ${usd(x.acv)} — запас ≈ ${usd(x.margin)}`);
    else L.push(`🟠 Запас до ACV: оценка целой машины ${usd(x.acv)}, ориентир${x.repair ? " + ремонт" : ""} ≈ ${usd(d.mid + x.repair)} → запас ≈ ${usd(x.margin)} (${Math.round(x.ratio * 100)}% от ACV)`);
  }
  if(d.typical) L.push(`Похожие проданные (${d.typical.similar} шт., любое состояние): в среднем ${usd(d.typical.avg)}`);
  L.push("");
  L.push("Проверьте фото и оценку ремонта: цифры не видят состояния, которого нет в данных.");
  return L.join("\n");
}

// Все значения маски, где выставлен хотя бы один из выбранных видов (PostgREST не умеет битовые операции — перечисляем).
function masksFor(kinds){
  let want = 0;
  for(const k of kinds || []) if(BIT[k]) want |= BIT[k];
  if(!want) want = 63;
  const out = [];
  for(let m = 1; m < 64; m++) if(m & want) out.push(m);
  return out;
}
// Короткая причина для карточки/уведомления клиента (главная причина — по приоритету)
const PRIORITY = ["buynow", "bid", "reserve", "arch", "acv", "light"];
function kindsOf(mask){ return KINDS.filter(k => mask & BIT[k]); }
function topKind(mask){ return PRIORITY.find(k => mask & BIT[k]) || ""; }

module.exports = {CFG, SIG, BIT, KINDS, reject, marketReject, historyReject, engineLiters, ubidFromEntries, compsQuery, evaluate, metrics, message, masksFor, kindsOf, topKind};
