// Рестайлинг: сторона по модельному году, подпись, сужение пула; интеграция в lotStats
const test = require("node:test"), assert = require("node:assert");
const FL = require("../server/facelifts");
const {lotStats} = require("../server/model-stats");

test("side: дорестайлинг / рестайлинг / несколько границ / нет модели", () => {
  assert.strictEqual(FL.side(872, 2020), 0);   // Camry XV70, рестайлинг 2021
  assert.strictEqual(FL.side(872, 2021), 1);
  assert.strictEqual(FL.side(243, 2013), 0);   // Durango: границы 2014 и 2021
  assert.strictEqual(FL.side(243, 2016), 1);
  assert.strictEqual(FL.side(243, 2022), 2);
  assert.strictEqual(FL.side(999999, 2020), null);
});

test("label: подпись только внутри поколения с рестайлингом", () => {
  assert.strictEqual(FL.label(872, 2019, 2018, 2024), "pre");
  assert.strictEqual(FL.label(872, 2022, 2018, 2024), "post");
  assert.strictEqual(FL.label(872, 2026, 2025, 0), "");      // новое поколение XV80 — границы внутри нет
  assert.strictEqual(FL.label(999999, 2020, 2018, 2024), "");
});

test("narrow: режет по стороне, но не оставляет мало продаж", () => {
  const mk = (y, n) => Array.from({length:n}, () => ({year:y}));
  const rows = [...mk(2019, 8), ...mk(2020, 8), ...mk(2021, 8), ...mk(2022, 8)];
  const post = FL.narrow(rows, 872, 2022, 6);
  assert.ok(post.matched && post.rows.length === 16 && post.rows.every(r => r.year >= 2021));
  const few = FL.narrow([...mk(2019, 8), ...mk(2021, 3)], 872, 2021, 6);   // на стороне рестайлинга лишь 3 — не режем
  assert.ok(!few.matched && few.rows.length === 11);
  assert.ok(!FL.narrow(rows, 999999, 2022, 6).matched);
});

test("lotStats: рестайлинг сравнивается с рестайлингом, а не с дорестайлингом", () => {
  const row = (y, p) => ({final_bid:p, year:y, odometer_mi:60000, fuel_id:4, fuel_x:0, dmg:"Front End", auction:"copart", lot:String(70000000 + y * 10 + p % 7), ca:false, date:"2026-10-15T15:00:00Z"});
  const pool = [];
  for(let i = 0; i < 12; i++) pool.push(row(2019, 8000 + i * 50));     // дорестайлинг — дешевле
  for(let i = 0; i < 12; i++) pool.push(row(2020, 8500 + i * 50));
  for(let i = 0; i < 12; i++) pool.push(row(2021, 12000 + i * 50));    // рестайлинг — дороже
  for(let i = 0; i < 12; i++) pool.push(row(2022, 12500 + i * 50));
  const post = lotStats(pool, {year:2021, odo:60000, genFrom:2018, genTo:2024, modelId:872});
  assert.ok(post.median >= 12000, "рестайлинг не должен тянуться вниз дорестайлингом: " + post.median);
  assert.strictEqual(post.scope.facelift, "post");
  const pre = lotStats(pool, {year:2020, odo:60000, genFrom:2018, genTo:2024, modelId:872});
  assert.ok(pre.median < 9500, "дорестайлинг: " + pre.median);
  assert.strictEqual(pre.scope.facelift, "pre");
  const none = lotStats(pool, {year:2021, odo:60000, genFrom:2018, genTo:2024, modelId:999999});
  assert.strictEqual(none.scope.facelift, "");
});
