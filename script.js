
const SEA={nj:{label:"Elizabeth, NJ",price:2400},savannah:{label:"Savannah, GA",price:2400},houston:{label:"Houston, TX",price:2600},indianapolis:{label:"Indianapolis, IN",price:2600},la:{label:"Los Angeles, CA",price:3100}};
function getDeliveryWeeks(){const port=selectedLocation?.autoPort||null;if(!port)return"6–11 недель";if(port==="la")return"9–11 недель";if(port==="houston"||port==="indianapolis")return"7–9 недель";return"6–8 недель";}

const YEAR_NOW=new Date().getFullYear();
/* Таблицы акциза/роскоши/аукционного сбора и функции по ним ЖИВУТ в calc-core.js
   (единый источник для главной, страницы лота, /api/calc и расширения). Их локальные
   копии в script.js были мёртвыми (не вызывались) и создавали риск дрейфа формул —
   удалены 30.09.2026 (аудит техдолга). Не возвращать: считать только через ApexCalc. */
const $=id=>document.getElementById(id);
/* num: конечное неотрицательное число из поля. Отрицательное → 0, Infinity/NaN → 0
   (ручной ввод -5000 давал отрицательный итог, 1e999 → $∞ в выводе; P2-2).
   Все числовые поля калькулятора — неотрицательные величины, 0 остаётся валидным. */
const num=id=>{const n=Number($(id)?.value||0);return Number.isFinite(n)?Math.max(0,n):0;};let currency="usd",selectedLocation=null,lastCalc=null,lastImportedLot=null,lotImportApiStatus="";
const KNOWN_LOTS_V119={
  "45617472":{
    auction:"iaai",
    lotNumber:"45617472",
    stockNumber:"45119856",
    year:2025,
    title:"2025 BMW 230I XDRIVE",
    fuel:"gasoline",
    vehicleType:"sedan",
    engineLiters:"2.0",
    branch:"Cleveland (OH)",
    damage:"Rear / Left Side",
    document:"SALVAGE (Ohio)",
    odometer:"10,798 mi",
    vin:"3MW33CM03S8******",
    priceNote:"IAAI не показывает текущую ставку без buyer/login доступа. Для точного итога укажите свою максимальную ставку в поле стоимости лота."
  }
};
function escapeHtml(value){return String(value??"").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]))}
function moneyUsd(v){return "$"+Math.round(v||0).toLocaleString("en-US")}function moneyMdl(v){return Math.round(v||0).toLocaleString("ru-RU")+" MDL"}function moneyEur(v){return "€"+Math.round(v||0).toLocaleString("en-US")}
/* Курс как делитель: если поле курса очищено/0/NaN — берём defaultValue поля
   (значение по умолчанию из HTML), иначе была бы $∞/$NaN в итоге (P2-1). */
function rateOf(id){const el=$(id);const v=Number(el&&el.value);if(v>0)return v;const d=Number(el&&el.defaultValue);return d>0?d:1;}
function usdToMdl(v){return v*rateOf("usdMdl")}function mdlToUsd(v){return v/rateOf("usdMdl")}function mdlToEur(v){return v/rateOf("eurMdl")}
function displayUsd(usd){if(currency==="mdl")return moneyMdl(usdToMdl(usd));if(currency==="eur")return moneyEur(usdToMdl(usd)/rateOf("eurMdl"));return moneyUsd(usd)}
function displayMdl(mdl){if(currency==="mdl")return moneyMdl(mdl);if(currency==="eur")return moneyEur(mdlToEur(mdl));return moneyUsd(mdlToUsd(mdl))}
/* Ядро расчёта живёт в calc-core.js — его же использует /api/calc и расширение Chrome.
   Здесь остаются только чтение формы и оформление вывода, чтобы формулы не расходились. */
function calculateAuctionFeeFor(price, auction, isCanada){
  return ApexCalc.auctionFeeFor(price, auction, isCanada);
}
function calculateAuctionFee(){return calculateAuctionFeeFor(num("lotPrice"), $("auction")?.value||"copart")}
function initYears(){const y=$("year");if(!y)return;y.innerHTML="";for(let year=YEAR_NOW;year>=1980;year--){let o=document.createElement("option");o.value=year;o.textContent=year;if(year===YEAR_NOW)o.selected=true;y.appendChild(o)}refreshGlassSelect(y)}
function initLiters(){const e=$("engineLiters");if(!e)return;const unit=(typeof window.i18nT==="function"?window.i18nT("л"):"л");e.innerHTML="";for(let i=1;i<=70;i++){let v=(i/10).toFixed(1),o=document.createElement("option");o.value=v;o.textContent=`${v} ${unit}`;if(v==="2.0")o.selected=true;e.appendChild(o)}refreshGlassSelect(e);
  // Единица «л» строится до готовности словаря (RO/EN грузится асинхронно) — опции <select> наблюдатель i18n не чинит.
  // Один раз перелокализуем единицу по готовности словаря, не сбрасывая выбранное значение. Для RU словарь не трогаем.
  if(!initLiters._i18nHooked && window.APEX_LANG && window.APEX_LANG !== "ru" && typeof window.__apexEnsureDict === "function"){
    initLiters._i18nHooked = true;
    window.__apexEnsureDict(() => { const el = $("engineLiters"); if(!el) return; const u = (typeof window.i18nT === "function" ? window.i18nT("л") : "л"); [...el.options].forEach(o => { o.textContent = o.value === "0" ? "—" : `${o.value} ${u}`; }); refreshGlassSelect(el); });
  }}
function normalizeAuction(v){return String(v||"").toLowerCase().replace(/\s+/g,"")}function matchesAuction(item){let a=normalizeAuction(item.auction),s=$("auction")?.value||"copart";if(s==="copart")return a.includes("copart");if(s==="iaai")return a.includes("iaai");return a.includes("manheim")||a.includes("manhei")}
function getFilteredLocations(){return (window.LOCATIONS||[]).filter(matchesAuction)}
function initLocations(){let select=$("location");if(!select)return;select.innerHTML='<option value="">Выбери локацию</option>';const locs=getFilteredLocations();locs.forEach((item,i)=>{let o=document.createElement("option");o.value=String(i);o.textContent=item.displayName||"Локация";select.appendChild(o)});if(locs.length)select.value="0";refreshGlassSelect(select);updateLocation();}
function updateLocation(){let locationEl=$("location");if(!locationEl)return;let idx=locationEl.value;selectedLocation=idx===""?null:getFilteredLocations()[Number(idx)];if(!selectedLocation){if($("portView"))$("portView").value="—";if($("landView"))$("landView").value="0";return}if($("portView"))$("portView").value=selectedLocation.portLabel||SEA[selectedLocation.autoPort]?.label||"—";if($("landView"))$("landView").value=getLandShipping().toFixed(0)}
function getLandShipping(){return ApexCalc.landShippingFor(selectedLocation, $("vehicleType")?.value||"sedan", !!($("offsite")&&$("offsite").checked))}
function getSeaShipping(){return ApexCalc.seaShippingFor($("vehicleType")?.value||"sedan", $("fuel")?.value||"gasoline", selectedLocation?.autoPort||"nj")}
function updateHybridGuard(data){
  const box = $("hybridGuard");
  if(!box) return;
  box.hidden = true;
  box.classList.remove("isPhevV125");
}

// Электро: объём двигателя не нужен (акциз считается без него) — поле «—» и заблокировано; при смене топлива возвращаем прежний объём
let evPrevLiters = "2.0";
function syncEvEngine(){
  const f = $("fuel"), e = $("engineLiters");
  if(!f || !e) return;
  const ev = f.value === "electric";
  let dash = e.querySelector('option[value="0"]');
  let changed = false;
  if(ev){
    if(!dash){
      if(e.value && e.value !== "0") evPrevLiters = e.value;
      dash = document.createElement("option"); dash.value = "0"; dash.textContent = "—";
      e.insertBefore(dash, e.firstChild); changed = true;
    }
    if(e.value !== "0"){ e.value = "0"; changed = true; }
    if(!e.disabled){ e.disabled = true; changed = true; }
  } else {
    if(dash){ const cur = e.value; dash.remove(); e.value = (cur && cur !== "0") ? cur : (evPrevLiters || "2.0"); if(!e.value) e.value = "2.0"; changed = true; }
    if(e.disabled){ e.disabled = false; changed = true; }
  }
  const mr = $("evMassRow");
  const showMass = ev && (window.ApexCalc && ApexCalc.getCustomsRules() === "2027");
  if(mr && mr.hidden !== !showMass) mr.hidden = !showMass;
  const er = e.closest(".formRow");
  if(er && er.hidden !== showMass) er.hidden = showMass;
  const mi = $("evMass");
  if(mi && showMass && window.ApexCalc && ApexCalc.defaultCurbKg) mi.placeholder = String(ApexCalc.defaultCurbKg($("vehicleType")?.value || "sedan"));
  if(!changed) return;
  refreshGlassSelect(e);
  const wrap = e.nextElementSibling;
  if(wrap && wrap.classList.contains("glassSelectV152")){
    wrap.classList.toggle("isDisabledV1", ev);
    const b = wrap.querySelector("button"); if(b) b.disabled = ev;
  }
}

