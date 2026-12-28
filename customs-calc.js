/* Калькулятор растаможки (акциз по правилам 2027) — /kalkulyator-rastamozhki, /ro/calculator-vamuire-auto, /en/customs-calculator-moldova.
   Считает ТОЛЬКО то, что считает и основной калькулятор сайта (ApexCalc.customsMdl, calc-core.js): акциз по объёму/типу топлива/возрасту,
   электро — по массе, plug-in −25%, налог на роскошь (стоимость от 600 000 лей). Никаких своих ставок здесь нет. */
(function(){
  "use strict";
  var $ = function(id){ return document.getElementById(id); };
  var form = $("ccForm"); if(!form || !window.ApexCalc) return;
  var DICT = {"ru": {"rateNote": "Курс НБМ: 1 USD = {usd} лей, 1 EUR = {eur} лей", "errCc": "Укажите объём двигателя от 300 до 12 000 см³.", "errKg": "Укажите массу от 500 до 8 000 кг.", "fIce": "Ставка {rate} лей/см³ × {cc} см³ = {sum} лей", "fEv": "Ставка {rate} лей/кг × {kg} кг = {sum} лей", "fDisc": "С учётом скидки {pct}%.", "luxNote": "Ступень налога на роскошь: {pct}%", "age": "Возраст на момент ввоза: {age} лет (группа {band}); считается как {year} минус год выпуска."}, "ro": {"rateNote": "Cursul BNM: 1 USD = {usd} lei, 1 EUR = {eur} lei", "errCc": "Indicați capacitatea motorului între 300 și 12 000 cm³.", "errKg": "Indicați masa între 500 și 8 000 kg.", "fIce": "Tarif {rate} lei/cm³ × {cc} cm³ = {sum} lei", "fEv": "Tarif {rate} lei/kg × {kg} kg = {sum} lei", "fDisc": "Cu reducerea de {pct}%.", "luxNote": "Treapta taxei de lux: {pct}%", "age": "Vârsta la momentul importului: {age} ani (grupa {band}); se calculează ca {year} minus anul fabricației."}, "en": {"rateNote": "NBM rate: 1 USD = {usd} lei, 1 EUR = {eur} lei", "errCc": "Enter an engine size from 300 to 12,000 cm³.", "errKg": "Enter a weight from 500 to 8,000 kg.", "fIce": "Rate {rate} lei/cm³ × {cc} cm³ = {sum} lei", "fEv": "Rate {rate} lei/kg × {kg} kg = {sum} lei", "fDisc": "With a {pct}% discount.", "luxNote": "Luxury tax step: {pct}%", "age": "Age at import: {age} years (group {band}); calculated as {year} minus the year of manufacture."}};   // строки интерфейса (инлайн-скрипты закрыты CSP, поэтому словарь здесь)
  var LANG = document.documentElement.lang === "ro" ? "ro" : document.documentElement.lang === "en" ? "en" : "ru";
  var I = DICT[LANG];
  var LOCALE = LANG === "en" ? "en-US" : LANG === "ro" ? "ro-RO" : "ru-RU";
  var RULES = "2027";
  var base = Math.max(2027, new Date().getFullYear());          // как CUSTOMS_YEAR в calc-core
  var rates = {usd: 18.7767, eur: 20.0732};                       // запасные значения; живые — курс НБМ из /api/content?rates=1
  var fmt = function(n, d){ return new Intl.NumberFormat(LOCALE, {maximumFractionDigits: d == null ? 0 : d, minimumFractionDigits: d == null ? 0 : d}).format(n); };

  // годы выпуска: от года ввоза до (год ввоза − 29): старше 30 лет — особые правила, см. /customs
  var ySel = $("ccYear");
  for(var y = base; y >= base - 29; y--){ var o = document.createElement("option"); o.value = String(y); o.textContent = String(y); ySel.appendChild(o); }
  ySel.value = String(base - 3);

  fetch("/api/content?rates=1").then(function(r){ return r.json(); }).then(function(d){
    if(d && d.usdBnm > 0 && d.eurBnm > 0){ rates = {usd: d.usdBnm, eur: d.eurBnm}; }
    $("ccRate").textContent = I.rateNote.replace("{usd}", fmt(rates.usd, 2)).replace("{eur}", fmt(rates.eur, 2));
    calc();
  }).catch(function(){ $("ccRate").textContent = I.rateNote.replace("{usd}", fmt(rates.usd, 2)).replace("{eur}", fmt(rates.eur, 2)); });

  function yrs(n){
    if(LANG === "en") return n === 1 ? "year" : "years";
    if(LANG === "ro") return n === 1 ? "an" : "ani";
    var m = n % 100, d = n % 10; return m >= 11 && m <= 14 ? "лет" : d === 1 ? "год" : d >= 2 && d <= 4 ? "года" : "лет";
  }
  function bandOf(age){ return age <= 2 ? "0–2" : age <= 4 ? "3–4" : age <= 6 ? "5–6" : age >= 20 ? "20+" : String(age); }
  function val(id){ return Number(String($(id).value).replace(/\s/g, "").replace(",", ".")); }

  function calc(){
    var fuel = $("ccFuel").value, year = Number($("ccYear").value);
    var isEv = fuel === "electric";
    $("ccCcRow").hidden = isEv; $("ccKgRow").hidden = !isEv;
    var cc = val("ccCc"), kg = val("ccKg");
    var out = $("ccOut"), err = $("ccErr");
    err.textContent = "";
    if(!isEv && !(cc >= 300 && cc <= 12000)){ out.hidden = true; if($("ccCc").value) err.textContent = I.errCc; return; }
    if(isEv && !(kg >= 500 && kg <= 8000)){ out.hidden = true; if($("ccKg").value) err.textContent = I.errKg; return; }
    var cur = $("ccCur").value, v = val("ccValue");
    var valMdl = v > 0 ? (cur === "usd" ? v * rates.usd : cur === "eur" ? v * rates.eur : v) : 0;
    var r = window.ApexCalc.customsMdl(valMdl, valMdl, {vehicleType: "sedan", fuel: fuel, engineLiters: isEv ? 2 : cc / 1000, year: year, curbKg: isEv ? kg : 0, rules: RULES});
    var age = Math.max(0, base - year);
    var total = r.total, excise = r.baseExcise, lux = r.luxury;
    var rows = [];
    var formula;
    if(isEv) formula = I.fEv.replace("{rate}", fmt(r.rate, 2)).replace("{kg}", fmt(r.kg)).replace("{sum}", fmt(excise, 0));
    else{
      formula = I.fIce.replace("{rate}", fmt(r.rate, 2)).replace("{cc}", fmt(r.cc)).replace("{sum}", fmt(excise, 0));
      if(r.discount && r.discount < 1) formula += " " + I.fDisc.replace("{pct}", fmt(Math.round((1 - r.discount) * 100)));
    }
    $("ccExcise").textContent = fmt(excise, 0);
    $("ccFormula").textContent = formula;
    $("ccLuxRow").hidden = !(lux > 0);
    $("ccLux").textContent = fmt(lux, 0);
    $("ccLuxNote").textContent = lux > 0 ? I.luxNote.replace("{pct}", String(r.luxuryPct)) : "";
    $("ccTotal").textContent = fmt(total, 0);
    $("ccTotalAlt").textContent = "≈ " + fmt(total / rates.eur, 0) + " € · ≈ " + fmt(total / rates.usd, 0) + " $";
    $("ccAge").textContent = I.age.replace("{age} years", age + " " + yrs(age)).replace("{age} ani", age + " " + yrs(age)).replace("{age} лет", age + " " + yrs(age)).replace("{age}", String(age)).replace("{band}", bandOf(age)).replace("{year}", String(base));
    out.hidden = false;
  }
  form.addEventListener("input", calc);
  form.addEventListener("change", calc);
  form.addEventListener("submit", function(e){ e.preventDefault(); calc(); });
  calc();
})();
