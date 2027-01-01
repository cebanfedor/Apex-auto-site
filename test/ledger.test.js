const test = require("node:test");
const assert = require("node:assert/strict");
const l = require("../server/ledger");

test("числа и даты из ячеек", () => {
  assert.equal(l.num("$1,200"), 1200);
  assert.equal(l.num("2 700"), 2700);
  assert.equal(l.num("12,5"), 12.5);
  assert.equal(l.num(""), null);
  assert.equal(l.date("31.12.2026"), "2026-12-31");
  assert.equal(l.date("2026-02-30"), null);
});

test("правка ячейки меняет только переданные поля", () => {
  assert.deepEqual(l.clean({sea: "2700", title: "  ", hacker: 1}), {sea: 2700});
});

test("смена стадии ставит даты и переносит в группу, как автоматизации Monday", () => {
  const now = new Date("2027-01-01T10:00:00Z");
  assert.deepEqual(l.applyStage({stage: "Оплачена"}, "Новая", now), {stage: "Оплачена", grp: "active", car_paid_at: "2027-01-01"});
  assert.deepEqual(l.applyStage({stage: "Закрыта"}, "Прибыла", now), {stage: "Закрыта", grp: "archive", closed_at: "2027-01-01"});
  assert.deepEqual(l.applyStage({stage: "Оплачена"}, "Оплачена", now), {stage: "Оплачена"});
});

test("строки импорта имеют одинаковый набор ключей", () => {
  const a = l.importRow({monday_id: "1", title: "A", sea: 1}), b = l.importRow({monday_id: "2", title: "B", grp: "new"});
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  assert.equal(l.importRow({title: "без id"}), null);
});