function initCustomsRules(){
  const row = $("customsRulesRow");
  if(!row || !window.ApexCalc) return;
  const paint = () => {
    const cur = ApexCalc.getCustomsRules();
    row.querySelectorAll("[data-rules]").forEach(b => { const on = b.dataset.rules === cur; b.classList.toggle("isOnV1", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
    document.querySelectorAll("#customsRulesNote [data-rules-note]").forEach(n => { n.hidden = n.dataset.rulesNote !== cur; });
  };
  try{ const st = localStorage.getItem("apexCustomsRulesV1"); if(st === "2026" || st === "2027") ApexCalc.setCustomsRules(st); }catch(_){}
  paint();
  row.addEventListener("click", e => {
    const b = e.target.closest("[data-rules]"); if(!b) return;
    ApexCalc.setCustomsRules(b.dataset.rules);
    try{ localStorage.setItem("apexCustomsRulesV1", b.dataset.rules); }catch(_){}
    paint();
    markCalcTouchedV1();
    calculate();
  });
}

function closeGlassSelects(except){
  document.querySelectorAll(".glassSelectV152.isOpenV152").forEach(item => {
    if(item !== except) item.classList.remove("isOpenV152");
  });
}

function refreshGlassSelect(select){
  if(!select) return;
  let wrap = select.nextElementSibling?.classList?.contains("glassSelectV152") ? select.nextElementSibling : null;
  if(!wrap){
    select.classList.add("nativeSelectV152");
    wrap = document.createElement("div");
    wrap.className = "glassSelectV152";
    wrap.innerHTML = '<button class="glassSelectButtonV152" type="button"><span></span><b></b></button><div class="glassSelectMenuV152"></div>';
    select.insertAdjacentElement("afterend", wrap);
    wrap.querySelector("button").addEventListener("click", event => {
      event.preventDefault();
      closeGlassSelects(wrap);
      wrap.classList.toggle("isOpenV152");
      if(wrap.classList.contains("isOpenV152")){
        setTimeout(function(){
          const menu = wrap.querySelector(".glassSelectMenuV152");
          const sel = menu && menu.querySelector(".isSelectedV152");
          if(sel && menu) menu.scrollTop = sel.offsetTop - menu.clientHeight / 2 + sel.clientHeight / 2;
        }, 0);
      }
    });
    wrap.querySelector(".glassSelectMenuV152").addEventListener("click", event => {
      const item = event.target.closest("[data-value]");
      if(!item) return;
      event.preventDefault();
      select.value = item.dataset.value;
      select.dispatchEvent(new Event("change", {bubbles:true}));
      closeGlassSelects();
      refreshGlassSelect(select);
    });
    // typeahead: jump to options by typed letters (like a native select)
    let typeBuf = "", typeTimer = null;
    wrap.querySelector("button").addEventListener("keydown", event => {
      if(event.key.length !== 1 || event.altKey || event.ctrlKey || event.metaKey) return;
      const ch = event.key.toLowerCase();
      if(!/[\p{L}\p{N}]/u.test(ch)) return;
      event.preventDefault();
      clearTimeout(typeTimer);
      typeTimer = setTimeout(() => { typeBuf = ""; }, 700);
      const opts = Array.from(select.options).filter(o => o.value !== "");
      const text = o => (o.textContent || "").trim().toLowerCase();
      let next = null;
      if(typeBuf === ch){
        const matches = opts.filter(o => text(o).startsWith(ch));
        if(matches.length){ const i = matches.findIndex(o => o.value === select.value); next = matches[(i + 1) % matches.length]; }
      } else {
        typeBuf += ch;
        next = opts.find(o => text(o).startsWith(typeBuf));
        if(!next){ typeBuf = ch; next = opts.find(o => text(o).startsWith(ch)); }
      }
      if(next){
        select.value = next.value;
        select.dispatchEvent(new Event("change", {bubbles:true}));
        refreshGlassSelect(select);
        const item = wrap.querySelector('.glassSelectMenuV152 [data-value="' + (window.CSS && CSS.escape ? CSS.escape(next.value) : next.value) + '"]');
        if(item && wrap.classList.contains("isOpenV152")) item.scrollIntoView({block:"nearest"});
      }
    });
  }

  const buttonText = wrap.querySelector(".glassSelectButtonV152 span");
  const menu = wrap.querySelector(".glassSelectMenuV152");
  const options = Array.from(select.options || []);
  const signature = options.map(option => `${option.value}:${option.textContent}`).join("|");
  const selected = options.find(option => option.selected) || options[0];
  buttonText.textContent = selected ? selected.textContent : "";

  if(wrap.dataset.signature === signature){
    menu.querySelectorAll("[data-value]").forEach(item => {
      const isSel = item.dataset.value === select.value;
      item.classList.toggle("isSelectedV152", isSel);
      const mark = item.querySelector("span");
      if(mark) mark.textContent = isSel ? "✓" : "";
    });
    return;
  }

  wrap.dataset.signature = signature;
  const children = Array.from(select.children);
  if(children.some(c => c.tagName === "OPTGROUP")){
    menu.innerHTML = children.map(child => {
      if(child.tagName === "OPTGROUP"){
        const opts = Array.from(child.children).map(opt => `<button class="glassOptV152${opt.value === select.value ? " isSelectedV152" : ""}" type="button" data-value="${escapeHtml(opt.value)}"><span>${opt.value === select.value ? "✓" : ""}</span>${escapeHtml(opt.textContent)}</button>`).join("");
        return `<div class="glassOptGroupV152">${escapeHtml(child.label)}</div>${opts}`;
      }
      return `<button class="${child.value === select.value ? "isSelectedV152" : ""}" type="button" data-value="${escapeHtml(child.value)}"><span>${child.value === select.value ? "✓" : ""}</span>${escapeHtml(child.textContent)}</button>`;
    }).join("");
  } else {
    menu.innerHTML = options.map(option => `
      <button class="${option.value === select.value ? "isSelectedV152" : ""}" type="button" data-value="${escapeHtml(option.value)}">
        <span>${option.value === select.value ? "✓" : ""}</span>${escapeHtml(option.textContent)}
      </button>
    `).join("");
  }

}

function refreshGlassSelects(){
  document.querySelectorAll("select:not(#leadBudget):not(.siteHeader select)").forEach(refreshGlassSelect);
}

document.addEventListener("click", event => {
  if(!event.target.closest(".glassSelectV152")) closeGlassSelects();
});

function customsMdl(customsBaseMdl, luxuryBaseMdl, landBaseMdl){
  const type = $("vehicleType")?.value || "sedan";
  const fuel = $("fuel")?.value || "gasoline";
  const lang = window.APEX_LANG || document.documentElement.lang || "ru";

  // Числа считает calc-core.js — тот же модуль, что у /api/calc и расширения.
  // Здесь только подпись под строкой «Таможенные платежи».
  const result = ApexCalc.customsMdl(customsBaseMdl, luxuryBaseMdl, {
    vehicleType: type,
    fuel,
    engineLiters: num("engineLiters"),
    year: num("year"),
    landBaseMdl,
    curbKg: num("evMass")
  });

  // 05.10.2026: у мото НДС 27% (не 20%, как у пикап/van large) — процент берём из ответа calc-core.js.
  const vatPct = result.vatPct || 20;
  const L = {
    vat: lang === "ro" ? `TVA ${vatPct}% din valoarea vamală` : lang === "en" ? `VAT ${vatPct}% of the customs value` : `НДС ${vatPct}% от таможенной стоимости`,
    electric: lang === "ro" ? "electric: acciză 0" : lang === "en" ? "electric: excise 0" : "электро: акциз 0",
    lux: lang === "ro" ? "taxa de lux" : lang === "en" ? "luxury" : "люкс",
    cc: lang === "ru" ? "см³" : "cm³",
    from: lang === "ro" ? "din" : lang === "en" ? "of" : "от",
    kg: lang === "ru" ? "кг" : "kg",
    hybrid: lang === "ro" ? "hibrid" : lang === "en" ? "hybrid" : "гибрид",
    plug: "plug-in"
  };

  // Люкс-акциз в подпись не включаем: он показывается отдельной строкой
  // «Доп. акциз люкс», а «Таможенные платежи» — только базовый акциз/НДС.
  if(result.vat){
    return Object.assign({}, result, { text: L.vat });
  }
  if(fuel === "electric"){
    return Object.assign({}, result, { text: result.ev ? `${result.kg} ${L.kg} × ${result.rate} MDL/${L.kg}` : L.electric });
  }
  // Скидка по правилам: 2026 — гибрид −25%, plug-in −50%; 2027 — только plug-in −25%
  const discount = (result.discount && result.discount < 1) ? ` · ${fuel === "phev" ? L.plug : L.hybrid} -${Math.round((1 - result.discount) * 100)}%` : "";
  return Object.assign({}, result, {
    text: `${result.cc} ${L.cc} × ${result.rate} MDL/${L.cc}${discount}`
  });
}


function companyFeeFor(lotPrice, auctionFee = 0){
  return ApexCalc.companyFeeFor(lotPrice, auctionFee);
}

function companyFee(auctionFee = 0){
  return companyFeeFor(num("lotPrice"), auctionFee);
}

function row(name,value,detail,type="usd",badgeHtml="",tip=""){
  let shown = value === null ? L_("Уточнить") : type === "mdl" ? displayMdl(value) : displayUsd(value);
  // 22.12.2026 (Федор: «писать "не требуются", цену — только когда документы нужны»): вместо прочерка/$0, пока галочка «Экспорт-документы» не стоит
  if(name === "Экспортные документы" && !Number(value)){ const lg = window.APEX_LANG || "ru"; shown = lg === "ro" ? "nu sunt necesare" : lg === "en" ? "not required" : "не требуются"; }
  // tip — пояснение во всплывающей подсказке у значка (i) вместо строки мелким текстом под названием
  const tipHtml = tip ? ` <span class="infoTipV65 rowTipV1" tabindex="0" aria-label="${escapeHtml(tip)}">i</span>` : "";
  const muted = name === "Экспортные документы" && !Number(value) ? ' class="notReqV1"' : "";   // «не требуются» — серым, чтобы не бросалось в глаза
  return `<div class="row"><span>${escapeHtml(name)}${badgeHtml}${tipHtml}${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</span><b${muted}>${escapeHtml(shown)}</b></div>`;
}

// Разбивка по срокам оплаты (Федор 29.09.2026): лот+аукционный сбор — сразу после
// покупки лота, всё остальное (доставка, страховка, комиссия, таможня) — при получении
// авто в Кишинёве (~2 мес. спустя). Простой жирный заголовок с линией сверху/снизу —
// без карточек (Федор 29.09.2026, вечер: «верни форму как было»).
function calcSectionHeader(text, usdSum){
  // 09.11.2026: справа в заголовке — подытог группы в выбранной валюте
  return `<div class="breakdownSecV1"><span>${escapeHtml(text)}</span>${usdSum > 0 ? `<b>${escapeHtml(displayUsd(usdSum))}</b>` : ""}</div>`;
}
function usdRowsSum(rows){ return rows.reduce((s, r) => s + (r[3] === "mdl" ? 0 : (Number(r[1]) || 0)), 0); }

function numberFromText(value){
  const number = String(value || "").replace(/[^\d.]/g, "");
  return Number(number) || 0;
}

// i18n советчика ставки / статуса импорта лота. Динамический текст инжектится
// из JS, поэтому i18n.js-обсервер его не ловит — переводим тут, по паттерну файла
// (window.APEX_LANG). {n}/{v}/{list} — плейсхолдеры. Русский = исходник (ключ).
const AI_ADVICE_I18N = {
  "оценить геометрию, безопасность и стоимость ремонта":{ro:"evaluează geometria, siguranța și costul reparației",en:"assess frame geometry, safety and repair cost"},
  "оценить стоимость кузовного ремонта по фото":{ro:"estimează costul reparației caroseriei după poze",en:"estimate body repair cost from photos"},
  "сильный риск по повреждениям":{ro:"risc mare din cauza daunelor",en:"high damage risk"},
  "проверить фото, историю и стоимость восстановления до ставки":{ro:"verifică pozele, istoricul și costul restaurării înainte de licitare",en:"check photos, history and restoration cost before bidding"},
  "документы требуют доп. оформления":{ro:"actele necesită formalități suplimentare",en:"title needs extra paperwork"},
  "учесть экспортные документы и срок оформления":{ro:"ține cont de actele de export și termenul de perfectare",en:"account for export documents and processing time"},
  "есть кузовные повреждения":{ro:"există daune de caroserie",en:"has body damage"},
  "растаможка выгоднее обычного гибрида":{ro:"vămuirea e mai avantajoasă decât la un hibrid obișnuit",en:"customs cheaper than a regular hybrid"},
  "электро":{ro:"electric",en:"electric"},
  "нулевая таможня по акцизу":{ro:"acciză vamală zero",en:"zero excise at customs"},
  "электро без Run & Drive":{ro:"electric fără Run & Drive",en:"electric without Run & Drive"},
  "проверить батарею, зарядную часть и статус запуска":{ro:"verifică bateria, sistemul de încărcare și starea de pornire",en:"check battery, charging system and start status"},
  "риск двигателя / запуска":{ro:"risc motor / pornire",en:"engine / start risk"},
  "проверить запуск, двигатель и ходовую часть до ставки":{ro:"verifică pornirea, motorul și suspensia înainte de licitare",en:"check start, engine and suspension before bidding"},
  "большой пробег":{ro:"rulaj mare",en:"high mileage"},
  "проверить обслуживание и износ ходовой":{ro:"verifică istoricul de service și uzura suspensiei",en:"check service history and suspension wear"},
  "итог близко к ACV":{ro:"totalul e aproape de ACV",en:"total close to ACV"},
  "экономия может быть слабой после ремонта":{ro:"economia poate fi slabă după reparație",en:"savings may be weak after repair"},
  "ставка уже высокая":{ro:"licitația e deja mare",en:"bid is already high"},
  "дальше играть осторожно":{ro:"continuă cu prudență",en:"proceed with caution"},
  "Играть только после проверки":{ro:"Licitează doar după verificare",en:"Bid only after inspection"},
  "Можно рассматривать осторожно":{ro:"Se poate lua în calcul cu prudență",en:"Consider with caution"},
  "Хороший кандидат для проверки":{ro:"Candidat bun pentru verificare",en:"Good candidate to check"},
  "ориентир: текущий итог около {n}% от ACV":{ro:"reper: totalul curent ~{n}% din ACV",en:"reference: current total ~{n}% of ACV"},
  "Лимит ставки: после проверки рынка и ремонта":{ro:"Limita licitației: după verificarea pieței și reparației",en:"Bid limit: after checking market and repair"},
  "Оценка лота":{ro:"Evaluarea lotului",en:"Lot score"},
  "текущая ставка: {v}":{ro:"licitația curentă: {v}",en:"current bid: {v}"},
  "текущая ставка не указана":{ro:"licitația curentă nu e indicată",en:"current bid not specified"},
  "Заполните рынок Молдовы и ремонт, чтобы увидеть диапазон разумной ставки.":{ro:"Completează piața Moldovei și reparația ca să vezi intervalul rezonabil al licitației.",en:"Fill in the Moldova market and repair to see a reasonable bid range."},
  "Выгода слабая":{ro:"Beneficiu slab",en:"Weak upside"},
  "Лот имеет смысл торговать":{ro:"Merită să licitezi lotul",en:"Worth bidding on"},
  "Разумный диапазон ставки:":{ro:"Interval rezonabil al licitației:",en:"Reasonable bid range:"},
  "Итог после ремонта при текущей ставке:":{ro:"Total după reparație la licitația curentă:",en:"Total after repair at current bid:"},
  "Потенциальная экономия к рынку:":{ro:"Economie potențială față de piață:",en:"Potential savings vs market:"},
  "Лот выглядит интересным":{ro:"Lotul pare interesant",en:"Lot looks interesting"},
  "Нужна история похожих продаж":{ro:"E nevoie de istoricul vânzărilor similare",en:"Needs similar-sales history"},
  "AI оценка":{ro:"Evaluare AI",en:"AI assessment"},
  "AI диапазон ставки:":{ro:"Interval AI al licitației:",en:"AI bid range:"},
  "Рынок Молдовы:":{ro:"Piața Moldovei:",en:"Moldova market:"},
  "Ориентир ремонта:":{ro:"Reper reparație:",en:"Repair estimate:"},
  "Потенциальная экономия:":{ro:"Economie potențială:",en:"Potential savings:"},
  "Похожие продажи:":{ro:"Vânzări similare:",en:"Similar sales:"},
  "лот":{ro:"lot",en:"lot"},
  "Похожих проданных лотов пока недостаточно для уверенной ставки.":{ro:"Încă nu sunt destule loturi vândute similare pentru o licitație sigură.",en:"Not enough similar sold lots yet for a confident bid."},
  "Источник":{ro:"Sursă",en:"Source"},
  "AI-режим включится после подключения OPENAI_API_KEY.":{ro:"Modul AI se activează după conectarea OPENAI_API_KEY.",en:"AI mode turns on after OPENAI_API_KEY is connected."},
  "AI считает...":{ro:"AI calculează...",en:"AI is calculating..."},
  "AI анализирует лот, расчет, рынок и ремонт...":{ro:"AI analizează lotul, calculul, piața și reparația...",en:"AI is analyzing the lot, calculation, market and repair..."},
  "AI-рекомендация сейчас недоступна.":{ro:"Recomandarea AI nu e disponibilă acum.",en:"AI recommendation is unavailable right now."},
  "AI оценить ставку":{ro:"AI — evaluează licitația",en:"AI: evaluate bid"},
  "аукцион":{ro:"licitație",en:"auction"},
  "Аукцион: {v}":{ro:"Licitație: {v}",en:"Auction: {v}"},
  "Лот: {v}":{ro:"Lot: {v}",en:"Lot: {v}"},
  "Ищем VIN на аукционах…":{ro:"Căutăm VIN-ul la licitații…",en:"Looking up the VIN at auctions…"},
  "Ищем лот на аукционах…":{ro:"Căutăm lotul la licitații…",en:"Looking up the lot at auctions…"},
  "Лот не найден":{ro:"Lotul nu a fost găsit",en:"Lot not found"},
  "Такого лота нет на Copart и IAAI, либо аукцион ещё не отдал данные. Проверьте номер (можно с названием площадки: «Copart 61420506») или введите данные вручную.":{ro:"Acest lot nu există pe Copart și IAAI sau licitația nu a returnat încă datele. Verificați numărul (puteți adăuga platforma: „Copart 61420506”) sau introduceți datele manual.",en:"This lot is not on Copart or IAAI, or the auction has not returned data yet. Check the number (you can add the auction name: \"Copart 61420506\") or enter the details manually."},
  "Не удалось получить данные. Попробуйте ещё раз или введите данные вручную.":{ro:"Nu am putut obține datele. Încercați din nou sau introduceți datele manual.",en:"Could not get the data. Try again or enter the details manually."},
  "VIN не найден":{ro:"VIN-ul nu a fost găsit",en:"VIN not found"},
  "Этого VIN нет на Copart и IAAI, либо аукцион ещё не отдал данные. Проверьте номер или введите данные вручную.":{ro:"Acest VIN nu este pe Copart și IAAI sau licitația nu a returnat încă datele. Verificați numărul sau introduceți datele manual.",en:"This VIN is not on Copart or IAAI, or the auction has not returned data yet. Check the number or enter the details manually."},
  "Не удалось получить данные по VIN. Попробуйте ещё раз или введите данные вручную.":{ro:"Nu am putut obține datele după VIN. Încercați din nou sau introduceți datele manual.",en:"Could not get data for this VIN. Try again or enter the details manually."},
  "Продан: {v}":{ro:"Vândut: {v}",en:"Sold: {v}"},
  "Ставка: {v}":{ro:"Ofertă: {v}",en:"Bid: {v}"},
  "Выкуп: {v}":{ro:"Cumpără acum: {v}",en:"Buy now: {v}"},
  "Локацию аукциона проверьте вручную.":{ro:"Verificați manual locația licitației.",en:"Check the auction location manually."},
  "Торги прошли, ставка ждёт утверждения продавцом — расчёт сделан по ней. Итог может измениться.":{ro:"Licitația s-a încheiat, oferta așteaptă aprobarea vânzătorului — calculul folosește această ofertă. Totalul se poate schimba.",en:"The auction is over and the bid awaits the seller's approval — the estimate uses it. The total may change."},
  "На утверждении: {v}":{ro:"În așteptare: {v}",en:"On approval: {v}"},
  "Итого под ключ":{ro:"Total la cheie",en:"Turnkey total"},
  "К расчёту":{ro:"La calcul",en:"View estimate"},
  "Двигатель: {v} л":{ro:"Motor: {v} l",en:"Engine: {v} l"},
  "Топливо: {v}":{ro:"Combustibil: {v}",en:"Fuel: {v}"},
  "Расчёт сделан по цене, за которую лот был продан на прошлых торгах. Для нового лота укажите свою ставку.":{ro:"Calculul folosește prețul la care lotul a fost vândut la licitația anterioară. Pentru un lot nou, introduceți oferta dvs.",en:"The estimate uses the price this lot sold for at the last auction. For a new lot, enter your own bid."},
  "Расчёт сделан по текущей цене лота. Проверьте ставку перед торгами.":{ro:"Calculul folosește prețul curent al lotului. Verificați oferta înainte de licitație.",en:"The estimate uses the lot's current price. Check the bid before the auction."},
  "Ставки по лоту пока нет — введите свою ставку в поле «Стоимость лота».":{ro:"Nu există încă nicio ofertă — introduceți oferta dvs. în câmpul „Costul lotului”.",en:"No bid on this lot yet — enter your own bid in the \"Lot price\" field."},
  "Канадский лот: выбран режим «Канада». Укажите ставку в CAD и проверьте локацию.":{ro:"Lot din Canada: este selectat modul „Canada”. Introduceți oferta în CAD și verificați locația.",en:"Canadian lot: \"Canada\" mode selected. Enter the bid in CAD and check the location."},
  "год":{ro:"anul",en:"year"},
  "топливо":{ro:"combustibil",en:"fuel"},
  "тип кузова":{ro:"tip caroserie",en:"body type"},
  "объем двигателя":{ro:"capacitatea motorului",en:"engine size"},
  "локация аукциона":{ro:"locația licitației",en:"auction location"},
  "Дата торгов: {v}":{ro:"Data licitației: {v}",en:"Auction date: {v}"},
  "Повреждения: {v}":{ro:"Daune: {v}",en:"Damage: {v}"},
  "Экспортные документы: +$400":{ro:"Acte de export: +$400",en:"Export documents: +$400"},
  "текущая цена / ставка":{ro:"prețul / licitația curentă",en:"current price / bid"},
  "Ссылка распознана, данные лота закрыты":{ro:"Link recunoscut, datele lotului sunt închise",en:"Link recognized, lot data is hidden"},
  "Лот распознан частично":{ro:"Lot recunoscut parțial",en:"Lot partially recognized"},
  "Мы нашли ссылку на лот, но часть данных нужно уточнить вручную. Заполните ставку, год, двигатель, топливо и локацию или отправьте лот нам на проверку.":{ro:"Am găsit linkul lotului, dar o parte din date trebuie precizate manual. Completează licitația, anul, motorul, combustibilul și locația sau trimite-ne lotul la verificare.",en:"We found the lot link, but some data needs manual input. Fill in the bid, year, engine, fuel and location, or send the lot to us for review."},
  "Отправить лот на проверку":{ro:"Trimite lotul la verificare",en:"Send lot for review"},
  "Для точного расчета проверьте: {list}.":{ro:"Pentru un calcul exact verifică: {list}.",en:"For an accurate estimate check: {list}."},
  "Данных достаточно для предварительного расчета.":{ro:"Datele sunt suficiente pentru un calcul preliminar.",en:"Enough data for a preliminary estimate."}
};
function aiT(s, vars){
  const lng = window.APEX_LANG || document.documentElement.lang || "ru";
  let out = s;
  if(lng !== "ru"){ const e = AI_ADVICE_I18N[s]; if(e && e[lng]) out = e[lng]; }
  if(vars) for(const k in vars) out = out.replace("{"+k+"}", vars[k]);
  return out;
}

// Хелпер советчика: тег риска по совпадению регулярки. Был удалён при i18n-
// рефакторинге (7e98bb6), а вызовы остались → ReferenceError ронял calculate()
// ДО присвоения lastCalc → «Скопировать расчёт» отдавал базовый расчёт.
function riskTag(text, pattern, label, points, advice){
  return pattern.test(text) ? {label, points, advice} : null;
}

function buildSmartLotAdvice(totalUsd){
  const data = lastImportedLot;
  if(!data?.original) return null;

  const text = [
    data.title,
    data.damage,
    data.document,
    data.condition,
    data.seller,
    data.fuel,
    data.vehicleType
  ].filter(Boolean).join(" ").toLowerCase();

  const odometer = numberFromText(data.odometer);
  const acv = Number(data.actualCashValue || 0);
  const currentBid = Number(data.currentBid || num("lotPrice") || 0);
  const isElectric = data.fuel === "electric" || (!data.fuel && /\belectric\b|электро|tesla|model\s+[3syx]/i.test(text) && !/\bgas\b/i.test(text));
  const isPhev = data.fuel === "phev" || /phev|plug/i.test(text);
  const isRunDrive = /run\s*&?\s*drive|run and drive|starts|завод/i.test(text);
  const hasAirbagOrPyro = /airbag|airbags|deployed|restraint|srs|pyro|пиропатрон|подуш/i.test(text);
  const hasKeyIssue = /keys?\s*(missing|not available|no)|without keys?|key missing|no key|ключ/i.test(text);
  const hasMechanical = /mechanical|engine damage|motor damage|transmission/i.test(text);
  const hasWater = /water|flood/i.test(text);
  const hasHeavyFront = /front end|front[-\s]?end|all over/i.test(text) && /frame|structural|mechanical/i.test(text);
  const exportDocsRequired = needsExportDocuments(data);
  const damageAdvice = hasHeavyFront
    ? "оценить геометрию, безопасность и стоимость ремонта"
    : "оценить стоимость кузовного ремонта по фото";
  const risks = [
    riskTag(text, /water|flood|biohazard|burn|fire|missing|stripped|rollover/i, "сильный риск по повреждениям", 35, "проверить фото, историю и стоимость восстановления до ставки"),
    exportDocsRequired ? {label:"документы требуют доп. оформления", points:18, advice:"учесть экспортные документы и срок оформления"} : null,
    riskTag(text, /front end|side|rear|left|right/i, "есть кузовные повреждения", 10, damageAdvice),
    isPhev ? {label:"Plug-in Hybrid", points:-8, advice:"растаможка выгоднее обычного гибрида"} : null,
    isElectric ? {label:"электро", points:-10, advice:"нулевая таможня по акцизу"} : null
  ].filter(Boolean);

  if(isElectric && !isRunDrive && !hasAirbagOrPyro && !hasKeyIssue){
    risks.push({label:"электро без Run & Drive", points:24, advice:"проверить батарею, зарядную часть и статус запуска"});
  }

  if(hasMechanical || hasWater || hasHeavyFront){
    risks.push({label:"риск двигателя / запуска", points:22, advice:"проверить запуск, двигатель и ходовую часть до ставки"});
  }

  if(odometer > 120000) risks.push({label:"большой пробег", points:14, advice:"проверить обслуживание и износ ходовой"});
  if(acv && totalUsd > acv * 0.92) risks.push({label:"итог близко к ACV", points:16, advice:"экономия может быть слабой после ремонта"});
  if(acv && currentBid > acv * 0.55) risks.push({label:"ставка уже высокая", points:18, advice:"дальше играть осторожно"});

  let score = 58 - risks.reduce((sum, item) => sum + item.points, 0);
  if(acv && totalUsd < acv * 0.72) score += 10;
  if(data.vin) score += 4;
  if(data.currentBid) score += 4;
  score = Math.max(5, Math.min(92, Math.round(score)));

  const seriousRisk = risks.some(item => item.points >= 30);
  const verdict = seriousRisk || score < 38
    ? "Играть только после проверки"
    : score < 58
      ? "Можно рассматривать осторожно"
      : "Хороший кандидат для проверки";

  const tone = seriousRisk || score < 38 ? "risk" : score < 58 ? "watch" : "good";
  const reasons = risks
    .sort((a,b) => b.points - a.points)
    .slice(0, 3)
    .map(item => item.advice);

  if(acv && totalUsd){
    const ratio = Math.round(totalUsd / acv * 100);
    reasons.unshift(aiT("ориентир: текущий итог около {n}% от ACV", {n:ratio}));
  }

  return {
    verdict,
    tone,
    score,
    acv,
    currentBid,
    reasons: [...new Set(reasons)].slice(0, 4)
  };
}

function renderSmartLotAdvice(totalUsd){
  const box = $("smartLotAdvice");
  if(!box) return null;
  const advice = buildSmartLotAdvice(totalUsd);
  if(!advice){
    box.hidden = true;
    box.innerHTML = "";
    return null;
  }

  box.hidden = false;
  box.className = `smartLotAdviceV129 calcWideAdviceV146 is-${advice.tone}`;
  const bidLine = aiT("Лимит ставки: после проверки рынка и ремонта");
  const acvLine = advice.acv ? ` · ACV: ${moneyUsd(advice.acv)}` : "";
  const currentLine = advice.currentBid ? aiT("текущая ставка: {v}", {v:moneyUsd(advice.currentBid)}) : aiT("текущая ставка не указана");
  box.innerHTML = `
    <div class="smartHeadV129">
      <span>${escapeHtml(aiT("Оценка лота"))}</span>
      <b>${escapeHtml(advice.score)}/100</b>
    </div>
    <strong>${escapeHtml(aiT(advice.verdict))}</strong>
    <p>${escapeHtml(`${bidLine}${acvLine} · ${currentLine}`)}</p>
    <ul>
      ${advice.reasons.map(reason => `<li>${escapeHtml(aiT(reason))}</li>`).join("")}
    </ul>
  `;
  return advice;
}

function estimateTotalUsdForBid(bid){
  const auction = $("auction")?.value || "copart";
  const afd = calculateAuctionFeeFor(Number(bid || 0), auction);
  const auctionFee = afd.total;
  const land = getLandShipping();
  const sea = getSeaShipping();
  const exportDocs = $("exportDocs")?.checked ? 400 : 0;
  const insurance = $("insurance")?.checked ? ApexCalc.insuranceFor(Number(bid || 0), auctionFee) : 0;
  const company = companyFeeFor(Number(bid || 0), auctionFee);
  const payMdl = ($("paymentFee") ? $("paymentFee").checked : true);
  const paymentFee = payMdl ? ApexCalc.paymentFeeFor(Number(bid || 0), auctionFee) : 0;
  const brokerUtilMdl = payMdl ? 2000 : 0;
  const customsBaseMdl = usdToMdl(Number(bid || 0) + auctionFee + sea);
  const landBaseMdl = usdToMdl(Number(bid || 0) + auctionFee + land);
  const customs = customsMdl(customsBaseMdl, customsBaseMdl, landBaseMdl);
  const totalUsdPart = Number(bid || 0) + auctionFee + land + sea + exportDocs + insurance + company + paymentFee;
  return mdlToUsd(usdToMdl(totalUsdPart) + customs.total + brokerUtilMdl);
}

function bidForTargetTotal(targetTotal){
  const target = Number(targetTotal || 0);
  if(target <= 0) return 0;
  let low = 0;
  let high = 150000;
  for(let i=0;i<30;i++){
    const mid = (low + high) / 2;
    if(estimateTotalUsdForBid(mid) <= target) low = mid;
    else high = mid;
  }
  return Math.max(0, Math.floor(low / 100) * 100);
}

function renderBidAdvisor(totalUsd){
  const box = $("bidAdvisorResult");
  if(!box) return null;

  const marketMin = num("marketMin");
  const marketMax = num("marketMax");
  const repairMin = num("repairMin");
  const repairMax = num("repairMax");
  const targetSavings = num("targetSavings") || 0;
  const currentBid = num("lotPrice");

  if(!marketMin || !marketMax || !repairMin || !repairMax){
    box.className = "bidAdvisorResultV138 is-empty";
    box.innerHTML = escapeHtml(aiT("Заполните рынок Молдовы и ремонт, чтобы увидеть диапазон разумной ставки."));
    return null;
  }

  const conservativeTarget = marketMin - repairMax - targetSavings;
  const optimisticTarget = marketMax - repairMin - targetSavings;
  const bidLow = bidForTargetTotal(conservativeTarget);
  const bidHigh = bidForTargetTotal(optimisticTarget);
  const afterRepairLow = totalUsd + repairMin;
  const afterRepairHigh = totalUsd + repairMax;
  const savingLow = marketMin - afterRepairHigh;
  const savingHigh = marketMax - afterRepairLow;
  const isGood = currentBid <= bidHigh && savingLow >= targetSavings * .55;
  const isWeak = currentBid > bidHigh || savingHigh < targetSavings;
  const verdict = isWeak
    ? "Выгода слабая"
    : isGood
      ? "Лот имеет смысл торговать"
      : "Можно рассматривать осторожно";

  box.className = `bidAdvisorResultV138 ${isWeak ? "is-risk" : isGood ? "is-good" : "is-watch"}`;
  box.innerHTML = `
    <strong>${escapeHtml(aiT(verdict))}</strong>
    <p>${escapeHtml(aiT("Разумный диапазон ставки:"))} <b>${escapeHtml(moneyUsd(bidLow))}–${escapeHtml(moneyUsd(Math.max(bidLow, bidHigh)))}</b></p>
    <p>${escapeHtml(aiT("Итог после ремонта при текущей ставке:"))} ${escapeHtml(moneyUsd(afterRepairLow))}–${escapeHtml(moneyUsd(afterRepairHigh))}</p>
    <p>${escapeHtml(aiT("Потенциальная экономия к рынку:"))} ${escapeHtml(moneyUsd(savingLow))}–${escapeHtml(moneyUsd(savingHigh))}</p>
  `;

  return {verdict, bidLow, bidHigh:Math.max(bidLow,bidHigh), afterRepairLow, afterRepairHigh, savingLow, savingHigh};
}

function renderAiBidAdvice(advice, mode){
  const box = $("bidAdvisorResult");
  if(!box || !advice) return;
  const tone = advice.confidence === "high" ? "is-good" : advice.confidence === "medium" ? "is-watch" : "is-risk";
  const normalizedVerdict = ["low","medium","high"].includes(String(advice.verdict || "").toLowerCase())
    ? (advice.confidence === "high" ? "Лот выглядит интересным" : advice.confidence === "medium" ? "Можно рассматривать осторожно" : "Нужна история похожих продаж")
    : (advice.verdict || "AI оценка");
  const bidText = advice.bidMin && advice.bidMax
    ? `<p>${escapeHtml(aiT("AI диапазон ставки:"))} <b>${escapeHtml(moneyUsd(advice.bidMin))}–${escapeHtml(moneyUsd(advice.bidMax))}</b></p>`
    : "";
  const marketText = advice.marketMin && advice.marketMax
    ? `<p>${escapeHtml(aiT("Рынок Молдовы:"))} ${escapeHtml(moneyUsd(advice.marketMin))}–${escapeHtml(moneyUsd(advice.marketMax))}</p>`
    : "";
  const repairText = advice.repairMin && advice.repairMax
    ? `<p>${escapeHtml(aiT("Ориентир ремонта:"))} ${escapeHtml(moneyUsd(advice.repairMin))}–${escapeHtml(moneyUsd(advice.repairMax))}</p>`
    : "";
  const savingsText = Number.isFinite(Number(advice.savingsMin)) && Number.isFinite(Number(advice.savingsMax))
    ? `<p>${escapeHtml(aiT("Потенциальная экономия:"))} ${escapeHtml(moneyUsd(advice.savingsMin))}–${escapeHtml(moneyUsd(advice.savingsMax))}</p>`
    : "";
  const soldCompsText = (advice.soldComps || []).length
    ? `<p>${escapeHtml(aiT("Похожие продажи:"))} ${(advice.soldComps || []).slice(0, 3).map(comp => `${escapeHtml(comp.title || aiT("лот"))} ${escapeHtml(moneyUsd(comp.salePrice || 0))}`).join(" · ")}</p>`
    : `<p class="aiWarningsV139">${escapeHtml(aiT("Похожих проданных лотов пока недостаточно для уверенной ставки."))}</p>`;
  box.className = `bidAdvisorResultV138 ${tone}`;
  box.innerHTML = `
    <strong>${escapeHtml(aiT(normalizedVerdict))}</strong>
    <p>${escapeHtml(advice.summary || "")}</p>
    ${soldCompsText}
    ${marketText}
    ${bidText}
    ${repairText}
    ${savingsText}
    ${(advice.reasons || []).length ? `<ul>${advice.reasons.slice(0, 4).map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
    ${(advice.warnings || []).length ? `<p class="aiWarningsV139">${escapeHtml(advice.warnings.slice(0, 2).join(" · "))}</p>` : ""}
    ${(advice.sources || []).length ? `<div class="aiSourcesV139">${advice.sources.slice(0, 3).map(source => `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener">${escapeHtml(source.title || aiT("Источник"))}</a>`).join("")}</div>` : ""}
    ${mode === "fallback" ? `<p class="aiWarningsV139">${escapeHtml(aiT("AI-режим включится после подключения OPENAI_API_KEY."))}</p>` : ""}
  `;
}

function collectAiBidPayload(){
  if(!lastCalc) calculate();
  const lot = lastImportedLot || {};
  return {
    lot,
    calculation:{
      totalUsd:lastCalc?.totalUsd || 0,
      lotPrice:num("lotPrice"),
      auction:$("auction")?.value || "",
      route:lastCalc?.route || "",
      rows:(lastCalc?.rows || []).map(row => ({name:row[0], value:row[1] == null ? 0 : row[1], detail:row[2], currency:row[3]}))
    },
    market:{
      marketMin:num("marketMin"),
      marketMax:num("marketMax"),
      repairMin:num("repairMin"),
      repairMax:num("repairMax"),
      targetSavings:num("targetSavings")
    },
    form:{
      fuel:$("fuel")?.value || "",
      vehicleType:$("vehicleType")?.value || "",
      engineLiters:$("engineLiters")?.value || "",
      year:$("year")?.value || "",
      exportDocs:Boolean($("exportDocs")?.checked),
      insurance:Boolean($("insurance")?.checked),
      paymentFee:$("paymentFee") ? Boolean($("paymentFee").checked) : true
    }
  };
}

async function requestAiBidAdvice(){
  const button = $("aiBidBtn");
  const box = $("bidAdvisorResult");
  if(button) button.disabled = true;
  if(button) button.textContent = aiT("AI считает...");
  if(box){
    box.className = "bidAdvisorResultV138 is-watch";
    box.innerHTML = escapeHtml(aiT("AI анализирует лот, расчет, рынок и ремонт..."));
  }
  try{
    const response = await fetch("/api/bid-advice", {
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(collectAiBidPayload())
    });
    const data = await response.json();
    if(!response.ok || !data.ok) throw new Error(data.details || data.error || "AI advice failed");
    renderAiBidAdvice(data.advice, data.mode);
  }catch(error){
    if(box){
      box.className = "bidAdvisorResultV138 is-risk";
      box.innerHTML = `${escapeHtml(aiT("AI-рекомендация сейчас недоступна."))}${error?.message ? ` ${escapeHtml(error.message)}` : ""}`;
    }
  }finally{
    if(button) button.disabled = false;
    if(button) button.textContent = aiT("AI оценить ставку");
  }
}

function lotImportText(value){
  return decodeURIComponent(String(value || ""))
    .replace(/https?:\/\//ig, " ")
    .replace(/[/?#=&_.+~%-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectAuctionFromLink(value){
  const text = String(value || "").toLowerCase();
  if(text.includes("copart.")) return "copart";
  if(text.includes("iaai.") || text.includes("ca.iaai.")) return "iaai";
  if(text.includes("manheim.")) return "manheim";
  return "";
}

function detectLotNumber(value){
  const text = String(value || "");
  const explicit = text.match(/(?:lot(?:number|no)?|stock|item|vehicleid|vehicleid=|auctionid|id)[^\d]{0,12}(\d{6,12})/i);
  if(explicit) return explicit[1];
  const candidates = text.match(/\b\d{7,12}\b/g) || [];
  return candidates[0] || "";
}

function detectVin(value){
  const match = String(value || "").toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/);
  return match ? match[0] : "";
}

function detectYearFromText(value){
  const current = YEAR_NOW + 1;
  const years = String(value || "").match(/\b(19[8-9]\d|20[0-3]\d)\b/g) || [];
  return years.map(Number).find(year => year >= 1980 && year <= current) || 0;
}

function detectEngineLitersFromText(value){
  const text = String(value || "").toLowerCase();
  const match = text.match(/\b([1-6](?:[.,]\d)?)\s*l\b/i);
  if(match) return match[1].replace(",", ".");
  if(/\bs\s*550\b|\bs-550\b|\bs550\b/.test(text)) return "4.7";
  if(/\bs\s*580\b|\bs-580\b|\bs580\b/.test(text)) return "4.0";
  if(/\bs\s*63\b|\bs-63\b|\bs63\b/.test(text)) return "4.0";
  if(/\bs\s*65\b|\bs-65\b|\bs65\b/.test(text)) return "6.0";
  return "";
}

function mergeLotData(base, ...sources){
  const merged = {...(base || {})};
  sources.forEach(source => {
    Object.entries(source || {}).forEach(([key, value]) => {
      const empty = value === "" || value === null || value === undefined || value === 0;
      if(!empty) merged[key] = value;
    });
  });
  return merged;
}

function detectFuelFromText(value){
  const text = String(value || "").toLowerCase();
  const hasGas = /\bgas\b|\bgasoline\b/i.test(text);
  const hasCylinders = /\b[2-9]\s*cyl/i.test(text);
  const hasHybridMark = /hybrid|гибрид|hev/i.test(text);
  const hasElectricMark = /electric|электро|ev\b|tesla|leaf|ioniq|id4|id\.4|model\s+[3syx]/i.test(text);
  // Pure electric: electric keyword with no ICE signals (no gas, no cylinders, no "hybrid" in name)
  if(hasElectricMark && !hasGas && !hasCylinders && !hasHybridMark) return "electric";
  if(/plug\s*in|plug-in|phev|prius\s+prime|плагин/i.test(text)) return "phev";
  if(/\bbmw\b/i.test(text) && /\b(225e|230e|330e|530e|545e|745e|x1\s*25e|x2\s*25e|x3\s*30e|x5\s*(40e|45e|50e))\b/i.test(text)) return "phev";
  if(/\baudi\b/i.test(text) && /\b(e-tron|tfsi\s*e|q5\s*e|q7\s*e|a6\s*e|a7\s*e|a8\s*e)\b/i.test(text)) return "phev";
  if(/\bmercedes(?:-benz)?\b/i.test(text) && /\b(350e|450e|580e|gle\s*550e|glc\s*350e|c\s*350e|s\s*580e|e\s*350e)\b/i.test(text)) return "phev";
  if(/\bvolvo\b/i.test(text) && /\b(t8|recharge)\b/i.test(text)) return "phev";
  if(hasHybridMark && /\b(bmw|audi|mercedes|mercedes-benz|volvo)\b/i.test(text)) return "phev";
  if(hasHybridMark) return "hybrid";
  // "electric and gas" without hybrid marker → hybrid (has combustion engine)
  if(hasElectricMark && (hasGas || hasCylinders)) return "hybrid";
  if(/diesel|дизель|tdi|cdi|crdi/i.test(text)) return "diesel";
  return "";
}

function detectVehicleTypeFromText(value){
  const text = String(value || "").toLowerCase();
  if(/motorcycle|moto|мото|harley|yamaha|kawasaki|honda-cbr/i.test(text)) return "moto";
  if(/\batv\b|quad|квадро/i.test(text)) return "atv";
  if(/pickup|pick-up|truck|f-150|f150|silverado|ram-1500|tundra|tacoma|пикап/i.test(text)) return "pickup";
  if(/suv|x5|x6|gle|gls|q7|q8|range\s*rover|land\s*cruiser|4runner|expedition|suburban|tahoe|внедорож/i.test(text)) return "suv";
  if(/crossover|model\s*y|model-y|cr\s*v|cr-v|rav\s*4|rav4|cx\s*5|cx-5|x3|x4|q5|glc|macan|tiguan|crosstrek|кроссов/i.test(text)) return "crossover";
  return "";
}

const US_STATE_ABBR = {alabama:"al",alaska:"ak",arizona:"az",arkansas:"ar",california:"ca",colorado:"co",connecticut:"ct",delaware:"de",florida:"fl",georgia:"ga",hawaii:"hi",idaho:"id",illinois:"il",indiana:"in",iowa:"ia",kansas:"ks",kentucky:"ky",louisiana:"la",maine:"me",maryland:"md",massachusetts:"ma",michigan:"mi",minnesota:"mn",mississippi:"ms",missouri:"mo",montana:"mt",nebraska:"ne",nevada:"nv","new hampshire":"nh","new jersey":"nj","new mexico":"nm","new york":"ny","north carolina":"nc","north dakota":"nd",ohio:"oh",oklahoma:"ok",oregon:"or",pennsylvania:"pa","rhode island":"ri","south carolina":"sc","south dakota":"sd",tennessee:"tn",texas:"tx",utah:"ut",vermont:"vt",virginia:"va",washington:"wa","west virginia":"wv",wisconsin:"wi",wyoming:"wy"};

function detectLocationFromText(value){
  const normalizePlace = (value) => String(value || "")
    .toLowerCase()
    .replace(/\b\d{5}\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Источник тоже нормализуем (пунктуация ломала матчи типа «salem, new hampshire»),
  // а полные названия штатов дублируем аббревиатурой — база хранит «NH», а не «New Hampshire»
  let source = normalizePlace(lotImportText(value));
  for(const [full, abbr] of Object.entries(US_STATE_ABBR)){
    if(source.includes(full)) source += ` ${abbr}`;
  }
  const locations = getFilteredLocations();
  const sourceWords = new Set(source.split(" ").filter(Boolean));

  let best = null;
  let bestScore = 0;

  locations.forEach(item => {
    const city = String(item.city || "").toLowerCase();
    const state = String(item.state || "").toLowerCase();
    const zip = String(item.zip || "").toLowerCase();
    const locationName = normalizePlace(item.location);
    const displayName = normalizePlace(String(item.displayName || "").split("→")[0]);
    const cityName = normalizePlace(city);
    const stateName = normalizePlace(state);

    let score = 0;
    if(locationName && source.includes(locationName)) score += 120;
    if(displayName && source.includes(displayName)) score += 100;
    if(zip && sourceWords.has(zip)) score += 80;
    if(cityName && stateName && source.includes(`${cityName} ${stateName}`)) score += 55;
    // Город и штат присутствуют, но не подряд («salem new hampshire nh»)
    if(cityName && stateName && source.includes(cityName) && sourceWords.has(stateName)) score += 50;
    if(locationName && stateName && locationName.split(" ").some(word => word.length > 3 && sourceWords.has(word)) && sourceWords.has(stateName)) score += 45;
    if(cityName && cityName.length > 4 && sourceWords.has(cityName)) score += 8;

    if(score > bestScore){
      best = item;
      bestScore = score;
    }
  });

  if(bestScore >= 25) return best;
  // Штат в данных лота бывает неверным (фид ставит штат тайтла): если город встречается у ОДНОЙ площадки — берём её
  const byCity = locations.filter(item => { const c = normalizePlace(item.city || ""); return c.length > 4 && (" " + source + " ").includes(" " + c + " "); });
  return byCity.length === 1 ? byCity[0] : null;
}

function selectLocationByItem(item){
  if(!item || !$("location")) return false;
  const locations = getFilteredLocations();
  const index = locations.indexOf(item);
  if(index < 0) return false;
  $("location").value = String(index);
  updateLocation();
  return true;
}

function buildLotTitle(value){
  const text = lotImportText(value);
  const words = text
    .split(" ")
    .filter(word => !/^(www|com|copart|iaai|manheim|lot|vehicle|detail|details|en|us|ca|auction|auto|autos)$/i.test(word))
    .filter(word => !/^\d{6,12}$/.test(word));
  const yearIndex = words.findIndex(word => /^(19[8-9]\d|20[0-3]\d)$/.test(word));
  const titleWords = yearIndex >= 0 ? words.slice(yearIndex, yearIndex + 5) : words.slice(0, 5);
  return titleWords.map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(" ");
}

function analyzeAuctionLink(value){
  const plain = lotImportText(value);
  return {
    original: String(value || "").trim(),
    auction: detectAuctionFromLink(value),
    lotNumber: detectLotNumber(value),
    vin: detectVin(value),
    year: detectYearFromText(plain),
    fuel: detectFuelFromText(plain),
    vehicleType: detectVehicleTypeFromText(plain),
    engineLiters: detectEngineLitersFromText(plain),
    title: buildLotTitle(value)
  };
}

function getKnownLotData(data){
  if(!data) return null;
  const keys = [data.lotNumber, data.stockNumber].filter(Boolean);
  return keys.map(key => KNOWN_LOTS_V119[key]).find(Boolean) || null;
}

async function fetchLiveLotData(url){
  lotImportApiStatus = "";
  if(!url || !/^https?:\/\//i.test(url)) return null;
  try{
    const response = await fetch(`/api/lot?url=${encodeURIComponent(url)}`);
    if(!response.ok){
      lotImportApiStatus = "auction-protected";
      return null;
    }
    const data = await response.json();
    if(data && data.ok) return data.lot;
    lotImportApiStatus = data?.error || "auction-protected";
    return null;
  }catch(e){
    lotImportApiStatus = "api-unavailable";
    return null;
  }
}

function setLotCheckButton(data){
  const button = $("sendLotCheckBtn");
  if(!button) return;
  if(!data?.original){
    button.hidden = true;
    return;
  }
  button.hidden = false;
  button.onclick = () => {
    openTelegramMessage([
      "Проверка лота | APEX AUTO",
      "",
      "Здравствуйте! Хочу проверить и просчитать лот.",
      "",
      "Ссылка:",
      data.original,
      data.auction ? `Аукцион: ${data.auction.toUpperCase()}` : "",
      data.lotNumber ? `Лот: ${data.lotNumber}` : "",
      data.vin ? `VIN: ${data.vin}` : "",
      "",
      "Нужно проверить:",
      "• данные автомобиля",
      "• локацию и доставку",
      "• документы и повреждения",
      "• стоимость под ключ до Кишинева"
    ].filter(Boolean).join("\n"));
  };
}

function renderLotImportStatus(data, applied){
  const box = $("lotImportStatus");
  if(!box) return;
  if(!data || !data.original){
    box.hidden = true;
    box.innerHTML = "";
    setLotCheckButton(null);
    return;
  }

  const found = [];
  const missing = [];
  const _dLoc = (window.APEX_LANG === "ro" ? "ro-RO" : window.APEX_LANG === "en" ? "en-US" : "ru-RU");
  if(data.auction) found.push(aiT("Аукцион: {v}", {v:data.auction.toUpperCase()})); else missing.push(aiT("аукцион"));
  if(data.lotNumber) found.push(aiT("Лот: {v}", {v:data.lotNumber}));
  if(data.vin) found.push(`VIN: ${data.vin}`);
  if(!data.year) missing.push(aiT("год"));
  if(!data.fuel) missing.push(aiT("топливо"));
  if(!data.vehicleType) missing.push(aiT("тип кузова"));
  if(!data.engineLiters && data.fuel !== "electric") missing.push(aiT("объем двигателя"));
  if(!applied.location) missing.push(aiT("локация аукциона"));
  if(data.fromVin){
    const money = n => "$" + Math.round(n).toLocaleString("en-US");
    if(data.year) found.push(String(data.year));
    if(data.onApproval && data.currentBid) found.push(aiT("На утверждении: {v}", {v:money(data.currentBid)}));
    else if(data.soldPrice) found.push(aiT("Продан: {v}", {v:money(data.soldPrice)}));
    else if(data.currentBid) found.push(aiT("Ставка: {v}", {v:money(data.currentBid)}));
    if(!data.soldPrice && data.buyNowPrice) found.push(aiT("Выкуп: {v}", {v:money(data.buyNowPrice)}));
    if(data.engineLiters) found.push(aiT("Двигатель: {v} л", {v:data.engineLiters}));
    if(data.fuel) found.push(aiT("Топливо: {v}", {v:fuelLabel(data.fuel)}));
  }
  if(data.saleDate) found.push(aiT("Дата торгов: {v}", {v:new Date(data.saleDate).toLocaleDateString(_dLoc)}));
  if(data.damage) found.push(aiT("Повреждения: {v}", {v:data.damage}));
  if(needsExportDocuments(data)) found.push(aiT("Экспортные документы: +$400"));
  if(!data.currentBid) missing.push(aiT("текущая цена / ставка"));

  box.hidden = false;
  const isSparse = found.length <= 2 && !data.year && !data.fuel && !data.vehicleType;
  const title = isSparse ? aiT("Ссылка распознана, данные лота закрыты") : (data.title || aiT("Лот распознан частично"));
  const vinLocNote = data.fromVin && !applied.location ? " " + aiT("Локацию аукциона проверьте вручную.") : "";
  const apiNote = lotImportApiStatus
    ? aiT("Мы нашли ссылку на лот, но часть данных нужно уточнить вручную. Заполните ставку, год, двигатель, топливо и локацию или отправьте лот нам на проверку.")
    : "";

  box.classList.toggle("isWarningV120", isSparse || Boolean(apiNote));
  box.innerHTML = `
    <strong>${escapeHtml(title)}</strong>
    <div class="lotImportChipsV118">
      ${found.map(item => `<span>${escapeHtml(item)}</span>`).join("")}
      <button class="lotImportCheckBtnV120" id="sendLotCheckBtnInner">${escapeHtml(aiT("Отправить лот на проверку"))}</button>
    </div>
    <p>${escapeHtml(apiNote || (data.priceNote ? data.priceNote + vinLocNote : "") || (missing.length ? aiT("Для точного расчета проверьте: {list}.", {list:missing.join(", ")}) : aiT("Данных достаточно для предварительного расчета.")))}</p>
  `;
  box.querySelector("#sendLotCheckBtnInner").onclick = () => {
    openTelegramMessage([
      "Проверка лота | APEX AUTO", "",
      "Здравствуйте! Хочу проверить и просчитать лот.", "",
      "Ссылка:", data.original,
      data.auction ? `Аукцион: ${data.auction.toUpperCase()}` : "",
      data.lotNumber ? `Лот: ${data.lotNumber}` : "",
      data.vin ? `VIN: ${data.vin}` : "", "",
      "Нужно проверить:",
      "• данные автомобиля",
      "• локацию и доставку",
      "• документы и повреждения",
      "• стоимость под ключ до Кишинева"
    ].filter(Boolean).join("\n"));
  };

  /* hide legacy external button */
  setLotCheckButton(null);
}

function fuelLabel(value){
  const labels = {gasoline:"Бензин",hybrid:"Гибрид",phev:"Плагин гибрид",electric:"Электро",diesel:"Дизель"};
  return labels[value] || value;
}

function vehicleTypeLabel(value){
  const labels = {sedan:"Седан",crossover:"Кроссовер",suv:"Внедорожник",minivan:"Минивен / Van",suvLarge:"SUV Large",pickup:"Пикап",pickupLarge:"Pickup Large",vanLarge:"Van Large",pickupOversized:"Pickup Oversized",moto:"Мото",atv:"Квадро / ATV",jetski:"Гидроцикл",boat:"Лодка / катер"};
  return labels[value] || value;
}

function needsExportDocuments(data){
  const text = [data?.document, data?.title, data?.original].filter(Boolean).join(" ").toLowerCase();
  return /bill\s*of\s*sale|\bacq\b|parts\s*only/i.test(text);
}

// Подставляет разобранные данные лота в калькулятор и пересчитывает (общий хвост для ссылки и VIN)
function applyImportedData(data, priceBeforeFetch){
  if(data.auction && $("auction")){
    $("auction").value = data.auction;
    initLocations();
    if($("location")) $("location").value = "";
  }
  if(data.year && $("year")) $("year").value = String(data.year);
  if(data.fuel && $("fuel")) $("fuel").value = data.fuel;
  if(data.vehicleType && $("vehicleType")) $("vehicleType").value = data.vehicleType;
  if(data.engineLiters && $("engineLiters")) $("engineLiters").value = String(data.engineLiters);
  // Only overwrite lotPrice if the user hasn't changed it while the API call was in flight
  if(data.currentBid && $("lotPrice") && $("lotPrice").value === priceBeforeFetch)
    $("lotPrice").value = String(Math.round(data.currentBid));
  if($("exportDocs")) $("exportDocs").checked = needsExportDocuments(data);
  updateHybridGuard(data);

  const location = detectLocationFromText([data.original,data.branch,data.location].filter(Boolean).join(" "));
  const appliedLocation = selectLocationByItem(location);
  lastImportedLot = data;
  refreshGlassSelects();
  calculate();
  renderLotImportStatus(data, {location: appliedLocation ? location.displayName : ""});
}

// ---- Расчёт по VIN (25.09.2026): вводим VIN → подтягиваем машину с Copart/IAAI и сразу считаем ----
function pureVin(value){
  const v = String(value || "").toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJ-NPR-Z0-9]{17}$/.test(v) ? v : "";
}

// Номер лота: «61420506», «Copart 61420506», «IAAI #45839097», «лот 45839097»; площадку можно не указывать — проверим обе
function pureLot(value){
  const m = String(value || "").trim().match(/^(?:(copart|iaai|iaa|копарт|иаи|иаа)\s*)?(?:lot|лот|№|#)?\s*[#№:.-]?\s*(\d{6,9})$/i);
  if(!m) return null;
  const a = String(m[1] || "").toLowerCase();
  return {lot:m[2], auction: /copart|копарт/.test(a) ? "copart" : /iaa|иаи|иаа/.test(a) ? "iaai" : ""};
}

const VIN_FUEL_KIND = {1:"diesel", 2:"electric", 3:"hybrid", 4:"gasoline", 5:"phev"};

function vinVehicleType(lot){
  const body = String(lot.body || "").toLowerCase();
  const text = body + " " + String(lot.make || "").toLowerCase() + " " + String(lot.model || "").toLowerCase();
  const ps = window.ApexCalc && window.ApexCalc.powerSportKind ? window.ApexCalc.powerSportKind(lot) : "";
  if(ps) return ps;
  const wk = window.ApexCalc && window.ApexCalc.waterKind ? window.ApexCalc.waterKind(lot) : "";   // гидроцикл / лодка (14.12.2026)
  if(wk) return wk;
  if(/motorcycle|moto\b/.test(text)) return "moto";
  if(/\batv\b|quad/.test(text)) return "atv";
  if(/pickup|truck|silverado|sierra|\bram\b|f-150|f150|tundra|tacoma/.test(text)) return "pickup";
  if(window.ApexCalc && window.ApexCalc.isMinivan && window.ApexCalc.isMinivan(lot.make, lot.model, lot.title, body)) return "minivan";
  if(/\bvan\b|cargo|sprinter|transit|minivan/.test(text)) return "vanLarge";
  const byModel = window.ApexCalc && window.ApexCalc.bodyClassForModel ? window.ApexCalc.bodyClassForModel(lot.make, lot.model) : null;
  if(byModel === "crossover" || byModel === "suv") return byModel;
  if(/suv|utility|cuv|crossover/.test(body)) return "suv";
  return "sedan";
}

function vinEngineLiters(lot){
  const m = String(lot.engine || "").match(/\b([1-9](?:\.\d)?)\s*l/i) || String(lot.title || "").match(/\b([1-9]\.\d)\s*l\b/i);
  const n = m ? Number(m[1]) : Number(lot.vinEngineL) || 0;
  return n > 0 && n <= 7 ? n.toFixed(1) : "";
}

function lotFromVinResponse(lot, vin){
  const fuel = VIN_FUEL_KIND[lot.fuelKind] || detectFuelFromText([lot.fuel, lot.title].filter(Boolean).join(" ")) || "gasoline";
  const sold = Number(lot.statusId) === 6 && Number(lot.finalBid) > 0;
  const approval = !sold && Number(lot.statusId) === 4 && Number(lot.finalBid) > 0;
  const price = sold || approval ? Number(lot.finalBid) : (Number(lot.currentBid) || Number(lot.buyNow) || 0);
  const isCa = /,\s*canada\s*$|\b(ontario|quebec|alberta|british columbia|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland)\b/i.test(String(lot.location || ""));
  return {
    original: vin, fromVin: true, vin,
    auction: lot.auction === "iaai" ? "iaai" : "copart",
    lotNumber: lot.lot || "", stockNumber: lot.lot || "",
    title: lot.title || [lot.year, lot.make, lot.model].filter(Boolean).join(" "),
    year: Number(lot.year) || 0,
    fuel, vehicleType: vinVehicleType(lot),
    engineLiters: fuel === "electric" ? "" : vinEngineLiters(lot),
    currentBid: price, onApproval: approval, soldPrice: sold ? price : 0, buyNowPrice: Number(lot.buyNow) || 0,
    location: lot.location || "", branch: lot.location || "",
    damage: lot.damage || "", document: lot.document || "",
    saleDate: lot.auctionDate || "", isCanada: isCa,
    priceNote: sold
      ? aiT("Расчёт сделан по цене, за которую лот был продан на прошлых торгах. Для нового лота укажите свою ставку.")
      : approval ? aiT("Торги прошли, ставка ждёт утверждения продавцом — расчёт сделан по ней. Итог может измениться.")
      : price ? aiT("Расчёт сделан по текущей цене лота. Проверьте ставку перед торгами.")
      : aiT("Ставки по лоту пока нет — введите свою ставку в поле «Стоимость лота».")
  };
}

function showVinStatus(title, note, warn){
  const box = $("lotImportStatus");
  if(!box) return;
  box.hidden = false;
  box.classList.toggle("isWarningV120", !!warn);
  box.innerHTML = `<strong>${escapeHtml(title)}</strong>${note ? `<p>${escapeHtml(note)}</p>` : ""}`;
  setLotCheckButton(null);
}

// У лота нет цены — не оставляем ставку от прошлого лота (она вводила бы в заблуждение): очищаем поле и просим ввести свою
function clearBidIfNoPrice(data){
  if(!data.currentBid && $("lotPrice")){
    $("lotPrice").value = "";
    try{ if(window.matchMedia && matchMedia("(pointer:fine)").matches) $("lotPrice").focus(); }catch(e){}
  }
}

let vinImportSeq = 0;
async function fetchLookup(url){
  try{
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const r = await fetch(url, {signal: ctrl.signal});
    clearTimeout(timer);
    if(r.status === 404 || r.status === 400) return {lot:null};
    if(!r.ok) return {failed:true};
    const j = await r.json().catch(() => null);
    return {lot: j && j.ok && j.lot && j.lot.year ? j.lot : null};
  }catch(e){ return {failed:true}; }
}

// what: {vin} или {lot, auction}. Номер лота без площадки ищем на Copart и IAAI одновременно
async function applyVinImport(what){
  const seq = ++vinImportSeq;
  const isLot = typeof what === "object";
  const vin = isLot ? "" : what;
  showVinStatus(aiT(isLot ? "Ищем лот на аукционах…" : "Ищем VIN на аукционах…"), "", false);
  const priceBeforeFetch = $("lotPrice")?.value ?? "";
  let lot = null, failed = false;
  if(!isLot){
    const r = await fetchLookup(`/api/auctions?action=vin&vin=${encodeURIComponent(vin)}`);
    lot = r.lot; failed = !!r.failed;
  }else{
    const list = what.auction ? [what.auction] : ["copart", "iaai"];
    const rs = await Promise.all(list.map(a => fetchLookup(`/api/auctions?action=detail&auction=${a}&lot=${encodeURIComponent(what.lot)}`)));
    const found = rs.map(r => r.lot).filter(Boolean);
    // номер есть на обеих площадках — берём ближайший к сегодняшнему дню заход (предстоящие торги важнее старых)
    found.sort((a, b) => (Date.parse(b.auctionDate || "") || 0) - (Date.parse(a.auctionDate || "") || 0));
    lot = found[0] || null;
    failed = !lot && rs.some(r => r.failed);
  }
  if(seq !== vinImportSeq) return;          // пока ждали, ввели другое
  const notFound = aiT(isLot ? "Лот не найден" : "VIN не найден");
  if(failed){ showVinStatus(notFound, aiT("Не удалось получить данные. Попробуйте ещё раз или введите данные вручную."), true); return; }
  if(!lot){ showVinStatus(notFound, aiT(isLot ? "Такого лота нет на Copart и IAAI, либо аукцион ещё не отдал данные. Проверьте номер (можно с названием площадки: «Copart 61420506») или введите данные вручную." : "Этого VIN нет на Copart и IAAI, либо аукцион ещё не отдал данные. Проверьте номер или введите данные вручную."), true); return; }
  const data = lotFromVinResponse(lot, lot.vin || vin);
  if(isLot) data.original = (what.auction ? what.auction.toUpperCase() + " " : "") + what.lot;
  if(data.isCanada && typeof switchCalcMode === "function" && calcMode !== "canada"){
    switchCalcMode("canada");
    if(data.auction && $("auction")){ $("auction").value = data.auction; initCanadaLocations(); }
    if(data.year && $("year")) $("year").value = String(data.year);
    if(data.fuel && $("fuel")) $("fuel").value = data.fuel;
    if(data.vehicleType && $("vehicleType")) $("vehicleType").value = data.vehicleType;
    if(data.engineLiters && $("engineLiters")) $("engineLiters").value = String(data.engineLiters);
    if(data.currentBid && $("lotPrice")) $("lotPrice").value = String(Math.round(data.currentBid));
    clearBidIfNoPrice(data);
    let caApplied = false;
    try{
      const city = String(data.location || "").toLowerCase().split(",")[0].replace(/[^a-z ]/g, " ").trim();
      const caLocs = (window.CANADA_LOCATIONS || []).filter(l => l.auction === data.auction);
      const idx = city.length > 2 ? caLocs.findIndex(l => l.name.toLowerCase().includes(city)) : -1;
      if(idx >= 0 && $("location")){ $("location").value = String(idx); $("location").dispatchEvent(new Event("change", {bubbles:true})); caApplied = true; }
    }catch(e){}
    data.priceNote = aiT("Канадский лот: выбран режим «Канада». Укажите ставку в CAD и проверьте локацию.");
    data.caLocation = caApplied;
    lastImportedLot = data;
    refreshGlassSelects();
    calculate();
    renderLotImportStatus(data, {location: caApplied ? "ok" : ""});
    return;
  }
  if(calcMode === "canada" && typeof switchCalcMode === "function") switchCalcMode("usa");   // прошлый VIN был канадский
  applyImportedData(data, priceBeforeFetch);
  clearBidIfNoPrice(data);
  if(!data.currentBid) calculate();
}

async function applyAuctionImport(){
  const input = $("auctionUrl");
  if(!input) return;
  const vin = pureVin(input.value);
  if(vin){ await applyVinImport(vin); return; }
  const lotRef = pureLot(input.value);
  if(lotRef){ await applyVinImport(lotRef); return; }
  let data = analyzeAuctionLink(input.value);
  if(!data.original){
    renderLotImportStatus(null, {});
    return;
  }
  const priceBeforeFetch = $("lotPrice")?.value ?? "";
  const liveData = await fetchLiveLotData(data.original);
  data = mergeLotData(data, liveData || (getKnownLotData(data) || {}), {original:data.original});
  applyImportedData(data, priceBeforeFetch);
}

function applyLotParamImport(){
  const input = $("auctionUrl");
  if(!input) return;
  const lotParam = new URLSearchParams(window.location.search).get("lot");
  if(!lotParam) return;
  input.value = lotParam;
  setTimeout(applyAuctionImport, 180);
}

// ── Доставка до порта назначения (19.12.2026, Федор: «в калькуляторе — Молдова, далее Европа и порты Бремерхафен, Роттердам, Клайпеда, Поти…») ──
// Каркас: цены моря до портов — в ApexCalc.DEST_SEA (пока пусто → «по запросу»). Считаем: лот + сбор аукциона + суша США + море + страховка + комиссия;
// без растаможки Молдовы, акцизов, брокера и «оплаты в MDL».
function destKey(){ return (typeof calcMode !== "undefined" && calcMode === "canada") || !$("destination") ? "md" : ($("destination").value || "md"); }
function setDestMode(on){
  const f = $("calcForm"); if(f) f.classList.toggle("destPortV1", !!on);
  const rc = document.querySelector(".resultCard"); if(rc) rc.classList.toggle("destPortV1", !!on);
  if($("destHintV1")) $("destHintV1").hidden = !on;
}
function initDestination(){
  const sel = $("destination"); if(!sel || sel.dataset.ready || !window.ApexCalc || !ApexCalc.DEST_PORTS) return;
  sel.dataset.ready = "1";
  const GROUPS = {eu:"Европа, до порта", cau:"Кавказ, до порта", me:"Ближний Восток, до порта", af:"Африка, до порта"};
  Object.keys(GROUPS).forEach(g => {
    const ports = ApexCalc.DEST_PORTS.filter(p => p.group === g); if(!ports.length) return;
    const og = document.createElement("optgroup"); og.label = GROUPS[g];
    ports.forEach(p => { const o = document.createElement("option"); o.value = p.key; o.textContent = p.label + " (" + p.country + ")"; og.appendChild(o); });
    sel.appendChild(og);
  });
  sel.addEventListener("change", () => { markCalcTouchedV1(); calculate(); });
  refreshGlassSelect(sel);
}
function calculatePort(dest){
  const info = ApexCalc.destPortInfo(dest) || {label:"порт", country:""};
  const r = ApexCalc.computePort({
    lotPrice:num("lotPrice"), auction:$("auction").value, vehicleType:$("vehicleType")?.value || "sedan", fuel:$("fuel")?.value || "gasoline",
    location:selectedLocation, offsite:!!$("offsite")?.checked, exportDocs:!!$("exportDocs")?.checked, insurance:$("insurance").checked, dest,
    make:lastImportedLot && lastImportedLot.make, model:lastImportedLot && lastImportedLot.model, title:lastImportedLot && (lastImportedLot.title || lastImportedLot.original),
    usdMdl:rateOf("usdMdl"), eurMdl:rateOf("eurMdl")
  });
  const cu = r.customs;   // растаможка ЕС (ориентир) — только порты ЕС с ценой моря
  $("auctionFeeView").value = Math.round(r.auctionFee).toString();
  const lot = r.lot;
  const seaKnown = r.sea != null;
  const totalUsd = seaKnown ? (r.totalWithCustomsUsd != null ? r.totalWithCustomsUsd : r.totalUsd) : r.knownUsd;
  const totalMdl = usdToMdl(totalUsd);
  const route = selectedLocation ? `${selectedLocation.displayName} → ${L_(info.label)}` : "Локация не выбрана";
  const portState = selectedLocation ? (SEA[selectedLocation.autoPort]?.label?.split(", ")[1] || "") : "";
  const landName = portState ? `Доставка по США (${portState})` : "Доставка по США";
  const seaName = `Доставка до порта ${info.label}`;
  const greenFuel = ["hybrid","phev","electric"].includes($("fuel")?.value || "gasoline");
  const offsiteBadge = $("offsite")?.checked ? ` <span class="rowBadgeV374" data-type="offsite">Offsite</span>` : "";
  const dangerBadge = greenFuel ? ` <span class="rowBadgeV374" data-type="danger">Опасный груз</span>` : "";
  const exportDocsBadge = r.exportDocs ? ` <span class="rowBadgeV374" data-type="docs">✓ 30–45 дней</span>` : "";
  const noLotPrice = !(Number($("lotPrice")?.value) > 0);

  $("total").textContent = noLotPrice ? (window.APEX_LANG === "ro" ? "Introduceți prețul lotului" : window.APEX_LANG === "en" ? "Enter the lot price" : "Введите стоимость лота")
    : (seaKnown ? displayUsd(totalUsd) : displayUsd(totalUsd) + " + " + (typeof window.i18nT === "function" ? window.i18nT("море") : "море"));
  $("subTotal").textContent = noLotPrice ? "" : (seaKnown ? `${moneyUsd(totalUsd)} / ${moneyMdl(totalMdl)} / ${moneyEur(mdlToEur(totalMdl))}`
    : (typeof window.i18nT === "function" ? window.i18nT("Цену морской доставки до порта назначения назовём по запросу") : "Цену морской доставки до порта назначения назовём по запросу"));
  $("chosenRoute").textContent = route;
  if($("auctionBadge")) $("auctionBadge").textContent = $("auction").value.toUpperCase();
  if($("insuranceWarning")) $("insuranceWarning").classList.toggle("hidden", $("insurance").checked);

  const payNowRows = [["Стоимость лота", lot, "", "usd"], ["Аукционный сбор", r.auctionFee, r.auctionDetail, "usd"]];
  const payLaterRows = [[landName, r.land, "", "usd", offsiteBadge]];
  if(seaKnown) payLaterRows.push([seaName, r.sea, "", "usd", dangerBadge]);
  payLaterRows.push(["Экспортные документы", r.exportDocs, "", "usd", exportDocsBadge], ["Страховка", r.insurance, "", "usd"], ["Комиссия", r.company, "", "usd"]);
  const seaAskRow = seaKnown ? "" : `<div class="row rowAskV1"><span>${escapeHtml(L_(seaName))}${dangerBadge}</span><b>${escapeHtml(L_("по запросу"))}</b></div>`;
  const eurTxt = v => Math.round(v).toLocaleString("en-US") + " €";
  const customsRows = cu ? [
    [`${L_("Пошлина")} ${cu.dutyPct}%`, cu.dutyUsd, `${eurTxt(cu.dutyEur)} · ${L_("от таможенной стоимости")} ${eurTxt(cu.baseEur)}`, "usd", "", L_("Таможенная пошлина считается от таможенной стоимости: лот + аукционные сборы + доставка по США + море до порта в ЕС. Ставка зависит от типа авто: легковые 10%, пикапы 22%.")],
    [`${L_("НДС")} ${L_(cu.countryName)} ${cu.vatPct}%`, cu.vatUsd, `${eurTxt(cu.vatEur)} · ${L_("от стоимости + пошлины")}`, "usd", "", L_("НДС страны порта считается от таможенной стоимости, увеличенной на сумму пошлины. При оформлении на юридическое лицо взаиморасчёт по НДС осуществляется самостоятельно.")],
    [L_("Портовые сборы и брокер"), cu.brokerUsd, cu.brokerEur ? eurTxt(cu.brokerEur) : L_("зависит от порта"), "usd", "", L_("Ориентировочная стоимость работы таможенного брокера и портовых услуг: выгрузка контейнера, хранение и оформление декларации. Итог зависит от порта, числа авто в контейнере и выбранного брокера — мы уточним точную сумму перед отправкой.")]
  ] : [];
  const customsHtml = cu ? calcSectionHeader(L_("Растаможка в ЕС (ориентир)"), cu.totalUsd) + row(L_("Таможенная стоимость"), cu.baseUsd, eurTxt(cu.baseEur), "usd", "", L_("Основа для расчёта пошлины и НДС: лот + аукционные сборы + доставка по суше + море до порта в ЕС. Это не отдельный платёж — от этой суммы считаются налоги ниже.")).replace('<div class="row">', '<div class="row rowInfoV1">') + customsRows.map(x => row(...x)).join("") +
    `<div class="destAskV1"><span>${escapeHtml(L_("Ставки ориентировочные: таможенная стоимость = лот + сборы + доставка до порта. Точный расчёт подтвердит брокер."))}</span></div>` : "";
  const rows = [...payNowRows, ...payLaterRows, ...customsRows];
  const laterSum = Math.max(0, totalUsd - (cu ? cu.totalUsd : 0) - usdRowsSum(payNowRows));
  $("breakdown").innerHTML =
    calcSectionHeader("Оплата после покупки лота", usdRowsSum(payNowRows)) + payNowRows.map(x => row(...x)).join("") +
    calcSectionHeader("Оплата до порта назначения", laterSum) + payLaterRows.slice(0, 1).map(x => row(...x)).join("") + seaAskRow + payLaterRows.slice(1).map(x => row(...x)).join("") + customsHtml +
    (seaKnown ? "" : `<div class="destAskV1"><span><b>${escapeHtml(L_("Цену морской доставки до порта назначения назовём по запросу"))}</b><br>${escapeHtml(L_("Напишите — посчитаем с учётом вашего авто и порта."))}</span><a id="destAskBtnV1" href="https://t.me/fedukusa" target="_blank" rel="noopener">${escapeHtml(L_("Узнать цену доставки"))} ${escapeHtml(L_(info.label))}</a></div>`);
  ["smartLotAdvice","bidAdvisorResult"].forEach(id => { const el = $(id); if(el){ el.hidden = true; el.innerHTML = ""; } });
  lastCalc = { route, totalUsd, totalMdl, rows, lot, auction: $("auction").value, importedLot: lastImportedLot, destPort: info.label, destNote: seaKnown ? "" : `${info.label}: цена моря по запросу` };
  updateShare();
  const ask = $("destAskBtnV1");
  if(ask){ ask.href = `https://t.me/fedukusa?text=${encodeURIComponent((window.APEX_LANG === "en" ? "Hello! I need delivery to the port: " : window.APEX_LANG === "ro" ? "Bună ziua! Am nevoie de livrare până în port: " : "Здравствуйте! Нужна доставка до порта: ") + info.label + " (" + info.country + ")\n\n" + textCalc())}`; }
}
function L_(t){ return typeof window.i18nT === "function" ? window.i18nT(t) : t; }

function calculate(){
  syncEvEngine();
  if(typeof calcMode !== "undefined" && calcMode === "canada") { setDestMode(false); calculateCanada(); return; }
  if(!$("calcForm")) return;
  updateLocation();
  // 19.12.2026: «Куда доставить» — не Молдова → расчёт до порта назначения (каркас, цены моря добавит Федор)
  const destSel = destKey();
  setDestMode(destSel !== "md");
  if(destSel !== "md"){ calculatePort(destSel); return; }

  const lot = num("lotPrice");
  const afd = calculateAuctionFee();
  const auctionFee = afd.total;

  $("auctionFeeView").value = Math.round(auctionFee).toString();

  const land = getLandShipping();
  const sea = getSeaShipping();
  const exportDocs = $("exportDocs").checked ? 400 : 0;
  const carfax = 0;
  const insurance = $("insurance").checked ? ApexCalc.insuranceFor(lot, auctionFee) : 0;
  const company = companyFee(auctionFee);
  const payMdl = ($("paymentFee") ? $("paymentFee").checked : true);
  const paymentFee = payMdl ? ApexCalc.paymentFeeFor(lot, auctionFee) : 0;
  const brokerUtilMdl = payMdl ? 2000 : 0; // брокер + утиль сбор, фикс 2000 MDL, при оплате в MDL

  // Важно:
  // базовый акциз считаем по таблице двигателя;
  // налог на роскошь считаем только от: лот + аукционный сбор + море.
  // Суша по США и страховка в luxury base не входят.
  const luxuryBaseMdl = usdToMdl(lot + auctionFee + sea);
  const customsBaseMdl = usdToMdl(lot + auctionFee + sea);
  const landBaseMdl = usdToMdl(lot + auctionFee + land);
  const customs = customsMdl(customsBaseMdl, luxuryBaseMdl, landBaseMdl);

  const totalUsdPart = lot + auctionFee + land + sea + exportDocs + carfax + insurance + company + paymentFee;
  const totalMdl = usdToMdl(totalUsdPart) + customs.total + brokerUtilMdl;
  const totalUsd = mdlToUsd(totalMdl);
  const route = selectedLocation ? selectedLocation.displayName : "Локация не выбрана";
  const portState = selectedLocation ? (SEA[selectedLocation.autoPort]?.label?.split(", ")[1] || "") : "";
  const landName = portState ? `Доставка по США (${portState})` : "Доставка по США";

  $("total").textContent = currency === "mdl" ? moneyMdl(totalMdl) : currency === "eur" ? moneyEur(mdlToEur(totalMdl)) : moneyUsd(totalUsd);
  $("subTotal").textContent = `${moneyUsd(totalUsd)} / ${moneyMdl(totalMdl)} / ${moneyEur(mdlToEur(totalMdl))}`;
  if(!(Number($("lotPrice")?.value) > 0)){ $("total").textContent = (window.APEX_LANG === "ro" ? "Introduceți prețul lotului" : window.APEX_LANG === "en" ? "Enter the lot price" : "Введите стоимость лота"); $("subTotal").textContent = ""; }
  $("chosenRoute").textContent = route;
  if($("deliveryTimeV366")) $("deliveryTimeV366").textContent = getDeliveryWeeks();
  if($("auctionBadge")) $("auctionBadge").textContent = $("auction").value.toUpperCase();
  if($("insuranceWarning")) $("insuranceWarning").classList.toggle("hidden", $("insurance").checked);

  const greenFuel = ["hybrid","phev","electric"].includes($("fuel")?.value || "gasoline");
  const offsiteOn = !!$("offsite")?.checked;
  const offsiteBadge = offsiteOn ? ` <span class="rowBadgeV374" data-type="offsite">Offsite</span>` : "";
  const dangerBadge = greenFuel ? ` <span class="rowBadgeV374" data-type="danger">Опасный груз</span>` : "";
  const exportDocsBadge = exportDocs ? ` <span class="rowBadgeV374" data-type="docs">✓ 30–45 дней</span>` : "";

  const payNowRows = [
    ["Стоимость лота", lot, "", "usd"],
    ["Аукционный сбор", auctionFee, afd.detail, "usd"],
    ["Комиссия на оплату", paymentFee, "", "usd", "", "1% от ставки и аукционного сбора (минимум $50) при оплате в MDL"]
  ];
  const payLaterRows = [
    [landName, land, "", "usd", offsiteBadge],
    ["Доставка в Кишинёв", sea, "", "usd", dangerBadge],
    ["Экспортные документы", exportDocs, "", "usd", exportDocsBadge],
    ["Страховка", insurance, "", "usd"],
    ["Комиссия", company, "", "usd"],
    ["Таможенные платежи", customs.total - (customs.luxury || 0), "", "mdl", "", customs.text]
  ];
  if(brokerUtilMdl > 0) payLaterRows.push(["Брокер + утиль сбор", brokerUtilMdl, "", "mdl", "", "Фиксированный сбор 2000 MDL при оплате в MDL"]);

  if(customs.luxury > 0){
    const lng = window.APEX_LANG || document.documentElement.lang || "ru";
    const luxLabel = lng === "ro" ? "Acciză suplimentară de lux" : lng === "en" ? "Additional luxury excise" : "Доп. акциз люкс";
    const luxBaseStr = Math.round(customs.luxuryBase).toLocaleString("ru-RU");
    const luxNote = lng === "ro"
      ? `se calculează din lot + licitație + mare: ${luxBaseStr} MDL · ${customs.luxuryPct}%`
      : lng === "en"
      ? `calculated from lot + auction fee + sea: ${luxBaseStr} MDL · ${customs.luxuryPct}%`
      : `считается от лот + аукцион + море: ${luxBaseStr} MDL · ${customs.luxuryPct}%`;
    payLaterRows.push([luxLabel, customs.luxury, "", "mdl", "", luxNote]);
  }

  const rows = [...payNowRows, ...payLaterRows];
  $("breakdown").innerHTML =
    calcSectionHeader("Оплата после покупки лота", usdRowsSum(payNowRows)) + payNowRows.map(r => row(...r)).join("") +
    calcSectionHeader("Оплата при получении (~2 мес.)", Math.max(0, totalUsd - usdRowsSum(payNowRows))) + payLaterRows.map(r => row(...r)).join("");
  const smartAdvice = renderSmartLotAdvice(totalUsd);
  const bidAdvice = renderBidAdvisor(totalUsd);
  lastCalc = { route, totalUsd, totalMdl, rows, lot, auction: $("auction").value, importedLot: lastImportedLot, smartAdvice, bidAdvice };
  try{ if(calcTouchedV1 && !window.__calcResultSent && totalUsd > 0){ window.__calcResultSent = 1; if(window.apexTrack) window.apexTrack("calc_result"); } }catch(e){}
  updateShare();
}

function textCalc(){
  if(!lastCalc) calculate();
  if(!lastCalc) return "";
  const lng = window.APEX_LANG || "ru";
  const ro = lng === "ro", en = lng === "en";
  const LBL = {
    "Стоимость лота":          ro ? "Prețul lotului"        : en ? "Lot price"           : "Стоимость лота",
    "Аукционный сбор":         ro ? "Taxa de licitație"     : en ? "Auction fee"          : "Аукционный сбор",
    "Доставка по США":         ro ? "Transport în SUA"      : en ? "Inland US shipping"   : "Доставка по США",
    "Доставка по США (CA)":   ro ? "Transport în SUA (CA)" : en ? "Inland US shipping (CA)" : "Доставка по США (CA)",
    "Доставка по США (NJ)":   ro ? "Transport în SUA (NJ)" : en ? "Inland US shipping (NJ)" : "Доставка по США (NJ)",
    "Доставка по США (TX)":   ro ? "Transport în SUA (TX)" : en ? "Inland US shipping (TX)" : "Доставка по США (TX)",
    "Доставка по США (IN)":   ro ? "Transport în SUA (IN)" : en ? "Inland US shipping (IN)" : "Доставка по США (IN)",
    "Доставка по США (GA)":   ro ? "Transport în SUA (GA)" : en ? "Inland US shipping (GA)" : "Доставка по США (GA)",
    "Доставка в Кишинёв":      ro ? "Transport la Chișinău" : en ? "Delivery to Chișinău" : "Доставка в Кишинёв",
    "Страховка":               ro ? "Asigurare"             : en ? "Insurance"            : "Страховка",
    "Комиссия":                ro ? "Comision"              : en ? "Commission"           : "Комиссия",
    "Комиссия на оплату":      ro ? "Comision de plată"     : en ? "Payment fee"          : "Комиссия на оплату",
    "Брокер + утиль сбор":     ro ? "Broker + taxă utilizare" : en ? "Broker + recycling fee" : "Брокер + утиль сбор",
    "Экспортные документы":    ro ? "Acte de export"        : en ? "Export documents"     : "Экспортные документы",
    "Таможенные платежи":      ro ? "Taxe vamale"           : en ? "Customs fees"         : "Таможенные платежи",
  };
  const header   = lastCalc.destPort ? (ro ? "APEX AUTO | Calcul până în port" : en ? "APEX AUTO | Delivery to port" : "APEX AUTO | Расчет до порта")
                 : ro ? "APEX AUTO | Calcul la cheie"    : en ? "APEX AUTO | All-in Calculation" : "APEX AUTO | Расчет под ключ";
  const aLbl     = ro ? "Licitație"   : en ? "Auction"    : "Аукцион";
  const locLbl   = ro ? "Locație"     : en ? "Location"   : "Локация";
  const linkLbl  = ro ? "Link lot"    : en ? "Lot link"   : "Ссылка на лот";
  const numLbl   = ro ? "Nr. lot"     : en ? "Lot number" : "Номер лота";
  const totalLbl = ro ? "Total"       : en ? "Total"      : "Итого";
  const noteLbl  = ro ? "Calculul este orientativ." : en ? "Estimate only." : "Расчет предварительный.";
  const lines = lastCalc.rows
    .filter(x => x[1] > 0 || x[0].includes("Carfax"))
    .map(x => `• ${LBL[x[0]] || x[0]} — ${x[3] === "mdl" ? displayMdl(x[1]) : displayUsd(x[1])}`);
  const lotLines = lastCalc.importedLot?.original ? [
    "", `${linkLbl}: ${lastCalc.importedLot.original}`,
    lastCalc.importedLot.lotNumber ? `${numLbl}: ${lastCalc.importedLot.lotNumber}` : "",
    lastCalc.importedLot.vin ? `VIN: ${lastCalc.importedLot.vin}` : ""
  ].filter(Boolean) : [];
  return [
    header, "",
    `${aLbl}: ${lastCalc.auction.toUpperCase()}`,
    `${locLbl}: ${lastCalc.route}`,
    ...lotLines, "",
    ...lines, "",
    ...(lastCalc.destNote ? [`• ${lastCalc.destNote}`] : []),
    `${totalLbl}: ${moneyUsd(lastCalc.totalUsd)}`,
    `${moneyMdl(lastCalc.totalMdl)} | ${moneyEur(mdlToEur(lastCalc.totalMdl))}`,
    "", noteLbl
  ].join("\n");
}
function updateShare(){
  if($("tgBtn"))$("tgBtn").href=`https://t.me/share/url?url=&text=${encodeURIComponent(textCalc())}`;
  // 15.12.2026: под результатом был только «Скопировать» — теперь можно написать менеджеру одним тапом: в сообщение уходит весь расчёт
  try{
    const lng = window.APEX_LANG || "ru";
    const hi = lng === "ro" ? "Bună ziua! Am calculat pe site, vă rog să calculați exact pentru mașina mea:" : lng === "en" ? "Hello! I ran a calculation on the site, please calculate exactly for my car:" : "Здравствуйте! Посчитал на сайте, хочу точный расчёт по моему авто:";
    const msg = encodeURIComponent(hi + "\n\n" + textCalc());
    if($("calcAskTg")) $("calcAskTg").href = `https://t.me/fedukusa?text=${msg}`;
    if($("calcAskWa")) $("calcAskWa").href = `https://api.whatsapp.com/send?phone=37368832032&text=${msg}`;
    syncCalcSticky();
  }catch(e){}
}
// Липкая «Итого» на телефоне: пока человек крутит поля калькулятора, итог (внизу, на 3-м экране) не виден — показываем его плашкой над нижней панелью,
// пока сама карточка результата не на экране; тап — прокрутка к итогу.
var calcStickyEl = null, calcStickyIO = null, calcResultVisible = false, calcFormVisible = false;
function syncCalcSticky(){
  try{
    if(!window.matchMedia || !window.matchMedia("(max-width:820px)").matches || !lastCalc || !$("calculator")) return;
    if(!calcStickyEl){
      calcStickyEl = document.createElement("button");
      calcStickyEl.type = "button"; calcStickyEl.className = "calcStickyV1"; calcStickyEl.hidden = true; calcStickyEl.setAttribute("data-no-i18n", "true");
      calcStickyEl.addEventListener("click", () => { const r = document.querySelector(".resultCard"); if(r) r.scrollIntoView({behavior:"smooth", block:"start"}); });
      document.body.appendChild(calcStickyEl);
      // 22.12.2026 (Федор: «мешает всплывающее окошко "Итого под ключ"» — оно висело над быстрым поиском на первом экране): вместо IntersectionObserver
      // (на iOS при быстрой прокрутке вверх не всегда снимал плашку) — прямая проверка по положению блоков на каждый скролл (rAF).
      // Плашка только когда калькулятор реально на экране (его верх выше середины экрана, низ ниже трети) и сам итог ещё не виден.
      const evalSticky = () => {
        try{
          const calc = $("calculator"), rc = document.querySelector(".resultCard");
          if(!calc || !calcStickyEl) return;
          const vh = window.innerHeight || document.documentElement.clientHeight, cr = calc.getBoundingClientRect();
          calcFormVisible = cr.top < vh * 0.45 && cr.bottom > vh * 0.35;
          const rr = rc ? rc.getBoundingClientRect() : null;
          calcResultVisible = !!rr && rr.top < vh - 90 && rr.bottom > 70;
          calcStickyEl.hidden = !(calcFormVisible && !calcResultVisible);
        }catch(e){}
      };
      let stickyRaf = 0;
      const onScroll = () => { if(stickyRaf) return; stickyRaf = requestAnimationFrame(() => { stickyRaf = 0; evalSticky(); }); };
      window.addEventListener("scroll", onScroll, {passive:true});
      window.addEventListener("resize", onScroll, {passive:true});
      calcStickyEl._eval = evalSticky;
    }
    try{ if(calcStickyEl._eval) calcStickyEl._eval(); }catch(e){}
    const lng = window.APEX_LANG || "ru";
    calcStickyEl.innerHTML = `<span>${lastCalc.destPort ? (lng === "ro" ? "Total până în port" : lng === "en" ? "Total to port" : "Итого до порта") : (lng === "ro" ? "Total la cheie" : lng === "en" ? "Total turnkey" : "Итого под ключ")}</span><b>${moneyUsd(lastCalc.totalUsd)}${lastCalc.destNote ? "+" : ""}</b><i>${lng === "ro" ? "la calcul ↓" : lng === "en" ? "see breakdown ↓" : "к расчёту ↓"}</i>`;
  }catch(e){}
}
async function copyCalc(){
  try {
    await navigator.clipboard.writeText(textCalc());
    const btn = $("copyBtn");
    const lng = window.APEX_LANG || "ru";
    const orig = btn.textContent;
    btn.textContent = lng === "ro" ? "Copiat" : lng === "en" ? "Copied" : "Скопировано";
    setTimeout(() => btn.textContent = orig, 1200);
  } catch(e) { alert(textCalc()); }
}
function downloadPng(){alert("PNG добавим следующим этапом. Сейчас расчет можно скопировать или отправить в Telegram.")}
document.addEventListener("DOMContentLoaded",()=>{
  if(!$("calcForm")) return;
  initYears();initLiters();initLocations();refreshGlassSelects();calculate();fetchMdlRates();
  initDestination();
  $("calcForm").addEventListener("submit",e=>{e.preventDefault();calculate()});
  // Prevent mouse wheel from changing number inputs while they're focused
  $("calcForm").addEventListener("wheel",()=>{if(document.activeElement?.type==="number")document.activeElement.blur();},{passive:true});
  ["location","vehicleType","fuel","lotPrice","engineLiters","evMass","year","insurance","exportDocs","paymentFee","offsite","usdMdl","eurMdl","marketMin","marketMax","repairMin","repairMax","targetSavings"].forEach(id=>{if($(id)){$(id).addEventListener("input",()=>{if(id==="fuel")updateHybridGuard();markCalcTouchedV1();calculate()});$(id).addEventListener("change",()=>{if(id==="fuel")updateHybridGuard();markCalcTouchedV1();calculate()})}});
  // Кнопка «Таможня по правилам 2026 / 2027» (общий выбор для главной и страницы лота — localStorage apexCustomsRulesV1)
  initCustomsRules();
  document.querySelectorAll("[data-fuel-choice]").forEach(button=>button.addEventListener("click",()=>{if($("fuel")){$("fuel").value=button.dataset.fuelChoice;refreshGlassSelect($("fuel"))}updateHybridGuard();markCalcTouchedV1();calculate()}));
  if($("auction"))$("auction").addEventListener("change",()=>{if(calcMode==="canada"){initCanadaLocations();}else{initLocations();}calculate();});
  if($("parseLotBtn"))$("parseLotBtn").addEventListener("click",applyAuctionImport);
  if($("auctionUrl")){
    $("auctionUrl").addEventListener("paste",()=>setTimeout(applyAuctionImport,80));
    // полный VIN набран руками — считаем сразу, без кнопки
    let lastAutoVin = "", lotTimer = 0;
    $("auctionUrl").addEventListener("input",()=>{markCalcTouchedV1();const v=pureVin($("auctionUrl").value);if(v&&v!==lastAutoVin){lastAutoVin=v;applyAuctionImport();}else if(!v)lastAutoVin="";clearTimeout(lotTimer);const ref=pureLot($("auctionUrl").value);if(ref&&ref.lot.length>=7)lotTimer=setTimeout(()=>{const again=pureLot($("auctionUrl").value);if(again&&again.lot===ref.lot)applyAuctionImport();},700);});
    $("auctionUrl").addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();applyAuctionImport();}});
    applyLotParamImport();
  }
  document.querySelectorAll(".currency").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll(".currency").forEach(i=>i.classList.remove("active"));b.classList.add("active");currency=b.dataset.currency;markCalcTouchedV1();calculate()}));
  if($("copyBtn"))$("copyBtn").addEventListener("click",()=>{markCalcActedV1();try{ if(window.apexTrack) window.apexTrack("calc_share:copy"); }catch(e){} copyCalc();});
  if($("tgBtn"))$("tgBtn").addEventListener("click",markCalcActedV1);
  if($("pngBtn"))$("pngBtn").addEventListener("click",downloadPng);
  if($("aiBidBtn"))$("aiBidBtn").addEventListener("click",requestAiBidAdvice);
});

