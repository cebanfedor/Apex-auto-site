// Каркас «доставка до порта назначения» (19.12.2026): без цены моря — «по запросу» (sea/totalUsd = null), с ценой — считается; Молдова не затронута.
const test = require("node:test");
const assert = require("node:assert");
const calc = require("../calc-core.js");

const loc = {autoPort:"nj", landPrice:400};

test("порт без цены моря: sea=null, totalUsd=null, известная часть считается", () => {
  const r = calc.computePort({lotPrice:10000, dest:"__noprice", location:loc});
  assert.strictEqual(r.sea, null);
  assert.strictEqual(r.customs, null);
  assert.strictEqual(r.totalUsd, null);
  assert.ok(r.knownUsd > 10000);
});

test("порт с ценой моря: надбавки за тип и топливо (правила Федора 24.12.2026)", () => {
  calc.DEST_SEA.__t = {nj:2900};
  try{
    const sedan = calc.destSeaFor("__t", "sedan", "gasoline", "nj");
    assert.strictEqual(sedan, 2900);
    assert.strictEqual(calc.destSeaFor("__t", "suv", "hybrid", "nj"), 2900 + 300 + 150);
    assert.strictEqual(calc.destSeaFor("__t", "crossover", "gasoline", "nj"), 2900 + 150);
    assert.strictEqual(calc.destSeaFor("__t", "moto", "gasoline", "nj"), null);
    const r = calc.computePort({lotPrice:10000, dest:"__t", location:loc});
    assert.strictEqual(r.totalUsd, r.knownUsd + 2900);
    assert.strictEqual(r.customs, null);   // у тестового порта нет правил растаможки
  } finally { delete calc.DEST_SEA.__t; }
});

test("Молдова: compute() не зависит от портов назначения", () => {
  const a = calc.compute({lotPrice:10000, location:loc, vehicleType:"sedan", fuel:"gasoline", year:2021, engineLiters:2});
  assert.ok(a.totalUsd > 10000);
});

test("море до портов ЕС: контейнер ÷ 4 от четырёх портов США (цены Федора 24.12.2026)", () => {
  assert.deepStrictEqual(calc.DEST_SEA.klaipeda, {nj:1000, savannah:975, houston:1065, la:1440});
  assert.deepStrictEqual(calc.DEST_SEA.rotterdam, {nj:850, savannah:825, houston:890, la:1340});
  assert.strictEqual(calc.DEST_SEA.bremerhaven.nj, 865);
  assert.strictEqual(calc.DEST_SEA.poti.la, 1700);
  assert.strictEqual(calc.DEST_SEA.constanta.houston, 1450);
  assert.strictEqual(calc.destSeaFor("rotterdam", "sedan", "gasoline", "nj", 12000), 850);
});

test("надбавки к морю: кроссовер +150, внедорожник +300, большая/дороже $50к +700, гибрид +150", () => {
  const base = calc.DEST_SEA.klaipeda.nj;
  assert.strictEqual(calc.destSeaFor("klaipeda", "crossover", "gasoline", "nj", 20000), base + 150);
  assert.strictEqual(calc.destSeaFor("klaipeda", "suv", "gasoline", "nj", 20000), base + 300);
  assert.strictEqual(calc.destSeaFor("klaipeda", "sedan", "gasoline", "nj", 50001), base + 700);
  assert.strictEqual(calc.destSeaFor("klaipeda", "sedan", "gasoline", "nj", 50000), base);
  assert.strictEqual(calc.destSeaFor("klaipeda", "sedan", "hybrid", "nj", 20000), base + 150);
  assert.strictEqual(calc.destSeaFor("klaipeda", "suv", "electric", "nj", 20000), base + 300 + 150);
  assert.strictEqual(calc.destSeaFor("klaipeda", "suv", "gasoline", "nj", 30000, "Lamborghini", "Urus"), base + 700);
  assert.strictEqual(calc.destSeaFor("klaipeda", "suv", "gasoline", "nj", 30000, "Cadillac", "Escalade"), base + 700);
  assert.strictEqual(calc.destSeaFor("klaipeda", "suv", "gasoline", "nj", 30000, "Tesla", "Cybertruck"), base + 700);
  assert.strictEqual(calc.destSeaFor("klaipeda", "pickup", "gasoline", "nj", 20000), base + 700);
  assert.strictEqual(calc.destSeaFor("klaipeda", "suv", "gasoline", "nj", 30000, "Mercedes-Benz", "GLC 300"), base + 300);
  assert.strictEqual(calc.destSeaFor("klaipeda", "moto", "gasoline", "nj", 5000), null);
});

