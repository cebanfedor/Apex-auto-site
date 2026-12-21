/* 19.12.2026 (Федор: «нас находят по VIN, посещают грузины, Иордания…»): на странице /vin/<VIN> для посетителей не из Молдовы —
   блок «мы возим в Молдову под ключ; в вашу страну — довезём до порта, напишите». Страна — по заголовку Vercel (x-vercel-ip-country)
   через лёгкий /api/auctions?action=geo (no-store). Страница лежит в CDN-кэше, поэтому в HTML страну не вшиваем. Без cookie и без хранения IP. */
(function(){
  var sec = document.getElementById("vhAbroadV1");
  if(!sec) return;
  var vin = sec.getAttribute("data-vin") || "";
  var pageLang = String(window.APEX_LANG || document.documentElement.lang || "ru").slice(0, 2).toLowerCase();
  if(pageLang !== "ro" && pageLang !== "en") pageLang = "ru";
  var lang = pageLang;
  // 22.12.2026 (Федор: люди из Камеруна/Азербайджана пишут, а у них страница и готовое сообщение на румынском/русском):
  // язык блока и текста сообщения — по СТРАНЕ посетителя, а не по языку страницы: Румыния → ro, русскоязычные страны → ru,
  // все остальные → en. Ссылка в сообщении несёт ?lang=, чтобы превью (og:title/og:image) у Фёдора в чате было на том же языке.
  var RU_C = {RU:1, BY:1, KZ:1, KG:1, UA:1}, RO_C = {RO:1};
  function langFor(code){ return RO_C[code] ? "ro" : RU_C[code] ? "ru" : "en"; }
  function pageHref(l){ return location.pathname + "?lang=" + l; }
  function shareUrl(l){ return location.origin + location.pathname + (l === "ru" ? "" : "?lang=" + l); }
  var SW = {
    ru: function(l){ return "Эта страница также на русском: "; },
    ro: function(l){ return "Pagina este disponibilă și în limba română: "; },
    en: function(l){ return "This page is also available in English: "; }
  };
  var SWN = {ru:"Русский", ro:"Română", en:"English"};
  var WA = "37368832032", TG = "fedukusa";

  // Порты назначения, которые подсказываем по стране (только те, что Федор назвал: Клайпеда, Бремерхафен, Роттердам, Поти).
  var PORT = {
    GE:"poti", AM:"poti", AZ:"poti",
    LT:"klaipeda", LV:"klaipeda", EE:"klaipeda", PL:"klaipeda", UA:"klaipeda",
    DE:"north", NL:"north", BE:"north", AT:"north", CH:"north", FR:"north", CZ:"north", SK:"north", HU:"north"
  };
  var PORT_NAME = {
    poti:{ru:"Поти, Грузия", ro:"Poti, Georgia", en:"Poti, Georgia"},
    klaipeda:{ru:"Клайпеда", ro:"Klaipeda", en:"Klaipeda"},
    north:{ru:"Бремерхафен или Роттердам", ro:"Bremerhaven sau Rotterdam", en:"Bremerhaven or Rotterdam"}
  };
  var T = {
    ru: {
      title: function(){ return "Вы не в Молдове? Привезём и к вам"; },
      body: function(p){ return "Цена «под ключ» на этой странице — для Кишинёва: мы покупаем авто на аукционе, возим в Молдову и растамаживаем. В другие страны довозим до порта" + (p ? " (например, " + p + ")" : "") + ". Напишите — посчитаем и ответим сегодня."; },
      wa: "WhatsApp", tg: "Telegram",
      msg: function(c, v, u){ return "Здравствуйте! Интересует доставка авто" + (c ? " в страну: " + c : "") + ".\nVIN: " + v + "\n" + u; }
    },
    ro: {
      title: function(){ return "Nu sunteți în Moldova? Livrăm și la dumneavoastră"; },
      body: function(p){ return "Prețul „la cheie” de pe această pagină este pentru Chișinău: cumpărăm mașina la licitație, o transportăm în Moldova și o vămuim. În alte țări livrăm până în port" + (p ? " (de exemplu, " + p + ")" : "") + ". Scrieți-ne — calculăm și răspundem astăzi."; },
      wa: "WhatsApp", tg: "Telegram",
      msg: function(c, v, u){ return "Bună ziua! Mă interesează livrarea unei mașini" + (c ? " în: " + c : "") + ".\nVIN: " + v + "\n" + u; }
    },
    en: {
      title: function(){ return "Not in Moldova? We can ship to you too"; },
      body: function(p){ return "The turnkey price on this page is for Chisinau: we buy the car at auction, ship it to Moldova and clear customs. For other countries we deliver to the destination port" + (p ? " (for example, " + p + ")" : "") + ". Message us — we will calculate and reply today."; },
      wa: "WhatsApp", tg: "Telegram",
      msg: function(c, v, u){ return "Hello! I am interested in car delivery" + (c ? " to: " + c : "") + ".\nVIN: " + v + "\n" + u; }
    }
  };

  function esc(s){ return String(s).replace(/[&<>"]/g, function(ch){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]; }); }

  function render(code){
    lang = langFor(code);
    var name = "";
    try{ name = new Intl.DisplayNames([lang], {type:"region"}).of(code) || ""; }catch(e){}
    var t = T[lang];
    var key = PORT[code];
    var port = key ? PORT_NAME[key][lang] : "";
    var text = t.msg(name, vin, shareUrl(lang));
    var enc = encodeURIComponent(text);
    sec.innerHTML =
      "<b class=\"vhAbroadTitleV1\">" + esc(t.title()) + "</b>" +
      "<p>" + esc(t.body(port)) + "</p>" +
      "<div class=\"vhAbroadBtnsV1\">" +
        "<a class=\"vhAbroadWaV1\" target=\"_blank\" rel=\"noopener\" href=\"https://api.whatsapp.com/send?phone=" + WA + "&text=" + enc + "\">" + t.wa + "</a>" +
        "<a class=\"vhAbroadTgV1\" target=\"_blank\" rel=\"noopener\" href=\"https://t.me/" + TG + "?text=" + enc + "\">" + t.tg + "</a>" +
      "</div>" +
      (lang !== pageLang ? "<p class=\"vhAbroadLangV1\">" + esc(SW[lang]()) + "<a href=\"" + esc(pageHref(lang)) + "\">" + SWN[lang] + "</a></p>" : "");
    sec.hidden = false;
  }

  fetch("/api/auctions?action=geo", {cache:"no-store"})
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(d){
      var c = d && typeof d.country === "string" ? d.country.toUpperCase() : "";
      if(/^[A-Z]{2}$/.test(c) && c !== "MD") render(c);
    })
    .catch(function(){});
})();