window.addEventListener("load", () => {
  const status = $("lotImportStatus");
  if($("auctionUrl")?.value && (!status || status.hidden || !status.textContent.trim())){
    applyLotParamImport();
  }
});


document.addEventListener("DOMContentLoaded", () => {
  const fab = document.getElementById("fabContact");
  const btn = document.getElementById("fabBtn");
  if (!fab || !btn) return;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = fab.classList.toggle("open");
    btn.setAttribute("aria-expanded", open);
  });
  document.addEventListener("click", (e) => {
    if (!fab.contains(e.target)) {
      fab.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    }
  });
});

function openTelegramMessage(text){
  const encoded = encodeURIComponent(text);
  window.open(`https://t.me/share/url?url=&text=${encoded}`, "_blank", "noopener");
}

// Серверная фиксация лида с форм главной. Раньше эти формы только открывали
// Telegram-share, и заявка терялась, если попап заблокирован / нет Telegram /
// пользователь не дожал «отправить». Теперь лид пишется в Supabase+Telegram-бот
// через тот же серверный путь, что и форма аукционов, а Telegram-share — доп-канал.
async function postMainLead(payload){
  markCalcActedV1(); // уже пытается оставить заявку — больше не нужно подталкивать «отправить расчёт»
  try{
    const r = await fetch("/api/auctions?action=lead", {
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({...payload, page:location.href})   // с какой страницы пришла заявка
    });
    const data = await r.json().catch(() => ({}));
    return !!(r.ok && data.ok);
  }catch(e){ return false; }
}
function renderFormResult(form, ok){
  const lng = window.APEX_LANG || "ru";
  const title = ok
    ? (lng === "ro" ? "Cererea a fost trimisă!" : lng === "en" ? "Request sent!" : "Заявка отправлена!")
    : (lng === "ro" ? "Trimiteți prin Telegram" : lng === "en" ? "Send via Telegram" : "Отправьте через Telegram");
  const text = ok
    ? (lng === "ro" ? "Vă vom contacta în cel mai scurt timp. Am deschis și Telegram — puteți scrie direct."
      : lng === "en" ? "We'll get back to you shortly. We also opened Telegram — feel free to message us there."
      : "Мы свяжемся с вами в ближайшее время. Также открыли Telegram — можно написать напрямую.")
    : (lng === "ro" ? "Nu am putut trimite formularul. Am deschis Telegram cu mesajul — trimiteți-l, vă rugăm."
      : lng === "en" ? "We couldn't submit the form. We opened Telegram with your message — please send it."
      : "Не удалось отправить форму. Мы открыли Telegram с сообщением — отправьте его, пожалуйста.");
  form.innerHTML = `<div class="formSuccessV2"><div class="formSuccessIcon">${ok ? "✓" : "➤"}</div><p><strong>${title}</strong>${text}</p></div>`;
}

