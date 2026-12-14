// Канада: собственный архив итогов торгов — строки, сводка, «выгодность», сборщик (09.12.2026)
const test = require("node:test");
const assert = require("node:assert");
const c = require("../server/ca-results");

const car = (id, start, bid, mk, ends) => ({id, year:2022, vin:"1HGCM82633A004352", brand:{name:"Toyota"}, model:{name:"RAV4"}, badge:"XLE", fuel:{id:4},
  listings:[{auction_at:ends, current_bid:bid, odometer:30000, source_data:{starting_bid:start, market_price_average:mk, condition_grade:"4.5", has_accident:false, auction_channel:"tradeRev"}}]});
const iso = ms => new Date(ms).toISOString();

test("rowOf: ключ по лоту и времени, ставка выше стартовой = были торги", () => {
  const now = Date.now(), r = c.rowOf(car("a", 1000, 8000, 20000, iso(now + 3600e3)));
  assert.ok(r.id.startsWith("a|") && r.had_bids && r.last_bid === 8000 && r.market_avg === 20000 && r.grade === 4.5);
  assert.strictEqual(c.rowOf(car("b", 1000, 1000, 20000, iso(now))).had_bids, false);       // ставка = стартовая — ставок не было
  assert.strictEqual(c.rowOf(car("c", 1000, 0, 20000, "")), null);                            // без даты торгов — не пишем
});

test("summarize / dealVerdict: порог по нижней четверти, пока мало данных — не объявляем", () => {
  const rows = []; for(let i = 0; i < 120; i++) rows.push({had_bids:true, last_bid:7000 + i * 50, market_avg:20000});
  const sum = c.summarize(rows);
  assert.ok(sum.ratio.n === 120 && sum.bid.median > 9000);
  assert.ok(c.dealVerdict({had_bids:true, last_bid:6500, market_avg:20000}, sum));
  assert.strictEqual(c.dealVerdict({had_bids:true, last_bid:9000, market_avg:20000}, sum), null);
  assert.strictEqual(c.dealVerdict({had_bids:true, last_bid:6500, market_avg:20000}, c.summarize(rows.slice(0, 30))), null);   // мало образцов
});

test("collect: пишет только лоты в горизонте и останавливается на первой странице за горизонтом", async () => {
  const now = Date.now(), written = [];
  const pages = [[car("a", 1000, 8000, 20000, iso(now + 30 * 60e3)), car("b", 1000, 0, 20000, iso(now + 50 * 60e3))], [car("z", 1, 1, 1, iso(now + 5 * 3600e3))], [car("y", 1, 1, 1, iso(now + 6 * 3600e3))]];
  let called = 0;
  const out = await c.collect({search: async p => { called++; return pages[p - 1] || []; }, upsert: async rows => written.push(...rows.map(r => r.car_id)), now});
  assert.deepStrictEqual(written, ["a", "b"]);
  assert.strictEqual(called, 2);
  assert.strictEqual(out.written, 2);
});
