/* Админка → «Машины и оплаты»: таблица как в Monday — группы, цветные статусы, правка прямо в ячейке,
   итоги по группам, напоминания об оплате, импорт из Monday. Сервер — /api/ledger. Стили .lg* в admin.css. */
(function(){
  "use strict";
  const e = escapeHtml;
  const C = (label, color) => [label, color];
  const OPTS = {
    stage: [C("Новая","#df2f4a"), C("Оплачена","#00c875"), C("В пути","#007eb5"), C("Прибыла","#ffcb00"), C("Закрыта","#037f4c")],
    ship_from: [C("NJ","#fdab3d"), C("GA","#66ccff"), C("VA","#579bfc"), C("TX","#ff6d3b"), C("IN","#cd9282"), C("CA","#9cd326"), C("CAD","#df2f4a"), C("WA","#9d99b9"), C("IT","#5559df"), C("EU","#216edf"), C("NY","#a0a0a0"), C("KOR","#9d50dd"), C("LA","#cab641"), C("ON","#ffcb00")],
    port: [C("RO","#ff8f8f"), C("LT","#74afcc"), C("GE","#bb3354"), C("DE","#ff007f"), C("NL","#66ccff"), C("OD","#333333"), C("MD","#df2f4a"), C("ALB","#fdab3d")],
    country: [C("MD","#00c875"), C("PMR","#fdab3d"), C("RO","#df2f4a"), C("GE","#ff7575"), C("UA","#ffcb00")],
    delivery_payer: [C("сам","#037f4c"), C("ww","#66ccff"), C("фирма","#df2f4a"), C("usa","#fdab3d"), C("ww-нал","#007eb5"), C("ww-юр","#784bd1"), C("алето","#ff6d3b")],
    carrier: [C("w8","#ff5ac4"), C("Tyras","#df2f4a"), C("WestWheels","#66ccff"), C("columb","#007eb5"), C("EUR","#216edf"), C("KM","#ff7575"), C("LA","#fdab3d"), C("Алето","#ff6d3b"), C("Борис","#784bd1"), C("XO","#333333")]
  };
  const GROUPS = [["new","Новые — не оплачены","#df2f4a"], ["active","Активные","#579bfc"], ["archive","Архив","#9aa0b8"]];
  // [поле, заголовок, тип, ширина]
  const MAIN = [
    ["stage","Стадия","opt",104], ["bought_at","Дата покупки","date",104], ["lot","Номер лота","text",100], ["vin","VIN","text",164],
    ["ship_from","Отправка","opt",86], ["port","Порт прихода","opt",86], ["country","Страна доставки","opt",86],
    ["lot_price","Цена лота $","num",96], ["extra_pay","Доплата $","num",86], ["paid_at","Дата оплаты","date",104],
    ["delivery_payer","Кто платит доставку","opt",100], ["client","Клиент","text",170], ["phone","Телефон","text",130], ["telegram","Телеграм","text",130],
    ["carrier","Перевозчик","opt",104], ["sea","Море","num",80], ["land","Суша","num",80], ["insurance","Страховка $","num",90],
    ["commission","Комиссия $","num",90], ["discount","Скидка $","num",80], ["_price","Цена клиенту $","calc",112], ["price_old","Цена клиенту (старое) $","num",112],
    ["comment","Комментарии","long",220], ["manager","Ответственный","text",130], ["car_paid_at","Дата оплаты машины","date",104], ["closed_at","Дата закрытия","date",104]
  ];
  const COST = [
    ["cost_usa","USA себес $","num",96], ["cost_eur","EUR себес $","num",96], ["cost_extra","Доп. расходы $","num",96],
    ["cost_sea_client","Море клиенту $","num",96], ["cost_land_client","Суша клиенту $","num",96],
    ["_costs","Расходы всего $","calc",104], ["_margin","Маржа $","calc",96], ["cost_comment","Комментарий (себес)","long",200]
  ];
  const SUMS = ["lot_price","extra_pay","sea","land","insurance","commission","discount","_price","price_old","cost_usa","cost_eur","cost_extra","cost_sea_client","cost_land_client","_costs","_margin"];
  const PAGE = 100;
  const S = {rows: [], q: "", stage: "", cost: false, warn: false, open: {new: true, active: true, archive: false}, limit: {new: PAGE, active: PAGE, archive: PAGE}};

  const n = v => (v === null || v === undefined || v === "") ? 0 : Number(v) || 0;
  const filled = v => v !== null && v !== undefined && v !== "";
  // Формулы Monday
  const CALC = {
    _price: r => { const s = n(r.sea) + n(r.land) + n(r.insurance) + n(r.commission); return s ? s - n(r.discount) : (filled(r.price_old) ? n(r.price_old) : null); },
    _costs: r => [r.cost_usa, r.cost_eur, r.cost_extra].some(filled) ? n(r.cost_usa) + n(r.cost_eur) + n(r.cost_extra) : null,
    _margin: r => [r.cost_usa, r.cost_eur, r.cost_extra, r.cost_sea_client, r.cost_land_client].some(filled) ? n(r.cost_sea_client) + n(r.cost_land_client) - n(r.cost_usa) - n(r.cost_eur) - n(r.cost_extra) : null
  };
  const val = (r, k) => CALC[k] ? CALC[k](r) : r[k];
  const money = v => filled(v) ? Number(v).toLocaleString("ru-RU") : "";
  const dateRu = v => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ""); return m ? `${m[3]}.${m[2]}.${m[1].slice(2)}` : ""; };
  const daysSince = v => v ? Math.floor((Date.now() - Date.parse(v + "T00:00:00")) / 864e5) : null;
  // Напоминания из Monday: лот не оплачен 1+ день после покупки; машина оплачена 10+ дней назад, а сделка не закрыта
  function warning(r){
    if(r.grp === "archive") return "";
    if(r.stage === "Новая"){ const d = daysSince(r.bought_at); return d >= 1 ? `Лот не оплачен ${d} дн.` : ""; }
    if(["Оплачена","В пути","Прибыла"].includes(r.stage)){ const d = daysSince(r.car_paid_at); return d >= 10 ? `${d} дн. после оплаты машины` : ""; }
    return "";
  }
  const cols = () => S.cost ? MAIN.concat(COST) : MAIN;

  function filtered(){
    const q = S.q.trim().toLowerCase();
    return S.rows.filter(r => (!S.stage || r.stage === S.stage) && (!S.warn || warning(r)) &&
      (!q || [r.title, r.vin, r.lot, r.client, r.phone, r.telegram, r.comment, r.carrier].some(x => String(x || "").toLowerCase().includes(q))));
  }

  function cell(r, [k, , type]){
    const v = val(r, k);
    if(type === "opt"){
      const o = OPTS[k].find(x => x[0] === v);
      return `<td data-k="${k}" class="lgOpt"${v ? ` style="background:${o ? o[1] : "#a0a0a0"}"` : ""}>${e(v || "")}</td>`;
    }
    if(type === "num" || type === "calc") return `<td${type === "num" ? ` data-k="${k}"` : ""} class="lgNum${type === "calc" ? " lgCalc" : ""}${k === "_margin" && v < 0 ? " lgNeg" : ""}">${money(v)}</td>`;
    if(type === "date") return `<td data-k="${k}">${dateRu(v)}</td>`;
    return `<td data-k="${k}" title="${e(v || "")}">${e(v || "")}</td>`;
  }
  function rowHtml(r){
    const w = warning(r);
    return `<tr data-id="${r.id}"${w ? ' class="lgWarn"' : ""}><th data-k="title" title="${e(r.title)}">${w ? `<i title="${e(w)}">!</i>` : ""}<span>${e(r.title)}</span><button type="button" class="lgDel" title="Удалить строку">×</button></th>${cols().map(c => cell(r, c)).join("")}</tr>`;
  }
  function sumRow(rows){
    return `<tr class="lgSum"><th>Итого: ${rows.length}</th>${cols().map(([k]) => {
      if(!SUMS.includes(k)) return "<td></td>";
      const total = rows.reduce((a, r) => a + n(val(r, k)), 0);
      return `<td class="lgNum">${total ? money(Math.round(total * 100) / 100) : ""}</td>`;
    }).join("")}</tr>`;
  }

  function render(){
    const box = $("#lgTables"); if(!box) return;
    const rows = filtered(), searching = !!(S.q.trim() || S.stage || S.warn);
    const width = 260 + cols().reduce((a, c) => a + c[3], 0);
    const warns = S.rows.filter(warning).length;
    $("#lgWarnBtn").textContent = `⚠ Требуют внимания: ${warns}`;
    $("#lgWarnBtn").classList.toggle("on", S.warn);
    box.innerHTML = GROUPS.map(([g, name, color]) => {
      const list = rows.filter(r => (r.grp || "archive") === g);
      const open = searching ? list.length > 0 : S.open[g];
      const shown = list.slice(0, S.limit[g]);
      return `<section class="lgGroup" data-g="${g}" style="--lg:${color}">
        <header><button type="button" class="lgToggle">${open ? "▾" : "▸"} ${name}</button><span>${list.length}</span><button type="button" class="lgAdd">+ Машина</button></header>
        ${open ? `<div class="lgScroll"><table style="width:${width}px"><colgroup><col style="width:260px">${cols().map(c => `<col style="width:${c[3]}px">`).join("")}</colgroup>
          <thead><tr><th>Название</th>${cols().map(c => `<td>${c[1]}</td>`).join("")}</tr></thead>
          <tbody>${shown.map(rowHtml).join("")}${sumRow(list)}</tbody></table></div>
          ${list.length > shown.length ? `<button type="button" class="lgMore ghost">Показать ещё (${list.length - shown.length})</button>` : ""}` : ""}
      </section>`;
    }).join("");
  }

  // Перерисовка без потери прокрутки
  function rerender(){
    const pos = {}; $$(".lgGroup").forEach(g => { const s = g.querySelector(".lgScroll"); if(s) pos[g.dataset.g] = s.scrollLeft; });
    const y = window.scrollY;
    render();
    $$(".lgGroup").forEach(g => { const s = g.querySelector(".lgScroll"); if(s && pos[g.dataset.g]) s.scrollLeft = pos[g.dataset.g]; });
    window.scrollTo(window.scrollX, y);
  }

  async function save(id, patch){
    try{
      const r = await api("/api/ledger?id=" + id, {method: "PATCH", body: patch});
      const i = S.rows.findIndex(x => x.id === r.item.id);
      if(i >= 0) S.rows[i] = r.item;
    }catch(err){ showNotice("Не сохранено: " + err.message); }
    // пока открыта другая ячейка, не перерисовываем — иначе пропадёт набранное
    if(!document.querySelector(".lgInput")) rerender();
  }

  function edit(td){
    if(td.querySelector(".lgInput")) return;
    const id = Number(td.parentElement.dataset.id), k = td.dataset.k;
    const row = S.rows.find(r => r.id === id); if(!row) return;
    const type = k === "title" ? "text" : MAIN.concat(COST).find(c => c[0] === k)[2];
    const old = row[k] ?? "";
    let input;
    if(type === "opt"){
      input = document.createElement("select");
      const labels = OPTS[k].map(o => o[0]);
      if(old && !labels.includes(old)) labels.push(old);
      input.innerHTML = ["", ...labels].map(l => `<option value="${e(l)}"${l === old ? " selected" : ""}>${e(l || "—")}</option>`).join("");
    }else if(type === "long"){
      input = document.createElement("textarea"); input.rows = 4; input.value = old;
    }else{
      input = document.createElement("input");
      input.type = type === "date" ? "date" : "text";
      if(type === "num") input.inputMode = "decimal";
      input.value = type === "date" ? String(old).slice(0, 10) : old;
    }
    input.className = "lgInput";
    td.textContent = ""; td.appendChild(input); input.focus();
    let done = false;
    const finish = commit => {
      if(done) return; done = true;
      const v = input.value.trim();
      input.classList.remove("lgInput");
      if(commit && v !== String(old)){ td.textContent = v; save(id, {[k]: v}); }
      else rerender();
    };
    input.addEventListener("blur", () => finish(true));
    if(type === "opt") input.addEventListener("change", () => finish(true));
    input.addEventListener("keydown", ev => {
      if(ev.key === "Escape") finish(false);
      else if(ev.key === "Enter" && type !== "long") finish(true);
    });
  }

  async function add(g){
    const title = (prompt("Название машины (год, марка, модель)") || "").trim();
    if(!title) return;
    try{
      const stage = g === "new" ? "Новая" : g === "active" ? "Оплачена" : "Закрыта";
      const r = await api("/api/ledger", {method: "POST", body: {title, stage, grp: g, bought_at: new Date().toLocaleDateString("en-CA")}});
      S.rows.unshift(r.item); S.open[g] = true; S.q = ""; S.stage = ""; S.warn = false;
      $("#lgSearch").value = ""; $("#lgStage").value = "";
      rerender();
    }catch(err){ showNotice(err.message); }
  }

  async function importFile(file){
    try{
      const rows = JSON.parse(await file.text());
      if(!Array.isArray(rows) || !rows.length) throw new Error("В файле нет строк");
      const overwrite = $("#lgOverwrite").checked;
      if(overwrite && !confirm("Перезаписать уже импортированные строки данными из файла? Ваши правки в админке по этим строкам пропадут.")) return;
      let saved = 0;
      for(let i = 0; i < rows.length; i += 200){
        showNotice(`Импорт: ${i} из ${rows.length}…`, true);
        const r = await api("/api/ledger", {method: "POST", body: {action: "import", rows: rows.slice(i, i + 200), overwrite}});
        saved += r.saved;
      }
      showNotice(`Готово: записано ${saved} из ${rows.length}`, true);
      await load();
    }catch(err){ showNotice("Импорт не удался: " + err.message); }
  }

  function exportCsv(){
    const list = [["title","Название"], ["grp","Группа"], ...MAIN.concat(COST).map(c => [c[0], c[1]])];
    const q = v => { let s = String(v ?? ""); if(/^[=+@\t]|^-\D/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const lines = [list.map(c => q(c[1])).join(";")].concat(filtered().map(r => list.map(([k]) => q(k === "grp" ? (GROUPS.find(g => g[0] === r.grp) || [])[1] : val(r, k))).join(";")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], {type: "text/csv;charset=utf-8"}));
    a.download = `apex-mashiny-${new Date().toLocaleDateString("en-CA")}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  let bound = false;
  function bind(){
    if(bound) return; bound = true;
    $("#lgStage").innerHTML = '<option value="">Все стадии</option>' + OPTS.stage.map(o => `<option>${o[0]}</option>`).join("");
    $("#lgSearch").addEventListener("input", ev => { S.q = ev.target.value; render(); });
    $("#lgStage").addEventListener("change", ev => { S.stage = ev.target.value; render(); });
    $("#lgCost").addEventListener("change", ev => { S.cost = ev.target.checked; rerender(); });
    $("#lgWarnBtn").addEventListener("click", () => { S.warn = !S.warn; render(); });
    $("#lgCsv").addEventListener("click", exportCsv);
    $("#lgImport").addEventListener("change", ev => { const f = ev.target.files[0]; ev.target.value = ""; if(f) importFile(f); });
    $("#lgTables").addEventListener("click", async ev => {
      const group = ev.target.closest(".lgGroup"); if(!group) return;
      const g = group.dataset.g;
      if(ev.target.closest(".lgToggle")){ S.open[g] = !S.open[g]; rerender(); return; }
      if(ev.target.closest(".lgAdd")){ add(g); return; }
      if(ev.target.closest(".lgMore")){ S.limit[g] += PAGE * 2; rerender(); return; }
      const del = ev.target.closest(".lgDel");
      if(del){
        const id = Number(del.closest("tr").dataset.id), row = S.rows.find(r => r.id === id);
        if(!confirm(`Удалить «${row.title}»? Это нельзя отменить.`)) return;
        try{ await api("/api/ledger?id=" + id, {method: "DELETE"}); S.rows = S.rows.filter(r => r.id !== id); rerender(); }
        catch(err){ showNotice(err.message); }
        return;
      }
      const td = ev.target.closest("[data-k]");
      if(td) edit(td);
    });
  }

  async function load(){
    bind();
    const r = await api("/api/ledger");
    S.rows = r.items || [];
    render();
  }
  window.loadLedger = load;
})();
