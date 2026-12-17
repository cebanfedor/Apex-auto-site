// Новый формат фида: sale_date — основной аукцион, timed_sale_date — окончание Timed (30.11.2026).
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://localhost:1";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "x";
const test = require("node:test");
const assert = require("node:assert");
const { normalizeLot } = require("../api/auctions.js");

const H = 3600e3, iso = ms => new Date(Date.now() + ms).toISOString();
const mk = (lot) => ({
  title: "2021 Toyota Camry", year: 2021, vin: "4T1G11AK0MU000000",
  manufacturer: {id: 140, name: "Toyota"}, model: {id: 872, name: "Camry"},
  lots: [{lot: "46000001", status: {id: 3, name: "sale"}, bid: 3000, domain: {id: 3, name: "iaai_com"}, location: {city: "Dallas", country: {iso: "us"}}, ...lot}],
});

test("Timed впереди, основной позже → дата Timed, лот Timed", () => {
  const l = normalizeLot(mk({sale_date: iso(72 * H), timed_sale_date: iso(5 * H)}));
  assert.strictEqual(l.auctionDate, l.timedEnd);
  assert.strictEqual(l.saleStatus.includes("Timed"), true);
});

test("Timed закончился без продажи, основной впереди → дата основного", () => {
  const main = new Date(Math.ceil((Date.now() + 30 * H) / 900e3) * 900e3).toISOString();   // «круглое» время живого аукциона
  const l = normalizeLot(mk({sale_date: main, timed_sale_date: iso(-5 * H)}));
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(main));
  assert.ok(!/Timed/.test(l.saleStatus));
});

test("продан на Timed (статус 6, финал), основной «следующий слот» в будущем → дата Timed, лот продан", () => {
  const t = iso(-20 * H);
  const l = normalizeLot(mk({status: {id: 6, name: "sold"}, bid: 9000, final_bid: 9000, sale_date: iso(100 * H), timed_sale_date: t}));
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(t));
  assert.strictEqual(l.statusId, 6);
  assert.strictEqual(l.finalBid, 9000);
});

test("без timed_sale_date всё как раньше; null не ломает", () => {
  const s = iso(10 * H);
  const l = normalizeLot(mk({sale_date: s, timed_sale_date: null}));
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(s));
  assert.strictEqual(l.timedEnd, undefined);
});

test("только timed_sale_date, основной даты нет → берём Timed", () => {
  const t = iso(8 * H);
  const l = normalizeLot(mk({timed_sale_date: t}));
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(t));
});

// 17.12.2026 (Федор, IAAI 46423084): Timed закрылся, ставка перебила резерв → продан на Timed; будущая дата основного аукциона — просто «базовая».
test("Timed закончился, ставка ≥ резерва, основной в будущем → продан на Timed (дата Timed, финал = ставка)", () => {
  const main = new Date(Math.ceil((Date.now() + 150 * H) / 900e3) * 900e3).toISOString();
  const t = iso(-3 * H);
  const l = normalizeLot(mk({sale_date: main, timed_sale_date: t, bid: 16900, seller_reserve: {price: 15800, updated_at: iso(-80 * H)}}));
  assert.strictEqual(l.statusId, 6);
  assert.strictEqual(l.soldOnTimed, true);
  assert.strictEqual(l.finalBid, 16900);
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(t));
  assert.match(l.saleStatus, /Timed/);
});

test("Timed закончился, ставка НИЖЕ резерва, основной в будущем → лот идёт на основной аукцион (не продан)", () => {
  const main = new Date(Math.ceil((Date.now() + 150 * H) / 900e3) * 900e3).toISOString();
  const l = normalizeLot(mk({sale_date: main, timed_sale_date: iso(-3 * H), bid: 12000, seller_reserve: {price: 15800}}));
  assert.notStrictEqual(l.statusId, 6);
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(main));
});

test("Timed закончился, резерва в фиде нет → не утверждаем продажу, дата основного", () => {
  const main = new Date(Math.ceil((Date.now() + 150 * H) / 900e3) * 900e3).toISOString();
  const l = normalizeLot(mk({sale_date: main, timed_sale_date: iso(-3 * H), bid: 16900}));
  assert.notStrictEqual(l.statusId, 6);
  assert.strictEqual(Date.parse(l.auctionDate), Date.parse(main));
});