test("растаможка ЕС как у DreamBid: пошлина 10% и НДС страны порта от (стоимость + пошлина), брокер 550 €", () => {
  const c = calc.destCustomsFor("rotterdam", {baseUsd:5625, usdEur:5250 / 5625});
  assert.strictEqual(c.dutyEur, 525);
  assert.ok(Math.abs(c.vatEur - 1212) <= 1);   // у DreamBid 1 212 € (округление вниз), у нас 1 213 €
  assert.strictEqual(c.brokerEur, 500);   // Роттердам: портовые 500 € (Федор 24.12.2026)
  assert.ok(Math.abs(c.totalEur - (2287 - 550 + 500)) <= 1);   // у DreamBid 2287 с брокером 550, у нас 500
  const k = calc.destCustomsFor("klaipeda", {baseUsd:10000, usdEur:1});   // Клайпеда: портовые 300 € (Федор 23.12.2026)
  assert.strictEqual(k.brokerEur, 300);
  assert.strictEqual(k.brokerAsk, false);
  assert.strictEqual(k.totalEur, k.dutyEur + k.vatEur + 300);
  assert.strictEqual(calc.destCustomsFor("bremerhaven", {baseUsd:10000, usdEur:1}).brokerEur, 500);
  assert.strictEqual(calc.destCustomsFor("constanta", {baseUsd:10000, usdEur:1}).brokerEur, 300);
  assert.strictEqual(calc.destCustomsFor("rotterdam", {baseUsd:10000, usdEur:1}).brokerAsk, false);
  assert.strictEqual(calc.destCustomsFor("bremerhaven", {baseUsd:10000, usdEur:1}).vatPct, 19);
  assert.strictEqual(calc.destCustomsFor("klaipeda", {baseUsd:10000, usdEur:1}).vatPct, 21);
  assert.strictEqual(calc.destCustomsFor("constanta", {baseUsd:10000, usdEur:1}).vatPct, 21);
  assert.strictEqual(calc.destCustomsFor("poti", {baseUsd:10000}), null);
  assert.strictEqual(calc.destCustomsFor("rotterdam", {baseUsd:10000, usdEur:1, vehicleType:"pickup"}).dutyPct, 22);
  assert.strictEqual(calc.destCustomsFor("rotterdam", {baseUsd:10000, usdEur:1, madeInUsa:true}).dutyEur, 0);
});

test("computePort: Роттердам из NJ — море 850, растаможка от лот + сбор + суша + море", () => {
  const r = calc.computePort({lotPrice:10000, dest:"rotterdam", location:loc, usdMdl:20, eurMdl:20});
  assert.strictEqual(r.sea, 850);
  assert.strictEqual(r.customs.baseUsd, Math.round(10000 + r.auctionFee + r.land + 850));
  assert.strictEqual(r.totalWithCustomsUsd, r.totalUsd + r.customs.totalUsd);
  assert.strictEqual(calc.computePort({lotPrice:10000, dest:"rotterdam", location:loc, customs:false}).customs, null);
  assert.strictEqual(calc.computePort({lotPrice:10000, dest:"poti", location:loc}).customs, null);
});

test("Канада → порты ЕС: себестоимость 950/750/750 + наша математика (+300, надбавки за тип, округление до 5)", () => {
  assert.strictEqual(calc.destSeaCaFor("klaipeda", "sedan", "gasoline", 12000), 1250);
  assert.strictEqual(calc.destSeaCaFor("rotterdam", "sedan", "gasoline", 12000), 1250);
  assert.strictEqual(calc.destSeaCaFor("bremerhaven", "sedan", "gasoline", 12000), 1250);
  assert.strictEqual(calc.destSeaCaFor("rotterdam", "crossover", "gasoline", 12000), 1250 + 150);
  assert.strictEqual(calc.destSeaCaFor("rotterdam", "suv", "hybrid", 12000), 1250 + 300 + 150);
  assert.strictEqual(calc.destSeaCaFor("rotterdam", "sedan", "gasoline", 60000), 1250 + 700);
  assert.strictEqual(calc.destSeaCaFor("antwerp", "sedan", "gasoline", 12000), null);   // цены нет
  assert.strictEqual(calc.destSeaCaFor("klaipeda", "moto", "gasoline", 3000), null);   // мото в Клайпеду — нет цены
  // Поти (Монреаль): 4 авто в контейнере — 900, пикап 1500, мото/квадро 500; + $300
  assert.strictEqual(calc.destSeaCaFor("poti", "sedan", "gasoline", 12000), 1200);
  assert.strictEqual(calc.destSeaCaFor("poti", "suv", "gasoline", 12000), 1200 + 300);
  assert.strictEqual(calc.destSeaCaFor("poti", "pickup", "gasoline", 12000), 1800);   // без второго +700: он уже в тарифе пикапа
  assert.strictEqual(calc.destSeaCaFor("poti", "pickup", "gasoline", 60000), 1800 + 700);
  assert.strictEqual(calc.destSeaCaFor("poti", "moto", "gasoline", 3000), 800);
  assert.strictEqual(calc.destSeaCaFor("poti", "atv", "gasoline", 3000), 800);
});

test("в списке портов только те, где есть цены (Федор 24.12.2026)", () => {
  assert.deepStrictEqual(calc.DEST_PORTS.map(p => p.key), ["klaipeda", "bremerhaven", "rotterdam", "constanta", "poti"]);
});

test("растаможка в другой стране, чем порт: ruleOverride (Польша через Клайпеду, 24.12.2026)", () => {
  const loc2 = {autoPort:"houston", landPrice:490};
  const own = calc.computePort({lotPrice:10000, dest:"klaipeda", location:loc2, usdMdl:0.86, eurMdl:1});
  const pl = calc.computePort({lotPrice:10000, dest:"klaipeda", location:loc2, usdMdl:0.86, eurMdl:1, customsRule:{country:"PL", name:"Польша", vat:23}});
  assert.strictEqual(own.customs.vatPct, 21);
  assert.strictEqual(pl.customs.vatPct, 23);
  assert.strictEqual(pl.customs.brokerEur, 300);   // брокер/порт — по порту Клайпеда
  assert.strictEqual(pl.totalUsd, own.totalUsd);
  assert.ok(pl.customs.totalUsd > own.customs.totalUsd);
});
