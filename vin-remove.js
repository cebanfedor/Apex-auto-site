/* Страница «Удалить данные по VIN» (13.12.2026): заявка менеджеру через общий action=lead (source «Скрыть VIN»);
   дальше менеджер скрывает VIN в админке («Скрыть VIN»). Данные автоматически НЕ удаляются — только после проверки. */
(function(){
  "use strict";
  var $ = function(id){ return document.getElementById(id); };
  var lang = (function(){ var q = new URLSearchParams(location.search).get("lang") || "", s = ""; try{ s = localStorage.getItem("apexAutoLang") || ""; }catch(e){} var r = (q || s).toLowerCase(); return r.indexOf("ro") === 0 || r.indexOf("mo") === 0 ? "ro" : r.indexOf("en") === 0 ? "en" : "ru"; })();
  var TX = {
    ru: {badVin: "Проверьте VIN: 17 символов, без букв I, O, Q.", name: "Введите имя.", contact: "Укажите телефон (+373…) или Telegram (@username).", sending: "Отправляем…", ok: "Заявка отправлена. Мы проверим её и скроем данные по этому VIN.", fail: "Не удалось отправить. Напишите нам в Telegram или попробуйте позже."},
    ro: {badVin: "Verificați VIN: 17 caractere, fără literele I, O, Q.", name: "Introduceți numele.", contact: "Indicați telefonul (+373…) sau Telegram (@username).", sending: "Se trimite…", ok: "Cererea a fost trimisă. O verificăm și ascundem datele pentru acest VIN.", fail: "Nu s-a putut trimite. Scrieți-ne pe Telegram sau încercați mai târziu."},
    en: {badVin: "Check the VIN: 17 characters, no letters I, O, Q.", name: "Enter your name.", contact: "Enter a phone (+373…) or Telegram (@username).", sending: "Sending…", ok: "Request sent. We will review it and hide the data for this VIN.", fail: "Could not send. Message us on Telegram or try later."}
  }[lang];
  var qv = (new URLSearchParams(location.search).get("vin") || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if(qv && $("vrVin")) $("vrVin").value = qv.slice(0, 17);
  var form = $("vinRmForm");
  if(!form) return;
  var msg = function(t, bad){ var m = $("vrMsg"); m.textContent = t || ""; m.className = "vinRmMsgV1" + (bad ? " isBadV1" : t ? " isOkV1" : ""); };
  form.addEventListener("submit", function(ev){
    ev.preventDefault();
    var vin = $("vrVin").value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    var name = $("vrName").value.trim(), contact = $("vrContact").value.trim();
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return msg(TX.badVin, true);
    if(!name) return msg(TX.name, true);
    if(contact.replace(/\D/g, "").length < 8 && !/^@?[A-Za-z0-9_]{4,}$|t\.me\//.test(contact)) return msg(TX.contact, true);
    var btn = $("vrSubmit"); btn.disabled = true; msg(TX.sending);
    var body = {name: name, phone: contact, vin: vin, source: "Скрыть VIN", comment: $("vrNote").value.trim(), hp_website: form.hp_website.value, page: location.href.split("#")[0]};
    try{ if(window.apexAttr) body.attr = window.apexAttr(); }catch(e){}
    fetch("/api/auctions?action=lead", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)})
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ return {ok: r.ok && j.ok !== false, err: j.error}; }); })
      .then(function(r){ if(r.ok){ msg(TX.ok); form.reset(); } else { msg(r.err || TX.fail, true); } btn.disabled = false; })
      .catch(function(){ msg(TX.fail, true); btn.disabled = false; });
  });
})();
