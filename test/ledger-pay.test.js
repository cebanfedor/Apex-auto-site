const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../admin/ledger-pay");

const car = {grp: "new", stage: "Новая", lot_price: 10580, sea: 2700, land: 550, insurance: 106, commission: 300};
const pay = (o, payer = "сам") => P.makePayment({part: "ship", at: "2027-01-02", amount: 1000, cur: "USD", method: "cash", ...o}, payer, 1);

test("долг = цена минус платежи", () => {
  assert.equal(P.due(car, "lot"), 10580);
  assert.equal(P.due(car, "ship"), 3656);
  const r = {...car, payments: [pay({}).payment]};
  assert.equal(P.due(r, "ship"), 2656);
  assert.equal(P.debt(r), 10580 + 2656);
});

test("фирма — только леи через банк, «сам» — только доллары", () => {
  assert.ok(pay({}, "фирма").error);
  const p = pay({cur: "MDL", method: "bank", amount: "17 500", rate: "17,5"}, "фирма").payment;
  assert.equal(p.usd, 1000);
  assert.ok(pay({cur: "MDL", rate: 17}, "сам").error);
  assert.ok(pay({part: "lot", method: "cash"}, "сам").error);
  assert.ok(pay({cur: "MDL", method: "bank"}, "фирма").error);   // без курса
});

test("старые строки: оплаченный лот и архив не висят долгом; «закрыто» обнуляет", () => {
  assert.equal(P.due({...car, stage: "Оплачена"}, "lot"), 0);
  assert.equal(P.due({...car, monday_id: "1", grp: "archive", stage: null}, "ship"), 0);
  // закрыли уже на сайте или заведена на сайте — неоплаченная дорога не пропадает
  assert.equal(P.due({...car, monday_id: "1", grp: "archive", stage: "Закрыта", closed_at: "2027-02-01"}, "ship"), 3656);
  assert.equal(P.due({...car, grp: "archive", stage: "Закрыта"}, "ship"), 3656);
  assert.equal(P.debt({...car, payments: [{part: "lot", settled: true}, {part: "ship", settled: true}]}), 0);
});

test("доплата за перевод: Канада 300, США 100, постоянному со скидкой — 80; входит в долг за лот", () => {
  const rows = [{client: "Ion  Popă", ship_from: "GA", extra_pay: 80}, {client: "Б", ship_from: "NY", extra_pay: 600}];
  assert.equal(P.transferFee(true, "ion popa", rows), 300);
  assert.equal(P.transferFee(false, "ion popa", rows), 80);
  assert.equal(P.transferFee(false, "Б", rows), 100);
  assert.equal(P.transferFee(false, "", rows), 100);
  assert.equal(P.due({...car, extra_pay: 100}, "lot"), 10680);
});

test("стадия: полная оплата лота → «Оплачена», удаление платежа → обратно", () => {
  const r = {...car, extra_pay: 100};
  const part = [{part: "lot", usd: 5000}], full = [...part, {part: "lot", usd: 5680}];
  assert.equal(P.stageAfterPayments(r, part), null);
  assert.equal(P.stageAfterPayments({...r, payments: part}, full), "Оплачена");
  assert.equal(P.stageAfterPayments({...r, stage: "Оплачена", payments: full}, part), "Новая");
  assert.equal(P.stageAfterPayments({...r, stage: "В пути", payments: full}, part), null);
  assert.equal(P.stageAfterPayments(r, [{part: "ship", usd: 99999}]), null);
});

test("цвет долга: лот и прибывающая дорога красным, дальняя дорога оранжевым", () => {
  assert.equal(P.urgency(car, "lot", "2027-01-01"), "red");
  assert.equal(P.urgency(car, "ship", "2027-01-01"), "orange");
  assert.equal(P.urgency({...car, eta_port: "2027-01-08"}, "ship", "2027-01-01"), "red");
  assert.equal(P.urgency({...car, stage: "Оплачена"}, "lot", "2027-01-01"), "");
});

test("имя клиента: порядок слов и диакритика не важны; после объединения узнаётся прежнее написание", () => {
  const rows = [{client: "Lazăr Ion", client_orig: "Lazar"}];
  for(const typed of ["Ion Lazar", "lazar ion", "Lazar"]) assert.equal(P.knownName(rows, typed), "Lazăr Ion", typed);
  assert.equal(P.knownName(rows, "Ion Susanu"), "Ion Susanu");
});
