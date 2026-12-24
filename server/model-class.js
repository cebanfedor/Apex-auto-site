// Класс кузова/топлива популярных моделей — чтобы на странице модели показать честную «ладдер»-таблицу цен под ключ
// (24.12.2026). Объём двигателя у модели не один, поэтому колонки — по типичным объёмам класса; неизвестная модель → таблицы нет
// (ничего не выдумываем). Для пикапов растаможка = только НДС (объём не важен), для электро — своя логика calc-core.
const RULES = [
  // немецкие премиум (Федор 24.12.2026: «стандартные двигатели у немцев — 2 и 3 л»; объёмы — в ENGINES ниже)
  [/mercedes-benz (c|e|s|a|cla)-klasse|bmw (2er|4er|5er|6er|7er)|audi (a3|a4|a5|a6|a8|s5)\b|porsche panamera/i, {type:"sedan", fuel:"gasoline"}],
  [/mercedes-benz (gle|gls|gl-klasse|m-klasse)|\bgle\b|\bgls\b|bmw x6|audi q7|porsche cayenne|volkswagen atlas/i, {type:"suv", fuel:"gasoline"}],
  [/mercedes-benz (gla|glk)|bmw x1\b|audi q3|porsche macan/i, {type:"crossover", fuel:"gasoline"}],
  // электро / гибрид
  [/model y|model x/i, {type:"crossover", fuel:"electric"}],
  [/^tesla /i, {type:"sedan", fuel:"electric"}],
  [/mach-e|ioniq 5|id\.4/i, {type:"crossover", fuel:"electric"}],
  [/leaf|bolt/i, {type:"sedan", fuel:"electric"}],
  [/prius/i, {type:"sedan", fuel:"hybrid", engines:[1.8]}],
  // пикапы
  [/f-150|silverado|ram 1500|tundra|tacoma|colorado|frontier|sierra|ranger|ridgeline|gladiator|santa cruz/i, {type:"pickup", fuel:"gasoline", engines:[3.5]}],
  // минивэны
  [/sienna|pacifica|odyssey|caravan|carnival|sedona/i, {type:"minivan", fuel:"gasoline", engines:[3.5]}],
  // внедорожники (рамные / крупные)
  [/wrangler|grand cherokee|tahoe|yukon|expedition|4runner|durango|pathfinder|suburban|land cruiser|armada|sequoia|explorer|telluride|palisade|traverse|acadia|pilot|highlander/i, {type:"suv", fuel:"gasoline", engines:[3.5]}],
  // кроссоверы
  [/cr-v|rav4|rogue|escape|edge|equinox|tucson|sportage|forester|outback|crosstrek|compass|renegade|trax|tiguan|kicks|santa fe|sorento|cherokee|lexus rx|\bnx\b|outlander|cx-5|cx-30|encore|envision|hr-v|seltos|bronco sport|terrain|murano|venza|\brdx\b|\bmdx\b|audi q5|bmw x3|bmw x5|xc60|xc90|qx50/i, {type:"crossover", fuel:"gasoline", engines:[2.0, 2.5]}],
  // спорткупе/мускул-кары: объёмы другие
  [/mustang|camaro|charger|challenger|corvette/i, {type:"sedan", fuel:"gasoline", engines:[2.3, 3.6, 5.0]}],
  // легковые
  [/camry|civic|corolla|elantra|fusion|focus|cruze|optima|mustang|3 series|versa|impala|lexus es|maxima|camaro|accord|altima|sentra|sonata|malibu|jetta|forte|charger|soul|q50|mazda3|mazda 3|golf|rio|accent|yaris|fit|legacy|impreza|passat|k5|challenger/i, {type:"sedan", fuel:"gasoline", engines:[1.5, 2.0, 2.5]}]
];
// Типичные объёмы двигателя по самым частым моделям (общеизвестные версии; на странице подписано «типичные объёмы»).
const ENGINES = [
  [/volkswagen atlas/i, [2.0, 3.6]],
  [/^(mercedes-benz|bmw|audi|porsche) /i, [2.0, 3.0]],
  [/toyota camry/i, [2.5, 3.5]], [/honda civic/i, [1.5, 2.0]], [/toyota corolla/i, [1.8, 2.0]], [/hyundai elantra/i, [1.6, 2.0]],
  [/honda accord/i, [1.5, 2.0, 2.4]], [/nissan altima/i, [2.5, 3.5]], [/nissan sentra/i, [1.8, 2.0]], [/hyundai sonata/i, [2.0, 2.4]],
  [/chevrolet malibu/i, [1.5, 2.0]], [/ford fusion/i, [1.5, 2.0, 2.5]], [/honda cr-v/i, [1.5, 2.4]], [/toyota rav4/i, [2.0, 2.5]],
  [/nissan rogue/i, [2.0, 2.5]], [/ford escape/i, [1.5, 2.0, 2.5]], [/chevrolet equinox/i, [1.5, 2.0]], [/hyundai tucson/i, [2.0, 2.5]],
  [/hyundai santa fe/i, [2.0, 2.4]], [/kia sportage/i, [2.0, 2.4]], [/subaru forester/i, [2.5]], [/subaru outback/i, [2.5, 3.6]],
  [/toyota highlander/i, [2.5, 3.5]], [/ford explorer/i, [2.3, 3.5]], [/jeep grand cherokee/i, [3.6, 5.7]], [/jeep wrangler/i, [2.0, 3.6]],
  [/chevrolet tahoe|gmc yukon|chevrolet suburban/i, [5.3, 6.2]], [/toyota 4runner/i, [4.0]], [/honda pilot/i, [3.5]]
];
function classify(name){
  for(const [re, v] of RULES) if(re.test(name)){
    let engines = v.fuel === "electric" ? [0] : (v.engines || [2.0]);
    if(v.fuel !== "electric" && v.type !== "pickup") for(const [er, list] of ENGINES) if(er.test(name)){ engines = list; break; }
    return {type:v.type, fuel:v.fuel, engines};
  }
  return null;
}
module.exports = {classify};
