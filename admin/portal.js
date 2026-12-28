/* Админка → «Кабинет Manheim» (28.12.2026): заявки и клиенты закрытого кабинета, одобрение/блокировка, журнал просмотров.
   Сервер — /api/portal?action=admin_* (cookie админки). Карточки клиентов вместо таблицы; стили .pta* в admin.css. */
(function(){
  "use strict";
  const e = escapeHtml;
  const P = {users: [], filter: "all", open: "", info: null};
  const ST = {pending: ["Ждёт одобрения", "wait"], approved: ["Одобрен", "ok"], blocked: ["Заблокирован", "no"]};
  const KIND = {login: "Вход", list: "Поиск", lot: "Просмотр лота", flag: "⚠ Подозрительно"};
  const MON = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  const parts = v => { const d = new Date(v); return Number.isFinite(+d) ? d : null; };
  const dt = v => { const d = parts(v); return d ? `${d.getDate()} ${MON[d.getMonth()]}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "—"; };
  const ago = v => {
    const d = parts(v); if(!d) return "ещё не входил";
    const m = Math.round((Date.now() - d) / 60000);
    return m < 1 ? "только что" : m < 60 ? `${m} мин назад` : m < 1440 ? `${Math.round(m / 60)} ч назад` : `${Math.round(m / 1440)} дн назад`;
  };
  const dateRu = v => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ""); return m ? `${m[3]}.${m[2]}.${m[1]}` : "—"; };
  const age = v => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ""); if(!m) return "";
    const n = new Date(); let a = n.getFullYear() - +m[1];
    if(n.getMonth() + 1 < +m[2] || (n.getMonth() + 1 === +m[2] && n.getDate() < +m[3])) a--;
    const w = a % 10 === 1 && a % 100 !== 11 ? "год" : [2, 3, 4].includes(a % 10) && ![12, 13, 14].includes(a % 100) ? "года" : "лет";
    return `${a} ${w}`;
  };
  const initials = n => String(n || "?").split(/\s+/).slice(0, 2).map(x => x[0] || "").join("").toUpperCase();
  const post = (action, body) => api("/api/portal?action=" + action, {method: "POST", body});
  const note = html => { const m = $("#ptState"); if(m) m.innerHTML = html; };
  const pill = (txt, cls) => `<span class="ptaPillV1 ${cls || ""}">${e(txt)}</span>`;

  async function load(){
    try{
      const r = await api("/api/portal?action=admin_users");
      P.users = r.users || [];
      P.info = {configured: r.configured, mail: r.mail};
      note(pill(r.configured ? "Источник Manheim подключён" : "Источник Manheim не подключён — ждём API-ключ, клиенты видят «каталог подключается»", r.configured ? "ok" : "wait") +
           pill(r.mail ? "Письма включены (подтверждение почты, сброс пароля)" : "Письма не настроены — нужен RESEND_API_KEY", r.mail ? "ok" : "wait"));
      stats(); render();
    }catch(err){
      note(pill(/503|not_ready/i.test(err.message) ? "Таблицы кабинета ещё не созданы — выполните SQL в Supabase" : err.message, "wait"));
    }
  }
  function stats(){
    const U = P.users, by = s => U.filter(u => u.status === s).length;
    const flags = U.filter(u => u.week.flag > 0).length;
    const cell = (n, l, warn) => `<div class="ptaStatV1${warn && n ? " is-warn" : ""}"><b>${n}</b><span>${l}</span></div>`;
    $("#ptStats").innerHTML = cell(U.length, "всего клиентов") + cell(by("pending"), "ждут одобрения", true) + cell(by("approved"), "одобрены") + cell(by("blocked"), "заблокированы") + cell(flags, "подозрительных", true);
  }
  function render(){
    const list = P.users.filter(u => P.filter === "all" ? true : P.filter === "flag" ? u.week.flag > 0 : u.status === P.filter);
    $("#ptList").innerHTML = list.length ? list.map(u => {
      const [lab, cls] = ST[u.status] || [u.status, ""];
      return `<div class="ptaCardV1 is-${e(u.status)}" data-pt-id="${e(u.id)}">
        <div class="ptaAvV1">${e(initials(u.name))}</div>
        <div><p class="ptaNameV1">${e(u.name)}</p><div class="ptaSubV1">${pill(lab, cls)}</div><div class="ptaSubV1" style="margin-top:4px">код <code>${e(u.code)}</code> · заявка ${dt(u.created_at)}</div></div>
        <div class="ptaLineV1"><b>${e(u.phone)}</b><br>${e(u.email)}<span class="ptaChipV1 ${u.email_verified_at ? "ok" : "no"}">${u.email_verified_at ? "почта подтверждена" : "почта не подтверждена"}</span></div>
        <div class="ptaLineV1">${dateRu(u.birth_date)} <span class="ptaSubV1">· ${age(u.birth_date)}</span><div class="ptaSubV1">${u.terms_accepted_at ? "условия приняты " + dt(u.terms_accepted_at) : "условия не приняты"}</div></div>
        <div class="ptaActV1">${u.last_login_at ? `вход <b>${ago(u.last_login_at)}</b>` : "ещё не входил"}<div class="ptaSubV1">${u.week.lot} лотов · ${u.week.list} поисков за 7 дн.${u.week.flag ? ` <b style="color:var(--red)">⚠ ${u.week.flag}</b>` : ""}</div></div>
        <div class="ptaBtnsV1">${u.status !== "approved" ? '<button class="ptaBtnV1 main" data-pt-do="approved">Одобрить</button>' : ""}<button class="ptaBtnV1" data-pt-do="card">Подробнее</button>${u.status !== "blocked" ? '<button class="ptaBtnV1 bad" data-pt-do="blocked">Блок</button>' : ""}</div>
      </div>`;
    }).join("") : '<div class="ptaEmptyV1">Здесь пока никого.</div>';
  }
  async function card(id){
    const panel = $("#ptCardPanel");
    const r = await api("/api/portal?action=admin_user&id=" + encodeURIComponent(id));
    const u = r.user, [lab, cls] = ST[u.status] || [u.status, ""];
    panel.hidden = false; P.open = id;
    const fact = (k, v) => `<div class="ptaFactV1"><span>${k}</span><b>${v || "—"}</b></div>`;
    panel.innerHTML = `<h2>${e(u.name)} ${pill(lab, cls)} <small style="font:500 13px var(--font-body);color:var(--muted)">код ${e(u.code)}</small></h2>
      <div class="ptaGridV1">${fact("Телефон", e(u.phone))}${fact("Почта", e(u.email) + `<span class="ptaChipV1 ${u.email_verified_at ? "ok" : "no"}">${u.email_verified_at ? "подтверждена" : "не подтверждена"}</span>`)}
        ${fact("Дата рождения", dateRu(u.birth_date) + (age(u.birth_date) ? " · " + age(u.birth_date) : ""))}${fact("Заявка", dt(u.created_at))}${fact("Последний вход", u.last_login_at ? dt(u.last_login_at) + " · " + ago(u.last_login_at) : "")}
        ${fact("Условия", u.terms_accepted_at ? dt(u.terms_accepted_at) + " · версия " + e(u.terms_version || "") : "не приняты")}${fact("IP при заявке", e(u.reg_ip))}${fact("Устройств сейчас", String((r.sessions || []).length))}</div>
      <label style="display:grid;gap:4px;max-width:560px;margin:6px 0 10px;font-size:13px;font-weight:600">Заметка<textarea id="ptNote" rows="2" style="font-weight:400;border:1px solid var(--line);border-radius:10px;padding:8px 10px">${e(u.notes || "")}</textarea></label>
      <div class="ptaBtnsV1" style="justify-content:flex-start"><button class="ptaBtnV1 main" id="ptSaveNote">Сохранить заметку</button>${u.email_verified_at ? "" : '<button class="ptaBtnV1" id="ptMail">Отправить письмо ещё раз</button><button class="ptaBtnV1" id="ptVerify">Подтвердить почту вручную</button>'}<button class="ptaBtnV1" id="ptReset">Сбросить пароль</button><button class="ptaBtnV1 bad" id="ptDel">Удалить клиента</button><button class="ptaBtnV1" id="ptClose">Закрыть</button></div>
      <div id="ptPw"></div>
      <h3 style="margin:20px 0 8px">Что делал <small style="color:var(--muted);font-weight:500">(последние ${(r.events || []).length})</small></h3>
      ${(r.events || []).length ? `<div style="overflow-x:auto"><table class="ptaTblV1"><thead><tr><th>Когда</th><th>Действие</th><th>Что</th><th>IP</th></tr></thead><tbody>${r.events.map(v => `<tr><td>${dt(v.at)}</td><td><span class="ptaKindV1 ${e(v.kind)}">${e(KIND[v.kind] || v.kind)}</span></td><td>${e(v.ref || "")}</td><td>${e(v.ip || "")}</td></tr>`).join("")}</tbody></table></div>` : '<div class="ptaEmptyV1">Действий пока нет.</div>'}`;
    panel.scrollIntoView({behavior: "smooth", block: "start"});
  }
  document.addEventListener("click", async ev => {
    const f = ev.target.closest("[data-pt-filter]");
    if(f){ P.filter = f.dataset.ptFilter; $$("[data-pt-filter]").forEach(b => b.classList.toggle("is-on", b === f)); return render(); }
    const b = ev.target.closest("[data-pt-do]");
    if(b){
      const id = b.closest("[data-pt-id]").dataset.ptId, act = b.dataset.ptDo;
      try{
        if(act === "card") return await card(id);
        if(act === "blocked" && !confirm("Заблокировать клиента? Он сразу потеряет доступ.")) return;
        await post("admin_set", {id, status: act});
        await load();
      }catch(err){ note(pill(err.message, "wait")); }
      return;
    }
    const id = P.open;
    try{
      if(ev.target.id === "ptClose"){ $("#ptCardPanel").hidden = true; P.open = ""; }
      else if(ev.target.id === "ptSaveNote"){ await post("admin_set", {id, notes: $("#ptNote").value}); $("#ptPw").innerHTML = '<p class="formHintV1">Заметка сохранена.</p>'; }
      else if(ev.target.id === "ptMail"){
        $("#ptPw").innerHTML = '<p class="formHintV1">Отправляю…</p>';
        const r = await post("admin_mail", {id});
        $("#ptPw").innerHTML = r.sent ? `<div class="ptaPwV1">Письмо отправлено на <b style="font:600 14px var(--font-body);letter-spacing:0">${e(r.to)}</b>. Проверьте «Входящие» и «Спам».</div>` : `<div class="ptaPwV1" style="background:#fee2e2">Письмо не ушло. Причина: <b style="font:600 13px var(--font-body);letter-spacing:0;user-select:text">${e(r.error || "неизвестна")}</b></div>`;
      }else if(ev.target.id === "ptVerify"){
        await post("admin_set", {id, verified: true}); await load(); await card(id);
      }else if(ev.target.id === "ptReset"){
        if(!confirm("Сбросить пароль? Клиент выйдет со всех устройств.")) return;
        const r = await post("admin_reset", {id});
        $("#ptPw").innerHTML = `<div class="ptaPwV1">Новый пароль (показывается один раз — передайте клиенту): <b>${e(r.password)}</b></div>`;
      }else if(ev.target.id === "ptDel"){
        if(!confirm("Удалить клиента и всю его историю? Это нельзя отменить.")) return;
        await post("admin_delete", {id}); $("#ptCardPanel").hidden = true; await load();
      }
    }catch(err){ note(pill(err.message, "wait")); }
  });
  window.loadPortalAdmin = load;
})();
