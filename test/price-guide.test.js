const {test} = require("node:test");
const assert = require("node:assert");
const pg = require("../server/price-guide.js");

test("acvRatioFor: известные коэффициенты состояния", () => {
  assert.equal(pg.acvRatioFor(1.1), 0.42);
  assert.equal(pg.acvRatioFor(1), 0.29);
  assert.equal(pg.acvRatioFor(0.5), 0.16);
});

test("acvMileageAdj: без пробега — нейтрально, дальше по ступеням из акта калибровки (?action=acvcalib)", () => {
  assert.equal(pg.acvMileageAdj(0), 1);
  assert.equal(pg.acvMileageAdj(20000), 1.15);
  assert.equal(pg.acvMileageAdj(80000), 1);
  assert.equal(pg.acvMileageAdj(300000), 0.65);
});

test("acvExtraAdj: сработавшие подушки понижают; ключ больше не влияет (Федор 28.09.2026 — 99% не играет роль)", () => {
  assert.equal(pg.acvExtraAdj({}), 1);
  assert.equal(pg.acvExtraAdj({airbags:"Deployed"}), 0.8);
  assert.equal(pg.acvExtraAdj({keys:"No"}), 1);
  assert.equal(pg.acvExtraAdj({airbags:"deployed", keys:"нет"}), 0.8);
});

test("estimateFromAcv: маленькая ACV или её отсутствие — не оцениваем", () => {
  assert.equal(pg.estimateFromAcv(0, 1, 50000), null);
  assert.equal(pg.estimateFromAcv(400, 1, 50000), null);
});

test("estimateFromAcv: вилка симметрична вокруг середины и не выше 90% ACV", () => {
  const b = pg.estimateFromAcv(66124, 1, 80000, {});
  assert.equal(b.mid, Math.round(66124 * 0.29 / 100) * 100);
  assert.ok(b.lo < b.mid && b.mid < b.hi);
  assert.ok(b.hi <= 66124 * 0.9);
});

test("conditionCoef: документ почти всегда роли не играет (Федор 28.09.2026, Tesla Model Y CoD 7SAYGDEF8PF704867)", () => {
  // Certificate of Destruction больше НЕ обнуляет до 0.5 — цену решают повреждения (перед+зад,
  // не на ходу → тот же коэффициент 0.8, что и у обычного Salvage с той же историей повреждений).
  const dmg = {dmg:"Rear End", dmg2:"Front End", run:false};
  const cod = pg.conditionCoef({...dmg, doc:"Fl - Certificate Of Destruction"});
  const salvage = pg.conditionCoef({...dmg, doc:"Ga - Cert Of Title-Salvage"});
  const nonRepair = pg.conditionCoef({...dmg, doc:"Non-Repairable"});
  assert.equal(cod, 0.8);
  assert.equal(salvage, cod);      // документ не играет роль — совпадает с «обычным» salvage
  assert.equal(nonRepair, cod);
  // Bill of Sale / ACQ — небольшая скидка сверху обычного коэффициента.
  assert.ok(Math.abs(pg.conditionCoef({...dmg, doc:"Bill of Sale"}) - 0.8 * 0.92) < 1e-9);
  assert.ok(Math.abs(pg.conditionCoef({...dmg, doc:"ACQ"}) - 0.8 * 0.92) < 1e-9);
  // Clean/Clear title — небольшая надбавка.
  const minor = {dmg:"Minor Dent/Scratches", dmg2:"", run:true};
  assert.equal(pg.conditionCoef(minor), 1.1);
  assert.ok(Math.abs(pg.conditionCoef({...minor, doc:"Clean Title"}) - 1.1 * 1.05) < 1e-9);
  assert.ok(Math.abs(pg.conditionCoef({...minor, doc:"NY - Clear"}) - 1.1 * 1.05) < 1e-9);
});

test("acvFuelAdj/acvExtraAdj: гибриды и plug-in держат цену лучше бензина (Федор 28.09.2026, ?action=acvcalib&fuel=, n=5549)", () => {
  // Калибровка по реальным продажам: медиана finalBid/ACV — бензин 0.271 (база) · дизель 0.313 (1.15×) ·
  // электро 0.361 (1.30×) · гибрид 0.378 (1.35×) · plug-in 0.496 (1.75×, почти вдвое дороже бензина).
  assert.equal(pg.acvFuelAdj(4), 1);        // бензин — без надбавки
  assert.equal(pg.acvFuelAdj(0), 1);        // топливо не определено — без надбавки
  assert.equal(pg.acvFuelAdj(1), 1.15);     // дизель
  assert.equal(pg.acvFuelAdj(2), 1.30);     // электро
  assert.equal(pg.acvFuelAdj(3), 1.35);     // гибрид
  assert.equal(pg.acvFuelAdj(5), 1.75);     // plug-in
  assert.equal(pg.acvExtraAdj({fuel:5}), 1.75);
  assert.ok(Math.abs(pg.acvExtraAdj({airbags:"Deployed", fuel:5}) - 0.8 * 1.75) < 1e-9);
});

