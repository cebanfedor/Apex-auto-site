/* «Настройки»: свой логин и пароль; владелец — ещё и менеджеры. Сервер: /api/admin?action=account, /api/ledger?managers=1 */
(function(){
  "use strict";
  const e = s => escapeHtml(s);
  const say = (id, text, ok) => { const el = $(id); el.textContent = text; el.classList.toggle("ok", !!ok); };
  let managers = [];
  // разделы берём из самого меню — новый пункт появится здесь сам
  const pages = $$(".tabs button[data-view]").filter(b => !["ledger","settings"].includes(b.dataset.view))
    .map(b => [b.dataset.view, (b.querySelector(".navLabelV1") || b).textContent.trim()]);
  const pageName = Object.fromEntries(pages);
  $("#lgMgrPages").insertAdjacentHTML("beforeend", pages.map(([v, name]) => `<label><input type="checkbox" name="pages" value="${v}">${e(name)}</label>`).join("") +
    "<p>«Машины и оплаты» открыты всегда (только свои машины). В остальных разделах менеджер видит данные всей фирмы, включая суммы, и может их менять; удалять не может.</p>");

  async function loadMe(){
    const me = await api("/api/admin?action=account"), f = $("#setForm"), admin = me.role === "admin";
    f.reset();
    $("#setTitle").textContent = admin ? "Мой вход" : "Мой пароль";
    $("#setWho").textContent = admin ? "Смена пароля здесь заменяет пароль из Vercel." : `${me.name} · логин: ${me.login}. Имя и логин меняет администратор.`;
    $("#setLoginBox").hidden = !admin;
    f.elements.login.value = me.login;
    $("#setManagers").hidden = !admin;
    if(admin) await paintManagers();
  }

  async function paintManagers(body){
    try{
      managers = (await api("/api/ledger?managers=1", body ? {method: "POST", body} : {})).items;
      $("#lgMgrList").innerHTML = managers.length ? `<table>${managers.map(m => `<tr data-id="${m.id}"><td>${e(m.name)}<small>логин: ${e(m.login)} · машин: ${m.cars}</small><small>доступ: ${e(["Машины и оплаты", ...m.pages.map(p => pageName[p])].join(", "))}</small></td><td><button type="button" class="ghost" data-m="edit">Доступ и имя</button> <button type="button" class="ghost" data-m="password">Пароль</button> <button type="button" class="ghost" data-m="remove">Удалить</button></td></tr>`).join("")}</table>` : '<p class="formHintV1">Менеджеров пока нет.</p>';
      say("#lgMgrMsg", "");
      return true;
    }catch(err){ say("#lgMgrMsg", err.message); return false; }
  }
  // одна форма: добавить нового или изменить имя и логин (пароль меняется отдельной кнопкой)
  function editManager(m){
    const f = $("#lgMgrForm");
    f.reset();
    f.elements.id.value = m?.id || "";
    f.elements.name.value = m?.name || "";
    f.elements.login.value = m?.login || "";
    f.querySelectorAll("[name=pages]").forEach(box => { box.checked = !!m?.pages.includes(box.value); });
    $("#lgMgrPass").hidden = !!m; f.elements.password.disabled = !!m;
    $("#lgMgrHead").textContent = m ? "Изменить менеджера" : "Новый менеджер";
    f.querySelector("[type=submit]").textContent = m ? "Сохранить" : "Добавить менеджера";
    $("#lgMgrCancel").hidden = !m;
  }

  $('.tabs [data-view="settings"]').addEventListener("click", () => { say("#setMsg", ""); editManager(); loadMe().catch(err => showNotice(err.message)); });

  $("#setForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const body = Object.fromEntries(new FormData(ev.currentTarget).entries());
    if(body.password !== body.repeat){ say("#setMsg", "Новые пароли не совпадают"); return; }
    delete body.repeat;
    try{
      await api("/api/admin?action=account", {method: "POST", body});
      await loadMe();
      say("#setMsg", "Сохранено. В следующий раз входите с новыми данными.", true);
    }catch(err){ say("#setMsg", err.message); }
  });

  $("#lgMgrForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    const form = new FormData(ev.currentTarget), data = {...Object.fromEntries(form.entries()), pages: form.getAll("pages")}, add = !data.id;
    if(!await paintManagers({action: add ? "add" : "update", ...data})) return;
    editManager();
    // пароль потом нигде не посмотреть — показываем один раз, чтобы переслать
    if(add) prompt("Скопируйте и отправьте менеджеру:", `${location.origin}/admin/  логин: ${data.login.trim().toLowerCase()}  пароль: ${data.password}`);
  });
  $("#lgMgrCancel").addEventListener("click", () => editManager());
  $("#lgMgrList").addEventListener("click", ev => {
    const b = ev.target.closest("[data-m]"); if(!b) return;
    const id = Number(b.closest("tr").dataset.id), m = managers.find(x => x.id === id);
    if(b.dataset.m === "edit"){ editManager(m); return; }
    if(b.dataset.m === "remove"){ if(confirm(`Удалить менеджера «${m.name}»? Войти он больше не сможет, его машины останутся у вас.`)){ editManager(); paintManagers({action: "remove", id}); } return; }
    const password = prompt(`Новый пароль для «${m.name}» (не короче 8 знаков):`);
    if(password) paintManagers({action: "password", id, password}).then(ok => ok && showNotice("Пароль изменён", true));
  });
})();
