/* calc-core.js — ЕДИНЫЙ модуль расчёта стоимости «под ключ».
   Один и тот же код используют: калькулятор на главной, страница аукционов,
   серверный эндпоинт /api/calc и расширение Chrome (через этот эндпоинт).
   Таблицы и формулы обязаны совпадать со script.js — при правке меняйте оба места
   или переносите сюда, чтобы источник расчёта оставался один.
   Работает и в браузере (window.ApexCalc), и в Node (module.exports). */
(function(root, factory){
  const api = factory();
  if(typeof module === "object" && module.exports) module.exports = api;
  if(root) root.ApexCalc = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function(){
  "use strict";
  const YEAR_NOW = new Date().getFullYear();
  // Растаможка идёт по правилам и возрасту на момент ввоза: с 01.01.2027 новые ставки; возраст = год ввоза − год выпуска.
  const CUSTOMS_YEAR = Math.max(2027, YEAR_NOW);

  // Ставки акциза на ввоз легковых, лей за см³ — редакция на 2027 год (закон о налоговой политике принят в окт. 2026, +10% к 2026, строки 8703). Колонки: ≤1000/≤1500/≤2000/≤3000/>3000 см³.
  const GASOLINE_RATES_2027={"0-2":[10.52,13.45,20.79,34.25,61.16],"3-4":[11.00,13.94,21.27,34.74,61.64],"5-6":[11.25,14.19,21.53,34.99,61.90],"7":[12.38,15.61,23.68,38.49,68.09],"8":[13.62,17.17,26.05,42.34,74.90],"9":[14.98,18.89,28.66,46.57,82.39],"10":[17.97,22.66,34.39,55.89,98.86],"11":[23.36,29.47,44.69,72.66,128.52],"12":[28.86,34.97,50.19,78.16,134.02],"13":[34.36,40.47,55.69,83.66,139.52],"14":[39.86,45.97,61.19,89.16,145.02],"15":[45.36,51.47,66.69,94.66,150.52],"16":[50.86,56.97,72.19,100.16,156.02],"17":[56.36,62.47,77.69,105.66,161.52],"18":[61.86,67.97,83.19,111.16,167.02],"19":[67.36,73.47,88.69,116.66,172.52],"20+":[72.86,78.97,94.19,122.16,178.02]};
  // Дизель: ≤1500/≤2500/>2500 см³ (+10% к 2026).
  const DIESEL_RATES_2027={"0-2":[13.45,34.25,61.16],"3-4":[13.94,34.74,61.64],"5-6":[14.19,34.99,61.90],"7":[15.61,38.49,68.09],"8":[17.17,42.34,74.90],"9":[18.89,46.57,82.39],"10":[22.66,55.89,98.86],"11":[29.47,72.66,128.52],"12":[34.97,78.16,134.02],"13":[40.47,83.66,139.52],"14":[45.97,89.16,145.02],"15":[51.47,94.66,150.52],"16":[56.97,100.16,156.02],"17":[62.47,105.66,161.52],"18":[67.97,111.16,167.02],"19":[73.47,116.66,172.52],"20+":[78.97,122.16,178.02]};
  // ---- Ставки 2026 (действовавшие до 01.01.2027; опечатки прежней таблицы 31,68→31,58 и 68,90→68,09 исправлены по закону) ----
  const GASOLINE_RATES_2026={"0-2":[9.56,12.23,18.90,31.14,55.60],"3-4":[10,12.67,19.34,31.58,56.04],"5-6":[10.23,12.90,19.57,31.81,56.27],"7":[11.25,14.19,21.53,34.99,61.90],"8":[12.38,15.61,23.68,38.49,68.09],"9":[13.62,17.17,26.05,42.34,74.90],"10":[16.34,20.60,31.26,50.81,89.87],"11":[21.24,26.79,40.63,66.05,116.84],"12":[26.24,31.79,45.79,71.05,121.84],"13":[31.24,36.79,50.63,76.05,126.84],"14":[36.24,41.79,55.63,81.05,131.84],"15":[41.24,46.79,60.63,86.05,136.84],"16":[46.24,51.79,65.63,91.05,141.84],"17":[51.24,56.79,70.63,96.05,146.84],"18":[56.24,61.79,75.63,101.05,151.84],"19":[61.24,66.79,80.63,106.05,156.84],"20+":[66.24,71.79,85.63,111.05,161.84]};
  const DIESEL_RATES_2026={"0-2":[12.23,31.14,55.60],"3-4":[12.67,31.58,56.04],"5-6":[12.90,31.81,56.27],"7":[14.19,34.99,61.90],"8":[15.61,38.49,68.09],"9":[17.17,42.34,74.90],"10":[20.60,50.81,89.87],"11":[26.79,66.05,116.84],"12":[31.79,71.05,121.84],"13":[36.79,76.05,126.84],"14":[41.79,81.05,131.84],"15":[46.79,86.05,136.84],"16":[51.79,91.05,141.84],"17":[56.79,96.05,146.84],"18":[61.79,101.05,151.84],"19":[66.79,106.05,156.84],"20+":[71.79,111.05,161.84]};
  // Электромобили (8703 80) с 2027: впервые акциз, лей за кг массы без нагрузки. Строки: ≤1000/≤1500/≤2000/≤3000/>3000 кг; по возрасту как у ДВС.
  // Источник: проект МинФина (авг. 2026); для 0–2 лет совпадает с принятой редакцией (22.10.2026). Остальные возрасты проверить по Monitorul Oficial.
  const EV_RATES={"0-2":[7.89,10.09,15.59,25.69,45.87],"3-4":[8.25,10.46,15.95,26.06,46.23],"5-6":[8.44,10.64,16.15,26.25,46.43],"7":[9.29,11.71,17.76,28.87,51.07],"8":[10.22,12.88,19.54,31.76,56.18],"9":[11.24,14.17,21.50,34.93,61.79],"10":[13.48,17.00,25.79,41.92,74.15],"11":[17.52,22.10,33.52,54.50,96.39],"12":[21.65,26.23,37.64,58.62,100.52],"13":[25.77,30.35,41.77,62.75,104.64],"14":[29.90,34.48,45.89,66.84,108.77],"15":[34.02,38.68,50.02,71.00,112.89],"16":[38.15,42.73,54.14,75.12,117.02],"17":[42.27,46.85,58.27,79.25,121.14],"18":[46.40,50.98,62.39,83.30,125.27],"19":[50.52,55.10,66.52,87.00,129.39],"20+":[54.65,59.23,70.64,91.62,133.52]};
  const EV_BANDS=[1000,1500,2000,3000];
  const EV_DEFAULT_KG={sedan:1700,crossover:1950,suv:2200,minivan:2200,suvLarge:2500};
  const LUXURY_RATES=[{min:600000,max:700000,pct:2},{min:700001,max:800000,pct:3},{min:800001,max:900000,pct:4},{min:900001,max:1000000,pct:5},{min:1000001,max:1200000,pct:6},{min:1200001,max:1400000,pct:7},{min:1400001,max:1600000,pct:8},{min:1600001,max:1800000,pct:9},{min:1800001,max:Infinity,pct:10}];
  const AUCTION_FEE_POINTS=[[0,300],[1000,450],[3000,700],[5000,925],[10000,1100],[15000,1250],[20000,1550],[30000,2150],[50000,3300],[75000,4700],[100000,6000]];
  const SEA={nj:{label:"Elizabeth, NJ",price:2400},savannah:{label:"Savannah, GA",price:2400},houston:{label:"Houston, TX",price:2600},indianapolis:{label:"Indianapolis, IN",price:2600},la:{label:"Los Angeles, CA",price:3100}};
  // Фиксированные цены моря для «Бус» (vanLarge) по порту — Федор 02.10.2026, исправленные цены
  // (не «база порта + 500», как у остальных крупногабаритных — у Буса свои ставки за габарит).
  // ⚠️ Indianapolis своей ставки не получил (не называлась) — для него Бус считается по старой формуле
  // (база+500) до уточнения у Федора.
  const SEA_BUS={nj:3400,savannah:3550,houston:3650,la:4450};

  const APEX_LAND_SURCHARGE = 50;   // фиксированный сбор Apex на наземной доставке
  const SUV_LAND_EXTRA = 100;       // надбавка за внедорожник
  const OFFSITE_FEE = 100;          // off-site / саблот
  const EXPORT_DOCS_FEE = 400;
  const INSURANCE_MIN = 100;        // страховка: 1%, но не меньше $100
  const US_AUCTION_FEE_SURCHARGE = 100; // 29.09.2026 (Федор): +$100 к аукционному сбору — только США,
  // Канада (calculateCanada/calcCanadaLotTotal) передаёт isCanada=true и надбавку не получает.

  function interpolateFee(price){if(!Number.isFinite(price)||price<=0)return 0;for(let i=0;i<AUCTION_FEE_POINTS.length-1;i++){let [x1,y1]=AUCTION_FEE_POINTS[i],[x2,y2]=AUCTION_FEE_POINTS[i+1];if(price>=x1&&price<=x2){let fee=y1+(y2-y1)*((price-x1)/(x2-x1));return Math.ceil(fee/10)*10}}return Math.ceil(price*0.06/10)*10}

  /** isCanada: true — пропустить надбавку US_AUCTION_FEE_SURCHARGE (вызывающий сам знает страну —
   *  compute() всегда США (Канада считается отдельно, см. calculateCanada/calcCanadaLotTotal), поэтому
   *  третий параметр там не передаётся и по умолчанию (undefined→falsy) надбавка применяется. */
  function auctionFeeFor(price, auction, isCanada){
    let total=interpolateFee(price);
    if(auction==="iaai")total+=50;
    if(auction==="manheim"){
      if(price<=5000)total=820;
      else if(price<=15000)total=1070;
      else if(price<=30000)total=1100;
      else if(price<=35000)total=1250;
      else if(price<=40000)total=1350;
      else if(price<=45000)total=1500;
      else if(price<=50000)total=1700;
      else total=2000;
    }
    if(!isCanada && total>0) total += US_AUCTION_FEE_SURCHARGE;
    return{total,detail:""};
  }

  // Классификация модели: кроссовер vs внедорожник. Влияет на доставку
  // (море: crossover +$100, suv +$300; суша: suv +$100). Возвращает
  // "crossover" | "suv" | null (не определено — решает вызывающий по кузову).
  // Принцип: компактный SUV = кроссовер, средний/крупный = внедорожник.
  // Единый источник — сайт, /api/calc, расширение. Дополнять просто: добавь
  // префикс модели в нужный список нужной марки. Модель не из таблицы → null.
  var BODY_RULES = {
    tesla:      { crossover:["modely"],                              suv:["modelx"] },
    bmw:        { crossover:["x1","x2","x3","x4"],                   suv:["x5","x6","x7"] },
    mercedes:   { crossover:["gla","glb","glc"],                    suv:["gle","gls","gclass","gwagen","amgg"] },
    audi:       { crossover:["q3","q5"],                            suv:["q7","q8"] },
    lexus:      { crossover:["ux","nx"],                            suv:["rx","gx","lx","tx"] },
    toyota:     { crossover:["rav4","chr","corollacross","venza"],  suv:["highlander","grandhighlander","4runner","sequoia","landcruiser"] },
    honda:      { crossover:["hrv","crv"],                          suv:["passport","pilot"] },
    nissan:     { crossover:["kicks","rogue"],                      suv:["murano","pathfinder","armada"] },
    infiniti:   { crossover:["qx50","qx55"],                        suv:["qx60","qx80"] },
    mazda:      { crossover:["cx3","cx30","cx5","cx50"],            suv:["cx7","cx9","cx90"] },
    hyundai:    { crossover:["venue","kona","tucson"],              suv:["santafe","santacruz","palisade"] },
    kia:        { crossover:["soul","seltos","niro","sportage"],    suv:["sorento","telluride"] },
    genesis:    { crossover:["gv70"],                               suv:["gv80"] },
    volkswagen: { crossover:["taos","tiguan"],                      suv:["atlas","touareg"] },
    subaru:     { crossover:["crosstrek","forester","outback"],     suv:["ascent"] },
    ford:       { crossover:["ecosport","escape","broncosport"],    suv:["edge","explorer","expedition","bronco"] },
    lincoln:    { crossover:["corsair"],                            suv:["nautilus","aviator","navigator"] },
    chevrolet:  { crossover:["trax","trailblazer","equinox"],       suv:["blazer","traverse","tahoe","suburban"] },
    gmc:        { crossover:["terrain"],                            suv:["acadia","yukon"] },
    buick:      { crossover:["encore","envision"],                  suv:["enclave"] },
    cadillac:   { crossover:["xt4","xt5"],                          suv:["xt6","escalade"] },
    jeep:       { crossover:["renegade","compass","cherokee"],      suv:["grandcherokee","wrangler","grandwagoneer","wagoneer","commander"] },
    dodge:      { crossover:["journey"],                            suv:["durango"] },
    acura:      { crossover:["rdx"],                                suv:["mdx"] },
    volvo:      { crossover:["xc40","xc60"],                        suv:["xc90"] },
    mitsubishi: { crossover:["outlander","eclipsecross"],           suv:["montero","pajero"] },
    landrover:  { crossover:["evoque","discoverysport"],           suv:["rangerover","discovery","defender","velar"] }
  };
  function bodyClassForModel(make, model){
    var mk = String(make || "").toLowerCase().replace(/[\s._-]/g, "");
    var md = String(model || "").toLowerCase().replace(/[\s._-]/g, ""); // "cr-v"→"crv", "grand cherokee"→"grandcherokee"
    if(!mk || !md) return null;
    for(var key in BODY_RULES){
      if(mk.indexOf(key) === -1) continue;
      var r = BODY_RULES[key];
      // Все префиксы обеих групп — самые длинные первыми, чтобы «grandcherokee»
      // проверялся раньше «cherokee», а «discoverysport» раньше «discovery».
      var all = (r.crossover || []).map(function(p){ return {p:p, c:"crossover"}; })
        .concat((r.suv || []).map(function(p){ return {p:p, c:"suv"}; }))
        .sort(function(a, b){ return b.p.length - a.p.length; });
      for(var i = 0; i < all.length; i++) if(md.indexOf(all[i].p) === 0) return all[i].c;
    }
    return null;
  }

  // Минивэны (Toyota Sienna, Chrysler Pacifica, Kia Carnival, Honda Odyssey, Mercedes Metris / V-Class…): считаются как «Внедорожник»,
  // но море +$100 (тип "minivan", Федор 12.11.2026). Единый источник для сайта, лота и расширения.
  var MINIVAN_RULES = {
    toyota:["sienna","previa"], chrysler:["pacifica","voyager","townandcountry","town&country"], dodge:["grandcaravan","caravan"],
    honda:["odyssey"], kia:["carnival","karnival","sedona"], nissan:["quest"], mercedes:["metris","vclass","v250","v300","v220"],
    ford:["windstar"], chevrolet:["uplander","venture"], pontiac:["montana"], mazda:["mpv"], volkswagen:["routan"], hyundai:["entourage"]
  };
  function isMinivan(make, model, title, body){
    var b = String(body || "").toLowerCase();
    if(/mini[\s-]?van/.test(b)) return true;
    var mk = String(make || "").toLowerCase().replace(/[\s._-]/g, "");
    var md = String(model || "").toLowerCase().replace(/[\s._-]/g, "");
    if(mk && md){
      for(var key in MINIVAN_RULES){
        if(mk.indexOf(key) === -1) continue;
        var list = MINIVAN_RULES[key];
        for(var i = 0; i < list.length; i++) if(md.indexOf(list[i]) === 0) return true;
      }
    }
    var t = String(title || "").toLowerCase();
    return /\b(sienna|pacifica|grand caravan|town (?:&|and) country|odyssey|carnival|karnival|sedona|metris|v[\s-]?class|voyager)\b/.test(t);
  }

  // Распознавание плагин-гибрида (PHEV) по названию модели/трима — когда фид
  // аукциона отдаёт просто «hybrid». Важно для таможни: у PHEV скидка акциза 0.5
  // против 0.75 у обычного гибрида (PHEV дешевле). Единый источник для сайта,
  // /api/calc и расширения.
  function isPluginHybrid(make, model, title, year){
    var mk = String(make || "").toLowerCase();
    var s = (mk + " " + String(model || "") + " " + String(title || "")).toLowerCase();
    var yr = Number(year) || (function(){ var m = s.match(/\b(?:19|20)\d{2}\b/); return m ? Number(m[0]) : 0; })();
    // Явные маркеры PHEV в названии (включая суффикс «h+» у Toyota/Lexus).
    if(/plug[\s-]?in|phev|\b4xe\b|\be[\s-]?hybrid|\benergi\b|\brecharge\b|iperformance|h\+/.test(s)) return true;
    if(/\bprime\b/.test(s) && mk.indexOf("toyota") !== -1) return true;
    // Audi plug-in: «Q5 E», «A6 TFSI e», «Q8 e-tron» не считаем (это BEV), а «55 TFSI e» — да
    if(mk.indexOf("audi") !== -1 && /\b(?:a3|a6|a7|a8|q5|q7|q8)\s+(?:tfsi\s+)?e\b/.test(s)) return true;      // любой Toyota Prime (RAV4/Prius/…)
    // BMW/Mercedes: трим «40e», «330e», «530e», «350e», «225xe», «xDrive40e» — цифры+(x)+e.
    if(/bmw|mercedes/.test(s) && /\d{2,3}x?e\b/.test(s)) return true;
    // Mitsubishi Outlander — гибридная версия существует только как PHEV.
    if(mk.indexOf("mitsubishi") !== -1 && /outlander/.test(s)) return true;
    // Mazda CX-70 / CX-90 — гибрид = PHEV.
    if(mk.indexOf("mazda") !== -1 && /cx[\s-]?70|cx[\s-]?90/.test(s)) return true;
    // Volvo 2016+ — гибриды это PHEV (Twin Engine / Recharge / T8), обычных гибридов нет.
    if(mk.indexOf("volvo") !== -1 && yr >= 2016) return true;
    // Lexus последнего поколения: NX450 (2022+) и RX450 (2023+) = PHEV; «h+» уже поймали выше.
    if(mk.indexOf("lexus") !== -1){
      if(/nx\s*450/.test(s) && yr >= 2022) return true;
      if(/rx\s*450/.test(s) && yr >= 2023) return true;
    }
    return false;
  }

  /** Мото / квадро по данным лота (09.11.2026). Тип техники фида (vehicle_type: 2 мото, 5 квадро) — главный признак;
   *  без него — кузов (sport_bike, enduro_bike, bike, motorcycle, moto) и название. Раньше «sport_bike» (Kawasaki Ex500,
   *  Zx636 — почти половина мотоциклов в каталоге) не находился и лот считался седаном: доставка/растаможка как у авто. */
  function powerSportKind(lot){
    lot = lot || {};
    const body = String(lot.body || lot.bodyStyle || "").toLowerCase();
    const text = (body + " " + String(lot.make || "") + " " + String(lot.model || "") + " " + String(lot.title || "")).toLowerCase();
    if(/\batv\b|quad|\butv\b|side.?by.?side|snowmobil|utility vehicle/.test(text)) return "atv";
    const vt = Number(lot.vehicleTypeId || 0);
    // Тип фида иногда ошибается на обычных машинах (в «квадроциклах» нашлись Mazda 6, Civic, BMW i3, Pacifica) — при явном кузове авто его не слушаем
    const carBody = /sedan|hatch|coupe|wagon|suv|crossover|van|pickup|truck|convertible|liftback|minivan|cuv|utility(?! vehicle)/.test(body) && !/bike/.test(body);
    if(!carBody && vt === 5) return "atv";
    if(!carBody && vt === 2) return "moto";
    if(body === "roadster_bike") return "atv";       // Copart кладёт квадроциклы (Can-Am Outlander, Polaris Sportsman) в roadster_bike
    if(/(^|[_\s])bike$|motorcycle|^moto$|\bmoto\b|scooter|moped/.test(body) || /motorcycle|\bscooter\b|\bmoped\b|\bdirt bike\b/.test(text)) return "moto";
    return "";
  }

  /** Водный транспорт (14.12.2026): «jetski» (гидроцикл) или «boat» (лодка/катер). Тип фида: Copart 11 = гидроциклы, 7/12 — лодки и гидроциклы вместе → гидроцикл по названию (как JET_RE в server/watercraft.js). */
  const JET_RE = /sea.?doo|seadoo|bombardi|wave.?runner|jet.?ski|\bpwc\b|aqua.?trax|super.?jet|kawasaki|polaris|yamaha (vx|fx|gp|ex|sjx|xl|fz|wr|jet|su)/i;
  function waterKind(lot){
    lot = lot || {};
    const vt = Number(lot.vehicleTypeId || 0);
    const body = String(lot.body || lot.bodyStyle || "").toLowerCase();
    const text = body + " " + String(lot.make || "") + " " + String(lot.model || "") + " " + String(lot.title || "");
    const isWater = vt === 11 || vt === 12 || vt === 7 || /watercraft|jet[ _-]?sk|boat|yacht/.test(body);
    if(!isWater) return "";
    if(vt === 11 || /jet[ _-]?sk/.test(body) || JET_RE.test(text)) return "jetski";
    return "boat";
  }

  function landMultiplier(type){
    if(type==="pickup"||type==="pickupLarge"||type==="vanLarge"||type==="pickupOversized"||type==="boat")return 1.5;
    return 1;
  }

  /** Наземная доставка от площадки до порта. loc — запись из locations.js. */
  function landShippingFor(loc, type, offsite){
    if(!loc) return 0;
    const base = Number(loc.landPrice || loc.autoLand || 0) * landMultiplier(type);
    const suvExtra = (type==="suv"||type==="suvLarge"||type==="minivan") ? SUV_LAND_EXTRA : 0;
    return Math.ceil(base + suvExtra + APEX_LAND_SURCHARGE + (offsite ? OFFSITE_FEE : 0));
  }

  /** Морская перевозка от порта США до Европы. */
  function seaShippingFor(type, fuel, port){
    if(type==="moto") return 1400;   // 05.10.2026, Федор: цена доставки мото → $1400 во всех калькуляторах
    if(type==="jetski") return 1800; // 14.12.2026, Федор: гидроцикл везём по цене квадроцикла (контейнер)
    if(type==="boat") return 2 * ((SEA[port] && SEA[port].price) || 2400);   // 14.12.2026, Федор: лодка — как большой бус, ×2 от цены седана
    if(type==="atv") return 1800;    // 28.10.2026, Федор: цена доставки ATV/квадроцикла (контейнер) → $1800 во всех калькуляторах
    let price;
    if(type==="vanLarge" && SEA_BUS[port] != null){
      price = SEA_BUS[port];
    }else{
      price = (SEA[port] && SEA[port].price) || 2400;
      if(type==="crossover") price += 100;
      else if(type==="suv"||type==="suvLarge") price += 300;
      else if(type==="minivan") price += 400;   // как внедорожник (+300) + $100 (Федор 12.11.2026)
      else if(type==="pickup"||type==="pickupLarge"||type==="pickupOversized"||type==="vanLarge") price += 500;
    }
    if(["hybrid","phev","electric"].includes(fuel)) price += 100;  // опасный груз
    return price;
  }

  function ageKey(year, base){base=base||CUSTOMS_YEAR;let age=Math.max(0,base-Number(year||base));if(age<=2)return"0-2";if(age<=4)return"3-4";if(age<=6)return"5-6";if(age>=20)return"20+";return String(age)}
  function gasolineColumn(cc){if(cc<=1000)return 0;if(cc<=1500)return 1;if(cc<=2000)return 2;if(cc<=3000)return 3;return 4}
  function dieselColumn(cc){if(cc<=1500)return 0;if(cc<=2500)return 1;return 2}
  function fuelDiscount(fuel, rules){if(rules==="2027"){return fuel==="phev"?.75:1}   // 2027: plug-in -25%; обычный гибрид — скидка отменена
    return fuel==="phev"?.5:fuel==="hybrid"?.75:1}   // 2026: plug-in -50%, гибрид -25% (100%)
  function evBandIndex(kg){for(let i=0;i<EV_BANDS.length;i++) if(kg<=EV_BANDS[i]) return i; return EV_BANDS.length}
  function defaultCurbKg(type){return EV_DEFAULT_KG[type]||1950}
  // Правила растаможки: "2026" (действуют до 31.12.2026) или "2027" (с 01.01.2027). По умолчанию — по дате;
  // сайт переключает кнопкой «Таможня по правилам 2026/2027» (ApexCalc.setCustomsRules), /api/calc — параметр rules.
  function normRules(r){ r = String(r || ""); return r === "2027" ? "2027" : r === "2026" ? "2026" : activeRules; }
  let activeRules = (new Date().getFullYear() >= 2027) ? "2027" : "2026";
  function setCustomsRules(r){ activeRules = String(r) === "2027" ? "2027" : "2026"; return activeRules; }
  function getCustomsRules(){ return activeRules; }
  function luxuryPct(mdl){let r=LUXURY_RATES.find(x=>mdl>=x.min&&mdl<=x.max);return r?r.pct:0}
  function insuranceFor(lotPrice, auctionFee){return Math.max(INSURANCE_MIN,(Number(lotPrice||0)+Number(auctionFee||0))*0.01)}
  function companyFeeFor(lotPrice, auctionFee){const base=Number(lotPrice||0)+Number(auctionFee||0);return base>40000?base*0.01:300}
  const PAYMENT_FEE_MIN = 50;   // комиссия на оплату: 1% от (лот + аукционный сбор), но не меньше $50
  function paymentFeeFor(lotPrice, auctionFee){return Math.max(PAYMENT_FEE_MIN,(Number(lotPrice||0)+Number(auctionFee||0))*0.01)}
  const BROKER_UTIL_MDL = 2000; // брокер + утиль сбор, фикс в MDL, только при оплате в MDL

  /* Мото, пикапы и van large — НДС; электро — только налог на роскошь;
     остальные — акциз по объёму со скидкой для гибридов. */
  function customsMdl(customsBaseMdl, luxuryBaseMdl, opts){
    const type = opts.vehicleType || "sedan";
    const fuel = opts.fuel || "gasoline";
    // 05.10.2026, Федор: у мото — НДС 27% (не 20%, как у пикап/van large), и считается от
    // (лот + аукционный сбор + СУША по США/Канаде), а не от моря — другой порядок ввоза
    // для мотоциклов. opts.landBaseMdl считает caller (compute() ниже, либо инлайн-копии
    // в script.js/auctions.js/chrome-extension) — без него падаем на customsBaseMdl (море).
    if(type === "moto"){
      const base = opts.landBaseMdl != null ? opts.landBaseMdl : customsBaseMdl;
      const vat = base * 0.27;
      return {total:vat, baseExcise:vat, luxury:0, luxuryPct:0, luxuryBase:luxuryBaseMdl, vat:true, vatPct:27};
    }
    // 14.12.2026, Федор: таможня на водный транспорт (лодки, гидроциклы) — 20% (НДС от лот + сбор + море), как у пикапов.
    if(type === "pickup" || type === "vanLarge" || type === "watercraft" || type === "jetski" || type === "boat"){
      const vat = customsBaseMdl * 0.20;
      return {total:vat, baseExcise:vat, luxury:0, luxuryPct:0, luxuryBase:luxuryBaseMdl, vat:true, vatPct:20};
    }
    const luxuryBase = Number(luxuryBaseMdl || 0);
    const pct = luxuryPct(luxuryBase);
    const luxury = luxuryBase >= 600000 ? luxuryBase * pct / 100 : 0;
    const rules = normRules(opts.rules);
    const ageBase = rules === "2027" ? CUSTOMS_YEAR : YEAR_NOW;
    if(fuel === "electric"){
      if(rules !== "2027") return {total:luxury, baseExcise:0, luxury, luxuryPct:pct, luxuryBase, rules};   // 2026: акциз на электро нулевой
      // С 2027 электро облагается акцизом по массе (лей/кг), ставка зависит от веса и возраста.
      const kg = Number(opts.curbKg) > 0 ? Number(opts.curbKg) : defaultCurbKg(type);
      const evRate = EV_RATES[ageKey(opts.year, ageBase)][evBandIndex(kg)];
      const evExcise = kg * evRate;
      return {total:evExcise + luxury, baseExcise:evExcise, luxury, luxuryPct:pct, luxuryBase, ev:true, kg, rate:evRate, rules};
    }
    const cc = Math.round(Number(opts.engineLiters || 2) * 1000);
    const key = ageKey(opts.year, ageBase);
    const G = rules === "2027" ? GASOLINE_RATES_2027 : GASOLINE_RATES_2026;
    const D = rules === "2027" ? DIESEL_RATES_2027 : DIESEL_RATES_2026;
    const rate = fuel === "diesel" ? D[key][dieselColumn(cc)] : G[key][gasolineColumn(cc)];
    const disc = fuelDiscount(fuel, rules);
    const baseExcise = cc * rate * disc;
    return {total:baseExcise + luxury, baseExcise, luxury, luxuryPct:pct, luxuryBase, cc, rate, discount:disc, rules};
  }

  /**
   * Полный расчёт.
   * input: {lotPrice, auction, vehicleType, fuel, engineLiters, year,
   *         insurance(bool, по умолчанию true), exportDocs, offsite,
   *         location(запись locations.js) | port, usdMdl, eurMdl}
   */
  function compute(input){
    input = input || {};
    const lot = Number(input.lotPrice || 0);
    const auction = String(input.auction || "copart").toLowerCase();
    const type = input.vehicleType || "sedan";
    const fuel = input.fuel || "gasoline";
    const usdMdl = Number(input.usdMdl || 17.45);
    const eurMdl = Number(input.eurMdl || 20.28);
    const loc = input.location || null;
    const port = (loc && loc.autoPort) || input.port || "nj";

    const afd = auctionFeeFor(lot, auction);
    const auctionFee = afd.total;
    const land = landShippingFor(loc, type, input.offsite);
    const sea = seaShippingFor(type, fuel, port);
    const exportDocs = input.exportDocs ? EXPORT_DOCS_FEE : 0;
    const insuranceOn = input.insurance === undefined ? true : !!input.insurance;
    const insurance = insuranceOn ? insuranceFor(lot, auctionFee) : 0;
    const company = companyFeeFor(lot, auctionFee) + Number(input.marginUsd || 0);
    // При оплате в MDL: комиссия на оплату 1% (мин $50) + фикс «брокер + утиль сбор» 2000 MDL.
    // Оба привязаны к одному флагу input.paymentFee (по умолчанию включён = оплата в MDL).
    const paymentFeeOn = input.paymentFee === undefined ? true : !!input.paymentFee;
    const paymentFee = paymentFeeOn ? paymentFeeFor(lot, auctionFee) : 0;
    const brokerUtilMdl = paymentFeeOn ? BROKER_UTIL_MDL : 0;

    // Налог на роскошь и акциз считаются от: лот + сбор аукциона + море.
    // Суша по США и страховка в базу не входят. У мото — НДС отдельно от (лот + сбор + СУША), см. customsMdl.
    const baseMdl = (lot + auctionFee + sea) * usdMdl;
    const landBaseMdl = (lot + auctionFee + land) * usdMdl;
    const customs = customsMdl(baseMdl, baseMdl, {vehicleType:type, fuel, engineLiters:input.engineLiters, year:input.year, landBaseMdl, curbKg:input.curbKg, rules:input.customsRules});

    const totalUsdPart = lot + auctionFee + land + sea + exportDocs + insurance + company + paymentFee;
    const totalMdl = totalUsdPart * usdMdl + customs.total + brokerUtilMdl;
    const totalUsd = totalMdl / usdMdl;
    const totalEur = totalMdl / eurMdl;

    return {
      lot, auctionFee, auctionDetail:afd.detail, land, sea, exportDocs, insurance, company, paymentFee, brokerUtilMdl,
      customs, customsMdlValue:customs.total, customsUsd:customs.total / usdMdl,
      totalUsd, totalMdl, totalEur,
      usdMdl, eurMdl,
      route: loc ? (loc.displayName || "") : "",
      port: (loc && loc.portLabel) || (SEA[port] && SEA[port].label) || ""
    };
  }

  // ---- Канада: расчёт «как у Copart/IAAI Канада» (зеркало calcCanadaLotTotal в auctions.js и calculateCanada в script.js) ----
  // ⚠️ Те две копии считают инлайн — менять формулу во ВСЕХ трёх местах. Здесь ставка уже в USD (CAD→USD по TD делает вызывающий).
  // Для дилерских площадок Канады (страница /canada) аукционный сбор — по таблице Manheim: input.auction = "manheim".
  var CA_PROV_CODES = ["ON","QC","BC","AB","SK","MB","NS","NB","NF"];
  var CA_PROV_NAMES = {ontario:"ON", quebec:"QC", "québec":"QC", "british columbia":"BC", alberta:"AB", saskatchewan:"SK", manitoba:"MB", "nova scotia":"NS", "new brunswick":"NB", newfoundland:"NF"};
  var CA_CITY_ALIASES = {"stoney creek":"hamilton", "laval":"montreal", "saint eustache":"eustache", "north york":"toronto", "innisfil":"toronto", "rocky view county":"calgary", "strathcona county":"edmonton", "surrey":"achbc"};
  /** Площадка из таблицы CANADA_LOCATIONS (locations.js / canada-locations.js) по городу и провинции. text: «Halifax, Nova Scotia, Canada». */
  function findCanadaLocation(text, stateCode, locs, auction){
    locs = locs || (typeof globalThis !== "undefined" && globalThis.CANADA_LOCATIONS) || [];
    var raw = String(text || "").toLowerCase();
    if(!raw) return null;
    var prov = "", k;
    for(k in CA_PROV_NAMES){ if(raw.indexOf(k) !== -1){ prov = CA_PROV_NAMES[k]; break; } }
    if(!prov){
      var m = raw.match(/,\s*([a-z]{2})\b\s*$/);
      if(m && CA_PROV_CODES.indexOf(m[1].toUpperCase()) !== -1) prov = m[1].toUpperCase();
    }
    if(!prov && stateCode && CA_PROV_CODES.indexOf(String(stateCode).toUpperCase()) !== -1) prov = String(stateCode).toUpperCase();
    var city = (raw.split(",")[0] || "").replace(/[^a-z ]/g, "").trim();
    city = CA_CITY_ALIASES[city] || city;
    var auc = String(auction || "").toLowerCase().indexOf("iaai") !== -1 ? "iaai" : "copart";
    var byA = locs.filter(function(l){ return String(l.auction || "").toLowerCase() === auc; });
    var hit = byA.find(function(l){ return city && String(l.name).toLowerCase().indexOf(city) !== -1; });
    if(!hit && city) hit = locs.find(function(l){ return String(l.name).toLowerCase().indexOf(city) !== -1; });
    if(!hit && prov) hit = byA.filter(function(l){ return l.province === prov; }).sort(function(a, b){ return (a.dispatchSuvCad || 0) - (b.dispatchSuvCad || 0); })[0];
    if(!hit && prov) hit = locs.find(function(l){ return l.province === prov; });
    return hit ? Object.assign({}, hit) : null;
  }
  function haversineKm(a, b){
    var R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  /** Точка лота в Канаде: координаты объявления → город из текста («OPENLANE Halifax», «Toronto, Ontario») → центр провинции. */
  function canadaPoint(text, pos, cities, centers){
    if(pos && isFinite(pos.lat) && isFinite(pos.lon) && !(Number(pos.lat) === 0 && Number(pos.lon) === 0)) return {lat:Number(pos.lat), lon:Number(pos.lon), src:"gps"};
    cities = cities || (typeof globalThis !== "undefined" && globalThis.CANADA_CITIES) || {};
    centers = centers || (typeof globalThis !== "undefined" && globalThis.CANADA_PROV_CENTERS) || {};
    var raw0 = String(text || "").toLowerCase(), prov0 = "";
    for(var n0 in CA_PROV_NAMES){ if(raw0.indexOf(n0) !== -1){ prov0 = CA_PROV_NAMES[n0]; break; } }
    var parts = raw0.replace(/open\s*lane/g, "").split(",").map(function(x){ return x.replace(/[^a-zа-яё.\- '’]/g, "").trim(); }).filter(Boolean);
    function ok(c){ return !prov0 || !c[2] || c[2] === prov0 || (prov0 === "NF" && c[2] === "NL"); }
    for(var i = 0; i < parts.length; i++){
      var c = cities[parts[i]] ? parts[i] : (CA_CITY_ALIASES[parts[i]] || parts[i]);
      if(cities[c] && ok(cities[c])) return {lat:cities[c][0], lon:cities[c][1], src:"city"};
      for(var k in cities){ if(k.length > 4 && ok(cities[k]) && new RegExp("(^|[^a-z])" + k.replace(/[.\-]/g, "\\$&") + "([^a-z]|$)").test(parts[i])) return {lat:cities[k][0], lon:cities[k][1], src:"city"}; }
    }
    var raw = String(text || "").toLowerCase(), prov = "";
    for(var n in CA_PROV_NAMES){ if(raw.indexOf(n) !== -1){ prov = CA_PROV_NAMES[n]; break; } }
    return prov && centers[prov] ? {lat:centers[prov][0], lon:centers[prov][1], src:"province"} : null;
  }
  /** Ближайшая площадка Copart/IAAI по прямой (Федор 14.11.2026: «доставку по Канаде бери с ближайшей локации»).
   *  Возвращает копию записи + distKm и pointSrc (gps | city | province); null — точку определить нельзя или у площадок нет координат. */
  function nearestCanadaLocation(text, pos, locs, cities, centers){
    locs = locs || (typeof globalThis !== "undefined" && globalThis.CANADA_LOCATIONS) || [];
    var pt = canadaPoint(text, pos, cities, centers);
    if(!pt) return null;
    var best = null, bd = Infinity;
    locs.forEach(function(l){
      if(!isFinite(l.lat) || !isFinite(l.lon)) return;
      var d = haversineKm(pt, l);
      // при равной удалённости (тот же город) берём дешёвый тариф
      if(d < bd - 1 || (Math.abs(d - bd) <= 1 && best && (l.dispatchSuvCad || 0) < (best.dispatchSuvCad || 0))){ bd = d; best = l; }
    });
    return best ? Object.assign({}, best, {distKm:Math.round(bd), pointSrc:pt.src}) : null;
  }
  /**
   * input: {bidUsd, auction("manheim" для дилерских площадок), vehicleType, fuel, engineLiters, year, location(запись CANADA_LOCATIONS)|null,
   *         offsite, insurance(по умолчанию true), exportDocs, paymentFee(по умолчанию true), usdMdl, eurMdl, curbKg, customsRules}
   */
  function computeCanada(input){
    input = input || {};
    var bid = Math.round(Number(input.bidUsd || 0));
    var kind = input.vehicleType || "sedan", fuel = input.fuel || "gasoline";
    var usdMdl = Number(input.usdMdl) > 0 ? Number(input.usdMdl) : 17.45, eurMdl = Number(input.eurMdl) > 0 ? Number(input.eurMdl) : 20.28;
    var auctionFee = auctionFeeFor(bid, input.auction || "manheim", true).total;   // Канада — без надбавки США
    var ip = kind === "pickup" || kind === "vanLarge";
    var green = fuel === "hybrid" || fuel === "phev" || fuel === "electric";
    var loc = input.location || null, zone = (loc && loc.zone) || "east";
    var offsiteFee = input.offsite ? 100 : 0;
    var dispatchBase = zone === "bc" ? 1700 : Math.round((ip ? (loc && loc.dispatchPickupCad) : (loc && loc.dispatchSuvCad)) * 0.90) || 0;
    var dispatchUnknown = !loc || (!dispatchBase && zone !== "bc");
    var dispatch = dispatchBase ? dispatchBase + offsiteFee : 0;
    var bankFee = zone === "bc" || !dispatchBase ? 0 : 100;
    var keeper = 300;
    var ocean = (ip ? 1170 : 950) + (green ? 150 : 0) + (kind === "minivan" ? 100 : 0);
    var road = kind === "crossover" ? 1750 : (kind === "sedan" || kind === "moto" || kind === "atv") ? 1600 : 1900;
    var insuranceOn = input.insurance === undefined ? true : !!input.insurance;
    var insurance = insuranceOn ? insuranceFor(bid, auctionFee) : 0;
    var service = Math.round(companyFeeFor(bid, auctionFee));
    var paymentFeeOn = input.paymentFee === undefined ? true : !!input.paymentFee;
    var paymentFee = paymentFeeOn ? Math.round(paymentFeeFor(bid, auctionFee)) : 0;
    var brokerUtilMdl = paymentFeeOn ? BROKER_UTIL_MDL : 0;
    var canadaFee = Math.max(300, bid * 0.02);
    var exportDocs = input.exportDocs ? EXPORT_DOCS_FEE : 0;
    var customsBaseMdl = (bid + auctionFee + ocean) * usdMdl;
    var landBaseMdl = (bid + auctionFee + dispatch) * usdMdl;
    var customs = customsMdl(customsBaseMdl, customsBaseMdl, {vehicleType:kind, fuel:fuel, engineLiters:input.engineLiters, year:input.year, landBaseMdl:landBaseMdl, curbKg:input.curbKg, rules:input.customsRules});
    var customsUsd = Math.round(customs.total / usdMdl);
    var usdPart = bid + auctionFee + dispatch + bankFee + keeper + ocean + road + canadaFee + insurance + service + exportDocs + paymentFee;
    var totalMdl = usdPart * usdMdl + customs.total + brokerUtilMdl;
    return {
      canada:true, bid:bid, auctionFee:auctionFee, dispatch:dispatch, dispatchUnknown:dispatchUnknown, bankFee:bankFee, keeper:keeper, ocean:ocean, road:road,
      canadaFee:Math.round(canadaFee), insurance:Math.round(insurance), service:service, exportDocs:exportDocs, paymentFee:paymentFee,
      brokerUsd:Math.round(brokerUtilMdl / usdMdl), brokerUtilMdl:brokerUtilMdl, customs:customs, customsUsd:customsUsd,
      total:Math.round(totalMdl / usdMdl), totalMdl:Math.round(totalMdl), totalEur:Math.round(totalMdl / eurMdl),
      kind:kind, fuel:fuel, green:green, usdMdl:usdMdl, eurMdl:eurMdl, location:loc
    };
  }

  // ---- Доставка НЕ в Молдову: до порта назначения (19.12.2026, Федор: «в калькулятор — доставка в Молдову, далее Европа и порты Бремерхафен, Роттердам, Клайпеда, Поти…») ----
  // КАРКАС: цен моря до портов назначения пока нет — их даёт Федор. Пока цены нет (DEST_SEA[port][usPort] не число > 0), расчёт показывает
  // всё, что известно (лот + сбор + суша США + страховка + комиссия), а море — «по запросу» (computePort.sea = null, totalUsd = null).
  // Как добавить цену: DEST_SEA.poti = {nj:2900, savannah:2900, houston:3100, la:3600} — цена моря за седан от порта США; надбавки за тип и топливо
  // (кроссовер +100, внедорожник +300, минивен +400, пикап/бус +500, гибрид/электро +100) берутся те же, что в seaShippingFor.
  // Порты: group — «eu» Европа, «cau» Кавказ, «me» Ближний Восток, «af» Африка. Растаможки Молдовы, акцизов, брокера и «оплаты в MDL» здесь нет.
  const DEST_PORTS = [
    {key:"klaipeda", label:"Клайпеда", country:"Литва",           group:"eu"},
    {key:"bremerhaven", label:"Бремерхафен", country:"Германия",  group:"eu"},
    {key:"rotterdam", label:"Роттердам", country:"Нидерланды",    group:"eu"},
    {key:"antwerp", label:"Антверпен", country:"Бельгия",         group:"eu"},
    {key:"gdynia", label:"Гдыня", country:"Польша",               group:"eu"},
    {key:"constanta", label:"Констанца", country:"Румыния",       group:"eu"},
    {key:"poti", label:"Поти", country:"Грузия",                  group:"cau"},
    {key:"aqaba", label:"Акаба", country:"Иордания",              group:"me"},
    {key:"jebelali", label:"Джебель-Али", country:"ОАЭ",          group:"me"},
    {key:"tema", label:"Тема", country:"Гана",                    group:"af"},
    {key:"lagos", label:"Лагос (Апапа)", country:"Нигерия",        group:"af"}
  ];
  // ---- Цены моря (24.12.2026, Федор): форвардер даёт цену за 40' КОНТЕЙНЕР на 4 авто от четырёх портов США (NY→nj, GA→savannah, TX→houston, CA→la).
  // Себестоимость за машину = контейнер ÷ 4. + $300 надбавка Федора (SEA_MARGIN) к морю — ОТДЕЛЬНО от обычной комиссии Apex (строка «Комиссия», companyFeeFor).
  // Прочие порты (Антверпен, Гдыня, Акаба, Джебель-Али, Тема, Лагос) — цен пока нет → «по запросу».
  const DEST_CONTAINER = {
    klaipeda:    {nj:2800, savannah:2700, houston:3050, la:4550},
    bremerhaven: {nj:2250, savannah:2150, houston:2450, la:4250},
    rotterdam:   {nj:2200, savannah:2100, houston:2350, la:4150},
    poti:        {nj:3100, savannah:2900, houston:3950, la:5600},
    constanta:   {nj:3650, savannah:3350, houston:4600, la:6650}
  };
  const CONTAINER_CARS = 4;
  const SEA_MARGIN = 300;   // надбавка Федора к себестоимости моря (23.12.2026), сверх комиссии
  const DEST_SEA = {};   // цена моря за седан = контейнер ÷ 4 + $300; надбавки за тип — в destSurcharge
  Object.keys(DEST_CONTAINER).forEach(function(d){ DEST_SEA[d] = {}; Object.keys(DEST_CONTAINER[d]).forEach(function(u){ DEST_SEA[d][u] = Math.round((DEST_CONTAINER[d][u] / CONTAINER_CARS + SEA_MARGIN) / 5) * 5; }); });  // округление до 5 (1063 → 1065)
  const BIG_PRICE_USD = 50000;   // дороже $50 000 → считаем как 2 места в контейнере
  const BIG_SURCHARGE = 700;     // …и большие машины (Cybertruck, Urus, G-Class, Escalade, Tahoe, пикапы и т.п.)
  const BIG_MODELS = /cybertruck|\burus\b|\bg[- ]?(class|wagen|63|500|550)\b|escalade|tahoe|suburban|yukon|expedition|navigator|sequoia|land cruiser|wagoneer|armada|range rover|bentley|rolls|lamborghini|hummer|f-?150|f-?250|silverado|sierra|\bram\s?\d|tundra|titan|ranger|colorado|canyon|gladiator|ridgeline|maverick|santa cruz/i;
  function destPortInfo(key){ for(let i=0;i<DEST_PORTS.length;i++) if(DEST_PORTS[i].key===key) return DEST_PORTS[i]; return null; }
  /** «Большая» машина: дороже $50 000, пикап или модель из списка больших (Урус, Гелик, Эскалейд, Тахо, Кибертрак…). */
  function isBigForSea(type, lotPrice, make, model, title){
    if(Number(lotPrice) > BIG_PRICE_USD) return true;
    if(type==="pickup"||type==="pickupLarge"||type==="pickupOversized"||type==="suvLarge") return true;
    return BIG_MODELS.test([make, model, title].filter(Boolean).join(" "));
  }
  /** Надбавка к цене моря за тип/цену/топливо (Федор 24.12.2026): кроссовер +150, внедорожник +300, большая или дороже $50к +700 (вместо класса), гибрид/электро/PHEV +150. */
  function destSurcharge(type, fuel, lotPrice, make, model, title){
    let add = 0;
    if(isBigForSea(type, lotPrice, make, model, title)) add = BIG_SURCHARGE;
    else if(type==="crossover") add = 150;
    else if(type==="suv"||type==="minivan") add = 300;
    if(["hybrid","phev","electric"].includes(fuel)) add += 150;
    return add;
  }
  // Канада → порты ЕС (Федор 24.12.2026): себестоимость моря за седан; дальше та же «наша математика», что и у США (+$300, надбавки за тип, округление до 5).
  // Поти: Монреаль → Поти, 4 авто в контейнере (SUV/седан 900; 3 авто — 1250, не берём), пикап 1500, мото/квадро 500.
  const DEST_SEA_CA = {klaipeda:{sedan:950}, rotterdam:{sedan:750}, bremerhaven:{sedan:750}, poti:{sedan:900, pickup:1500, moto:500, atv:500}};
  function destSeaCaFor(dest, type, fuel, lotPrice, make, model, title){
    const t = DEST_SEA_CA[dest]; if(!t) return null;
    const isPickup = type==="pickup"||type==="pickupLarge"||type==="pickupOversized";
    if(type==="jetski"||type==="boat"||type==="vanLarge") return null;
    if(type==="moto"||type==="atv"){ return t[type] > 0 ? Math.round((t[type] + SEA_MARGIN) / 5) * 5 : null; }
    if(isPickup && t.pickup > 0){
      // у пикапа свой тариф — «две машино-места» (+700) уже внутри него: добавляем только за цену > $50к и за гибрид/EV
      return Math.round((t.pickup + SEA_MARGIN) / 5) * 5 + (Number(lotPrice) > BIG_PRICE_USD ? BIG_SURCHARGE : 0) + (["hybrid","phev","electric"].includes(fuel) ? 150 : 0);
    }
    const base = Number(t.sedan);
    if(!(base > 0)) return null;
    return Math.round((base + SEA_MARGIN) / 5) * 5 + destSurcharge(type, fuel, lotPrice, make, model, title);
  }
  /** Море до порта назначения; null — цены ещё нет (показываем «по запросу»). */
  function destSeaFor(dest, type, fuel, usPort, lotPrice, make, model, title){
    const table = DEST_SEA[dest];
    const base = table && Number(table[usPort || "nj"]);
    if(!(base > 0)) return null;
    if(type==="moto"||type==="atv"||type==="jetski"||type==="boat"||type==="vanLarge") return null;   // нестандартный груз — всегда по запросу
    return base + destSurcharge(type, fuel, lotPrice, make, model, title);
  }
  // ---- Растаможка в ЕС (24.12.2026): как у DreamBid — таможенная стоимость = ставка + аукционные сборы + суша США + море;
  // пошлина 10% (легковые; пикапы как грузовые — 22%) от неё; НДС страны порта — от (таможенная стоимость + пошлина); таможенный брокер — у каждого порта свой, «Уточнить».
  // Ориентир: акцизов/регистрационных сборов страны (BPM в NL, налог при регистрации в LT/RO и т.п.) здесь нет. Поти (Грузия) — не ЕС, не считаем.
  // US-происхождение: с 01.07.2026 (Reg. (EU) 2026/1455) пошлина на товары США-происхождения 0% — опция madeInUsa (нужен документ о происхождении).
  const DEST_CUSTOMS = {
    klaipeda:    {country:"LT", name:"Литва",       vat:21, brokerEur:300},
    bremerhaven: {country:"DE", name:"Германия",    vat:19, brokerEur:null},
    rotterdam:   {country:"NL", name:"Нидерланды",  vat:21, brokerEur:null},
    constanta:   {country:"RO", name:"Румыния",     vat:21, brokerEur:null}
  };
  const EU_DUTY_CAR = 10, EU_DUTY_PICKUP = 22;
  function destCustomsFor(dest, o){
    const rule = DEST_CUSTOMS[dest]; if(!rule) return null;
    o = o || {};
    const usdEur = Number(o.usdEur) > 0 ? Number(o.usdEur) : 0.86;
    const type = o.vehicleType || "sedan";
    const pickup = type==="pickup"||type==="pickupLarge"||type==="pickupOversized";
    const dutyPct = o.madeInUsa ? 0 : (pickup ? EU_DUTY_PICKUP : EU_DUTY_CAR);
    const baseUsd = Number(o.baseUsd || 0);
    const baseEur = baseUsd * usdEur;
    const dutyEur = baseEur * dutyPct / 100;
    const vatEur = (baseEur + dutyEur) * rule.vat / 100;
    const brokerEur = Number(rule.brokerEur) > 0 ? Number(rule.brokerEur) : null;   // портовые/брокер у каждого порта свои: нет цены — «Уточнить», в сумму не входит
    const totalEur = dutyEur + vatEur + (brokerEur || 0);
    return {
      country:rule.country, countryName:rule.name, vatPct:rule.vat, dutyPct, usdEur,
      baseUsd:Math.round(baseUsd), baseEur:Math.round(baseEur), dutyEur:Math.round(dutyEur), vatEur:Math.round(vatEur), brokerEur, brokerAsk:brokerEur == null,
      totalEur:Math.round(totalEur), totalUsd:Math.round(totalEur / usdEur), dutyUsd:Math.round(dutyEur / usdEur), vatUsd:Math.round(vatEur / usdEur), brokerUsd:brokerEur == null ? null : Math.round(brokerEur / usdEur)
    };
  }
  /** Расчёт «до порта назначения»: лот + сбор + суша США + море + экспорт-док. + страховка + комиссия; для портов ЕС — ещё растаможка (ориентир). */
  function computePort(input){
    input = input || {};
    const lot = Number(input.lotPrice || 0);
    const auction = String(input.auction || "copart").toLowerCase();
    const type = input.vehicleType || "sedan";
    const fuel = input.fuel || "gasoline";
    const loc = input.location || null;
    const usPort = (loc && loc.autoPort) || input.port || "nj";
    const afd = auctionFeeFor(lot, auction);
    const auctionFee = afd.total;
    const land = landShippingFor(loc, type, input.offsite);
    const sea = destSeaFor(input.dest, type, fuel, usPort, lot, input.make, input.model, input.title);
    const exportDocs = input.exportDocs ? EXPORT_DOCS_FEE : 0;
    const insuranceOn = input.insurance === undefined ? true : !!input.insurance;
    const insurance = insuranceOn ? insuranceFor(lot, auctionFee) : 0;
    const company = companyFeeFor(lot, auctionFee) + Number(input.marginUsd || 0);
    const known = lot + auctionFee + land + exportDocs + insurance + company;
    const usdEur = (Number(input.usdMdl) > 0 && Number(input.eurMdl) > 0) ? Number(input.usdMdl) / Number(input.eurMdl) : 0;
    const customs = (sea != null && input.customs !== false) ? destCustomsFor(input.dest, {baseUsd:lot + auctionFee + land + sea, vehicleType:type, usdEur, madeInUsa:!!input.madeInUsa}) : null;
    const totalUsd = sea == null ? null : known + sea;
    return {
      lot, auctionFee, auctionDetail:afd.detail, land, sea, exportDocs, insurance, company,
      knownUsd:known, totalUsd, customs, totalWithCustomsUsd: totalUsd == null ? null : totalUsd + (customs ? customs.totalUsd : 0),
      big: isBigForSea(type, lot, input.make, input.model, input.title),
      dest:destPortInfo(input.dest), usPort
    };
  }

  return {
    compute, auctionFeeFor, companyFeeFor, insuranceFor, paymentFeeFor, customsMdl, computeCanada, findCanadaLocation, nearestCanadaLocation, canadaPoint,
    landShippingFor, seaShippingFor, computePort, destSeaFor, destSeaCaFor, DEST_SEA_CA, destSurcharge, destCustomsFor, isBigForSea, destPortInfo, DEST_PORTS, DEST_SEA, DEST_CONTAINER, DEST_CUSTOMS, bodyClassForModel, isMinivan, powerSportKind, waterKind, isPluginHybrid, SEA, EV_BANDS, defaultCurbKg, CUSTOMS_YEAR, setCustomsRules, getCustomsRules, VERSION: "core-v27"
  };
});
