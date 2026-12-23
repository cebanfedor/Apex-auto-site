/* 24.12.2026 (Федор: «видеть откуда клиент приходит по IP — открывать сайт на удобном языке и доставку по ближайшему порту,
   для Румынии — Роттердам, а не Констанцу»).
   Страна — по заголовку Vercel (x-vercel-ip-country) через лёгкий /api/auctions?action=geo (no-store): без cookie, IP не хранится.
   1) ЯЗЫК — только если посетитель ещё НИКОГДА не выбирал язык (нет сохранённого выбора, нет ?lang=, не /ro /en) и это не бот
      (иначе Googlebot из США получил бы английский под русским каноникалом — см. комментарий в i18n.js). Румыния → ro; Молдова → ru
      (ro, если браузер основным просит румынский); остальные — по языкам браузера (ru / ro), иначе en.
   2) ПОРТ — в калькуляторе «Куда доставить» вместо «Молдова» подставляется ближайший порт с ценой; Молдова и неизвестные страны — как есть.
      Свой выбор посетителя не трогаем.
   Проверка вручную: добавьте ?geo=RO (или DE, GE …) к адресу страницы. */
(function(){
  "use strict";
  var UA = navigator.userAgent || "";
  if(/bot|crawl|spider|slurp|lighthouse|headless|preview|facebookexternalhit|telegram|whatsapp|pagespeed/i.test(UA)) return;
  var STORAGE_KEY = "apexAutoLang";
  // Ближайший порт с ценой моря (порты без цен — Антверпен, Гдыня… — в калькуляторе скрыты). Правится здесь.
  var PORT_OF = {
    RO:"rotterdam",
    NL:"rotterdam", BE:"rotterdam", LU:"rotterdam", FR:"rotterdam", ES:"rotterdam", PT:"rotterdam", IT:"rotterdam", GB:"rotterdam", IE:"rotterdam",
    DE:"bremerhaven", AT:"bremerhaven", CH:"bremerhaven", CZ:"bremerhaven", SK:"bremerhaven", HU:"bremerhaven", DK:"bremerhaven",
    LT:"klaipeda", LV:"klaipeda", EE:"klaipeda", PL:"klaipeda", FI:"klaipeda", SE:"klaipeda", NO:"klaipeda",
    BG:"constanta", GR:"constanta", CY:"constanta", TR:"constanta", RS:"constanta", MK:"constanta", AL:"constanta", BA:"constanta", ME:"constanta",
    GE:"poti", AM:"poti", AZ:"poti"
  };
  var RU_C = {RU:1, BY:1, KZ:1, KG:1, UA:1, UZ:1, TJ:1, TM:1};
  var q = new URLSearchParams(location.search), forced = String(q.get("geo") || "").toUpperCase();

  function nav(){ return (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""]).map(function(x){ return String(x).slice(0, 2).toLowerCase(); }); }
  function pickLang(c){
    var n = nav();
    if(c === "RO") return "ro";
    if(c === "MD") return n[0] === "ro" ? "ro" : "ru";
    if(RU_C[c]) return "ru";
    for(var i = 0; i < n.length; i++){ if(n[i] === "ru" || n[i] === "ro" || n[i] === "en") return n[i]; }
    return "en";
  }

  var geo = window.ApexGeo = {country:"", dest:"", userChose:null};

  function applyLang(){
    if(!geo.country) return;
    var pathLang = (location.pathname.match(/^\/(en|ro)\/?$/) || [])[1];
    var saved = ""; try{ saved = localStorage.getItem(STORAGE_KEY) || ""; }catch(e){ return; }
    if(pathLang || saved || q.get("lang") || window.APEX_LANG && window.APEX_LANG !== "ru") return;
    var want = pickLang(geo.country);
    if(want === "ru") return;   // русский — по умолчанию, ничего не меняем
    // кнопка языка появляется и получает обработчик чуть позже (i18n.js пересоздаёт переключатель) — жмём, пока язык не сменится
    var tries = 0;
    (function go(){
      if(window.APEX_LANG === want || document.documentElement.lang === want) return;
      var btn = document.querySelector('.langSwitcherV165 button[data-lang="' + want + '"]');
      if(btn && document.readyState === "complete") btn.click();
      if(++tries < 40) setTimeout(go, 250);
    })();
  }

  var raf = 0;
  function applyDest(){
    raf = 0;
    if(!geo.dest || geo.userChose !== null) return;
    ["destination", "lotCalcDest"].forEach(function(id){
      var sel = document.getElementById(id);
      if(!sel || sel.dataset.geo || sel.value !== "md" && sel.value !== "") return;
      if(!Array.prototype.some.call(sel.options, function(o){ return o.value === geo.dest; })) return;   // порта нет в списке (напр. нет цены из Канады)
      sel.dataset.geo = "1";
      window.__apexGeoApplying = true;   // не считать как «пользовались калькулятором» (аналитика)
      sel.value = geo.dest;
      sel.dispatchEvent(new Event("change", {bubbles:true}));
      window.__apexGeoApplying = false;
    });
  }
  function schedule(){ if(!raf) raf = requestAnimationFrame(applyDest); }

  document.addEventListener("change", function(e){
    var t = e.target;
    if(e.isTrusted && t && (t.id === "destination" || t.id === "lotCalcDest")) geo.userChose = t.value;
  }, true);

  function ready(code){
    code = /^[A-Z]{2}$/.test(code || "") ? code : "";
    if(!code) return;
    geo.country = code; geo.dest = PORT_OF[code] || "";
    applyLang();
    if(geo.dest){
      schedule();
      // калькулятор на странице лота и главная дорисовываются позже — следим за DOM (с лёгким дебаунсом)
      if(/^\/auctions\//.test(location.pathname) || /^\/((index\.html)|(en|ro)\/?)?$/.test(location.pathname)){
        new MutationObserver(schedule).observe(document.body, {childList:true, subtree:true});
      }
    }
  }

  if(forced){ ready(forced); return; }
  var cached = ""; try{ cached = sessionStorage.getItem("apexGeoC") || ""; }catch(e){}
  if(cached){ ready(cached); return; }
  fetch("/api/auctions?action=geo", {cache:"no-store"}).then(function(r){ return r.json(); }).then(function(j){
    var c = j && j.country || ""; try{ if(c) sessionStorage.setItem("apexGeoC", c); }catch(e){} ready(c);
  }).catch(function(){});
})();