test("estimateFromAcv: BMW X3 xDrive30e (Copart 65917076, 28.09.2026) — ориентир был $7.3-9.8к при реальной продаже того же трима за $13.4к", () => {
  // Front End + Side, заводится и едет, Id - Salvage → coef 0.9 (две зоны повреждения, на ходу).
  const coef = pg.conditionCoef({dmg:"Front End", dmg2:"Side", cond:"run_and_drives"});
  assert.equal(coef, 0.9);
  const noFuel = pg.estimateFromAcv(21924, coef, 72287, {keys:"Да"});
  const phev = pg.estimateFromAcv(21924, coef, 72287, {keys:"Да", fuel:5});
  assert.ok(phev.mid > noFuel.mid * 1.5);      // plug-in заметно выше «как если бы бензин»
  assert.ok(phev.mid >= 8000);                  // ближе к жизни, а не в 2 раза ниже реальной продажи
});

test("conditionCoef: «enhanced» (IAAI/Copart — лот нельзя проверить до торгов) считается неподтверждённым, не нейтральным (25.10.2026, ночной аудит)", () => {
  // Один удар, косметика — без enhanced «не на ходу неизвестно» давало бы noStart=false → coef как у
  // обычной машины (1.0); с enhanced — как явный noStart (0.95), раз «не подтверждено, что заведётся».
  assert.equal(pg.conditionCoef({dmg:"Minor Dent/Scratches", cond:"enhanced"}), 0.95);
  assert.equal(pg.conditionCoef({dmg:"Minor Dent/Scratches", cond:"run_and_drives"}), 1.1);   // контроль: подтверждённая «на ходу» — без изменений
  // Две зоны повреждения (как в живом кейсе 2023 Hyundai Tucson Hybrid, copart-67871046,
  // Front End + Side): было 0.85 (ни runs, ни noStart), с enhanced — 0.8 (та же ветка, что явный noStart).
  assert.equal(pg.conditionCoef({dmg:"Front End", dmg2:"Side", cond:"enhanced"}), 0.8);
  // Явный флаг run от клиента приоритетнее текста — enhanced не переопределяет run:true.
  assert.equal(pg.conditionCoef({dmg:"Minor Dent/Scratches", cond:"enhanced", run:true}), 1.1);
});

test("estimateFromAcv: реальный лот (2022 Porsche Panamera Base, IAAI 66261236, 26.09.2026)", () => {
  // Minor Dent/Scratches, run_and_drives, Cert Of Title-Salvage → coef 1.1; ACV $66 124, пробег 45 806 миль.
  // Прежняя логика (усреднение всего пула поколения — 4 старых Panamera 2017–2018) давала медиану $16 231, занижая свежий кузов.
  const coef = pg.conditionCoef({dmg:"Minor Dent/Scratches", dmg2:"", cond:"run_and_drives", doc:"Ga - Cert Of Title-Salvage"});
  assert.equal(coef, 1.1);
  const b = pg.estimateFromAcv(66124, coef, 45806, {airbags:"", keys:"Да"});
  assert.deepEqual(b, {lo:26700, mid:31400, hi:36100});
});

test("repairRatioAdj: дешёвый ремонт относительно ACV — поднимает оценку; дорогой — понижает", () => {
  assert.equal(pg.repairRatioAdj(0, 20000), 1);          // нет данных о ремонте — нейтрально
  assert.equal(pg.repairRatioAdj(1000, 0), 1);            // нет ACV — нейтрально
  assert.equal(pg.repairRatioAdj(1500, 20000), 1.2);      // 7.5% от ACV — дёшево чинить
  assert.equal(pg.repairRatioAdj(3000, 20000), 1.1);      // 15%
  assert.equal(pg.repairRatioAdj(6000, 20000), 1);        // 30% — типичный диапазон
  assert.equal(pg.repairRatioAdj(9000, 20000), 0.9);      // 45%
  assert.equal(pg.repairRatioAdj(15000, 20000), 0.8);     // 75%
  assert.equal(pg.repairRatioAdj(19000, 20000), 0.7);     // 95% — ремонт почти как вся машина
});

