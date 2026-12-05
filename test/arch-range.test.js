// archRangeTotal: точное число продаж архива за период из снимка (куски по дням, Copart отдельно)
const test = require("node:test"), assert = require("node:assert");
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://localhost:1";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "x";
const m = require("../api/auctions.js");
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const D = 864e5, today = Date.parse(iso(Date.now()) + "T00:00:00Z");
const day = i => iso(today - i * D) + "_" + iso(today - (i - 1) * D);

test("сумма по дням: все / Copart / IAAI", async () => {
  m.__setCountSnap({keys:{}, at:Date.now(), readAt:Date.now(), arch:{days:{[day(3)]:{n:100, c:60}, [day(2)]:{n:200, c:50}, [day(1)]:{n:300, c:100}}}});
  const from = iso(today - 3 * D), to = iso(today);
  assert.equal(await m.archRangeTotal("all", from, to), 600);
  assert.equal(await m.archRangeTotal("copart", from, to), 210);
  assert.equal(await m.archRangeTotal("iaai", from, to), 390);
});
test("нет дня в снимке или нет Copart — null (работает прежний счёт)", async () => {
  m.__setCountSnap({keys:{}, at:Date.now(), readAt:Date.now(), arch:{days:{[day(2)]:{n:200, c:null}}}});
  assert.equal(await m.archRangeTotal("all", iso(today - 3 * D), iso(today)), null);
  assert.equal(await m.archRangeTotal("copart", iso(today - 2 * D), iso(today - D)), null);
  assert.equal(await m.archRangeTotal("all", iso(today - 2 * D), iso(today - D)), 200);
});
test("кривые даты и слишком длинный период — null", async () => {
  m.__setCountSnap({keys:{}, at:Date.now(), readAt:Date.now(), arch:{days:{}}});
  assert.equal(await m.archRangeTotal("all", "bad", "2026-12-01"), null);
  assert.equal(await m.archRangeTotal("all", "2026-01-01", "2026-12-01"), null);
});
