// Ориентир ставки по экспертной таблице Федора («Таблица расчётов»).
// Формула: база (средняя цена продаж кузова/версии) × K (≈1.2) × коэффициент состояния.
// САМИ ЦИФРЫ таблицы здесь НЕ хранятся — они в закрытой таблице Supabase `price_guide`
// (RLS включён, доступ только сервисным ключом) и редактируются в админке. Наружу уходит
// только итоговая вилка. Каталог /server/ закрыт от прямого доступа в vercel.json.
const supabase = require("./supabase");

const GUIDE_TTL = 10 * 60e3;
let guideCache = {rows:null, at:0};

const MAKE_ALIAS = {vw:"volkswagen", mercedes:"mercedesbenz", "mercedes-benz":"mercedesbenz", "alfa romeo":"alfaromeo",
  "land rover":"landrover", chevy:"chevrolet"};
const squash = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function normMake(s){ const t = String(s || "").toLowerCase().trim(); return MAKE_ALIAS[t] || squash(t); }

// Токены «стога»: слова + склейки соседних пар («CR-V»→crv, «Model 3»→model3, «C 300»→c300, «Santa Fe»→santafe).
function hayTokens(){
  const set = new Set();
  for(const src of arguments){
    const w = String(src || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    w.forEach((x, i) => { set.add(x); if(w[i + 1]) set.add(x + w[i + 1]); if(w[i + 2]) set.add(x + w[i + 1] + w[i + 2]); });
  }
  return set;
}

async function loadGuide(){
  if(guideCache.rows && Date.now() - guideCache.at < GUIDE_TTL) return guideCache.rows;
  try{
    const rows = await supabase.list("price_guide", {select:"make,tokens,year_from,year_to,fuel,base_price,k", active:"eq.true", limit:"2000"});
    guideCache = {rows:Array.isArray(rows) ? rows : [], at:Date.now()};
  }catch(e){
    // таблицы ещё нет / база недоступна — работаем без ориентира по таблице
    guideCache = {rows:guideCache.rows || [], at:Date.now() - GUIDE_TTL + 60e3};
  }
  return guideCache.rows;
}
function resetGuideCache(){ guideCache = {rows:null, at:0}; }

function fuelClass(raw){
  const t = String(raw || "").toLowerCase();
  if(/plug|phev/.test(t)) return "plugin";
  if(/hybrid|гибрид/.test(t)) return "hybrid";
  if(/electric|электр|\bev\b/.test(t)) return "electric";
  if(/diesel|дизел/.test(t)) return "diesel";
  if(t) return "gas";
  return "";
}

// Подбор строки таблицы под лот. Все токены строки обязаны найтись в модели/названии/коде кузова;
// год — внутри диапазона; топливо — если задано в строке. Из подошедших — самая специфичная.
// 13.12.2026 (Федор, BMW X3 M Competition Copart 95628975: ориентир $12 900–17 000, а лот не продался даже на $28 500):
// строка таблицы «X3» описывает обычный X3, а «M Competition» — другая машина (в 1.5–2 раза дороже), но токен «x3»
// находился и в её названии → оценка шла по базовой модели. Если у лота «заряженная» версия (BMW M / Competition,
// Mercedes-AMG, Audi RS), а в строке таблицы такой версии нет — строку НЕ применяем (дальше оценка по ACV и продажам).
const RE_PERF_LOT = /\bcompetition\b|\bx[3-7]\s?m\b|\bm[2-8]\b|\bamg\b(?!\s*line)|\brs\s?\d\b/i;
const RE_PERF_TOKEN = /^(m|competition|amg|rs\d*|m[2-8]|x[3-7]m)$/;
function isPerformanceTrim(lot){
  const t = `${lot.model || ""} ${lot.title || ""}`;
  if(!RE_PERF_LOT.test(t)) return false;
  const mk = normMake(lot.make);
  return mk === "bmw" || /mercedes/.test(mk) || mk === "audi";
}
function matchGuide(rows, lot){
  const make = normMake(lot.make);
  const yr = Number(lot.year) || 0;
  if(!make || !yr || !rows || !rows.length) return null;
  const hay = hayTokens(lot.model, lot.title, lot.gen);
  const fc = fuelClass(lot.fuel);
  const perfLot = isPerformanceTrim(lot);
  let best = null, bestScore = -1;
  for(const r of rows){
    if(normMake(r.make) !== make) continue;
    if(r.year_from && yr < r.year_from) continue;
    if(r.year_to && yr > r.year_to) continue;
    const tokens = Array.isArray(r.tokens) ? r.tokens : String(r.tokens || "").split(/[\s,]+/);
    const tk = tokens.map(squash).filter(Boolean);
    // Версии вида «40i/45e/530i» в названиях BMW склеены с приводом («xDrive40i») — допускаем суффикс.
    const has = t => hay.has(t) || (/^[a-z]?\d{2,3}[a-z]{1,2}$/.test(t) && [...hay].some(h => h.length > t.length && h.endsWith(t)));
    if(!tk.length || !tk.every(has)) continue;
    if(perfLot && !tk.some(t => RE_PERF_TOKEN.test(t))) continue;
    const rf = String(r.fuel || "any");
    if(rf !== "any"){
      // «hybrid» в таблице покрывает и плагин (фид часто пишет PHEV просто как Hybrid) и наоборот
      const ok = rf === fc || (rf === "hybrid" && fc === "plugin") || (rf === "plugin" && fc === "hybrid");
      if(!ok) continue;
    }else if(fc === "hybrid" || fc === "plugin" || fc === "electric"){
      // строка «без топлива» — про обычную версию; гибрид/электро той же модели по ней не оцениваем,
      // если в таблице есть отдельная строка под гибрид — она победит по специфичности ниже
    }
    const score = tk.length * 10 + (rf !== "any" ? 5 : 0) + (r.year_from ? 1 : 0) + (r.year_to ? 1 : 0);
    if(score > bestScore){ best = r; bestScore = score; }
  }
  return best;
}

// Коэффициент состояния по шкале Федора: 1.10 почти целая · 1.00 небольшой удар · 0.90 средний ·
// 0.80 сильный; ниже — тяжёлые случаи (он подтвердил, что шкалу можно продолжать вниз).
// ⚠️ 28.09.2026 (Федор, Tesla Model Y CoD 7SAYGDEF8PF704867 — ушла в $4.2-5.8к вместо реальных
// $8-10к): документ раньше решал ВСЁ — «утиль»-статус (Certificate of Destruction/Non-Repairable/
// Junk/Parts Only/Bill of Sale) сразу обнулял до 0.5, игнорируя реальные повреждения. По факту
// бумага почти никогда не должна определять цену — только реальное состояние/повреждения. Теперь:
// Bill of Sale / ACQ — небольшая скидка сверху обычного коэффициента; Clean/Clear title — небольшая
// надбавка; ВСЕ остальные документы (включая Certificate of Destruction и другой «утиль»-статус) —
// роли не играют вообще, цену определяют повреждения/состояние ниже.
const RE_DOC_CHEAPER = /bill of sale|\bacq\b/i;
const RE_DOC_PREMIUM = /\bclean\b|\bclear\b/i;
const RE_TOTAL = /flood|water|burn|biohazard|bio ?chemical/i;
const RE_STRUCT = /all over|roll ?over|undercarriage|frame|strip/i;
const RE_MECH = /mechanical|engine|transmission|electrical/i;
const RE_COSMETIC = /minor dent|scratch|normal wear|wear (and|&) tear|^none$|damage history|vandalism|^unknown$|^-$/i;
// Front End + Left/Right Front (или Rear End + Left/Right Rear) — фид описывает ОДИН угловой удар двумя
// категориями (общая + уточняющая сторона), а не повреждение в двух разных местах. Без этой проверки
// «две зоны» ниже занижала coef для самого частого вида ДТП — удара в угол (29.09.2026, Федор: «на X3
// не бывает копеечных цен», BMW X3 IAAI 12704662 — Front End / Left Front уходил в «две зоны» 0.85
// вместо «один удар» 0.95, хотя это один и тот же угол машины).
const RE_FRONT_CORNER = /\bfront end\b/i, RE_FRONT_SIDE = /\b(left|right) front\b/i;
const RE_REAR_CORNER = /\brear end\b/i, RE_REAR_SIDE = /\b(left|right) rear\b/i;
function sameCornerZone(a, b){
  return (RE_FRONT_CORNER.test(a) && RE_FRONT_SIDE.test(b)) || (RE_FRONT_CORNER.test(b) && RE_FRONT_SIDE.test(a))
    || (RE_REAR_CORNER.test(a) && RE_REAR_SIDE.test(b)) || (RE_REAR_CORNER.test(b) && RE_REAR_SIDE.test(a));
}

// 08.12.2026 (Федор, IAAI Toyota Camry 2026 46171161: передняя часть вдребезги + обе стороны, «ориентир $13–18к», а прошлые торги
// этой же машины шли по $5.5–6.6к и не продались, резерв $8 000; «оценка ремонта» $2 450 — явная ошибка):
// «тяжёлый удар» = торец (перед/зад) вместе с повреждением ОБЕИХ сторон. Это уже не «две зоны» (0.85–0.9),
// а разбитая машина — коэффициент ниже, а оценке ремонта из фида в таком случае верить нельзя (см. trustedRepair).
const RE_BOTH_SIDES = /left\s*(&|and|\/)\s*right|both sides?/i, RE_END_ZONE = /\b(front|rear) end\b/i;
function severeHit(d1, d2){
  const a = String(d1 || ""), b = String(d2 || "");
  if(!a || !b) return false;
  return (RE_BOTH_SIDES.test(a) && RE_END_ZONE.test(b)) || (RE_BOTH_SIDES.test(b) && RE_END_ZONE.test(a));
}
// Оценка ремонта из фида у тяжёлых лотов часто неполная (IAAI считает по видимому). Если повреждение тяжёлое, а ремонт <15% ACV
// (или <$4 000 без ACV) — считаем её неизвестной (0), а не «лёгким ремонтом»; при нескольких зонах порог 5% ACV.
function trustedRepair(repair, acv, d1, d2){
  const r = Number(repair) || 0, a = Number(acv) || 0;
  if(!(r > 0)) return 0;
  const A = String(d1 || ""), B = String(d2 || "");
  const severe = severeHit(A, B) || RE_STRUCT.test(`${A} / ${B}`);
  const multi = !!B && !RE_COSMETIC.test(B) && !sameCornerZone(A, B);
  if(severe) return (a > 0 ? r >= a * 0.15 : r >= 4000) ? r : 0;
  if(multi && a > 0 && r < a * 0.05) return 0;
  return r;
}
// Якорь по прошлым торгам ЭТОЙ ЖЕ машины (по VIN): прошлые раунды не продались при ставке H (резерв продавца R) — значит рынок
// даёт примерно H…R, а не цену «такой же машины в хорошем состоянии». Вилка, которая выше якоря более чем в 1.35 раза, опускается к нему.
// ubid — максимальная ставка в НЕпроданных раундах за последние ~5 мес. (не меньше $800 и не меньше 25% середины вилки — иначе это просто
// «никто не ставил»). Только понижает, никогда не поднимает.
function historyAnchor(band, ubid, reserve){
  const H = Number(ubid) || 0, R = Number(reserve) || 0;
  if(!band || !(band.mid > 0) || H < 800 || H < band.mid * 0.25) return null;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const A = R > 0 ? clamp(R * 0.95, H * 1.05, H * 1.4) : H * 1.15;
  if(!(band.mid > A * 1.35)) return null;
  const r100 = v => Math.round(v / 100) * 100;
  return {lo:r100(A * 0.75), mid:r100(A * 0.92), hi:r100(A * 1.15), anchor:Math.round(A)};
}
function conditionCoef(meta){
  const d1 = String(meta.dmg || "").trim(), d2 = String(meta.dmg2 || "").trim();
  const all = `${d1} / ${d2}`;
  const c = String(meta.cond || "").toLowerCase();
  // «not_run» тоже содержит «run» — сначала отрицание. Явный флаг run от клиента приоритетнее текста.
  // 25.10.2026 (ночной аудит 94 реально проданных лотов, Федор спал): «enhanced» (IAAI/Copart — лот нельзя
  // проверить перед торгами, покупаешь вслепую, без гарантии, что заведётся) раньше НЕ попадал ни в noStart,
  // ни в runs — падал в одну ветку с «вообще нет данных о состоянии» (coef как у нормальной машины). При
  // этом «enhanced»-лоты оказались ХУЖЕ всех по точности (медианная ошибка −31.2%, хуже даже одиночного
  // not_run) — именно переоценка, не разброс в обе стороны. Добавлен в noStart — модельно это тот же «не
  // подтверждено, что заведётся» сигнал, что и явный «не на ходу».
  const noStart = meta.run === false || (meta.run !== true && /not|does|won|не завод|не на ходу|stationary|enhanced/.test(c));
  const runs = !noStart && (meta.run === true || /run|drive|на ходу|заводится и едет/.test(c));
  let coef;
  if(RE_TOTAL.test(all)) coef = 0.6;
  else if(RE_STRUCT.test(all)) coef = runs ? 0.8 : 0.7;
  else if(RE_MECH.test(d1)) coef = runs ? 0.85 : 0.75;
  else{
    const has2 = d2 && !RE_COSMETIC.test(d2) && !sameCornerZone(d1, d2);
    const cosmetic1 = !d1 || RE_COSMETIC.test(d1);
    if(cosmetic1 && !has2) coef = runs ? 1.1 : (noStart ? 0.95 : 1.0);
    else if(/hail/i.test(d1) && !has2) coef = runs ? 1.0 : 0.9;
    else if(!has2) coef = runs ? 1.0 : (noStart ? 0.9 : 0.95);      // один удар
    else if(severeHit(d1, d2)) coef = runs ? 0.75 : (noStart ? 0.65 : 0.7);   // тяжёлый удар: торец + обе стороны
    else coef = runs ? 0.9 : (noStart ? 0.8 : 0.85);                // две зоны
  }
  const doc = String(meta.doc || "");
  if(RE_DOC_CHEAPER.test(doc)) coef *= 0.92;
  else if(RE_DOC_PREMIUM.test(doc)) coef *= 1.05;
  return coef;
}

// Таблица Федора рассчитана на пробег ДО 100 тыс. миль (его слова, 22.09.2026). Выше — понижающая
// поправка: проверка на продажах показала, что BMW 3 с пробегом >100k уходят за ~0.3 от ориентира
// таблицы против ~0.8 у малопробежных. Ступени стартовые — Федор может поправить.
function mileageFactor(odometerMi){
  const mi = Number(odometerMi) || 0;
  if(mi <= 100000) return 1;
  if(mi <= 125000) return 0.8;
  if(mi <= 150000) return 0.65;
  if(mi <= 180000) return 0.5;
  return 0.4;
}

const round100 = v => Math.round(v / 100) * 100;
// Вилка ориентира (26.09.2026, Федор: у DreamBid разброс — несколько тысяч долларов, не $1000–1500):
// раньше ±0.05 к коэффициенту давало от силы 10% ширины (Honda Civic: $9800–$10900 при медиане $10400).
// Сверка с живыми карточками DreamBid (app.dreambid.pl/api/lots/<key>, поле avg_final_bid) — у них разброс
// ~30% от середины (тот же Civic: $9650–$13050 при среднем $11350, 30%; Pacifica $4800–$6500, 35%).
// ±15% от середины — тот же порядок, что и у ACV-оценки (estimateFromAcv), полосы не выглядят разнородно.
const GUIDE_BAND_FRAC = 0.15;
function guideBand(base, k, coef){
  const g = Number(base) * (Number(k) || 1.2);
  if(!(g > 0)) return null;
  const mid = g * coef;
  return {lo:round100(mid * (1 - GUIDE_BAND_FRAC)), mid:round100(mid), hi:round100(mid * (1 + GUIDE_BAND_FRAC))};
}


// ---- Оценка по ACV лота (26.09.2026) ----
// Оценочная стоимость (ACV/estimated retail value) в фиде — это appraisal КОНКРЕТНОГО VIN на момент
// повреждения: она уже учитывает год, пробег, комплектацию и трим этой машины. Для моделей вне таблицы
// Федора это точнее «усреднённой по кузову» цены (там терялись премиальные версии/свежие пробеги).
// Коэффициенты ниже — НЕ придуманы: выверены по НАШЕЙ базе проданных лотов, ?action=acvcalib
// (26.09.2026, выборка ~5300 продаж с известной ACV): медиана finalBid/ACV по каждому состоянию.
// «Слух», что ставка = 50–60% ACV, подтвердился только для почти целых машин (coef 1.10 → ~42%);
// для среднего повреждённого лота реальная медиана — 27–30%, для тяжёлых — 17–21%.
const ACV_RATIO_BY_COEF = {
  "1.1":0.42, "1":0.29, "0.95":0.27, "0.9":0.27, "0.85":0.23,
  "0.8":0.21, "0.75":0.19, "0.7":0.18, "0.6":0.17, "0.5":0.16
};
function acvRatioFor(coef){
  const key = Number(coef).toFixed(2).replace(/0$/, "").replace(/\.$/, "");
  if(ACV_RATIO_BY_COEF[key] != null) return ACV_RATIO_BY_COEF[key];
  const c = Number(coef) || 1;
  const keys = Object.keys(ACV_RATIO_BY_COEF).map(Number).sort((a, b) => a - b);
  const near = keys.reduce((a, b) => Math.abs(b - c) < Math.abs(a - c) ? b : a);
  return ACV_RATIO_BY_COEF[String(near)];
}
// Пробег двигает долю ACV, которую реально платят, даже когда сама ACV его уже учла (та же база,
// точка отсчёта 60–100 тыс. миль): свежий малопробежный экземпляр разбирают на запчасти охотнее.
function acvMileageAdj(odometerMi){
  const mi = Number(odometerMi) || 0;
  if(!mi) return 1;
  if(mi <= 30000) return 1.15;
  if(mi <= 60000) return 1.13;
  if(mi <= 100000) return 1.0;
  if(mi <= 150000) return 0.88;
  if(mi <= 220000) return 0.76;
  return 0.65;
}
// Сработавшие подушки — конкретный факт по ЭТОМУ лоту, ACV его ещё не учла.
// ⚠️ 28.09.2026 (Федор): отсутствие ключа в 99% случаев НЕ влияет на цену — ключ дублируют/делают
// новый копеечно, покупатели на аукционах это не считают проблемой. Скидка ×0.6 убрана.
// ⚠️ 28.09.2026 (Федор, BMW X3 xDrive30e Copart 65917076: ориентир $7.3-9.8к при реальной недавней
// продаже ТОГО ЖЕ трима за $13.4к, «plug-in гибриды всегда дороже») — ACV_RATIO_BY_COEF выше калибровалась
// по ВСЕМУ каталогу разом, а он на 90% бензин: гибриды/plug-in там разбавлены и топят их надбавку.
// Отдельная калибровка по топливу (?action=acvcalib&fuel=…, выборка n=5549, гибридов 257, plug-in 39):
// медиана finalBid/ACV — бензин 0.271 (база, множитель 1.0) · дизель 0.313 (1.15×) · электро 0.361 (1.30×) ·
// гибрид 0.378 (1.35×) · plug-in 0.496 (1.75×, в 1.8 раза дороже бензина при том же ACV/повреждении —
// значит батарея+тех.начинка держат цену даже разбитыми). Множители чуть занижены от чистой медианы —
// подстраховка на случай, если состав выборки сместится. fuel = fuel_x (1 дизель·2 электро·3 гибрид·4
// бензин·5 plug-in), не сырой fuel_id фида (путает гибрид/plug-in/mild-hybrid).
const ACV_FUEL_MULT = {1:1.15, 2:1.30, 3:1.35, 5:1.75};
function acvFuelAdj(fuelX){
  return ACV_FUEL_MULT[Number(fuelX)] || 1;
}
function acvExtraAdj({airbags, fuel} = {}){
  let f = 1;
  if(/deploy/i.test(String(airbags || ""))) f *= 0.8;
  f *= acvFuelAdj(fuel);
  return f;
}
// 28.09.2026 (Федор, Tesla Model Y IAAI 40084037: «Structural» вторичным повреждением роняло коэффициент
// до 0.85–0.9 («две зоны»), хотя `conditionCoef` не знает НАСКОЛЬКО тяжёлая эта конкретная «Structural» —
// а оценка ремонта САМОГО ЭТОГО VIN (repairCost) это как раз знает: $3 045 при ACV $24 742 (≈12%) — дёшево
// чинить, машина явно не «убитая». Доля ремонта от ACV — прямой факт по лоту, ACV+categoryDamage её не видят.
// ⚠️ Пороги СТАРТОВЫЕ (тот же принцип, что acvMileageAdj/mileageFactor выше — калибровка по факту, а не
// подгонка под этот один кейс) — проверить на реальных продажах (`?action=compstest`/`missdiag`) и поправить.
// 29.09.2026 (Федор, BMW 530e IAAI 46145648, repairCost $18 578 при ACV $21 875 ≈85% → штраф ×0.7 давил
// цену вдвое сверху и без того заниженной PHEV-доли ACV): «ты не должен учитывать ремонт гибрида, это не
// твоё дело» — у гибрид/plug-in оценка ремонта в фиде часто это прикидка на замену батарейного модуля,
// а не индикатор «убитости» машины (Tesla-кейс выше был про ЦЕЛУЮ группу электро/PHEV с дорогим ремонтом
// одинаково). Для fuel_x 3 (гибрид) и 5 (plug-in) штраф отключён — repairCost по-прежнему на странице лота
// отдельной строкой, решение по ремонту — на покупателе.
// 05.10.2026 (Федор, BMW M240i xDrive IAAI 45588401, 2026г · 3 979 миль · Fresh Water: ориентир $10-11.6к
// при резерве $33.3к и живой ставке $22к — «топляк — ты слишком сильно занижаешь цену»): для потопа/пожара
// (RE_TOTAL) этот штраф ДУБЛИРОВАЛ уже учтённую тяжесть — conditionCoef() ставит 0.6 (самый низкий коэффициент
// шкалы) ИМЕННО из-за категории повреждения «flood/water/burn», а у такой категории repairCost/ACV почти
// всегда высокий (страховая иначе бы не признала тотал) — штраф ×0.7-0.8 применялся ПОВЕРХ уже-низкого 0.6,
// снижая вдвое то, что и так снижено. Для RE_TOTAL штраф отключён — severity уже в conditionCoef.
// 24.10.2026 (Федор, Ford Fusion Hybrid Copart 68212666: ремонт $11,716 при ACV $13,323 — 88%, по сути
// тотал, а вилка всё равно вышла $6,400–$10,600 — продан за $4,750): решение 29.09.2026 «для гибрид/
// plug-in ACV занижает» было про АБСОЛЮТНУЮ величину ACV как базу цены — ОТНОШЕНИЕ ремонт/ACV (насколько
// машина разбита относительно СВОЕЙ ЖЕ оценки) при этом осталось информативным сигналом, просто раньше
// выключалось той же блокировкой за компанию. Узкая, НАМНОГО мягче общей шкалы поправка (там максимум
// ×0.7) — только на очень высоком отношении (≥75%), чтобы не перегнуть в другую сторону: Федор просил не
// занижать вилку настолько, чтобы клиенты думали, будто нормальные на вид машины стоят копейки.
function nearTotalLossAdj(repairCost, acv){
  const r = Number(repairCost) || 0, a = Number(acv) || 0;
  if(!r || !a) return 1;
  const ratio = r / a;
  if(ratio >= 0.9) return 0.85;
  if(ratio >= 0.75) return 0.92;
  return 1;
}
function repairRatioAdj(repairCost, acv, fuelX, isTotalDmg){
  // isTotalDmg — ПЕРЕД проверкой топлива: потоп/пожар/био уже даёт conditionCoef=0.6 (см. ниже), штраф
  // по ремонту поверх него дублировал бы тяжесть — пропускаем для любого топлива, как и раньше.
  if(isTotalDmg) return 1;
  if(Number(fuelX) === 3 || Number(fuelX) === 5) return nearTotalLossAdj(repairCost, acv);
  const r = Number(repairCost) || 0, a = Number(acv) || 0;
  if(!r || !a) return 1;
  const ratio = r / a;
  if(ratio <= 0.10) return 1.2;
  if(ratio <= 0.20) return 1.1;
  if(ratio <= 0.35) return 1;
  if(ratio <= 0.55) return 0.9;
  if(ratio <= 0.8) return 0.8;
  return 0.7;
}
// Повреждение «тотал» (потоп/пожар/биозаражение) — та же категория, что ставит conditionCoef=0.6 выше.
// Общий хелпер, чтобы не дублировать RE_TOTAL в api/auctions.js (там нужен этот же флаг для repairRatioAdj
// и для «пола» ACV−ремонт, см. вызов computeCompsForQ).
function isTotalDamage(dmg, dmg2){ return RE_TOTAL.test(`${dmg || ""} / ${dmg2 || ""}`); }
// Вилка по ACV: ±15% вокруг середины, потолок — не выше 90% ACV (дороже целой машины салважный лот не берут).
function estimateFromAcv(acv, coef, odometerMi, extra){
  const a = Number(acv) || 0;
  if(a < 500) return null;
  const ratio = acvRatioFor(coef) * acvMileageAdj(odometerMi) * acvExtraAdj(extra || {})
    * repairRatioAdj(extra && extra.repairCost, a, extra && extra.fuel, extra && extra.isTotalDmg);
  const mid = a * Math.min(ratio, 0.9);
  if(!(mid > 0)) return null;
  return {lo:round100(mid * 0.85), mid:round100(mid), hi:round100(Math.min(mid * 1.15, a * 0.9))};
}

module.exports = {isPerformanceTrim, mileageFactor, loadGuide, resetGuideCache, matchGuide, conditionCoef, guideBand, fuelClass, normMake, squash,
  acvRatioFor, acvMileageAdj, acvExtraAdj, acvFuelAdj, repairRatioAdj, nearTotalLossAdj, estimateFromAcv, isTotalDamage, severeHit, trustedRepair, historyAnchor};
