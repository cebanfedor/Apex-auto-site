/* Закрытый кабинет Manheim (28.12.2026). Свои переводы RU/RO/EN. API: /api/portal. */
(function(){
  "use strict";
  var root = document.getElementById("portal");
  if(!root) return;
  var LANG = (function(){ var l = String(window.APEX_LANG || document.documentElement.lang || "ru").slice(0, 2); return l === "ro" || l === "en" ? l : "ru"; })();
  var LI = LANG === "ro" ? 1 : LANG === "en" ? 2 : 0;
  var TX = {
    k:["ЗАКРЫТЫЙ КАБИНЕТ","CONT PRIVAT","PRIVATE ACCOUNT"],
    h:["Автомобили Manheim — только для клиентов Apex Auto","Mașini Manheim — doar pentru clienții Apex Auto","Manheim cars — for Apex Auto clients only"],
    p:["Доступ по заявке: мы проверяем каждого клиента и открываем каталог вручную.","Acces pe bază de cerere: verificăm fiecare client și deschidem catalogul manual.","Access by request: we check every client and open the catalog manually."],
    b1:["Свежие лоты Manheim с фото и состоянием","Loturi Manheim noi, cu poze și stare","Fresh Manheim lots with photos and condition"],
    b2:["Расчёт «под ключ» в Молдову от Apex","Calcul „la cheie” în Moldova de la Apex","Turnkey calculation to Moldova by Apex"],
    b3:["Покупка и доставка — через нас","Cumpărare și livrare — prin noi","Purchase and delivery — through us"],
    t_in:["Войти","Intră","Sign in"], t_up:["Заявка на доступ","Cerere de acces","Request access"],
    name:["Имя и фамилия","Nume și prenume","Full name"], phone:["Телефон","Telefon","Phone"], email:["Почта","Email","Email"],
    birth:["Дата рождения","Data nașterii","Date of birth"], pass:["Пароль","Parolă","Password"],
    pass_h:["Минимум 8 символов, буквы и цифры","Minimum 8 caractere, litere și cifre","At least 8 characters, letters and digits"],
    consent:["Согласен на обработку персональных данных (имя, телефон, почта, дата рождения) для открытия доступа и связи со мной.","Sunt de acord cu prelucrarea datelor personale (nume, telefon, email, data nașterii) pentru acces și contact.","I agree to the processing of my personal data (name, phone, email, date of birth) to grant access and contact me."],
    privacy:["Политика конфиденциальности","Politica de confidențialitate","Privacy policy"],
    go_in:["Войти","Intră","Sign in"], go_up:["Отправить заявку","Trimite cererea","Send request"],
    e_bad:["Неверная почта или пароль","Email sau parolă greșită","Wrong email or password"],
    e_lock:["Слишком много попыток. Попробуйте через 15 минут.","Prea multe încercări. Încearcă peste 15 minute.","Too many attempts. Try again in 15 minutes."],
    e_many:["Слишком много запросов. Подождите немного.","Prea multe cereri. Așteaptă puțin.","Too many requests. Please wait a bit."],
    e_exists:["Эта почта уже зарегистрирована. Войдите или напишите нам.","Acest email este deja înregistrat. Intră sau scrie-ne.","This email is already registered. Sign in or contact us."],
    e_inv:["Проверьте выделенные поля","Verifică câmpurile marcate","Please check the highlighted fields"],
    e_srv:["Сервис временно недоступен. Попробуйте позже.","Serviciu indisponibil temporar. Încearcă mai târziu.","Service temporarily unavailable. Try again later."],
    e_blocked:["Доступ закрыт. Свяжитесь с менеджером.","Acces închis. Contactează managerul.","Access closed. Please contact the manager."],
    pend_h:["Заявка принята","Cererea a fost primită","Request received"],
    pend_p:["Мы проверим данные и откроем доступ вручную — обычно в течение дня. Напишите Фёдору в Telegram, чтобы ускорить.","Vom verifica datele și vom deschide accesul manual — de obicei în decurs de o zi. Scrie-i lui Fedor pe Telegram ca să grăbim.","We will check your details and open access manually — usually within a day. Message Fedor on Telegram to speed it up."],
    tg:["Написать в Telegram","Scrie pe Telegram","Message on Telegram"],
    blk_h:["Доступ закрыт","Acces închis","Access closed"],
    out:["Выйти","Ieșire","Sign out"],
    hello:["Здравствуйте","Bună ziua","Hello"],
    soon_h:["Каталог Manheim подключается","Catalogul Manheim se conectează","The Manheim catalog is being connected"],
    soon_p:["Доступ к вашему аккаунту уже открыт. Как только источник данных заработает, лоты появятся здесь — мы напишем вам.","Accesul la cont este deschis. Când sursa de date va fi activă, loturile vor apărea aici — te vom anunța.","Your access is open. As soon as the data source is live, lots will appear here — we will let you know."],
    cnt:["Лотов","Loturi","Lots"], search:["Найти","Caută","Search"], q_ph:["Марка, модель","Marcă, model","Make, model"],
    odo:["Пробег","Rulaj","Mileage"], loc:["Локация","Locație","Location"], sale:["Торги","Licitație","Sale"], grade:["Оценка","Notă","Grade"], color:["Цвет","Culoare","Color"], vin:["VIN","VIN","VIN"],
    cond:["Состояние","Stare","Condition"], dmg:["Повреждения","Daune","Damage"],
    ask:["Рассчитать и купить через Apex","Calculează și cumpără prin Apex","Calculate and buy via Apex"],
    vin_note:["Полный VIN и номер лота — у менеджера.","VIN complet și numărul lotului — la manager.","Full VIN and lot number — from your manager."],
    cap:["Достигнут суточный лимит просмотров. Продолжим завтра или напишите менеджеру.","Limita zilnică de vizualizări a fost atinsă. Continuăm mâine sau scrie managerului.","Daily view limit reached. Continue tomorrow or contact your manager."],
    load:["Загрузка…","Se încarcă…","Loading…"]
  };
  var t = function(k){ return (TX[k] || [k, k, k])[LI]; };
  var e = function(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); };
  var TG = "https://t.me/fedukusa";
  var state = {user: null, manheim: false, tab: "in", items: [], total: 0, q: ""};

  function api(action, opts, qs){
    opts = opts || {};
    return fetch("/api/portal?action=" + action + (qs ? "&" + qs : ""), {
      method: opts.body ? "POST" : "GET", credentials: "same-origin",
      headers: opts.body ? {"content-type": "application/json"} : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function(r){ return r.json().catch(function(){ return {ok: false, error: "server"}; }).then(function(j){ j.status = r.status; return j; }); })
      .catch(function(){ return {ok: false, error: "server", status: 0}; });
  }
  var errText = function(j){
    var c = j && j.error;
    return c === "bad_credentials" ? t("e_bad") : c === "locked" ? t("e_lock") : c === "too_many" || c === "slow_down" ? t("e_many") : c === "exists" ? t("e_exists") : c === "invalid" ? t("e_inv")
      : c === "blocked" ? t("e_blocked") : c === "cap" ? t("cap") : t("e_srv");
  };

  // персональная «сетка» поверх страницы: имя+код клиента (фон слабый — но видна на скриншотах)
  function mark(){
    var old = document.getElementById("ptMark"); if(old) old.remove();
    if(!state.user) return;
    var txt = e(state.user.code + " · " + state.user.name.split(" ")[0]);
    var svg = "<svg xmlns='http://www.w3.org/2000/svg' width='260' height='150'><text x='10' y='90' transform='rotate(-24 130 75)' font-family='Arial' font-weight='700' font-size='15' fill='#000'>" + txt + "</text></svg>";
    var d = document.createElement("div"); d.id = "ptMark"; d.className = "ptMarkV1";
    d.style.backgroundImage = "url(\"data:image/svg+xml;utf8," + encodeURIComponent(svg) + "\")";
    document.body.appendChild(d);
  }

  function landing(){
    var up = state.tab === "up";
    root.innerHTML =
      '<div class="ptHeroV1"><div class="ptTxtV1"><span class="ptKickV1">' + t("k") + '</span><h1>' + t("h") + '</h1><p>' + t("p") + '</p>' +
      '<ul class="ptListV1"><li>' + t("b1") + '</li><li>' + t("b2") + '</li><li>' + t("b3") + '</li></ul></div>' +
      '<div class="ptCardV1"><div class="ptTabsV1" role="tablist"><button type="button" data-tab="in" class="' + (up ? "" : "is-on") + '">' + t("t_in") + '</button><button type="button" data-tab="up" class="' + (up ? "is-on" : "") + '">' + t("t_up") + '</button></div>' +
      (up ? signupForm() : signinForm()) + '</div></div>';
    root.querySelectorAll("[data-tab]").forEach(function(b){ b.onclick = function(){ state.tab = b.dataset.tab; landing(); }; });
    var f = root.querySelector("form");
    f.onsubmit = function(ev){ ev.preventDefault(); up ? submitUp(f) : submitIn(f); };
  }
  var field = function(n, label, type, ac, extra){ return '<label>' + label + '<input name="' + n + '" type="' + type + '" autocomplete="' + ac + '" required ' + (extra || "") + '></label>'; };
  function signinForm(){
    return '<form class="ptFormV1" novalidate>' + field("email", t("email"), "email", "username") + field("password", t("pass"), "password", "current-password") +
      '<p class="ptErrV1" hidden></p><button class="ptBtnV1" type="submit">' + t("go_in") + '</button></form>';
  }
  function signupForm(){
    return '<form class="ptFormV1" novalidate>' + field("name", t("name"), "text", "name", 'maxlength="80"') +
      '<div class="ptRow2V1">' + field("phone", t("phone"), "tel", "tel", 'placeholder="+373 …"') + field("birth", t("birth"), "date", "bday", 'max="' + new Date().toISOString().slice(0, 10) + '"') + '</div>' +
      field("email", t("email"), "email", "email") + field("password", t("pass"), "password", "new-password", 'minlength="8"') + '<p class="ptHintV1">' + t("pass_h") + '</p>' +
      '<label class="ptHpV1" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>' +
      '<label class="ptConsentV1"><input type="checkbox" name="consent" required><span>' + t("consent") + ' <a href="/privacy" target="_blank" rel="noopener">' + t("privacy") + '</a></span></label>' +
      '<p class="ptErrV1" hidden></p><button class="ptBtnV1" type="submit">' + t("go_up") + '</button></form>';
  }
  function showErr(f, msg, fields){
    var p = f.querySelector(".ptErrV1"); p.textContent = msg; p.hidden = !msg;
    f.querySelectorAll("input").forEach(function(i){ i.classList.toggle("is-bad", !!(fields && fields[i.name])); });
  }
  function submitIn(f){
    var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
    api("login", {body: {email: f.email.value, password: f.password.value}}).then(function(j){
      b.disabled = false;
      if(j.ok){ state.user = j.user; boot(); } else showErr(f, errText(j));
    });
  }
  function submitUp(f){
    var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
    api("register", {body: {name: f.name.value, phone: f.phone.value, birth: f.birth.value, email: f.email.value, password: f.password.value, website: f.website.value, consent: f.consent.checked}}).then(function(j){
      b.disabled = false;
      if(j.ok){ state.user = j.user; boot(); } else showErr(f, errText(j), j.fields);
    });
  }
  function bar(){
    return '<div class="ptBarV1"><div><b>' + t("hello") + ', ' + e(state.user.name.split(" ")[0]) + '</b><br><small>' + e(state.user.email) + '</small></div><button class="ptBtnV1 ptBtnGhostV1" type="button" id="ptOut">' + t("out") + '</button></div>';
  }
  function bindOut(){ var o = document.getElementById("ptOut"); if(o) o.onclick = function(){ api("logout", {body: {}}).then(function(){ state.user = null; state.tab = "in"; mark(); landing(); }); }; }
  function stateBox(h, p, btn){ return '<div class="ptStateV1"><h2>' + h + '</h2><p>' + p + '</p>' + (btn || "") + '</div>'; }

  function pending(){
    root.innerHTML = bar() + stateBox(t("pend_h"), t("pend_p"), '<a class="ptBtnV1" href="' + TG + '" target="_blank" rel="noopener">' + t("tg") + '</a>');
    bindOut();
  }
  function blocked(){ root.innerHTML = bar() + stateBox(t("blk_h"), t("e_blocked"), '<a class="ptBtnV1" href="' + TG + '" target="_blank" rel="noopener">' + t("tg") + '</a>'); bindOut(); }

  function money(n){ return n ? Number(n).toLocaleString(LANG === "ru" ? "ru-RU" : LANG === "ro" ? "ro-RO" : "en-US") + " $" : ""; }
  function approved(){
    root.innerHTML = bar() + '<div id="ptBody">' + (state.manheim ? '<p class="ptHintV1">' + t("load") + '</p>' : stateBox(t("soon_h"), t("soon_p"))) + '</div>';
    bindOut();
    if(state.manheim) search();
  }
  function search(){
    var body = document.getElementById("ptBody");
    api("list", null, state.q ? "q=" + encodeURIComponent(state.q) : "").then(function(j){
      if(!j.ok){ body.innerHTML = '<p class="ptErrV1">' + e(errText(j)) + '</p>'; return; }
      if(j.connected === false){ body.innerHTML = stateBox(t("soon_h"), t("soon_p")); return; }
      state.items = j.items || []; state.total = j.total || state.items.length;
      body.innerHTML = '<form class="ptFormV1 ptSearchV1" style="grid-auto-flow:column;grid-template-columns:1fr auto;margin-bottom:14px"><input name="q" value="' + e(state.q) + '" placeholder="' + t("q_ph") + '"><button class="ptBtnV1" type="submit">' + t("search") + '</button></form>' +
        '<p class="ptHintV1" style="margin-bottom:10px">' + t("cnt") + ': ' + state.total + '</p><div class="ptGridV1">' + state.items.map(function(l, i){
          return '<button type="button" class="ptLotV1" data-i="' + i + '">' + (l.images[0] ? '<img src="' + e(l.images[0]) + '" alt="" loading="lazy" draggable="false">' : '<img alt="">') +
            '<span class="ptLotBodyV1"><b>' + e(l.title) + '</b><span>' + [l.odometer ? Number(l.odometer).toLocaleString("ru-RU") + " " + (l.odometerUnit || "mi") : "", l.location].filter(Boolean).map(e).join(" · ") + '</span><span class="ptPriceV1">' + e(money(l.price)) + '</span></span></button>';
        }).join("") + '</div>';
      body.querySelector("form").onsubmit = function(ev){ ev.preventDefault(); state.q = this.q.value.trim(); search(); };
      body.querySelectorAll(".ptLotV1").forEach(function(b){ b.onclick = function(){ openLot(state.items[+b.dataset.i]); }; });
    });
  }
  function openLot(l){
    api("lot", null, "pid=" + encodeURIComponent(l.pid)).then(function(j){
      if(!j.ok){ alert(errText(j)); return; }
      var x = j.lot, rows = [["odo", x.odometer ? Number(x.odometer).toLocaleString("ru-RU") + " " + (x.odometerUnit || "mi") : ""], ["loc", x.location], ["sale", x.saleDate ? new Date(x.saleDate).toLocaleDateString(LANG === "ru" ? "ru-RU" : LANG === "ro" ? "ro-RO" : "en-GB") : ""], ["grade", x.grade], ["color", x.color], ["vin", x.vin]]
        .filter(function(r){ return r[1]; }).map(function(r){ return '<div>' + t(r[0]) + '<b>' + e(r[1]) + '</b></div>'; }).join("");
      var m = document.createElement("div"); m.className = "ptModalV1";
      m.innerHTML = '<div class="ptModalBoxV1"><button class="ptCloseV1" type="button" aria-label="×">×</button><h2 style="margin:0 40px 6px 0">' + e(x.title) + '</h2><div class="ptPriceV1">' + e(money(x.price)) + '</div>' +
        '<div class="ptGalV1">' + x.images.map(function(u){ return '<img src="' + e(u) + '" alt="" loading="lazy" draggable="false">'; }).join("") + '</div><div class="ptKVV1">' + rows + '</div>' +
        (x.condition ? '<p style="margin:12px 0 0"><b>' + t("cond") + ':</b> ' + e(x.condition) + '</p>' : "") + (x.damages && x.damages.length ? '<p style="margin:6px 0 0"><b>' + t("dmg") + ':</b> ' + x.damages.map(e).join(", ") + '</p>' : "") +
        '<p class="ptHintV1" style="margin-top:12px">' + t("vin_note") + '</p><p style="margin:12px 0 0"><a class="ptBtnV1" href="' + TG + '?text=' + encodeURIComponent(x.title + " (Manheim) — " + (state.user ? state.user.code : "")) + '" target="_blank" rel="noopener">' + t("ask") + '</a></p></div>';
      m.onclick = function(ev){ if(ev.target === m || ev.target.classList.contains("ptCloseV1")) m.remove(); };
      m.addEventListener("contextmenu", function(ev){ if(ev.target.tagName === "IMG") ev.preventDefault(); });
      document.body.appendChild(m);
    });
  }
  document.addEventListener("keydown", function(ev){ if(ev.key === "Escape"){ var m = document.querySelector(".ptModalV1"); if(m) m.remove(); } });
  document.addEventListener("contextmenu", function(ev){ if(ev.target && ev.target.tagName === "IMG" && ev.target.closest("#portal, .ptModalV1")) ev.preventDefault(); });

  function boot(skipMe){
    var go = function(){
      mark();
      if(!state.user) return landing();
      if(state.user.status === "approved") return approved();
      if(state.user.status === "blocked") return blocked();
      pending();
    };
    if(skipMe) return go();
    api("me").then(function(j){ if(j.ok){ state.user = j.user; state.manheim = !!j.manheim; } else if(j.error === "not_ready"){ root.innerHTML = stateBox(t("e_srv"), ""); return; } go(); });
  }
  boot();
})();
