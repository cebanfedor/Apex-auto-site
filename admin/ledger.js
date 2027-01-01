/* Админка → «Машины и оплаты»: таблица как в Monday — группы, цветные статусы, правка прямо в ячейке,
   итоги по группам, напоминания об оплате, импорт из Monday. Сервер — /api/ledger. Стили .lg* в admin.css. */
(function(){
  "use strict";
  const e = escapeHtml;
  const C = (label, color) => [label, color];
  const OPTS = {
    auction: [C("copart","#1d4ed8"), C("iaai","#b91c1c"), C("manheim","#0f766e")],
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
    ["stage","Стадия","opt",104], ["_due_lot","Долг за лот $","due",96], ["_due_ship","Долг за дорогу $","due",96], ["bought_at","Дата покупки","date",104], ["auction","Аукцион","opt",80], ["lot","Номер лота","text",100], ["vin","VIN","text",164],
    ["ship_from","Отправка","opt",86], ["port","Порт прихода","opt",86], ["country","Страна доставки","opt",86],
    ["bid","Ставка $","num",86], ["auction_fee","Аукц. сбор $","num",90], ["lot_price","Цена лота $","num",96], ["extra_pay","Доплата за перевод $","num",96], ["paid_at","Дата оплаты","date",104],
    ["delivery_payer","Кто платит доставку","opt",100], ["client","Клиент","text",170], ["phone","Телефон","text",130], ["telegram","Телеграм","text",130],
    ["carrier","Перевозчик","opt",104], ["eta_port","Прибытие в Клайпеду","date",110], ["sea","Море","num",80], ["land","Суша","num",80], ["insurance","Страховка $","num",90],
    ["commission","Комиссия $","num",90], ["discount","Скидка $","num",80], ["_price","Цена клиенту $","calc",112], ["price_old","Цена клиенту (старое) $","num",112],
    ["comment","Комментарии","long",220], ["manager","Ответственный","text",130], ["car_paid_at","Дата оплаты машины","date",104], ["closed_at","Дата закрытия","date",104]
  ];
  const COST = [
    ["cost_usa","USA себес $","num",96], ["cost_eur","EUR себес $","num",96], ["cost_extra","Доп. расходы $","num",96],
    ["cost_sea_client","Море клиенту $","num",96], ["cost_land_client","Суша клиенту $","num",96],
    ["_costs","Расходы всего $","calc",104], ["_margin","Маржа $","calc",96], ["cost_comment","Комментарий (себес)","long",200]
  ];
  const SUMS = ["_due_lot","_due_ship","bid","auction_fee","lot_price","extra_pay","sea","land","insurance","commission","discount","_price","price_old","cost_usa","cost_eur","cost_extra","cost_sea_client","cost_land_client","_costs","_margin"];
  const PAGE = 100;
  const S = {rows: [], role: "manager", sel: new Set(), filters: {}, sort: null, stats: false, period: "all", q: "", stage: "", cost: false, warn: false, debtors: false, open: {new: true, active: true, archive: false}, limit: {new: PAGE, active: PAGE, archive: PAGE}};

  const n = v => (v === null || v === undefined || v === "") ? 0 : Number(v) || 0;
  const filled = v => v !== null && v !== undefined && v !== "";
  const isAdmin = () => S.role === "admin";
  // Формулы Monday
  const CALC = {
    _price: r => LedgerPay.clientPrice(r),
    _due_lot: r => LedgerPay.due(r, "lot"),
    _due_ship: r => LedgerPay.due(r, "ship"),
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

  const colDef = k => k === "title" ? ["title","Название","text"] : MAIN.concat(COST).find(c => c[0] === k);
  const dateKeys = () => MAIN.concat(COST).filter(c => c[2] === "date").map(c => c[0]);
  const colFiltered = () => Object.values(S.filters).some(Boolean);
  function filtered(){
    const keys = dateKeys(), active = Object.entries(S.filters).filter(([k, f]) => f && colDef(k));
    let list = S.rows.filter(r => (!S.stage || r.stage === S.stage) && (!S.warn || warning(r)) && (!S.debtors || LedgerPay.debt(r) > 0) &&
      LedgerView.search(r, S.q, keys) && active.every(([k, f]) => LedgerView.match(val(r, k), colDef(k)[2], f)));
    if(S.sort) list = LedgerView.sort(list, r => val(r, S.sort.k), colDef(S.sort.k)[2], S.sort.dir);
    return list;
  }

  // Строка фильтров под заголовками
  function filterCell([k, label, type]){
    const f = S.filters[k] || "";
    const option = (v, text) => `<option value="${e(v)}"${v === f ? " selected" : ""}>${e(text)}</option>`;
    if(type === "opt") return `<select data-f="${k}" aria-label="Фильтр: ${e(label)}">${option("", "все")}${OPTS[k].map(o => option(o[0], o[0])).join("")}${option("=", "пусто")}</select>`;
    if(type === "due") return `<select data-f="${k}" aria-label="Фильтр: ${e(label)}">${option("", "все")}${option("debt", "есть долг")}${option("none", "нет долга")}</select>`;
    const hint = type === "num" || type === "calc" ? ">1000" : type === "date" ? ".12.26" : "искать";
    return `<input data-f="${k}" value="${e(f)}" placeholder="${hint}" aria-label="Фильтр: ${e(label)}">`;
  }
  function headHtml(){
    const arrow = k => S.sort && S.sort.k === k ? (S.sort.dir > 0 ? " ▲" : " ▼") : "";
    return `<tr><th><input type="checkbox" class="lgSelAll" aria-label="Выбрать все в группе"> <span data-sort="title">Название${arrow("title")}</span></th>${cols().map(c => `<td data-sort="${c[0]}" title="Сортировать">${c[1]}${arrow(c[0])}</td>`).join("")}</tr>
      <tr class="lgFilters"><th>${filterCell(colDef("title"))}</th>${cols().map(c => `<td>${filterCell(c)}</td>`).join("")}</tr>`;
  }

  function cell(r, [k, , type]){
    const v = val(r, k);
    if(type === "opt"){
      const o = OPTS[k].find(x => x[0] === v);
      return `<td data-k="${k}" class="lgOpt"${v ? ` style="background:${o ? o[1] : "#a0a0a0"}"` : ""}>${e(v || "")}</td>`;
    }
    if(type === "due") return `<td class="lgNum lgDue ${LedgerPay.urgency(r, k === "_due_lot" ? "lot" : "ship", isoToday())}" data-pay="1" title="Платежи">${v === null || v === undefined ? "" : v === 0 ? "✓" : money(v)}</td>`;
    if(type === "num" || type === "calc") return `<td${type === "num" ? ` data-k="${k}"` : ""} class="lgNum${type === "calc" ? " lgCalc" : ""}${k === "_margin" && v < 0 ? " lgNeg" : ""}">${money(v)}</td>`;
    if(type === "date") return `<td data-k="${k}">${dateRu(v)}</td>`;
    const card = k === "client" && v ? '<button type="button" class="lgCard" title="Все машины клиента">👤</button>' : "";
    return `<td data-k="${k}" title="${e(v || "")}">${card}${e(v || "")}</td>`;
  }
  const isoToday = () => new Date().toLocaleDateString("en-CA");
  function rowHtml(r){
    const w = warning(r);
    const owes = [LedgerPay.urgency(r, "lot", isoToday()), LedgerPay.urgency(r, "ship", isoToday())];
    const mark = owes.includes("red") ? "red" : owes.includes("orange") ? "orange" : "";
    return `<tr data-id="${r.id}"${w ? ' class="lgWarn"' : ""}><th data-k="title"${mark ? ` class="lgMark ${mark}"` : ""} title="${e(r.title)}"><input type="checkbox" class="lgSel" aria-label="Выбрать"${S.sel.has(r.id) ? " checked" : ""}>${w ? `<i title="${e(w)}">!</i>` : ""}<span>${isAdmin() && (r.history || []).length ? `<button type="button" class="lgEdited" title="Есть правки менеджера">✎</button> ` : ""}${e(r.title)}</span><button type="button" class="lgDel" title="В корзину">×</button></th>${cols().map(c => cell(r, c)).join("")}</tr>`;
  }
  function sumRow(rows){
    return `<tr class="lgSum"><th>Итого: ${rows.length}</th>${cols().map(([k]) => {
      if(!SUMS.includes(k)) return "<td></td>";
      const total = rows.reduce((a, r) => a + (k.startsWith("_due") ? Math.max(0, n(val(r, k))) : n(val(r, k))), 0);
      return `<td class="lgNum">${total ? money(Math.round(total * 100) / 100) : ""}</td>`;
    }).join("")}</tr>`;
  }

  function render(){
    const box = $("#lgTables"); if(!box) return;
    const rows = filtered(), searching = !!(S.q.trim() || S.stage || S.warn || S.debtors || colFiltered());
    const width = 260 + cols().reduce((a, c) => a + c[3], 0);
    $("#lgResetBtn").hidden = !(S.q || S.stage || S.warn || S.debtors || S.sort || colFiltered());
    $("#lgStatsBtn").textContent = S.stats ? "← К таблице" : "📊 Сводка";
    $("#lgStats").hidden = !S.stats; box.hidden = S.stats;
    if(S.stats) paintStats();
    const warns = S.rows.filter(warning).length;
    $("#lgWarnBtn").textContent = `⚠ Требуют внимания: ${warns}`;
    $("#lgWarnBtn").classList.toggle("on", S.warn);
    const owing = S.rows.filter(r => LedgerPay.debt(r) > 0);
    $("#lgDebtBtn").textContent = `Должники: ${owing.length} · $${money(Math.round(owing.reduce((a, r) => a + LedgerPay.debt(r), 0)))}`;
    $("#lgDebtBtn").classList.toggle("on", S.debtors);
    $("#lgOldBtn").hidden = !isAdmin() || !S.debtors || !owing.length;
    paintBulk();
    box.innerHTML = GROUPS.map(([g, name, color]) => {
      const list = rows.filter(r => (r.grp || "archive") === g);
      // с фильтром по столбцу открытую группу не прячем даже пустой — иначе фильтр не поправить
      const open = searching ? list.length > 0 || (colFiltered() && S.open[g]) : S.open[g];
      const shown = list.slice(0, S.limit[g]);
      return `<section class="lgGroup" data-g="${g}" style="--lg:${color}">
        <header><button type="button" class="lgToggle">${open ? "▾" : "▸"} ${name}</button><span>${list.length}</span><button type="button" class="lgAdd">+ Машина</button></header>
        ${open ? `<div class="lgScroll"><table style="width:${width}px"><colgroup><col style="width:260px">${cols().map(c => `<col style="width:${c[3]}px">`).join("")}</colgroup>
          <thead>${headHtml()}</thead>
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
    if(!isAdmin()){
      if(LedgerPay.MANAGER_LOCKED.includes(k)){ showNotice("Это поле меняет только администратор"); return; }
      if(k === "stage" && row.stage === "Новая"){ showNotice(LedgerPay.STAGE_LOCKED); return; }
    }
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

  // ── Добавление машины с аукциона ──
  const FORM = [["title","Название","text"], ["vin","VIN","text"], ["lot","Номер лота","text"], ["auction","Аукцион","opt"], ["bought_at","Дата покупки","date"],
    ["ship_from","Отправка","opt"], ["port","Порт прихода","opt"], ["country","Страна доставки","opt"],
    ["bid","Ставка $","num"], ["auction_fee","Аукционный сбор $","num"], ["lot_price","Цена лота $ (ставка + сбор)","num"], ["extra_pay","Доплата за перевод $","num"],
    ["sea","Море $","num"], ["land","Суша $","num"], ["insurance","Страховка $","num"], ["commission","Комиссия $","num"],
    ["delivery_payer","Кто платит доставку","opt"], ["client","Клиент","text"], ["phone","Телефон","text"], ["telegram","Телеграм","text"], ["carrier","Перевозчик","opt"]];
  const A = {lot: null, history: null, cadUsd: 0.6923};

  async function findLot(q){
    const s = q.trim();
    const link = s.match(/(copart|iaai)[^\s]*?(?:lot|VehicleDetail)\/(\d{6,10})/i);
    const vin = s.toUpperCase().replace(/\s/g, "");
    const tries = /^[A-HJ-NPR-Z0-9]{17}$/.test(vin) ? ["action=vin&vin=" + vin]
      : link && link[1].toLowerCase() === "copart" ? ["action=detail&auction=copart&lot=" + link[2]]
      : /^\d{6,10}$/.test(s) ? ["action=detail&auction=copart&lot=" + s, "action=detail&auction=iaai&lot=" + s] : null;
    if(!tries) throw new Error("Впишите VIN (17 знаков), номер лота или ссылку на лот Copart");
    const found = [];
    for(const t of tries){ try{ const r = await api("/api/auctions?" + t); if(r.lot) found.push(r.lot); }catch(_){} }
    if(!found.length) throw new Error("Лот не найден");
    // один номер может быть и у Copart, и у IAAI — берём самый свежий, о втором предупреждаем
    found.sort((a, b) => String(b.auctionDate || "").localeCompare(String(a.auctionDate || "")));
    return {lot: found[0], other: found[1] || null};
  }

  function draftNow(bid){
    return LedgerLot.draft(A.lot, {calc: window.ApexCalc, locations: window.LOCATIONS || [], canadaLocations: window.CANADA_LOCATIONS || [],
      history: A.history, cadUsd: A.cadUsd, bid, today: new Date().toLocaleDateString("en-CA")});
  }
  function drawFields(row){
    $("#lgFields").innerHTML = FORM.map(([k, label, type]) => {
      const v = row[k] ?? "";
      if(type === "opt"){
        const labels = OPTS[k].map(o => o[0]);
        if(v && !labels.includes(v)) labels.push(v);
        return `<label>${label}<select name="${k}">${["", ...labels].map(l => `<option value="${e(l)}"${l === v ? " selected" : ""}>${e(l || "—")}</option>`).join("")}</select></label>`;
      }
      return `<label${k === "title" ? ' class="wide"' : ""}>${label}<input name="${k}"${k === "client" ? ' list="lgNames" autocomplete="off"' : ""} type="${type === "date" ? "date" : "text"}"${type === "num" ? ' inputmode="decimal"' : ""} value="${e(v)}"></label>`;
    }).join("");
    fillNames();
    A.warned = ""; $("#lgMissing").textContent = ""; $("#lgSave").textContent = `Добавить в «${(GROUPS.find(g => g[0] === A.grp) || [])[1].split(" ")[0]}»`;
    $("#lgAddForm").hidden = false;
  }
  function fillForm(d){
    d.row.extra_pay = LedgerPay.transferFee(d.canada, "", S.rows);
    drawFields(d.row);
    const dup = S.rows.find(r => d.row.vin && r.vin === d.row.vin);
    const notes = [...d.notes];
    if(dup) notes.unshift(`Этот VIN уже есть в таблице: «${dup.title}»`);
    $("#lgAddInfo").innerHTML = `<b>${e(A.lot.location || "")}</b>${d.place ? " → " + e(d.place) : ""}` + notes.map(x => `<p>⚠ ${e(x)}</p>`).join("");
  }

  // Всё, что должно быть известно при покупке (телеграм и перевозчик часто появляются позже)
  const NEED = ["title","vin","lot","auction","bought_at","ship_from","port","country","lot_price","extra_pay","sea","land","insurance","commission","delivery_payer","client","phone"];
  // Первое нажатие при пустых полях только подсвечивает их; второе с теми же пустыми — сохраняет
  function checkMissing(f){
    const missing = NEED.filter(k => { const v = f.elements[k].value.trim(); return !v || (k === "vin" && v.length !== 17); });
    FORM.forEach(([k]) => f.elements[k].classList.toggle("lgEmpty", missing.includes(k)));
    if(!missing.length || A.warned === missing.join()) return true;
    A.warned = missing.join();
    $("#lgMissing").textContent = "Не заполнено: " + missing.map(k => FORM.find(x => x[0] === k)[1] + (k === "vin" && f.elements.vin.value.trim() ? " (должно быть 17 знаков)" : "")).join(", ") + ". Заполните или нажмите ещё раз, чтобы сохранить так.";
    $("#lgSave").textContent = "Сохранить всё равно";
    return false;
  }

  // Ставку поменяли — пересчитываем всё, что от неё зависит
  function recalc(){
    if(!A.lot) return;   // ручной ввод: суммы пишутся руками
    const f = $("#lgAddForm"), usd = Number(String(f.elements.bid.value).replace(/[^0-9.]/g, "")) || 0;
    const d = draftNow(draftNow().canada ? Math.round(usd / A.cadUsd) : usd);
    ["auction_fee","lot_price","insurance","commission"].forEach(k => { f.elements[k].value = d.row[k] ?? ""; });
  }

  async function search(q){
    const msg = $("#lgAddMsg");
    $("#lgAddForm").hidden = true; msg.textContent = "Ищу лот…";
    try{
      if(!S.rows.length) await load();
      const {lot, other} = await findLot(q);
      A.lot = lot; A.grp = "new";
      const [hist, rates] = await Promise.all([
        lot.vin ? api("/api/auctions?action=vinhist&vins=" + encodeURIComponent(lot.vin)).catch(() => null) : null,
        fetch("/api/content?rates=1").then(r => r.json()).catch(() => null)
      ]);
      A.history = hist && hist.items ? hist.items[lot.vin] : null;
      if(rates && Number(rates.cadUsd) > 0) A.cadUsd = Number(rates.cadUsd);
      msg.textContent = other ? `Номер есть на двух аукционах — взят ${lot.auction}. Если нужен другой, вставьте VIN.` : "";
      fillForm(draftNow());
    }catch(err){ msg.textContent = err.message; }
  }

  // «+ Машина» в группе — та же форма без аукциона
  function openManual(g){
    openAdd("");
    A.lot = null; A.grp = g;
    $("#lgAddInfo").textContent = "Ручной ввод. Если машина есть на аукционе, впишите VIN в поиск сверху — поля заполнятся сами.";
    drawFields({bought_at: new Date().toLocaleDateString("en-CA"), port: "LT", country: "MD"});
  }
  function openAdd(q){
    const dlg = $("#lgAddDlg");
    $("#lgAddForm").hidden = true; $("#lgAddMsg").textContent = ""; $("#lgQuery").value = q || "";
    if(!dlg.open) dlg.showModal();
    if(q) search(q); else $("#lgQuery").focus();
  }

  function bindAdd(){
    $("#lgFromAuction").addEventListener("click", () => openAdd(""));
    $("#lgFind").addEventListener("submit", ev => { ev.preventDefault(); search($("#lgQuery").value); });
    $("#lgAddClose").addEventListener("click", () => $("#lgAddDlg").close());
    $("#lgAddForm").addEventListener("change", ev => {
      if(ev.target.name === "bid") recalc();
      const f = ev.currentTarget;
      if(ev.target.name === "client" || ev.target.name === "ship_from") f.elements.extra_pay.value = LedgerPay.transferFee(f.elements.ship_from.value === "CAD", f.elements.client.value, S.rows);
    });
    $("#lgAddForm").addEventListener("submit", async ev => {
      ev.preventDefault();
      if(!checkMissing(ev.target)) return;
      const g = A.grp || "new";
      const body = {...Object.fromEntries(new FormData(ev.target).entries()), stage: g === "new" ? "Новая" : g === "active" ? "Оплачена" : "Закрыта", grp: g};
      if(!body.title.trim()){ $("#lgMissing").textContent = "Без названия сохранить нельзя."; return; }
      const btn = ev.target.querySelector("[type=submit]"); btn.disabled = true;
      try{
        const r = await api("/api/ledger", {method: "POST", body});
        S.rows.unshift(r.item); S.open[g] = true; S.q = ""; S.stage = ""; S.warn = false;
        $("#lgSearch").value = ""; $("#lgStage").value = "";
        $("#lgAddDlg").close(); rerender();
        showNotice(`Добавлено: ${r.item.title}`, true);
      }catch(err){ $("#lgAddMsg").textContent = "Не сохранено: " + err.message; }
      btn.disabled = false;
    });
  }

  // ── Платежи по машине ──
  const Y = {id: 0, usdMdl: 0};
  const payRow = () => S.rows.find(r => r.id === Y.id);

  function payState(){
    const r = payRow();
    return ["lot","ship"].map(part => {
      const total = part === "lot" ? LedgerPay.lotTotal(r) : LedgerPay.clientPrice(r), d = LedgerPay.due(r, part);
      const state = d === null ? "сумма не заполнена" : d > 0 ? `<b class="lgOwes">долг $${money(d)}</b>` : d < 0 ? `переплата $${money(-d)}` : "долга нет ✓";
      return `<div><span>${LedgerPay.PARTS[part]}</span><small>${part === "lot" && Number(r.extra_pay) ? "лот + перевод" : "цена"} $${money(total) || "—"} · внесено $${money(LedgerPay.paidUsd(r, part)) || 0}</small>${state}
        ${d > 0 && isAdmin() ? `<button type="button" data-settle="${part}">Закрыть без записи суммы</button>` : ""}</div>`;
    }).join("");
  }
  function payList(){
    const list = payRow().payments || [];
    if(!list.length) return '<p class="formHintV1">Платежей пока нет.</p>';
    return `<table>${list.map(p => `<tr><td>${dateRu(p.at)}</td><td>${LedgerPay.PARTS[p.part]}</td><td class="lgNum">${p.settled ? "закрыто" : money(p.amount) + " " + p.cur}</td><td>${p.settled ? "" : LedgerPay.METHODS[p.method] + (p.cur === "MDL" ? ` · курс ${p.rate} = $${money(p.usd)}` : "")}</td><td>${e([p.note, p.by ? "внёс " + p.by : ""].filter(Boolean).join(" · "))}</td><td>${isAdmin() ? `<button type="button" data-unpay="${p.id}" title="Удалить платёж">×</button>` : ""}</td></tr>`).join("")}</table>`;
  }
  // Валюта и способ — только те, что разрешены для этого плательщика
  function payOptions(){
    const f = $("#lgPayForm"), r = payRow(), ok = LedgerPay.allowed(r.delivery_payer, f.elements.part.value);
    const fill = (el, values, label) => { const keep = el.value; el.innerHTML = values.map(v => `<option value="${v}">${label(v)}</option>`).join(""); if(values.includes(keep)) el.value = keep; };
    fill(f.elements.cur, ok.cur, v => v);
    fill(f.elements.method, ok.method, v => LedgerPay.METHODS[v]);
    const mdl = f.elements.cur.value === "MDL";
    $("#lgRateBox").hidden = !mdl;
    if(mdl && !f.elements.rate.value && Y.usdMdl) f.elements.rate.value = Y.usdMdl.toFixed(2);
    const d = LedgerPay.due(r, f.elements.part.value), rate = mdl ? Number(f.elements.rate.value) : 1;
    f.elements.amount.placeholder = d > 0 && rate > 0 ? `остаток ${money(Math.round(d * rate))}` : "";
  }
  function historyList(r){
    const list = isAdmin() ? (r.history || []).slice().reverse() : [];
    if(!list.length) return "";
    const label = k => (MAIN.find(c => c[0] === k) || [k, k === "title" ? "Название" : k])[1];
    return `<h3>Правки менеджера</h3><table>${list.map(h => `<tr><td>${dateRu(h.at)}</td><td>${e(h.by)}</td><td>${e(label(h.field))}</td><td>${e(h.old ?? "—")} → <b>${e(h.new ?? "—")}</b></td></tr>`).join("")}</table>`;
  }
  function paintPay(){
    const r = payRow();
    $("#lgPayHistory").innerHTML = historyList(r);
    $("#lgPayTitle").textContent = r.title;
    $("#lgPayWho").textContent = [r.client, r.delivery_payer ? "платит: " + r.delivery_payer : "плательщик не указан"].filter(Boolean).join(" · ");
    $("#lgPayState").innerHTML = payState();
    $("#lgPayList").innerHTML = payList();
    payOptions();
  }
  async function openPay(id){
    Y.id = id;
    const f = $("#lgPayForm"); f.reset(); $("#lgPayMsg").textContent = "";
    f.elements.at.value = new Date().toLocaleDateString("en-CA");
    f.elements.part.value = LedgerPay.due(payRow(), "lot") > 0 ? "lot" : "ship";
    paintPay(); $("#lgPayDlg").showModal();
    try{ const r = await fetch("/api/content?rates=1").then(x => x.json()); Y.usdMdl = Number(r.usdMdl) || 0; payOptions(); }catch(_){}
  }
  async function sendPay(body){
    try{
      const r = await api("/api/ledger?id=" + Y.id, {method: "POST", body});
      S.rows[S.rows.findIndex(x => x.id === r.item.id)] = r.item;
      $("#lgPayMsg").textContent = "";
      if(r.stage){ S.open[r.item.grp] = true; showNotice(`Стадия изменена на «${r.stage}»`, true); }
      paintPay(); rerender();
      return true;
    }catch(err){ $("#lgPayMsg").textContent = err.message; return false; }
  }
  // Старые долги по машинам, где платежи раньше не записывали: закрыть разом всё купленное до даты
  async function closeOld(){
    const s = (prompt("Закрыть долги по всем машинам, купленным ДО даты (ДД.ММ.ГГГГ):") || "").trim();
    const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if(!m){ if(s) showNotice("Дата нужна в виде 01.11.2026"); return; }
    const before = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    const jobs = [];
    for(const r of S.rows) if(r.bought_at && r.bought_at < before) for(const part of ["lot","ship"]) if(LedgerPay.due(r, part) > 0) jobs.push({id: r.id, part, sum: LedgerPay.due(r, part)});
    if(!jobs.length){ showNotice("До этой даты долгов нет", true); return; }
    const cars = new Set(jobs.map(j => j.id)).size;
    if(!confirm(`Отметить «долга нет» у ${cars} машин на $${money(Math.round(jobs.reduce((a, j) => a + j.sum, 0)))}? Суммы платежей не записываются.`)) return;
    const at = new Date().toLocaleDateString("en-CA");
    let done = 0;
    try{
      for(const j of jobs){
        const r = await api("/api/ledger?id=" + j.id, {method: "POST", body: {action: "pay", payment: {part: j.part, at, settled: true, note: "закрыто разом"}}});
        S.rows[S.rows.findIndex(x => x.id === j.id)] = r.item;
        if(++done % 20 === 0) showNotice(`Закрываю: ${done} из ${jobs.length}…`, true);
      }
      showNotice(`Готово: закрыто у ${cars} машин`, true);
    }catch(err){ showNotice(`Остановилось на ${done} из ${jobs.length}: ${err.message}`); }
    rerender();
  }
  function bindPay(){
    $("#lgOldBtn").addEventListener("click", closeOld);
    const f = $("#lgPayForm");
    $("#lgDebtBtn").addEventListener("click", () => { S.debtors = !S.debtors; S.sel.clear(); render(); });
    $("#lgPayClose").addEventListener("click", closeAll);
    f.addEventListener("change", payOptions);
    f.addEventListener("submit", async ev => {
      ev.preventDefault();
      // защита от лишнего нуля: платёж больше остатка подтверждаем
      const made = LedgerPay.makePayment(Object.fromEntries(new FormData(f).entries()), payRow().delivery_payer, 0).payment;
      const left = made && LedgerPay.due(payRow(), made.part);
      if(made && left !== null && made.usd > left + 1 && !confirm(`Платёж $${money(made.usd)} больше остатка $${money(Math.max(0, left))}. Всё равно внести?`)) return;
      const btn = f.querySelector("[type=submit]"); btn.disabled = true;
      if(await sendPay({action: "pay", payment: Object.fromEntries(new FormData(f).entries())})){ f.elements.amount.value = ""; f.elements.note.value = ""; payOptions(); }
      btn.disabled = false;
    });
    $("#lgPayDlg").addEventListener("click", ev => {
      const settle = ev.target.closest("[data-settle]"), un = ev.target.closest("[data-unpay]");
      if(settle && confirm("Отметить, что долга нет (без записи суммы)?")) sendPay({action: "pay", payment: {part: settle.dataset.settle, at: new Date().toLocaleDateString("en-CA"), settled: true}});
      if(un && confirm("Удалить этот платёж?")) sendPay({action: "unpay", pid: un.dataset.unpay});
    });
  }

  // ── Telegram-бот учёта ──
  async function botDialog(body){
    const box = $("#lgBotBody");
    box.textContent = "Проверяю…";
    if(!$("#lgBotDlg").open) $("#lgBotDlg").showModal();
    try{
      const r = await api("/api/crm-bot?admin=1", body ? {method: "POST", body} : {});
      box.innerHTML = !r.configured
        ? "<p>Бот ещё не настроен:</p><ol><li>В Telegram откройте @BotFather → /newbot, придумайте имя.</li><li>Токен добавьте в Vercel → Settings → Environment Variables, имя <b>CRM_BOT_TOKEN</b>.</li><li>Сделайте Redeploy и откройте это окно снова.</li></ol>"
        : `<p>Бот <b>@${e(r.username)}</b>. Подключённых чатов: <b>${r.chats}</b>.</p>` + (body
          ? `<p><a class="lgBotLink" href="${e(r.link)}" target="_blank" rel="noopener">Открыть бота и нажать Start</a></p><p class="formHintV1">Ссылка личная — не пересылайте: кто по ней зайдёт, увидит долги.</p>`
          : `<button type="button" class="lgPrimary" data-bot="connect">Подключить мой Telegram</button> <button type="button" data-bot="unbind">Отключить все чаты</button>`);
    }catch(err){ box.textContent = err.message; }
  }
  function bindBot(){
    $("#lgBotBtn").addEventListener("click", () => botDialog());
    $("#lgBotClose").addEventListener("click", () => $("#lgBotDlg").close());
    $("#lgBotBody").addEventListener("click", ev => {
      const b = ev.target.closest("[data-bot]"); if(!b) return;
      if(b.dataset.bot === "unbind" && !confirm("Отключить все чаты от бота?")) return;
      botDialog({action: b.dataset.bot});
    });
  }

  // ── Массовые действия ──
  function paintBulk(){
    const box = $("#lgBulk");
    box.hidden = !S.sel.size;
    $("#lgBulkCount").textContent = `Выбрано: ${S.sel.size}`;
    $("#lgBulkSettle").hidden = !isAdmin();
  }
  async function bulk(op, extra){
    const picked = S.rows.filter(r => S.sel.has(r.id));
    if(!picked.length) return;
    const owe = picked.filter(r => LedgerPay.debt(r) > 0), sum = money(Math.round(owe.reduce((a, r) => a + LedgerPay.debt(r), 0)));
    const text = op === "trash" ? `Убрать в корзину машин: ${picked.length}?`
      : op === "settle" ? `Отметить «долгов нет» у ${owe.length} машин на $${sum}? Суммы платежей не записываются.`
      : `Поставить стадию «${extra.stage}» у ${picked.length} машин?` + (extra.stage === "Закрыта" && owe.length ? `\n\nЗа ${owe.length} из них долг $${sum} — он останется в должниках. Если денег ждать не нужно, сначала нажмите «Долгов нет».` : "");
    if(!confirm(text)) return;
    try{
      const r = await api("/api/ledger", {method: "POST", body: {action: "bulk", op, ids: picked.map(x => x.id), ...extra}});
      await load();
      showNotice(`Готово: изменено машин — ${r.changed}`, true);
    }catch(err){ showNotice(err.message); }
  }
  // ── Менеджеры ──
  async function managersDialog(body){
    const box = $("#lgMgrList");
    if(!$("#lgMgrDlg").open){ $("#lgMgrMsg").textContent = ""; $("#lgMgrDlg").showModal(); }
    try{
      const {items} = await api("/api/ledger?managers=1", body ? {method: "POST", body} : {});
      box.innerHTML = items.length ? `<table>${items.map(m => { const cars = S.rows.filter(r => r.owner_id === m.id).length; return `<tr data-id="${m.id}"><td>${e(m.name)}<small>логин: ${e(m.login)} · машин: ${cars}</small></td><td><button type="button" data-m="password">Сменить пароль</button> <button type="button" data-m="remove">Удалить</button></td></tr>`; }).join("")}</table>` : '<p class="formHintV1">Менеджеров пока нет.</p>';
      $("#lgMgrMsg").textContent = "";
      return true;
    }catch(err){ $("#lgMgrMsg").textContent = err.message; return false; }
  }
  function bindManagers(){
    const f = $("#lgMgrForm");
    $("#lgMgrBtn").addEventListener("click", () => managersDialog());
    $("#lgMgrClose").addEventListener("click", () => $("#lgMgrDlg").close());
    f.addEventListener("submit", async ev => {
      ev.preventDefault();
      const body = {action: "add", ...Object.fromEntries(new FormData(f).entries())};
      if(await managersDialog(body)){
        f.reset();
        // пароль потом нигде не посмотреть — показываем один раз, чтобы переслать
        prompt("Скопируйте и отправьте менеджеру:", `${location.origin}/admin/  логин: ${body.login.trim().toLowerCase()}  пароль: ${body.password}`);
      }
    });
    $("#lgMgrList").addEventListener("click", ev => {
      const b = ev.target.closest("[data-m]"); if(!b) return;
      const id = Number(b.closest("tr").dataset.id);
      if(b.dataset.m === "remove"){ if(confirm("Удалить менеджера? Войти он больше не сможет, его машины останутся у вас.")) managersDialog({action: "remove", id}); return; }
      const password = prompt("Новый пароль (не короче 8 знаков):");
      if(password) managersDialog({action: "password", id, password});
    });
  }

  // ── Корзина ──
  async function openTrash(){
    const box = $("#lgTrashBody");
    box.textContent = "Загружаю…";
    if(!$("#lgTrashDlg").open) $("#lgTrashDlg").showModal();
    try{
      const {items} = await api("/api/ledger?trash=1");
      box.innerHTML = items.length ? `<table>${items.map(r => `<tr data-id="${r.id}"><td>${e(r.title)}<small>${e([r.client, r.vin].filter(Boolean).join(" · "))}</small></td><td><button type="button" data-t="restore">Вернуть</button>${isAdmin() ? ' <button type="button" data-t="forever">Удалить навсегда</button>' : ""}</td></tr>`).join("")}</table>` : '<p class="formHintV1">Корзина пуста.</p>';
    }catch(err){ box.textContent = err.message; }
  }
  // ── Переходы с возвратом: таблица → сводка / клиенты → клиент → машина ──
  // Каждый переход пишется и в историю браузера, поэтому «Назад» и свайп на Mac работают так же, как кнопка
  const DIALOGS = {clients: "#lgClientsDlg", card: "#lgCardDlg", car: "#lgPayDlg"};
  const NAV = {stack: [], page: null};
  function go(screen){
    const top = NAV.stack.at(-1);
    if(top && DIALOGS[top.t]) top.scroll = $(DIALOGS[top.t]).scrollTop;
    NAV.stack.push(screen);
    history.pushState({lg: NAV.stack.length}, "");
    showNav();
  }
  const back = () => history.back();
  const closeAll = () => { if(NAV.stack.length) history.go(-NAV.stack.length); };
  function showNav(){
    const top = NAV.stack.at(-1), page = NAV.stack.findLast(x => !DIALOGS[x.t]) || null;
    for(const [t, id] of Object.entries(DIALOGS)) if(top?.t !== t && $(id).open) $(id).close();
    if(page !== NAV.page){
      const was = NAV.page; NAV.page = page;
      S.stats = page?.t === "stats";
      if(page?.t === "find" || was?.t === "find"){
        resetView();
        if(page?.t === "find"){ S.q = page.q; $("#lgSearch").value = page.q; }
      }
      render();
    }
    $("#lgBackBtn").hidden = !page;
    if(!top || !DIALOGS[top.t]) return;
    if(top.t === "clients"){ paintClients(); if(!$("#lgClientsDlg").open) $("#lgClientsDlg").showModal(); }
    else if(top.t === "card") openCard(top.name);
    else openPay(top.id);
    $(DIALOGS[top.t]).scrollTop = top.scroll || 0;
  }
  function bindNav(){
    window.addEventListener("popstate", ev => {
      const depth = Math.min(ev.state?.lg || 0, NAV.stack.length);
      if(depth === NAV.stack.length) return;
      NAV.stack.length = depth; showNav();
    });
    $("#lgBackBtn").addEventListener("click", back);
    for(const id of Object.values(DIALOGS)){
      const dlg = $(id);
      dlg.querySelector(".lgBack").addEventListener("click", back);
      dlg.addEventListener("cancel", ev => { ev.preventDefault(); back(); });   // Esc — на шаг назад
    }
  }

  // ── Клиенты: список, карточка, объединение ──
  function clientList(){
    const map = new Map();
    for(const r of S.rows){
      const key = LedgerPay.nameKey(r.client); if(!key) continue;
      const c = map.get(key) || {name: r.client, cars: [], debt: 0, last: ""};
      c.cars.push(r); c.debt += LedgerPay.debt(r);
      if(String(r.bought_at || "") > c.last) c.last = String(r.bought_at);
      map.set(key, c);
    }
    return [...map.values()].sort((a, b) => b.cars.length - a.cars.length || a.name.localeCompare(b.name, "ru"));
  }
  function paintClients(){
    const q = LedgerView.norm($("#lgClientSearch").value);
    const list = clientList().filter(c => !q || LedgerView.norm([c.name, ...c.cars.map(r => `${r.client_orig || ""} ${r.phone || ""}`)].join(" ")).includes(q));
    $("#lgClientCount").textContent = `Клиентов: ${list.length}`;
    $("#lgClientList").innerHTML = `<table><tr><th>Клиент</th><th>Машин</th><th>Последняя</th><th>Долг</th></tr>${list.slice(0, 200).map(c => `<tr data-name="${e(c.name)}"><td><button type="button">${e(c.name)}</button></td><td>${c.cars.length}</td><td>${dateRu(c.last)}</td><td class="lgNum${c.debt > 0 ? " lgOwes" : ""}">${c.debt > 0 ? "$" + money(Math.round(c.debt)) : "✓"}</td></tr>`).join("")}</table>`;
  }
  function openCard(name){
    const key = LedgerPay.nameKey(name), cars = S.rows.filter(r => LedgerPay.nameKey(r.client) === key);
    const uniq = list => [...new Set(list.filter(Boolean))].join(", ");
    const total = part => money(Math.round(cars.reduce((a, r) => a + Math.max(0, n(LedgerPay.due(r, part))), 0)));
    const add = k => money(Math.round(cars.reduce((a, r) => a + n(r[k]), 0)));
    const dates = cars.map(r => r.bought_at).filter(Boolean).sort();
    const other = uniq(cars.flatMap(r => [r.client, r.client_orig]).filter(x => x !== name));
    $("#lgCardTitle").textContent = name;
    $("#lgCardWho").textContent = [uniq(cars.map(r => r.phone)), uniq(cars.map(r => r.telegram))].filter(Boolean).join(" · ") || "телефон не указан";
    $("#lgCardAlias").textContent = other ? "Также записан как: " + other : "";
    const box = (label, value) => `<div><span>${label}</span><b>${value}</b></div>`;
    $("#lgCardSum").innerHTML = box("Машин", cars.length) + box("Долг за лот", "$" + (total("lot") || 0)) + box("Долг за дорогу", "$" + (total("ship") || 0)) +
      box("Сумма лотов", "$" + (add("lot_price") || 0)) + box("Комиссия", "$" + (add("commission") || 0)) + box("Покупал", dates.length ? `${dateRu(dates[0])} – ${dateRu(dates.at(-1))}` : "—");
    $("#lgCardCars").innerHTML = `<table>${cars.map(r => { const d = LedgerPay.debt(r); return `<tr data-id="${r.id}"><td><button type="button">${e(r.title)}</button></td><td>${e(r.stage || "—")}</td><td>${dateRu(r.bought_at)}</td><td class="lgNum${d > 0 ? " lgOwes" : ""}">${d > 0 ? "$" + money(d) : "✓"}</td></tr>`; }).join("")}</table>`;
    const merge = $("#lgMergeForm");
    merge.hidden = !isAdmin(); merge.reset(); merge.dataset.name = name;
    fillNames(name);
    if(!$("#lgCardDlg").open) $("#lgCardDlg").showModal();
  }
  // подсказки имён — при объединении и при добавлении машины
  function fillNames(skip){
    $("#lgNames").innerHTML = clientList().filter(c => c.name !== skip).map(c => `<option value="${e(c.name)}">`).join("");
  }
  function bindClients(){
    $("#lgClientsBtn").addEventListener("click", () => { $("#lgClientSearch").value = ""; go({t: "clients"}); });
    $("#lgClientsClose").addEventListener("click", closeAll);
    $("#lgClientSearch").addEventListener("input", paintClients);
    $("#lgClientList").addEventListener("click", ev => { const b = ev.target.closest("button"); if(b) go({t: "card", name: b.closest("tr").dataset.name}); });
    $("#lgMergeForm").addEventListener("submit", async ev => {
      ev.preventDefault();
      const f = ev.currentTarget, name = f.dataset.name, typed = f.elements.other.value.trim();
      const other = clientList().find(c => LedgerPay.nameKey(c.name) === LedgerPay.nameKey(typed));
      if(!other){ showNotice("Такого клиента нет — выберите имя из подсказки"); return; }
      if(!confirm(`Это один человек? «${other.name}» (машин: ${other.cars.length}) будет записан как «${name}».`)) return;
      try{
        await api("/api/ledger", {method: "POST", body: {action: "merge", from: [other.name], to: name}});
        await load(); openCard(name);
      }catch(err){ showNotice(err.message); }
    });
  }

  function bindBulk(){
    $("#lgBulkStage").innerHTML = '<option value="">Стадия…</option>' + OPTS.stage.map(o => `<option>${o[0]}</option>`).join("");
    $("#lgBulkStage").addEventListener("change", async ev => { const stage = ev.target.value; if(stage) await bulk("stage", {stage}); ev.target.value = ""; });
    $("#lgBulkSettle").addEventListener("click", () => bulk("settle", {}));
    $("#lgBulkTrash").addEventListener("click", () => bulk("trash", {}));
    $("#lgBulkNone").addEventListener("click", () => { S.sel.clear(); rerender(); });
    $("#lgTrashBtn").addEventListener("click", openTrash);
    $("#lgTrashClose").addEventListener("click", () => $("#lgTrashDlg").close());
    $("#lgTrashBody").addEventListener("click", async ev => {
      const b = ev.target.closest("[data-t]"); if(!b) return;
      const id = b.closest("tr").dataset.id;
      try{
        if(b.dataset.t === "restore"){ await api("/api/ledger?id=" + id, {method: "POST", body: {action: "restore"}}); await load(); }
        else{ if(!confirm("Удалить навсегда вместе с платежами? Вернуть будет нельзя.")) return; await api("/api/ledger?id=" + id + "&forever=1", {method: "DELETE"}); }
        openTrash();
      }catch(err){ showNotice(err.message); }
    });
    $("#lgCardClose").addEventListener("click", closeAll);
    $("#lgCardCars").addEventListener("click", ev => {
      const tr = ev.target.closest("button")?.closest("tr"); if(!tr) return;
      go({t: "car", id: Number(tr.dataset.id)});
    });
  }

  // ── Фильтры, сортировка, сброс ──
  let filterTimer = 0;
  function applyFilter(el){
    const g = el.closest(".lgGroup").dataset.g, k = el.dataset.f, at = el.selectionStart;
    S.filters[k] = el.value; S.open[g] = true; S.sel.clear();
    rerender();
    const next = $(`.lgGroup[data-g="${g}"] [data-f="${k}"]`);
    if(next){ next.focus({preventScroll: true}); if(next.setSelectionRange && at !== null && at !== undefined) next.setSelectionRange(at, at); }
  }
  function resetView(){
    S.q = ""; S.stage = ""; S.warn = false; S.debtors = false; S.sort = null; S.filters = {}; S.sel.clear();
    $("#lgSearch").value = ""; $("#lgStage").value = "";
    render();
  }
  function bindView(){
    $("#lgResetBtn").addEventListener("click", resetView);
    $("#lgTables").addEventListener("input", ev => {
      const el = ev.target.closest("input[data-f]"); if(!el) return;
      clearTimeout(filterTimer); filterTimer = setTimeout(() => { if(el.isConnected) applyFilter(el); }, 300);
    });
    $("#lgTables").addEventListener("change", ev => { const el = ev.target.closest("select[data-f]"); if(el) applyFilter(el); });
    $("#lgStatsBtn").addEventListener("click", () => { S.stats ? back() : go({t: "stats"}); });
    $("#lgStats").addEventListener("change", ev => { if(ev.target.id === "lgPeriod"){ S.period = ev.target.value; paintStats(); } });
    $("#lgStats").addEventListener("click", ev => {
      const bar = ev.target.closest("[data-find]"); if(!bar) return;
      go({t: "find", q: bar.dataset.find});
    });
  }

  // ── Сводка ──
  const MONTHS = ["янв","фев","мар","апр","май","июн","июл","авг","сен","окт","ноя","дек"];
  const PERIODS = [["all","за всё время"], ["year","этот год"], ["prev","прошлый год"], ["12m","последние 12 месяцев"], ["90d","последние 90 дней"]];
  const usd = v => "$" + money(Math.round(v));
  // Полосы одного цвета: подпись, столбик, число; по клику — эти машины в таблице
  function bars(title, list, opts = {}){
    if(!list.length) return "";
    const max = Math.max(...list.map(x => opts.bySum ? x.sum : x.count), 1);
    return `<section class="lgPanel"><h3>${title}</h3>${list.map(x => {
      const value = opts.bySum ? x.sum : x.count, tip = `${x.label}: ${x.count} маш.${x.sum ? ", " + usd(x.sum) : ""}`;
      return `<div class="lgStat"${opts.find ? ` data-find="${e(x.label)}"` : ""} title="${e(tip)}"><span>${e(x.label)}</span><i><b style="width:${Math.max(value / max * 100, value ? 1.5 : 0)}%"></b></i><em>${opts.bySum ? usd(x.sum) : money(x.count)}</em></div>`;
    }).join("")}</section>`;
  }
  function paintStats(){
    const today = new Date().toLocaleDateString("en-CA"), s = LedgerStats.summary(S.rows, S.period, today);
    const tile = (label, value, note) => `<div class="lgTile"><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ""}</div>`;
    const maxM = Math.max(...s.months.map(m => m.count), 1), best = s.months.reduce((a, m) => m.count > (a?.count || 0) ? m : a, null);
    const name = m => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
    const facts = [
      s.makes[0] && `Чаще всего берут <b>${e(s.makes[0].label)}</b>: ${s.makes[0].count} из ${s.count} (${Math.round(s.makes[0].count / s.count * 100)}%).`,
      s.models[0] && `Самая популярная модель: <b>${e(s.models[0].label)}</b>, ${s.models[0].count} шт.`,
      best && `Самый сильный месяц: <b>${name(best.month)}</b>, ${best.count} маш.`,
      s.clients && `Повторные клиенты: <b>${s.repeat}</b> из ${s.clients} (${Math.round(s.repeat / s.clients * 100)}%) брали больше одной машины.`
    ].filter(Boolean);
    $("#lgStats").innerHTML = `
      <div class="lgStatsHead"><select id="lgPeriod" aria-label="Период">${PERIODS.map(([v, t]) => `<option value="${v}"${v === S.period ? " selected" : ""}>${t}</option>`).join("")}</select>
        <span>по дате покупки · долги всегда на сегодня · клик по марке, модели или клиенту покажет эти машины</span></div>
      <div class="lgTiles">
        ${tile("Куплено машин", money(s.count) || 0, "")}
        ${tile("Сумма по лотам", usd(s.sum), `цена указана у ${s.priced}`)}
        ${tile("Средняя цена лота", usd(s.avg), `медиана ${usd(s.median)}`)}
        ${tile("Клиентов", money(s.clients) || 0, `повторных ${s.repeat}`)}
        ${tile("Комиссия", usd(s.commission), `указана у ${s.commissioned}`)}
        ${tile("Долг сейчас", usd(s.debtLot + s.debtShip), `лот ${usd(s.debtLot)} · дорога ${usd(s.debtShip)}`)}
      </div>
      ${facts.length ? `<ul class="lgFacts">${facts.map(f => `<li>${f}</li>`).join("")}</ul>` : ""}
      <section class="lgPanel"><h3>Покупки по месяцам, машин</h3>
        <div class="lgColumns">${s.months.map(m => `<div title="${name(m.month)}: ${m.count} маш., ${usd(m.sum)}"><em>${m.count || ""}</em><b style="height:${m.count / maxM * 120}px"></b><span>${MONTHS[Number(m.month.slice(5)) - 1]}<br>${m.month.slice(2, 4)}</span></div>`).join("") || '<p class="formHintV1">Нет покупок за этот период.</p>'}</div></section>
      <section class="lgPanel"><h3>По годам</h3><table class="lgYears"><tr><th>Год</th><th>Машин</th><th>Сумма лотов</th><th>Средний лот</th><th>Клиентов</th><th>Комиссия</th></tr>
        ${s.years.map(y => `<tr><td>${y.year}</td><td>${y.count}</td><td>${usd(y.sum)}</td><td>${usd(y.avg)}</td><td>${y.clients}</td><td>${usd(y.commission)}</td></tr>`).join("")}</table></section>
      <div class="lgPanels">
        ${bars("Марки", s.makes, {find: true})}${bars("Модели", s.models, {find: true})}
        ${bars("Цена лота", s.prices)}${bars("Год выпуска", s.carYears)}
        ${bars("Лучшие клиенты, машин", s.topClients, {find: true})}${bars("Кто должен сейчас, $", s.debtors, {bySum: true, find: true})}
        ${bars("Откуда отправка", s.shipFrom)}${bars("Аукцион", s.auctions)}
        ${bars("Перевозчик", s.carriers)}${bars("Кто платит доставку", s.payers)}
        ${bars("Страна доставки", s.countries)}${bars("Незакрытые по стадиям", s.stages)}
        ${bars("Ответственный", s.managers)}
      </div>`;
  }

  let bound = false;
  function bind(){
    if(bound) return; bound = true;
    bindAdd();
    bindPay();
    bindBot();
    bindBulk();
    bindManagers();
    bindView();
    bindClients();
    bindNav();
    $("#lgStage").innerHTML = '<option value="">Все стадии</option>' + OPTS.stage.map(o => `<option>${o[0]}</option>`).join("");
    $("#lgSearch").addEventListener("input", ev => { S.q = ev.target.value; S.sel.clear(); render(); });
    $("#lgStage").addEventListener("change", ev => { S.stage = ev.target.value; S.sel.clear(); render(); });
    $("#lgCost").addEventListener("change", ev => { S.cost = ev.target.checked; rerender(); });
    $("#lgWarnBtn").addEventListener("click", () => { S.warn = !S.warn; S.sel.clear(); render(); });
    $("#lgCsv").addEventListener("click", exportCsv);
    $("#lgImport").addEventListener("change", ev => { const f = ev.target.files[0]; ev.target.value = ""; if(f) importFile(f); });
    $("#lgTables").addEventListener("click", async ev => {
      const group = ev.target.closest(".lgGroup"); if(!group) return;
      const g = group.dataset.g;
      if(ev.target.closest(".lgToggle")){ S.open[g] = !S.open[g]; rerender(); return; }
      if(ev.target.closest(".lgAdd")){ openManual(g); return; }
      if(ev.target.closest(".lgMore")){ S.limit[g] += PAGE * 2; rerender(); return; }
      const del = ev.target.closest(".lgDel");
      if(del){
        const id = Number(del.closest("tr").dataset.id), row = S.rows.find(r => r.id === id);
        if(!confirm(`Убрать «${row.title}» в корзину?`)) return;
        try{ await api("/api/ledger?id=" + id, {method: "DELETE"}); S.rows = S.rows.filter(r => r.id !== id); S.sel.delete(id); rerender(); showNotice("В корзине — можно вернуть", true); }
        catch(err){ showNotice(err.message); }
        return;
      }
      if(ev.target.closest(".lgSel")){
        const id = Number(ev.target.closest("tr").dataset.id);
        ev.target.checked ? S.sel.add(id) : S.sel.delete(id); paintBulk(); return;
      }
      if(ev.target.closest(".lgSelAll")){
        group.querySelectorAll(".lgSel").forEach(box => { box.checked = ev.target.checked; const id = Number(box.closest("tr").dataset.id); ev.target.checked ? S.sel.add(id) : S.sel.delete(id); });
        paintBulk(); return;
      }
      if(ev.target.closest(".lgCard")){ go({t: "card", name: S.rows.find(r => r.id === Number(ev.target.closest("tr").dataset.id)).client}); return; }
      if(ev.target.closest(".lgEdited")){ go({t: "car", id: Number(ev.target.closest("tr").dataset.id)}); return; }
      const head = ev.target.closest("[data-sort]");
      if(head){
        const k = head.dataset.sort;   // по возрастанию → по убыванию → как было
        S.sort = !S.sort || S.sort.k !== k ? {k, dir: 1} : S.sort.dir > 0 ? {k, dir: -1} : null;
        rerender(); return;
      }
      const due = ev.target.closest("[data-pay]");
      if(due){ go({t: "car", id: Number(due.parentElement.dataset.id)}); return; }
      const td = ev.target.closest("[data-k]");
      if(td) edit(td);
    });
  }

  async function load(){
    bind();
    const r = await api("/api/ledger");
    S.rows = r.items || [];
    S.role = r.role || "manager"; S.sel.clear();
    if(!isAdmin()){ S.cost = false; S.stats = false; }
    render();
  }
  window.loadLedger = load;

  // Кнопка «В учёт» на странице лота открывает /admin/?add=VIN — после входа сразу показываем форму
  const addQ = new URLSearchParams(location.search).get("add");
  if(addQ){
    const app = $("#appScreen");
    const go = () => {
      if(app.hidden) return false;
      history.replaceState(null, "", location.pathname);
      const tab = $('.tabs [data-view="ledger"]'); if(tab) tab.click();
      bind(); openAdd(addQ);
      return true;
    };
    if(!go()){ const o = new MutationObserver(() => { if(go()) o.disconnect(); }); o.observe(app, {attributes: true, attributeFilter: ["hidden"]}); }
  }
})();