document.addEventListener("DOMContentLoaded", () => {
  const selectionForm = document.getElementById("selectionForm");
  if(selectionForm){
    // «Открыли форму заявки» — тут форма всегда на странице (не модалка, как на лоте), поэтому
    // сигнал интереса — первый реальный фокус в поле, не факт наличия формы на экране.
    selectionForm.addEventListener("focusin", () => { try{ if(window.apexTrack) window.apexTrack("lead_open"); }catch(e){} }, {once:true});
    selectionForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("leadName")?.value.trim() || "";
      const contact = document.getElementById("leadContact")?.value.trim() || "";
      const budget = document.getElementById("leadBudget")?.value.trim() || "";
      const car = document.getElementById("leadCar")?.value.trim() || "";
      const btn = selectionForm.querySelector("button[type=submit], button:not([type])");
      if(btn) btn.disabled = true;
      const comment = [budget ? `Бюджет: ${budget}` : "", car ? `Авто: ${car}` : ""].filter(Boolean).join("\n");
      // Сначала сохраняем лид на сервере (Supabase+Telegram-бот), затем открываем
      // Telegram-share как дополнительный канал. Успех показываем по факту ответа.
      const ok = await postMainLead({name, phone:contact, comment, source:"Подбор (сайт)"});
      openTelegramMessage([
        "Заявка на подбор авто | APEX AUTO", "",
        "Имя: " + (name || "-"),
        "Контакт: " + (contact || "-"),
        "Бюджет: " + (budget || "-"),
        "Авто: " + (car || "-")
      ].join("\n"));
      renderFormResult(selectionForm, ok);
    });
  }
});

