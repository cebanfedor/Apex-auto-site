/* Админка → «Система» (15.12.2026): какие SQL-миграции уже выполнены (action=migstatus, только админ) */
(function(){
  "use strict";
  const e = escapeHtml;
  async function load(){
    const box = $("#sysList"); if(!box) return;
    box.innerHTML = '<p class="formHintV1">Проверяю…</p>'; $("#sysCount").textContent = "";
    try{
      const r = await api("/api/auctions?action=migstatus");
      const items = r.items || [];
      $("#sysCount").textContent = r.missing ? `— не хватает: ${r.missing}` : "— всё на месте ✓";
      const rows = items.map(x => `<tr${x.ok ? "" : ' style="background:#fff1f2"'}><td>${x.ok ? "✓" : "✗"}</td><td>${e(x.label)}</td><td><code>${e(x.table)}.${e(x.col)}</code></td><td><code>${e(x.file)}</code></td><td>${e(x.err || "")}</td></tr>`).join("");
      box.innerHTML = `<div class="guideTableV1" style="overflow-x:auto"><table><thead><tr><th></th><th>Что</th><th>Таблица.колонка</th><th>Миграция</th><th>Ошибка</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }catch(err){ box.innerHTML = '<p class="formHintV1">' + e(err.message) + "</p>"; }
  }
  window.loadSystem = load;
  document.addEventListener("click", ev => { if(ev.target.id === "sysReload") load(); });
})();

/* Итоги недели с аукциона (15.12.2026): предпросмотр и публикация в канал (action=auctionweek, только админ) */
(function(){
  "use strict";
  const msg = t => { const m = $("#aucWeekMsg"); if(m) m.textContent = t || ""; };
  const plain = h => String(h || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  document.addEventListener("click", async ev => {
    const show = ev.target.closest("#aucWeekShow"), post = ev.target.closest("#aucWeekPost");
    if(show){
      show.disabled = true; msg("Считаю…");
      try{
        const r = await api("/api/auctions?action=auctionweek&days=7");
        $("#aucWeekText").textContent = r.text ? plain(r.text) : "За неделю нет проданных лотов.";
        $("#aucWeekPost").disabled = !r.text || !r.canPost;
        msg(!r.canPost ? "Канал не настроен (POST_BOT_TOKEN / POST_CHANNEL_ID)" : "");
      }catch(e){ $("#aucWeekText").textContent = ""; msg(e.message); }
      show.disabled = false; return;
    }
    if(post){
      if(!confirm("Опубликовать этот текст в Telegram-канал?")) return;
      post.disabled = true; msg("Публикую…");
      try{
        const r = await api("/api/auctions?action=auctionweek&days=7", {method:"POST", body:{}});
        msg(r.link ? "Опубликовано ✓ " + r.link : "Опубликовано ✓");
      }catch(e){ msg(e.message); post.disabled = false; }
    }
  });
})();
