/* Продажа авто в пути — объявления (страница /in-transit).
   Данные: /api/hot-lots?type=transit (админка → Автомобили, статус «Продаётся в пути»).
   Список карточек + карточка объявления по ?id=N (ссылкой можно делиться). */
(function(){
  "use strict";

  var grid = document.getElementById("transitGridV1");
  var listWrap = document.getElementById("transitListWrapV1");
  var detail = document.getElementById("transitDetailV1");
  var countEl = document.getElementById("transitCountV1");
  var hero = document.getElementById("transitHeroV1");
  if(!grid || !detail) return;

  var PHONE = "+37368832032";
  var ITEMS = [];

  // Всё, что пришло из админки, экранируем (описание/марка — свободный текст).
    /* Ссылка = номер + название + VIN: /in-transit/3-2019-lincoln-mkz-rezerve-ii-3ln6l5mu7kr624453 (тот же алгоритм — server/slug.js) */
  function slugWords(s, max){
    return String(s || "").normalize("NFKD").replace(/[^\x00-\x7F]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).map(function(t){ return t[0].toUpperCase() + t.slice(1); }).join("-").slice(0, max).replace(/-+$/g, "");
  }
  function withLang(u){
    var l = window.APEX_LANG; if(l !== "ro" && l !== "en") return u;
    return u + (u.indexOf("?") === -1 ? "?" : "&") + "lang=" + l;
  }
  function transitHref(it){
    var vin = /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(it.vin || "").trim()) ? String(it.vin).trim().toUpperCase() : "";
    return "/in-transit/" + [String(it.id), slugWords(it.title, 60), vin].filter(Boolean).join("-");
  }

  /* Лёгкие копии фото: Supabase Storage — свой ресайз (241 КБ → ~80 КБ), Copart _hrs (250 КБ) → _ful (150 КБ).
     ⚠️ 27.09.2026: без height Supabase режет ТОЛЬКО ширину, высота остаётся от оригинала (300×960 вместо
     300×225) — карточка через object-fit:cover показывала кусок колеса вместо всей машины. Везде на сайте
     карточки 4:3 — считаем height = width×0.75 и явно просим resize=cover (кроп по центру, не растяжение). */
  function photoSized(url, w){
    var u = String(url || ""), width = w || 640, height = Math.round(width * 0.75);
    if(/\.supabase\.co\/storage\/v1\/object\/public\//.test(u)) return u.replace("/storage/v1/object/public/", "/storage/v1/render/image/public/") + "?width=" + width + "&height=" + height + "&resize=cover&quality=72";
    if(/cs\.copart\.com\/.*_hrs\.jpg/i.test(u)) return u.replace(/_hrs\.jpg/i, "_ful.jpg");
    return u;
  }
function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
    });
  }
  function T(s){ return typeof window.i18nT === "function" ? window.i18nT(s) : s; }
  function money(n){ return n ? "$" + Math.round(n).toLocaleString("en-US").replace(/,/g, " ") : ""; }
  function lang(){ return window.APEX_LANG || document.documentElement.lang || "ru"; }

  // Этапы трекинга → короткая подпись «где сейчас авто» (ключи — как в /api/w8-tracking).
  var STAGES = {
    "Car won":"Куплен на аукционе", "Left auction":"Выехал с аукциона",
    "Delivered to loading place":"Прибыл на склад / порт", "Loading":"Погружен в контейнер",
    "Arrival":"Порт Клайпеда", "Chisinau":"Кишинёв",
    "D_PURCHASED":"Куплен", "D_TO_ORIGIN":"В пути на склад", "D_AT_ORIGIN":"На складе / в порту отправки",
    "D_SEA":"Морская перевозка", "D_TO_DEST":"В пути по Европе", "D_AT_DEST":"На складе в Европе", "D_ARRIVED":"Прибыл",
    "A_PURCHASED":"Оплачен", "A_DISPATCHED":"В пути на склад", "A_DELIVERED":"Прибыл на склад",
    "A_LOADED":"Погружен в контейнер", "A_UNLOADED":"Выгружен из контейнера",
    "A_EU_DISPATCHED":"В пути к месту выдачи", "A_READY":"Готов к выдаче"
  };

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

  function fmtEta(d){
    if(!d) return "";
    var dt = new Date(d + "T00:00:00");
    return isNaN(dt) ? "" : dt.toLocaleDateString(lang() === "ro" ? "ro-RO" : lang() === "en" ? "en-GB" : "ru-RU", {day:"numeric", month:"long", year:"numeric"}).replace(/\s?г\.$/, "");
  }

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
  function chips(it){
    return [fmtKm(it.mileage), fmtFuel(it.fuel), fmtEngine(it.engine), it.damage && dmgTr(it.damage)].filter(Boolean)
      .map(function(x){ return "<span>" + esc(x) + "</span>"; }).join("");
  }

  function card(it){
    var img = it.photos[0]
      ? '<img src="' + esc(photoSized(it.photos[0], 640)) + '" alt="' + esc(it.title) + '" width="640" height="480" loading="lazy" decoding="async" data-fb="' + esc(it.photos[0]) + '">'
      : '<div class="transitNoImgV1"></div>';
    return '<a class="transitCardV1' + (it.sold ? " isSoldV1" : "") + '" href="' + transitHref(it) + '" data-transit-id="' + esc(it.id) + '">'
      + '<div class="transitCardImgV1">' + img
        + '<span class="transitBadgeV1">' + esc(T(it.sold ? "Продан" : "В пути")) + '</span>'
        + (it.photos.length > 1 ? '<span class="transitPhotoCntV1">' + it.photos.length + ' <span>' + esc(T("фото")) + '</span></span>' : "")
      + '</div>'
      + '<div class="transitCardBodyV1">'
        + '<h3 data-no-i18n="true">' + esc(it.title) + '</h3>'
        + '<div class="transitChipsV1">' + chips(it) + '</div>'
        + '<div class="transitCardFootV1">'
          + '<b class="transitPriceV1"' + (it.price ? " data-num" : "") + ' data-no-i18n="true">' + (it.price ? money(it.price) : esc(T("Цена по запросу"))) + '</b>'
          + '<span class="transitMoreV1">' + '<span>' + esc(T("Подробнее")) + '</span> →</span>'
        + '</div>'
      + '</div>'
    + '</a>';
  }

  function skeletons(){
    var out = "";
    for(var i = 0; i < 3; i++) out += '<div class="transitCardV1 transitSkelV1"><div class="transitCardImgV1"></div><div class="transitCardBodyV1"><i></i><i></i><i></i></div></div>';
    return out;
  }

  function renderList(){
    // Блоки под списком скрыты, пока список не отрисован (иначе они «прыгают» вниз, CLS ≈0.4) — см. .transitPendingV1 в styles.css
    var pend = document.querySelector("main.transitPendingV1");
    var done = function(){ if(pend) pend.classList.remove("transitPendingV1"); };
    var active = ITEMS.filter(function(x){ return !x.sold; }).length;
    if(countEl) countEl.textContent = active ? String(active) : "";
    if(!ITEMS.length){
      grid.innerHTML = '<div class="transitEmptyV1">'
        + '<h3>' + esc(T("Сейчас все авто в пути уже проданы")) + '</h3>'
        + '<p>' + esc(T("Новые машины появляются каждую неделю. Напишите нам — расскажем, что едет следующим рейсом, или подберём авто под ваш бюджет.")) + '</p>'
        + '<div class="transitEmptyBtnsV1">'
          + '<a class="transitBtnV1 isRedV1" href="https://t.me/fedukusa" target="_blank" rel="noopener">' + esc(T("Написать в Telegram")) + '</a>'
          + '<a class="transitBtnV1" href="/auctions">' + esc(T("Смотреть аукционы")) + '</a>'
        + '</div></div>';
      done();
      return;
    }
    grid.innerHTML = ITEMS.map(card).join("");
    done();
  }

  /* ── Лайтбокс фото (27.09.2026): фото объявления не увеличивались на весь экран ──
     Те же классы/разметка, что у лайтбокса каталога (auctions.js openLightbox) — единый вид. */
  var lb = {photos:[], index:0};
  function ensureLightbox(){
    var el = document.getElementById("transitLightboxV1");
    if(el) return el;
    el = document.createElement("div");
    el.id = "transitLightboxV1";
    el.className = "lbV1";
    el.hidden = true;
    el.innerHTML = '<div class="lbTopV1"><span id="transitLbCountV1" class="lbCountV1"></span>'
      + '<div class="lbActionsV1"><button class="lbBtnV1 lbCloseV1" type="button" data-lb-close aria-label="Закрыть">✕</button></div></div>'
      + '<button class="lbNavV1 lbPrevV1" type="button" data-lb-prev aria-label="Предыдущее фото">‹</button>'
      + '<div id="transitLbStageV1" class="lbStageV1"></div>'
      + '<button class="lbNavV1 lbNextV1" type="button" data-lb-next aria-label="Следующее фото">›</button>';
    document.body.appendChild(el);
    return el;
  }
  function renderLightbox(){
    var stage = document.getElementById("transitLbStageV1");
    if(stage && lb.photos[lb.index]) stage.innerHTML = '<img class="lbImgV1" src="' + esc(lb.photos[lb.index]) + '" alt="">';
    var c = document.getElementById("transitLbCountV1");
    if(c) c.textContent = (lb.index + 1) + " / " + lb.photos.length;
    var multi = lb.photos.length > 1;
    document.querySelectorAll("#transitLightboxV1 .lbNavV1").forEach(function(b){ b.style.display = multi ? "" : "none"; });
  }
  function openLightbox(photos, index){
    if(!photos || !photos.length) return;
    lb.photos = photos;
    lb.index = Math.max(0, Math.min(index || 0, photos.length - 1));
    var el = ensureLightbox();
    el.hidden = false;
    document.body.classList.add("lbOpenV1");
    renderLightbox();
  }
  function closeLightbox(){
    var el = document.getElementById("transitLightboxV1");
    if(el) el.hidden = true;
    document.body.classList.remove("lbOpenV1");
  }
  function lbMove(step){
    if(!lb.photos.length) return;
    lb.index = (lb.index + step + lb.photos.length) % lb.photos.length;
    renderLightbox();
  }
  document.addEventListener("click", function(e){
    if(e.target.closest("[data-lb-prev]")){ lbMove(-1); return; }
    if(e.target.closest("[data-lb-next]")){ lbMove(1); return; }
    if(e.target.closest("[data-lb-close]")){ closeLightbox(); return; }
    if(e.target.id === "transitLightboxV1"){ closeLightbox(); return; }
  });
  document.addEventListener("keydown", function(e){
    var el = document.getElementById("transitLightboxV1");
    if(!el || el.hidden) return;
    if(e.key === "Escape"){ closeLightbox(); return; }
    if(e.key === "ArrowLeft"){ lbMove(-1); return; }
    if(e.key === "ArrowRight"){ lbMove(1); return; }
  });

  /* ── Карточка объявления ── */
  function waLink(it){
    var text = (lang() === "ro" ? "Bună ziua! Mă interesează auto în tranzit: "
      : lang() === "en" ? "Hello! I'm interested in the car in transit: "
      : "Здравствуйте! Интересует авто в пути: ")
      + it.title + (it.price ? " — " + money(it.price) : "") + " " + location.origin + transitHref(it);
    // Не wa.me: site-content.js переписывает все ссылки wa.me (href и текст) на общий контакт —
    // терялся заготовленный текст про конкретное авто, а кнопка превращалась в «WhatsApp: 068…».
    return "https://api.whatsapp.com/send?phone=" + PHONE.replace(/\D/g, "") + "&text=" + encodeURIComponent(text);
  }

  function specRow(label, value, noI18n){
    return value ? '<div><span>' + esc(T(label)) + '</span><b' + (noI18n ? ' data-no-i18n="true"' : "") + '>' + esc(value) + '</b></div>' : "";
  }

  function renderDetail(it){
    var photos = it.photos;
    var gallery = photos.length
      ? '<div class="transitGalV1">'
          + '<div class="transitGalMainV1"><img id="transitMainImgV1" src="' + esc(photos[0]) + '" alt="' + esc(it.title) + '">'
            + '<span class="transitZoomV1" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4M11 8v6M8 11h6"/></svg></span>'
            + (photos.length > 1 ? '<button type="button" class="transitGalNavV1 isPrevV1" data-gal="-1" aria-label="Предыдущее фото">‹</button><button type="button" class="transitGalNavV1 isNextV1" data-gal="1" aria-label="Следующее фото">›</button><span class="transitGalCntV1" id="transitGalCntV1">1 / ' + photos.length + '</span>' : "")
          + '</div>'
          + (photos.length > 1 ? '<div class="transitThumbsV1">' + photos.map(function(p, i){
              return '<button type="button" class="' + (i === 0 ? "isActiveV1" : "") + '" data-thumb="' + i + '"><img src="' + esc(photoSized(p, 200)) + '" alt="" width="100" height="75" loading="lazy" decoding="async" data-fb="' + esc(p) + '"></button>';
            }).join("") + '</div>' : "")
        + '</div>'
      : '<div class="transitGalV1"><div class="transitGalMainV1 transitNoImgV1"></div></div>';

    detail.innerHTML = '<a class="transitBackV1" href="/in-transit" data-transit-back="1">← ' + esc(T("Все авто в пути")) + '</a>'
      + '<div class="transitDetailGridV1">'
        + gallery
        + '<aside class="transitInfoV1">'
          + '<span class="transitBadgeV1 isInlineV1">' + esc(T(it.sold ? "Продан" : "В пути")) + '</span>'
          + '<h1 data-no-i18n="true">' + esc(it.title) + '</h1>'
          + '<div class="transitPriceBigV1" data-no-i18n="true">' + (it.price ? money(it.price) : esc(T("Цена по запросу"))) + '</div>'
          + '<div class="transitSpecsV1">'
            + specRow("Год", it.year || "", true)
            + specRow("Пробег", fmtKm(it.mileage), true)
            + specRow("Двигатель", fmtEngine(it.engine), true)
            + specRow("Топливо", fmtFuel(it.fuel), true)
            + specRow("Повреждения", it.damage && dmgTr(it.damage))
            + specRow("VIN", it.vin, true)
            + specRow("Оценка ремонта", it.repairEstimate ? "≈ " + money(it.repairEstimate) : "", true)
            + specRow("Ожидается в Кишинёве", fmtEta(it.eta), true)
          + '</div>'
          + (it.priceIncludes ? '<p class="transitInclV1"><b>' + esc(T("Цена включает")) + ':</b> <span data-no-i18n="true">' + esc(it.priceIncludes) + '</span></p>' : "")
          + '<div id="transitWhereV1" class="transitWhereV1" hidden></div>'
          + (it.sold ? "" :
            '<div class="transitCtaV1">'
              + '<a class="transitBtnV1 isRedV1" href="' + esc(waLink(it)) + '" target="_blank" rel="noopener">WhatsApp</a>'
              + '<a class="transitBtnV1 isDarkV1" href="https://t.me/fedukusa" target="_blank" rel="noopener">Telegram</a>'
              + '<a class="transitBtnV1" href="tel:' + PHONE + '" data-no-i18n="true">068-832-032</a>'
            + '</div>'
            + '<form id="transitLeadV1" class="transitLeadV1" novalidate>'
              + '<b>' + esc(T("Забронировать или узнать подробнее")) + '</b>'
              + '<input name="name" type="text" autocomplete="name" placeholder="' + esc(T("Ваше имя")) + '" required>'
              + '<input name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="' + esc(T("Телефон или Telegram")) + '" required>'
              + '<input name="hp_website" type="text" tabindex="-1" autocomplete="off" class="transitHpV1" aria-hidden="true">'
              + '<button type="submit" class="transitBtnV1 isRedV1">' + esc(T("Оставить заявку")) + '</button>'
              + '<small id="transitLeadMsgV1"></small>'
            + '</form>')
          + '<button type="button" class="transitShareV1" data-transit-share="1">' + esc(T("Скопировать ссылку на объявление")) + '</button>'
        + '</aside>'
      + '</div>'
      + (it.description ? '<div class="transitDescV1"><h2>' + esc(T("Описание")) + '</h2><p data-no-i18n="true">' + esc(it.description) + '</p></div>' : "");

    detail.hidden = false;
    listWrap.hidden = true;
    if(hero) hero.hidden = true;   // объявление — самостоятельная страница, без общего hero
    document.title = it.title + (it.price ? " — " + money(it.price) : "") + " | Apex Auto";
    window.scrollTo(0, 0);
    bindDetail(it);
    if(it.vin && it.vin.length === 17) loadWhere(it);
  }

  function bindDetail(it){
    var idx = 0, photos = it.photos;
    var main = document.getElementById("transitMainImgV1");
    var cnt = document.getElementById("transitGalCntV1");
    function show(i){
      if(!main || !photos.length) return;
      idx = (i + photos.length) % photos.length;
      main.src = photos[idx];
      if(cnt) cnt.textContent = (idx + 1) + " / " + photos.length;
      detail.querySelectorAll("[data-thumb]").forEach(function(b){
        b.classList.toggle("isActiveV1", Number(b.dataset.thumb) === idx);
      });
    }
    detail.onclick = function(e){
      var t = e.target.closest("[data-gal],[data-thumb],[data-transit-share],[data-transit-back]");
      if(!t) return;
      if(t.dataset.gal){ show(idx + Number(t.dataset.gal)); }
      else if(t.dataset.thumb != null && t.hasAttribute("data-thumb")){ show(Number(t.dataset.thumb)); }
      else if(t.dataset.transitShare){
        var url = location.origin + withLang(transitHref(it));
        (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function(){
          t.textContent = T("Ссылка скопирована");
        }).catch(function(){ window.prompt("", url); });
      }
      else if(t.dataset.transitBack){ e.preventDefault(); history.pushState({}, "", withLang("/in-transit")); route(); }
    };
    // Свайп по главному фото на телефоне; тап (без свайпа) — открыть увеличенное фото
    var sx = null, lastSwipeAt = 0;
    if(main){
      main.addEventListener("touchstart", function(e){ sx = e.touches[0].clientX; }, {passive:true});
      main.addEventListener("touchend", function(e){
        if(sx == null) return;
        var dx = e.changedTouches[0].clientX - sx; sx = null;
        if(Math.abs(dx) > 40){ show(idx + (dx < 0 ? 1 : -1)); lastSwipeAt = Date.now(); }
      }, {passive:true});
      main.addEventListener("click", function(){
        if(Date.now() - lastSwipeAt < 400) return;   // клик-фантом сразу после свайпа — игнорируем
        openLightbox(photos, idx);
      });
    }
    var form = document.getElementById("transitLeadV1");
    if(form) form.addEventListener("focusin", function(){ try{ if(window.apexTrack) window.apexTrack("lead_open"); }catch(e){} }, {once:true});
    if(form) form.addEventListener("submit", function(e){
      e.preventDefault();
      var msg = document.getElementById("transitLeadMsgV1");
      var name = form.name.value.trim(), phone = form.phone.value.trim();
      if(name.length < 2 || phone.length < 5){ msg.textContent = T("Укажите имя и контакт для связи"); return; }
      var btn = form.querySelector("button"); btn.disabled = true;
      fetch("/api/auctions?action=lead", {
        method:"POST", headers:{"content-type":"application/json"},
        body:JSON.stringify({
          name:name, phone:phone, hp_website:form.hp_website.value, source:"Авто в пути", vin:it.vin || "",
          page:location.origin + transitHref(it),
          comment:"Объявление #" + it.id + ": " + it.title + (it.price ? " — " + money(it.price) : "") + " · " + location.origin + transitHref(it)
        })
      }).then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return r.ok && d.ok; }); })
        .catch(function(){ return false; })
        .then(function(ok){
          if(ok){ form.innerHTML = '<div class="transitLeadOkV1"><b>' + esc(T("Заявка отправлена!")) + '</b><span>' + esc(T("Мы свяжемся с вами в ближайшее время.")) + '</span></div>'; }
          else { btn.disabled = false; msg.textContent = T("Не удалось отправить. Напишите нам в WhatsApp или Telegram."); }
        });
    });
  }

  // «Где сейчас авто» — из нашего трекинга по VIN (если машина уже в системе перевозчика).
  function loadWhere(it){
    fetch("/api/w8-tracking?vin=" + encodeURIComponent(it.vin))
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(d){
        var box = document.getElementById("transitWhereV1");
        if(!d || !box || !Array.isArray(d.stages)) return;
        var curStage = d.stages.filter(function(s){ return s.status === "current"; })[0]
          || d.stages.filter(function(s){ return s.status === "completed"; }).pop();
        if(!curStage) return;
        var eta = d.etaChisinau || (d.container && d.container.portArrival) || d.expectedDate || "";
        var etaTxt = "";
        if(eta){
          var dt = new Date(eta);
          if(!isNaN(dt)) etaTxt = dt.toLocaleDateString(lang() === "ro" ? "ro-RO" : lang() === "en" ? "en-GB" : "ru-RU", {day:"numeric", month:"long", year:"numeric"}).replace(/\s?г\.$/, "");
        }
        box.innerHTML = '<div><span>' + esc(T("Где сейчас авто")) + '</span><b>' + esc(T(STAGES[curStage.title] || curStage.title)) + '</b></div>'
          + (etaTxt ? '<div><span>' + esc(T(d.etaChisinau ? "Ориентировочно в Кишинёве" : "Ожидаемое прибытие")) + '</span><b data-no-i18n="true">' + esc(etaTxt) + '</b></div>' : "")
          + '<a href="/tracking?vin=' + encodeURIComponent(it.vin) + '">' + esc(T("Отследить авто")) + ' →</a>';
        box.hidden = false;
      }).catch(function(){});
  }

  /* ── Роутинг: /in-transit ↔ /in-transit?id=N ── */
  // Адрес для «Копировать ссылку»/«Поделиться» (iOS Safari берёт canonical и og:url, а не строку адреса): держим их равными текущему адресу
  function setShareUrl(u){
    try{
      var l = document.querySelector('link[rel="canonical"]'); if(l) l.setAttribute("href", u);
      var o = document.querySelector('meta[property="og:url"]'); if(o) o.setAttribute("content", u);
      var t = document.querySelector('meta[name="twitter:url"]'); if(t) t.setAttribute("content", u);
    }catch(e){}
  }
  function route(){
    // /in-transit/<id> (серверная страница объявления) или старый вид ?id=
    var id = (location.pathname.match(/^\/in-transit\/(\d+)/) || [])[1] || new URLSearchParams(location.search).get("id");
    var it = id ? ITEMS.filter(function(x){ return String(x.id) === String(id); })[0] : null;
    if(it){ setShareUrl(location.origin + withLang(transitHref(it))); renderDetail(it); return; }
    setShareUrl(location.origin + withLang("/in-transit"));
    detail.hidden = true; detail.innerHTML = "";
    listWrap.hidden = false;
    if(hero) hero.hidden = false;
    document.title = T("Продажа авто в пути") + " | Apex Auto";
  }

  grid.addEventListener("click", function(e){
    var a = e.target.closest("[data-transit-id]");
    if(!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    history.pushState({}, "", withLang(a.getAttribute("href")));
    route();
  });
  document.addEventListener("apex-dict-ready", function(){ if(ITEMS && ITEMS.length){ renderList(); route(); } });
  window.addEventListener("popstate", function(ev){ if(window.ApexBack && window.ApexBack.handled(ev)) return; route(); });

  // Серверная страница объявления уже вшила список в HTML — второй запрос не нужен.
  var ssrEl = document.getElementById("ssrTransitV1"), ssr = null;
  if(ssrEl){ try{ ssr = JSON.parse(ssrEl.textContent); }catch(e){ ssr = null; } }
  if(ssr && Array.isArray(ssr.items)){
    ITEMS = ssr.items; renderList(); route();
  }else{
    grid.innerHTML = skeletons();
    fetch("/api/hot-lots?type=transit")
      .then(function(r){ return r.json(); })
      .then(function(d){ ITEMS = Array.isArray(d.items) ? d.items : []; })
      .catch(function(){ ITEMS = []; })
      .then(function(){ renderList(); route(); });
  }
})();
