const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const LL = require("../admin/ledger-lot");
const C = require("../calc-core");
const {LOCATIONS, CANADA_LOCATIONS} = require("../locations");

const opts = {calc: C, locations: LOCATIONS, canadaLocations: CANADA_LOCATIONS, today: "2027-01-01"};

test("копия поиска площадки совпадает с auctions.js", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "auctions.js"), "utf8");
  const site = new Function("window", src.slice(src.indexOf("  const US_STATE_BY_NAME"), src.indexOf("  // Живые курсы MDL")) + ";return findLotLocation")({LOCATIONS});
  for(const auction of ["copart", "iaai"]) for(const l of LOCATIONS){
    const lot = {auction, location: `${l.city}, ${l.state}`.toLowerCase()};
    assert.deepEqual(LL.findLotLocation(lot, LOCATIONS), site(lot), lot.location);
  }
});

test("Cadillac XT6 из Georgia — как вписано в Monday", () => {
  const lot = {auction: "iaai", lot: "45763747", vin: "1GYKPAR46RZ744320", title: "2024 Cadillac Xt6 Fwd Luxury", make: "Cadillac", model: "XT6",
    body: "suv", fuel: "gasoline", location: "lake city, georgia", statusId: 6, finalBid: 9350, auctionDate: "2026-12-30T14:30:00Z"};
  const {row} = LL.draft(lot, opts);
  assert.deepEqual([row.ship_from, row.sea, row.land, row.bought_at, row.commission], ["GA", 2700, 550, "2026-12-30", 300]);
  assert.equal(row.lot_price, 9350 + row.auction_fee);
  assert.equal(row.insurance, Math.max(100, Math.round(row.lot_price * 0.01)));
});

test("ставка берётся из продажи этого лота в истории по VIN", () => {
  const history = {entries: [{status: "sold", lot: "71863206", bid: 11000, date: "2026-12-30"}]};
  assert.equal(LL.bidOf({lot: "71863206", statusId: 6, finalBid: 4150}, history).bid, 11000);
});

test("без ставки суммы не выдумываются", () => {
  const {row, notes} = LL.draft({auction: "copart", location: "nowhere", title: "X"}, opts);
  assert.equal(row.lot_price, null);
  assert.equal(row.land, null);
  assert.ok(notes.length >= 2);
});

test("канадский лот: ставка CAD → USD, отправка CAD, доплата за перевод 300", () => {
  const loc = CANADA_LOCATIONS[0];
  const lot = {auction: "copart", lot: "1", vin: "C".repeat(17), title: "2022 BMW X3", body: "suv", fuel: "gasoline",
    location: `${loc.name}, ${loc.province || loc.state || ""}`.toLowerCase(), odometerUnit: "km", stateCode: loc.province || loc.state, currentBid: 10000};
  const d = LL.draft(lot, {...opts, cadUsd: 0.7});
  assert.equal(d.canada, true);
  assert.deepEqual([d.row.ship_from, d.row.bid], ["CAD", 7000]);
  assert.ok(d.row.sea > 0 && d.row.lot_price > 7000);
  assert.equal(require("../admin/ledger-pay").transferFee(d.canada, "", []), 300);
});

test("Канаду узнаём и по коду провинции строчными, и по километрам без слова Canada", () => {
  for(const lot of [{location: "london, on"}, {location: "somewhere", odometerUnit: "km"}])
    assert.equal(LL.draft({auction: "copart", title: "X", currentBid: 100, ...lot}, opts).canada, true);
  assert.equal(LL.draft({auction: "copart", title: "X", currentBid: 100, location: "los angeles, ca", odometerUnit: "mi"}, opts).canada, false);
});