document.addEventListener("DOMContentLoaded", () => {
  const contactForm = document.getElementById("contactQuickForm");
  if(!contactForm) return;

  contactForm.addEventListener("focusin", () => { try{ if(window.apexTrack) window.apexTrack("lead_open"); }catch(e){} }, {once:true});
  contactForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const name = document.getElementById("contactName")?.value.trim() || "";
    const phone = document.getElementById("contactPhone")?.value.trim() || "";
    const car = document.getElementById("contactCar")?.value.trim() || "";
    const comment = document.getElementById("contactMessage")?.value.trim() || "";
    const btn = contactForm.querySelector("button[type=submit], button:not([type])");
    if(btn) btn.disabled = true;

    const fullComment = [car ? `Автомобиль / ссылка: ${car}` : "", comment].filter(Boolean).join("\n");
    const ok = await postMainLead({name, phone, comment:fullComment, source:"Контакт (сайт)"});
    openTelegramMessage([
      "Контактный запрос | APEX AUTO", "",
      "Имя: " + (name || "-"),
      "Телефон / Telegram: " + (phone || "-"),
      "Автомобиль / ссылка: " + (car || "-"), "",
      "Задача:",
      comment || "-"
    ].join("\n"));
    renderFormResult(contactForm, ok);
  });
});

