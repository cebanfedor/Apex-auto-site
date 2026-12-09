const test = require("node:test");
const assert = require("node:assert");
const bg = require("../server/bargains");

const NOW = Date.parse("2026-12-06T10:00:00Z");
const lot = (o = {}) => Object.assign({id:"copart-71000001", auction:"copart", lot:"71000001", year:2020, makeId:140, modelId:1000, make:"Toyota", model:"Camry",
  title:"2020 Toyota Camry SE", odometer:60000, condition:"run_and_drives", primaryDamage:"Front End", secondaryDamage:"", document:"Salvage",
  auctionDate:new Date(NOW + 6 * 3600e3).toISOString(), currentBid:1500, estimatedRetailValue:20000, repairCost:3000, location:"Dallas, TX", engine:"2.5l i-4", body:"sedan", sellerType:"insurance", seller:"State Farm Insurance"}, o);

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
const BAND = {p25:5000, p75:6500, median:5600};
test("evaluate: Buy Now ниже ориентира — сигнал", () => {
  const d = bg.evaluate(lot({buyNow:3000, currentBid:0, estimatedRetailValue:0}), BAND, null, NOW);
  assert.ok(d); assert.strictEqual(d.sig[0].kind, "buynow"); assert.strictEqual(d.sig[0].saving, 2600);
});
test("evaluate: Buy Now почти как ориентир — нет сигнала", () => {
  assert.strictEqual(bg.evaluate(lot({buyNow:4800, currentBid:0, estimatedRetailValue:0}), BAND, null, NOW), null);
});
test("evaluate: низкая ставка за несколько часов до торгов", () => {
  const near = lot({timed:true, currentBid:2000, estimatedRetailValue:0, auctionDate:new Date(NOW + 3 * 3600e3).toISOString()});
  const d = bg.evaluate(near, BAND, null, NOW);
  assert.ok(d); assert.strictEqual(d.sig[0].kind, "bid");
  // та же ставка за сутки до торгов — ещё не сигнал (ставки растут к концу)
  assert.strictEqual(bg.evaluate(lot({timed:true, currentBid:2000, estimatedRetailValue:0, auctionDate:new Date(NOW + 10 * 3600e3).toISOString()}), BAND, null, NOW), null);
  // обычные онлайн-торги: низкая ставка перед аукционом — не сигнал
  assert.strictEqual(bg.evaluate(lot({currentBid:2000, estimatedRetailValue:0, auctionDate:new Date(NOW + 3 * 3600e3).toISOString()}), BAND, null, NOW), null);
});
test("evaluate: запас до ACV", () => {
  const d = bg.evaluate(lot({estimatedRetailValue:40000, repairCost:2000, currentBid:0}), BAND, null, NOW);
  assert.ok(d); assert.strictEqual(d.sig[0].kind, "acv"); assert.strictEqual(d.sig[0].margin, 32400);
  // (5600+2000)/20000 = 38%: сигнала acv нет, зато при ремонте ≤12% ACV срабатывает «лёгкий ремонт»
  const d2 = bg.evaluate(lot({estimatedRetailValue:20000, repairCost:2000, currentBid:0}), BAND, null, NOW);
  assert.ok(d2); assert.deepStrictEqual(d2.sig.map(x => x.kind), ["light"]); assert.strictEqual(d2.mask, bg.BIT.light);
  assert.strictEqual(bg.evaluate(lot({estimatedRetailValue:20000, repairCost:3000, currentBid:0}), BAND, null, NOW), null);   // ремонт 15% — не «лёгкий»
});
test("evaluate: резерв продавца ниже ориентира", () => {
  const d = bg.evaluate(lot({sellerReserve:3500, estimatedRetailValue:0, currentBid:0}), BAND, null, NOW);
  assert.ok(d); assert.strictEqual(d.sig[0].kind, "reserve"); assert.strictEqual(d.sig[0].saving, 2100);
  assert.strictEqual(bg.evaluate(lot({sellerReserve:5400, estimatedRetailValue:0, currentBid:0}), BAND, null, NOW), null);   // резерв выше низа вилки
});
test("evaluate: цена ниже средней по архиву похожих (arch)", () => {
  const d = bg.evaluate(lot({buyNow:4400, estimatedRetailValue:0, currentBid:0}), BAND, {count:20, trueMedian:7500}, NOW);
  assert.ok(d); assert.ok(d.sig.some(x => x.kind === "arch")); assert.ok(d.mask & bg.BIT.arch); assert.ok(d.pct >= 1 && d.pct <= 99);
});
test("masksFor: перечисляет маски с нужными битами", () => {
  const m = bg.masksFor(["buynow"]); assert.ok(m.includes(1) && m.includes(3) && !m.includes(2));
  assert.strictEqual(bg.masksFor([]).length, 63);
  assert.strictEqual(bg.topKind(bg.BIT.acv | bg.BIT.buynow), "buynow");
});
test("evaluate: ставка выше вилки — нет", () => {
  assert.strictEqual(bg.evaluate(lot({estimatedRetailValue:40000, currentBid:9000}), BAND, null, NOW), null);
});
test("message: экранирует и содержит сигналы", () => {
  const l = lot({title:"2020 <b>Toyota</b>", buyNow:3000, currentBid:0, estimatedRetailValue:0});
  const d = bg.evaluate(l, BAND, {count:30, trueMedian:4000}, NOW);
  const m = bg.message(l, d);
  assert.ok(m.includes("&lt;b&gt;Toyota")); assert.ok(m.includes("$5,000–$6,500")); assert.ok(m.includes("Buy Now $3,000")); assert.ok(m.includes("$4,000"));
});
test("compsQuery: не шлёт bid/reserve, берёт ACV и ремонт", () => {
  const q = bg.compsQuery(lot());
  assert.strictEqual(q.bid, undefined); assert.strictEqual(q.acv, "20000"); assert.strictEqual(q.repair, "3000"); assert.strictEqual(q.cq, "good");
  assert.strictEqual(bg.compsQuery(lot({secondaryDamage:"Left Side"})).cq, "mid");
});
test("reject: тяжёлый удар (торец + обе стороны) — не кандидат", () => {
  assert.strictEqual(bg.reject(lot({primaryDamage:"Front End", secondaryDamage:"Left & Right Side"}), NOW), "severe_hit");
});
test("ubidFromEntries: макс. ставка непроданных прошлых раундов, без текущего", () => {
  const e = [{date:"2026-12-08T16:30:00", status:"not_sold", bid:2500}, {date:"2026-12-01T16:30:00", status:"not_sold", bid:6575}, {date:"2026-11-17T16:30:00", status:"not_sold", bid:6600}, {date:"2026-11-10T16:30:00", status:"sold", bid:9000}];
  assert.strictEqual(bg.ubidFromEntries(e, "2026-12-08T16:30:00Z", Date.parse("2026-12-08T10:00:00Z")), 6600);
});
test("evaluate: дешёвые лоты (середина вилки < $4 000) не считаются выгодными", () => {
  assert.strictEqual(bg.evaluate(lot({buyNow:600, currentBid:0, estimatedRetailValue:0}), {p25:1400, p75:2200, median:1800}, null, NOW), null);
});