test("repairRatioAdj: общая шкала отключена для гибрид/plug-in, но не отношение «почти тотал» (29.09 + 24.10.2026)", () => {
  // 29.09.2026: обычная шкала (0.7 на 95%) гибридам/plug-in не идёт — ACV для них и так заниженная база.
  // 24.10.2026 (Ford Fusion Hybrid Copart 68212666): но «ремонт ≈ вся ACV» — отдельный, более узкий сигнал
  // (см. nearTotalLossAdj) — он срабатывает мягче (0.85 на 95%, не 0.7).
  assert.equal(pg.repairRatioAdj(19000, 20000, 3), 0.85);  // гибрид, 95% ACV — узкая поправка, не общая шкала
  assert.equal(pg.repairRatioAdj(19000, 20000, 5), 0.85);  // plug-in, 95% ACV
  assert.equal(pg.repairRatioAdj(9000, 20000, 3), 1);      // гибрид, 45% ACV — ниже порога 75%, не трогаем
  assert.equal(pg.repairRatioAdj(19000, 20000, 4), 0.7);   // бензин — общая шкала как раньше
  assert.equal(pg.repairRatioAdj(19000, 20000, 1), 0.7);   // дизель — общая шкала как раньше
});

test("nearTotalLossAdj: мягкая поправка только при очень высоком отношении ремонт/ACV (24.10.2026)", () => {
  assert.equal(pg.nearTotalLossAdj(0, 20000), 1);       // нет данных — нейтрально
  assert.equal(pg.nearTotalLossAdj(1000, 0), 1);        // нет ACV — нейтрально
  assert.equal(pg.nearTotalLossAdj(14000, 20000), 1);   // 70% — ниже порога, не трогаем
  assert.equal(pg.nearTotalLossAdj(15000, 20000), 0.92);// 75% — мягкий порог
  assert.equal(pg.nearTotalLossAdj(17000, 20000), 0.92);// 85%
  assert.equal(pg.nearTotalLossAdj(18000, 20000), 0.85);// 90% — верхний порог
  assert.equal(pg.nearTotalLossAdj(19000, 20000), 0.85);// 95%
});

test("repairRatioAdj/nearTotalLossAdj: реальный лот (Ford Fusion Hybrid, Copart 68212666, 24.10.2026)", () => {
  // ACV $13 323, ремонт $11 716 (≈88%) — по сути тотал, но раньше для гибрида (fuelX 3) штраф за ремонт
  // не применялся вовсе, а вилка таблицы ($6 400–$10 600) не видела этот факт. Продан за $4 750.
  assert.equal(pg.repairRatioAdj(11716, 13323, 3), 0.92);
  const f = pg.nearTotalLossAdj(11716, 13323);
  assert.equal(Math.round(6400 * f / 100) * 100, 5900);
  assert.equal(Math.round(10600 * f / 100) * 100, 9800);
});

test("estimateFromAcv: реальный лот (2021 BMW 530e, IAAI 46145648, 29.09.2026)", () => {
  // ACV $21 875, ремонт $18 578 (≈85%), «Правая сторона / Справа сзади», заводится и едет → coef 0.9.
  // Федор: реальная цена продажи такой машины $15–17к, ориентир показывал $8 300–$11 200 — штраф за
  // дорогой ремонт (типичный для PHEV — часто это оценка замены батарейного модуля, не «убитость»
  // машины) давил цену поверх уже консервативной PHEV-доли ACV.
  const coef = pg.conditionCoef({dmg:"Right Rear", dmg2:"Right Side", cond:"run_and_drives", run:true, doc:""});
  assert.ok(Math.abs(coef - 0.9) < 1e-6);
  const gasWouldBe = pg.estimateFromAcv(21875, coef, 101212, {airbags:"intact", repairCost:18578, fuel:4}); // для сравнения: как считалось бы бензину
  const phevNow = pg.estimateFromAcv(21875, coef, 101212, {airbags:"intact", repairCost:18578, fuel:5});   // plug-in — штраф за ремонт отключён
  assert.ok(phevNow.mid > gasWouldBe.mid);
  assert.ok(phevNow.mid > 8000); // выше прежних ~$6.4к «с полным штрафом за ремонт»
});

