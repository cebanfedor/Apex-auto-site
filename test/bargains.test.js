const test = require("node:test");
const assert = require("node:assert");
const bg = require("../server/bargains");

const NOW = Date.parse("2026-12-06T10:00:00Z");
const lot = (o = {}) => Object.assign({id:"copart-71000001", auction:"copart", lot:"71000001", year:2020, makeId:140, modelId:1000, make:"Toyota", model:"Camry",
  title:"2020 Toyota Camry SE", odometer:60000, condition:"run_and_drives", primaryDamage:"Front End", secondaryDamage:"", document:"Salvage",
  auctionDate:new Date(NOW + 6 * 3600e3).toISOString(), currentBid:1500, estimatedRetailValue:20000, repairCost:3000, location:"Dallas, TX"}, o);

test("reject: подходящий лот проходит", () => assert.strictEqual(bg.reject(lot(), NOW), null));
test("reject: фильтры", () => {
  assert.strictEqual(bg.reject(lot({year:2016}), NOW), "year");
  assert.strictEqual(bg.reject(lot({condition:"not_run"}), NOW), "not_running");
  assert.strictEqual(bg.reject(lot({primaryDamage:"Burn"}), NOW), "heavy_damage");
  assert.strictEqual(bg.reject(lot({secondaryDamage:"Undercarriage"}), NOW), "heavy_damage");
  assert.strictEqual(bg.reject(lot({document:"Non-Repairable"}), NOW), "junk_title");
  assert.strictEqual(bg.reject(lot({repairCost:9000}), NOW), "repair_high");
  assert.strictEqual(bg.reject(lot({auctionDate:new Date(NOW + 20 * 60e3).toISOString()}), NOW), "too_soon");
  assert.strictEqual(bg.reject(lot({auctionDate:new Date(NOW + 48 * 3600e3).toISOString()}), NOW), "too_far");
  assert.strictEqual(bg.reject(lot({location:"Toronto, Ontario"}), NOW), "canada");
  assert.strictEqual(bg.reject(lot({body:"motorcycle"}), NOW), "not_car");
  assert.strictEqual(bg.reject(lot({auctionDate:""}), NOW), "no_date");
});
test("evaluate: большая разница — выгодный лот", () => {
  const d = bg.evaluate(lot(), {p25:5000, p75:6500, median:5600}, {count:30, trueMedian:8000});
  assert.ok(d); assert.strictEqual(d.gapUsd, 2400); assert.strictEqual(d.gapPct, 30);
});
test("evaluate: мало похожих / маленькая разница / ставка выше вилки — нет", () => {
  assert.strictEqual(bg.evaluate(lot(), {p25:5000, p75:6500, median:5600}, {count:5, trueMedian:8000}), null);
  assert.strictEqual(bg.evaluate(lot(), {p25:5000, p75:6500, median:7000}, {count:30, trueMedian:8000}), null);
  assert.strictEqual(bg.evaluate(lot(), {p25:2000, p75:2500, median:2200}, {count:30, trueMedian:3000}), null);   // разница < $1500
  assert.strictEqual(bg.evaluate(lot({currentBid:9000}), {p25:5000, p75:6500, median:5600}, {count:30, trueMedian:8000}), null);
});
test("evaluate: ставка ниже ориентира помечается", () => {
  const d = bg.evaluate(lot({currentBid:3000}), {p25:5000, p75:6500, median:5600}, {count:30, trueMedian:8000});
  assert.ok(d.bidBelow);
});
test("message: экранирует и содержит цифры", () => {
  const d = bg.evaluate(lot({title:"2020 <b>Toyota</b>"}), {p25:5000, p75:6500, median:5600}, {count:30, trueMedian:8000});
  const m = bg.message(lot({title:"2020 <b>Toyota</b>"}), d);
  assert.ok(m.includes("&lt;b&gt;Toyota")); assert.ok(m.includes("$5,000–$6,500")); assert.ok(m.includes("$8,000")); assert.ok(m.includes("−$2,400"));
});
test("compsQuery: не шлёт bid/reserve, берёт ACV и ремонт", () => {
  const q = bg.compsQuery(lot());
  assert.strictEqual(q.bid, undefined); assert.strictEqual(q.acv, "20000"); assert.strictEqual(q.repair, "3000"); assert.strictEqual(q.cq, "good");
  assert.strictEqual(bg.compsQuery(lot({secondaryDamage:"Left Side"})).cq, "mid");
});
