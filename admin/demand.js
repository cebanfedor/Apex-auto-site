/* Админка → Аналитика → «Спрос: что ищут и смотрят» (15.12.2026): /api/track?view=demand (RPC demand_stats), всё анонимно. */
(function(){
  "use strict";
  const e = escapeHtml;
  let loadedAt = 0, loadedDays = 0;
  const EVN = {view:"смотрит", fav_add:"в избранное", alert_lot:"подписка на лот", alert_search:"подписка на поиск", calc_use:"считает", lead_open:"открыл заявку",
    lead_sent:"отправил заявку", search_q:"ищет", search_zero:"ничего не нашёл", save_search:"сохранил поиск", alert_connected:"подключил Telegram", calc_result:"получил расчёт", hero_cta:"кнопка на главной", calc_share:"поделился расчётом"};
  const evName = ev => {
    if(ev.startsWith("contact_click")) return "написал/позвонил (" + (ev.split(":")[1] || "?") + ")";
    return EVN[ev] || ev;
  };
  const DEV = {m:"📱", d:"💻", t:"📟"};
  // «iaai-46610009-2022-BMW-X3-XDrive30i-5UX53DP05N9J25989» → «2022 BMW X3 XDrive30i» (VIN в конце срезаем)
  const lotTitle = p => {
    const m = /^\/auctions\/([a-z]+)-(\d+)-?(.*)$/.exec(p || ""); if(!m) return p || "";
    const t = m[3].replace(/-?[A-HJ-NPR-Z0-9]{17}$/i, "").replace(/-/g, " ").trim();
    return (t || "лот") + " · " + m[1].toUpperCase() + " " + m[2];
  };
  const pathTitle = p => /^\/auctions\/[a-z]+-\d+/.test(p) ? lotTitle(p) : p;
  const time = ts => new Date(ts).toLocaleString("ru-RU", {timeZone:"Europe/Chisinau", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit"});
  const table = (head, rows) => rows.length
    ? `<div class="guideTableV1" style="overflow-x:auto"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
    : '<p class="formHintV1">Пока нет данных за период.</p>';

  function render(d){
    const searches = d.searches || [], lots = d.lots || [], feed = d.feed || [];
    const zeros = searches.filter(s => s.zero > 0 && s.zero >= s.searches / 2);
    const srows = searches.map(s => `<tr><td>${e(s.label)}</td><td>${num(s.searches)}</td><td>${num(s.visitors)}</td><td>${s.found != null ? num(s.found) : "—"}</td><td>${s.zero ? `<b style="color:#b0000e">${num(s.zero)}</b>` : ""}</td></tr>`);
    const lrows = lots.map(l => `<tr><td><a href="${e(l.path)}" target="_blank" rel="noopener">${e(lotTitle(l.path))}</a></td><td>${num(l.views)}</td><td>${num(l.visitors)}</td><td>${l.favs || ""}</td><td>${l.calcs || ""}</td><td>${l.alerts || ""}</td><td>${l.contacts ? `<b>${l.contacts}</b>` : ""}</td></tr>`);
    const frows = feed.map(f => `<tr><td style="white-space:nowrap">${e(time(f.ts))}</td><td>${DEV[f.dev] || ""} ${e(f.ctry || "")} <small class="muted">${e(f.v || "")}</small></td><td>${e(evName(f.ev))}</td><td>${f.label ? e(f.label) + (f.found != null ? ` <small class="muted">(нашлось ${num(f.found)})</small>` : "") : (/^\/[^\/\\]/.test(f.path || "") ? `<a href="${e(f.path)}" target="_blank" rel="noopener">${e(pathTitle(f.path))}</a>` : e(pathTitle(f.path || "")))}</td></tr>`);
    return `
      <div class="anGridV1"><article><span>Разных поисков</span><b>${num(searches.length)}</b><small>в топе за период</small></article>
        <article><span>Не нашли</span><b>${num(zeros.length)}</b><small>запросов, где чаще «ничего»</small></article>
        <article><span>Лотов в работе</span><b>${num(lots.length)}</b><small>смотрят, считают, пишут</small></article></div>
      <h3 style="margin:18px 0 6px">Что ищут <button type="button" class="ghost" id="demandCopy" style="margin-left:8px">Скопировать топ для канала</button> <span class="formHintV1" id="demandCopyMsg"></span></h3>
      ${table(["Запрос", "Поисков", "Людей", "Нашлось в среднем", "«Ничего»"], srows)}
      <h3 style="margin:18px 0 6px">Какие лоты интересуют (по активности)</h3>
      ${table(["Лот", "Просм.", "Людей", "★", "Расчёт", "Подписка", "Связь"], lrows)}
      <h3 style="margin:18px 0 6px">Лента действий <small class="muted">— последние 48 часов, без служебных пингов</small></h3>
      <div style="max-height:520px;overflow:auto">${table(["Когда", "Кто", "Действие", "Что"], frows)}</div>`;
  }

  async function load(force){
    const box = $("#demandBox"); if(!box) return;
    const days = (typeof analyticsDays !== "undefined" && analyticsDays) || 7;
    if(!force && loadedDays === days && Date.now() - loadedAt < 120e3) return;
    loadedDays = days; loadedAt = Date.now();
    if(!box.innerHTML) box.innerHTML = '<p class="formHintV1">Считаю…</p>';
    try{
      const r = await api(`/api/track?view=demand&days=${days}`);
      if(!r.ok){ box.innerHTML = '<p class="formHintV1">' + e(r.error || "Ошибка") + "</p>"; loadedAt = 0; return; }
      window.__demand = r.demand || {};
      box.innerHTML = render(window.__demand);
    }catch(err){ box.innerHTML = '<p class="formHintV1">' + e(err.message) + "</p>"; loadedAt = 0; }
  }
  window.loadDemand = load;
  document.addEventListener("click", async ev => {
    if(ev.target.closest("#demandReload")){ load(true); return; }
    if(ev.target.closest("#demandCopy")){
      const top = ((window.__demand || {}).searches || []).filter(s => !s.zero || s.zero < s.searches / 2).slice(0, 8);
      const txt = "Что ищут на Apex Auto:\n" + top.map(s => `• ${s.label.replace(/\s*\[(US|KR|CA)\]$/, "")} — ${s.searches} поисков`).join("\n");
      try{ await navigator.clipboard.writeText(txt); $("#demandCopyMsg").textContent = "Скопировано ✓"; }catch(_){ $("#demandCopyMsg").textContent = "Не удалось скопировать"; }
    }
  });
})();