document.addEventListener("DOMContentLoaded", () => {
  const filter = document.querySelector(".hotFilterV101");
  const cards = Array.from(document.querySelectorAll(".hotOfferCardV101"));

  if(filter && cards.length){
    const matchCard = (card, filterName) => {
      if(filterName === "Все авто") return true;
      const text = (card.textContent || "").toLowerCase();
      const checks = {
        "Гибриды": ["hybrid", "plug-in", "гибрид"],
        "Электро": ["tesla", "electric", "электро"],
        "BMW": ["bmw"],
        "SUV": ["x5", "model y", "model x", "cr-v", "tiguan", "suv"],
        "Премиум": ["bmw", "tesla", "lincoln", "m3", "x5", "model x"]
      };
      return (checks[filterName] || []).some(token => text.includes(token));
    };

    filter.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if(!button) return;

      filter.querySelectorAll("button").forEach(item => item.classList.remove("active"));
      button.classList.add("active");

      const filterName = button.textContent.trim();
      cards.forEach(card => {
        card.hidden = !matchCard(card, filterName);
      });
    });
  }

  document.querySelectorAll(".examplesBtnV101").forEach(link => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const model = link.dataset.model || link.closest("article")?.querySelector("h3")?.textContent || "автомобилю";
      openTelegramMessage([
        "Здравствуйте! Хочу посмотреть реальные примеры по модели:",
        model,
        "",
        "Пришлите, пожалуйста, варианты с расчетом под ключ до Кишинева."
      ].join("\n"));
    });
  });
});