test("estimateFromAcv: реальный лот (2021 Tesla Model Y Performance Dual Motor, IAAI 40084037, 28.09.2026)", () => {
  // Повреждение «Правая сторона / Structural», состояние не указано, документ «VA · Clean» → coef 0.8925.
  // ACV $24 742, пробег 52 895 миль, оценка ремонта $3 045 (≈12% ACV — дёшево чинить несмотря на ярлык
  // «Structural»). Федор не поверил вилке $5 600–$8 600 («машина должна сыграть дороже») — раньше формула
  // ИГНОРИРОВАЛА оценку ремонта конкретного VIN, хотя она прямо показывает, что повреждение не тяжёлое.
  const coef = pg.conditionCoef({dmg:"right side", dmg2:"Structural", cond:"", doc:"VA Clean"});
  assert.ok(Math.abs(coef - 0.8925) < 1e-6);
  const without = pg.estimateFromAcv(24742, coef, 52895, {airbags:""});
  const withRepair = pg.estimateFromAcv(24742, coef, 52895, {airbags:"", repairCost:3045});
  assert.deepEqual(without, {lo:6400, mid:7500, hi:8700});
  assert.deepEqual(withRepair, {lo:7100, mid:8300, hi:9500});
  assert.ok(withRepair.mid > without.mid);
});

test("conditionCoef: удар в угол (Front End + Left/Right Front, Rear End + Left/Right Rear) — не «две зоны» (29.09.2026, Федор: «на X3 не бывает копеечных цен», BMW X3 IAAI 12704662)", () => {
  // Фид описывает ОДИН угловой удар двумя категориями (общая «Front End» + уточняющая сторона «Left Front») —
  // это то же самое место повреждения, не два разных. Раньше любая непустая dmg2 (кроме явно косметической)
  // считалась «две зоны» и занижала coef с ~0.95 (один удар, не на ходу неизвестно) до 0.85.
  const cornerHit = pg.conditionCoef({dmg:"Front End", dmg2:"Left Front", cond:"", doc:""});
  const trueTwoZones = pg.conditionCoef({dmg:"Front End", dmg2:"Rear End", cond:"", doc:""}); // реально два разных места
  assert.ok(Math.abs(cornerHit - 0.95) < 1e-6);
  assert.ok(Math.abs(trueTwoZones - 0.85) < 1e-6);
  assert.ok(cornerHit > trueTwoZones);
  assert.ok(Math.abs(pg.conditionCoef({dmg:"Front End", dmg2:"Right Front"}) - 0.95) < 1e-6);
  assert.ok(Math.abs(pg.conditionCoef({dmg:"Rear End", dmg2:"Left Rear"}) - 0.95) < 1e-6);
  // Порядок d1/d2 не важен — фид иногда кладёт уточняющую сторону первой
  assert.ok(Math.abs(pg.conditionCoef({dmg:"Left Front", dmg2:"Front End"}) - 0.95) < 1e-6);
  // «Side» (не Left/Right Front) — по-прежнему настоящая вторая зона (не корневой угол)
  assert.ok(Math.abs(pg.conditionCoef({dmg:"Front End", dmg2:"Side"}) - 0.85) < 1e-6);
});

// ---- 08.12.2026: Camry 2026 IAAI 46171161 (тяжёлый удар, прошлые торги по VIN, заниженная оценка ремонта) ----
const pgHist = require("../server/price-guide");
test("severeHit: торец + обе стороны — тяжёлый удар; угол и одна сторона — нет", () => {
  assert.strictEqual(pgHist.severeHit("Front End", "Left & Right Side"), true);
  assert.strictEqual(pgHist.severeHit("Left & Right Side", "Rear End"), true);
  assert.strictEqual(pgHist.severeHit("Front End", "Rear End"), false);
  assert.strictEqual(pgHist.severeHit("Front End", "Left Front"), false);
  assert.strictEqual(pgHist.severeHit("Front End", "Left Side"), false);
});
test("conditionCoef: тяжёлый удар ниже обычных двух зон", () => {
  const heavy = pgHist.conditionCoef({dmg:"Front End", dmg2:"Left & Right Side", run:true});
  const two = pgHist.conditionCoef({dmg:"Front End", dmg2:"Left Side", run:true});
  assert.strictEqual(heavy, 0.75); assert.ok(heavy < two);
});
test("trustedRepair: у тяжёлого удара ремонт $2 450 при ACV $43 465 — не верим; правдоподобный — верим", () => {
  assert.strictEqual(pgHist.trustedRepair(2450, 43465, "Front End", "Left & Right Side"), 0);
  assert.strictEqual(pgHist.trustedRepair(9000, 43465, "Front End", "Left & Right Side"), 9000);
  assert.strictEqual(pgHist.trustedRepair(2450, 43465, "Front End", ""), 2450);
});
test("historyAnchor: непроданные раунды $6 600, резерв $8 000 тянут вилку $13–18к вниз; нормальную вилку не трогают", () => {
  const a = pgHist.historyAnchor({lo:13300, mid:15650, hi:18000}, 6600, 8000);
  assert.ok(a); assert.ok(a.mid >= 6500 && a.mid <= 7500, "mid " + a.mid); assert.ok(a.hi < 10000);
  assert.strictEqual(pgHist.historyAnchor({lo:6000, mid:8000, hi:10000}, 6600, 8000), null);   // вилка уже около якоря
  assert.strictEqual(pgHist.historyAnchor({lo:13300, mid:15650, hi:18000}, 300, 8000), null);   // ставки «никто не ставил» — не якорь
});

