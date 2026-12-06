/* Главная: блок «Авто в пути — в продаже». Показывается, только если есть активные
   объявления (админка → Автомобили → «Продаётся в пути»). Карточки — те же, что на /in-transit. */
(function(){
  /* Ссылка = номер + название + VIN: /in-transit/3-2019-lincoln-mkz-rezerve-ii-3ln6l5mu7kr624453 (тот же алгоритм — server/slug.js) */
  function slugWords(s, max){
    return String(s || "").normalize("NFKD").replace(/[^\x00-\x7F]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).map(function(t){ return t[0].toUpperCase() + t.slice(1); }).join("-").slice(0, max).replace(/-+$/g, "");
  }
  function transitHref(it){
    var vin = /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(it.vin || "").trim()) ? String(it.vin).trim().toUpperCase() : "";
    return "/in-transit/" + [String(it.id), slugWords(it.title, 60), vin].filter(Boolean).join("-");
  }


  "use strict";
  var sec = document.getElementById("homeTransitV1");
  var grid = document.getElementById("homeTransitGridV1");
  if(!sec || !grid) return;
    /* Лёгкие копии фото (27.09.2026, сужено ещё раз вечером — 400 всё ещё «превышает контейнер»
       294×221): карточка ~294px, Copart теперь режется через Vercel Image (/_vercel/image,
       remotePattern в vercel.json) до 300 (реальный размер карточки); Supabase-рендер и
       IAAI-resizer — тоже под неё.
       ⚠️ Без height Supabase резал ТОЛЬКО ширину, высота оставалась от оригинала (300×960 вместо
       300×225) — карточка через object-fit:cover показывала кусок колеса вместо машины (Nissan Ariya). */
  function photoSized(url, w){
    var u = String(url || ""), width = w || 300, height = Math.round(width * 0.75);
    if(/\.supabase\.co\/storage\/v1\/object\/public\//.test(u)) return u.replace("/storage/v1/object/public/", "/storage/v1/render/image/public/") + "?width=" + width + "&height=" + height + "&resize=cover&quality=72";
    if(/cs\.copart\.com\//i.test(u)) return "/_vercel/image?url=" + encodeURIComponent(u.replace(/_hrs\.jpg/i, "_ful.jpg")) + "&w=" + width + "&q=75";
    if(/vis\.iaai\.com\/resizer/i.test(u)) return u.replace(/width=\d+/i, "width=" + width).replace(/height=\d+/i, "height=" + Math.round(width * 0.75));
    return u;
  }
function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
    });
  }
  function T(s){ return typeof window.i18nT === "function" ? window.i18nT(s) : s; }
  // Значения из админки бывают «как набрали»: пробег без пробелов, объём без «л», топливо по-английски
  var FUEL_RU = {hybrid:"Гибрид", "plug-in hybrid":"Plug-in гибрид", "plug in hybrid":"Plug-in гибрид", phev:"Plug-in гибрид", gasoline:"Бензин", petrol:"Бензин", gas:"Бензин", diesel:"Дизель", electric:"Электро", ev:"Электро"};
  function fmtKm(v){
    var both = String(v == null ? "" : v).split(/\s*≈\s*/);
    if(both.length === 2) return fmtKm(both[0]) + " ≈ " + fmtKm(both[1]);
    var m = String(v == null ? "" : v).trim().match(/^(\d[\d\s.,]*)\s*(км|km|mi|миль|miles)?$/i);
    if(!m) return String(v || "");
    var n = Number(m[1].replace(/[\s.,]/g, ""));
    if(!isFinite(n) || n <= 0) return String(v || "");
    return n.toLocaleString("en-US").replace(/,/g, "\u00a0") + "\u00a0" + T((m[2] || "км").toLowerCase().replace("miles", "миль").replace("mi", "миль").replace("km", "км"));
  }
  function fmtEngine(v){ var s = String(v == null ? "" : v).trim(); return /^\d(\.\d)?$/.test(s) ? s + "\u00a0" + T("л") : s; }
  function fmtFuel(v){ var s = String(v == null ? "" : v).trim(); var r = FUEL_RU[s.toLowerCase()]; return r ? T(r) : T(s); }

  // Повреждения из админки — свободный текст («Перед прав», «Задний бампер»): переводим по словам, неизвестное оставляем как есть.
  var DMG_RU = [
    [/^перед(ний|няя|нее)?$/i, "Front", "Față"], [/^зад(ний|няя|нее)?$/i, "Rear", "Spate"],
    [/^лев(ый|ая|ое)?$/i, "left", "stânga"], [/^прав(ый|ая|ое)?$/i, "right", "dreapta"],
    [/^бок(овой|овая|овое)?$/i, "Side", "Lateral"], [/^крыш[аиу]$/i, "Roof", "Acoperiș"],
    [/^капот$/i, "Hood", "Capotă"], [/^багажник$/i, "Trunk", "Portbagaj"], [/^двер[ьиь]$/i, "Door", "Ușă"],
    [/^крыл[оа]$/i, "Fender", "Aripă"], [/^бампер$/i, "Bumper", "Bară de protecție"],
    [/^град(обой)?$/i, "Hail", "Grindină"], [/^вод[аы]$/i, "Water", "Apă"], [/^стекло$/i, "Glass", "Geam"],
    [/^фара$/i, "Headlight", "Far"], [/^угол$/i, "Corner", "Colț"], [/^удар$/i, "Impact", "Impact"],
    [/^без$/i, "No", "Fără"], [/^повреждени[йяе]$/i, "damage", "daune"], [/^царапины$/i, "Scratches", "Zgârieturi"],
    [/^вмятины$/i, "Dents", "Îndoituri"], [/^сзади$/i, "Rear", "Spate"], [/^спереди$/i, "Front", "Față"]
  ];
  function dmgTr(s){
    var lg = window.APEX_LANG; if(lg !== "en" && lg !== "ro") return s;
    return String(s).replace(/[А-Яа-яЁё]+/g, function(w){
      for(var i = 0; i < DMG_RU.length; i++) if(DMG_RU[i][0].test(w)) return lg === "en" ? DMG_RU[i][1] : DMG_RU[i][2];
      return w;
    });
  }
  function money(n){ return n ? "$" + Math.round(n).toLocaleString("en-US").replace(/,/g, " ") : ""; }
  function card(it){
    var chips = [fmtKm(it.mileage), fmtFuel(it.fuel), it.damage && dmgTr(it.damage)].filter(Boolean).map(function(x){ return "<span>" + esc(x) + "</span>"; }).join("");
    return '<a class="transitCardV1" href="' + transitHref(it) + '">'
      + '<div class="transitCardImgV1">'
        + (it.photos[0] ? '<img src="' + esc(photoSized(it.photos[0], 300)) + '" alt="' + esc(it.title) + '" width="300" height="225" loading="lazy" decoding="async" data-fb="' + esc(it.photos[0]) + '">' : '<div class="transitNoImgV1"></div>')
        + '<span class="transitBadgeV1">' + esc(T("В пути")) + '</span>'
      + '</div>'
      + '<div class="transitCardBodyV1">'
        + '<h3 data-no-i18n="true">' + esc(it.title) + '</h3>'
        + '<div class="transitChipsV1">' + chips + '</div>'
        + '<div class="transitCardFootV1">'
          + '<b class="transitPriceV1"' + (it.price ? " data-num" : "") + ' data-no-i18n="true">' + (it.price ? money(it.price) : esc(T("Цена по запросу"))) + '</b>'
          + '<span class="transitMoreV1">' + '<span>' + esc(T("Подробнее")) + '</span> →</span>'
        + '</div>'
      + '</div></a>';
  }
  /* Ряд всегда полный при любом числе объявлений: машины + плитка подбора на оставшиеся колонки.
     Объявлений больше, чем помещается, — показываем (колонки − 1), остальные по «Все авто в пути». */
  function ctaTile(span){
    return '<div class="transitCtaV1' + (span >= 2 ? " isWideV1" : "") + '"' + (span > 1 ? ' style="grid-column:span ' + span + '"' : "") + '>'
      + '<div class="transitCtaTextV1">'
        + '<span class="transitCtaKickerV1">' + esc(T("Подбор под ваш бюджет")) + '</span>'
        + '<h3>' + esc(T("Не нашли подходящее авто?")) + '</h3>'
        + '<p>' + esc(T("Подберём машину на аукционах США, Канады и Кореи: проверим историю по VIN и посчитаем цену под ключ до ставки.")) + '</p>'
      + (span >= 2 ? '<ul class="transitCtaPointsV1">'
        + ['История по VIN', 'Цена под ключ до ставки', 'Доставка и растаможка'].map(function(t){ return '<li>' + esc(T(t)) + '</li>'; }).join('')
        + '</ul>' : '')
      + '</div>'
      + '<div class="transitCtaBtnsV1">'
        + '<a class="transitCtaMainV1" href="#selection">' + esc(T("Подобрать авто")) + '</a>'
        + '<a class="transitCtaTgV1" href="https://t.me/fedukusa" target="_blank" rel="noopener">' + esc(T("Написать в Telegram")) + '</a>'
      + '</div></div>';
  }
  function carousel(){ return getComputedStyle(grid).display === "flex"; }
  function cols(){ return Math.max(1, (getComputedStyle(grid).gridTemplateColumns || "").split(" ").filter(Boolean).length); }
  var pool = null, shownKey = "";
  document.addEventListener("apex-dict-ready", function(){ if(pool){ shownKey = ""; render(); } });
  function render(){
    if(!pool) return;
    var flex = carousel(), c = flex ? 0 : cols();
    var key = flex ? "flex" : String(c);
    if(key === shownKey) return;
    shownKey = key;
    if(flex){ grid.innerHTML = pool.slice(0, 6).map(card).join("") + ctaTile(1); return; }
    var rows = c <= 3 ? 2 : 1;
    var shown = pool.slice(0, Math.max(1, c * rows - 1));
    grid.innerHTML = shown.map(card).join("") + ctaTile(c - (shown.length % c));
  }
  fetch("/api/hot-lots?type=transit")
    .then(function(r){ return r.json(); })
    .then(function(d){
      var items = (d.items || []).filter(function(x){ return !x.sold; });
      if(!items.length) return;
      pool = items;
      sec.hidden = false;
      render();
    }).catch(function(){});
  var rt;
  function onResize(){ clearTimeout(rt); rt = setTimeout(render, 150); }
  if("ResizeObserver" in window) new ResizeObserver(onResize).observe(grid);
  else window.addEventListener("resize", onResize);
})();
