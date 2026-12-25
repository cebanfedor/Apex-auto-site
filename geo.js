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
  var PORTS = ["klaipeda", "bremerhaven", "rotterdam", "constanta", "poti"];
  // Страны со своей страницей «Авто из США в …» (api/import-page.js): плашка на главной
  var IMPORT_OF = {RO:"romania", PL:"poland", DE:"germany", LT:"lithuania", NL:"netherlands", GE:"georgia"};
  var RIBBON = {
    ro:{t:"Livrăm mașini din SUA și în ", b:"vezi prețul până în port și vămuirea", n:{RO:"România", PL:"Polonia", DE:"Germania", LT:"Lituania", NL:"Țările de Jos", GE:"Georgia"}},
    en:{t:"We also deliver cars from the USA to ", b:"see the price to the port and customs", n:{RO:"Romania", PL:"Poland", DE:"Germany", LT:"Lithuania", NL:"the Netherlands", GE:"Georgia"}},
    ru:{t:"Возим авто из США ", b:"цена до порта и растаможка", n:{RO:"в Румынию", PL:"в Польшу", DE:"в Германию", LT:"в Литву", NL:"в Нидерланды", GE:"в Грузию"}}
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

  var geo = window.ApexGeo = {country:"", dest:"", userChose:null, explicit:false};
  function track(ev){ try{ if(window.apexTrack) window.apexTrack(ev); }catch(e){} }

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
      if(!sel || sel.dataset.geo || !geo.explicit && sel.value !== "md" && sel.value !== "") return;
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
    if(!window.__apexGeoApplying && t && (t.id === "destination" || t.id === "lotCalcDest")){ geo.userChose = t.value; track("dest_pick:" + String(t.value).replace(/[^a-z0-9_]/g, "").slice(0, 20)); }
  }, true);

  // Плашка на главной для посетителей из стран со своей страницей (текст без цифр — цены живут на странице страны)
  // Приднестровье: геобазы относят его к Молдове, но по городу (Тирасполь, Бендеры…) часто видно — best-effort
  var PMR_RE = /tiraspol|bender|tighina|bendery|r[iî]bni[tț]a|ribnitsa|dub[aă]sari|dubossary|slobozia|grigoriopol|camenca|kamenka/i;
  function curLang(){ return window.APEX_LANG === "ro" || window.APEX_LANG === "en" ? window.APEX_LANG : "ru"; }
  // Строка «Международная доставка» в шапке героя: по умолчанию «— в Молдову, Европу и Грузию»; для гостя из другой страны — с его страной
  // 25.12.2026 (Федор: «Кишинёв крупным — только для молдован, а клиент из Румынии увидит, что только в Кишинёв»):
  // заголовок героя с «в Кишинёв» оставляем только гостям из Молдовы (и ПМР); остальным — без города.
  function heroTitle(){
    var h = document.querySelector(".heroMainV45 h1"); if(!h || !geo.country || geo.country === "MD") return;
    var l = curLang();
    var t = l === "ro" ? "Mașini din SUA, Canada, Coreea și Europa — prețul la cheie înainte de a participa la licitații" : l === "en" ? "Cars from the USA, Canada, Korea and Europe — the all-in price before you bid" : "Авто из США, Канады, Кореи и Европы — цена под ключ до того, как участвовать в торгах";
    if(h.textContent.trim() === t) return;
    h.setAttribute("data-no-i18n", "true"); h.textContent = t;
  }
  function heroLine(){
    heroTitle();
    var el = document.getElementById("heroIntlTxtV1"); if(!el || !geo.country) return;
    var l = curLang(), t = "";
    if(geo.pmr){
      t = l === "ro" ? "— livrăm și în Transnistria: Tiraspol, Bender, Rîbnița" : l === "en" ? "— we also deliver to Transnistria: Tiraspol, Bender, Rybnitsa" : "— доставляем и в ПМР: Тирасполь, Бендеры, Рыбница";
    } else if(geo.country === "MD"){ return; }
    else if(IMPORT_OF[geo.country]){
      var n = RIBBON[l].n[geo.country];
      t = l === "ro" ? "— livrăm din SUA și Canada în " + n : l === "en" ? "— we deliver from the USA and Canada to " + n : "— доставим из США и Канады " + n;
    } else {
      var nm = ""; try{ nm = new Intl.DisplayNames([l], {type:"region"}).of(geo.country) || ""; }catch(e){}
      if(!nm) return;
      t = l === "ro" ? "— livrăm din SUA și Canada până în portul țării dvs. (" + nm + "): scrieți-ne, calculăm" : l === "en" ? "— from the USA and Canada to the port of your country (" + nm + "): message us and we will calculate" : "— довезём из США и Канады до порта вашей страны (" + nm + "): напишите, посчитаем";
    }
    el.setAttribute("data-no-i18n", "true"); el.textContent = t;
  }

  function ribbon(){
    var slug = geo.pmr ? "pmr" : IMPORT_OF[geo.country];
    if(!slug || !/^\/((index\.html)|(en|ro)\/?)?$/.test(location.pathname)) return;
    try{ if(sessionStorage.getItem("apexRibbonX")) return; }catch(e){}
    var anchor = document.getElementById("calculator");
    if(!anchor || document.getElementById("geoRibbonV1")) return;
    var l = curLang();
    var R = RIBBON[l], name = geo.pmr ? (l === "ro" ? "Transnistria" : l === "en" ? "Transnistria" : "в ПМР") : R.n[geo.country];
    if(geo.pmr) R = {t:l === "ro" ? "Livrăm mașini din SUA și în " : l === "en" ? "We also deliver cars from the USA to " : "Возим авто из США ", b:l === "ro" ? "vezi cum funcționează și prețul" : l === "en" ? "see how it works and the price" : "как это работает и сколько стоит"};
    var qs = l === "ru" ? "" : "?lang=" + l;
    var box = document.createElement("div");
    box.id = "geoRibbonV1"; box.setAttribute("data-no-i18n", "true");
    box.style.cssText = "max-width:1180px;margin:10px auto;padding:12px 16px;border:1px solid #dde2ea;border-radius:14px;background:#f2f4f8;color:#2b3340;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;font-size:14.5px;line-height:1.45";
    box.innerHTML = '<span><b>' + R.t + name + '</b> — ' + R.b + '.</span><span style="display:flex;gap:8px;align-items:center"><a href="/' + (geo.pmr ? "" : "import/") + slug + qs + '" style="background:#ed0012;color:#fff;border-radius:10px;padding:8px 14px;text-decoration:none;font-weight:600;white-space:nowrap">' + (l === "ro" ? "Detalii" : l === "en" ? "Details" : "Подробнее") + ' →</a><button type="button" aria-label="×" style="background:none;border:0;font-size:20px;line-height:1;color:#6b7280;cursor:pointer">×</button></span>';
    box.querySelector("button").addEventListener("click", function(){ try{ sessionStorage.setItem("apexRibbonX", "1"); }catch(e){} box.remove(); });
    anchor.parentNode.insertBefore(box, anchor);
  }

  function ready(code, city){
    code = /^[A-Z]{2}$/.test(code || "") ? code : "";
    if(!code) return;
    geo.country = code; geo.city = city || ""; geo.pmr = code === "MD" && PMR_RE.test(geo.city);
    if(!geo.explicit) geo.dest = PORT_OF[code] || "";
    applyLang();
    setTimeout(heroLine, 300); setTimeout(heroLine, 1500);   // i18n может перерисовать текст после загрузки словаря
    setTimeout(ribbon, 600);
    if(geo.dest){
      schedule();
      // калькулятор на странице лота и главная дорисовываются позже — следим за DOM (с лёгким дебаунсом)
      if(/^\/auctions\//.test(location.pathname) || /^\/((index\.html)|(en|ro)\/?)?$/.test(location.pathname)){
        new MutationObserver(schedule).observe(document.body, {childList:true, subtree:true});
      }
    }
  }

  // ?dest=<порт> (ссылки со страниц «Авто из США в …»): порт выбираем сразу, это явный выбор — гео его не меняет
  var qd = String(q.get("dest") || "").toLowerCase();
  if(PORTS.indexOf(qd) >= 0){
    geo.dest = qd; geo.explicit = true;
    schedule();
    if(/^\/auctions\//.test(location.pathname) || /^\/((index\.html)|(en|ro)\/?)?$/.test(location.pathname)) new MutationObserver(schedule).observe(document.body, {childList:true, subtree:true});
  }
  if(forced){ ready(forced, String(q.get("city") || "")); return; }
  var cached = ""; try{ cached = sessionStorage.getItem("apexGeoC") || ""; }catch(e){}
  if(cached){ var cp = cached.split("|"); ready(cp[0], cp[1] || ""); return; }
  fetch("/api/auctions?action=geo", {cache:"no-store"}).then(function(r){ return r.json(); }).then(function(j){
    var c = j && j.country || "", city = j && j.city || ""; try{ if(c) sessionStorage.setItem("apexGeoC", c + "|" + city); }catch(e){} ready(c, city);
  }).catch(function(){});
})();
