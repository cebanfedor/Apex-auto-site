// Hero главной: виджет «Быстрый поиск авто» (карусель убрана 06.11.2026). Лёгкий отдельный файл: главная
// намеренно не грузит тяжёлый auctions.js — марки/модели/поколения тянутся тем же
// action=manufacturers|models|generations API, что и каталог, но лениво и с кэшем в памяти.
(function(){
  "use strict";
  const L = window.i18nT || (s => s);
  const $ = sel => document.querySelector(sel);

  /* ================= Виджет «Быстрый поиск авто» ================= */
  function initSearch(){
    const card = $(".heroSearchCardV1");
    const makeBtn = $("#heroSearchMakeBtn"), makePanel = $("#heroSearchMakePanel"),
      makeSearch = $("#heroSearchMakeSearch"), makeList = $("#heroSearchMakeList"),
      modelBtn = $("#heroSearchModelBtn"), modelPanel = $("#heroSearchModelPanel"),
      modelSearch = $("#heroSearchModelSearch"), modelList = $("#heroSearchModelList"),
      yearFromBtn = $("#heroSearchYearFromBtn"), yearFromPanel = $("#heroSearchYearFromPanel"), yearFromList = $("#heroSearchYearFromList"),
      yearToBtn = $("#heroSearchYearToBtn"), yearToPanel = $("#heroSearchYearToPanel"), yearToList = $("#heroSearchYearToList"),
      vinInp = $("#heroSearchVin"), archiveChk = $("#heroSearchArchive"),
      btn = $("#heroSearchBtn"), countEl = $("#heroSearchCount");
    if(!makeBtn || !btn) return;

    // Года — те же границы, что у полей yearFrom/yearTo в фильтрах каталога (1980..текущий+1).
    // 29.09.2026 (Федор: «выпадашка по году не выходит за пределы блока») — были нативные <select>:
    // браузер рисует их выпадающий список как системный попап поверх всего экрана, а не как свою
    // стилизованную панель внутри карточки (в отличие от марки/модели). Тот же createPicker, что и
    // у них — список просто статичный (без похода в сеть), без строки поиска.
    const yearItems = [];
    { const curYear = new Date().getFullYear() + 1; for(let y = curYear; y >= 1980; y--) yearItems.push({id:y, name:String(y)}); }

    const cache = {models:{}};
    const state = {makeId:"", makeName:"", modelId:"", modelName:"", yearFrom:"", yearTo:""};
    let countToken = 0, firstCount = true;

    function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

    async function ensureModels(makeId){
      if(cache.models[makeId]) return cache.models[makeId];
      try{
        const r = await fetch("/api/auctions?action=models&manufacturer_id=" + encodeURIComponent(makeId)).then(x => x.json());
        cache.models[makeId] = Array.isArray(r.items) ? r.items : [];
      }catch(e){ cache.models[makeId] = []; }
      return cache.models[makeId];
    }

    // Свой выпадающий список (поиск + логотипы + счётчики, как «Марка/Модель» на /auctions) —
    // нативный <select> не перерисовывает уже открытый список при догрузке option'ов асинхронно,
    // человек видел пустой список пока марки ещё летели по сети (action=manufacturers).
    const pickers = [];
    function closeAllPanels(except){ pickers.forEach(p => { if(p !== except) p.close(); }); }
    function createPicker({btn, panel, search, list, getItems, onPick, emptyMsg, qtyOf, visible}){
      let items = [], loaded = false, loading = null;
      function rowHtml(it){
        const logo = it.image ? `<img class="msLogoV1" src="${escapeHtml(it.image)}" alt="" loading="lazy">` : "";
        const q = qtyOf ? qtyOf(it) : null;
        const qty = q ? `<i>${Number(q).toLocaleString("ru-RU")}</i>` : "";
        return `<button type="button" class="msRowV1" data-id="${escapeHtml(String(it.id))}">${logo}<span class="msNameV1">${escapeHtml(it.name)}</span>${qty}</button>`;
      }
      function render(filter){
        const f = (filter || "").trim().toLowerCase();
        const base = visible ? items.filter(visible) : items;
        const shown = f ? base.filter(it => it.name.toLowerCase().includes(f)) : base;
        list.innerHTML = shown.length ? shown.map(rowHtml).join("")
          : `<div class="heroSearchPanelEmptyV1">${escapeHtml(L(items.length ? "Ничего не найдено" : (emptyMsg || "Загрузка…")))}</div>`;
      }
      async function open(){
        closeAllPanels(pub);
        panel.hidden = false;
        btn.setAttribute("aria-expanded", "true");
        if(card) card.classList.add("heroSearchPanelOpenV1");
        if(search) search.value = "";
        render("");
        if(!loaded){
          if(!loading) loading = getItems().then(r => { items = r || []; loaded = true; });
          await loading;
          render("");
        }
        if(search) search.focus();
      }
      function close(){ panel.hidden = true; btn.setAttribute("aria-expanded", "false"); }
      btn.addEventListener("click", () => { if(btn.disabled) return; panel.hidden ? open() : close(); });
      if(search) search.addEventListener("input", () => render(search.value));
      list.addEventListener("click", e => {
        const row = e.target.closest(".msRowV1");
        if(!row) return;
        const it = items.find(x => String(x.id) === row.dataset.id);
        if(it) onPick(it);
        close();
      });
      const pub = {close, reset(){ items = []; loaded = false; loading = null; }};
      pickers.push(pub);
      return pub;
    }
    document.addEventListener("click", e => {
      if(e.target.closest(".heroSearchPickV1")) return;
      closeAllPanels();
      if(card) card.classList.remove("heroSearchPanelOpenV1");
    });
    document.addEventListener("keydown", e => { if(e.key === "Escape"){ closeAllPanels(); if(card) card.classList.remove("heroSearchPanelOpenV1"); } });

    // 14.12.2026: числа в списках марок/моделей — из ночного снимка НАШЕЙ базы (action=heromakes, считает pg_cron раз в сутки), чтобы совпадали
    // с числом лотов на кнопке (справочник провайдера давал «Eagle 9» при 3 активных лотах). Нет снимка / включён «Архив» — без чисел.
    let heroCounts = null;
    fetch("/api/auctions?action=heromakes").then(x => x.json()).then(r => { if(r && r.ok && r.makes) heroCounts = r; }).catch(() => {});
    const countsOn = () => !!heroCounts && !(archiveChk && archiveChk.checked);
    const makeQty = it => countsOn() ? (Number(heroCounts.makes[it.id]) || 0) : null;
    const modelQty = it => countsOn() ? (Number(heroCounts.models[it.id]) || 0) : null;
    const hideEmpty = qf => it => { if(!countsOn()) return true; return qf(it) > 0; };

    const modelPicker = createPicker({
      btn: modelBtn, panel: modelPanel, search: modelSearch, list: modelList,
      getItems: () => ensureModels(state.makeId),
      qtyOf: modelQty, visible: hideEmpty(modelQty),
      onPick(it){
        state.modelId = String(it.id); state.modelName = it.name;
        modelBtn.querySelector("span").textContent = it.name;
        modelBtn.classList.add("hasValV1");
        scheduleCount();
      }
    });
    createPicker({
      btn: makeBtn, panel: makePanel, search: makeSearch, list: makeList,
      qtyOf: makeQty, visible: hideEmpty(makeQty),
      getItems: () => fetch("/api/auctions?action=manufacturers").then(x => x.json()).then(r => Array.isArray(r.items) ? r.items : []).catch(() => []),
      onPick(it){
        state.makeId = String(it.id); state.makeName = it.name;
        makeBtn.querySelector("span").textContent = it.name;
        makeBtn.classList.add("hasValV1");
        state.modelId = ""; state.modelName = "";
        modelBtn.querySelector("span").textContent = L("Выбрать модель");
        modelBtn.classList.remove("hasValV1");
        modelBtn.disabled = false;
        modelPicker.reset();
        scheduleCount();
      }
    });

    if(yearFromBtn && yearToBtn){
      createPicker({
        btn: yearFromBtn, panel: yearFromPanel, list: yearFromList,
        getItems: () => Promise.resolve(yearItems),
        onPick(it){
          state.yearFrom = String(it.id);
          yearFromBtn.querySelector("span").textContent = it.name;
          yearFromBtn.classList.add("hasValV1");
          scheduleCount();
        }
      });
      createPicker({
        btn: yearToBtn, panel: yearToPanel, list: yearToList,
        getItems: () => Promise.resolve(yearItems),
        onPick(it){
          state.yearTo = String(it.id);
          yearToBtn.querySelector("span").textContent = it.name;
          yearToBtn.classList.add("hasValV1");
          scheduleCount();
        }
      });
    }

    archiveChk.addEventListener("change", scheduleCount);

    function buildParams(){
      const p = new URLSearchParams();
      if(state.makeId) p.set("make", state.makeId);
      if(state.modelId) p.set("model", state.modelId);
      if(state.yearFrom) p.set("yearFrom", state.yearFrom);
      if(state.yearTo) p.set("yearTo", state.yearTo);
      p.set("tab", archiveChk.checked ? "archived" : "all");
      p.set("auction", "all");
      return p;
    }
    function fmtLots(n){
      const num = n.toLocaleString("ru-RU");
      const lang = window.APEX_LANG || "ru";
      if(lang !== "ru") return num + " " + L("лотов");
      const n10 = n % 10, n100 = n % 100;
      let word = "лотов";
      if(n100 < 11 || n100 > 14){
        if(n10 === 1) word = "лот"; else if(n10 >= 2 && n10 <= 4) word = "лота";
      }
      return num + " " + word;
    }
    let countTimer = null, liveRetry = 0;
    function scheduleCount(){
      clearTimeout(countTimer);
      countTimer = setTimeout(refreshCount, 300);
    }
    async function refreshCount(){
      const p = buildParams();
      p.set("per_page", "1");
      p.set("action", "search");
      const my = ++countToken;
      try{
        const r = await fetch("/api/auctions?" + p.toString()).then(x => x.json());
        if(my !== countToken) return;
        // 22.12.2026: ответ не из нашей базы (живой фолбэк фида, когда база занята) — его «всего» это весь фид провайдера (≈1 млн, с Кореей),
        // на кнопке «Показать 1 055 561 лот» выглядело как наш каталог. Не показываем: пробуем ещё раз, пока — прежнее число или «…».
        if(r && r.ok && r._source !== "db"){
          if(liveRetry++ < 3) setTimeout(refreshCount, 2500);
          try{ const c = Number(localStorage.getItem("apexHeroCountV1")); if(c > 0 && !state.makeId && !state.modelId && !state.yearFrom && !state.yearTo) countEl.textContent = fmtLots(c); else countEl.textContent = "…"; }catch(e){ countEl.textContent = "…"; }
          return;
        }
        liveRetry = 0;
        // 17.12.2026: с фильтром по марке/модели сервер сначала отдаёт предварительное число (totalApprox:"pending" — «2» вместо 173).
        // Показываем «…» и фоном просим точное (exactCount=1), как это делает каталог (refineTotal).
        if(r && r.ok && r.totalApprox){
          countEl.textContent = "…";
          p.set("exactCount", "1");
          const r2 = await fetch("/api/auctions?" + p.toString()).then(x => x.json()).catch(() => null);
          if(my !== countToken) return;
          const n2 = r2 && r2.ok ? Number(r2.total) || 0 : 0;
          countEl.textContent = n2 > 0 ? (r2.totalApprox === true ? n2.toLocaleString("ru-RU") + "+ " + fmtLots(n2).replace(/^[\d\s\u00a0]+/, "") : fmtLots(n2)) : "—";
          return;
        }
        countEl.textContent = r && r.ok ? fmtLots(Number(r.total) || 0) : "—";
        // первый расчёт — без фильтров: запоминаем, чтобы при следующем заходе число было на кнопке сразу, а не «…»
        if(firstCount){ firstCount = false; try{ if(r && r.ok && Number(r.total) > 0) localStorage.setItem("apexHeroCountV1", String(Number(r.total))); }catch(e){} }
      }catch(e){ if(my === countToken) countEl.textContent = "—"; }
    }
    // 29.09.2026: словарь RO/EN (i18n-dict.js, ~250 КБ) грузится параллельно с разбором
    // страницы (см. i18n.js ensureDict) — если запустить refreshCount() (L("лотов") внутри
    // fmtLots) ДО того, как словарь пришёл, перевод молча не находится и остаётся «лотов» на
    // RO/EN навсегда (fmtLots вызывается один раз, повторно текст никто не переводит). Тот же
    // класс гонки, что уже чинили в auctions.js (renderDetailI18nSafe) — здесь просто ждём
    // словарь перед первым вызовом; все ПОСЛЕДУЮЩИЕ вызовы (смена марки/модели) идут уже после.
    const lang = window.APEX_LANG || "ru";
    const showCached = () => { try{ const c = Number(localStorage.getItem("apexHeroCountV1")); if(c > 0 && countEl.textContent.trim() === "…") countEl.textContent = fmtLots(c); }catch(e){} };
    // смена языка на месте (i18n.js doSwitch → apex-dict-ready): число на кнопке пересобираем на новом языке («83 332 лота» → «83 332 lots»)
    document.addEventListener("apex-dict-ready", () => { try{ const c = Number(String(countEl.textContent).replace(/\D/g, "")); if(c > 0) countEl.textContent = fmtLots(c); }catch(e){} });
    if(lang !== "ru" && window.__apexEnsureDict) window.__apexEnsureDict(() => { showCached(); refreshCount(); });
    else { showCached(); refreshCount(); }

    // Тот же роутер VIN/номер лота/название, что и умный поиск на /auctions (parseSmartSearch) —
    // полный keyword-парсер (марка/повреждение/штат/цена) туда специально не тащим: главная
    // намеренно не грузит тяжёлый auctions.js (см. шапку файла), а router — 5 строк.
    // 30.09.2026 (Федор: «верни сюда поиск по VIN, лоту, названию — как умный поиск с /auctions»).
    function parseSmartSearch(raw){
      const value = String(raw || "").trim();
      if(!value) return {};
      const compact = value.replace(/[^A-Za-z0-9]/g, "");
      if(compact.length >= 11 && /[A-Za-z]/.test(compact) && /\d/.test(compact) && !/\s/.test(value)) return {vin:compact};
      if(/^\d{6,10}$/.test(compact) && /^[\d\s-]+$/.test(value)) return {lot:compact};
      return {name:value};
    }
    btn.addEventListener("click", () => {
      const raw = vinInp ? (vinInp.value || "").trim() : "";
      const p = buildParams();
      if(raw){
        const s = parseSmartSearch(raw);
        if(s.vin) p.set("vin", s.vin);
        else if(s.lot) p.set("q", s.lot);
        else if(s.name) p.set("name", s.name);
      }
      location.href = "/auctions?" + p.toString();
    });
    if(vinInp) vinInp.addEventListener("keydown", e => { if(e.key === "Enter") btn.click(); });
  }

  function boot(){ initSearch(); }
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
