/* Подсказки к терминам (30.11.2026): Salvage, Run & Drive, Buy Now, Timed, Rebuilt, Clean title, VIN, ACV, акциз.
   Только на страницах статей (.guideBody): первое упоминание каждого термина получает пунктирное подчёркивание, по наведению/тапу — короткое объяснение.
   Работает на языке самой страницы (RU / RO / EN). Если страницу переводит словарь i18n (русская статья при ?lang=en), подсказки не ставим — это сломало бы перевод. */
(function(){
  "use strict";
  if(window.__apexGlossaryV1) return;
  window.__apexGlossaryV1 = true;
  if(!document.querySelector(".guideBody")) return;

  var path = location.pathname;
  var pageLang = /^\/en(\/|$)|^\/en-/.test(path) ? "en" : /^\/ro(\/|$)|^\/ro-/.test(path) ? "ro" : "ru";
  var htmlLang = String(document.documentElement.lang || "").toLowerCase().slice(0, 2);
  if(htmlLang && htmlLang !== pageLang) return;
  try{
    var q = new URLSearchParams(location.search).get("lang");
    if(q && q.toLowerCase().slice(0, 2) !== pageLang) return;
    if(pageLang === "ru" && (localStorage.getItem("apexAutoLang") || "ru").toLowerCase().slice(0, 2) !== "ru") return;
  }catch(_){}

  // [id, регулярка (по языку), определение по языкам]
  var TERMS = [
    ["salvage", {all: "Salvage"},
      {ru: "Страховая сочла ремонт невыгодным и продаёт машину на аукционе. Цена ниже рыночной, но машину обычно нужно ремонтировать.",
       ro: "Asigurătorul a considerat reparația neeconomică și vinde mașina la licitație. Prețul e sub cel de piață, dar mașina de obicei trebuie reparată.",
       en: "The insurer judged the repair uneconomical and sells the car at auction. The price is below market, but the car usually needs repair."}],
    ["rd", {all: "Run\\s*(?:&|and)\\s*Drive"},
      {ru: "Пометка аукциона: на торгах машина завелась и смогла проехать. Это не гарантия, что она исправна.",
       ro: "Mențiune a licitației: la licitație mașina a pornit și a putut circula. Nu e o garanție că e în stare bună.",
       en: "An auction label: the car started and drove at the auction. It is not a guarantee that it is in good shape."}],
    ["bn", {all: "Buy\\s*Now"},
      {ru: "Можно купить сразу по фиксированной цене, не дожидаясь торгов.",
       ro: "Se poate cumpăra imediat la preț fix, fără a aștepta licitația.",
       en: "You can buy right away at a fixed price without waiting for bidding."}],
    ["timed", {all: "Timed"},
      {ru: "Онлайн-торги с закрытием по времени: ставки принимают до назначенного момента, без живого аукциониста.",
       ro: "Licitație online cu închidere la oră fixă: ofertele se primesc până la momentul stabilit, fără licitator în direct.",
       en: "Online bidding that closes at a set time: bids are accepted until the deadline, with no live auctioneer."}],
    ["rebuilt", {all: "Rebuilt"},
      {ru: "Бывшая Salvage-машина, которую восстановили и прошли проверку. В документах стоит отметка Rebuilt.",
       ro: "Fostă mașină Salvage, reparată și care a trecut inspecția. În acte apare mențiunea Rebuilt.",
       en: "A former Salvage car that was repaired and passed inspection. The documents carry a Rebuilt mark."}],
    ["clean", {all: "Clean\\s+title"},
      {ru: "«Чистый» титул: у машины нет отметки страховой о полной потере.",
       ro: "Titlu «curat»: mașina nu are mențiunea asigurătorului de pierdere totală.",
       en: "A “clean” title: the car has no insurer's total-loss mark."}],
    ["vin", {all: "VIN"},
      {ru: "17-значный номер кузова. По нему видно историю автомобиля: торги, ДТП, пробег.",
       ro: "Număr de caroserie din 17 caractere. După el se vede istoricul mașinii: licitații, accidente, kilometraj.",
       en: "A 17-character body number. It shows the car's history: auctions, accidents, mileage."}],
    ["acv", {all: "ACV"},
      {ru: "Оценка аукциона: сколько стоила бы такая машина целой, до повреждений.",
       ro: "Estimarea licitației: cât ar costa mașina întreagă, înainte de avarii.",
       en: "The auction's estimate of what the car would be worth undamaged."}],
    ["excise", {ru: "акциз\\p{L}*", ro: "acciz\\p{L}*", en: "excise\\s+dut\\p{L}*"},
      {ru: "Налог при ввозе в Молдову. Зависит от возраста, объёма двигателя и типа топлива.",
       ro: "Taxă la importul în Moldova. Depinde de vârstă, capacitatea motorului și tipul de combustibil.",
       en: "A tax on import into Moldova. It depends on age, engine size and fuel type."}]
  ];

  var SKIP = "a,button,h1,h2,h3,h4,h5,h6,summary,script,style,code,pre,.glTermV1,[data-no-i18n]";
  function rx(t){
    var src = t[1][pageLang] || t[1].all;
    if(!src) return null;
    return new RegExp("(^|[^\\p{L}\\p{N}_])(" + src + ")(?![\\p{L}\\p{N}_])", "iu");
  }
  var done = {};
  function wrapIn(root){
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {acceptNode: function(n){
      if(!n.nodeValue || n.nodeValue.length < 3) return NodeFilter.FILTER_REJECT;
      var p = n.parentElement;
      return p && !p.closest(SKIP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }});
    var nodes = [], n;
    while((n = tw.nextNode())) nodes.push(n);
    TERMS.forEach(function(t){
      if(done[t[0]]) return;
      var re = rx(t); if(!re) return;
      for(var i = 0; i < nodes.length; i++){
        var node = nodes[i];
        if(!node.parentNode) continue;
        var m = re.exec(node.nodeValue);
        if(!m) continue;
        var start = m.index + m[1].length, word = m[2];
        var after = node.splitText(start);
        var rest = after.splitText(word.length);
        var span = document.createElement("span");
        span.className = "glTermV1"; span.tabIndex = 0; span.setAttribute("role", "button");
        span.setAttribute("data-gl", t[0]); span.textContent = word;
        after.parentNode.replaceChild(span, after);
        nodes[i] = rest;               // остаток узла может содержать другие термины
        nodes.splice(i, 0, node);      // и «голова» тоже
        done[t[0]] = true;
        break;
      }
    });
  }

  var tip, curEl = null;
  function def(id){ for(var i = 0; i < TERMS.length; i++) if(TERMS[i][0] === id) return TERMS[i][2][pageLang]; return ""; }
  function hide(){ if(tip) tip.hidden = true; curEl = null; }
  function show(el){
    if(!tip){
      tip = document.createElement("div");
      tip.className = "glTipV1"; tip.setAttribute("role", "tooltip"); tip.hidden = true; tip.setAttribute("data-no-i18n", "true");
      document.body.appendChild(tip);
    }
    curEl = el;
    tip.textContent = def(el.getAttribute("data-gl"));
    tip.hidden = false; tip.style.left = "0px"; tip.style.top = "0px";
    var r = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight, vw = document.documentElement.clientWidth;
    var left = Math.max(10, Math.min(vw - tw - 10, r.left + r.width / 2 - tw / 2));
    var top = r.top - th - 10; if(top < 8) top = r.bottom + 10;
    tip.style.left = Math.round(left + window.scrollX) + "px";
    tip.style.top = Math.round(top + window.scrollY) + "px";
  }
  function init(){
    var st = document.createElement("style");
    st.textContent = ".glTermV1{border-bottom:1.5px dotted #ed0012;cursor:help;color:inherit;white-space:nowrap}"
      + ".glTermV1:hover,.glTermV1:focus-visible{background:#fff0f1;outline:0}"
      + ".glTipV1{position:absolute;z-index:10001;max-width:min(300px,calc(100vw - 20px));padding:10px 12px;border-radius:10px;background:#14181f;color:#fff;font:500 13.5px/1.45 var(--font,Inter,system-ui,sans-serif);box-shadow:0 10px 30px rgba(15,18,24,.3);pointer-events:none}";
    document.head.appendChild(st);
    document.querySelectorAll(".guideBody").forEach(wrapIn);
    document.addEventListener("mouseover", function(e){ var t = e.target.closest && e.target.closest(".glTermV1"); if(t) show(t); });
    document.addEventListener("mouseout", function(e){ if(e.target.closest && e.target.closest(".glTermV1")) hide(); });
    document.addEventListener("focusin", function(e){ var t = e.target.closest && e.target.closest(".glTermV1"); if(t) show(t); });
    document.addEventListener("focusout", hide);
    document.addEventListener("click", function(e){
      var t = e.target.closest && e.target.closest(".glTermV1");
      if(t){ if(curEl === t && !tip.hidden) hide(); else show(t); } else hide();
    });
    document.addEventListener("keydown", function(e){ if(e.key === "Escape") hide(); });
    window.addEventListener("scroll", hide, {passive: true});
  }
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", function(){ setTimeout(init, 300); }); else setTimeout(init, 300);
})();
