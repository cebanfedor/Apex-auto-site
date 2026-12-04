const test = require("node:test");
const assert = require("node:assert");
const {lotStats} = require("../server/model-stats");

const mk = (price, year, extra = {}) => ({final_bid:price, year, odometer_mi:50000, fuel_id:4, fuel_x:0, dmg:"Front End", auction:"copart", lot:String(60000000 + price), ca:false, date:"2026-10-15T15:00:00Z", ...extra});

test("lotStats: медиана, средняя, самый дорогой/дешёвый, диапазон, число продаж", () => {
  const pool = [];
  for(let i = 0; i < 20; i++) pool.push(mk(8000 + i * 250, 2019 + (i % 4)));
  const s = lotStats(pool, {year:2020, odo:50000, genFrom:2018, genTo:2022});
  assert.strictEqual(s.n, 20);
  assert.strictEqual(s.max.price, 12750);
  assert.strictEqual(s.min.price, 8000);
  assert.ok(s.median >= 10000 && s.median <= 10500);
  assert.ok(s.p25 < s.median && s.median < s.p75);
  assert.strictEqual(s.hist.counts.reduce((a, b) => a + b, 0), 20);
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