// ---- 08.12.2026: фильтр по штатам/провинциям ----
test("ca-provinces: фильтр провинции собирает код, название и пустой state_code с текстом локации; штат США — null", () => {
  const cp = require("../server/ca-provinces");
  assert.ok(cp.provinceFilter("sk").includes('state_code.in.("sk","saskatchewan")') && cp.provinceFilter("sk").includes("ilike.*saskatchewan*"));
  assert.strictEqual(cp.provinceFilter("tx"), null);
  const st = cp.normalizeStates([{id:90, name:"texas", code:"tx"}, {id:450, name:"Texas", code:"TX"}, {id:138, name:"saskatchewan", code:""}]);
  assert.strictEqual(st.length, 2); assert.strictEqual(st[1].code, "sk");
});

// ---- 08.12.2026: лодки / гидроциклы ----
test("watercraft: vehicleType 70/71 сводится к типу 7 + wc; гидроциклы по названию", () => {
  const wc = require("../server/watercraft");
  const q = new URLSearchParams({vehicleType:"71"}); wc.normalizeQuery(q);
  assert.strictEqual(q.get("vehicleType"), "7"); assert.strictEqual(q.get("wc"), "jet");
  const q2 = new URLSearchParams({vehicleType:"70"}); wc.normalizeQuery(q2); assert.strictEqual(q2.get("wc"), "boat");
  const q3 = new URLSearchParams({vehicleType:"70,71"}); wc.normalizeQuery(q3); assert.strictEqual(q3.get("wc"), null);
  const q4 = new URLSearchParams({vehicleType:"1,70"}); wc.normalizeQuery(q4); assert.strictEqual(q4.get("vehicleType"), "1,7"); assert.strictEqual(q4.get("wc"), null);
  for(const t of ["2021 Bombardie Sea Doo Gtx", "2018 Yamaha Vx Cruiser", "2015 Kawasaki Ultra 310", "2010 Polaris Slt 780", "2012 Yamaha WaveRunner"]) assert.ok(wc.isJetSkiTitle(t), t);
  for(const t of ["1997 Sea Ray 440 Express Bridge", "2013 Yamaha Boat", "2000 Bayliner 27'", "2021 Tracker Pro 170"]) assert.ok(!wc.isJetSkiTitle(t), t);
  assert.ok(!wc.isJetSkiTitle("2013 Cobalt Bow Rider - Personal Watercraft"));
  assert.ok(wc.filterConds("jet")[0].startsWith("title.imatch.sea.?doo")); assert.ok(wc.filterConds("boat")[0].startsWith("title.not.imatch."));
  assert.ok(new RegExp(wc.JET_PG, "i").test("2021 Bombardie Sea Doo Gtx") && !new RegExp(wc.JET_PG, "i").test("1997 Sea Ray 440 Express Bridge"));
});

test("matchGuide: «M Competition» не оценивается по строке обычного X3", () => {
  const pg = require("../server/price-guide");
  const rows = [{make:"BMW", tokens:"x3", year_from:2018, year_to:2024, fuel:"any", base_price:30000, k:1}];
  const m = {make:"BMW", model:"X3", title:"2020 BMW X3 M Competition", year:2020, fuel:"gas"};
  assert.equal(pg.matchGuide(rows, m), null);
  assert.ok(pg.matchGuide(rows, {...m, title:"2020 BMW X3 xDrive30i"}));
  assert.ok(pg.matchGuide(rows, {...m, title:"2020 BMW X3 M40i"}) );
  // есть своя строка «x3 m» — используется
  const rows2 = rows.concat([{make:"BMW", tokens:"x3 m", year_from:2019, year_to:2024, fuel:"any", base_price:50000, k:1}]);
  assert.equal(pg.matchGuide(rows2, m).base_price, 50000);
  assert.equal(pg.isPerformanceTrim({make:"BMW", title:"2020 BMW 330i M Sport"}), false);
  assert.equal(pg.isPerformanceTrim({make:"Mercedes-Benz", title:"2021 MERCEDES-BENZ C 63 AMG"}), true);
});
