const test = require("node:test");
const assert = require("node:assert/strict");
const V = require("../admin/ledger-view");
const S = require("../admin/ledger-stats");

const car = {title: "2019 Tesla Model 3", client: "Ion Popă", phone: "+373 68 123 456", bought_at: "2026-12-30", sea: 2400, comment: "белый"};

test("поиск: все слова в любых полях, без диакритики; телефон и дата", () => {
  for(const q of ["tesla popa", "БЕЛЫЙ 2400", "68123456", "30.12.2026", ""]) assert.ok(V.search(car, q, ["bought_at"]), q);
  assert.ok(!V.search(car, "tesla bmw", ["bought_at"]));
});

test("фильтры столбцов и сортировка с пустыми внизу", () => {
  assert.ok(V.match(2400, "num", ">2000") && V.match(2400, "num", "2000-2500") && !V.match(null, "num", ">0"));
  assert.ok(V.match("2026-12-30", "date", ".12.26") && V.match("2026-12-30", "date", ">01.11.2026") && !V.match("2026-10-01", "date", ">01.11.2026"));
  assert.ok(V.match("", "opt", "=") && !V.match("сам", "opt", "фирма") && V.match(5, "due", "debt") && V.match(0, "due", "none"));
  const rows = [{a: 2}, {a: null}, {a: 10}];
  assert.deepEqual(V.sort(rows, r => r.a, "num", 1).map(r => r.a), [2, 10, null]);
  assert.deepEqual(V.sort(rows, r => r.a, "num", -1).map(r => r.a), [10, 2, null]);
});

test("сводка: марки и модели из названия, месяцы без дыр, повторные клиенты", () => {
  assert.deepEqual(S.parseCar("2019 Tesla Model 3 Long Range"), {year: "2019", make: "Tesla", model: "Model 3"});
  assert.deepEqual(S.parseCar("2021 land rover Range Rover Sport"), {year: "2021", make: "Land Rover", model: "Range Rover"});
  const rows = [
    {title: "2020 BMW X5", client: "Ион", lot_price: 10000, bought_at: "2026-10-05", grp: "archive"},
    {title: "2021 bmw x5", client: "ион", lot_price: 20000, bought_at: "2026-12-01", grp: "active", stage: "Новая"},
    {title: "2018 Ford Fusion", client: "Б", lot_price: 6000, bought_at: "2025-03-01", grp: "archive"}];
  const s = S.summary(rows, "all", "2027-01-01");
  assert.deepEqual([s.count, s.sum, s.avg, s.clients, s.repeat], [3, 36000, 12000, 2, 1]);
  assert.deepEqual([s.makes[0].label, s.makes[0].count, s.models[0].label], ["BMW", 2, "BMW X5"]);
  assert.equal(s.months.length, 22);
  assert.equal(S.group([{t: "FORD FUSION"}, {t: "BMW X5"}], r => r.t, true).map(x => x.label).sort().join(), "BMW X5,Ford Fusion");
  assert.deepEqual(s.years.map(y => [y.year, y.count]), [["2025", 1], ["2026", 2]]);
  assert.equal(S.summary(rows, "90d", "2027-01-01").count, 2);
  assert.equal(S.summary(rows, "prev", "2027-01-01").count, 2);
});
