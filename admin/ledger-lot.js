/* «Машины и оплаты»: лот аукциона (VIN / номер) → строка таблицы. Суммы считает тот же calc-core.js, что и калькулятор
   на сайте. Чистая логика, работает в браузере (window.LedgerLot) и в Node (тест).
   Правила сверены с последними покупками из Monday: «Цена лота» = ставка + аукционный сбор, страховка = 1% от неё (мин. $100). */
(function(root, factory){
  const api = factory();
  if(typeof module === "object" && module.exports) module.exports = api;
  if(root) root.LedgerLot = api;
})(typeof window !== "undefined" ? window : null, function(){
  "use strict";
  // ↓ копия поиска площадки из auctions.js (findLotLocation) — test/ledger-lot.test.js сверяет, что они не разъехались
  // BEGIN-FIND-LOCATION
  const US_STATE_BY_NAME = {alabama:"AL", alaska:"AK", arizona:"AZ", arkansas:"AR", california:"CA", colorado:"CO", connecticut:"CT", delaware:"DE", "district of columbia":"DC", florida:"FL", georgia:"GA", hawaii:"HI", idaho:"ID", illinois:"IL", indiana:"IN", iowa:"IA", kansas:"KS", kentucky:"KY", louisiana:"LA", maine:"ME", maryland:"MD", massachusetts:"MA", michigan:"MI", minnesota:"MN", mississippi:"MS", missouri:"MO", montana:"MT", nebraska:"NE", nevada:"NV", "new hampshire":"NH", "new jersey":"NJ", "new mexico":"NM", "new york":"NY", "north carolina":"NC", "north dakota":"ND", ohio:"OH", oklahoma:"OK", oregon:"OR", pennsylvania:"PA", "rhode island":"RI", "south carolina":"SC", "south dakota":"SD", tennessee:"TN", texas:"TX", utah:"UT", vermont:"VT", virginia:"VA", washington:"WA", "west virginia":"WV", wisconsin:"WI", wyoming:"WY"};
  function normPlace(v){
    return String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, " and ").replace(/\bsaint\b/g, "st").replace(/\bmount\b/g, "mt").replace(/\bfort\b/g, "ft")
      .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }
  function lotStateCode(lot){
    const raw = String(lot.location || "");
    const paren = raw.match(/\(([A-Za-z]{2})\)\s*$/);
    if(paren) return paren[1].toUpperCase();
    const tail = (raw.split(",")[1] || "").trim();
    if(/^[A-Za-z]{2}\b/.test(tail) && tail.replace(/[^A-Za-z]/g, "").length <= 3) return tail.slice(0, 2).toUpperCase();
    const byName = US_STATE_BY_NAME[normPlace(tail)] || US_STATE_BY_NAME[normPlace(raw.split(",").slice(-1)[0])];
    if(byName) return byName;
    const sc = String(lot.stateCode || "").toUpperCase();
    return /^[A-Z]{2}$/.test(sc) ? sc : "";
  }
  function findLotLocation(lot, locs){
    if(!locs.length) return null;
    const auction = String(lot.auction || "").toLowerCase();
    const byAuction = locs.filter(l => {
      const a = String(l.auction || "").toLowerCase();
      if(!a) return true;
      if(auction.includes("copart")) return a.includes("copart");
      if(auction.includes("iaai")) return a.includes("iaai");
      return true;
    });
    const raw = String(lot.location || "");
    if(!raw.trim()) return null;
    const state = lotStateCode(lot);
    const cityRaw = raw.split(",")[0].replace(/\([^)]*\)/g, " ");
    const city = normPlace(cityRaw);
    const names = l => {
      const out = [normPlace(l.city), normPlace(String(l.location || "").replace(/\d{5}.*$/, "").replace(/\([^)]*\)/g, " ")),
        normPlace(String(l.displayName || "").split(/→|\(/)[0])].filter(Boolean);
      return out;
    };
    const sameState = l => !state || String(l.state || "").toUpperCase() === state;
    const eq = l => names(l).some(n => n === city);
    const inc = l => city.length >= 4 && names(l).some(n => n.includes(city) || (n.length >= 4 && city.includes(n)));
    let m = null;
    if(city){
      m = byAuction.find(l => sameState(l) && eq(l)) || byAuction.find(l => sameState(l) && inc(l))
        || byAuction.find(eq) || byAuction.find(inc);
      // слово из названия города (≥4 букв) целиком в названии площадки того же штата: «Miami North» ↔ «Miami»
      if(!m && state){
        const words = city.split(" ").filter(w => w.length >= 4);
        m = byAuction.find(l => sameState(l) && words.some(w => names(l).some(n => (" " + n + " ").includes(" " + w + " "))));
      }
    }
    if(m) return m;
    // Города нет в таблице — площадка того же штата с медианным тарифом, помечаем как приблизительную.
    if(state){
      const pool = byAuction.filter(l => String(l.state || "").toUpperCase() === state && Number(l.landPrice || l.autoLand) > 0)
        .sort((a, b) => Number(a.landPrice || a.autoLand) - Number(b.landPrice || b.autoLand));
      if(pool.length) return Object.assign({}, pool[Math.floor((pool.length - 1) / 2)], {approx:true});
    }
    return null;
  }
  // END-FIND-LOCATION

  const FUEL_KIND = {1:"diesel", 2:"electric", 3:"hybrid", 4:"gasoline", 5:"phev"};
  function fuelOf(lot, C){
    if(FUEL_KIND[lot.fuelKind]) return FUEL_KIND[lot.fuelKind];
    const f = String(lot.fuel || "").toLowerCase();
    const plugin = C.isPluginHybrid(lot.make, lot.model, lot.title, lot.year);
    if(/plug|phev/.test(f)) return "phev";
    if(/hybrid|гибрид/.test(f)) return plugin ? "phev" : "hybrid";
    if(/electric|электро/.test(f)) return "electric";
    if(/diesel|дизель/.test(f)) return "diesel";
    return "gasoline";
  }
  function kindOf(lot, C){
    const b = String(lot.body || "").toLowerCase();
    const bt = b + " " + String([lot.model, lot.make, lot.title].join(" ")).toLowerCase();
    const special = C.powerSportKind(lot) || C.waterKind(lot);
    if(special) return special;
    if(/\batv\b|quad|\butv\b|side.?by.?side|snowmobil/.test(bt)) return "atv";
    if(/moto(rcycle)?\b|\bbike\b|scooter|moped/.test(bt)) return "moto";
    if(/pickup|truck|silverado|sierra|\bram\b|f-150|f150|tundra|tacoma/.test(bt)) return "pickup";
    if(C.isMinivan(lot.make, lot.model, lot.title, b)) return "minivan";
    if(/\bvan\b|cargo|sprinter|transit/.test(bt)) return "vanLarge";
    return C.bodyClassForModel(lot.make, lot.model) || (/suv|utility|cuv|crossover/.test(b) ? "suv" : "sedan");
  }

  const SHIP_FROM = {savannah:"GA", nj:"NJ", houston:"TX", la:"CA", indianapolis:"IN"};
  // odometerUnit "km" сервер ставит только канадским лотам (валюта CAD / страна / провинция)
  const isCanada = lot => lot.odometerUnit === "km" || /canada/i.test(lot.location || "") || /,\s*(ON|QC|BC|AB|SK|MB|NS|NB|NL|NF|PE)\s*$/i.test(lot.location || "") || lot.countryCode === "ca";

  // Ставка лота в валюте аукциона: продажа этого лота из истории по VIN → финальная из карточки → текущая
  function bidOf(lot, history){
    const sold = ((history && history.entries) || []).find(x => x.status === "sold" && String(x.lot) === String(lot.lot) && x.bid > 0);
    if(sold) return {bid: sold.bid, date: sold.date, sold: true};
    if(lot.statusId === 6 && lot.finalBid > 0) return {bid: lot.finalBid, date: lot.auctionDate, sold: true};
    return {bid: lot.currentBid || lot.buyNow || 0, date: lot.auctionDate, sold: false};
  }

  // opts: {calc: ApexCalc, locations, canadaLocations, history, cadUsd, bid, offsite, today}
  function draft(lot, opts){
    const C = opts.calc, found = bidOf(lot, opts.history), canada = isCanada(lot);
    const raw = opts.bid != null && opts.bid !== "" ? Number(opts.bid) || 0 : found.bid;
    const cadUsd = Number(opts.cadUsd) > 0 ? Number(opts.cadUsd) : 0.6923;
    const bid = Math.round(canada ? raw * cadUsd : raw);
    const auction = String(lot.auction || "").toLowerCase().includes("iaa") ? "iaai" : String(lot.auction || "copart").toLowerCase();
    const kind = kindOf(lot, C), fuel = fuelOf(lot, C), notes = [];
    let fee, sea, land = null, ship = "", place = "";
    if(canada){
      const loc = C.findCanadaLocation(lot.location, lot.stateCode, opts.canadaLocations || [], auction);
      const r = C.computeCanada({bidUsd: bid, auction, vehicleType: kind, fuel, location: loc, offsite: opts.offsite});
      fee = r.auctionFee; sea = r.ocean; ship = "CAD";
      if(!r.dispatchUnknown) land = r.dispatch;
      place = loc ? loc.name : "";
      notes.push(`Канада: ставка ${raw} CAD × ${cadUsd} = ${bid} $`);
    }else{
      const loc = findLotLocation(lot, opts.locations || []);
      fee = C.auctionFeeFor(bid, auction).total;
      sea = C.seaShippingFor(kind, fuel, (loc && loc.autoPort) || "nj");
      if(loc){
        land = C.landShippingFor(loc, kind, opts.offsite);
        ship = SHIP_FROM[loc.autoPort] || "";
        place = loc.displayName || loc.location || "";
        if(loc.approx) notes.push("Площадки нет в таблице — доставка по США взята средняя по штату, проверьте");
      }
    }
    if(land === null) notes.push("Не удалось определить площадку — впишите порт и суше вручную");
    if(!found.sold) notes.push("Лот не отмечен проданным — ставка текущая, проверьте");
    if(!bid){ fee = 0; notes.push("Ставки нет — впишите, суммы пересчитаются"); }
    const lotPrice = bid ? bid + fee : null;
    const date = String((found.sold && found.date) || opts.today || "").slice(0, 10);
    return {
      raw, canada, kind, fuel, place, notes,
      row: {
        title: lot.title || [lot.year, lot.make, lot.model].filter(Boolean).join(" "),
        vin: lot.vin || "", lot: String(lot.lot || ""), auction, bought_at: date,
        ship_from: ship, port: "LT", country: "MD",
        bid: bid || null, auction_fee: bid ? fee : null, lot_price: lotPrice,
        sea, land, insurance: lotPrice ? Math.max(100, Math.round(lotPrice * 0.01)) : null,
        commission: bid ? Math.round(C.companyFeeFor(bid, fee)) : 300
      }
    };
  }
  return {draft, findLotLocation, kindOf, fuelOf, bidOf};
});
