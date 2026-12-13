const {test} = require("node:test");
const assert = require("node:assert");
const VH = require("../server/vin-hidden");

const V1 = "5YMTS0C04L9B55115", V2 = "WBS4Y9C58JAC87620";
const set = new Set([V1]);

test("vin-hidden: ответ про скрытую машину → 404, чужой — как есть", () => {
  assert.equal(VH.blocked({ok:true, lot:{vin:V1.toLowerCase(), title:"x"}}, set), true);
  assert.equal(VH.blocked({ok:true, vin:V1}, set), true);
  assert.equal(VH.blocked({ok:true, lot:{vin:V2}}, set), false);
  assert.equal(VH.blocked({ok:true, items:[]}, set), false);
});

test("vin-hidden: из списков вырезаются записи, из карт «VIN → данные» — ключи", () => {
  const out = VH.scrub({ok:true, items:[{id:1, vin:V1}, {id:2, vin:V2}], recent:[{vin:V1}], vins:{[V1]:{n:1}, [V2]:{n:2}}}, set);
  assert.deepEqual(out.items.map(x => x.id), [2]);
  assert.equal(out.recent.length, 0);
  assert.deepEqual(Object.keys(out.vins), [V2]);
  assert.strictEqual(VH.scrub({a:1}, new Set()).a, 1);
});

test("vin-hidden: guardResponse подменяет json у ответа", () => {
  const sent = {status:200, body:null};
  const res = {status(c){ sent.status = c; return res; }, json(p){ sent.body = p; }};
  VH.guardResponse(res, set);
  res.json({ok:true, lot:{vin:V1}});
  assert.equal(sent.status, 404);
  assert.equal(sent.body.notFound, true);
  res.status(200);
  res.json({ok:true, items:[{vin:V1}, {vin:V2}]});
  assert.equal(sent.body.items.length, 1);
});

test("vin-hidden: fromRows читает список, мусорные ключи отбрасывает", () => {
  const m = VH.fromRows([{v:{vins:{[V1]:{at:"2026-12-13"}, BAD:{}}}}]);
  assert.deepEqual(Object.keys(m), [V1]);
});
