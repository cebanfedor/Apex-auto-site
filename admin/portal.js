/* Админка → «Кабинет Manheim» (28.12.2026): заявки и клиенты закрытого кабинета, одобрение/блокировка, журнал просмотров.
   Сервер — /api/portal?action=admin_* (cookie админки). */
(function(){
  "use strict";
  const e = escapeHtml;
  const P = {users: [], filter: "all", open: ""};
  const ST = {pending: ["Ждёт", "amber"], approved: ["Одобрен", "good"], blocked: ["Заблокирован", "red"]};
  const KIND = {login: "вход", list: "поиск", lot: "просмотр лота", flag: "⚠ подозрительно"};
  const dt = v => v ? new Date(v).toLocaleString("ru-RU", {day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"}) : "—";
  const say = (t, bad) => { const m = $("#ptState"); if(m){ m.textContent = t; m.style.color = bad ? "#c62828" : ""; } };
  const post = (action, body) => api("/api/portal?action=" + action, {method: "POST", body});

  async function load(){
    try{
      const r = await api("/api/portal?action=admin_users");
      P.users = r.users || [];
      const wait = P.users.filter(u => u.status === "pending").length;
      $("#ptCount").textContent = P.users.length ? `(${P.users.length}${wait ? ` · ждут: ${wait}` : ""})` : "";
      say((r.configured ? "Источник Manheim подключён. " : "Источник Manheim ещё не подключён (ждём API-ключ) — клиенты видят «каталог подключается». ") + (r.mail ? "Письма (подтверждение почты, сброс пароля) включены." : "Отправка писем не настроена (нужен RESEND_API_KEY) — почту клиентов не проверяем, пароль сбрасываете вы."));
      render();
    }catch(err){
      say(/не|not|503/i.test(err.message) ? "Таблицы кабинета ещё не созданы: выполните SQL из чата в Supabase." : err.message, true);
    }
  }
  function render(){
    const list = P.users.filter(u => P.filter === "all" ? true : P.filter === "flag" ? u.week.flag > 0 : u.status === P.filter);
    $("#ptList").innerHTML = list.length ? `<table><thead><tr><th>Клиент</th><th>Контакты</th><th>Дата рожд.</th><th>Статус</th><th>Заявка</th><th>Вход</th><th>За 7 дн.</th><th></th></tr></thead><tbody>${list.map(u => {
      const [lab, cls] = ST[u.status] || [u.status, ""];
      return `<tr data-pt-id="${e(u.id)}"><td><b>${e(u.name)}</b><br><small>код ${e(u.code)}</small></td>
        <td>${e(u.phone)}<br><small>${e(u.email)} ${u.email_verified_at ? '<b style="color:#15803d" title="Почта подтверждена">✓</b>' : '<b style="color:#b45309" title="Почта не подтверждена">?</b>'}</small></td><td>${e(u.birth_date || "")}</td>
        <td><span class="badge ${cls}">${lab}</span><br><small>${u.terms_accepted_at ? "условия ✓" : "условия —"}</small></td><td>${dt(u.created_at)}</td><td>${dt(u.last_login_at)}<br><small>${u.login_count || 0} раз</small></td>
        <td>${u.week.lot} лотов · ${u.week.list} поисков${u.week.flag ? `<br><b style="color:#c62828">⚠ ${u.week.flag}</b>` : ""}</td>
        <td style="white-space:nowrap">${u.status !== "approved" ? `<button class="ghost" data-pt-do="approved">Одобрить</button> ` : ""}${u.status !== "blocked" ? `<button class="ghost" data-pt-do="blocked">Блок</button> ` : ""}<button class="ghost" data-pt-do="card">Подробнее</button></td></tr>`;
    }).join("")}</tbody></table>` : '<p class="formHintV1">Пока никого.</p>';
  }
  async function card(id){
    const panel = $("#ptCardPanel");
    const r = await api("/api/portal?action=admin_user&id=" + encodeURIComponent(id));
    const u = r.user;
    panel.hidden = false; P.open = id;
    panel.innerHTML = `<h2>${e(u.name)} <small>· код ${e(u.code)}</small></h2>
      <p>${e(u.phone)} · ${e(u.email)} ${u.email_verified_at ? "(почта подтверждена)" : "(почта не подтверждена)"} · ${e(u.birth_date || "")}<br><small>Условия приняты: ${u.terms_accepted_at ? dt(u.terms_accepted_at) + " (версия " + e(u.terms_version || "") + ", IP " + e(u.terms_ip || "—") + ")" : "нет"}</small><br><small>IP при регистрации: ${e(u.reg_ip || "—")} · активных устройств: ${(r.sessions || []).length}</small></p>
      <label style="display:grid;gap:4px;max-width:520px;margin:8px 0">Заметка<textarea id="ptNote" rows="2">${e(u.notes || "")}</textarea></label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0">
        <button class="ghost" id="ptSaveNote">Сохранить заметку</button><button class="ghost" id="ptReset">Сбросить пароль</button><button class="ghost" id="ptDel" style="color:#c62828">Удалить клиента</button><button class="ghost" id="ptClose">Закрыть</button></div>
      <p id="ptPw" class="formHintV1"></p>
      <h3>Что делал (последние ${(r.events || []).length})</h3>
      ${(r.events || []).length ? `<table><thead><tr><th>Когда</th><th>Действие</th><th>Что</th><th>IP</th></tr></thead><tbody>${r.events.map(v => `<tr><td>${dt(v.at)}</td><td>${e(KIND[v.kind] || v.kind)}</td><td>${e(v.ref || "")}</td><td>${e(v.ip || "")}</td></tr>`).join("")}</tbody></table>` : '<p class="formHintV1">Действий пока нет.</p>'}`;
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
      }catch(err){ say(err.message, true); }
      return;
    }
    const id = P.open;
    try{
      if(ev.target.id === "ptClose"){ $("#ptCardPanel").hidden = true; P.open = ""; }
      else if(ev.target.id === "ptSaveNote"){ await post("admin_set", {id, notes: $("#ptNote").value}); say("Заметка сохранена."); }
      else if(ev.target.id === "ptReset"){
        if(!confirm("Сбросить пароль? Клиент выйдет со всех устройств.")) return;
        const r = await post("admin_reset", {id});
        $("#ptPw").innerHTML = `Новый пароль (покажется один раз, передайте клиенту): <b style="font-size:16px;user-select:all">${e(r.password)}</b>`;
      }else if(ev.target.id === "ptDel"){
        if(!confirm("Удалить клиента и всю его историю? Это нельзя отменить.")) return;
        await post("admin_delete", {id}); $("#ptCardPanel").hidden = true; await load();
      }
    }catch(err){ say(err.message, true); }
  });
  window.loadPortalAdmin = load;
})();
