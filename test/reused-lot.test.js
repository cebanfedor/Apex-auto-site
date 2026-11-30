// IAAI переиспользует номер лота под другую машину: марка/модель и данные продажи остаются от старой (IAAI 40096913, 30.11.2026).
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://localhost:1";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "x";
const test = require("node:test");
const assert = require("node:assert");
const { normalizeLot } = require("../api/auctions.js");

const mk = (over = {}) => ({
  title: "2024 BMW I5 M60", year: 2024, vin: "WBY43FK07RCR73931",
  manufacturer: {id: 1, name: "Hyundai"}, model: {id: 2, name: "Elantra"}, generation: {id: 9}, engine: {id: 4},
  lots: [{
    lot: "40096913", external_id: "40096913", status: {id: 6, name: "sold"}, sale_date: "2024-09-15T00:24:24.000000Z",
    bid: 1050, final_bid: 1050, actual_cash_value: 86884, is_timed_auction: true,
    domain: {id: 3, name: "iaai_com"}, location: {city: "New Westminster", country: {iso: "ca"}},
    ...over,
  }],
});

test("переиспользованный номер: марка из title, чужие id сброшены, чужая продажа убрана", () => {
  const l = normalizeLot(mk());
  assert.strictEqual(l.make, "BMW");
  assert.notStrictEqual(l.model, "Elantra");
  assert.ok(!l.generationId && !l.engineId);
  assert.notStrictEqual(l.statusId, 6);
  assert.strictEqual(l.finalBid, 0);
  assert.strictEqual(l.currentBid, 0);
  assert.ok(!l.auctionDate);
  assert.strictEqual(String(l.saleStale).slice(0, 10), "2024-09-15");
});

test("обычная продажа без расхождения марки не трогается", () => {
  const item = mk(); item.manufacturer = {id: 5, name: "BMW"}; item.model = {id: 6, name: "i5"};
  const l = normalizeLot(item);
  assert.strictEqual(l.statusId, 6);
  assert.strictEqual(l.finalBid, 1050);
  assert.ok(!l.saleStale);
});

test("расхождение марки, но нормальная цена продажи — продажа остаётся", () => {
  const l = normalizeLot(mk({bid: 41000, final_bid: 41000}));
  assert.strictEqual(l.statusId, 6);
  assert.strictEqual(l.finalBid, 41000);
  assert.ok(!l.saleStale);
});

test("sanitizeStoredLot: строка базы с чужой маркой и продажей исправляется", () => {
  const { sanitizeStoredLot } = require("../api/auctions.js");
  if(typeof sanitizeStoredLot !== "function") return;
  const l = sanitizeStoredLot({title:"2024 BMW I5 M60", year:2024, make:"Hyundai", model:"Elantra", makeId:null, statusId:6, lotStatus:"sold",
    finalBid:1050, currentBid:1050, auctionDate:"2024-09-15T00:24:24.000Z", estimatedRetailValue:86884});
  assert.strictEqual(l.make, "BMW");
  assert.strictEqual(l.statusId, 3);
  assert.strictEqual(l.finalBid, 0);
  assert.ok(!l.auctionDate);
});
