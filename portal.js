/* Закрытый кабинет Manheim (28.12.2026). Свои переводы RU/RO/EN. API: /api/portal. */
(function(){
  "use strict";
  var root = document.getElementById("portal");
  if(!root) return;
  var LANG = (function(){ var l = String(window.APEX_LANG || document.documentElement.lang || "ru").slice(0, 2); return l === "ro" || l === "en" ? l : "ru"; })();
  var LI = LANG === "ro" ? 1 : LANG === "en" ? 2 : 0;
  var TX = {
    tg_hint:["Вы подключили Telegram — для Manheim нужна почта","Ai conectat Telegram — pentru Manheim este nevoie de email","Telegram is connected — Manheim needs an email"],
    tg_hint_p:["Каталог Manheim открывается только при подключённой и подтверждённой почте. Укажите почту и пароль — это ваш вход и в Manheim, и в личный кабинет (избранное и заметки сохранятся). Telegram останется для уведомлений.","Catalogul Manheim se deschide doar cu email conectat și confirmat. Introdu emailul și parola — este autentificarea ta atât în Manheim, cât și în cabinet (favoritele și notițele se păstrează). Telegram rămâne pentru notificări.","The Manheim catalogue opens only with a connected and confirmed email. Enter your email and password — it is your sign-in for both Manheim and your account (favourites and notes stay). Telegram stays for alerts."],
    none_h:["Запросите доступ к Manheim","Solicită acces la Manheim","Request access to Manheim"],
    none_p:["Вы уже в личном кабинете Apex Auto. Для закрытого каталога нужна заявка: мы проверим данные и откроем доступ вручную.","Ești deja în contul personal Apex Auto. Pentru catalogul privat este nevoie de o cerere: verificăm datele și deschidem accesul manual.","You are already in your Apex Auto account. The private catalogue needs a request: we check your details and open access manually."],
    none_go:["Отправить заявку","Trimite cererea","Send request"], acc_link:["Личный кабинет: избранное, заметки, уведомления","Cabinet personal: favorite, notițe, notificări","My account: favourites, notes, alerts"],
    e_has:["К вашему Telegram уже привязан аккаунт. Войдите по почте.","La Telegram-ul tău este deja legat un cont. Intră cu emailul.","An account is already linked to your Telegram. Sign in with email."],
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
    load:["Загрузка…","Se încarcă…","Loading…"],
    forgot:["Забыли пароль?","Ai uitat parola?","Forgot password?"],
    f_h:["Сброс пароля","Resetare parolă","Password reset"],
    f_p:["Укажите почту — отправим ссылку для нового пароля.","Introdu emailul — îți trimitem linkul pentru o parolă nouă.","Enter your email — we will send a link for a new password."],
    f_send:["Отправить ссылку","Trimite linkul","Send link"],
    f_sent:["Если такая почта есть в системе, письмо со ссылкой уже отправлено. Ссылка действует час.","Dacă acest email există în sistem, mesajul cu link a fost trimis. Linkul este valabil o oră.","If this email exists in our system, a message with a link has been sent. The link is valid for one hour."],
    f_nomail:["Отправка писем пока не настроена. Напишите менеджеру — он сбросит пароль.","Trimiterea emailurilor nu este încă configurată. Scrie managerului — va reseta parola.","Email sending is not set up yet. Message the manager — they will reset your password."],
    back:["← Назад ко входу","← Înapoi la autentificare","← Back to sign in"],
    r_h:["Новый пароль","Parolă nouă","New password"],
    r_save:["Сохранить пароль","Salvează parola","Save password"],
    r_ok:["Пароль изменён. Теперь войдите с новым паролем.","Parola a fost schimbată. Acum intră cu parola nouă.","Password changed. Now sign in with the new password."],
    e_tok:["Ссылка недействительна или устарела. Запросите новую.","Linkul nu este valabil sau a expirat. Cere unul nou.","The link is invalid or expired. Request a new one."],
    v_ok:["Почта подтверждена. Спасибо!","Emailul a fost confirmat. Mulțumim!","Email confirmed. Thank you!"],
    v_h:["Подтвердите почту","Confirmă emailul","Confirm your email"],
    v_p:["Мы отправили письмо со ссылкой на вашу почту. Перейдите по ссылке — и доступ откроется после проверки заявки.","Am trimis un mesaj cu link pe email. Accesează linkul — iar accesul se deschide după verificarea cererii.","We sent an email with a link. Follow it — access opens after your request is reviewed."],
    v_re:["Отправить письмо ещё раз","Trimite din nou mesajul","Send the email again"],
    v_re_ok:["Письмо отправлено.","Mesajul a fost trimis.","Email sent."],
    terms:["Принимаю","Accept","I accept"], terms_l:["условия доступа","condițiile de acces","terms of access"],
    e_terms:["Нужно принять условия доступа","Trebuie să accepți condițiile de acces","You need to accept the terms"],
    buy_now:["Купить сейчас","Cumpără acum","Buy now"],
    yf:["Год от","An de la","Year from"], yt:["Год до","An până la","Year to"], pm:["Цена до, $","Preț până la, $","Price up to, $"], so:["Сортировка","Sortare","Sort"],
    so_new:["Сначала новые","Cele mai noi","Newest first"], so_pa:["Цена ↑","Preț ↑","Price ↑"], so_pd:["Цена ↓","Preț ↓","Price ↓"],
    none:["Ничего не найдено — измените фильтры.","Nimic găsit — schimbă filtrele.","Nothing found — change the filters."],
    g_h:["Каталог Manheim открыт только для зарегистрированных клиентов","Catalogul Manheim este deschis doar clienților înregistrați","The Manheim catalog is open to registered clients only"]
  };
  var t = function(k){ return (TX[k] || [k, k, k])[LI]; };
  var e = function(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); };
  var TG = "https://t.me/fedukusa";
  var state = {tg: null, user: null, manheim: false, mailOn: false, tab: "in", items: [], total: 0, f: {}, notice: ""};

  // Один вход на кабинет и Manheim: токен аккаунта лежит там же, где у Telegram-кабинета (apexAlertTokenV1)
  var TOKEN_KEY = "apexAlertTokenV1";
  function devTok(){ try{ return localStorage.getItem(TOKEN_KEY) || ""; }catch(_){ return ""; } }
  function keepTok(j){ try{ if(j && j.token && /^[A-Za-z0-9_-]{20,64}$/.test(j.token) && j.token !== devTok()) localStorage.setItem(TOKEN_KEY, j.token); }catch(_){} }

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
    return c === "bad_credentials" ? t("e_bad") : c === "locked" ? t("e_lock") : c === "too_many" || c === "slow_down" ? t("e_many") : c === "exists" ? t("e_exists") : c === "invalid" ? t("e_inv") : c === "bad_token" ? t("e_tok")
      : c === "has_account" ? t("e_has") : c === "blocked" ? t("e_blocked") : c === "cap" ? t("cap") : t("e_srv");
  };

  function landing(){
    var up = state.tab === "up";
    root.innerHTML =
      '<div class="ptHeroV1"><div class="ptTxtV1"><span class="ptKickV1">' + t("k") + '</span><h1>' + t("h") + '</h1><p>' + t("p") + '</p>' +
      '<ul class="ptListV1"><li>' + t("b1") + '</li><li>' + t("b2") + '</li><li>' + t("b3") + '</li></ul></div>' +
      '<div class="ptCardV1"><div class="ptTabsV1" role="tablist"><button type="button" data-tab="in" class="' + (up ? "" : "is-on") + '">' + t("t_in") + '</button><button type="button" data-tab="up" class="' + (up ? "is-on" : "") + '">' + t("t_up") + '</button></div>' +
      (up ? signupForm() : signinForm()) + '</div></div>';
    root.querySelectorAll("[data-tab]").forEach(function(b){ b.onclick = function(){ state.tab = b.dataset.tab; landing(); }; });
    var fg = root.querySelector("[data-forgot]"); if(fg) fg.onclick = forgotView;
    if(state.notice){ var n = document.createElement("p"); n.className = "ptOkV1"; n.textContent = state.notice; root.querySelector(".ptCardV1").prepend(n); state.notice = ""; }
    var f = root.querySelector("form");
    f.onsubmit = function(ev){ ev.preventDefault(); up ? submitUp(f) : submitIn(f); };
  }
  var field = function(n, label, type, ac, extra){ return '<label>' + label + '<input name="' + n + '" type="' + type + '" autocomplete="' + ac + '" required ' + (extra || "") + '></label>'; };
  function signinForm(){
    return '<form class="ptFormV1" novalidate>' + field("email", t("email"), "email", "username") + field("password", t("pass"), "password", "current-password") +
      '<p class="ptErrV1" hidden></p><button class="ptBtnV1" type="submit">' + t("go_in") + '</button><button type="button" class="ptLinkV1" data-forgot>' + t("forgot") + '</button></form>';
  }
  function signupForm(){
    var tg = state.tg;
    return '<form class="ptFormV1" novalidate>' + (tg ? '<p class="ptOkV1"><b>' + t("tg_hint") + '</b><br>' + t("tg_hint_p") + '</p>' : "") + field("name", t("name"), "text", "name", 'maxlength="80"' + (tg && tg.name ? ' value="' + e(tg.name) + '"' : "")) +
      '<div class="ptRow2V1">' + field("phone", t("phone"), "tel", "tel", 'placeholder="+373 …"' + (tg && tg.phone ? ' value="' + e(tg.phone) + '"' : "")) + field("birth", t("birth"), "date", "bday", 'max="' + new Date().toISOString().slice(0, 10) + '"') + '</div>' +
      field("email", t("email"), "email", "email") + field("password", t("pass"), "password", "new-password", 'minlength="8"') + '<p class="ptHintV1">' + t("pass_h") + '</p>' +
      '<label class="ptHpV1" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>' +
      '<label class="ptConsentV1"><input type="checkbox" name="consent" required><span>' + t("consent") + ' <a href="/privacy" target="_blank" rel="noopener">' + t("privacy") + '</a></span></label>' +
      '<label class="ptConsentV1"><input type="checkbox" name="terms" required><span>' + t("terms") + ' <a href="/manheim/terms" target="_blank" rel="noopener">' + t("terms_l") + '</a></span></label>' +
      '<p class="ptErrV1" hidden></p><button class="ptBtnV1" type="submit">' + t("go_up") + '</button></form>';
  }
  function showErr(f, msg, fields){
    var p = f.querySelector(".ptErrV1"); p.textContent = msg; p.hidden = !msg;
    f.querySelectorAll("input").forEach(function(i){ i.classList.toggle("is-bad", !!(fields && fields[i.name])); });
  }
  function submitIn(f){
    var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
    api("login", {body: {email: f.email.value, password: f.password.value, token: devTok()}}).then(function(j){
      b.disabled = false;
      if(j.ok){ keepTok(j); state.user = j.user; boot(); } else showErr(f, errText(j));
    });
  }
  function submitUp(f){
    var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
    api("register", {body: {name: f.name.value, phone: f.phone.value, birth: f.birth.value, email: f.email.value, password: f.password.value, website: f.website.value, consent: f.consent.checked, terms: f.terms.checked, lang: LANG, token: devTok()}}).then(function(j){
      b.disabled = false;
      if(j.ok){ keepTok(j); state.user = j.user; boot(); } else showErr(f, errText(j), j.fields);
    });
  }
  function shell(inner){
    root.innerHTML = '<div class="ptHeroV1"><div class="ptTxtV1"><span class="ptKickV1">' + t("k") + '</span><h1>' + t("h") + '</h1><p>' + t("p") + '</p></div><div class="ptCardV1">' + inner + '</div></div>';
  }
  function forgotView(){
    shell('<h2 style="margin:0;font-size:20px">' + t("f_h") + '</h2><p class="ptHintV1">' + t("f_p") + '</p><form class="ptFormV1" novalidate>' + field("email", t("email"), "email", "username") +
      '<p class="ptErrV1" hidden></p><p class="ptOkV1" hidden></p><button class="ptBtnV1" type="submit">' + t("f_send") + '</button><button type="button" class="ptLinkV1" data-back>' + t("back") + '</button></form>');
    var f = root.querySelector("form");
    root.querySelector("[data-back]").onclick = landing;
    f.onsubmit = function(ev){
      ev.preventDefault(); var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
      api("forgot", {body: {email: f.email.value, lang: LANG}}).then(function(j){
        b.disabled = false;
        if(!j.ok) return showErr(f, errText(j));
        var ok = f.querySelector(".ptOkV1"); ok.textContent = j.mail ? t("f_sent") : t("f_nomail"); ok.hidden = false;
      });
    };
  }
  function resetView(token){
    shell('<h2 style="margin:0;font-size:20px">' + t("r_h") + '</h2><form class="ptFormV1" novalidate>' + field("password", t("pass"), "password", "new-password", 'minlength="8"') + '<p class="ptHintV1">' + t("pass_h") + '</p>' +
      '<p class="ptErrV1" hidden></p><button class="ptBtnV1" type="submit">' + t("r_save") + '</button></form>');
    var f = root.querySelector("form");
    f.onsubmit = function(ev){
      ev.preventDefault(); var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
      api("reset", {body: {token: token, password: f.password.value}}).then(function(j){
        b.disabled = false;
        if(j.ok){ history.replaceState(null, "", location.pathname); state.notice = t("r_ok"); state.tab = "in"; landing(); } else showErr(f, errText(j), j.fields);
      });
    };
  }
  function verifyNeeded(){
    root.innerHTML = bar() + stateBox(t("v_h"), t("v_p"), '<button class="ptBtnV1" type="button" id="ptRe">' + t("v_re") + '</button>');
    bindOut();
    document.getElementById("ptRe").onclick = function(){ var b = this; b.disabled = true; api("resend", {body: {}}).then(function(j){ b.disabled = false; b.textContent = j.ok ? t("v_re_ok") : errText(j); }); };
  }
  function bar(){
    var nt = state.notice ? '<p class="ptOkV1" style="margin-bottom:12px">' + e(state.notice) + '</p>' : ""; state.notice = "";
    return nt + '<div class="ptBarV1"><div><b>' + t("hello") + ', ' + e((state.user.name || "").split(" ")[0] || String(state.user.email).split("@")[0]) + '</b><br><small>' + e(state.user.email) + '</small></div><button class="ptBtnV1 ptBtnGhostV1" type="button" id="ptOut">' + t("out") + '</button></div>';
  }
  function bindOut(){ var o = document.getElementById("ptOut"); if(o) o.onclick = function(){ api("logout", {body: {}}).then(function(){ state.user = null; state.tab = "in"; landing(); }); }; }
  function stateBox(h, p, btn){ return '<div class="ptStateV1"><h2>' + h + '</h2><p>' + p + '</p>' + (btn || "") + '</div>'; }

  function noneView(){
    var u = state.user, ph = u.phone || "";
    root.innerHTML = bar() + '<div class="ptStateV1"><h2>' + t("none_h") + '</h2><p>' + t("none_p") + '</p>' +
      '<form class="ptFormV1" novalidate style="text-align:left;max-width:520px;margin:0 auto">' + field("name", t("name"), "text", "name", 'maxlength="80" value="' + e(u.name || "") + '"') +
      '<div class="ptRow2V1">' + field("phone", t("phone"), "tel", "tel", 'placeholder="+373 …" value="' + e(ph) + '"') + field("birth", t("birth"), "date", "bday", 'max="' + new Date().toISOString().slice(0, 10) + '"') + '</div>' +
      '<label class="ptConsentV1"><input type="checkbox" name="consent" required><span>' + t("consent") + ' <a href="/privacy" target="_blank" rel="noopener">' + t("privacy") + '</a></span></label>' +
      '<label class="ptConsentV1"><input type="checkbox" name="terms" required><span>' + t("terms") + ' <a href="/manheim/terms" target="_blank" rel="noopener">' + t("terms_l") + '</a></span></label>' +
      '<p class="ptErrV1" hidden></p><button class="ptBtnV1" type="submit">' + t("none_go") + '</button></form>' +
      '<p style="margin-top:14px"><a class="ptLinkV1" href="/cabinet">' + t("acc_link") + '</a></p></div>';
    bindOut();
    var f = root.querySelector("form");
    f.onsubmit = function(ev){
      ev.preventDefault();
      var b = f.querySelector("button[type=submit]"); b.disabled = true; showErr(f, "");
      api("request_access", {body: {name: f.name.value, phone: f.phone.value, birth: f.birth.value, consent: f.consent.checked, terms: f.terms.checked, lang: LANG}}).then(function(j){
        b.disabled = false;
        if(j.ok){ state.user = j.user; boot(true); } else showErr(f, errText(j), j.fields);
      });
    };
  }
  function pending(){
    if(state.mailOn && state.user && !state.user.verified) return verifyNeeded();
    root.innerHTML = bar() + stateBox(t("pend_h"), t("pend_p"), '<a class="ptBtnV1" href="' + TG + '" target="_blank" rel="noopener">' + t("tg") + '</a>');
    bindOut();
  }
  function blocked(){ root.innerHTML = bar() + stateBox(t("blk_h"), t("e_blocked"), '<a class="ptBtnV1" href="' + TG + '" target="_blank" rel="noopener">' + t("tg") + '</a>'); bindOut(); }

  function money(n){ return n ? Number(n).toLocaleString(LANG === "ru" ? "ru-RU" : LANG === "ro" ? "ro-RO" : "en-US") + " $" : ""; }
  function approved(){
    if(state.mailOn && state.user && !state.user.verified) return verifyNeeded();
    root.innerHTML = bar() + '<div id="ptBody">' + (state.manheim ? '<p class="ptHintV1">' + t("load") + '</p>' : stateBox(t("soon_h"), t("soon_p"))) + '</div>';
    bindOut();
    if(state.manheim) search();
  }
  function qs(){
    var f = state.f || {}, a = [];
    ["q", "yearFrom", "yearTo", "priceMax", "sort"].forEach(function(k){ if(f[k]) a.push(k + "=" + encodeURIComponent(f[k])); });
    return a.join("&");
  }
  function search(){
    var body = document.getElementById("ptBody");
    api("list", null, qs()).then(function(j){
      if(!j.ok && j.error === "verify"){ state.user.verified = false; state.mailOn = true; return verifyNeeded(); }
      if(!j.ok){ body.innerHTML = '<p class="ptErrV1">' + e(errText(j)) + '</p>'; return; }
      if(j.connected === false){ body.innerHTML = stateBox(t("soon_h"), t("soon_p")); return; }
      state.items = j.items || []; state.total = j.total || state.items.length;
      var f = state.f || {};
      var opt = function(v, l){ return '<option value="' + v + '"' + (f.sort === v ? " selected" : "") + '>' + l + '</option>'; };
      body.innerHTML = '<form class="ptFilterV1"><label>' + t("q_ph") + '<input name="q" value="' + e(f.q || "") + '"></label><label>' + t("yf") + '<input name="yearFrom" type="number" min="1990" max="2030" value="' + e(f.yearFrom || "") + '"></label><label>' + t("yt") + '<input name="yearTo" type="number" min="1990" max="2030" value="' + e(f.yearTo || "") + '"></label><label>' + t("pm") + '<input name="priceMax" type="number" min="0" step="500" value="' + e(f.priceMax || "") + '"></label><label>' + t("so") + '<select name="sort">' + opt("", t("so_new")) + opt("price_asc", t("so_pa")) + opt("price_desc", t("so_pd")) + '</select></label><button class="ptBtnV1" type="submit">' + t("search") + '</button></form>' +
        '<p class="ptHintV1" style="margin-bottom:10px">' + t("cnt") + ': ' + state.total + '</p>' + (state.items.length ? '' : '<p class="ptHintV1">' + t("none") + '</p>') + '<div class="ptGridV1">' + state.items.map(function(l, i){
          return '<button type="button" class="ptLotV1" data-i="' + i + '"><span class="ptBadgeV1">' + t("buy_now") + '</span>' + (l.images[0] ? '<img src="' + e(l.images[0]) + '" alt="" loading="lazy" draggable="false">' : '<img alt="">') +
            '<span class="ptLotBodyV1"><b>' + e(l.title) + '</b><span>' + [l.odometer ? Number(l.odometer).toLocaleString("ru-RU") + " " + (l.odometerUnit || "mi") : "", l.location].filter(Boolean).map(e).join(" · ") + '</span><span class="ptPriceV1">' + e(money(l.price)) + '</span></span></button>';
        }).join("") + '</div>';
      body.querySelector("form").onsubmit = function(ev){ ev.preventDefault(); var fm = this; state.f = {q: fm.q.value.trim(), yearFrom: fm.yearFrom.value, yearTo: fm.yearTo.value, priceMax: fm.priceMax.value, sort: fm.sort.value}; search(); };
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
    var sp = new URLSearchParams(location.search);
    if(!skipMe && !boot.done){
      boot.done = true;
      if(sp.get("reset")) return resetView(sp.get("reset"));
      if(sp.get("verify")){
        var vt = sp.get("verify"); history.replaceState(null, "", location.pathname);
        return api("verify", {body: {token: vt}}).then(function(j){ state.notice = j.ok ? t("v_ok") : t("e_tok"); boot(); });
      }
    }
    var go = function(){
      if(!state.user) return landing();
      if(state.user.status === "approved") return approved();
      if(state.user.status === "blocked") return blocked();
      if(state.user.status === "none") return noneView();
      pending();
    };
    if(skipMe) return go();
    api("me").then(function(j){
      if(j.ok){ state.user = j.user; state.manheim = !!j.manheim; state.mailOn = !!j.mailOn; keepTok(j); } else if(j.error === "not_ready"){ root.innerHTML = stateBox(t("e_srv"), ""); return; }
      if(state.user || !devTok()) return go();
      // сессии нет, но устройство уже вошло в кабинет через Telegram — входим по токену (второй логин не нужен)
      api("tg_enter", {body: {token: devTok()}}).then(function(k){
        if(k.ok && k.account){ state.user = k.user; keepTok(k); return api("me").then(function(m){ if(m.ok){ state.user = m.user; state.manheim = !!m.manheim; state.mailOn = !!m.mailOn; } go(); }); }
        if(k.ok && k.tg){ state.tg = {name: k.name || "", phone: k.phone || ""}; state.tab = "up"; }
        go();
      });
    });
  }
  boot();
})();
