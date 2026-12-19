// Каркас «доставка до порта назначения» (19.12.2026): без цены моря — «по запросу» (sea/totalUsd = null), с ценой — считается; Молдова не затронута.
const test = require("node:test");
const assert = require("node:assert");
const calc = require("../calc-core.js");

const loc = {autoPort:"nj", landPrice:400};

test("порт без цены моря: sea=null, totalUsd=null, известная часть считается", () => {
  const r = calc.computePort({lotPrice:10000, dest:"poti", location:loc});
  assert.strictEqual(r.sea, null);
  assert.strictEqual(r.totalUsd, null);
  assert.ok(r.knownUsd > 10000);
  assert.strictEqual(r.dest.label, "Поти");
});

test("порт с ценой моря: надбавки за тип и топливо как у seaShippingFor", () => {
  calc.DEST_SEA.__t = {nj:2900};
  try{
    const sedan = calc.destSeaFor("__t", "sedan", "gasoline", "nj");
    assert.strictEqual(sedan, 2900);
    assert.strictEqual(calc.destSeaFor("__t", "suv", "hybrid", "nj"), 2900 + 300 + 100);
    assert.strictEqual(calc.destSeaFor("__t", "moto", "gasoline", "nj"), null);
    const r = calc.computePort({lotPrice:10000, dest:"__t", location:loc});
    assert.strictEqual(r.totalUsd, r.knownUsd + 2900);
  } finally { delete calc.DEST_SEA.__t; }
});

test("Молдова: compute() не зависит от портов назначения", () => {
  const a = calc.compute({lotPrice:10000, location:loc, vehicleType:"sedan", fuel:"gasoline", year:2021, engineLiters:2});
  assert.ok(a.totalUsd > 10000);
});
