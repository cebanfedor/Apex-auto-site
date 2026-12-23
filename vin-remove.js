/* Страница «Удалить данные по VIN» (13.12.2026; 23.12.2026 — выбор способа связи Telegram/WhatsApp/Email/звонок и кнопки «написать нам сами»):
   заявка менеджеру через общий action=lead (source «Скрыть VIN»); дальше менеджер скрывает VIN в админке («Скрыть VIN»).
   Данные автоматически НЕ удаляются — только после проверки. Ответ клиенту — тем способом, который он выбрал. */
(function(){
  "use strict";
  var $ = function(id){ return document.getElementById(id); };
  function curLang(){
    var q = new URLSearchParams(location.search).get("lang") || "", s = "";
    try{ s = localStorage.getItem("apexAutoLang") || ""; }catch(e){}
    var r = (q || s || document.documentElement.lang || "").toLowerCase();
    return r.indexOf("ro") === 0 || r.indexOf("mo") === 0 ? "ro" : r.indexOf("en") === 0 ? "en" : "ru";
  }
  var ALL = {
    ru: {badVin: "Проверьте VIN: 17 символов, без букв I, O, Q.", name: "Введите имя.", sending: "Отправляем…",
      ok: "Заявка отправлена. Мы проверим её и скроем данные по этому VIN. Ответим вам: ", fail: "Не удалось отправить. Напишите нам в Telegram или попробуйте позже.",
      m: {telegram: "в Telegram", whatsapp: "в WhatsApp", email: "на email", phone: "по телефону"},
      lbl: {telegram: "Ваш Telegram", whatsapp: "Ваш номер WhatsApp", email: "Ваш email", phone: "Ваш телефон"},
      ph: {telegram: "@username", whatsapp: "+373 68 832 032", email: "name@example.com", phone: "+373 68 832 032"},
      bad: {telegram: "Укажите Telegram: @username или ссылку t.me/…", whatsapp: "Укажите номер WhatsApp в международном формате: +373…", email: "Проверьте email.", phone: "Укажите телефон в международном формате: +373…"},
      msg: "Здравствуйте! Прошу скрыть данные по VIN: "},
    ro: {badVin: "Verificați VIN: 17 caractere, fără literele I, O, Q.", name: "Introduceți numele.", sending: "Se trimite…",
      ok: "Cererea a fost trimisă. O verificăm și ascundem datele pentru acest VIN. Vă răspundem ", fail: "Nu s-a putut trimite. Scrieți-ne pe Telegram sau încercați mai târziu.",
      m: {telegram: "pe Telegram", whatsapp: "pe WhatsApp", email: "pe email", phone: "la telefon"},
      lbl: {telegram: "Telegram-ul dvs.", whatsapp: "Numărul dvs. WhatsApp", email: "Email-ul dvs.", phone: "Telefonul dvs."},
      ph: {telegram: "@username", whatsapp: "+373 68 832 032", email: "name@example.com", phone: "+373 68 832 032"},
      bad: {telegram: "Indicați Telegram: @username sau link t.me/…", whatsapp: "Indicați numărul WhatsApp în format internațional: +373…", email: "Verificați email-ul.", phone: "Indicați telefonul în format internațional: +373…"},
      msg: "Bună ziua! Vă rog să ascundeți datele pentru VIN: "},
    en: {badVin: "Check the VIN: 17 characters, no letters I, O, Q.", name: "Enter your name.", sending: "Sending…",
      ok: "Request sent. We will review it and hide the data for this VIN. We will reply ", fail: "Could not send. Message us on Telegram or try later.",
      m: {telegram: "on Telegram", whatsapp: "on WhatsApp", email: "by email", phone: "by phone"},
      lbl: {telegram: "Your Telegram", whatsapp: "Your WhatsApp number", email: "Your email", phone: "Your phone"},
      ph: {telegram: "@username", whatsapp: "+373 68 832 032", email: "name@example.com", phone: "+373 68 832 032"},
      bad: {telegram: "Enter Telegram: @username or a t.me/… link", whatsapp: "Enter the WhatsApp number in international format: +373…", email: "Check the email address.", phone: "Enter the phone in international format: +373…"},
      msg: "Hello! Please hide the data for VIN: "}
  };
  var CH = {ru: {telegram: "Telegram", whatsapp: "WhatsApp", email: "Email", phone: "Звонок"}, ro: {telegram: "Telegram", whatsapp: "WhatsApp", email: "Email", phone: "Apel"}, en: {telegram: "Telegram", whatsapp: "WhatsApp", email: "Email", phone: "Call"}};
  var LEG = {ru: "Как с вами связаться", ro: "Cum vă contactăm", en: "How should we contact you"};
  var TX = ALL[curLang()];
  var form = $("vinRmForm");
  if(!form) return;
  var qv = (new URLSearchParams(location.search).get("vin") || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if(qv && $("vrVin")) $("vrVin").value = qv.slice(0, 17);
  function method(){ var c = form.querySelector('input[name="method"]:checked'); return c ? c.value : "telegram"; }
  function pretty(){
    var l = curLang(), m = method(); TX = ALL[l];
    $("vrContactLbl").textContent = TX.lbl[m];
    var inp = $("vrContact"); inp.placeholder = TX.ph[m];
    inp.type = m === "email" ? "email" : m === "phone" || m === "whatsapp" ? "tel" : "text";
    inp.setAttribute("autocomplete", m === "email" ? "email" : m === "telegram" ? "off" : "tel");
    inp.setAttribute("inputmode", m === "email" ? "email" : m === "telegram" ? "text" : "tel");
    var lg = form.querySelector("legend"); if(lg) lg.textContent = LEG[l];
    var sp = form.querySelectorAll(".vrChipV1 span"); [].forEach.call(sp, function(el){ var v = el.previousElementSibling.value; el.textContent = CH[l][v]; });
    directLinks();
  }
  function directLinks(){
    var vin = $("vrVin").value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    var text = TX.msg + (vin || "…");
    var tg = $("vrDirTg"), wa = $("vrDirWa"), ml = $("vrDirMail");
    if(wa) wa.href = "https://wa.me/37368832032?text=" + encodeURIComponent(text);
    if(ml) ml.href = "mailto:apexauto.import@gmail.com?subject=" + encodeURIComponent("VIN: " + (vin || "")) + "&body=" + encodeURIComponent(text);
    if(tg) tg.href = "https://t.me/fedukusa";
  }
  function normPhone(v){
    var raw = String(v || "").trim(), d = raw.replace(/\D/g, "");
    if(/^00/.test(d)) d = d.slice(2); else if(/^0\d{8}$/.test(d)) d = "373" + d.slice(1); // 068832032 → 37368832032
    if(raw.charAt(0) !== "+" && !/^373/.test(d) && !/^00/.test(raw)) return /^\d{8,15}$/.test(d) && d.length >= 11 ? "+" + d : "";
    return d.length >= 8 && d.length <= 15 ? "+" + d : "";
  }
  function check(m, v){
    v = v.trim();
    if(m === "telegram"){ var h = v.replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").replace(/^@/, "").replace(/[\/?].*$/, ""); return /^[A-Za-z0-9_]{4,32}$/.test(h) ? "@" + h : ""; }
    if(m === "email") return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(v) ? v : "";
    return normPhone(v);
  }
  var msg = function(t, bad){ var m = $("vrMsg"); m.textContent = t || ""; m.className = "vinRmMsgV1" + (bad ? " isBadV1" : t ? " isOkV1" : ""); };
  form.addEventListener("change", function(ev){ if(ev.target && ev.target.name === "method"){ $("vrContact").value = ""; msg(""); pretty(); $("vrContact").focus(); } });
  $("vrVin").addEventListener("input", directLinks);
  pretty();
  try{ new MutationObserver(function(){ pretty(); }).observe(document.documentElement, {attributes: true, attributeFilter: ["lang"]}); }catch(e){}
  window.addEventListener("storage", pretty);
  document.addEventListener("click", function(ev){ if(ev.target && ev.target.closest && ev.target.closest(".langSwitcherV165")) setTimeout(pretty, 60); });
  form.addEventListener("submit", function(ev){
    ev.preventDefault();
    TX = ALL[curLang()];
    var vin = $("vrVin").value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    var name = $("vrName").value.trim(), m = method(), contact = check(m, $("vrContact").value);
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return msg(TX.badVin, true);
    if(!name) return msg(TX.name, true);
    if(!contact) return msg(TX.bad[m], true);
    var btn = $("vrSubmit"); btn.disabled = true; msg(TX.sending);
    var note = $("vrNote").value.trim();
    var body = {name: name, vin: vin, source: "Скрыть VIN", contact_method: m, lang: curLang(), comment: "Способ связи: " + CH.ru[m] + " — " + contact + (note ? "\n" + note : ""), hp_website: form.hp_website.value, page: location.href.split("#")[0]};
    if(m === "email") body.email = contact; else body.phone = contact;
    try{ if(window.apexAttr) body.attr = window.apexAttr(); }catch(e){}
    fetch("/api/auctions?action=lead", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)})
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ return {ok: r.ok && j.ok !== false, err: j.error}; }); })
      .then(function(r){ if(r.ok){ msg(TX.ok + TX.m[m] + "."); form.reset(); pretty(); } else { msg(r.err || TX.fail, true); } btn.disabled = false; })
      .catch(function(){ msg(TX.fail, true); btn.disabled = false; });
  });
})();
