(function(){
  if(/^\/admin/.test(location.pathname)) return;
  try{
    if(/[?&]notrack=1/.test(location.search)) localStorage.setItem("apexNoTrack", "1");
    if(/[?&]notrack=0/.test(location.search)) localStorage.removeItem("apexNoTrack");
    if(localStorage.getItem("apexNoTrack")) return;
  }catch(e){}
  var URL_ = "/api/track", last = "";

  // ---- Источник трафика (04.12.2026): «источник/канал» в стиле GA — google/organic, google/cpc, instagram/social,
  // telegram/channel, (direct)/(none)… Сессионный канал — в sessionStorage (ничего не храним между визитами);
  // «последнее не прямое касание» (30 дней) и «первое касание» (90 дней) — в localStorage ТОЛЬКО после согласия на cookie.
  // Идут в заявку (attr) и в каждый хит (ch) — в админке видно, какой канал приводит заявки и деньги.
  var DAY = 864e5, ATTR_KEY = "apexAttrV1", SESS_KEY = "apexSessV1";
  var SOCIAL = {"instagram.com":"instagram","l.instagram.com":"instagram","facebook.com":"facebook","m.facebook.com":"facebook","l.facebook.com":"facebook","lm.facebook.com":"facebook","fb.com":"facebook","youtube.com":"youtube","m.youtube.com":"youtube","youtu.be":"youtube","tiktok.com":"tiktok","vm.tiktok.com":"tiktok","t.me":"telegram","telegram.me":"telegram","web.telegram.org":"telegram","telegram.org":"telegram","vk.com":"vk","ok.ru":"ok","linkedin.com":"linkedin","pinterest.com":"pinterest","t.co":"twitter","x.com":"twitter","twitter.com":"twitter","whatsapp.com":"whatsapp","api.whatsapp.com":"whatsapp","wa.me":"whatsapp","viber.com":"viber"};
  var SEARCH = [["google", /(^|\.)google\./], ["bing", /(^|\.)bing\.com$/], ["yandex", /(^|\.)(yandex\.|ya\.ru$)/], ["duckduckgo", /(^|\.)duckduckgo\.com$/], ["yahoo", /(^|\.)yahoo\./], ["ecosia", /(^|\.)ecosia\.org$/], ["baidu", /(^|\.)baidu\.com$/]];
  function clean(s, n){ return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9_.\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, n || 20); }
  function refHost(){
    try{
      var h = new URL(document.referrer).hostname.replace(/^www\./, "").toLowerCase();
      return !h || h === "apexauto.md" || /\.apexauto\.md$/.test(h) ? "" : h;
    }catch(e){ return ""; }
  }
  function consent(){ try{ return localStorage.getItem("apexCookieConsent") === "1"; }catch(e){ return false; } }
  function classify(){
    var q = new URLSearchParams(location.search);
    var us = q.get("utm_source"), um = q.get("utm_medium"), cmp = clean(q.get("utm_campaign"), 30);
    var s = "", m = "";
    if(us){ s = clean(us); m = clean(um) || "(not_set)"; }
    else if(q.get("gclid") || q.get("gbraid") || q.get("wbraid")){ s = "google"; m = "cpc"; }
    else if(q.get("ttclid")){ s = "tiktok"; m = "cpc"; }
    else{
      var h = refHost();
      if(h){
        for(var i = 0; i < SEARCH.length && !s; i++) if(SEARCH[i][1].test(h)){ s = SEARCH[i][0]; m = "organic"; }
        if(!s && SOCIAL[h]){ s = SOCIAL[h]; m = "social"; }
        if(!s){ s = clean(h, 28); m = "referral"; }
      }else if(q.get("fbclid")){ s = "facebook"; m = "social"; }
    }
    return s ? {ch:(s + "/" + m).slice(0, 40), cmp:cmp} : null;
  }
  function readAttr(){ try{ return JSON.parse(localStorage.getItem(ATTR_KEY) || "{}") || {}; }catch(e){ return {}; } }
  function sess(){
    var s = null;
    try{ s = JSON.parse(sessionStorage.getItem(SESS_KEY) || "null"); }catch(e){}
    if(s && s.ch) return s;
    var c = classify();
    s = {ch:c ? c.ch : "(direct)/(none)", cmp:c ? c.cmp : "", lp:location.pathname.slice(0, 120), t:Date.now()};
    try{ sessionStorage.setItem(SESS_KEY, JSON.stringify(s)); }catch(e){}
    if(c && consent()){
      try{
        var a = readAttr(), t = {ch:c.ch, cmp:c.cmp, lp:s.lp, t:Date.now()};
        a.last = t;
        if(!a.first || Date.now() - a.first.t > 90 * DAY) a.first = t;
        localStorage.setItem(ATTR_KEY, JSON.stringify(a));
      }catch(e){}
    }
    return s;
  }
  // Что отправить вместе с заявкой: канал последнего не прямого касания (30 дней), иначе сессионный; плюс первое касание
  window.apexAttr = function(){
    var s = sess(), a = consent() ? readAttr() : {};
    var l = a.last && Date.now() - a.last.t < 30 * DAY ? a.last : null;
    return {ch:(l ? l.ch : s.ch), ft:(a.first && a.first.ch) || "", cmp:(l ? l.cmp : s.cmp) || "", lp:(l ? l.lp : s.lp) || ""};
  };

  function send(o){
    try{
      o.ch = sess().ch;
      var body = JSON.stringify(o);
      if(navigator.sendBeacon){ navigator.sendBeacon(URL_, new Blob([body], {type:"application/json"})); }
      else{ fetch(URL_, {method:"POST", headers:{"content-type":"application/json"}, body:body, keepalive:true}); }
    }catch(e){}
  }
  function view(){
    var p = location.pathname;
    if(p === last) return;
    last = p;
    send({p:p, r:document.referrer});
  }
  view();
  ["pushState", "replaceState"].forEach(function(fn){
    var orig = history[fn];
    history[fn] = function(){ var r = orig.apply(this, arguments); try{ view(); }catch(e){} return r; };
  });
  window.addEventListener("popstate", function(ev){ if(window.ApexBack && window.ApexBack.handled(ev)) return; view(); });
  setInterval(function(){ if(!document.hidden) send({p:location.pathname, hb:1}); }, 45000);
  // Событие дублируется в Google Analytics (gtag) и в dataLayer для Tag Manager — но только после согласия на cookie.
  // Главная конверсия отправляется под стандартным именем GA4 generate_lead — её достаточно отметить как «ключевое событие».
  function toGoogle(ev, x){
    try{
      if(!consent()) return;
      var b = String(ev).split(":"), name = b[0] === "lead_sent" ? "generate_lead" : b[0], det = b[1] || "";
      var par = {apex_detail:det, apex_channel:sess().ch};
      if(x && x.l) par.apex_label = String(x.l).slice(0, 60);
      if(typeof window.gtag === "function") window.gtag("event", name, par);
      (window.dataLayer = window.dataLayer || []).push({event:"apex_" + b[0], apex_detail:det, apex_channel:par.apex_channel});
    }catch(e){}
  }
  window.apexTrack = function(ev, x){
    var o = {p:location.pathname, e:ev};
    if(x && typeof x === "object") o.x = x;
    send(o);
    toGoogle(ev, x);
  };
  // ---- воронка заявок (27.11.2026): куда нажимают и откуда уходят заявки ----
  document.addEventListener("click", function(e){
    try{
      var hc = e.target && e.target.closest ? e.target.closest("[data-hero-cta]") : null;
      if(hc) window.apexTrack("hero_cta:" + String(hc.getAttribute("data-hero-cta")).replace(/[^a-z0-9_]/g, "").slice(0, 20));
      var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
      if(!a) return;
      if(a.id === "tgBtn"){ window.apexTrack("calc_share:tg"); return; }
      var h = a.getAttribute("href") || "", k = "";
      if(/^tel:/i.test(h)) k = "phone";
      else if(/^mailto:/i.test(h)) k = "email";
      else if(/(^|\/\/)(t\.me|telegram\.me)\//i.test(h) || /^tg:/i.test(h)) k = "tg";
      else if(/whatsapp|wa\.me/i.test(h)) k = "wa";
      if(k) window.apexTrack("contact_click:" + k);
    }catch(_){}
  }, true);
  // успешная отправка любой формы-заявки (action=lead): источник — по странице; в тело заявки добавляем канал (attr)
  try{
    var of = window.fetch;
    window.fetch = function(u, o){
      var isLead = false;
      try{
        isLead = !!(o && String(o.method || "").toUpperCase() === "POST" && /action=lead/.test(String(u && u.url || u)));
        if(isLead && typeof o.body === "string"){
          var b = JSON.parse(o.body);
          if(b && typeof b === "object" && !b.attr){ b.attr = window.apexAttr(); o = Object.assign({}, o, {body:JSON.stringify(b)}); }
        }
      }catch(_){}
      var p = of.call(this, u, o);
      try{
        if(isLead){
          var path = location.pathname;
          var src = path === "/" ? "home" : /^\/auctions\/./.test(path) ? "lot" : /^\/auctions/.test(path) ? "catalog" : /^\/in-transit/.test(path) ? "transit" : /^\/(korea|canada)/.test(path) ? "carcat" : /^\/contacts/.test(path) ? "contacts" : /^\/vin/.test(path) ? "vin" : "other";
          p.then(function(r){ if(r && r.ok) window.apexTrack("lead_sent:" + src); }).catch(function(){});
        }
      }catch(_){}
      return p;
    };
  }catch(_){}
})();
