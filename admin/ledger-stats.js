/* «Машины и оплаты» → «Сводка»: что покупаем, сколько, у кого, на какие суммы. Чистый расчёт (window.LedgerStats и тесты). */
(function(root, factory){
  const api = factory(typeof require === "function" ? require("./ledger-pay") : root.LedgerPay);
  if(typeof module === "object" && module.exports) module.exports = api;
  if(root) root.LedgerStats = api;
})(typeof window !== "undefined" ? window : null, function(pay){
  "use strict";
  const n = v => Number(v) || 0;
  const MAKES = {vw: "Volkswagen", mercedes: "Mercedes-Benz", land: "Land Rover", alfa: "Alfa Romeo", cf: "CF Moto"};
  const TWO_WORD_MAKE = ["land rover", "alfa romeo", "cf moto"];
  const TWO_WORD_MODEL = /^(model [3sxy]|santa fe|grand cherokee|range rover|land cruiser|[1-8] series)\b/i;

  // «2019 Tesla Model 3 …» → {year, make, model}
  function parseCar(title){
    let s = String(title || "").trim().replace(/\s+/g, " ");
    const y = /^((?:19|20)\d\d)\s+/.exec(s);
    if(y) s = s.slice(y[0].length);
    const words = s.split(" ");
    const first = (words[0] || "").toLowerCase();
    const used = TWO_WORD_MAKE.includes(`${first} ${(words[1] || "").toLowerCase()}`) ? 2 : 1;
    const make = MAKES[first] || words.slice(0, used).join(" ");
    const rest = words.slice(used).join(" ");
    const two = TWO_WORD_MODEL.exec(rest);
    return {year: y ? y[1] : "", make, model: two ? two[1] : rest.split(" ")[0] || ""};
  }

  // Группировка без учёта регистра; подпись — самое частое написание
  // «FORD FUSION» → «Ford Fusion»; короткие (BMW, MKZ) и с цифрами (X5, RAV4) оставляем как есть
  const tidy = s => s.replace(/[A-Z]{4,}/g, w => w[0] + w.slice(1).toLowerCase());
  function group(rows, key, pretty){
    const map = new Map();
    for(const r of rows){
      const label = String(key(r) || "").trim();
      if(!label) continue;
      const k = pay.nameKey(label);
      const g = map.get(k) || {count: 0, sum: 0, names: new Map()};
      g.count++; g.sum += n(r.lot_price);
      g.names.set(label, (g.names.get(label) || 0) + 1);
      map.set(k, g);
    }
    return [...map.values()].map(g => {
      const names = [...g.names].sort((a, b) => b[1] - a[1] || (a[0] === a[0].toLowerCase()) - (b[0] === b[0].toLowerCase()));
      return {label: pretty ? tidy(names[0][0]) : names[0][0], count: g.count, sum: Math.round(g.sum)};
    }).sort((a, b) => b.count - a.count || b.sum - a.sum);
  }

  const PRICES = [[5000, "до $5 000"], [10000, "$5–10 тыс."], [15000, "$10–15 тыс."], [20000, "$15–20 тыс."], [30000, "$20–30 тыс."], [50000, "$30–50 тыс."], [Infinity, "дороже $50 тыс."]];

  // period: all | year | prev | 12m | 90d
  function inPeriod(date, period, today){
    if(period === "all") return true;
    const d = String(date || "").slice(0, 10);
    if(!d) return false;
    const year = Number(today.slice(0, 4));
    if(period === "year") return d.startsWith(String(year));
    if(period === "prev") return d.startsWith(String(year - 1));
    const from = new Date(Date.parse(today + "T00:00:00Z") - (period === "90d" ? 90 : 365) * 864e5).toISOString().slice(0, 10);
    return d > from && d <= today;
  }

  function summary(all, period, today){
    const rows = all.filter(r => inPeriod(r.bought_at, period, today));
    const cars = rows.map(r => ({r, ...parseCar(r.title)}));
    const prices = rows.map(r => n(r.lot_price)).filter(v => v > 0).sort((a, b) => a - b);
    const clients = group(rows, r => r.client);
    const sum = prices.reduce((a, v) => a + v, 0);

    const months = [];
    const dated = rows.map(r => String(r.bought_at || "").slice(0, 7)).filter(Boolean).sort();
    if(dated.length){
      let [y, m] = dated[0].split("-").map(Number);
      for(let key = dated[0]; key <= dated.at(-1); ){
        const list = rows.filter(r => String(r.bought_at || "").startsWith(key));
        months.push({month: key, count: list.length, sum: Math.round(list.reduce((a, r) => a + n(r.lot_price), 0))});
        if(++m > 12){ m = 1; y++; }
        key = `${y}-${String(m).padStart(2, "0")}`;
      }
    }
    // по годам — всегда по всей базе, чтобы было с чем сравнить
    const years = [...new Set(all.map(r => String(r.bought_at || "").slice(0, 4)).filter(Boolean))].sort().map(year => {
      const list = all.filter(r => String(r.bought_at || "").startsWith(year)), p = list.map(r => n(r.lot_price)).filter(v => v > 0);
      const total = p.reduce((a, v) => a + v, 0);
      return {year, count: list.length, sum: Math.round(total), avg: p.length ? Math.round(total / p.length) : 0, clients: group(list, r => r.client).length, commission: Math.round(list.reduce((a, r) => a + n(r.commission), 0))};
    });
    // долги — на сегодня, от периода не зависят
    const debtors = group(all.filter(r => pay.debt(r) > 0).map(r => ({client: r.client || "клиент не указан", lot_price: pay.debt(r)})), r => r.client).sort((a, b) => b.sum - a.sum);

    return {
      count: rows.length,
      sum: Math.round(sum),
      avg: prices.length ? Math.round(sum / prices.length) : 0,
      median: prices.length ? Math.round(prices[Math.floor((prices.length - 1) / 2)]) : 0,
      priced: prices.length,
      clients: clients.length,
      repeat: clients.filter(c => c.count > 1).length,
      commission: Math.round(rows.reduce((a, r) => a + n(r.commission), 0)),
      commissioned: rows.filter(r => n(r.commission) > 0).length,
      debtLot: Math.round(all.reduce((a, r) => a + Math.max(0, n(pay.due(r, "lot"))), 0)),
      debtShip: Math.round(all.reduce((a, r) => a + Math.max(0, n(pay.due(r, "ship"))), 0)),
      months, years, debtors: debtors.slice(0, 10),
      makes: group(cars.map(c => ({...c.r, _: c.make})), r => r._, true).slice(0, 12),
      models: group(cars.map(c => ({...c.r, _: c.model && `${c.make} ${c.model}`})), r => r._, true).slice(0, 15),
      carYears: group(cars.map(c => ({...c.r, _: c.year})), r => r._).sort((a, b) => b.label.localeCompare(a.label)).slice(0, 12),
      prices: PRICES.map(([max, label], i) => { const min = i ? PRICES[i - 1][0] : 0; const list = prices.filter(v => v >= min && v < max); return {label, count: list.length, sum: Math.round(list.reduce((a, v) => a + v, 0))}; }),
      topClients: clients.slice(0, 15),
      auctions: group(rows, r => r.auction),
      shipFrom: group(rows, r => r.ship_from),
      carriers: group(rows, r => r.carrier),
      payers: group(rows, r => r.delivery_payer),
      countries: group(rows, r => r.country),
      stages: group(all.filter(r => r.grp !== "archive"), r => r.stage || "без стадии"),
      managers: group(rows, r => r.manager)
    };
  }
  return {parseCar, group, inPeriod, summary};
});