// v57: clean VIN / lot check Telegram handler
document.addEventListener("DOMContentLoaded", () => {
  const checkForm = document.getElementById("checkForm");
  const checkInput = document.getElementById("checkLot");

  if (checkForm && checkInput && !checkForm.dataset.v57Bound) {
    checkForm.dataset.v57Bound = "true";

    checkForm.addEventListener("submit", (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();

      const value = (checkInput.value || "").trim();

      if (!value) {
        checkInput.classList.add("inputErrorV57");
        checkInput.focus();
        const _lngV = window.APEX_LANG || "ru";
        checkInput.placeholder = _lngV === "ro" ? "Introduceți VIN, numărul lotului sau linkul" : _lngV === "en" ? "Enter VIN, lot number or link" : "Введите VIN, номер лота или ссылку";
        return false;
      }

      checkInput.classList.remove("inputErrorV57");

      const message = [
        "Бесплатная проверка автомобиля | APEX AUTO",
        "",
        "Здравствуйте! Хочу бесплатно проверить автомобиль перед покупкой.",
        "",
        "VIN / номер лота / ссылка:",
        value,
        "",
        "Проверьте, пожалуйста:",
        "• историю автомобиля",
        "• документы",
        "• повреждения",
        "• возможные риски",
        "• ориентировочную стоимость под ключ до Кишинева"
      ].join("\n");

      openTelegramMessage(message);
      const _lngCF = window.APEX_LANG || "ru";
      const _titleCF = _lngCF === "ro" ? "Telegram se deschide!" : _lngCF === "en" ? "Telegram is opening!" : "Telegram открывается!";
      const _textCF = _lngCF === "ro" ? "Trimiteți mesajul — și vom verifica mașina gratuit." : _lngCF === "en" ? "Send the message — and we'll check the car for free." : "Отправьте сообщение — и мы бесплатно проверим автомобиль.";
      checkForm.innerHTML = `<div class="formSuccessV2"><div class="formSuccessIcon">✓</div><p><strong>${_titleCF}</strong>${_textCF}</p></div>`;
      return false;
    }, true);
  }
});






// ═══════════════════════════════ CANADA CALCULATOR ════════════════════════════
let calcMode = "usa";
let selectedCanadaLocation = null;

const CANADA_OCEAN = {
  east: { suv: 950,  pickup: 1170, hazard: 150 },
  bc:   { suv: 1890, pickup: 2050, hazard: 0   }
};
const ROAD_KLAIPEDA = { sedan: 1600, crossover: 1750, large: 1900 };

function getRoadKlaipedaPrice(){
  const t = $("vehicleType")?.value || "sedan";
  if(t === "crossover") return ROAD_KLAIPEDA.crossover;
  if(t === "sedan" || t === "moto" || t === "atv" || t === "jetski") return ROAD_KLAIPEDA.sedan;
  return ROAD_KLAIPEDA.large; // suv, pickup, vanLarge
}
const CANADA_KEEPER_FEE = 300;
const CANADA_BANK_FEE = 100; // TD Bank wire commission
const BC_TO_MONTREAL_LAND = 1700; // land transport BC→Montreal (truck, all vehicles)

function getCadUsdRate(){ return Number($("cadUsd")?.value) || 0.6923; }

function isPickupType(){
  const t = $("vehicleType")?.value || "sedan";
  return t === "pickup" || t === "pickupLarge" || t === "pickupOversized";
}
function isGreenFuel(){ return ["hybrid","phev","electric"].includes($("fuel")?.value || "gasoline"); }

function getCanadaLocations(){
  const auctionVal = $("auction")?.value || "copart";
  return (window.CANADA_LOCATIONS || []).filter(l => l.auction === auctionVal);
}

function updateBcWarning(){
  const warn = $("bcWarningV400");
  if(warn) warn.hidden = true;
}

function updateCanadaLocation(){
  const select = $("location");
  if(!select) return;
  const idx = select.value;
  const locs = getCanadaLocations();
  selectedCanadaLocation = idx === "" ? null : (locs[Number(idx)] || null);

  const pvEl = $("portView");
  if(pvEl){
    if(!selectedCanadaLocation) pvEl.value = "—";
    else { const _lp = window.APEX_LANG||"ru"; const _kl = (_lp==="ru") ? "Клайпеда" : "Klaipeda"; const _mon = (_lp==="ru") ? "Монреаль" : "Montreal"; pvEl.value = selectedCanadaLocation.zone === "bc" ? `BC → ${_mon} → ${_kl}` : `${_mon} → ${_kl}`; }
  }
  const lvEl = $("landView");
  if(lvEl){
    if(!selectedCanadaLocation){ lvEl.value = "0"; }
    else{
      const ip = isPickupType();
      const cad = ip ? selectedCanadaLocation.dispatchPickupCad : selectedCanadaLocation.dispatchSuvCad;
      const offsite = $("offsite")?.checked ? 100 : 0;
      lvEl.value = Math.round(cad * 0.90 + offsite).toString();
    }
  }
  updateBcWarning();
}

function initCanadaLocations(){
  const auctionVal = $("auction")?.value || "copart";
  const select = $("location");
  if(!select) return;
  const locs = (window.CANADA_LOCATIONS || []).filter(l => l.auction === auctionVal);
  select.innerHTML = '<option value="">Выбери локацию</option>';
  const PROVINCE_NAMES = {
    BC:"British Columbia", AB:"Alberta", SK:"Saskatchewan", MB:"Manitoba",
    ON:"Ontario", QC:"Québec", NS:"Nova Scotia", NB:"New Brunswick", NF:"Newfoundland & Labrador"
  };
  const groups = {};
  locs.forEach((loc, i) => {
    if(!groups[loc.province]) groups[loc.province] = [];
    groups[loc.province].push({loc, i});
  });
  Object.entries(groups).forEach(([prov, items]) => {
    const grp = document.createElement("optgroup");
    grp.label = (PROVINCE_NAMES[prov] || prov) + " (" + prov + ")";
    items.forEach(({loc, i}) => {
      const o = document.createElement("option");
      o.value = String(i);
      o.textContent = loc.name.replace(/^(Copart |IAA )/i, "");
      grp.appendChild(o);
    });
    select.appendChild(grp);
  });
  if(locs.length) select.value = "0";
  refreshGlassSelect(select);
  updateCanadaLocation();
}