test("market: хлам для Молдовы отсекается", () => {
  assert.strictEqual(bg.reject(lot({make:"RAM", model:"1500", title:"2021 Ram 1500 Big Horn", engine:"5.7l 8", body:"pickup"}), NOW), "md_make");
  assert.strictEqual(bg.reject(lot({make:"Ford", model:"F-150", title:"2021 Ford F-150 Xl", engine:"5.0l v-8", body:"pickup"}), NOW), "md_model");
  assert.strictEqual(bg.reject(lot({make:"Ford", model:"Transit-250", title:"2020 Ford Transit-250 EL Medium Roof"}), NOW), "md_model");
  assert.strictEqual(bg.reject(lot({make:"Toyota", model:"4Runner", title:"2022 Toyota 4Runner Sr5", engine:"4.0l v-6"}), NOW), "md_engine_big");
  assert.strictEqual(bg.reject(lot({make:"Kia", model:"Rio", title:"2020 Kia Rio S", engine:"1.6l i-4"}), NOW), "md_base_trim");
  assert.strictEqual(bg.reject(lot({make:"Honda", model:"CR-V", title:"2026 Honda Cr-V Lx Awd", engine:"1.5l i-4"}), NOW), "md_base_trim");
  assert.strictEqual(bg.reject(lot({sellerType:"non_insurance", seller:"Дилер / частник"}), NOW), "md_seller");
  assert.strictEqual(bg.reject(lot({seller:"Turo Inc", sellerType:"insurance"}), NOW), "md_seller");
  assert.strictEqual(bg.reject(lot({engine:""}), NOW), "md_engine_unknown");
  assert.strictEqual(bg.reject(lot({make:"Tesla", model:"Model Y", title:"2023 Tesla Model Y Long Range", engine:"electric", fuelKind:2}), NOW), null);
  assert.strictEqual(bg.reject(lot({make:"Toyota", model:"RAV4", title:"2022 Toyota Rav4 Xle Premium", engine:"2.5l i-4"}), NOW), null);
});
test("history: перекуп по VIN отсекается", () => {
  const e = (date, status) => ({date, status, bid:1000});
  assert.strictEqual(bg.historyReject([e("2026-11-01", "not_sold"), e("2026-11-20", "not_sold")], "2026-12-06", NOW), "many_rounds");
  assert.strictEqual(bg.historyReject([e("2026-10-01", "sold")], "2026-12-06", NOW), "resold");
  assert.strictEqual(bg.historyReject([e("2026-11-01", "not_sold"), e("2026-12-06", "not_sold")], "2026-12-06", NOW), null);
});
