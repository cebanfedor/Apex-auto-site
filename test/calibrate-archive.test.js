// Калибровка ориентира ставки по архиву проданных лотов (04.12.2026): вилка не может уйти далеко от реальных продаж
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://localhost";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "x";
const test = require("node:test");
const assert = require("node:assert");
const {calibrateToArchive} = require("../api/auctions");

test("Porsche Boxster: вилка 41,8–56,7к при продажах ~20к тянется к архиву", () => {
  const r = calibrateToArchive({lo:41800, mid:49250, hi:56700}, {count:8, median:20500, p25:20500, p75:26000});
  assert.ok(r.mid <= 20500 * 1.4 + 100, "середина не выше +40% к медиане архива: " + r.mid);
  assert.ok(r.mid >= 20500 && r.mid < 41000, r.mid);
  assert.ok(r.lo <= r.mid && r.hi >= r.mid);
  assert.ok(r.changed);
});
test("архив дороже оценки — вилка поднимается", () => {
  const r = calibrateToArchive({lo:9000, mid:10000, hi:11500}, {count:15, median:15000, p25:15000, p75:18000});
  assert.ok(r.mid >= 11000 && r.mid <= 12500, r.mid);
});
test("оценка близко к архиву — почти не меняется", () => {
  const r = calibrateToArchive({lo:19000, mid:21000, hi:25000}, {count:10, median:20800, p25:20800, p75:24500});
  assert.ok(!r.changed);
});
test("мало продаж (<3) или нет архива — без изменений", () => {
  assert.strictEqual(calibrateToArchive({lo:1, mid:2, hi:3}, {count:2, median:100, p25:100, p75:120}), null);
  assert.strictEqual(calibrateToArchive({lo:1, mid:2, hi:3}, null), null);
});
test("тонкий архив (3–5) — допуск шире, но вилка всё равно тянется", () => {
  const r = calibrateToArchive({lo:41800, mid:49250, hi:56700}, {count:4, median:20000, p25:20000, p75:24000});
  assert.ok(r.mid <= 20000 * 1.5 + 100, r.mid);
});
