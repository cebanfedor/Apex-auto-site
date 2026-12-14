const test = require("node:test"), assert = require("node:assert");
const ap = require("../server/autopicks");

test("autopicks: сутки по Кишинёву и окно часов", () => {
  assert.strictEqual(ap.chisinauDay(Date.parse("2026-12-15T23:30:00Z")), "2026-12-16");
  assert.strictEqual(ap.chisinauHour(Date.parse("2026-12-15T09:00:00Z")), 11);
});

test("autopicks: профиль интересов → до 3 ближайших лотов, без уже виденных", async () => {
  const soon = new Date(Date.now() + 26 * 3600e3).toISOString(), late = new Date(Date.now() + 20 * 86400e3).toISOString();
  const calls = [];
  const sb = async (p) => {
    calls.push(p);
    if(/cab_events/.test(p)) return [{key: "copart-1", data: {make: "Toyota", model: "Camry", year: 2020}}, {key: "copart-2", data: {make: "Toyota", model: "Camry", year: 2021}}];
    if(/cab_items/.test(p)) return [];
    if(/cab_picks/.test(p)) return [{lot_id: "copart-9"}];
    return [];
  };
  const lots = [
    {id: "copart-1", auctionDate: soon, year: 2020}, {id: "copart-9", auctionDate: soon, year: 2020},
    {id: "copart-3", auctionDate: soon, year: 2021, make: "Toyota", model: "Camry", title: "2021 Toyota Camry"},
    {id: "copart-4", auctionDate: late, year: 2021}, {id: "iaai-5", auctionDate: soon, year: 2022, make: "Toyota", model: "Camry", title: "2022 Toyota Camry"},
    {id: "copart-6", auctionDate: soon, year: 2022, finalBid: 5000}
  ];
  const out = await ap.candidates(sb, "5", async () => ({items: lots}));
  const ids = out.map(x => x.id);
  assert.deepStrictEqual(ids.sort(), ["copart-3", "iaai-5"]);   // просмотренные (1), уже предложенный (9), далёкие по дате (4) и проданные (6) отсеяны
});

test("autopicks: мало данных об интересах — ничего не предлагаем", async () => {
  const sb = async (p) => /cab_events/.test(p) ? [{key: "copart-1", data: {make: "Toyota", model: "Camry", year: 2020}}] : [];
  assert.deepStrictEqual(await ap.candidates(sb, "5", async () => ({items: []})), []);
});
