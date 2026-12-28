/* Калькулятор растаможки (по правилам 2027) — /kalkulyator-rastamozhki, /ro/calculator-vamuire-auto, /en/customs-calculator-moldova.
   Пошаговый (как у rapidasig.md): двигатель → год → объём/масса и таможенная стоимость → результат.
   Акциз и налог на роскошь — ApexCalc.customsMdl из calc-core.js (своих ставок нет). Сбор за таможенные процедуры: 0,4% таможенной стоимости,
   не более 36 087 лей — по данным калькулятора rapidasig.md (29.12.2026); ⚠️ Федору подтвердить по закону. */
(function(){
  "use strict";
  var $ = function(id){ return document.getElementById(id); };
  if(!$("ccWiz") || !window.ApexCalc) return;
  var DICT = {"ru": {"rateNote": "Курс НБМ: 1 USD = {usd} лей, 1 EUR = {eur} лей", "errCc": "Укажите объём двигателя от 300 до 12 000 см³.", "errKg": "Укажите массу от 500 до 8 000 кг.", "fIce": "Ставка {rate} лей/см³ × {cc} см³ = {sum} лей", "fEv": "Ставка {rate} лей/кг × {kg} кг = {sum} лей", "fDisc": "С учётом скидки {pct}%.", "luxNote": "Ступень налога на роскошь: {pct}%", "age": "Возраст на момент ввоза: {age} (группа {band}); считается как {year} минус год выпуска.", "ageNow": "Возраст на момент ввоза: {age}"}, "ro": {"rateNote": "Cursul BNM: 1 USD = {usd} lei, 1 EUR = {eur} lei", "errCc": "Indicați capacitatea motorului între 300 și 12 000 cm³.", "errKg": "Indicați masa între 500 și 8 000 kg.", "fIce": "Tarif {rate} lei/cm³ × {cc} cm³ = {sum} lei", "fEv": "Tarif {rate} lei/kg × {kg} kg = {sum} lei", "fDisc": "Cu reducerea de {pct}%.", "luxNote": "Treapta taxei de lux: {pct}%", "age": "Vârsta la momentul importului: {age} (grupa {band}); se calculează ca {year} minus anul fabricației.", "ageNow": "Vârsta la momentul importului: {age}"}, "en": {"rateNote": "NBM rate: 1 USD = {usd} lei, 1 EUR = {eur} lei", "errCc": "Enter an engine size from 300 to 12,000 cm³.", "errKg": "Enter a weight from 500 to 8,000 kg.", "fIce": "Rate {rate} lei/cm³ × {cc} cm³ = {sum} lei", "fEv": "Rate {rate} lei/kg × {kg} kg = {sum} lei", "fDisc": "With a {pct}% discount.", "luxNote": "Luxury tax step: {pct}%", "age": "Age at import: {age} (group {band}); calculated as {year} minus the year of manufacture.", "ageNow": "Age at import: {age}"}};   // строки интерфейса (инлайн-скрипты закрыты CSP, поэтому словарь здесь)
  var LANG = document.documentElement.lang === "ro" ? "ro" : document.documentElement.lang === "en" ? "en" : "ru";
  var I = DICT[LANG];
  var LOCALE = LANG === "en" ? "en-US" : LANG === "ro" ? "ro-RO" : "ru-RU";
  var RULES = "2027";
  var FEE_PCT = 0.004, FEE_CAP_MDL = 36087;
  var base = Math.max(2027, new Date().getFullYear());          // как CUSTOMS_YEAR в calc-core: возраст = год ввоза − год выпуска
  var rates = {usd: 18.7767, eur: 20.0732};                       // запасные; живые — курс НБМ из /api/content?rates=1
  var st = {fuel: "", year: 0, cur: "eur"};
  var shown = false;
  var fmt = function(n, d){ return new Intl.NumberFormat(LOCALE, {maximumFractionDigits: d == null ? 0 : d, minimumFractionDigits: d == null ? 0 : d}).format(n); };
  var $$ = function(sel, root){ return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  function val(id){ return Number(String($(id).value).replace(/\s/g, "").replace(",", ".")); }
  function yrs(n){
    if(LANG === "en") return n + (n === 1 ? " year" : " years");
    if(LANG === "ro") return n + (n === 1 ? " an" : " ani");
    if(n === 0) return "меньше года";
    var m = n % 100, d = n % 10; return n + " " + (m >= 11 && m <= 14 ? "лет" : d === 1 ? "год" : d >= 2 && d <= 4 ? "года" : "лет");
  }
  function bandOf(age){ return age <= 2 ? "0–2" : age <= 4 ? "3–4" : age <= 6 ? "5–6" : age >= 20 ? "20+" : String(age); }

  // годы: чипы — первые 12, остальные (до base−29) — в списке «Другой год»; старше 30 лет — особые правила, см. «Растаможку»
  var chips = $("ccYears"), more = $("ccYearMore");
  for(var y = base; y >= base - 29; y--){
    if(base - y < 12){ var b = document.createElement("button"); b.type = "button"; b.dataset.year = String(y); b.textContent = String(y); b.setAttribute("aria-pressed", "false"); chips.appendChild(b); }
    else { var o = document.createElement("option"); o.value = String(y); o.textContent = String(y); more.appendChild(o); }
  }

  function refreshRate(){ $("ccRate").textContent = I.rateNote.replace("{usd}", fmt(rates.usd, 2)).replace("{eur}", fmt(rates.eur, 2)); }
  refreshRate();
  fetch("/api/content?rates=1").then(function(r){ return r.json(); }).then(function(d){
    if(d && d.usdBnm > 0 && d.eurBnm > 0) rates = {usd: d.usdBnm, eur: d.eurBnm};
    refreshRate(); calc();
  }).catch(function(){});

  function setPressed(list, el){ list.forEach(function(b){ b.setAttribute("aria-pressed", b === el ? "true" : "false"); }); }
  $("ccFuels").addEventListener("click", function(e){
    var b = e.target.closest("button[data-fuel]"); if(!b) return;
    st.fuel = b.dataset.fuel; setPressed($$("#ccFuels button"), b);
    var ev = st.fuel === "electric"; $("ccCcRow").hidden = ev; $("ccKgRow").hidden = !ev;
    $("ccS3").hidden = false; if(st.year) $("ccS4").hidden = false;
    calc();
  });
  chips.addEventListener("click", function(e){
    var b = e.target.closest("button[data-year]"); if(!b) return;
    st.year = Number(b.dataset.year); setPressed($$("#ccYears button"), b); more.value = "";
    yearPicked();
  });
  more.addEventListener("change", function(){
    if(!more.value) return; st.year = Number(more.value); setPressed($$("#ccYears button"), null); yearPicked();
  });
  function yearPicked(){
    var age = Math.max(0, base - st.year);
    $("ccAgeNow").textContent = I.ageNow.replace("{age}", yrs(age));
    $("ccS4").hidden = false; calc();
  }
  document.addEventListener("click", function(e){
    var f = e.target.closest && e.target.closest("#ccWiz button[data-cc], #ccWiz button[data-kg]"); if(!f) return;
    if(f.dataset.cc) $("ccCc").value = f.dataset.cc; else $("ccKg").value = f.dataset.kg; calc();
  });
  $("ccCurSeg").addEventListener("click", function(e){
    var b = e.target.closest("button[data-cur]"); if(!b) return;
    st.cur = b.dataset.cur; setPressed($$("#ccCurSeg button"), b); calc();
  });
  $("ccWiz").addEventListener("input", calc);

  function calc(){
    var out = $("ccOut"), err = $("ccErr"); err.textContent = "";
    if(!st.fuel || !st.year){ out.hidden = true; return; }
    var isEv = st.fuel === "electric", cc = val("ccCc"), kg = val("ccKg");
    if(!isEv && !(cc >= 300 && cc <= 12000)){ out.hidden = true; if($("ccCc").value) err.textContent = I.errCc; return; }
    if(isEv && !(kg >= 500 && kg <= 8000)){ out.hidden = true; if($("ccKg").value) err.textContent = I.errKg; return; }
    var v = val("ccValue"), hasVal = v > 0;
    var valMdl = hasVal ? (st.cur === "usd" ? v * rates.usd : st.cur === "eur" ? v * rates.eur : v) : 0;
    var r = window.ApexCalc.customsMdl(valMdl, valMdl, {vehicleType: "sedan", fuel: st.fuel, engineLiters: isEv ? 2 : cc / 1000, year: st.year, curbKg: isEv ? kg : 0, rules: RULES});
    var excise = r.baseExcise, lux = r.luxury;
    var fee = hasVal ? Math.min(valMdl * FEE_PCT, FEE_CAP_MDL) : 0;
    var all = excise + lux + fee;
    var age = Math.max(0, base - st.year);
    var formula = isEv ? I.fEv.replace("{rate}", fmt(r.rate, 2)).replace("{kg}", fmt(r.kg)).replace("{sum}", fmt(excise, 0))
                       : I.fIce.replace("{rate}", fmt(r.rate, 2)).replace("{cc}", fmt(r.cc)).replace("{sum}", fmt(excise, 0));
    if(!isEv && r.discount && r.discount < 1) formula += ". " + I.fDisc.replace("{pct}", fmt(Math.round((1 - r.discount) * 100)));
    $("ccExcise").textContent = fmt(excise, 0); $("ccFormula").textContent = formula;
    $("ccFeeRow").hidden = !hasVal; $("ccFee").textContent = fmt(fee, 0);
    $("ccLuxRow").hidden = !(lux > 0); $("ccLux").textContent = fmt(lux, 0); $("ccLuxNote").textContent = lux > 0 ? I.luxNote.replace("{pct}", String(r.luxuryPct)) : "";
    $("ccAll").textContent = fmt(all, 0);
    $("ccTotal").textContent = fmt(all, 0);
    $("ccTotalAlt").textContent = "≈ " + fmt(all / rates.eur, 0) + " € · ≈ " + fmt(all / rates.usd, 0) + " $";
    $("ccNoVal").hidden = hasVal;
    $("ccGrandRow").hidden = !hasVal;
    if(hasVal){ $("ccGrand").textContent = "≈ " + fmt((valMdl + all) / rates.eur, 0) + " € · " + fmt(valMdl + all, 0) + " " + (LANG === "ru" ? "лей" : "lei"); }
    $("ccAge").textContent = I.age.replace("{age}", yrs(age)).replace("{band}", bandOf(age)).replace("{year}", String(base));
    var wasHidden = out.hidden; out.hidden = false;
    if(wasHidden && !shown && window.matchMedia("(max-width:760px)").matches){ shown = true; setTimeout(function(){ try{ out.scrollIntoView({behavior: "smooth", block: "start"}); }catch(_){} }, 150); }
  }
})();
