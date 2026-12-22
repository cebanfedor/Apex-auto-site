// Дополнительное содержание страницы /vin/<VIN> (30.11.2026).
// Зачем: в Search Console 3 495 страниц «просканирована, но не проиндексирована» — это почти сплошь /vin/…: ~250 слов
// шаблонного текста. Google читает такие страницы и не берёт в индекс («мало уникального»). Здесь — блоки, которых нет
// на страницах конкурентов и которые считаются по данным КОНКРЕТНОЙ машины:
//   1) разбор состояния (повреждение, документ, ключи, подушки, оценка ремонта к рыночной стоимости);
//   2) цена под ключ в Кишинёве (тот же calc-core, что калькулятор сайта) — таблица статей;
//   3) рынок: цены продаж этой модели из нашей базы (action=modelstats) и сравнение с этим лотом;
//   4) похожие машины со ссылками на их страницы VIN (внутренняя перелинковка).
// Всё — только факты из базы/расчёта; нет данных — блок не показываем. Любой сбой молча пропускает блок.
const {money} = require("./og-card");

const FETCH_MS = 2800;
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escA = s => esc(s).replace(/"/g, "&quot;");
const nbsp = s => String(s).replace(/ /g, " ");
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

async function getJson(req, pathAndQuery){
  const {selfOrigin} = require("./origin");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try{
    const r = await fetch(`${selfOrigin(req)}${pathAndQuery}`, {headers:{accept:"application/json", ...(process.env.CRON_SECRET ? {"x-internal":process.env.CRON_SECRET} : {})}, signal:controller.signal});
    if(!r.ok) return null;
    return await r.json().catch(() => null);
  }catch(e){ return null; }
  finally{ clearTimeout(timer); }
}

function locText(lot){
  const l = lot && lot.location;
  if(!l) return "";
  return typeof l === "string" ? l : String(l.text || l.name || "");
}
const isCanada = lot => /,\s*canada\s*$|\b(ontario|quebec|alberta|british columbia|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland)\b/i.test(locText(lot)) || String(lot && lot.odometerUnit) === "km";

// ---- 2) цена под ключ (тот же расчёт, что у калькулятора и «Мои сделки») ----
async function turnkey(lot){
  if(!lot || isCanada(lot)) return null;
  const sold = Number(lot.statusId) === 6 && num(lot.finalBid) > 0;
  const price = sold ? num(lot.finalBid) : (num(lot.currentBid) || num(lot.buyNow));
  if(price < 300) return null;
  try{
    const deals = require("./deals");
    const ApexCalc = require("../calc-core.js");
    const ch = require("./calc-handler");
    const rates = await ch.currentRates();
    const auction = lot.auction === "iaai" ? "iaai" : "copart";
    const loc = ch.findLocation(locText(lot), auction);
    const input = deals.inputFromLot({...lot, location:locText(lot)}, price, ApexCalc, rates, loc);
    const r = ApexCalc.compute(input);
    return {price, sold, usdMdl:Number(r.usdMdl) || rates.usdMdl, auction:Math.round(r.auctionFee), land:Math.round(r.land), sea:Math.round(r.sea),
      insurance:Math.round(r.insurance || 0), payFee:Math.round(r.paymentFee || 0), customs:Math.round(r.customsUsd || 0), broker:Math.round((r.brokerUtilMdl || 0) / (Number(r.usdMdl) || rates.usdMdl)),
      company:Math.round(r.company || 0), total:Math.round(r.totalUsd), landFound:!!loc, rules:input.customsRules || (ApexCalc.getCustomsRules ? ApexCalc.getCustomsRules() : "2026")};
  }catch(e){ return null; }
}

// Название модели как на сайте: «3er» → «3 Series», «C-klasse» → «C-Class» (справочник провайдера отдаёт немецкие названия)
function dispModel(m, modelId, make){
  try{ const mm = require("./model-index").MODELS.find(x => x.modelId === Number(modelId)); if(mm && mm.name){ const mk = String(make || "").trim(); return mk && mm.name.toLowerCase().startsWith(mk.toLowerCase() + " ") ? mm.name.slice(mk.length + 1) : mm.name; } }catch(_){}
  return String(m || "").replace(/\s*\(.*$/, "").replace(/^(\d)er$/i, "$1 Series").replace(/-klasse$/i, "-Class").trim();
}

// ---- 3) рынок и 4) похожие ----
async function market(req, lot){
  if(!lot || !lot.makeId || !lot.modelId || isCanada(lot)) return null;
  const j = await getJson(req, `/api/auctions?action=modelstats&make_id=${lot.makeId}&model_id=${lot.modelId}`);
  const s = j && j.stats;
  return s && s.n >= 30 ? {...s, makeId:lot.makeId, modelId:lot.modelId} : null;
}
async function similar(req, lot, vin){
  if(!lot || !lot.makeId || !lot.modelId) return [];
  const y = Number(lot.year) || 0;
  const q = `/api/auctions?action=search&make=${lot.makeId}&model=${lot.modelId}&tab=all&sort=soon&per_page=14${y ? `&yearFrom=${y - 2}&yearTo=${y + 2}` : ""}`;
  const j = await getJson(req, q);
  const items = (j && j.items) || [];
  const out = [], seen = new Set([vin]);
  for(const it of items){
    const v = String(it.vin || "").toUpperCase();
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(v) || seen.has(v)) continue;
    seen.add(v);
    out.push({vin:v, title:it.title, year:it.year, auction:it.auction, price:num(it.currentBid) || num(it.buyNow), sold:Number(it.statusId) === 6, damage:it.primaryDamage || "", miles:num(it.odometer)});
    if(out.length >= 6) break;
  }
  return out;
}

async function gather(req, lot, vin, opts){
  const [tk, mk, sim] = await Promise.all([turnkey(lot).catch(() => null), market(req, lot).catch(() => null), (opts && opts.noSimilar) ? [] : similar(req, lot, vin).catch(() => [])]);
  return {turnkey:tk, market:mk, similar:sim};
}

// ---- тексты ----
const DAMAGE_NOTE = {
  front:{ru:"Передний удар: чаще всего пострадали бампер, капот, фары, радиатор и крылья; важно проверить подушки, подрамник и геометрию кузова.", ro:"Impact frontal: de obicei sunt afectate bara, capota, farurile, radiatorul și aripile; trebuie verificate airbag-urile, subșasiul și geometria caroseriei.", en:"Front impact: usually the bumper, hood, headlights, radiator and fenders are hit; airbags, subframe and body geometry need checking."},
  rear:{ru:"Задний удар: чаще страдают бампер, крышка багажника, фонари и задняя панель; стоит проверить лонжероны и пол багажника.", ro:"Impact din spate: de obicei bara, portbagajul, stopurile și panoul din spate; verificați longeroanele și podeaua portbagajului.", en:"Rear impact: usually the bumper, trunk lid, tail lights and rear panel; check the rear rails and trunk floor."},
  side:{ru:"Боковой удар: повреждены двери, стойки или пороги; при ударе в стойку ремонт сложнее и дороже, нужна проверка геометрии.", ro:"Impact lateral: uși, stâlpi sau praguri afectate; lovitura în stâlp face reparația mai dificilă și mai scumpă, geometria trebuie verificată.", en:"Side impact: doors, pillars or rocker panels are damaged; a pillar hit makes repair harder and costlier and needs a geometry check."},
  water:{ru:"Вода/затопление: риск коррозии, проблем с электрикой и блоками управления; такие машины чаще всего не рекомендуем.", ro:"Apă/inundație: risc de coroziune și probleme la electrică și calculatoare; de obicei nu recomandăm astfel de mașini.", en:"Water/flood: risk of corrosion and electrical or control-unit problems; we usually do not recommend such cars."},
  fire:{ru:"Огонь: возможны повреждения проводки, пластика и салона; ремонт часто нецелесообразен.", ro:"Foc: posibile daune la cablaje, plastic și interior; reparația este adesea nerentabilă.", en:"Fire: wiring, plastics and interior may be damaged; repair is often not worth it."},
  hail:{ru:"Град: вмятины на крыше, капоте и крышке багажника; обычно косметический ремонт без вмешательства в механику.", ro:"Grindină: ciupituri pe plafon, capotă și portbagaj; de obicei reparație estetică, fără intervenție la mecanică.", en:"Hail: dents on the roof, hood and trunk; usually a cosmetic repair that does not touch the mechanics."},
  mechanical:{ru:"Механические повреждения: двигатель, КПП или ходовая; цену ремонта нужно уточнять по диагностике.", ro:"Daune mecanice: motor, cutie sau tren de rulare; costul reparației se stabilește după diagnoză.", en:"Mechanical damage: engine, transmission or running gear; repair cost depends on diagnostics."},
  minor:{ru:"Лёгкие повреждения или износ: вмятины, царапины, следы эксплуатации; обычно самый доступный по ремонту вариант.", ro:"Daune ușoare sau uzură: ciupituri, zgârieturi, urme de folosire; de obicei varianta cea mai ieftin de reparat.", en:"Minor damage or wear: dents, scratches, signs of use; usually the cheapest kind to repair."}
};
function damageKind(d){
  const x = String(d || "").toLowerCase();
  if(/water|flood/.test(x)) return "water";
  if(/burn|fire/.test(x)) return "fire";
  if(/hail/.test(x)) return "hail";
  if(/front/.test(x)) return "front";
  if(/rear/.test(x)) return "rear";
  if(/side/.test(x)) return "side";
  if(/mechanical|engine|transmission/.test(x)) return "mechanical";
  if(/minor|scratch|normal wear|vandal/.test(x)) return "minor";
  return "";
}

// Возвращает {html, faq:[[q,a]…]} — вставляется между таблицей фактов и историей торгов (html) и в FAQ (faq)
function render(data, lot, ctx){
  const {lang, L3, name, vin, isSold} = ctx;
  const parts = [], faq = [];
  const H2 = s => `<h2 class="vhH2V1">${esc(s)}</h2>`;
  const n$ = v => nbsp(money(v));

  // 1) состояние
  if(lot){
    const dmg = [lot.primaryDamage, lot.secondaryDamage].filter(x => x && !/^unknown$/i.test(String(x))).join(" / ");
    const kind = damageKind(lot.primaryDamage || lot.damage);
    const sents = [];
    if(dmg) sents.push(L3(`Основное повреждение по осмотру площадки: ${dmg}.`, `Dauna principală conform inspecției: ${dmg}.`, `Primary damage per the auction inspection: ${dmg}.`));
    if(kind && DAMAGE_NOTE[kind]) sents.push(DAMAGE_NOTE[kind][lang] || DAMAGE_NOTE[kind].ru);
    if(lot.document) sents.push(L3(`Документ на авто: ${lot.document}.`, `Document: ${lot.document}.`, `Title document: ${lot.document}.`));
    const run = String(lot.condition || "").toLowerCase();
    if(run && !/^unknown$/.test(run)) sents.push(/not/.test(run) ? L3("Машина не на ходу.", "Mașina nu pornește/nu merge.", "The car is not drivable.") : L3("Машина заводится и едет (по данным площадки).", "Mașina pornește și merge (după datele licitației).", "The car starts and drives (per the auction)."));
    if(/^(да|yes)$/i.test(String(lot.keys || ""))) sents.push(L3("Ключи в наличии.", "Cheile sunt disponibile.", "Keys are available."));
    else if(/^(нет|no)$/i.test(String(lot.keys || ""))) sents.push(L3("Ключей нет.", "Nu există chei.", "No keys."));
    if(/deploy/i.test(String(lot.airbags || ""))) sents.push(L3("Подушки безопасности сработали.", "Airbag-urile s-au declanșat.", "Airbags have deployed."));
    else if(/intact/i.test(String(lot.airbags || ""))) sents.push(L3("Подушки безопасности целые.", "Airbag-urile sunt intacte.", "Airbags are intact."));
    const repair = num(lot.repairCost), acv = num(lot.estimatedRetailValue);
    if(repair > 0 && acv > 0) sents.push(L3(`Оценка ремонта по осмотру — ${n$(repair)}, это около ${Math.round(repair / acv * 100)}% от рыночной стоимости целой машины (${n$(acv)}).`, `Estimarea reparației: ${n$(repair)}, adică aproximativ ${Math.round(repair / acv * 100)}% din valoarea de piață a mașinii întregi (${n$(acv)}).`, `Repair estimate from the inspection: ${n$(repair)}, about ${Math.round(repair / acv * 100)}% of the market value of an undamaged car (${n$(acv)}).`));
    else if(repair > 0) sents.push(L3(`Оценка ремонта по осмотру — ${n$(repair)}.`, `Estimarea reparației: ${n$(repair)}.`, `Repair estimate from the inspection: ${n$(repair)}.`));
    else if(acv > 0) sents.push(L3(`Рыночная стоимость целой машины по оценке площадки — ${n$(acv)}.`, `Valoarea de piață a mașinii întregi estimată de licitație: ${n$(acv)}.`, `Market value of an undamaged car per the auction: ${n$(acv)}.`));
    if(sents.length >= 2) parts.push(`${H2(L3(`Состояние ${name}`, `Starea ${name}`, `${name} condition`))}<p class="vhLeadV1" data-no-i18n="true">${esc(sents.join(" "))}</p>`);
  }

  // 2) цена под ключ
  const tk = data.turnkey;
  if(tk){
    const row = (k, v) => v > 0 ? `<tr><th scope="row">${esc(k)}</th><td data-no-i18n="true">${esc(n$(v))}</td></tr>` : "";
    const rowsHtml = [
      row(tk.sold ? L3("Цена продажи на аукционе", "Preț de vânzare la licitație", "Auction sold price") : L3("Ставка / цена на аукционе", "Ofertă / preț la licitație", "Auction bid / price"), tk.price),
      row(L3("Сбор аукциона", "Taxa licitației", "Auction fee"), tk.auction),
      tk.landFound ? row(L3("Доставка по США до порта", "Transport în SUA până în port", "US inland delivery to port"), tk.land) : "",
      row(L3("Морская перевозка до Европы", "Transport maritim în Europa", "Sea freight to Europe"), tk.sea),
      row(L3("Страховка перевозки", "Asigurarea transportului", "Cargo insurance"), tk.insurance),
      row(L3("Комиссия на оплату", "Comision de plată", "Payment fee"), tk.payFee),
      row(L3("Таможенные платежи", "Taxe vamale", "Customs duties"), tk.customs),
      row(L3("Брокер и утильсбор", "Broker și taxa de reciclare", "Broker and recycling fee"), tk.broker),
      row(L3("Услуги Apex Auto (покупка, организация)", "Servicii Apex Auto (cumpărare, organizare)", "Apex Auto service fee (purchase and handling)"), tk.company)
    ].join("");
    parts.push(`<div class="vhColV1">${H2(L3(`Сколько ${name} стоит привезти в Молдову`, `Cât costă să aduci ${name} în Moldova`, `What ${name} costs delivered to Moldova`))}
      <p data-no-i18n="true">${esc(L3(`Ориентировочный расчёт «под ключ» в Кишинёве по ${tk.sold ? "цене продажи" : "текущей ставке"} ${n$(tk.price)} (курс ${tk.usdMdl.toFixed(2)} лея за $, правила растаможки ${tk.rules}). Точную сумму посчитаем по вашему лоту.`, `Calcul orientativ la cheie în Chișinău la ${tk.sold ? "prețul de vânzare" : "oferta curentă"} de ${n$(tk.price)} (curs ${tk.usdMdl.toFixed(2)} lei/$, reguli vamale ${tk.rules}). Calculăm suma exactă pentru lotul dumneavoastră.`, `Estimated turnkey cost in Chisinau at the ${tk.sold ? "sold price" : "current bid"} of ${n$(tk.price)} (rate ${tk.usdMdl.toFixed(2)} MDL per $, customs rules ${tk.rules}). We calculate the exact amount for your lot.`))}</p>
      <details class="vhTkDetV1"><summary><span class="vhTkSumL">${esc(L3("Итого под ключ", "Total la cheie", "Turnkey total"))}</span><b data-no-i18n="true">≈ ${esc(n$(tk.total))}</b><span class="vhTkSumR">${esc(L3("Показать расчёт", "Arată calculul", "Show breakdown"))}</span></summary>
      <table class="vhFactsTblV1"><tbody>${rowsHtml}<tr><th scope="row"><strong>${esc(L3("Итого под ключ", "Total la cheie", "Turnkey total"))}</strong></th><td data-no-i18n="true"><strong>≈ ${esc(n$(tk.total))}</strong></td></tr></tbody></table></details></div>`);
    faq.push([L3(`Сколько стоит ${name} под ключ в Молдове?`, `Cât costă ${name} la cheie în Moldova?`, `How much is ${name} turnkey in Moldova?`),
      L3(`Ориентировочно ${n$(tk.total)} при ${tk.sold ? "цене продажи" : "ставке"} ${n$(tk.price)}: это сбор аукциона, доставка, море, страховка, таможня и услуги. Точный расчёт зависит от курса и правил растаможки.`, `Aproximativ ${n$(tk.total)} la ${tk.sold ? "prețul de vânzare" : "oferta"} de ${n$(tk.price)}: taxa licitației, transport, mare, asigurare, vamă și servicii. Suma exactă depinde de curs și regulile vamale.`, `Roughly ${n$(tk.total)} at a ${tk.sold ? "sold price" : "bid"} of ${n$(tk.price)}: auction fee, shipping, sea freight, insurance, customs and services. The exact amount depends on the exchange rate and customs rules.`)]);
  }

  // 3) рынок
  const mk = data.market;
  if(mk && lot){
    const yearRow = lot.year ? (mk.years || []).find(y => y.year === Number(lot.year)) : null;
    const base = yearRow || mk;
    const lotPrice = isSold ? num(lot.finalBid) : 0;
    const diff = lotPrice && base.median ? Math.round((lotPrice / base.median - 1) * 100) : null;
    const model = [lot.make, dispModel(lot.model, mk.modelId, lot.make)].filter(Boolean).join(" ");
    // 17.12.2026 (Федор: «кривой блок»): для машины 2023 года «типичная цена $800–$4 000» по ВСЕМ годам модели сбивала с толку — ведём с года выпуска лота, общие цифры — второй фразой.
    const hasY = yearRow && yearRow.n >= 5 && yearRow.p25 && yearRow.p75;
    const lines = [];
    if(hasY){
      lines.push(L3(`По нашим данным аукционов США (цена молотка без сборов) ${model} ${lot.year} года выпуска: ${yearRow.n} проданных, типичная цена ${n$(yearRow.p25)}–${n$(yearRow.p75)}, медиана ${n$(yearRow.median)}.`, `Conform datelor noastre din licitațiile din SUA (preț de adjudecare fără taxe), ${model} anul ${lot.year}: ${yearRow.n} vândute, prețul tipic ${n$(yearRow.p25)}–${n$(yearRow.p75)}, mediana ${n$(yearRow.median)}.`, `Based on our US auction data (hammer price excluding fees), ${model} model year ${lot.year}: ${yearRow.n} sold, typical price ${n$(yearRow.p25)}–${n$(yearRow.p75)}, median ${n$(yearRow.median)}.`));
      if(mk.median && mk.median < yearRow.median * 0.8) lines.push(L3(`По всем годам выпуска (${mk.n} продаж) медиана ниже — ${n$(mk.median)}: в выборке много старых машин.`, `Pentru toți anii de fabricație (${mk.n} vânzări) mediana este mai mică — ${n$(mk.median)}: sunt multe mașini vechi.`, `Across all model years (${mk.n} sales) the median is lower — ${n$(mk.median)}, as the sample includes many older cars.`));
    }else{
      lines.push(L3(`По нашим данным аукционов США (${mk.n} проданных ${model}, цена молотка без сборов) типичная цена продажи — ${n$(mk.p25)}–${n$(mk.p75)}, медиана ${n$(mk.median)}.`, `Conform datelor noastre din licitațiile din SUA (${mk.n} ${model} vândute, preț de adjudecare fără taxe), prețul tipic de vânzare este ${n$(mk.p25)}–${n$(mk.p75)}, mediana ${n$(mk.median)}.`, `Based on our US auction data (${mk.n} sold ${model}, hammer price excluding fees), the typical sale price is ${n$(mk.p25)}–${n$(mk.p75)}, median ${n$(mk.median)}.`));
      if(yearRow) lines.push(L3(`Для ${lot.year} года выпуска — медиана ${n$(yearRow.median)} (${yearRow.n} продаж).`, `Pentru anul ${lot.year}: mediana ${n$(yearRow.median)} (${yearRow.n} vânzări).`, `For model year ${lot.year}: median ${n$(yearRow.median)} (${yearRow.n} sales).`));
    }
    if(diff != null && Math.abs(diff) >= 3) lines.push(diff < 0 ? L3(`Этот лот продан на ${Math.abs(diff)}% ниже медианы.`, `Acest lot s-a vândut cu ${Math.abs(diff)}% sub mediană.`, `This lot sold ${Math.abs(diff)}% below the median.`) : L3(`Этот лот продан на ${diff}% выше медианы.`, `Acest lot s-a vândut cu ${diff}% peste mediană.`, `This lot sold ${diff}% above the median.`));
    const {MODELS} = require("./model-index");
    const mm = MODELS.find(x => x.modelId === Number(mk.modelId));
    const link = mm ? `<p><a href="/models/${escA(mm.slug)}${lang === "ru" ? "" : `?lang=${lang}`}">${esc(L3(`Все цены продаж ${mm.name} →`, `Toate prețurile de vânzare ${mm.name} →`, `All ${mm.name} sale prices →`))}</a></p>` : "";
    parts.push(`<div class="vhColV1">${H2(L3(`Цены на ${model} на аукционах`, `Prețuri ${model} la licitații`, `${model} auction prices`))}<p data-no-i18n="true">${esc(lines.join(" "))}</p>${link}</div>`);
    faq.push([L3(`Сколько обычно стоит ${model} на аукционе?`, `Cât costă de obicei ${model} la licitație?`, `How much does a ${model} usually cost at auction?`), lines.slice(0, 2).join(" ")]);
  }

  // 4) похожие
  if(data.similar && data.similar.length){
    const suffix = lang === "ru" ? "" : `?lang=${lang}`;
    const items = data.similar.map(s => {
      const label = [s.title || "", s.price ? `${s.sold ? L3("продан", "vândut", "sold") : L3("ставка", "ofertă", "bid")} ${n$(s.price)}` : "", s.damage ? s.damage : "", s.miles ? `${s.miles.toLocaleString("ru-RU").replace(/ /g, " ")} ${L3("миль", "mile", "mi")}` : ""].filter(Boolean).join(" · ");
      return `<li><a href="/vin/${escA(s.vin)}${suffix}" data-no-i18n="true">${esc(label)}</a></li>`;
    }).join("");
    parts.push(`${H2(L3("Похожие автомобили на аукционах", "Mașini similare la licitații", "Similar cars at auction"))}<ul class="vhSimilarV1">${items}</ul>`);
  }
  return {html:parts.join("\n"), faq};
}

module.exports = {gather, render, damageKind};