function showRateFields(){
  const u = document.getElementById("rateUsdWrapV405");
  const e = document.getElementById("rateEurWrapV405");
  if(u) u.style.opacity = "1";
  if(e) e.style.opacity = "1";
}

async function fetchMdlRates(){
  const src = document.getElementById("mdlRateSourceV404");
  try {
    const r = await fetch("/api/content?rates=1");
    if(!r.ok) throw new Error("fetch failed");
    const data = await r.json();
    const usdMdl = data?.usdMdl;
    const eurMdl = data?.eurMdl;
    if(usdMdl && $("usdMdl")){ $("usdMdl").value = usdMdl.toFixed(2); }
    if(eurMdl && $("eurMdl")){ $("eurMdl").value = eurMdl.toFixed(2); }
    showRateFields();
    if(usdMdl || eurMdl){ if(src) src.textContent = "· live"; calculate(); }
    else showRateFields();
  } catch(e){
    if(src) src.textContent = "";
    showRateFields();
  }
}

async function fetchCadRate(){
  const src = document.getElementById("cadRateSourceV401");
  try {
    const r = await fetch("https://api.frankfurter.app/latest?from=CAD&to=USD");
    if(!r.ok) throw new Error("fetch failed");
    const data = await r.json();
    const rate = data?.rates?.USD;
    if(rate && $("cadUsd")){
      $("cadUsd").value = rate.toFixed(4);
      if(src) src.textContent = "· live";
    }
  } catch(e){
    if(src) src.textContent = "· fallback";
  }
  calculateCanada();
}

function calculateCanada(){
  if(!$("calcForm")) return;
  updateCanadaLocation();

  const cadRate = getCadUsdRate();
  const lot = num("lotPrice");
  const afd = calculateAuctionFeeFor(lot, $("auction")?.value || "copart", true); // Канада — без надбавки US_AUCTION_FEE_SURCHARGE
  const auctionFee = afd.total;
  $("auctionFeeView").value = Math.round(auctionFee).toString();

  const ip = isPickupType();
  const isGreen = isGreenFuel();
  const zone = selectedCanadaLocation?.zone || "east";

  // BC cars always go by truck to Montreal, then ship east — use east ocean rates for all BC
  const isBcGreen = zone === "bc" && isGreen;
  const oceanRates = zone === "bc" ? CANADA_OCEAN.east : CANADA_OCEAN[zone];

  const dispatchCad = selectedCanadaLocation
    ? (ip ? selectedCanadaLocation.dispatchPickupCad : selectedCanadaLocation.dispatchSuvCad)
    : 0;
  const offsiteFee = $("offsite")?.checked ? 100 : 0;
  let dispatch, bankFee;
  if(zone === "bc"){
    dispatch = BC_TO_MONTREAL_LAND + offsiteFee;
    bankFee = 0;
  } else {
    const dispatchBase = Math.round(dispatchCad * 0.90);
    dispatch = dispatchBase + offsiteFee;
    bankFee = dispatchBase > 0 ? CANADA_BANK_FEE : 0;
  }
  const keeperFees = CANADA_KEEPER_FEE;
  const oceanBase = (ip ? oceanRates.pickup : oceanRates.suv) + (($("vehicleType")?.value === "minivan") ? 100 : 0);   // минивен: как внедорожник + $100 к морю
  const hazardFee = isGreen ? 150 : 0;
  const roadKlaipeda = getRoadKlaipedaPrice();
  const insurance = Math.max(100, (lot + auctionFee) * 0.01);
  const company = companyFee(auctionFee);
  const payMdl = ($("paymentFee") ? $("paymentFee").checked : true);
  const paymentFee = payMdl ? ApexCalc.paymentFeeFor(lot, auctionFee) : 0;
  const brokerUtilMdl = payMdl ? 2000 : 0; // брокер + утиль сбор, фикс 2000 MDL, при оплате в MDL
  // Комиссия канадской компании (Tyras): минимум $300, для лотов дороже
  // $15,000 — 2% от цены лота.
  const canadaFee = Math.max(300, lot * 0.02);

  // Таможенная база для Канады — всё до Клайпеды: лот + аукционный сбор + море
  // (подтверждено Федором). У мото — НДС 27% от (лот + сбор + СУША), суша в Канаде —
  // это dispatch (наземная доставка до терминала в Монреале/BC), аналог «land» в США.
  const customsBaseMdl = usdToMdl(lot + auctionFee + oceanBase + hazardFee);
  const landBaseMdl = usdToMdl(lot + auctionFee + dispatch);
  const customs = customsMdl(customsBaseMdl, customsBaseMdl, landBaseMdl);

  const totalUsdPart = lot + auctionFee + dispatch + bankFee + keeperFees + oceanBase + hazardFee + roadKlaipeda + insurance + company + canadaFee + paymentFee;
  const totalMdl = usdToMdl(totalUsdPart) + customs.total + brokerUtilMdl;
  const totalUsd = mdlToUsd(totalMdl);

  const route = selectedCanadaLocation
    ? selectedCanadaLocation.name + " (" + selectedCanadaLocation.province + ")"
    : "Локация не выбрана";

  $("total").textContent = currency === "mdl" ? moneyMdl(totalMdl) : currency === "eur" ? moneyEur(mdlToEur(totalMdl)) : moneyUsd(totalUsd);
  $("subTotal").textContent = `${moneyUsd(totalUsd)} / ${moneyMdl(totalMdl)} / ${moneyEur(mdlToEur(totalMdl))}`;
  if(!(Number($("lotPrice")?.value) > 0)){ $("total").textContent = (window.APEX_LANG === "ro" ? "Introduceți prețul lotului" : window.APEX_LANG === "en" ? "Enter the lot price" : "Введите стоимость лота"); $("subTotal").textContent = ""; }
  $("chosenRoute").textContent = route;
  if($("auctionBadge")) $("auctionBadge").textContent = ($("auction")?.value || "copart").toUpperCase();
  const _lngCA = window.APEX_LANG || "ru";
  const _roCA = _lngCA === "ro", _enCA = _lngCA === "en";
  // Срок из Канады (Федор 25.09.2026): восток 1,5–2 мес., Альберта/Саскачеван 2 мес., Британская Колумбия 2,5 мес.
  const _prov = selectedCanadaLocation?.province || "";
  const _wk = zone === "bc" ? "10–11" : (_prov === "AB" || _prov === "SK") ? "8–9" : "6–8";
  if($("deliveryTimeV366")) $("deliveryTimeV366").textContent = _wk + (_roCA ? " săptămâni" : _enCA ? " weeks" : " недель");

  // update portView to reflect actual ocean route
  const pvEl = $("portView");
  if(pvEl && selectedCanadaLocation){
    pvEl.value = zone === "bc"
      ? (_roCA ? "BC → Montreal → Klaipeda" : _enCA ? "BC → Montreal → Klaipeda" : "BC → Монреаль → Клайпеда")
      : (_roCA ? "Montreal → Klaipeda" : _enCA ? "Montreal → Klaipeda" : "Монреаль → Клайпеда");
  }

  const zoneLabel = zone === "bc"
    ? (_roCA ? "BC → Montreal → Klaipeda" : _enCA ? "BC → Montreal → Klaipeda" : "BC → Монреаль → Клайпеда")
    : (_roCA ? "Montreal → Klaipeda" : _enCA ? "Montreal → Klaipeda" : "Монреаль → Клайпеда");
  const hazardBadge = hazardFee > 0 ? ` <span class="rowBadgeV374" data-type="danger">Опасный груз</span>` : "";
  const offsiteBadge = offsiteFee > 0 ? ` <span class="rowBadgeV374" data-type="offsite">Offsite</span>` : "";
  const dispatchDetail = zone === "bc"
    ? (_roCA ? "auto-carrier BC → Montreal" : _enCA ? "auto carrier BC → Montreal" : "автовоз BC → Монреаль")
    : "";
  // Канада (Федор 29.09.2026): вся канадская логистика до Клайпеды (включая море) оплачивается
  // сразу, одним платежом — не только ставка+сбор, как в США. Позже, при получении в Кишинёве, —
  // только дорога от Клайпеды, таможня, страховка и наша комиссия.
  const payNowRows = [
    ["Стоимость лота",          lot,        "",             "usd"],
    ["Аукционный сбор",         auctionFee, afd.detail,     "usd"],
    ["Доставка по Канаде",      dispatch,   "", "usd", offsiteBadge],
  ];
  if(bankFee > 0) payNowRows.push(["Комиссия банка TD", bankFee, "", "usd"]);
  payNowRows.push(["Услуги канадской компании", canadaFee, "", "usd", "", "2% от стоимости лота, минимум $300"]);
  payNowRows.push(["Складирование и погрузка", keeperFees, "", "usd"]);
  payNowRows.push(["Морская перевозка", oceanBase + hazardFee, "", "usd", hazardBadge]);
  if(paymentFee > 0) payNowRows.push(["Комиссия на оплату", paymentFee, "", "usd", "", "1% от ставки и аукционного сбора (минимум $50) при оплате в MDL"]);
  const payLaterRows = [
    ["Дорога Клайпеда → Кишинёв",  roadKlaipeda, "",                              "usd"],
    ["Страховка",                   insurance,    "",                              "usd"],
    ["Комиссия",                    company,      "",                              "usd"],
    ["Таможенные платежи",          customs.total - (customs.luxury || 0), "", "mdl", "", customs.text]
  ];
  if(brokerUtilMdl > 0) payLaterRows.push(["Брокер + утиль сбор", brokerUtilMdl, "", "mdl", "", "Фиксированный сбор 2000 MDL при оплате в MDL"]);

  const lng = window.APEX_LANG || "ru";
  if(customs.luxury > 0){
    const ro = lng==="ro", en = lng==="en";
    const luxLabel = ro ? "Acciză suplimentară de lux" : en ? "Additional luxury excise" : "Доп. акциз люкс";
    const luxBaseStr = Math.round(customs.luxuryBase).toLocaleString("ru-RU");
    const luxNote = ro
      ? `se calculează din lot + licitație + mare: ${luxBaseStr} MDL · ${customs.luxuryPct}%`
      : en
      ? `calculated from lot + auction fee + sea: ${luxBaseStr} MDL · ${customs.luxuryPct}%`
      : `считается от лот + аукцион + море: ${luxBaseStr} MDL · ${customs.luxuryPct}%`;
    payLaterRows.push([luxLabel, customs.luxury, "", "mdl", "", luxNote]);
  }

  const rows = [...payNowRows, ...payLaterRows];
  $("breakdown").innerHTML =
    calcSectionHeader("Оплата после покупки лота", usdRowsSum(payNowRows)) + payNowRows.map(r => row(...r)).join("") +
    calcSectionHeader("Оплата при получении (~2 мес.)", Math.max(0, totalUsd - usdRowsSum(payNowRows))) + payLaterRows.map(r => row(...r)).join("");
  lastCalc = { route, totalUsd, totalMdl, rows, lot, auction: $("auction")?.value, importedLot: lastImportedLot, smartAdvice: "", bidAdvice: "", isCanada: true };
  try{ if(calcTouchedV1 && !window.__calcResultSent && totalUsd > 0){ window.__calcResultSent = 1; if(window.apexTrack) window.apexTrack("calc_result"); } }catch(e){}
  updateShare();
}

function setCadRateRowVisible(visible){
  const el = document.querySelector(".cadRateRowV401");
  if(el) el.style.display = visible ? "" : "none";
}

function switchCalcMode(mode){
  calcMode = mode;
  document.querySelectorAll(".countryBtn").forEach(b => b.classList.toggle("active", b.dataset.mode === mode));
  const form = $("calcForm");
  if(!form) return;

  const manheimOpt = $("auction")?.querySelector('option[value="manheim"]');

  if(mode === "canada"){
    form.classList.add("calcModeCanada");
    if(manheimOpt) manheimOpt.hidden = true;
    if($("auction")?.value === "manheim"){ $("auction").value = "copart"; refreshGlassSelect($("auction")); }
    const pl = document.getElementById("portViewLabelV400");
    if(pl) pl.textContent = "Океанский маршрут";
    const ll = document.getElementById("landViewLabelV400");
    if(ll) ll.textContent = "Доставка по Канаде, $";
    if($("bcWarningV400")) $("bcWarningV400").hidden = true;
    setCadRateRowVisible(true);
    initCanadaLocations();
    fetchCadRate(); // async: подгружает курс TD Bank, затем пересчитывает
  } else {
    form.classList.remove("calcModeCanada");
    if(manheimOpt) manheimOpt.hidden = false;
    const pl = document.getElementById("portViewLabelV400");
    if(pl) pl.textContent = "Порт отправки";
    const ll = document.getElementById("landViewLabelV400");
    if(ll) ll.textContent = "Доставка по суше, $";
    if($("bcWarningV400")) $("bcWarningV400").hidden = true;
    setCadRateRowVisible(false);
    initLocations();
    calculate();
  }
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".countryBtn").forEach(b =>
    b.addEventListener("click", () => switchCalcMode(b.dataset.mode))
  );
  // пересчёт при ручном изменении курса CAD
  if($("cadUsd")) $("cadUsd").addEventListener("input", () => { if(calcMode==="canada") calculateCanada(); });
});

// ---- «Захват брошенного расчёта» (30.09.2026, Федор: exit-intent, лёгкий ненавязчивый пуш) ----
// calculate() запускается уже при загрузке страницы с дефолтными полями — lastCalc существует
// почти всегда, поэтому триггером служит НЕ «есть расчёт», а «человек реально трогал калькулятор»
// (calcTouchedV1). Десктоп-only (курсор к верхней границе окна — на телефоне курсора нет), один
// раз за сессию, не показываем тем, кто уже оставил заявку или сам нажал «Скопировать»/«Поделиться».
let calcTouchedV1 = false, calcActedV1 = false, calcExitShownV1 = false;
function markCalcTouchedV1(){
  if(window.__apexGeoApplying) return;   // порт подставила геолокация (geo.js), а не посетитель
  // «Пользовались калькулятором» — первое реальное касание за визит (аналитика, Федор 09.10.2026:
  // «что людям интересно»); calcTouchedV1 и так уже «первое касание», просто довесили трекинг.
  if(!calcTouchedV1){ try{ if(window.apexTrack) window.apexTrack("calc_use"); }catch(e){} }
  calcTouchedV1 = true;
}
function markCalcActedV1(){ calcActedV1 = true; }
function showCalcExitPushV1(){
  if(calcExitShownV1 || !calcTouchedV1 || calcActedV1 || !lastCalc) return;
  try{ if(sessionStorage.getItem("apexCalcExitPushV1")) return; sessionStorage.setItem("apexCalcExitPushV1", "1"); }catch(e){}
  calcExitShownV1 = true;
  const lng = window.APEX_LANG || "ru";
  const msg = lng === "ro" ? "Nu pierdeți calculul — trimiteți-l în Telegram"
    : lng === "en" ? "Don't lose your estimate — send it to Telegram"
    : "Не теряйте расчёт — отправьте его себе в Telegram";
  const btnTxt = lng === "ro" ? "Trimite" : lng === "en" ? "Send" : "Отправить";
  const el = document.createElement("div");
  el.id = "calcExitPushV1";
  el.innerHTML = `<span>🚗 ${msg} <b>${moneyUsd(lastCalc.totalUsd)}</b></span><div class="calcExitBtnsV1"><a href="#" id="calcExitSendV1">${btnTxt}</a><button type="button" id="calcExitCloseV1" aria-label="Закрыть">&times;</button></div>`;
  document.body.appendChild(el);
  // Отступ сверху — под реальной высотой шапки (sticky-хедер на 821–1290px ужимается по-другому,
  // см. CLAUDE.md «шапка ужимается» — поэтому высоту берём из DOM, а не захардкоженным числом).
  // Ставим inline top ПОСЛЕ первого кадра (пока элемент ещё на -80 из CSS) — иначе анимация выезда
  // сверху не сыграет (inline-стиль перебивал бы дефолт ещё до начала transition).
  requestAnimationFrame(() => {
    const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom || 0;
    el.style.top = `${Math.max(18, headerBottom + 12)}px`;
    el.classList.add("calcExitShowV1");
  });
  const closePush = () => { el.classList.remove("calcExitShowV1"); setTimeout(() => el.remove(), 300); };
  document.getElementById("calcExitCloseV1").addEventListener("click", closePush);
  document.getElementById("calcExitSendV1").addEventListener("click", e => { e.preventDefault(); markCalcActedV1(); openTelegramMessage(textCalc()); closePush(); });
  setTimeout(closePush, 12000);
}
if(window.matchMedia && window.matchMedia("(hover:hover) and (pointer:fine)").matches){
  let exitArmedV1 = false;
  setTimeout(() => { exitArmedV1 = true; }, 8000); // не дёргать за случайное движение курсора сразу после загрузки
  document.addEventListener("mouseleave", e => {
    if(exitArmedV1 && e.clientY <= 0 && !e.relatedTarget) showCalcExitPushV1();
  });
}
