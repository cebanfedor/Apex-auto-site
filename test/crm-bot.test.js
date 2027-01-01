const test = require("node:test");
const assert = require("node:assert/strict");
const bot = require("../server/crm-bot");

const car = {grp: "active", stage: "В пути", title: "BMW <X5>", client: "Ион", vin: "X".repeat(17), sea: 2400, land: 500, commission: 300, delivery_payer: "фирма", eta_port: "2027-01-08"};

test("уведомление о прибытии: за 10 дней, один раз, только при долге", () => {
  assert.ok(bot.needsArrivalAlert(car, "2027-01-01"));
  assert.ok(!bot.needsArrivalAlert(car, "2026-12-20"));
  assert.ok(!bot.needsArrivalAlert({...car, arr_notified: "2027-01-07"}, "2027-01-01"));
  assert.ok(!bot.needsArrivalAlert({...car, payments: [{part: "ship", settled: true}]}, "2027-01-01"));
});

test("фирме сумма в леях, HTML экранируется", () => {
  const [mine, client] = bot.arrivalTexts(car, 17.5);
  assert.match(mine, /BMW &lt;X5&gt;/);
  assert.match(client, /56 000 лей/);
});

test("команды и поиск", () => {
  assert.match(bot.reply("💰 Долги", [car], "2027-01-01"), /Должники: 1 · \$3 200/);
  assert.match(bot.reply("🚢 Прибывают", [car], "2027-01-01"), /08\.01/);
  assert.match(bot.reply("ион", [car], "2027-01-01"), /Найдено: 1/);
  assert.match(bot.reply("xx", [car], "2027-01-01"), /Кнопки внизу/);
});

test("дата порта из трекера", () => {
  assert.equal(bot.etaFrom({container: {portArrival: "2027-02-15"}}), "2027-02-15");
  assert.equal(bot.etaFrom({error: "not_found"}), null);
});
