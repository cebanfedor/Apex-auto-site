/* Админка → «Скрыть VIN» (13.12.2026): убрать с сайта всё, что связано с VIN. Сервер — /api/auctions?action=vinhide (только админ). */
(function(){
  "use strict";
  const e = escapeHtml;
  const msg = (t, bad) => { const m = $("#vhMsg"); if(m){ m.textContent = t || ""; m.style.color = bad ? "#c62828" : ""; } };
  async function load(){
    try{
      const r = await api("/api/auctions?action=vinhide");
      const list = r.vins || [];
      $("#vhCount").textContent = list.length ? "(" + list.length + ")" : "";
      $("#vhList").innerHTML = list.length ? `<div class="guideTableV1" style="overflow-x:auto"><table><thead><tr><th>VIN</th><th>Когда</th><th>Заметка</th><th></th></tr></thead><tbody>${list.map(v => `
        <tr><td><code>${e(v.vin)}</code> ${v.purged ? '<i>удалено из базы</i>' : ""}</td>
        <td>${v.at ? e(new Date(v.at).toLocaleString("ru-RU")) : ""}</td><td>${e(v.note || "")}</td>
        <td><a href="/vin/${e(v.vin)}" target="_blank" rel="noopener">проверить</a> · <button class="ghost" style="padding:4px 10px;border-radius:8px;border:1px solid var(--line);background:#fff" data-vh-show="${e(v.vin)}" type="button">Вернуть</button></td></tr>`).join("")}</tbody></table></div>`
        : '<p class="formHintV1">Пока ничего не скрыто.</p>';
    }catch(err){ $("#vhList").innerHTML = '<p class="formHintV1">' + e(err.message) + "</p>"; }
  }
  async function send(vin, mode, note){
    msg("Выполняю…");
    try{
      const r = await api("/api/auctions?action=vinhide", {method: "POST", body: {vin, mode, note}});
      msg(mode === "show" ? "VIN возвращён на сайт." : mode === "purge" ? `Удалено из базы строк лотов: ${r.lots || 0}. VIN скрыт.` : "VIN скрыт с сайта.");
      await load();
    }catch(err){ msg(err.message, true); }
  }
  document.addEventListener("submit", ev => {
    if(ev.target.id !== "vhForm") return;
    ev.preventDefault();
    const vin = $("#vhVin").value.trim().toUpperCase();
    if(!vin) return msg("Введите VIN", true);
    send(vin, "hide", $("#vhNote").value);
  });
  document.addEventListener("click", ev => {
    if(ev.target.id === "vhPurge"){
      const vin = $("#vhVin").value.trim().toUpperCase();
      if(!vin) return msg("Введите VIN", true);
      if(confirm(`Удалить из базы ВСЕ строки лотов и историю по VIN ${vin}? Это необратимо.`)) send(vin, "purge", $("#vhNote").value);
    }
    const b = ev.target.closest("[data-vh-show]");
    if(b && confirm("Вернуть VIN " + b.dataset.vhShow + " на сайт? Если строки были удалены, останутся только новые данные.")) send(b.dataset.vhShow, "show", "");
  });
  // Ссылка из Telegram-уведомления о заявке: /admin/#vinhide=<VIN> — открыть вкладку и подставить VIN
  function fromHash(){
    const m = String(location.hash || "").match(/vinhide=([A-Za-z0-9]{17})/);
    if(!m) return false;
    const btn = document.querySelector('[data-view="vinhide"]');
    if(btn) btn.click();
    setTimeout(() => { const i = $("#vhVin"); if(i) i.value = m[1].toUpperCase(); }, 150);
    return true;
  }
  window.loadVinHide = async function(){ await load(); const m = String(location.hash || "").match(/vinhide=([A-Za-z0-9]{17})/); if(m && $("#vhVin") && !$("#vhVin").value) $("#vhVin").value = m[1].toUpperCase(); };
  window.addEventListener("hashchange", fromHash);
  setTimeout(fromHash, 900);
})();
