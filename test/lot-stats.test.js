const test = require("node:test");
const assert = require("node:assert");
const {lotStats} = require("../server/model-stats");

const mk = (price, year, extra = {}) => ({final_bid:price, year, odometer_mi:50000, fuel_id:4, fuel_x:0, dmg:"Front End", auction:"copart", lot:String(60000000 + price), ca:false, date:"2026-10-15T15:00:00Z", ...extra});

test("lotStats: медиана, средняя, самый дорогой/дешёвый, диапазон, число продаж", () => {
  const pool = [];
  for(let i = 0; i < 20; i++) pool.push(mk(8000 + i * 250, 2019 + (i % 4)));
  const s = lotStats(pool, {year:2020, odo:50000, genFrom:2018, genTo:2022});
  // 2020 — только 5 продаж (<10) → берём год ±1 (2019–2021): 15 продаж; весь кузов (20) — справочно
  assert.strictEqual(s.n, 15);
  assert.strictEqual(s.scope.kind, "ymi");
  assert.deepStrictEqual([s.scope.yearFrom, s.scope.yearTo], [2019, 2021]);
  assert.strictEqual(s.gen.n, 20);
  assert.strictEqual(s.max.price, 12500);
  assert.strictEqual(s.min.price, 8000);
  assert.ok(s.p25 < s.median && s.median < s.p75);
  assert.strictEqual(s.hist.counts.reduce((a, b) => a + b, 0), 15);
  assert.ok(s.recent.length > 0 && s.recent[0].lot);
  assert.ok(s.years.length >= 2);
});

test("lotStats: фильтр по кузову, стране и топливу", () => {
  const pool = [];
  for(let i = 0; i < 10; i++) pool.push(mk(9000 + i * 100, 2020));          // бензин, США
  for(let i = 0; i < 10; i++) pool.push(mk(20000 + i * 100, 2020, {fuel_x:3}));   // гибрид — дороже
  for(let i = 0; i < 10; i++) pool.push(mk(5000, 2015));                    // другой кузов
  for(let i = 0; i < 10; i++) pool.push(mk(15000, 2020, {ca:true}));        // Канада (CAD)
  const gas = lotStats(pool, {year:2020, genFrom:2018, genTo:2022, fuelId:4});
  assert.strictEqual(gas.n, 10);
  assert.ok(gas.max.price < 10000);
  const hyb = lotStats(pool, {year:2020, genFrom:2018, genTo:2022, fuelId:3});
  assert.ok(hyb.min.price >= 20000);
  const ca = lotStats(pool, {year:2020, genFrom:2018, genTo:2022, country:"ca"});
  assert.strictEqual(ca.n, 10);
});

test("lotStats: мало продаж → null", () => {
  assert.strictEqual(lotStats([mk(9000, 2020), mk(9500, 2020)], {year:2020, genFrom:2018, genTo:2022}), null);
});

test("lotStats: основная статистика — по похожей машине (тот же год и пробег), а не по всему кузову", () => {
  const pool = [];
  for(let i = 0; i < 14; i++) pool.push(mk(4000 + i * 50, 2024, {odometer_mi:60000}));     // ровно наш год и пробег — дешёвые
  for(let i = 0; i < 14; i++) pool.push(mk(4200 + i * 50, 2024, {odometer_mi:180000}));    // тот же год, но пробег сильно выше
  for(let i = 0; i < 40; i++) pool.push(mk(9000 + i * 100, 2021, {odometer_mi:60000}));    // другой год кузова — дороже
  const s = lotStats(pool, {year:2024, odo:60000, genFrom:2019, genTo:2026});
  assert.strictEqual(s.scope.kind, "ymi");
  assert.deepStrictEqual([s.scope.yearFrom, s.scope.yearTo], [2024, 2024]);
  assert.strictEqual(s.n, 14);
  assert.ok(s.median < 5000, "медиана по похожим, не по всему кузову: " + s.median);
  assert.ok(s.gen.n === 68 && s.gen.median > 5000);
  assert.ok(s.recent.every(r => r.year === 2024));
});

test("lotStats: без пробега — по году; мало похожих — расширяем до всего кузова", () => {
  const few = [];
  for(let i = 0; i < 6; i++) few.push(mk(7000 + i * 100, 2020));
  const s1 = lotStats(few, {year:2020, genFrom:2018, genTo:2022});
  assert.strictEqual(s1.scope.kind, "gen");   // 6 < 10 — берём весь кузов
  const many = [];
  for(let i = 0; i < 12; i++) many.push(mk(7000 + i * 100, 2020));
  for(let i = 0; i < 12; i++) many.push(mk(12000 + i * 100, 2022));
  const s2 = lotStats(many, {year:2020, genFrom:2018, genTo:2022});
  assert.strictEqual(s2.scope.kind, "y");
  assert.strictEqual(s2.n, 12);
});

test("lotStats: учитывает состояние лота — не сравниваем целую машину с убитыми", () => {
  const pool = [];
  // 12 лёгких повреждений (дорого) и 12 тяжёлых (дёшево), один год и пробег
  for(let i = 0; i < 12; i++) pool.push(mk(9000 + i * 100, 2024, {dmg:"Minor Dent/Scratches", run:true, doc:"", odometer_mi:60000}));
  for(let i = 0; i < 12; i++) pool.push(mk(1500 + i * 100, 2024, {dmg:"Front End / Rear End", run:false, doc:"", odometer_mi:60000}));
  const rowCoef = r => (/minor/i.test(r.dmg) ? 1.0 : 0.6);
  const light = lotStats(pool, {year:2024, odo:60000, genFrom:2019, genTo:2026, coef:1.0, rowCoef});
  assert.ok(light.scope.cond, "выборка сужена по состоянию");
  assert.strictEqual(light.n, 12);
  assert.ok(light.median > 9000, "медиана по похожему состоянию: " + light.median);
  const noCond = lotStats(pool, {year:2024, odo:60000, genFrom:2019, genTo:2026});
  assert.strictEqual(noCond.n, 24);
  assert.ok(noCond.median < light.median);
});
