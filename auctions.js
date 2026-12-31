(function(){
  const $ = selector => document.querySelector(selector);
  function debounce(fn, ms){
    let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }
  // Некритичную догрузку (счётчики вкладок, прогнозы ставок — до 16 XHR)
  // откладываем на простой браузера, чтобы не конкурировать с первым экраном.
  const idle = fn => (window.requestIdleCallback
    ? requestIdleCallback(fn, {timeout:1500}) : setTimeout(fn, 250));
  // Discovery mode: fresh open with no URL params → default to run-and-drive + insurance shuffle
  let discoveryMode = !location.search.length;
  const INS_RE = /insurance|geico|progressive|allstate|usaa|state.?farm|farmers|nationwide|liberty.?mutual|travelers|erie|metlife|kemper|csaa/i;
  function exitDiscovery(){ discoveryMode = false; }
  const state = {
    auction:"all",
    tab:"all",
    page:1,
    perPage:100,
    displayPage:1,
    displayPageSize:30,
    filteredCount:0,
    total:0,
    hasMore:false,
    loading:false,
    items:[],
    selectedLot:null
  };

  function escapeHtml(value){
    return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  }

  // Title-case for lowercase English API values ("rogersville, missouri" → "Rogersville, Missouri",
  // "nj"→"NJ"). Preserves already-uppercase tokens (AWD, V6). Not for Russian text.
  function tc(text){
    if(text == null || text === "") return text;
    return String(text).replace(/[A-Za-z0-9]+/g, w => {
      if(w === w.toUpperCase()) return w;
      if(/^[a-z]{2}$/.test(w)) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    });
  }
  function upAbbr(text){ // short drive/trans codes: rwd→RWD, at→AT
    const t = String(text || "").trim();
    return t && t.length <= 4 ? t.toUpperCase() : tc(t);
  }
  function cleanEngine(raw){
    const s = String(raw || "");
    const displ = s.match(/\b(\d+\.\d+)/);
    const turbo = /\bturbo\b/i.test(s) ? "Turbo" : "";
    const sc    = /supercharg/i.test(s)  ? "SC"    : "";
    return [displ ? displ[1] : "", turbo || sc].filter(Boolean).join(" ");
  }
  function cleanTrans(raw){
    const s = String(raw || "").toLowerCase();
    if(!s) return "";
    if(/cvt/.test(s)) return "CVT";
    if(/auto|^at$/.test(s)) return "AT";
    if(/manual|^mt$/.test(s)) return "MT";
    return upAbbr(raw);
  }

  function money(value){
    const number = Number(value || 0);
    return number ? `$${Math.round(number).toLocaleString("en-US")}` : "—";
  }
  // Округление цены рынка до $500 (вверх): $2 083 → $2 500, $5 314 → $5 500.
  function round500(value){ return Math.ceil((Number(value) || 0) / 500) * 500; }
  function money500(value){ return money(round500(value)); }
  // Канадские лоты: оценка/ремонт у Copart CA — в CAD, как и ставка. Показываем CAD + ≈USD.
  let _caLotFlag = false;
  function caMoney(v){
    if(!_caLotFlag) return money(v);
    const rate = (typeof liveRates !== "undefined" && liveRates.cadUsd) || 0.7325;
    return `${moneyCad(v)} ≈ ${money(Math.round(v * rate))}`;
  }

  // Ставки канадских аукционов — в канадских долларах
  function moneyCad(value){
    const number = Number(value || 0);
    return number ? `${Math.round(number).toLocaleString("en-US")} CAD` : "—";
  }

  // ---- Русские значения enum-полей API (повреждения, топливо, цвет, кузов) ----
  const RU_DAMAGE = {
    "front end":"Спереди","rear end":"Сзади","left front":"Слева спереди","right front":"Справа спереди",
    "left rear":"Слева сзади","right rear":"Справа сзади","left side":"Левая сторона","right side":"Правая сторона",
    "side":"Сбоку","all over":"По всему кузову","top/roof":"Крыша","roof":"Крыша",
    "undercarriage":"Днище / подвеска","mechanical":"Механическое","engine damage":"Двигатель",
    "transmission":"Трансмиссия","electrical":"Электрика","interior":"Салон",
    "minor dent/scratches":"Мелкие вмятины / царапины","minor dents/scratches":"Мелкие вмятины / царапины",
    "normal wear":"Естественный износ","wear and tear":"Естественный износ",
    "hail":"Град","water/flood":"Затопление","flood":"Затопление","water":"Затопление",
    "burn":"Огонь","burn - engine":"Огонь · двигатель","burn - interior":"Огонь · салон",
    "rollover":"Переворот","vandalism":"Вандализм","theft":"После угона","stripped":"Разукомплектован",
    "frame damage":"Повреждение рамы","suspension":"Подвеска","biohazard/chemical":"Био / химия",
    "bio chemical":"Био / химия","biohazard chemical":"Био / химия",
    "partial repair":"Частичный ремонт","repossession":"Изъятие (repo)","storm damage":"Шторм",
    "rejected repair":"Отказ от ремонта","missing/altered vin":"Проблема с VIN","replaced vin":"Заменён VIN",
    "unknown":"Не указано","none":"Без повреждений",
    "front":"Спереди","rear":"Сзади","left":"Слева","right":"Справа",
    "normal wear & tear":"Естественный износ","normal wear and tear":"Естественный износ",
    "wear & tear":"Естественный износ","strip":"Разукомплектован","stripping":"Разукомплектован",
    "top":"Крыша","top roof":"Крыша","water flood":"Затопление","fresh water":"Затопление",
    "salt water":"Затопление (солёная вода)","total burn":"Полностью сгорел","burn engine":"Огонь · двигатель",
    "burn interior":"Огонь · салон","cargo":"Грузовой отсек","chemical":"Химическое",
    "front & rear":"Спереди и сзади","left & right":"Обе стороны","damage history":"Была бита ранее",
    "mechanical damage":"Механическое","engine burn":"Огонь · двигатель","undercarriage damage":"Днище / подвеска"
  };
  const RU_FUEL = {
    gasoline:"Бензин",gas:"Бензин",petrol:"Бензин",diesel:"Дизель",hybrid:"Гибрид",
    "plug-in hybrid":"Plug-in гибрид","hybrid electric":"Гибрид",phev:"Plug-in гибрид",
    electric:"Электро",flexible:"Флекс (бензин/этанол)","flexible fuel":"Флекс (бензин/этанол)",
    flex:"Флекс (бензин/этанол)",cng:"Газ (CNG)",lpg:"Газ (LPG)",hydrogen:"Водород",other:"Другое"
  };
  const RU_COLOR = {
    white:"Белый",black:"Чёрный",silver:"Серебристый",gray:"Серый",grey:"Серый",blue:"Синий",
    red:"Красный",green:"Зелёный",brown:"Коричневый",beige:"Бежевый",tan:"Бежевый",gold:"Золотистый",
    orange:"Оранжевый",yellow:"Жёлтый",purple:"Фиолетовый",burgundy:"Бордовый",maroon:"Бордовый",
    charcoal:"Графитовый",cream:"Кремовый",turquoise:"Бирюзовый",teal:"Бирюзовый",pink:"Розовый",
    "two tone":"Двухцветный","two-tone":"Двухцветный"
  };
  const RU_BODY = {
    sedan:"Седан",suv:"Внедорожник","sport utility vehicle":"Внедорожник",crossover:"Кроссовер",
    coupe:"Купе",convertible:"Кабриолет",hatchback:"Хэтчбек",wagon:"Универсал",liftback:"Лифтбек",
    fastback:"Фастбек",roadster:"Родстер",pickup:"Пикап","pickup truck":"Пикап",van:"Бус",
    minivan:"Минивэн","cargo van":"Грузовой бус",truck:"Грузовик",motorcycle:"Мотоцикл",
    atv:"Квадроцикл",watercraft:"Водный транспорт","jet sky":"Гидроцикл",boat:"Лодка / катер",bus:"Автобус",limousine:"Лимузин","chassis cab":"Шасси-кабина"
  };
  function ruEnum(map, raw){
    if(raw == null || raw === "") return raw;
    const k = String(raw).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    return map[k] || map[k.replace(/ /g, "-")] || tc(raw);
  }
  // ---- Документы: сырую строку API («Nm - Cert Of Title-Salvage») приводим
  // к виду «вердикт + NM · Salvage». Для Молдовы плохих документов нет:
  // Bill of Sale / ACQ / Parts Only / Junk / COD оформляются, но требуют
  // переделки (~30–40 дней) — без неё авто нельзя экспортировать.
  const DOC_TYPES = [
    [/certificate of destruction|cert of destruction|\bcod\b|destruction/, "Certificate of Destruction", "rework"],
    [/non.?repair/, "Non-Repairable", "rework"],
    [/junk|parts only|dismantl/, "Junk / Parts Only", "rework"],
    [/bill of sale/, "Bill of Sale", "rework"],
    [/\bacq\b|acquisition/, "ACQ (Bill of Sale)", "rework"],
    [/reconstructed|r=reconstr/, "Reconstructed", "good"],
    [/rebuil/, "Rebuilt", "good"],
    [/salvage histor|salv histor/, "Salvage History", "good"],
    [/salvage|\bsalv\b/, "Salvage", "good"],
    [/clean|clear/, "Clean", "good"],
    [/^cert(ificate)?\s+of\s+title/, "Cert Title", "good"]
  ];
  // Штат в скобках у IAAI: «Certificate Of Title (Nebraska)», «Salvage (Idaho)» → NE / ID (у Copart — префикс «NE - …»)
  const US_STATE_CODES = {alabama:"AL",alaska:"AK",arizona:"AZ",arkansas:"AR",california:"CA",colorado:"CO",connecticut:"CT",delaware:"DE","district of columbia":"DC",florida:"FL",georgia:"GA",hawaii:"HI",idaho:"ID",illinois:"IL",indiana:"IN",iowa:"IA",kansas:"KS",kentucky:"KY",louisiana:"LA",maine:"ME",maryland:"MD",massachusetts:"MA",michigan:"MI",minnesota:"MN",mississippi:"MS",missouri:"MO",montana:"MT",nebraska:"NE",nevada:"NV","new hampshire":"NH","new jersey":"NJ","new mexico":"NM","new york":"NY","north carolina":"NC","north dakota":"ND",ohio:"OH",oklahoma:"OK",oregon:"OR",pennsylvania:"PA","rhode island":"RI","south carolina":"SC","south dakota":"SD",tennessee:"TN",texas:"TX",utah:"UT",vermont:"VT",virginia:"VA",washington:"WA","west virginia":"WV",wisconsin:"WI",wyoming:"WY",
    ontario:"ON",quebec:"QC","british columbia":"BC",alberta:"AB",manitoba:"MB",saskatchewan:"SK","nova scotia":"NS","new brunswick":"NB"};
  function parseDocTitle(raw){
    let s = String(raw || "").trim();
    if(!s) return null;
    let state = "";
    const pm = s.match(/\s*\(([A-Za-z .]+)\)\s*$/);
    if(pm){
      const nm = pm[1].toLowerCase().trim();
      if(US_STATE_CODES[nm]){ state = US_STATE_CODES[nm]; s = s.slice(0, pm.index).trim(); }
      else if(/^[a-z]{2}$/.test(nm)){ state = nm.toUpperCase(); s = s.slice(0, pm.index).trim(); }
    }
    const m = s.match(/^\s*([A-Za-z]{2})\s*[-–·•]\s*(.*)$/);
    if(m && !state) state = m[1].toUpperCase();
    const rest = (m ? m[2] : s).toLowerCase();
    for(const [re, label, tone] of DOC_TYPES){
      if(re.test(rest)) return {state, label, tone};
    }
    return {state, label:tc(m ? m[2] : s), tone:"neutral"};
  }
  function docShort(raw){
    const d = parseDocTitle(raw);
    if(!d) return "";
    return d.state ? `${d.state} · ${d.label}` : d.label;
  }

  // "Front End / Right Rear" → каждая часть переводится отдельно;
  // цельные ключи с "/" (Minor Dent/Scratches) ловятся до разбиения
  function ruDamage(raw, lang){
    if(raw == null || raw === "") return raw;
    const whole = String(raw).toLowerCase().replace(/\s+/g, " ").trim();
    // Каждую часть переводим отдельно: составная строка «Сбоку / Повреждение рамы» в словарях
    // RO/EN не находилась и оставалась русской.
    if(RU_DAMAGE[whole]) return L(RU_DAMAGE[whole], lang);
    return String(raw).split("/").map(p => L(ruEnum(RU_DAMAGE, p), lang)).join(" / ");
  }

  function dateText(value){
    if(!value) return "—";
    const date = new Date(value);
    if(Number.isNaN(date.getTime())) return String(value).slice(0, 16);
    return date.toLocaleDateString("ru-RU");
  }

  // ---- Favorites (localStorage) ----
  const FAV_KEY = "apexFavsV1";
  function favLoad(){ try{ return JSON.parse(localStorage.getItem(FAV_KEY) || "{}") || {}; }catch(e){ return {}; } }
  function favSave(map){ try{ localStorage.setItem(FAV_KEY, JSON.stringify(map)); }catch(e){} }
  function favHas(id){ return id != null && !!favLoad()[id]; }
  function favCompact(lot){
    const keep = ["id","auction","title","year","make","model","vin","lot","url","location","auctionDate","currentBid","finalBid","buyNow","odometer","odometerText","primaryDamage","secondaryDamage","damage","document","engine","drive","transmission","fuel","condition","seller","sellerType","horsePower","generationName","keys","estimatedRetailValue","repairCost","airbags","photoCount","image","images","lotStatus","statusId","statusName","saleStatus","saleStatusKey","timed","priceHistory","sellerReserve","sellerReserveAt","timedStartBid"];
    const o = {}; keep.forEach(k => { if(lot[k] !== undefined) o[k] = lot[k]; }); return o;
  }
  function track(ev){ try{ if(window.apexTrack) window.apexTrack(ev); }catch(e){} }
  const TG_USER = "fedukusa", WA_PHONE = "37368832032";
  const TG_ICO = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M21.4 3.6 2.9 10.8c-1.1.4-1.1 1.1-.2 1.4l4.7 1.5 1.8 5.6c.2.6.4.8.8.8.5 0 .7-.2 1-.5l2.3-2.3 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.2-.5-1.8-1.4-1.4zM8.3 13.1l9.1-5.7c.4-.3.8-.1.5.2l-7.5 6.8-.3 3.2-1.8-4.5z"/></svg>';
  const WA_ICO = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21"/><path d="M9 10a5 5 0 0 0 5 5l1.2-1.2-2-1-1 .7a3.5 3.5 0 0 1-1.7-1.7l.7-1-1-2z" fill="currentColor" stroke="none"/></svg>';
  // «Пользовались калькулятором» — один раз за визит страницы, не на каждое нажатие клавиши
  // (data-calc-input висит на ставке/объёме/годе и т.п., ввод суммы даёт events на каждую цифру).
  let calcUseTracked = false;
  function trackCalcUse(){ if(calcUseTracked) return; calcUseTracked = true; track("calc_use"); }
  function favToggle(lot){
    if(!lot || lot.id == null) return false;
    const map = favLoad();
    if(map[lot.id]) delete map[lot.id];
    else {
      map[lot.id] = favCompact(lot);
      // 27.10.2026 (QA-аудит): без предела — при переполнении localStorage (QuotaExceededError)
      // favSave() молча проглатывает ошибку, и НОВОЕ избранное просто не сохранится без следа.
      // Держим последние 500 (самые старые — первые ключи, JS сохраняет порядок вставки).
      const keys = Object.keys(map);
      if(keys.length > 500) keys.slice(0, keys.length - 500).forEach(k => delete map[k]);
    }
    favSave(map);
    updateFavCount();
    try{ if(window.apexCab) (map[lot.id] ? window.apexCab.put("fav", String(lot.id), map[lot.id]) : window.apexCab.del("fav", String(lot.id))); }catch(e){}
    if(map[lot.id]) track("fav_add");
    return !!favLoad()[lot.id];
  }
  // Лоты Copart/IAAI — только они идут в карточки аукциона и подписки; целые машины Кореи/Канады (kr-/ca-, catalog:true) — отдельным блоком в той же вкладке
  function favList(){ return Object.values(favLoad()).reverse().filter(o => o && !o.catalog); }
  function favCatalogList(){ return Object.values(favLoad()).reverse().filter(o => o && o.catalog); }
  function favCatalogBlock(){
    const list = favCatalogList();
    if(!list.length) return "";
    const card = o => {
      const src = L(o.src === "ca" ? "Канада" : "Корея");
      const meta = [o.year, Number(o.odoKm) > 0 ? Number(o.odoKm).toLocaleString("en-US").replace(/,/g, " ") + " " + L("км") : ""].filter(Boolean).join(" · ");
      return `<article class="favCatCardV1"><a class="favCatPicV1" href="${escapeHtml(o.url || "#")}">${o.image ? `<img src="${escapeHtml(o.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}<span class="favCatSrcV1">${escapeHtml(src)}</span></a>
        <div class="favCatBodyV1"><a class="favCatTitleV1" href="${escapeHtml(o.url || "#")}">${escapeHtml(o.title || "")}</a>
        ${meta ? `<div class="favCatMetaV1">${escapeHtml(meta)}</div>` : ""}
        <div class="favCatRowV1"><b>${Number(o.usd) > 0 ? money(o.usd) : ""}</b><button type="button" class="favCatRmV1" data-catfav-rm="${escapeHtml(o.id)}" aria-label="${escapeHtml(L("Убрать из избранного"))}" title="${escapeHtml(L("Убрать из избранного"))}">×</button></div></div></article>`;
    };
    return `<section class="favCatV1" id="favCatV1"><h3>${escapeHtml(L("Целые автомобили · Корея и Канада"))} <em>${list.length}</em></h3><div class="favCatGridV1">${list.map(card).join("")}</div></section>`;
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-catfav-rm]");
    if(!b) return;
    e.preventDefault();
    const k = b.getAttribute("data-catfav-rm"), map = favLoad();
    if(map[k]){ delete map[k]; favSave(map); updateFavCount(); try{ if(window.apexCab) window.apexCab.del("fav", k); }catch(_){} }
    if(typeof state !== "undefined" && state.tab === "favorites") renderFavorites(); else { const sec = document.getElementById("favCatV1"); if(sec) sec.remove(); }
  });
  function updateFavCount(){
    const n = Object.keys(favLoad()).length;
    const el = document.getElementById("favCount");
    if(el) el.textContent = n ? ` (${n})` : "";
    document.querySelectorAll("[data-fav]").forEach(s => s.classList.toggle("is-fav", favHas(s.dataset.fav)));
    try{ document.dispatchEvent(new Event("apex-fav-changed")); }catch(e){}
  }

  document.addEventListener("apex-cab-pulled", () => { try{ updateFavCount(); }catch(e){} });

  // ---- Личные заметки по лоту (localStorage, тот же принцип, что избранное) ----
  const NOTE_KEY = "apexNotesV1";
  function noteLoad(){ try{ return JSON.parse(localStorage.getItem(NOTE_KEY) || "{}") || {}; }catch(e){ return {}; } }
  function noteSave(map){ try{ localStorage.setItem(NOTE_KEY, JSON.stringify(map)); }catch(e){} }
  function noteGet(id){ const m = noteLoad(); return id != null && m[id] ? m[id].text || "" : ""; }
  function noteSet(id, text){
    if(id == null) return;
    const map = noteLoad();
    const t = String(text || "").trim();
    if(t){
      map[id] = {text:t, updatedAt:Date.now()};
      // 27.10.2026 (QA-аудит): тот же предел, что у favToggle — защита от молчаливого переполнения localStorage.
      const keys = Object.keys(map);
      if(keys.length > 500) keys.slice(0, keys.length - 500).forEach(k => delete map[k]);
    }
    else delete map[id];
    noteSave(map);
    try{ if(window.apexCab) (map[id] ? window.apexCab.put("note", String(id), map[id]) : window.apexCab.del("note", String(id))); }catch(e){}
  }
  const noteSaveDebounced = debounce((id, text) => {
    noteSet(id, text);
    const s = document.querySelector("[data-note-saved]");
    if(s){ s.classList.add("is-shown"); clearTimeout(s._hideT); s._hideT = setTimeout(() => s.classList.remove("is-shown"), 1600); }
  }, 500);

  // ---- URL state sync (shareable searches, survives refresh) ----
  // Строка фильтров для уведомлений: сервер ждёт «До» уже сдвинутым на день (исключающая граница), как в запросе к API
  function alertQs(){
    const p = new URLSearchParams(location.search);
    const dTo = p.get("auctionDateTo"), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dTo || "");
    if(m) p.set("auctionDateTo", new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1)).toISOString().slice(0, 10));
    return p.toString();
  }
  // Язык (RO/EN) остаётся в адресе и в ссылках «Поделиться»: превью ссылки строится на том же языке
  function withLang(u){
    const l = window.APEX_LANG; if(l !== "ro" && l !== "en") return u;
    try{ const x = new URL(u, location.origin); x.searchParams.set("lang", l); return x.pathname + x.search + x.hash; }catch(e){ return u; }
  }
  // Роботы не нажимают и не печатают: canonical каталога меняем только после действия человека
  let userTouchedV1 = false;
  ["pointerdown","keydown","touchstart"].forEach(ev => document.addEventListener(ev, () => { userTouchedV1 = true; }, {once:true, passive:true, capture:true}));
  function syncUrl(){
    if(parseSlug(currentSlug())) return; // on a detail page — leave its path
    const p = formParams();
    // В ссылке — дата «До» как выбрал человек (formParams прибавляет день для запроса к API): иначе при перезагрузке диапазон уезжает на день
    const rawTo = document.querySelector('input[name="auctionDateTo"]')?.value;
    if(p.get("auctionDateTo")){ if(rawTo) p.set("auctionDateTo", rawTo); else p.delete("auctionDateTo"); }
    p.delete("per_page");
    if(Number(p.get("page")) <= 1 || mobileInf()) p.delete("page");   // на телефоне лента растёт сама — номер страницы в ссылке не нужен   // страница >1 остаётся в ссылке: «назад из лота» возвращает на неё
    if(p.get("sort") === "smart") p.delete("sort"); // «Рекомендованные» — дефолт с 15.09.2026 (лучшие из ближайших торгов первыми)
    if(p.get("auction") === "all") p.delete("auction");
    if(p.get("tab") === "all") p.delete("tab");
    const qs = p.toString();
    try{ history.replaceState(null, "", withLang(qs ? `${location.pathname}?${qs}` : location.pathname)); }catch(e){}
    if(userTouchedV1) setPageUrlMeta(location.origin + location.pathname + location.search, location.origin + location.pathname + location.search);   // «Копировать ссылку» в Safari берёт canonical/og:url
    try{ renderActiveFilters(); }catch(e){}
  }
  // Мультивыбор повреждений: значения в скрытом поле через «|», чипсы под полем.
  function damageList(){
    const h = document.getElementById("filterDamageValV2");
    return h && h.value ? h.value.split("|").filter(Boolean) : [];
  }
  function setDamageList(list){
    const h = document.getElementById("filterDamageValV2");
    if(h) h.value = [...new Set(list)].join("|");
    const box = document.getElementById("damageChipsV1");
    if(!box) return;
    box.innerHTML = damageList().map((d, i) => `<button type="button" class="dmgChipV1" data-i="${i}" title="Убрать">${escapeHtml(d)} <span aria-hidden="true">×</span></button>`).join("");
  }
  // ---- Активные фильтры сверху (удаление по одному) + сохранённые поиски (localStorage) ----
  // Мультивыбор марок/моделей (как DreamBid): выбранные — в ms, id — в скрытых полях через запятую.
  const ms = {makes:[], models:[]};
  const msApi = {removeMake(){}, removeModel(){}, reset(){}};
  const msIdsOf = id => { const v = document.getElementById(id)?.value || ""; return v ? v.split(",").filter(Boolean) : []; };
  const SAVED_KEY = "apexSavedSearchesV1";
  function savedLoad(){ try{ const a = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]"); return Array.isArray(a) ? a : []; }catch(e){ return []; } }
  function savedStore(list){ try{ localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 30))); }catch(e){} }
  let activeChips = [];
  function activeFilterChips(){
    const form = $("#auctionFiltersForm");
    if(!form) return [];
    const chips = [];
    const add = (label, remove) => chips.push({label, remove});
    const byId = id => document.getElementById(id);
    const val = n => String(form.elements[n] && form.elements[n].value || "").trim();
    const clear = (...els) => els.forEach(e => { if(e) e.value = ""; });
    const smart = String($("#auctionSmartSearch")?.value || "").trim();
    if(smart) add(`${L("Поиск")}: ${smart}`, () => { $("#auctionSmartSearch").value = ""; });
    if(val("q")) add(`${L("Поиск")}: ${val("q")}`, () => { form.elements.q.value = ""; });
    const gn = byId("filterGenV2"), gnId = byId("filterGenIdV2");
    const resetGen = () => { clear(gn, gnId); if(gn) setPhV1(gn, "Сначала выберите модель"); };
    msIdsOf("filterMakeIdV2").forEach(id => add(`${L("Марка")}: ${(ms.makes.find(m => String(m.id) === id) || {}).name || id}`, () => msApi.removeMake(id)));
    msIdsOf("filterModelIdV2").forEach(id => add(`${L("Модель")}: ${(ms.models.find(m => String(m.id) === id) || {}).name || id}`, () => msApi.removeModel(id)));
    if(gnId && gnId.value) add(`${L("Поколение")}: ${(gn && gn.value) || gnId.value}`, resetGen);
    const range = (title, a, b, fmt) => {
      const x = val(a), y = val(b);
      if(!x && !y) return;
      const t = x && y ? (x === y ? `${fmt(x)}` : `${fmt(x)}–${fmt(y)}`) : x ? `${L("от")} ${fmt(x)}` : `${L("до")} ${fmt(y)}`;
      add(`${L(title)}: ${t}`, () => { clear(form.elements[a], form.elements[b]); const r = form.elements[a].closest("[data-range]"); if(r && r._applyNums) r._applyNums(); });
    };
    const num = n => Number(n).toLocaleString("ru-RU");
    const unit = document.querySelector("[data-odo-unit].active")?.dataset.odoUnit === "km" ? "км" : "mi";
    range("Год", "yearFrom", "yearTo", n => n);
    range("Пробег", "mileageFrom", "mileageTo", n => `${num(n)} ${unit}`);
    range("Объём двигателя", "engineFrom", "engineTo", n => `${Number(n).toFixed(1)}L`);
    range("Цена (ставка)", "bidFrom", "bidTo", n => `$${num(n)}`);
    range("Цена «Купить сейчас»", "buyNowFrom", "buyNowTo", n => `$${num(n)}`);
    const optText = el => (el.closest("label")?.textContent || el.value).trim();
    const boxes = (name, title) => form.querySelectorAll(`input[name="${name}"]:checked`).forEach(cb => add(`${L(title)}: ${optText(cb)}`, () => { cb.checked = false; }));
    if(form.querySelector('input[name="smart"]:checked')) add("Feduk Clean Select™", () => { form.querySelector('input[name="smart"]').checked = false; });
    boxes("fuel", "Топливо");
    { const bv = Number(form.elements.budget && form.elements.budget.value); if(bv >= 1000) add(`${L("Бюджет под ключ")}: ${L("до")} $${num(bv)}`, () => { form.elements.budget.value = ""; }); }
    if(form.querySelector('input[name="noBan"]:checked')) add(L("Без запрещённых к экспорту"), () => { form.querySelector('input[name="noBan"]').checked = false; });
    boxes("body", "Кузов"); boxes("vehicleType", "Тип техники"); boxes("drive", "Привод"); boxes("transmission", "Коробка");
    boxes("cylinders", "Цилиндры"); boxes("color", "Цвет"); boxes("sellerKind", "Тип продавца"); boxes("country", "Страна"); boxes("condition", "Состояние");
    damageList().forEach((d, i) => add(`${L("Повреждение")}: ${d}`, () => { const l = damageList(); l.splice(i, 1); setDamageList(l); }));
    const dTyped = String(byId("filterDamageV2")?.value || "").trim();
    if(dTyped && !damageList().some(d => d.toLowerCase() === dTyped.toLowerCase())) add(`${L("Повреждение")}: ${dTyped}`, () => { byId("filterDamageV2").value = ""; });
    const st = byId("filterStateIdV2");
    if(st && st.value) add(`${L("Штат / провинция")}: ${byId("filterStateV2")?.value || st.value}`, () => { clear(st, byId("filterStateV2")); });
    boxes("lotStatus", "Статус лота");
    boxes("saleStatus", "Статус продажи");
    if(form.querySelector('input[name="deal"]:checked')) add("💎 " + L("Выгодные лоты"), () => { form.querySelector('input[name="deal"]').checked = false; });
    boxes("dealType", "Выгодные");
    const d1 = val("auctionDateFrom"), d2 = val("auctionDateTo");
    if(d1 || d2) add(`${L("Дата аукциона")}: ${d1 || "…"} – ${d2 || "…"}`, () => { clear(form.elements.auctionDateFrom, form.elements.auctionDateTo); document.querySelectorAll(".dateQuickV2 button.active").forEach(b => b.classList.remove("active")); });
    return chips;
  }
  // Журнал поиска для личного кабинета: что клиент ищет (только если он подключил Telegram), с паузой, чтобы не писать каждый клик
  let searchEvT = null, searchEvLast = "";
  function trackSearchEvent(){
    clearTimeout(searchEvT);
    searchEvT = setTimeout(() => {
      try{
        if(!window.apexCab || !window.apexCab.event || state.tab === "favorites") return;
        const typed = String(document.getElementById("auctionSmartSearch")?.value || "").trim();
        const label = ((activeChips || []).map(c => c.label).join(" · ") + (typed ? ` «${typed}»` : "")).trim().slice(0, 280);
        if(!label || label === searchEvLast) return;
        searchEvLast = label;
        window.apexCab.event("search", label, {label, qs:location.search.replace(/^\?/, "")});
      }catch(e){}
    }, 3500);
  }
  // Спрос (04.12.2026): что ищут в каталоге и какие поиски заканчиваются «ничего не найдено» — анонимно, без cookie (/api/track, события search_q / search_zero).
  // Подпись нейтральная (марка, модель, годы, топливо, слова из строки поиска), без VIN и номеров; один и тот же поиск за сессию считаем раз.
  let demandT = null;
  const DEMAND_FUEL = {"1":"diesel", "2":"electric", "3":"hybrid", "4":"gasoline", "5":"plug-in"};
  function trackSearchDemand(){
    clearTimeout(demandT);
    demandT = setTimeout(() => {
      try{
        if(!window.apexTrack || state.loading || state.tab === "favorites") return;
        const form = $("#auctionFiltersForm");
        if(!form) return;
        const names = (list, ids) => ids.map(id => (list.find(m => String(m.id) === id) || {}).name).filter(Boolean);
        const makes = names(ms.makes, msIdsOf("filterMakeIdV2")), models = names(ms.models, msIdsOf("filterModelIdV2"));
        const typed = String($("#auctionSmartSearch")?.value || form.elements.q?.value || "").trim().toLowerCase().replace(/\b[a-hj-npr-z0-9]{17}\b/g, "").replace(/\d{6,}/g, "").replace(/\s+/g, " ").slice(0, 40);
        if(!makes.length && !models.length && typed.length < 3) return;
        const v = n => String(form.elements[n] && form.elements[n].value || "").trim();
        const y1 = v("yearFrom"), y2 = v("yearTo");
        const years = y1 || y2 ? (y1 && y2 && y1 !== y2 ? `${y1}-${y2}` : (y1 || y2)) : "";
        const fuel = [...form.querySelectorAll('input[name="fuel"]:checked')].map(cb => DEMAND_FUEL[cb.value] || "").filter(Boolean).join("/");
        const label = [makes.join("/"), models.join("/"), years, fuel, typed && `«${typed}»`].filter(Boolean).join(" · ").slice(0, 62) + " [US]";
        if(!label) return;
        const seenKey = "apexDemandV1";
        let seen = []; try{ seen = JSON.parse(sessionStorage.getItem(seenKey) || "[]"); }catch(e){}
        const zero = !state.total && !(state.items || []).length;
        const key = (zero ? "0|" : "1|") + label;
        if(seen.includes(key)) return;
        seen.push(key);
        try{ sessionStorage.setItem(seenKey, JSON.stringify(seen.slice(-40))); }catch(e){}
        window.apexTrack(zero ? "search_zero" : "search_q", {l:label, n:state.total || (state.items || []).length, s:"us"});
      }catch(e){}
    }, 2500);
  }
  function renderActiveFilters(){
    const box = document.getElementById("activeFiltersV1");
    if(!box) return;
    activeChips = activeFilterChips();
    trackSearchEvent();
    if(state.tab === "favorites"){
      const n = favList().filter(alertable).length;
      box.hidden = !n;
      box.innerHTML = n ? `<button type="button" class="afBellV1" id="afFavBellV1">${dbIco("bell")}<span>${escapeHtml(L("Следить за избранными"))} (${n})</span></button>` : "";
      return;
    }
    if(!activeChips.length){ box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    // 28.09.2026 (Федор): колокольчик — реальная ценность (Telegram-алерт на новые лоты по фильтру),
    // «Сохранить поиск» — второстепенная локальная закладка. Идёт первым и визуально, и в DOM-порядке.
    box.innerHTML = activeChips.map((c, i) => `<button type="button" class="afChipV1" data-af="${i}" title="${escapeHtml(L("Убрать"))}">${escapeHtml(c.label)} <span aria-hidden="true">×</span></button>`).join("")
      + (["archived", "favorites"].includes(state.tab) ? "" : `<button type="button" class="afBellV1" id="afBellV1">${dbIco("bell")}<span>${escapeHtml(L("Уведомлять о новых"))}</span></button>`)
      + `<button type="button" class="afSaveV1" id="afSaveV1">${escapeHtml(L("Сохранить поиск"))}</button>`
      + `<button type="button" class="afClearV1" id="afClearV1">${escapeHtml(L("Очистить всё"))}</button>`;
  }
  // 08.10.2026 (Федор: «запутал сохранённые поиски и сохранённые машины, количество неверное — написал
  // одна, а по факту дофига») — бейдж считал ТОЛЬКО локальные закладки поиска (localStorage,
  // apexSavedSearchesV1), а в этой же панели показываются ещё и серверные Telegram-подписки (на поиск и
  // на конкретные лоты, те самые, у которых лимит 30→100) — их было в разы больше, а бейдж молчал.
  // Теперь число на кнопке — реальный ИТОГ (локальные закладки + все Telegram-подписки).
  async function updateSavedCount(){
    let n = savedLoad().length;
    const token = alertTokenGet();
    if(token){
      try{ const st = await api(`/api/auctions?action=alertstatus&token=${encodeURIComponent(token)}`); if(st.exists) n += (st.subs || []).length; }catch(e){}
    }
    const q = document.getElementById("savedQuickCountV1");
    if(q) q.textContent = n ? ` (${n})` : "";
  }
  function renderSavedPanel(){
    const box = document.getElementById("savedPanelV1");
    if(!box) return;
    const list = savedLoad();
    const alertsBox = `<div class="svAlertsV1" id="svAlertsV1"></div>`;
    setTimeout(() => loadAlertSubsInto(document.getElementById("svAlertsV1")), 0);
    box.innerHTML = `<h4 class="svHeadV1">${escapeHtml(L("Сохранённые поиски"))}</h4>` + (list.length
      ? list.map((x, i) => `<div class="svRowV1"><button type="button" class="svOpenV1" data-sv-open="${i}">${escapeHtml(x.name)}</button><button type="button" class="svDelV1" data-sv-del="${i}" aria-label="${escapeHtml(L("Удалить"))}" title="${escapeHtml(L("Удалить"))}">×</button></div>`).join("")
      : `<p class="svEmptyV1">${escapeHtml(L("Сохранённых поисков пока нет. Выберите фильтры и нажмите «Сохранить поиск»."))}</p>`) + alertsBox;
  }
  function saveCurrentSearch(){
    const qs = location.search.replace(/^\?/, "");
    if(!qs || !activeChips.length) return false;
    const list = savedLoad().filter(x => x.qs !== qs);
    const name = activeChips.map(c => c.label).join(" · ");
    list.unshift({id:Date.now(), name:name.length > 110 ? name.slice(0, 107) + "…" : name, qs});
    savedStore(list);
    updateSavedCount();
    if(!document.getElementById("savedPanelV1")?.hidden) renderSavedPanel();
    track("save_search");
    return true;
  }
  // ---- Telegram-уведомления: новые лоты по поиску и напоминания о торгах лота ----
  const ALERT_TOKEN_KEY = "apexAlertTokenV1", ALERT_LOTS_KEY = "apexAlertLotsV1";
  function alertTokenGet(){ try{ return localStorage.getItem(ALERT_TOKEN_KEY) || ""; }catch(e){ return ""; } }
  function alertTokenSet(t){ try{ localStorage.setItem(ALERT_TOKEN_KEY, t); }catch(e){} }
  function alertLots(){ try{ return new Set(JSON.parse(localStorage.getItem(ALERT_LOTS_KEY) || "[]")); }catch(e){ return new Set(); } }
  function alertLotMark(ids){ try{ const set = alertLots(); ids.forEach(i => set.add(i)); localStorage.setItem(ALERT_LOTS_KEY, JSON.stringify([...set].slice(-300))); }catch(e){} refreshBellMarks(); }
  function alertLotUnmark(id){ try{ const set = alertLots(); set.delete(String(id)); localStorage.setItem(ALERT_LOTS_KEY, JSON.stringify([...set])); }catch(e){} refreshBellMarks(); }
  function alertLang(){ const l = String(document.documentElement.getAttribute("lang") || "ru").slice(0, 2).toLowerCase(); return ["ru", "ro", "en"].includes(l) ? l : "ru"; }
  // Подпись кнопки действия лота: полная (ПК) и короткая (телефон) — CSS показывает нужную (.lF/.lS).
function dualLbl(full, short){ return `<i class="lF">${escapeHtml(L(full))}</i><i class="lS">${escapeHtml(L(short))}</i>`; }
function alertable(lot){
    if(!lot || Number(lot.finalBid) > 0 || Number(lot.statusId) === 6) return false;
    const t = Date.parse(lot.auctionDate || "");
    return !Number.isFinite(t) || t > Date.now();      // без даты — тоже можно следить: уведомим, когда назначат
  }
  function refreshBellMarks(){
    const set = alertLots();
    document.querySelectorAll("[data-alert-lot]").forEach(b => {
      const on = set.has(b.dataset.alertLot);
      b.classList.toggle("is-on", on);
      // 04.11.2026 (Федор: «чтоб человек понимал что нажимает») — подписанный колокольчик должен называть
      // ДЕЙСТВИЕ клика (отписаться), а не статус («Слежу за лотом» читалось как нейтральная метка, не кнопка).
      const txt = L(on ? "Перестать следить за лотом" : "Следить за лотом");
      // кнопка на странице лота: подпись короче («Больше не следить») + перечёркнутый колокольчик
      const lab = b.querySelector("span"); if(lab){ if(b.classList.contains("dBellBtnV1")) lab.innerHTML = on ? dualLbl("Больше не следить", "Не следить") : dualLbl("Следить за лотом", "Следить"); else lab.textContent = txt; }
      if(b.classList.contains("dBellBtnV1")){ const ico = b.querySelector("svg"); if(ico) ico.outerHTML = dbIco(on ? "bellOff" : "bell"); }
      if(b.hasAttribute("title")) b.title = txt;     // мелкий колокольчик на карточке — текста нет, только title
    });
  }
  let alertPollTimer = null;
  function alertToast(kind, text, url){
    let box = document.getElementById("alertToastV1");
    if(!box){ box = document.createElement("div"); box.id = "alertToastV1"; box.className = "alertToastV1"; document.body.appendChild(box); }
    box.dataset.kind = kind;
    box.innerHTML = `<div class="atTxtV1">${escapeHtml(text)}</div>`
      + (url ? `<a class="atBtnV1" href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(L("Открыть Telegram"))}</a>` : "")
      + `<button type="button" class="atCloseV1" aria-label="${escapeHtml(L("Закрыть"))}">×</button>`;
    box.hidden = false;
    box.querySelector(".atCloseV1").onclick = () => { box.hidden = true; clearInterval(alertPollTimer); };
    if(kind === "ok") setTimeout(() => { if(box.dataset.kind === "ok") box.hidden = true; }, 7000);
  }
  function alertErrText(msg){
    return L({not_configured:"Уведомления пока не настроены на сервере", limit:"Слишком много подписок (максимум 100). Удалите ненужные в «Сохранённые поиски».",
      tab_not_supported:"Для архива и избранного уведомления не поддерживаются", rate_limited:"Слишком много попыток. Попробуйте чуть позже."}[msg] || "Не удалось включить уведомления. Попробуйте позже.");
  }
  async function alertEnsureLink(){
    const t = alertTokenGet();
    if(t){
      try{ const st = await api(`/api/auctions?action=alertstatus&token=${encodeURIComponent(t)}`); if(st.exists) return {token:t, bound:!!st.bound, url:st.url || ""}; }
      catch(e){ if(e.message === "not_configured") throw e; }
    }
    const r = await api("/api/auctions?action=alertlink", {method:"POST", body:{lang:alertLang()}});
    alertTokenSet(r.token);
    return {token:r.token, bound:false, url:r.url};
  }
  function alertWatchBound(token, url){
    clearInterval(alertPollTimer);
    const until = Date.now() + 5 * 60e3;
    alertPollTimer = setInterval(async () => {
      if(Date.now() > until){ clearInterval(alertPollTimer); return; }
      try{
        const st = await api(`/api/auctions?action=alertstatus&token=${encodeURIComponent(token)}`);
        if(st.bound){ clearInterval(alertPollTimer); track("alert_connected"); alertToast("ok", L("Готово — Telegram подключён. Подтверждение уже в чате.")); }
      }catch(e){}
    }, 3000);
  }
  async function alertSubscribe(kind, data, onDone){
    alertToast("wait", L("Подключаем уведомления…"));
    track(kind === "lot" ? "alert_lot" : "alert_search");
    try{
      const link = await alertEnsureLink();
      const res = await api("/api/auctions?action=alertsub", {method:"POST", body:{token:link.token, kind, ...data}});
      if(onDone) onDone(res);
      if(!res.dup) updateSavedCount();
      if(link.bound || res.bound){
        alertToast("ok", res.dup ? L("Такая подписка уже есть") : L("Готово — уведомления включены. Подтверждение придёт в Telegram."));
      }else{
        alertToast("connect", L("Осталось нажать Start в Telegram — тогда придёт подтверждение и уведомления заработают."), link.url);
        if(link.url){ try{ window.open(link.url, "_blank", "noopener"); }catch(e){} }
        alertWatchBound(link.token, link.url);
      }
    }catch(e){
      alertToast("err", alertErrText(e.message));
    }
  }
  async function alertUnsubscribeLot(id){
    const token = alertTokenGet();
    if(!token) { alertLotUnmark(id); return; }       // нет токена — нет и подписки на сервере, просто чистим локальную метку
    alertLotUnmark(id);                               // снимаем «Слежу» сразу, не дожидаясь ответа — тот же приём, что у избранного
    try{ await api("/api/auctions?action=alertdellot", {method:"POST", body:{token, lot_id:String(id)}}); }
    catch(e){ alertLotMark([String(id)]); alertToast("err", alertErrText(e.message)); return; } // откат при сбое сети/сервера
    alertToast("ok", L("Уведомления по этому лоту отключены"));
  }
  function searchAlertName(){ return activeChips.map(c => c.label).join(" · ").slice(0, 110) || L("Поиск"); }
  async function loadAlertSubsInto(box){
    const token = alertTokenGet();
    if(!token || !box) return;
    try{
      const st = await api(`/api/auctions?action=alertstatus&token=${encodeURIComponent(token)}`);
      if(!st.exists) return;
      const rows = (st.subs || []).map(x => `<div class="svRowV1"><span class="svKindV1">${escapeHtml(L(x.kind === "lot" ? "Торги лота" : "Новые лоты"))}</span><span class="svNameV1">${escapeHtml(x.name || x.lot_title || "")}</span><button type="button" class="svDelV1" data-al-del="${x.id}" aria-label="${escapeHtml(L("Удалить"))}" title="${escapeHtml(L("Удалить"))}">×</button></div>`).join("");
      const P = st.prefs || {};
      const prefKeys = [["date", "Назначена дата аукциона"], ["timed", "Лот появился на Timed (IAAI)"], ["day", "В день торгов"], ["hour", "За час до торгов"], ["buynow", "Появился Buy Now"], ["play", "Ход торгов и итог"]];
      const prefsHtml = `<div class="svPrefsV1">${prefKeys.map(([k, t]) => `<label class="svPrefV1"><input type="checkbox" data-pref="${k}"${P[k] === false ? "" : " checked"}><span>${escapeHtml(L(t))}</span></label>`).join("")}</div>`;
      box.innerHTML = `<h4 class="svHeadV1">${escapeHtml(L("Уведомления в Telegram"))}</h4>` + prefsHtml
        + (st.bound ? "" : `<div class="svRowV1"><span class="svNameV1">${escapeHtml(L("Telegram не подключён"))}</span>${st.url ? `<a class="atBtnV1" href="${escapeHtml(st.url)}" target="_blank" rel="noopener">${escapeHtml(L("Подключить"))}</a>` : ""}</div>`)
        + (rows || `<p class="svEmptyV1">${escapeHtml(L("Подписок пока нет"))}</p>`);
    }catch(e){}
  }
  function restoreFromUrl(){
    const p = new URLSearchParams(location.search);
    if(!Array.from(p.keys()).length) return;
    const setActive = (sel, attr, val) => document.querySelectorAll(sel).forEach(b => b.classList.toggle("active", b.getAttribute(attr) === val));
    if(p.get("tab")){ state.tab = p.get("tab") === "sold" ? "archived" : p.get("tab") === "open" ? "all" : p.get("tab"); setActive("[data-tab]", "data-tab", state.tab); } // старые ссылки ?tab=sold → «Архив»
    if(p.get("auction")){ state.auction = p.get("auction"); setActive("[data-auction-switch]", "data-auction-switch", state.auction); }
    if(p.get("sort") && $("#auctionSort")) $("#auctionSort").value = p.get("sort");
    { const pg = Number(p.get("page")); if(Number.isFinite(pg) && pg > 1){ state.page = Math.min(400, Math.floor(pg)); } }
    // Открыли по ссылке с фильтрами (марка/модель/…) без явной сортировки → «Скоро торги», не «Рекомендованные»
    const fk = [...p.keys()].filter(k => !["sort","tab","auction","page","per_page","lang"].includes(k));
    if(fk.length && !p.get("sort") && $("#auctionSort") && !["archived","favorites"].includes(state.tab)){
      $("#auctionSort").value = "soon";
      const lbl = document.getElementById("sortDropLabelV1"); if(lbl) lbl.textContent = "Скоро торги";
      document.querySelectorAll("#sortDropMenuV1 .sortOptV1").forEach(el => el.classList.toggle("sortOptActiveV1", el.dataset.sort === "soon"));
    }
    // make из URL — это ID марки для фильтра, в текстовый поиск его нельзя:
    // «?make=16» превращался в поиск name=16 и убивал выдачу
    const smartPrefill = p.get("vin") || p.get("q") || p.get("name");
    if(smartPrefill && $("#auctionSmartSearch")) $("#auctionSmartSearch").value = smartPrefill;
    const form = $("#auctionFiltersForm");
    if(form && p.get("phev") === "1"){ const f5 = form.querySelector('input[name="fuel"][value="5"]'); if(f5) f5.checked = true; }
    if(form) for(const [k, v] of p.entries()){
      if(k === "phev") continue;
      const radios = form.querySelectorAll(`[name="${k}"]`);
      if(radios.length && radios[0].type === "checkbox"){
        const set = new Set(String(v).split(","));
        radios.forEach(r => { r.checked = set.has(r.value); });
      }else if(radios.length && radios[0].type === "radio"){
        radios.forEach(r => { r.checked = (r.value === v); });
      }else if(form.elements[k]){
        try{ form.elements[k].value = v; }catch(e){}
      }
    }
    if(form && p.get("phev") === "1"){ const f5 = form.querySelector('input[name="fuel"][value="5"]'); if(f5) f5.checked = true; }
    setDamageList(damageList());
    document.querySelectorAll("[data-range]").forEach(r => { if(r._applyNums) r._applyNums(); else if(r._refresh) r._refresh(); });
  }

  // 31.12.2026 (Федор: «можно написать просто Продан на Timed»): проданный лот Timed подписываем так, а не «Минимальный резерв · Timed».
  function saleStatusText(lot){
    try{
      const st = lotSaleState(lot);
      if(lot.timed && st.isSold && !st.onApproval && !/buy\s*now/i.test(String(lot.saleStatus || ""))) return "Продан на Timed";
    }catch(_){}
    return lot.saleStatus;
  }
  function saleClass(value){
    const text = String(value || "").toLowerCase();
    if(text.includes("без")) return "noReserve";
    if(text.includes("утверж")) return "approval";
    if(text.includes("миним")) return "minimum";
    if(text.includes("timed")) return "timed";
    return "";
  }

  // Полное имя с версией/тримом из API — как у DreamBid: «BMW 4 Series 430i»,
  // а не «BMW 4er». year+make+model — только фоллбек.
  function lotTitle(lot){
    const t = lotTitleRaw(lot);
    // Фид иногда пишет в заголовке не тот год («2018 Nissan Rogue» при year=2014 по
    // VIN) — год из поля лота надёжнее заголовка.
    const y = Number(lot && lot.year) || 0;
    const m = String(t || "").match(/^\s*((?:19|20)\d\d)\b/);
    if(y && m && Number(m[1]) !== y) return String(t).replace(m[1], String(y));
    return t;
  }
  function lotTitleRaw(lot){
    const raw = String(lot.title || "").trim();
    if(raw){
      return raw
        .replace(/\b([sx])drive\s*(\d+)\s*i\b/gi, (m, p, d) => `${p.toLowerCase()}Drive${d}i`)
        .replace(/\b(\d{3})\s*I\b/g, "$1i")
        .replace(/\b(\d{3})E\b/g, "$1e")
        .replace(/\b(M\d{2,3})I\b/g, "$1i")
        // API дублирует модель в триме: «M340i M340i xDrive» → «M340i xDrive»
        .replace(/\b([A-Za-z]*\d\w*)\s+\1\b/gi, "$1");
    }
    return [lot.year, lot.make, displayModel(lot.model)].filter(Boolean).join(" ") || "Автомобиль";
  }

  // «4er/5er» из справочника API → человеческое «4 Series/5 Series» (крошки, фоллбеки)
  function displayModel(model){
    const m = String(model || "");
    const ser = m.match(/^(\d)er$/i);
    if(ser) return `${ser[1]} Series`;
    // Справочник фида немецкий: «C-klasse», «GLA-klasse AMG» → привычное «C-Class», «GLA-Class AMG»
    return m.replace(/-klasse\b/i, "-Class");
  }

  // Картинки карточек: IAAI 1280×960 ≈ 220 КБ → 720×540 ≈ 70 КБ; Copart _hrs (1280×960, 250 КБ) → _ful (960×720, 154 КБ).
  // Полный размер остаётся на странице лота и в лайтбоксе; при ошибке — исходный URL (см. обработчик error ниже).
  function cardImg(url){
    const u = String(url || "");
    if(/vis\.iaai\.com\/resizer/i.test(u)) return u.replace(/width=\d+/i, "width=720").replace(/height=\d+/i, "height=540");
    if(/cs\.copart\.com\/.*_hrs\.jpg/i.test(u)) return u.replace(/_hrs\.jpg/i, "_ful.jpg");
    return u;
  }
  document.addEventListener("error", e => {
    const t = e.target;
    if(t && t.tagName === "IMG" && t.dataset && t.dataset.full && t.src !== t.dataset.full){ t.src = t.dataset.full; return; }
    // Бриф провайдера §17: ссылки аукциона протухают — на странице лота запасной вариант: наши стабильные копии (images.downloaded → lot.imagesDl).
    try{
      if(t && t.tagName === "IMG" && !t.dataset.dlTried && (t.id === "detailMainImage" || t.classList.contains("dThumbV2"))){
        const dl = state.selectedLot && state.selectedLot.imagesDl;
        const idx = t.id === "detailMainImage" ? (state.detailIndex || 0) : Number(t.dataset.detailIndex || 0);
        if(Array.isArray(dl) && dl[idx] && t.src !== dl[idx]){ t.dataset.dlTried = "1"; t.src = dl[idx]; }
      }
    }catch(_){}
  }, true);
  // Ссылка = площадка-лот + название + VIN (тот же алгоритм на сервере: server/slug.js)
  function slugWords(s, max){
    return String(s || "").normalize("NFKD").replace(/[^\x00-\x7F]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).map(function(t){ return t[0].toUpperCase() + t.slice(1); }).join("-").slice(0, max).replace(/-+$/g, "");
  }
  function lotSlug(lot){
    const title = slugWords(lot.title || [lot.year, lot.make, lot.model].filter(Boolean).join(" "), 60);
    const vin = /^[A-HJ-NPR-Z0-9]{17}$/i.test(String(lot.vin || "").trim()) ? String(lot.vin).trim().toUpperCase() : "";
    return [`${String(lot.auction || "").toLowerCase()}-${lot.lot}`, title, vin].filter(Boolean).join("-");
  }
  // Фид иногда кладёт в titleStatus название машины («2023 BMW 330E») вместо статуса документа — это не документ
  function docRaw(lot){
    const d = String(lot.document || "").trim();
    if(d) return d;
    const t = String(lot.titleStatus || "").trim();
    if(!t) return "";
    const title = String(lot.title || "").trim().toLowerCase();
    if(t.toLowerCase() === title || /^(19|20)\d{2}\s+[a-z]/i.test(t) && lot.make && t.toLowerCase().includes(String(lot.make).toLowerCase())) return "";
    return t;
  }
  function detailHref(lot){
    return `/auctions/${encodeURIComponent(lotSlug(lot))}`;
  }

  function calcHref(lot){
    // 27.10.2026 (QA-аудит): было безусловно "~US" — для канадских лотов с чисто цифровым номером
    // (подтверждено на живом лоте BMW M2 IAAI 12700052, Oshawa, Ontario) давало неверный регион.
    // lot.url обычно уже приходит правильным с сервера (normalizeLot/auctionUrl) — это fallback
    // на случай урезанного объекта лота без url.
    const url = lot.url || (lot.auction === "iaai"
      ? `https://www.iaai.com/VehicleDetail/${lot.lot}${findCanadaLocation(lot) ? "~CA" : "~US"}`
      : `https://www.copart.com/lot/${lot.lot}`);
    const params = new URLSearchParams({
      lot:url,
      auction:lot.auction || "",
      lotNumber:lot.lot || "",
      vin:lot.vin || "",
      price:String(lot.currentBid || lot.buyNow || ""),
      year:String(lot.year || ""),
      make:lot.make || "",
      model:lot.model || "",
      location:lot.location || ""
    });
    return `/?${params}`;
  }

  async function api(path, options = {}){
    // Таймаут на КАЖДЫЙ запрос каталога: на «мёртвом» мобильном коннекте голый fetch
    // висел минутами — скелетон не убирался, авто-ретрай (он срабатывает на reject) не
    // запускался. Теперь по таймауту fetch reject-ится → отрабатывает ретрай/сообщение.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), options.timeout || 12000);
    let response;
    try{
      response = await fetch(path, {
        credentials:"same-origin",
        headers: options.body ? {"content-type":"application/json"} : undefined,
        signal: ctrl.signal,
        ...options,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    }finally{ clearTimeout(timer); }
    const payload = await response.json().catch(() => ({}));
    if(!response.ok || payload.ok === false){
      const err = new Error(payload.error || "Запрос не выполнен");
      err.status = response.status; err.rateLimited = !!payload.rateLimited;
      throw err;
    }
    return payload;
  }

  // One smart search box: VIN (11+ alnum with letters+digits) → vin,
  // pure 6-10 digit number → lot, anything else → make/model title search.
  function parseSmartSearch(raw){
    const value = String(raw || "").trim();
    if(!value) return {};
    const compact = value.replace(/[^A-Za-z0-9]/g, "");
    if(compact.length >= 11 && /[A-Za-z]/.test(compact) && /\d/.test(compact) && !/\s/.test(value)) return {vin:compact};
    if(/^\d{6,10}$/.test(compact) && /^[\d\s-]+$/.test(value)) return {lot:compact};
    return {name:value};
  }

  function formParams(){
    const form = $("#auctionFiltersForm");
    const params = new URLSearchParams(new FormData(form));
    // Мультивыбор (топливо, статус лота): чекбоксы одного имени → «4,3» одним параметром.
    for(const name of ["fuel", "lotStatus", "body", "vehicleType", "drive", "transmission", "cylinders", "color", "sellerKind", "country", "condition", "saleStatus", "dealType"]){
      const vals = params.getAll(name).filter(Boolean);
      params.delete(name);
      if(vals.length) params.set(name, vals.join(","));
    }
    // Марка без выбранных моделей = все её модели: «Toyota (Highlander, Tacoma) + Honda» → Honda целиком.
    if(ms.models.length){
      const bare = ms.makes.filter(m => !ms.models.some(x => x.makeId === m.id)).map(m => m.id);
      if(bare.length) params.set("makeAny", bare.join(","));
    }
    // Повреждения: выбранные чипсы + набранный, но не выбранный из списка текст.
    const dmgTyped = (document.getElementById("filterDamageV2")?.value || "").trim();
    const dmgAll = damageList();
    if(dmgTyped && !dmgAll.some(d => d.toLowerCase() === dmgTyped.toLowerCase())) dmgAll.push(dmgTyped.replace(/\|/g, " "));
    if(dmgAll.length) params.set("damage", dmgAll.join("|")); else params.delete("damage");
    // Top smart search: VIN → vin, lot number → search_query, text → "name" (title search).
    const smart = parseSmartSearch($("#auctionSmartSearch")?.value);
    if(smart.vin) params.set("vin", smart.vin);
    else if(smart.lot) params.set("q", smart.lot);
    else if(smart.name) params.set("name", smart.name);
    params.set("auction", state.auction);
    params.set("tab", state.tab);
    params.set("sort", $("#auctionSort").value);
    params.set("page", state.page);
    params.set("per_page", String(state.perPage));
    Array.from(params.entries()).forEach(([key, value]) => {
      if(!value) params.delete(key);
    });
    // Mileage may be entered in km; the API has native odometer_from_km/to_km params.
    const odoUnit = document.querySelector("[data-odo-unit].active")?.dataset.odoUnit;
    if(odoUnit === "km"){
      [["mileageFrom","mileageFromKm"], ["mileageTo","mileageToKm"]].forEach(([from, to]) => {
        const v = params.get(from);
        if(v){ params.set(to, v); params.delete(from); }
      });
    }
    // sale_date_to is exclusive (treated as 00:00) — bump the "До" day by 1 so the picked day is included.
    const dTo = params.get("auctionDateTo");
    if(dTo){
      // Дата — календарная (без часового пояса): раньше toISOString() в UTC+3 (Молдова) возвращал ПРЕДЫДУЩИЙ день, и выбор одного дня («Сегодня») давал 0 лотов
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dTo);
      if(m){
        const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
        params.set("auctionDateTo", d.toISOString().slice(0, 10));
      }
    }
    return params;
  }

  function statusTone(value){
    const text = String(value || "").toLowerCase();
    if(!value) return "";
    if(/не на ходу|\bнет\b|non[ -]|not |bill of sale|parts only|flood|water|missing|отсут|продан ранее|переставлялся/.test(text)) return "bad";
    if(/approval|утвержд|minimum|минимум|timed|salvage|starts|стартует|резерв|upcoming|unknown|переделк/.test(text)) return "warn";
    if(/run|drive|clear|\byes\b|\bда\b|заводится|едет|хорош|впервые|не продавалась|единственная продажа|есть|на ходу|live|available|no reserve|без резерва|страховая|\bpresent\b/.test(text)) return "good";
    return "";
  }

  function statusItem(label, value, tone){
    return `<div class="checkStatusV1 ${tone || statusTone(value)}">
      <span>${escapeHtml(label)}</span>
      <b>${escapeHtml(value || "—")}</b>
    </div>`;
  }

  function numberFromEngine(engine){
    const match = String(engine || "").replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(l|л|liter)?/i);
    return match ? Number(match[1]) : 2;
  }

  // Сбор аукциона — ЕДИНЫЙ источник: calc-core.js (ApexCalc), тот же, что у
  // главного калькулятора и /api/calc. Раньше здесь была своя таблица, которая
  // расходилась с ядром → разные суммы на странице лота и в калькуляторе.
  // Фолбэк-процент срабатывает только если ядро не загрузилось (не должно).
  function auctionFeeFor(price, auction, isCanada){
    const p = Number(price || 0);
    if(!p) return 0;
    if(window.ApexCalc && window.ApexCalc.auctionFeeFor){
      return Math.round(window.ApexCalc.auctionFeeFor(p, auction, isCanada).total || 0);
    }
    return Math.round(p * (auction === "iaai" ? 0.08 : 0.075));
  }

  function landShippingFor(lot){
    const locations = window.LOCATIONS || [];
    const auction = String(lot.auction || "").toLowerCase();
    const source = String(lot.location || "").toLowerCase();
    const match = locations.find(item => {
      const itemAuction = String(item.auction || "").toLowerCase();
      const label = String(item.label || item.name || item.location || "").toLowerCase();
      return (!itemAuction || itemAuction === auction) && source && (label.includes(source) || source.includes(label.split("→")[0].trim().toLowerCase()));
    });
    return Number(match?.price || match?.land || match?.value || 0) || 0;
  }

  function seaShippingFor(lot){
    const port = String(lot.port || lot.destination || "").toLowerCase();
    if(port.includes("los angeles")) return 2700;
    if(port.includes("savannah")) return 2300;
    if(port.includes("houston")) return 2400;
    return 2400;
  }

  function customsFor(lot){
    const fuel = String(lot.fuel || "").toLowerCase();
    /* Pure EV only — hybrids ("Electric And Gas Hybrid") still pay customs */
    if(fuel.includes("electric") && !fuel.includes("hybrid")) return 0;
    const year = Number(lot.year || new Date().getFullYear());
    const age = Math.max(0, new Date().getFullYear() - year);
    const engineCc = Math.round(numberFromEngine(lot.engine) * 1000);
    const rate = fuel.includes("diesel") ? 0.034 : 0.028;
    const ageFactor = age <= 3 ? 0.78 : age <= 7 ? 1 : 1.18;
    return Math.round(engineCc * rate * ageFactor * 19.4);
  }

  function vehicleKind(lot, override){
    if(override) return override;
    const b = String(lot.body || lot.bodyStyle || "").toLowerCase();
    const t = (String(lot.model || "") + " " + String(lot.make || "") + " " + String(lot.title || "")).toLowerCase();
    // Мото/ATV — сырой тип кузова фида уже даёт точный ответ (видно в блоке «Описание»),
    // но до этого правила vehicleKind() его не проверял вовсе и такие лоты молча
    // попадали в "sedan" (неверная доставка/растаможка). Проверяем раньше пикапа/буса.
    const ps = window.ApexCalc && window.ApexCalc.powerSportKind ? window.ApexCalc.powerSportKind(lot) : "";   // мото/квадро: тип фида + кузов (sport_bike…) + название
    if(ps) return ps;
    const wk = window.ApexCalc && window.ApexCalc.waterKind ? window.ApexCalc.waterKind(lot) : "";   // гидроцикл / лодка (14.12.2026)
    if(wk) return wk;
    const bt = b + " " + t; // пробел между b и t — иначе "moto"+"vz..." склеивается в "motovz" и \b-границы не находят совпадение
    if(/atv|quad|utv|side.?by.?side|snowmobil/.test(bt)) return "atv";
    if(/moto(rcycle)?\b|\bbike\b|scooter|moped/.test(bt)) return "moto";
    if(/pickup|truck|silverado|sierra|ram|f-150|f150|tundra|tacoma/.test(b + t)) return "pickup";
    if(window.ApexCalc && window.ApexCalc.isMinivan && window.ApexCalc.isMinivan(lot.make, lot.model, lot.title, b)) return "minivan";   // Sienna/Pacifica/Carnival/Metris… = внедорожник + $100 к морю
    if(/van|cargo|sprinter|transit|minivan/.test(b + t)) return "vanLarge";
    // Правило по конкретным моделям (кроссовер vs внедорожник) — единый источник
    // в calc-core. Приоритетнее общего кузова, т.к. влияет на доставку.
    const byModel = window.ApexCalc && window.ApexCalc.bodyClassForModel
      ? window.ApexCalc.bodyClassForModel(lot.make, lot.model) : null;
    if(byModel) return byModel;
    if(/suv|utility|cuv|crossover/.test(b)) return "suv";
    return "sedan";
  }
  // Фид отдаёт локацию строчными («laurel, maryland») — приводим к Title Case для показа.
  function titleCaseLoc(s){ return String(s || "").trim().toLowerCase().replace(/(^|[\s,(-])([a-zа-яё])/g, (m, p, c) => p + c.toUpperCase()); }
  function landRouteLabel(lot){ const from = titleCaseLoc(lot.location) || "Локация США"; return `${from} → порт США`; }
  function seaRouteLabel(lot){ const port = lot.port || (String(lot.location||"").toLowerCase().includes("tx") ? "Houston" : L("порт США")); return `${port} → ${L("Кишинёв")}`; }

  // Реальный тип силовой установки по VIN (NHTSA vPIC), приходит с сервера как lot.fuelKind: 1 дизель · 2 электро · 3 гибрид · 4 бензин (в т.ч. mild-hybrid) · 5 plug-in гибрид
  const FUEL_KIND = {1:"diesel", 2:"electric", 3:"hybrid", 4:"gasoline", 5:"phev"};
  const FUEL_KIND_RU = {1:"Дизель", 2:"Электро", 3:"Гибрид", 4:"Бензин", 5:"Plug-in гибрид"};
  function fuelKindRu(lot){
    if(!lot || !FUEL_KIND_RU[lot.fuelKind]) return "";
    return L(FUEL_KIND_RU[lot.fuelKind]) + (lot.fuelSrc === 4 ? " · mild-hybrid" : "");
  }
  function mapFuel(raw, greenOverride, lot){
    if(lot && FUEL_KIND[lot.fuelKind]) return FUEL_KIND[lot.fuelKind];
    const f = String(raw || "").toLowerCase();
    // PHEV по названию модели/трима (xDrive40e, 330e, RAV4 Prime, 4xe и т.п.) —
    // фид часто отдаёт таким машинам просто «гибрид», а у PHEV таможня ниже.
    const plugin = lot && window.ApexCalc && window.ApexCalc.isPluginHybrid
      && window.ApexCalc.isPluginHybrid(lot.make, lot.model, lot.title, lot.year);
    if(/plug|phev/.test(f)) return "phev";
    if(/hybrid|гибрид/.test(f)) return plugin ? "phev" : "hybrid";
    if(/electric|электро|tesla/.test(f)){
      /* Only reclassify as hybrid if there's real engine displacement (e.g. "2.0L").
         Cylinders field is unreliable — VIN decode can return 4 for pure EVs like BMW i7. */
      if(lot){
        const hasDisplacement = lot.engine && /\d+\.\d/i.test(String(lot.engine));
        if(hasDisplacement) return plugin ? "phev" : "hybrid";
      }
      return "electric";
    }
    if(/diesel|дизель/.test(f)) return "diesel";
    if(greenOverride) return plugin ? "phev" : "hybrid";
    return "gasoline";
  }
  // Текст локации лота: для канадских — площадка из канадской базы
  // (сырое поле API у них бывает битым, вплоть до городов США)
  function lotLocationText(lot){
    const ca = findCanadaLocation(lot);
    if(ca && ca.name){
      const raw = `${String(ca.name).replace(/^(Copart|IAA[AI]?)\s*/i, "")} · Канада`.replace(/^Канада \((\w+)\) · Канада$/, "Канада ($1)");
      // Переводим только слово «Канада», сам город оставляем как есть.
      return raw.replace(/Канада/g, L("Канада"));
    }
    const matched = findLotLocation(lot);
    const label = matched ? String(matched.displayName || matched.location || "").split("→")[0].trim() : "";
    return label || tc(lot.location);
  }

  // Поиск площадки для тарифа суши (09.11.2026 переписан: Федор — у части лотов в калькуляторе стоял прочерк вместо
  // доставки по США, клиент увидел «—» и мы потеряли $300). Нормализуем названия («St. Louis»/«Saint Louis», «Mt.», «Ft.»,
  // скобки со штатом, дефисы), ищем по городу+штату, затем по городу, затем по слову из названия, а если город не нашли —
  // берём площадку того же штата с медианным тарифом и ПОМЕЧАЕМ `approx` (в калькуляторе красная пометка).
  const US_STATE_BY_NAME = {alabama:"AL", alaska:"AK", arizona:"AZ", arkansas:"AR", california:"CA", colorado:"CO", connecticut:"CT", delaware:"DE", "district of columbia":"DC", florida:"FL", georgia:"GA", hawaii:"HI", idaho:"ID", illinois:"IL", indiana:"IN", iowa:"IA", kansas:"KS", kentucky:"KY", louisiana:"LA", maine:"ME", maryland:"MD", massachusetts:"MA", michigan:"MI", minnesota:"MN", mississippi:"MS", missouri:"MO", montana:"MT", nebraska:"NE", nevada:"NV", "new hampshire":"NH", "new jersey":"NJ", "new mexico":"NM", "new york":"NY", "north carolina":"NC", "north dakota":"ND", ohio:"OH", oklahoma:"OK", oregon:"OR", pennsylvania:"PA", "rhode island":"RI", "south carolina":"SC", "south dakota":"SD", tennessee:"TN", texas:"TX", utah:"UT", vermont:"VT", virginia:"VA", washington:"WA", "west virginia":"WV", wisconsin:"WI", wyoming:"WY"};
  function normPlace(v){
    return String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, " and ").replace(/\bsaint\b/g, "st").replace(/\bmount\b/g, "mt").replace(/\bfort\b/g, "ft")
      .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }
  function lotStateCode(lot){
    const raw = String(lot.location || "");
    const paren = raw.match(/\(([A-Za-z]{2})\)\s*$/);
    if(paren) return paren[1].toUpperCase();
    const tail = (raw.split(",")[1] || "").trim();
    if(/^[A-Za-z]{2}\b/.test(tail) && tail.replace(/[^A-Za-z]/g, "").length <= 3) return tail.slice(0, 2).toUpperCase();
    const byName = US_STATE_BY_NAME[normPlace(tail)] || US_STATE_BY_NAME[normPlace(raw.split(",").slice(-1)[0])];
    if(byName) return byName;
    const sc = String(lot.stateCode || "").toUpperCase();
    return /^[A-Z]{2}$/.test(sc) ? sc : "";
  }
  function findLotLocation(lot){
    const locs = window.LOCATIONS || [];
    if(!locs.length) return null;
    const auction = String(lot.auction || "").toLowerCase();
    const byAuction = locs.filter(l => {
      const a = String(l.auction || "").toLowerCase();
      if(!a) return true;
      if(auction.includes("copart")) return a.includes("copart");
      if(auction.includes("iaai")) return a.includes("iaai");
      return true;
    });
    const raw = String(lot.location || "");
    if(!raw.trim()) return null;
    const state = lotStateCode(lot);
    const cityRaw = raw.split(",")[0].replace(/\([^)]*\)/g, " ");
    const city = normPlace(cityRaw);
    const names = l => {
      const out = [normPlace(l.city), normPlace(String(l.location || "").replace(/\d{5}.*$/, "").replace(/\([^)]*\)/g, " ")),
        normPlace(String(l.displayName || "").split(/→|\(/)[0])].filter(Boolean);
      return out;
    };
    const sameState = l => !state || String(l.state || "").toUpperCase() === state;
    const eq = l => names(l).some(n => n === city);
    const inc = l => city.length >= 4 && names(l).some(n => n.includes(city) || (n.length >= 4 && city.includes(n)));
    let m = null;
    if(city){
      m = byAuction.find(l => sameState(l) && eq(l)) || byAuction.find(l => sameState(l) && inc(l))
        || byAuction.find(eq) || byAuction.find(inc);
      // слово из названия города (≥4 букв) целиком в названии площадки того же штата: «Miami North» ↔ «Miami»
      if(!m && state){
        const words = city.split(" ").filter(w => w.length >= 4);
        m = byAuction.find(l => sameState(l) && words.some(w => names(l).some(n => (" " + n + " ").includes(" " + w + " "))));
      }
    }
    if(m) return m;
    // Города нет в таблице — площадка того же штата с медианным тарифом, помечаем как приблизительную.
    if(state){
      const pool = byAuction.filter(l => String(l.state || "").toUpperCase() === state && Number(l.landPrice || l.autoLand) > 0)
        .sort((a, b) => Number(a.landPrice || a.autoLand) - Number(b.landPrice || b.autoLand));
      if(pool.length) return Object.assign({}, pool[Math.floor((pool.length - 1) / 2)], {approx:true});
    }
    return null;
  }
  // Живые курсы MDL — тот же источник, что у калькулятора на главной (/api/content?rates=1),
  // чтобы итоги на странице лота и на главной совпадали до копейки.
  const liveRates = {usdMdl:17.45, eurMdl:20.28, cadUsd:0.6923};
  let ratesFetched = false;
  // Последние живые курсы храним в браузере: при следующем заходе рендерим
  // сразу правильную цифру, без «прыжка» после ответа сервера
  try{
    const saved = JSON.parse(localStorage.getItem("apexLiveRatesV1") || "null");
    if(saved){
      if(Number(saved.usdMdl) > 0) liveRates.usdMdl = Number(saved.usdMdl);
      if(Number(saved.eurMdl) > 0) liveRates.eurMdl = Number(saved.eurMdl);
      if(Number(saved.cadUsd) > 0) liveRates.cadUsd = Number(saved.cadUsd);
    }
  }catch(_){}
  function applyLiveRatesToInputs(){
    const u = $("#lotCalcUsdMdl"), e = $("#lotCalcEurMdl");
    if(u) u.value = liveRates.usdMdl.toFixed(2);
    if(e) e.value = liveRates.eurMdl.toFixed(2);
    if(u || e){ try{ updateLotCalculator(); }catch(_){} }
  }
  let ratesRetried = false;
  async function fetchLiveRates(){
    if(ratesFetched){ applyLiveRatesToInputs(); return; }
    try{
      // Таймаут 8с + один повтор: если сервер курсов затупил, не остаёмся
      // навсегда на дефолтных значениях
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      let r;
      try{
        r = await fetch("/api/content?rates=1", {signal:controller.signal});
      }finally{ clearTimeout(timer); }
      if(!r.ok) throw new Error(`rates ${r.status}`);
      const data = await r.json();
      if(Number(data?.usdMdl) > 0) liveRates.usdMdl = Number(data.usdMdl);
      if(Number(data?.eurMdl) > 0) liveRates.eurMdl = Number(data.eurMdl);
      if(Number(data?.cadUsd) > 0) liveRates.cadUsd = Number(data.cadUsd);
      ratesFetched = true;
      try{ localStorage.setItem("apexLiveRatesV1", JSON.stringify(liveRates)); }catch(_){}
      applyLiveRatesToInputs();
    }catch(_){
      if(!ratesRetried){
        ratesRetried = true;
        setTimeout(fetchLiveRates, 8000);
      }
    }
  }

  // ---- Канадские лоты: свой расчёт (зеркало канадской ветки главного
  // калькулятора: диспатч Tyras ×0.90, банк TD, погрузка, море Монреаль→
  // Клайпеда, дорога до Кишинёва, комиссия канадской компании) ----
  const CA_PROV_CODES = ["ON","QC","BC","AB","SK","MB","NS","NB","NF"];
  const CA_PROV_NAMES = {ontario:"ON", quebec:"QC", "québec":"QC", "british columbia":"BC", alberta:"AB",
    saskatchewan:"SK", manitoba:"MB", "nova scotia":"NS", "new brunswick":"NB", newfoundland:"NF"};
  function findCanadaLocation(lot){
    const locs = window.CANADA_LOCATIONS || [];
    const raw = String(lot.location || "").toLowerCase();
    if(!raw) return null;
    let prov = "";
    for(const [name, code] of Object.entries(CA_PROV_NAMES)){ if(raw.includes(name)){ prov = code; break; } }
    if(!prov){
      const m = raw.match(/,\s*([a-z]{2})\b\s*$/);
      if(m && CA_PROV_CODES.includes(m[1].toUpperCase())) prov = m[1].toUpperCase();
    }
    if(!prov && lot.stateCode && CA_PROV_CODES.includes(String(lot.stateCode).toUpperCase())) prov = String(lot.stateCode).toUpperCase();   // «rocky view county, Canada» — код провинции из фида
    // API часто пишет просто «moncton, Canada» — без провинции
    const isCanadaWord = /,\s*canada\s*$/.test(raw);
    if(!prov && !isCanadaWord) return null; // не канадский лот
    let city = (raw.split(",")[0] || "").replace(/[^a-z ]/g, "").trim();
    // Города-сателлиты канадских ярдов → имя площадки в базе
    const CA_CITY_ALIASES = {"stoney creek":"hamilton", "laval":"montreal", "saint eustache":"eustache", "north york":"toronto", "innisfil":"toronto", "rocky view county":"calgary", "strathcona county":"edmonton", "surrey":"achbc"};
    city = CA_CITY_ALIASES[city] || city;
    const auc = String(lot.auction || "").toLowerCase().includes("iaai") ? "iaai" : "copart";
    const byA = locs.filter(l => String(l.auction || "").toLowerCase() === auc);
    let hit = byA.find(l => city && String(l.name).toLowerCase().includes(city));
    if(!hit && city) hit = locs.find(l => String(l.name).toLowerCase().includes(city)); // город из другой сети — тарифы сравнимы
    if(!hit && prov) hit = byA.filter(l => l.province === prov).sort((a, b) => (a.dispatchSuvCad || 0) - (b.dispatchSuvCad || 0))[0];
    if(!hit && prov) hit = locs.find(l => l.province === prov);
    if(hit) return Object.assign({}, hit);
    return {name:prov ? `Канада (${prov})` : "Канада", province:prov, zone:prov === "BC" ? "bc" : "east", dispatchSuvCad:0, dispatchPickupCad:0};
  }

  function calcCanadaLotTotal(lot, options, caLoc){
    // Ставка канадских аукционов — в CAD; весь расчёт ведём в USD по Non-Cash
    // курсу TD Bank (тот же, что на ix0.apps.td.com/en/fxcal)
    const bidCad = Number(options.bid != null ? options.bid : (lot.currentBid || lot.buyNow || 0));
    const cadUsd = Number(liveRates.cadUsd) > 0 ? Number(liveRates.cadUsd) : 0.6923;
    const bid = Math.round(bidCad * cadUsd);
    const kind = options.vehicleType || vehicleKind(lot);
    const fuel = options.fuel || mapFuel(lot.fuel, false, lot);
    const engineLiters = options.engineLiters != null ? Number(options.engineLiters) : numberFromEngine(lot.engine);
    const usdMdl = Number(options.usdMdl) > 0 ? Number(options.usdMdl) : liveRates.usdMdl;
    const eurMdl = Number(options.eurMdl) > 0 ? Number(options.eurMdl) : liveRates.eurMdl;
    const auctionFee = auctionFeeFor(bid, lot.auction, true); // Канада — без надбавки US_AUCTION_FEE_SURCHARGE
    const ip = kind === "pickup" || kind === "vanLarge";
    const green = ["hybrid","phev","electric"].includes(fuel);
    const zone = caLoc.zone || "east";
    const offsiteFee = options.offsite ? 100 : 0; // Offsite / Sublot — как в полном калькуляторе
    const dispatchBase = zone === "bc" ? 1700 : Math.round((ip ? caLoc.dispatchPickupCad : caLoc.dispatchSuvCad) * 0.90);
    const dispatch = dispatchBase ? dispatchBase + offsiteFee : 0;
    const bankFee = zone === "bc" || !dispatchBase ? 0 : 100;
    const keeper = 300;
    const ocean = (ip ? 1170 : 950) + (green ? 150 : 0) + (kind === "minivan" ? 100 : 0);
    const road = kind === "crossover" ? 1750 : (kind === "sedan" || kind === "moto" || kind === "atv") ? 1600 : 1900;
    const insurance = Math.max(100, (bid + auctionFee) * 0.01);
    const service = (window.ApexCalc ? Math.round(window.ApexCalc.companyFeeFor(bid, auctionFee)) : 300);
    const paymentFee = options.paymentFee === false ? 0 : (window.ApexCalc ? Math.round(window.ApexCalc.paymentFeeFor(bid, auctionFee)) : Math.max(50, (bid + auctionFee) * 0.01));
    const brokerUtilMdl = options.paymentFee === false ? 0 : 2000; // брокер + утиль сбор, фикс 2000 MDL, при оплате в MDL
    const canadaFee = Math.max(300, bid * 0.02);
    const exportDocs = options.exportDocs ? 400 : 0;
    const customsBaseMdl = (bid + auctionFee + ocean) * usdMdl;
    // У мото — НДС 27% (не 20%) от (ставка + сбор + СУША), суша в Канаде — dispatch (до терминала
    // в Монреале/BC), аналог «land» в США (05.10.2026, Федор, синхронно с calc-core.js/script.js).
    const landBaseMdl = (bid + auctionFee + dispatch) * usdMdl;
    const year = options.year != null ? Number(options.year) : (Number(lot.year) || new Date().getFullYear());
    const c = window.ApexCalc ? window.ApexCalc.customsMdl(customsBaseMdl, customsBaseMdl, {vehicleType:kind, fuel, engineLiters, year, landBaseMdl, curbKg:options.curbKg}) : {total:0};
    const customsUsd = Math.round(c.total / usdMdl);
    const usdPart = bid + auctionFee + dispatch + bankFee + keeper + ocean + road + canadaFee + insurance + service + exportDocs + paymentFee;
    const totalMdl = usdPart * usdMdl + c.total + brokerUtilMdl;
    const total = Math.round(totalMdl / usdMdl);
    return {
      canada:true, bidCad, cadUsd, bid, auctionFee, dispatch, bankFee, keeper, ocean, road,
      canadaFee:Math.round(canadaFee), insurance:Math.round(insurance), service, exportDocs, paymentFee,
      brokerUsd:Math.round(brokerUtilMdl / usdMdl),
      customsUsd, total, totalMdl:Math.round(totalMdl), totalEur:Math.round(totalMdl / eurMdl),
      kind, green, usdMdl, eurMdl,
      dispatchRoute:`${caLoc.name ? String(caLoc.name).replace(/^(Copart|IAA[AI]?)\s*/i, "") : L("Канада")} → ${L("Монреаль")}`,
      seaRoute:`${L("Монреаль")} → ${L("Клайпеда")} → ${L("Кишинёв")}`
    };
  }

  // ---- «Куда доставить» на странице лота (22.12.2026, Федор: «на странице лота сделай также выбор в какую страну») ----
  // Как в калькуляторе на главной: Молдова — под ключ (как раньше) или порт назначения (Европа, Кавказ, Ближний Восток, Африка): без растаможки Молдовы и дороги до Кишинёва.
  // Цены моря до портов — в ApexCalc.DEST_SEA (пока пусто → «по запросу»); у канадских лотов море до Клайпеды уже входит в расчёт.
  const DEST_GROUPS = {eu:"Европа, до порта", cau:"Кавказ, до порта", me:"Ближний Восток, до порта", af:"Африка, до порта"};
  function destPorts(){ return (window.ApexCalc && Array.isArray(window.ApexCalc.DEST_PORTS)) ? window.ApexCalc.DEST_PORTS : []; }
  function destSelectHtml(lot){
    let ports = destPorts(); if(!ports.length) return "";
    // Лот из Канады: в списке только порты, где есть цена моря из Канады (Федор 24.12.2026: «убери, где нет цен»)
    if(lot && findCanadaLocation(lot) && window.ApexCalc && window.ApexCalc.destSeaCaFor) ports = ports.filter(p => window.ApexCalc.destSeaCaFor(p.key, "sedan", "gasoline", 10000) != null);
    return `<label class="calcOptColV1 calcDestV1"><span>${L("Куда доставить")}</span>
            <select id="lotCalcDest" data-calc-input class="calcSelectV2">
              <option value="md" selected>${L("Молдова, Кишинёв (под ключ)")}</option>
              ${Object.keys(DEST_GROUPS).map(g => { const ps = ports.filter(x => x.group === g); return ps.length ? `<optgroup label="${escapeHtml(L(DEST_GROUPS[g]))}">${ps.map(x => `<option value="${x.key}">${escapeHtml(L(x.label))} (${escapeHtml(L(x.country))})</option>`).join("")}</optgroup>` : ""; }).join("")}
            </select>
          </label>`;
  }
  function calcPortLotTotal(lot, options){
    const info = (window.ApexCalc && window.ApexCalc.destPortInfo && window.ApexCalc.destPortInfo(options.dest)) || {key:options.dest, label:String(options.dest), country:""};
    const caLoc = findCanadaLocation(lot);
    const usdMdl = Number(options.usdMdl) > 0 ? Number(options.usdMdl) : liveRates.usdMdl;
    const eurMdl = Number(options.eurMdl) > 0 ? Number(options.eurMdl) : liveRates.eurMdl;
    let c;
    if(caLoc){
      const b = calcCanadaLotTotal(lot, {...options, dest:undefined, paymentFee:false}, caLoc);
      // Канада → порты ЕС (Клайпеда 950, Роттердам 750, Бремерхафен 750 = себестоимость) + наша математика (+$300, надбавки за тип) — ApexCalc.destSeaCaFor
      const sea = window.ApexCalc.destSeaCaFor ? window.ApexCalc.destSeaCaFor(info.key, b.kind, b.green ? "hybrid" : "gasoline", b.bid, lot.make, lot.model, lot.title) : null;
      const known = b.bid + b.auctionFee + b.dispatch + b.bankFee + b.keeper + b.canadaFee + b.insurance + b.exportDocs + b.service + (sea || 0);
      c = {isPort:true, isCaPort:true, destInfo:info, bid:b.bid, bidCad:b.bidCad, cadUsd:b.cadUsd, auctionFee:b.auctionFee, dispatch:b.dispatch, bankFee:b.bankFee, canadaFee:b.canadaFee, keeper:b.keeper,
        insurance:b.insurance, exportDocs:b.exportDocs, service:b.service, sea, seaAsk:sea == null, total:Math.round(known), kind:b.kind, green:b.green, usdMdl, eurMdl,
        dispatchRoute:b.dispatchRoute, seaRoute:`${L("Монреаль")} → ${L(info.label)}`};
      if(sea != null && window.ApexCalc.destCustomsFor){
        const cu = window.ApexCalc.destCustomsFor(info.key, {baseUsd:b.bid + b.auctionFee + b.dispatch + b.bankFee + b.keeper + b.canadaFee + sea, vehicleType:b.kind, usdEur:usdMdl / eurMdl});
        if(cu){ c.customs = cu; c.total = Math.round(known + cu.totalUsd); }
      }
    }else{
      const bid = Number(options.bid != null ? options.bid : (lot.currentBid || lot.buyNow || 0));
      const kind = options.vehicleType || vehicleKind(lot);
      const fuel = options.fuel || mapFuel(lot.fuel, !!options.green, lot);
      const loc = findLotLocation(lot);
      const r = window.ApexCalc.computePort({lotPrice:bid, auction:String(lot.auction || "copart").toLowerCase(), vehicleType:kind, fuel, location:loc,
        offsite:!!options.offsite, exportDocs:!!options.exportDocs, insurance:true, dest:info.key,
        make:lot.make, model:lot.model, title:lot.title, usdMdl, eurMdl});
      const known = r.knownUsd, sea = r.sea;
      c = {isPort:true, destInfo:info, bid:r.lot, auctionFee:r.auctionFee, land:r.land, sea, seaAsk:sea == null, insurance:Math.round(r.insurance), exportDocs:r.exportDocs, service:Math.round(r.company),
        customs:r.customs, total:Math.round(known + (sea || 0) + (r.customs ? r.customs.totalUsd : 0)), kind, green:["hybrid","phev","electric"].includes(fuel), usdMdl, eurMdl,
        port: (loc && loc.portLabel) || (window.ApexCalc.SEA && window.ApexCalc.SEA[r.usPort] && window.ApexCalc.SEA[r.usPort].label) || "", landMissing: !loc, landApprox: !!(loc && loc.approx), landWhere: loc ? String(loc.displayName || loc.location || "") : "",
        landRoute: landRouteLabel(lot), seaRoute: `${L(info.label)}`};
    }
    c.totalMdl = Math.round(c.total * usdMdl); c.totalEur = Math.round(c.totalMdl / eurMdl);
    return c;
  }

  function calcLotTotal(lot, options = {}){
    if(options.dest && options.dest !== "md" && window.ApexCalc && window.ApexCalc.computePort) return calcPortLotTotal(lot, options);
    const caLoc = findCanadaLocation(lot);
    if(caLoc) return calcCanadaLotTotal(lot, options, caLoc);
    const bid = Number(options.bid != null ? options.bid : (lot.currentBid || lot.buyNow || 0));
    const kind = options.vehicleType || vehicleKind(lot);
    const fuel = options.fuel || mapFuel(lot.fuel, !!options.green, lot);
    const loc = findLotLocation(lot);
    const engineLiters = options.engineLiters != null ? Number(options.engineLiters) : numberFromEngine(lot.engine);
    const usdMdl = Number(options.usdMdl) > 0 ? Number(options.usdMdl) : liveRates.usdMdl;
    const eurMdl = Number(options.eurMdl) > 0 ? Number(options.eurMdl) : liveRates.eurMdl;
    const year = options.year != null ? Number(options.year) : (Number(lot.year) || new Date().getFullYear());
    const r = (window.ApexCalc && window.ApexCalc.compute) ? window.ApexCalc.compute({
      lotPrice:bid, auction:String(lot.auction || "copart").toLowerCase(),
      vehicleType:kind, fuel, engineLiters,
      year,
      insurance:options.insurance !== false, exportDocs:!!options.exportDocs, offsite:!!options.offsite,
      paymentFee:options.paymentFee !== false,
      curbKg:options.curbKg,
      location:loc, usdMdl, eurMdl
    }) : null;
    if(!r){
      const auctionFee = auctionFeeFor(bid, lot.auction);
      return {bid, auctionFee, land:0, sea:0, insurance:0, exportDocs:0, service:300, paymentFee:0, brokerUsd:0, customsUsd:0,
        total:bid + auctionFee, totalMdl:0, totalEur:0, kind, green:false, usdMdl, eurMdl,
        landRoute:landRouteLabel(lot), seaRoute:seaRouteLabel(lot)};
    }
    return {
      bid:r.lot, auctionFee:r.auctionFee, land:r.land, sea:r.sea,
      insurance:Math.round(r.insurance), exportDocs:r.exportDocs, service:Math.round(r.company), paymentFee:Math.round(r.paymentFee),
      brokerUsd:Math.round((r.brokerUtilMdl || 0) / usdMdl),
      customsUsd:Math.round(r.customsUsd), total:Math.round(r.totalUsd),
      totalMdl:Math.round(r.totalMdl), totalEur:Math.round(r.totalEur),
      kind, green:["hybrid","phev","electric"].includes(fuel), usdMdl, eurMdl,
      port: loc ? (r.port || "") : "",
      landMissing: !loc, landApprox: !!(loc && loc.approx), landWhere: loc ? String(loc.displayName || loc.location || "") : "",
      landRoute: r.route || landRouteLabel(lot),
      seaRoute: r.port ? `${r.port} → ${L("Кишинёв")}` : seaRouteLabel(lot)
    };
  }

  // ---- Цена «под ключ» на карточке и бюджет (25.09.2026) ----
  const turnkeyCache = new Map();
  function turnkeyFor(lot, bid){
    try{
      const key = `${lot.id}|${bid}`;
      if(turnkeyCache.has(key)) return turnkeyCache.get(key);
      const t = Number(calcLotTotal(lot, {bid, insurance:true}).total) || 0;
      if(turnkeyCache.size > 3000) turnkeyCache.clear();
      turnkeyCache.set(key, t); return t;
    }catch(e){ return 0; }
  }
  // Максимальная ставка (в валюте лота: CAD у канадских), при которой цена под ключ не выше бюджета; -1 — не влезает даже при нулевой ставке
  const budgetMaxCache = new Map();
  function budgetMaxBid(lot, budget){
    const key = `${lot.id}|${budget}`;
    if(budgetMaxCache.has(key)) return budgetMaxCache.get(key);
    let res = -1;
    try{
      if(turnkeyFor(lot, 0) <= budget){
        let lo = 0, hi = Math.ceil(budget * (findCanadaLocation(lot) ? 1.6 : 1));
        while(hi - lo > 25){ const mid = Math.floor((lo + hi) / 2); if(turnkeyFor(lot, mid) <= budget) lo = mid; else hi = mid; }
        res = Math.floor(lo / 50) * 50;
        if(res < 300) res = -1;   // потолок ставки меньше $300 — по такой цене лотов не бывает
      }
    }catch(e){ res = 0; }
    if(budgetMaxCache.size > 3000) budgetMaxCache.clear();
    budgetMaxCache.set(key, res); return res;
  }
  function budgetValue(){
    const v = Number(document.querySelector('#auctionFiltersForm [name="budget"]')?.value);
    return Number.isFinite(v) && v >= 1000 ? Math.round(v) : 0;
  }
  function budgetApplies(){ return budgetValue() > 0 && state.tab !== "archived" && state.tab !== "favorites"; }
  // Лот подходит, если текущая ставка (или цена выкупа) не выше потолка ставки под бюджет; лоты без ставок подходят
  function lotFitsBudget(lot){
    const b = budgetValue(); if(!b || lotSaleState(lot).isSold) return true;
    const max = budgetMaxBid(lot, b); if(max < 0) return false;
    const cur = Number(lot.currentBid) || 0, bn = Number(lot.buyNow) || 0;
    return cur <= max || (bn > 0 && bn <= max);
  }

  // Иллюстрация «следы шин» для пустых состояний (своя, векторная; тот же приём, что у Manheim, но в наших цветах)
  function trackArt(){
    const A = "M46 132 C26 108 112 104 92 76 C76 54 150 56 124 24 C116 14 150 10 160 4";
    const B = "M74 134 C54 112 140 106 118 78 C104 58 176 58 150 28 C142 18 170 12 176 6";
    return `<svg class="trackArtV1" viewBox="0 0 220 140" width="300" height="191" aria-hidden="true" focusable="false">
      <defs><mask id="trackMaskV1" maskUnits="userSpaceOnUse" x="0" y="0" width="220" height="140">
        <path class="trackRevV1" d="${A}" pathLength="100" fill="none" stroke="#fff" stroke-width="40"/>
        <path class="trackRevV1" d="${B}" pathLength="100" fill="none" stroke="#fff" stroke-width="40"/>
      </mask></defs>
      <g mask="url(#trackMaskV1)" fill="none">
        <path d="${A}" stroke="currentColor" stroke-width="12" stroke-dasharray="3.4 2" opacity=".92"/>
        <path d="${B}" stroke="currentColor" stroke-width="12" stroke-dasharray="3.4 2" opacity=".92"/>
        <path d="${A}" stroke="var(--aSurf,#fff)" stroke-width="1.8"/>
        <path d="${B}" stroke="var(--aSurf,#fff)" stroke-width="1.8"/>
      </g>
      <g class="trackSplatV1" fill="#ed0012">
        <circle cx="46" cy="134" r="3.4"/><circle cx="34" cy="128" r="1.8"/><circle cx="58" cy="138" r="1.3"/><circle cx="26" cy="136" r="1.1"/>
        <circle cx="84" cy="136" r="2.6"/><circle cx="96" cy="131" r="1.4"/><circle cx="104" cy="137" r="1"/>
      </g>
    </svg>`;
  }

  // Пустая выдача: вместо тупика — кнопки «убрать этот фильтр» по каждому активному чипу
  function showRecovery(){
    const box = $("#auctionMessage"); if(!box || state.tab === "favorites") return;
    try{ activeChips = activeFilterChips(); }catch(e){}
    const typed = String($("#auctionSmartSearch")?.value || "").trim().slice(0, 60);
    if(!activeChips.length && !typed) return;
    const hint = document.createElement("div"); hint.className = "rcBoxV1";
    const btns = activeChips.map((c, i) => `<button type="button" class="rcChipV1" data-rc="${i}">${escapeHtml(c.label)} <span aria-hidden="true">×</span></button>`).join("");
    // 15.12.2026 (аналитика: 74 человека за неделю увидели «ничего не найдено»): помимо «убрать условие» — «напишите, что ищете, подберём вручную»
    // (Telegram/WhatsApp с готовым текстом: что искал человек). Такой запрос — и есть спрос, который мы потом предлагаем в канале.
    const what = [typed, ...activeChips.map(c => c.label)].filter(Boolean).join(", ").slice(0, 220);
    const msg = encodeURIComponent(`${L("Здравствуйте! Ищу авто")}: ${what}. ${L("Подберите варианты, пожалуйста.")}`);
    hint.innerHTML = `${trackArt()}${btns ? `<div class="rcHeadV1">${escapeHtml(L("Попробуйте убрать условие:"))}</div><div class="rcChipsV1">${btns}<button type="button" class="rcResetV1" data-rc="all">${escapeHtml(L("Сбросить всё"))}</button></div>` : ""}
      <div class="rcAskV1"><b>${escapeHtml(L("Не нашли нужное?"))}</b><span>${escapeHtml(L("Напишите, что ищете — подберём вручную и пришлём варианты."))}</span>
        <div class="calcMsgRowV1"><a class="calcMsgBtnV1 isTgV1" href="https://t.me/${TG_USER}?text=${msg}" target="_blank" rel="noopener">${TG_ICO}<span>${escapeHtml(L("Написать в Telegram"))}</span></a><a class="calcMsgBtnV1 isWaV1" href="https://api.whatsapp.com/send?phone=${WA_PHONE}&text=${msg}" target="_blank" rel="noopener">${WA_ICO}<span>WhatsApp</span></a></div></div>`;
    box.appendChild(hint);
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("#auctionMessage [data-rc]"); if(!b) return;
    if(b.dataset.rc === "all"){ $("#resetFiltersBtn")?.click(); return; }
    const c = activeChips[Number(b.dataset.rc)]; if(!c) return;
    c.remove(); state.page = 1; state.displayPage = 1; loadLots();
  });

  function setMessage(text){
    const box = $("#auctionMessage");
    box.hidden = !text;
    box.textContent = text || "";
  }

  const DB_ICONS = {
    // молоток (ставка) и ценник (выкуп) — для бейджей цен как у DreamBid
    gavel:'<path d="M12.6 3.9l7.5 7.5-3.6 3.6-7.5-7.5z"/><path d="M13.7 12.2L4.8 21.1"/><path d="M3.5 21.5h8"/>',
    tag:'<path d="M20.6 13.4L13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    engine:'<path d="M6.5 9h3l1-2h4l1 2h2.5v9h-11.5z"/><path d="M6.5 12H4v4h2.5M18 12h2.5v4H18M11 5.5h3"/>',
    odo:'<circle cx="12" cy="13" r="7"/><path d="M12 13l3.5-2.5M12 4v1M5 13H4M20 13h-1"/>',
    damage:'<path d="M14.5 5.6a3.4 3.4 0 0 0-.7 3.8L5 18l1 1 8.6-8.6a3.4 3.4 0 0 0 3.8-.7 3.4 3.4 0 0 0 .8-3.6l-2 2-1.8-1.8 2-2a3.4 3.4 0 0 0-1.7.5z"/>',
    doc:'<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>',
    pin:'<path d="M12 21s6-5.3 6-10a6 6 0 1 0-12 0c0 4.7 6 10 6 10z"/><circle cx="12" cy="11" r="2"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/>',
    clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    chart:'<path d="M4 19V5M4 19h16"/><path d="M7 14l3-3 3 2 4-5"/>',
    check:'<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.4l2.4 2.4 5-5"/>',
    warn:'<path d="M12 4l8.5 15H3.5z"/><path d="M12 10v4M12 16.5v.5"/>',
    q:'<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.4 2.4 0 1 1 3.3 2.2c-.8.4-1 .9-1 1.6M12 16v.5"/>',
    bell:'<path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 7.5H4c0-1 2-2.5 2-7.5z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    bellOff:'<path d="M6 9a6 6 0 0 1 9.4-4.9M18 9c0 5 2 6.5 2 7.5H7M10 20a2 2 0 0 0 4 0"/><path d="M4 4l16 16"/>',
    star:'<path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
    trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    vin:'<rect x="3" y="7" width="18" height="10" rx="1"/><path d="M6 10v4M9 10v4M12 10v4M15 10v4M18 10v4"/>',
    zoom:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4M11 8v6M8 11h6"/>',
    play:'<circle cx="12" cy="12" r="9"/><path d="M10 9l5 3-5 3z" fill="currentColor" stroke="none"/>',
    excl:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.2M12 16v.4"/>',
    dot:'<circle cx="12" cy="12" r="7.5"/><path d="M8.5 12h7"/>',
    ext:'<path d="M14 5h5v5M19 5l-7 7M11 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5"/>',
    copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    gem:'<path d="M5 9L12 2l7 7M5 9l7 13 7-13H5z"/>',
    key:'<circle cx="7.5" cy="15.5" r="4.5"/><path d="M11 12l8-8M16 4l2 2M14 6l2 2"/>',
    drive:'<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2"/>',
    fuel:'<path d="M3 22V8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14"/><path d="M3 22h12"/><path d="M15 10h2a2 2 0 0 1 2 2v3a1 1 0 0 0 1 1h0a1 1 0 0 0 1-1V9l-3-3"/><path d="M3 14h12"/>',
    person:'<circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/>',
    note:'<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/><path d="M12 20h9"/>'
  };
  // 28.09.2026 (Федор: «иконки можно сделать более сочные», сравнение с DreamBid — у них цветные
  // иконки на плашках, у нас были тонкие однотонно-серые): жирнее штрих (1.6→2) — плюс цветные
  // «плашки»-подложки под иконками спеков/чеков в auctions.css (.dbSpecs .dbIco/.dbCheck.* .dbIco).
  function dbIco(name){
    return `<svg class="dbIco" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DB_ICONS[name] || ""}</svg>`;
  }
  function dbDate(value, withYear){
    if(!value) return L("Дата аукциона не назначена");
    const d = new Date(value);
    if(Number.isNaN(d.getTime())) return String(value).slice(0, 16);
    const lang = window.APEX_LANG || "ru";
    const loc = lang === "ro" ? "ro-RO" : lang === "en" ? "en-US" : "ru-RU";
    const opts = {weekday:"short", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"};
    if(withYear) opts.year = "numeric";
    return d.toLocaleString(loc, opts);
  }
  // Компактная дата «27.09» — для мест, где полный формат dbDate (день недели + месяц + время) слишком длинный.
  function shortDate(value){
    const d = new Date(value);
    if(Number.isNaN(d.getTime())) return "";
    return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  // «2 мес. 20 дн. назад» — как у BidCars рядом с датой сыгравшего аукциона (Федор 28.09.2026: «полезная
  // штука»). Календарный диффф (не просто ms/86400000): год+месяц+день, чтобы «20 дней» не гуляло из-за
  // длины месяца. >0 лет — показываем лет+месяцев (дни в этом масштабе не важны), иначе месяцы+дни,
  // <1 месяца — только дни, <1 дня — часы, <1 часа — «только что». Будущая дата (аукцион ещё не сыграл) → "".
  function timeAgoRu(value){
    const then = new Date(value);
    if(Number.isNaN(then.getTime())) return "";
    const now = new Date();
    if(then.getTime() > now.getTime()) return "";
    // 25.12.2026 (аудит): разница по календарным суткам давала «1 дн. назад» для лота, сыгравшего 5 часов назад (вчера 21:00 → сегодня 02:00)
    if(now.getTime() - then.getTime() < 86400000){
      const h = Math.floor((now.getTime() - then.getTime()) / 3600000);
      return h > 0 ? `${h} ${L("ч.")} ${L("назад")}` : L("только что");
    }
    let years = now.getFullYear() - then.getFullYear();
    let months = now.getMonth() - then.getMonth();
    let days = now.getDate() - then.getDate();
    if(days < 0){ months -= 1; days += new Date(now.getFullYear(), now.getMonth(), 0).getDate(); }
    if(months < 0){ years -= 1; months += 12; }
    if(years > 0) return `${years} ${L("г.")}${months > 0 ? ` ${months} ${L("мес.")}` : ""} ${L("назад")}`;
    if(months > 0) return `${months} ${L("мес.")}${days > 0 ? ` ${days} ${L("дн.")}` : ""} ${L("назад")}`;
    if(days > 0) return `${days} ${L("дн.")} ${L("назад")}`;
    const hours = Math.floor((now.getTime() - then.getTime()) / 3600000);
    return hours > 0 ? `${hours} ${L("ч.")} ${L("назад")}` : L("только что");
  }
  function dbOdo(text, lang){
    // Пробег не пришёл из фида (пусто/0) — так и пишем, а не прячем строку (Федор 25.09.2026)
    if(!text) return L("Пробег не указан", lang);
    const num = Number(String(text).replace(/[^\d.]/g, ""));
    if(!num) return L("Пробег не указан", lang);
    // «1 mi» — заглушка аукциона, а 999 999 — «нет данных» у площадки, а не реальный пробег
    if(num <= 5 || num >= 999999) return L("Пробег не указан", lang);
    const fmt = v => Math.round(v).toLocaleString("ru-RU");
    if(/mi/i.test(text)) return `${fmt(num)} ${L("миль", lang)} ≈ ${fmt(num * 1.609344)} ${L("км", lang)}`;
    // Канадские лоты: одометр уже в км (как на Copart CA) — показываем км, мили справочно
    return `${fmt(num)} ${L("км", lang)} ≈ ${fmt(num / 1.609344)} ${L("миль", lang)}`;
  }
  // Пояснение статуса одометра (Федор 09.10.2026, BMW X3 PHEV IAAI 45480723): аукцион сам пишет
  // «1 mi (Not Actual)» вместо реального показания — это заглушка их фида, не наш баг (видно на
  // самой площадке: «76,377 mi (Not Actual)», а в НАШЕМ фиде на это же авто odometer.mi=1 —
  // провайдер не передаёт точное число для таких лотов, настоящего пробега у нас нет).
  // Раньше «Пробег не указан» выглядело как наша недоработка, хотя причина — у площадки
  // одометр помечен ненадёжным; теперь явно говорим это, а не молчим.
  function odoStatusNote(status){
    const s = String(status || "").toLowerCase();
    if(!s || /^actual$/.test(s) || /факт/.test(s)) return "";
    if(/not_actual|tmu/.test(s)) return L("Одометр помечен как неточный у площадки");
    if(/exceed/.test(s)) return L("Пробег превышает предел одометра");
    if(/exempt/.test(s)) return L("Площадка не указывает пробег для этого авто");
    return tc(status);
  }
  // "Live скоро начнётся" only within 1 hour of the start; otherwise hide the line.
  // 08.12.2026 (Федор: Audi Q5 IAAI 46601835 и A5 46474338 — торги на IAAI давно прошли, а у нас «Текущая ставка $13 700», ползунок «Сколько ставить»
  // и «Оставить заявку»): фид отдаёт результат с лагом. Если дата торгов прошла и лот в очереди онлайн-аукциона уже должен был отыграть
  // (старт + №лота × темп × 1.3 + 10 мин, как live_until на сервере; без номера — 3 ч), а продажи/«не продан» в данных нет — честно пишем «торги прошли».
  // Продан/завершён, а суммы в данных нет, при этом ставка обновлялась в день торгов (bid_updated_at ≥ даты торгов) → ставка БЫЛА, цену фид не отдал (Copart).
  // Тогда нельзя писать «Ставок не было» (Федор 08.12.2026, Copart Jetta 71240436: у DreamBid финал $4 400, на утверждении).
  function bidExistsUnknown(lot){
    const t = lot && lot.auctionDate ? Date.parse(lot.auctionDate) : NaN, u = lot && lot.bidUpdatedAt ? Date.parse(lot.bidUpdatedAt) : NaN;
    return Number.isFinite(t) && Number.isFinite(u) && u >= t - 10 * 60e3;
  }
  function auctionOver(lot){
    const t = lot && lot.auctionDate ? new Date(lot.auctionDate).getTime() : NaN;
    if(!Number.isFinite(t) || t > Date.now()) return false;
    const run = Number(lot.runNo) || 0;
    const pace = lot.auction === "iaai" ? 30 : 60;
    const win = lot.timed ? 90 * 60e3 : (run > 0 ? Math.min(3 * 3600e3, (run * pace * 1.3 + 600) * 1000) : 3 * 3600e3);
    return Date.now() > t + win;
  }
  // 13.12.2026 (Федор, BMW X3 M Competition Copart 95628975: торги 6 мар., не продан, а на странице «Текущая ставка», «Сколько ставить» и «есть риск переплатить»):
  // у лота с прошедшими торгами (не продан / ждём результат / Timed закрыт) нет «текущей ставки» и нечего планировать.
  // 13.12.2026 (Федор): на КАЖДОМ лоте из архива (продан / торги прошли) заметная кнопка «Удалить историю VIN» —
  // человек ищет свой VIN в Google, попадает на страницу машины и просит убрать историю (заявка менеджеру, см. /vin-remove).
  // 14.12.2026: на ПК кнопка стоит в правой колонке под карточкой «Продано» (cls dDelVinCalcV1), на телефоне — в шапке (dDelVinHdrV1).
  function delVinHtml(lot, cls){
    const v = String(lot.vin || "").toUpperCase();
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) return "";
    const st = lotSaleState(lot);
    if(!(st.isSold || st.notSold || lotAuctionEnded(lot))) return "";
    const hint = escapeHtml(L("Скрыть торги и продажи этой машины на сайте"));
    return `<div class="dDelVinRowV1 ${cls}"><a class="dDelVinBtnV1" href="/vin-remove?vin=${escapeHtml(v)}${window.APEX_LANG === "ro" || window.APEX_LANG === "en" ? "&lang=" + window.APEX_LANG : ""}" rel="nofollow" title="${hint}">${dbIco("trash")}<span>${L("Удалить историю VIN")}</span></a><small>${hint}</small></div>`;
  }
  // 14.12.2026 (Федор: «всё растянуто и раскинуто»): на ПК (≥1360px) «Статистика продаж похожих» переезжает в сетку под две левые колонки,
  // а личная заметка — под карту повреждений (карта стоит сразу под фото и миниатюрами; без карты заметка остаётся на своём месте).
  // «Аукцион» остаётся в средней колонке под остальными блоками. Ниже 1360px (планшет/телефон) всё стоит как раньше — порядок блоков там
  // задан CSS по исходной разметке, поэтому при сужении окна блоки возвращаются на свои места.
  const lotColsMQ = window.matchMedia ? window.matchMedia("(min-width:1360px)") : null;
  function lotColsLayout(){
    const gal = document.querySelector(".detailGalleryV1"), center = document.querySelector(".lotDetailCenterV1");
    if(!gal || !center) return;
    const note = document.querySelector(".dNoteV1"), stats = document.getElementById("lotStatsV1"), map = gal.querySelector(".dmgMapV1"), grid = gal.parentNode;
    if(!note) return;
    const wide = !!(lotColsMQ && lotColsMQ.matches);
    if(!note._ph){   // метки исходных мест
      note._ph = document.createComment("note"); note.before(note._ph);
      if(stats){ stats._ph = document.createComment("stats"); stats.before(stats._ph); }
    }
    if(wide){
      if(map && note.previousElementSibling !== map) map.after(note);
      // «Статистика продаж похожих» — под фото и характеристиками (две левые колонки), справа остаётся калькулятор на всю высоту
      if(stats && stats.parentNode !== grid) grid.appendChild(stats);
    }else{
      if(note._ph.parentNode && note.previousSibling !== note._ph) note._ph.after(note);
      if(stats && stats._ph && stats._ph.parentNode && stats.parentNode === grid) stats._ph.after(stats);
    }
  }
  if(lotColsMQ){ const onMQ = () => { try{ lotColsLayout(); lotCalcStick(); }catch(_){} }; lotColsMQ.addEventListener ? lotColsMQ.addEventListener("change", onMQ) : lotColsMQ.addListener(onMQ); }
  // Калькулятор справа «липнет» к окну: он выше экрана, поэтому верх считаем отрицательным (низ упирается в нижний край окна) —
  // пока читаешь статистику слева, видны итог и кнопка «Оставить заявку». Пересчёт — при смене размера окна/самого калькулятора.
  let calcStickRO = null;
  function lotCalcStick(){
    const calc = document.querySelector(".lotDetailGridV1 > .lotCalcV2"), grid = document.querySelector(".lotDetailGridV1");
    if(!calc || !grid) return;
    const wide = !!(lotColsMQ && lotColsMQ.matches);
    const set = () => { const h = calc.offsetHeight; grid.style.setProperty("--calcTop", Math.min(72, Math.round(window.innerHeight - h - 16)) + "px"); };
    if(calcStickRO){ try{ calcStickRO.disconnect(); }catch(_){} calcStickRO = null; }
    if(!wide){ grid.style.removeProperty("--calcTop"); return; }
    set();
    if(window.ResizeObserver){ calcStickRO = new ResizeObserver(set); calcStickRO.observe(calc); }
    if(!window._lotCalcStickWin){ window._lotCalcStickWin = true; window.addEventListener("resize", () => { try{ lotCalcStick(); }catch(_){} }); }
  }
  function lotAuctionEnded(lot){
    if(!lot) return false;
    const st = lotSaleState(lot);
    if(st.notSold) return true;
    const t = lot.auctionDate ? new Date(lot.auctionDate).getTime() : NaN;
    if(!Number.isFinite(t) || t > Date.now()) return false;
    if(lot.timed) return t < Date.now() - 90 * 60e3;
    return auctionOver(lot);
  }
  function dbLive(lot){
    const s = String(lot.statusName || lot.lotStatus || "").toLowerCase();
    const dd = lot.auctionDate ? new Date(lot.auctionDate) : null;
    const upcoming = dd && !Number.isNaN(dd.getTime()) && dd.getTime() > Date.now();
    if(!upcoming && /sold|завер|not_sold/.test(s)) return ["Торги завершены", "done"];
    if(/buy/.test(s)) return ["Купить сейчас", "buy"];
    const d = lot.auctionDate ? new Date(lot.auctionDate) : null;
    if(d && !Number.isNaN(d.getTime())){
      const diff = d.getTime() - Date.now();
      if(diff <= 0 && diff > -3 * 3600 * 1000) return auctionOver(lot) ? ["", ""] : ["Идут торги", "live"];
      if(diff > 0 && diff <= 3600 * 1000) return ["Live скоро начнётся", "soon"];
      return ["", ""];
    }
    // 27.10.2026 (Федор: лоты БЕЗ даты торгов показывались «Идут торги»): раньше без auctionDate
    // был запасной матч «статус текстом содержит live/active/идут» — источники (фид, Eridan-доп.
    // источник) иногда кладут в статус такой текст без всякой связи с реальным временем торгов.
    // «Идут торги прямо сейчас» без даты физически не проверить — без даты бейдж не показываем.
    return ["", ""];
  }
  // Condition → Russian label + tone + icon. Full AuctionsAPI enum:
  // 0 run_and_drives, 1 for_repair, 2 to_be_dismantled, 3 not_run, 4 used,
  // 5 unconfirmed, 6 engine_starts, 7 enhanced.
  function conditionInfo(raw){
    const t = String(raw || "").toLowerCase().replace(/[_-]+/g, " ").trim();
    if(!t) return {label:"—", tone:"neutral"};
    if(/run and drive|runs and drives|заводится и едет/.test(t))
      return {label:"Заводится и едет", tone:"good"};
    if(/engine start|стартует|^заводится$|заводится(?!.*едет)/.test(t))
      return {label:"Заводится", tone:"warn"};
    if(/to be dismantled|dismantl|на разбор/.test(t))
      return {label:"На разбор", tone:"bad"};
    if(/for repair|на запчаст|ремонт/.test(t))
      return {label:"На запчасти / ремонт", tone:"warn"};
    if(/unconfirmed|не подтвержд/.test(t))
      return {label:"Не подтверждено", tone:"neutral"};
    if(/^used$|^б ?\/? ?у$|^used /.test(t))
      return {label:"Б/у", tone:"neutral"};
    if(/enhanced|inop|non run|not run|stationary|не на ходу|не заводится/.test(t))
      return {label:"Не на ходу", tone:"neutral"};
    return {label: tc(raw), tone: statusTone(raw) || "neutral"};
  }
  // Auction brand badge — links straight to the lot on Copart/IAAI.
  function aucLinkBadge(lot){
    const a = lot.auction === "iaai" ? "iaai" : "copart";
    const word = a === "iaai" ? "IAAI" : "Copart";
    const href = lot.url || "#";
    return `<a class="aucMark aucMark--${a}" href="${escapeHtml(href)}" target="_blank" rel="noopener nofollow" title="Открыть лот ${escapeHtml(lot.lot || "")} на ${word}"><span class="aucWordV1">${word}</span>${dbIco("ext")}</a>`;
  }
  // Click-to-copy chip (VIN / lot number).
  function copyChip(value, label, cls, preIcon){
    if(!value) return `<span class="${cls}">${preIcon ? dbIco(preIcon) : ""}—</span>`;
    return `<span class="${cls} copyChipV1" role="button" tabindex="0" data-copy="${escapeHtml(value)}" title="${escapeHtml(label)}">${preIcon ? dbIco(preIcon) : ""}<span class="copyTextV1">${escapeHtml(value)}</span>${dbIco("copy")}</span>`;
  }
  function dbSpec(icon, value){
    if(!value) return "";
    return `<li class="dbSpec-${icon}">${dbIco(icon)}<span>${value}</span></li>`;
  }
  // 28.09.2026 (Федор: «иконки смущают… у нас все разные, не в один ряд» — сравнение с DreamBid, у них
  // в колонке чеков один и тот же кружок-галочка/восклицание, отличается только цвет). Раньше в чеках
  // карточки были ТЕМАТИЧЕСКИЕ иконки (ключ, человечек, бензоколонка) вперемешку со СТАТУСНЫМИ (галочка/
  // варн) — отсюда ощущение разнобоя. Единая точка: один и тот же значок на тон, без привязки к теме поля.
  // check — зелёный (good), dot (минус) — серый (neutral) или жёлтый (warn, напр. «Заводится»),
  // excl (восклицательный в круге) — жёлтый (warn) или красный (bad/перекуп). Одна форма на тон,
  // разный только цвет — bad раньше рисовался треугольником ("warn"-глиф), отличным от жёлтого excl.
  function toneIcon(tone){
    return tone === "good" ? "check" : tone === "bad" ? "excl" : tone === "warn" ? "excl" : "dot";
  }
  function dbCheck(label, value){
    if(value == null || value === "") return ""; // hide fields the API didn't provide
    const tone = statusTone(value) || "neutral";
    return `<li class="dbCheck ${tone}">${dbIco(toneIcon(tone))}<span><b>${escapeHtml(label)}:</b> ${escapeHtml(value)}</span></li>`;
  }
  function dbCondition(raw){
    const c = conditionInfo(raw);
    return `<li class="dbCheck ${c.tone}">${dbIco(toneIcon(c.tone))}<span><b>${L("Состояние:")}</b> ${escapeHtml(L(c.label))}</span></li>`;
  }
  function dbCheckFuel(raw, lot){
    if(!raw && !(lot && lot.fuelKind)) return "";
    let val = ruEnum(RU_FUEL, raw);
    const kindRu = fuelKindRu(lot);
    if(kindRu) val = kindRu;
    else if(lot && /hybrid|гибрид/i.test(String(raw)) && !/plug|phev/i.test(String(raw)) && window.ApexCalc && window.ApexCalc.isPluginHybrid && window.ApexCalc.isPluginHybrid(lot.make, lot.model, lot.title, lot.year)) val = "Plug-in гибрид";
    // Топливо — не проблема сама по себе, зелёная галочка для любого типа (Федор 29.09.2026: раньше бензин/дизель
    // шли серым «нейтральным» кружком, а электро/гибрид — цветными — бессистемно, будто с бензином что-то не так.
    return `<li class="dbCheck good dbFuelV1">${dbIco(toneIcon("good"))}<span><b>${L("Топливо:")}</b> ${escapeHtml(L(val))}</span></li>`;
  }
  function dbCheckSeller(raw){
    const val = raw ? tc(raw) : "";
    let display = val || "Неизвестен";
    const rental = isRentalName(display);
    if(rental) display = display.replace(/\s*·\s*(Страховая|Прокат)\s*$/i, "") + " · Прокат";
    const isInsurance = rental || isFleetName(display) || /страховая|insurance|geico|progressive|allstate|usaa|state farm|farmers|nationwide|liberty mutual|travelers|erie|metlife|kemper|csaa/i.test(display);
    const tone = isInsurance ? "good" : "neutral";
    return `<li class="dbCheck dbSellerV1 ${tone}">${dbIco(toneIcon(tone))}<span><b>${L("Продавец:")}</b> ${escapeHtml(L(display).replace(/Страховая/g, L("Страховая")).replace(/Прокат/g, L("Прокат")).replace(/^Неизвестен$/, L("Неизвестен")))}</span></li>`;
  }
  function dbCheckKey(raw){
    if(!raw) return "";
    const val = tc(raw);
    const low = val.toLowerCase();
    const isYes = /^да$|^yes$|^present$|^available$/i.test(low);
    const isNo = /^нет$|^no$|not present|not available/i.test(low);
    // Нет ключа — жёлтый (внимание, не приговор), как уже на странице лота: ключ копеечно дублируют
    // (Федор 22.09.2026, чуть выше в файле), это не критичный минус, красный тут вводил в заблуждение.
    const tone = isYes ? "good" : isNo ? "warn" : "neutral";
    // Фид отдаёт "Yes"/"No" по-английски — переводим в «Да»/«Нет», не показываем сырое значение (24.09.2026).
    const shown = isYes ? "Да" : isNo ? "Нет" : val;
    return `<li class="dbCheck ${tone}">${dbIco(toneIcon(tone))}<span><b>${L("Ключ:")}</b> ${escapeHtml(L(shown))}</span></li>`;
  }
  function dbCheckHistory(rawHistory, currentLot, noPending = false){
    // Пока VIN-история не пришла, показываем ТОЛЬКО заглушку (данные списка — предварительные и потом меняются: карточка «мигала»).
    if(!noPending && currentLot && enrichable(currentLot) && String(currentLot.vin || "").length === 17 && vinHistCache[currentLot.vin] === undefined)
      return `<li class="dbCheck neutral dbHistPendingV1">${dbIco("dot")}<span><b>${L("История:")}</b> <i class="dbPendTxtV1">${L("проверяем…")}</i></span></li>`;
    // Запись текущих торгов (h.current) — не история продаж
    const history = foldSameLotSale(Array.isArray(rawHistory) ? rawHistory : [], currentLot).filter(h => !h.current && !h.foldedSale);   // раунд этого же лота на цене продажи — это сама продажа, не «ранее»
    const count = history.length;
    if(count === 0){
      // В списке фид отдаёт историю только ТЕКУЩЕГО номера лота; перевыставленные машины (новый номер после
      // продажи) выглядели «ранее не продавалась». Полная история по VIN — на странице лота.
      return `<li class="dbCheck neutral">${dbIco("dot")}<span><b>${L("История:")}</b> ${L("Не проверена")}</span></li>`;
    }
    const wasSold = history.some(h => { const s = String(h.status || "").toLowerCase(); return s.includes("sold") && !s.includes("not"); });
    // «Переставлялся» = были прошлые заходы на торги (по VIN). Номера лотов не сравниваем — они не идентификатор машины.
    const relisted = history.length > 0;
    if(wasSold){
      return `<li class="dbCheck bad">${dbIco(toneIcon("bad"))}<span><b>${L("История:")}</b> ${L("Продаж")}: ${history.filter(h => { const t = String(h.status || "").toLowerCase(); return t.includes("sold") && !t.includes("not"); }).length}</span></li>`;
    }
    if(relisted){
      return `<li class="dbCheck neutral">${dbIco("dot")}<span><b>${L("История:")}</b> ${L("Выставлялась ранее")} (${count})</span></li>`;
    }
    return `<li class="dbCheck neutral">${dbIco("dot")}<span><b>${L("История:")}</b> ${L("Не проверена")}</span></li>`;
  }

  function histStatusLabel(name){
    const t = String(name || "").toLowerCase();
    if(t.includes("sold") && !t.includes("not")) return ["Продан", "histSold"];
    if(t.includes("not_sold") || t === "not sold") return ["Не продан", "histUnsold"];
    if(t.includes("approval")) return ["На утверждении", "histPend"];
    if(t.includes("upcoming") || t.includes("future")) return ["Предстоит", "histPend"];
    if(t.includes("cancel")) return ["Отменён", "histUnsold"];
    return [name ? name.replace(/_/g, " ") : "", "histPend"];
  }

  // «Текущий заход» (не история): запись того же дня/в будущем или собственная продажа этого же лота.
  // Ранние заходы ТОГО ЖЕ номера лота — это история (перекуп выставляет один номер десятки раз).
  // Запрет экспорта (Федор 25.09.2026): 1) штат Гавайи (HI) — вывоз с острова в Молдову невозможен; 2) с 21.12.2026 — топляки (Water/Flood) откуда угодно и гибриды (HEV/mild/PHEV) со Storm Damage из США.
  // Водный транспорт (гидроциклы Copart — vehicle_type 11, IAAI watercraft — 12): расчёт «под ключ» для него не делаем (правил растаможки/доставки нет) — только заявка менеджеру
  function isWatercraft(lot){
    if(!lot) return false;
    const t = Number(lot.vehicleTypeId);
    return t === 11 || t === 12 || /watercraft|jet[ _-]?sk|boat|yacht/i.test(String(lot.body || ""));
  }
  function exportBan(lot){
    if(!lot) return null;
    const loc = String(lot.location || "");
    if(/\(HI\)\s*$/i.test(loc) || /,\s*HI\b/i.test(loc) || /\b(hawaii|honolulu|kapolei|kahului|hilo|wailuku|lihue)\b/i.test(loc))
      return {kind:"hi", short:"Гавайи (HI)", long:"Штат Гавайи: вывоз автомобилей с островов невозможен, отправить такую машину в Молдову нельзя."};
    // 21.12.2026 (Федор): 1) ТОПЛЯКИ не торгуем вообще, откуда бы машина ни была (США, Канада) — любой лот с Water/Flood;
    // 2) гибрид / мягкий гибрид (mild) / plug-in гибрид — «опасный груз»: с повреждением Storm Damage вывоз из США запрещён.
    // (Электромобиль после затопления раньше был отдельным правилом — теперь входит в «топляки».)
    const dmgTxt = `${lot.damage || ""} ${lot.primaryDamage || ""} ${lot.secondaryDamage || ""} ${lot.document || ""}`;
    if(/water|flood|затоп|утоп/i.test(dmgTxt))
      return {kind:"flood", short:"затопленный автомобиль", long:"Автомобили после затопления (Water/Flood, «топляки») мы не выкупаем и не возим — ни из США, ни из Канады."};
    // 02.10.2026 (Федор: «почему решил что гибрид/plug-in нельзя экспортировать с Канады?!», Hyundai Tucson PHEV
    // IAAI 12688403): сырой lot.fuel фида путает plug-in гибриды с электро — тип берём по VIN (lot.fuelKind, 3 гибрид ·
    // 5 plug-in · fuelSrc 4 = mild-hybrid), сырой текст — только когда VIN ещё не разобран.
    const fk = Number(lot.fuelKind);
    const isHybridish = (fk === 3 || fk === 5 || Number(lot.fuelSrc) === 4)
      || (!(fk > 0) && /hybrid|гибрид|phev|plug/i.test(`${lot.fuel || ""} ${lot.title || ""}`));
    if(isHybridish && /storm|шторм/i.test(dmgTxt) && !findCanadaLocation(lot))
      return {kind:"hybridstorm", short:"гибрид после шторма", long:"Гибрид (в т.ч. мягкий и plug-in) с повреждением Storm Damage относится к опасным грузам: вывоз из США запрещён."};
    return null;
  }
  const exportBanCard = lot => { const b = exportBan(lot); return b ? `<div class="dbExportBanV1">${dbIco(toneIcon("warn"))}<span>${L("Экспорт запрещён")} · ${L(b.short)}</span></div>` : ""; };
  // Компании проката (Sixt, Turo, Avis…): хороший продавец, но не страховая — подпись «Прокат». Фид метит их seller_type=insurance.
  const RENTAL_RE = /\b(sixt|turo|avis|hertz|enterprise|budget rent|national car|alamo|dollar rent|thrifty|zipcar|getaround|u-?haul|ryder|penske|firefly|payless|fox rent)/i;
  const isRentalName = v => RENTAL_RE.test(String(v || ""));
  // Лизинговые/корпоративные автопарки (ESC Corporate Services, Ari Financial Services…) — легитимные компании,
  // сдающие с лизинга/утилизирующие флот, такой же «хороший» продавец, как страховая/прокат (Федор 30.09.2026).
  const FLEET_RE = /\b(corporate services|financial services)\b/i;
  const isFleetName = v => FLEET_RE.test(String(v || ""));
  function sellerIsInsurance(lot){
    if(isRentalName(lot && lot.seller) || isFleetName(lot && lot.seller)) return true;
    const stl = String(lot.sellerType || "").toLowerCase();
    return (/insurance/.test(stl) && !/non.?insurance/.test(stl))
      || /insurance|state farm|allstate|progressive|geico|nationwide|farmers|usaa|liberty mutual|statefarm|mapfre/i.test(String(lot.seller || ""));
  }
  function isCurrentRound(e, lot){
    if(!e) return false;
    if(e.current) return true;
    const day = String(e.date || "").slice(0, 10), curDay = String(lot.auctionDate || "").slice(0, 10);
    if(curDay && day === curDay) return true;
    if(Date.parse(e.date) > Date.now()) return true;
    return lotSaleState(lot).isSold && e.lot && String(e.lot) === String(lot.lot) && /^sold$/i.test(String(e.status || ""));
  }
  // 27.11.2026 (Федор, IAAI 46423375: «продан на другом аукционе», а аукцион один): запись с ТЕМ ЖЕ номером лота и площадкой — это раунды этого же лота
  // (Timed закрывается по раундам, фид мог пометить промежуточный «sold»), а не продажа «на другом аукционе»/«ранее». Предупреждение и «Продан ранее» — только для других лотов.
  function isSameLotEntry(e, lot){
    if(!e) return false;
    if(e.lot && String(e.lot) === String(lot.lot) && String(e.auction || lot.auction || "").toLowerCase() === String(lot.auction || "").toLowerCase()) return true;
    // 17.12.2026 (Федор, IAAI 46423084): запись БЕЗ номера лота на той же площадке — доказать, что это другой аукцион/лот, нельзя; «продан на другом аукционе» не утверждаем.
    if(!e.lot && String(e.auction || lot.auction || "").toLowerCase() === String(lot.auction || "").toLowerCase()) return true;
    // 06.12.2026 (Федор, IAAI 46567929, Timed: «продан на другом аукционе 05.12 · $7 000», а это ЭТОТ ЖЕ лот — его собственная продажа):
    // раунд Timed закрывается за сутки до даты продажи лота, а номер лота в записи истории мог не совпасть (внутренний/внешний номер IAAI,
    // пусто в запасной копии). Запись «продан» с той же ценой, что и продажа этого лота, в пределах 3 суток от его торгов — это он сам.
    // Настоящая перепродажа (другой номер лота, другая цена/дата) под правило не попадает: перекуп = номер лота менялся.
    try{
      const sold = String(e.status || "").toLowerCase();
      if(!sold.includes("sold") || sold.includes("not") || !lotSaleState(lot).isSold) return false;
      const own = Number(lot.finalBid) || Number(lot.currentBid) || 0, eb = Number(e.bid) || 0;
      const t1 = Date.parse(e.date), t2 = Date.parse(lot.auctionDate || "");
      if(!(own > 0) || !(eb > 0) || !Number.isFinite(t1) || !Number.isFinite(t2)) return false;
      return Math.abs(eb - own) <= own * 0.02 && Math.abs(t1 - t2) <= 3 * 864e5;
    }catch(_){ return false; }
  }
  // 28.12.2026 (Федор, IAAI 46640636 Porsche Macan: «продан выше резерва — МАШИНА ПРОДАНА, а ты пишешь Timed · не продан»):
  // раунд Timed ЭТОГО ЖЕ лота (тот же номер и площадка), закрытый на той же ставке, что и итоговая продажа, — это та самая продажа
  // (фид метит промежуточный раунд not_sold, пока продавец утверждает ставку/снижает резерв). Лот продан → такая запись = «продан».
  // Раунд с другой (меньшей) ставкой остаётся «не продан»: это реально сорвавшиеся торги.
  function foldSameLotSale(entries, lot){
    if(!Array.isArray(entries) || !lot) return entries;
    let st; try{ st = lotSaleState(lot); }catch(_){ return entries; }
    if(!st.isSold || st.onApproval) return entries;
    const fin = Number(lot.finalBid) || Number(lot.currentBid) || 0;
    if(!(fin > 0)) return entries;
    return entries.map(h => {
      if(!h || !/not[\s_-]?sold/i.test(String(h.status || ""))) return h;
      if(!h.lot || String(h.lot) !== String(lot.lot)) return h;
      if(h.auction && String(h.auction).toLowerCase() !== String(lot.auction || "").toLowerCase()) return h;
      const b = Number(h.bid) || 0;
      // 31.12.2026 (Федор, IAAI 46698486 BMW X3: «две разные цены продажи» — $25 750 в блоке продажи и «Timed · продан $25 500» в истории):
      // допуск был 1% → промежуточная ставка $25 500 (за 2 суток до закрытия) считалась «той же ценой» и превращалась в вторую продажу.
      // Тот же раунд — это ТА ЖЕ ставка (до $1 / 0,1%); любая меньшая остаётся «не продан» (промежуточная ставка Timed).
      return (b > 0 && Math.abs(b - fin) <= Math.max(1, fin * 0.001)) ? {...h, status:"sold", foldedSale:true} : h;
    });
  }
  const HIST_VISIBLE = 3;   // сколько записей истории цены показываем сразу, остальное — по кнопке «Показать все» (Федор 28.09.2026: короче список, кнопка сворачивает обратно)
  function renderPriceHistory(rawHistory, isCad, curLot){
    // Запись текущих торгов (h.current) — не история продаж: снапшоты
    // незавершённого аукциона не должны выглядеть как прошлые торги
    const history = foldSameLotSale((Array.isArray(rawHistory) ? rawHistory : []), curLot).filter(h => !h.current);
    if(!history.length) return "";
    const fmt = isCad ? moneyCad : money;
    const bids = history.map(h => Number(h.bid || h.buyNow || 0)).filter(Boolean);
    const max = Math.max(1, ...bids);
    const min = bids.length ? Math.min(...bids) : 0;
    const hi = bids.length ? Math.max(...bids) : 0;
    const rows = history.map((h, idx) => {
      const val = Number(h.bid || h.buyNow || 0);
      let [label, cls] = histStatusLabel(h.status);
      if(!val && cls === "histUnsold") label = L("Не продан · без ставок");
      if(!val && cls === "histSold") label = L("Продан · цена не указана");
      // Timed-раунд (по данным фида): «Timed · не продан $14 200» — сразу видно, что это ночной аукцион, а не живые торги.
      if(h.bn && cls === "histSold") label = "Buy Now · продан";
      else if(h.timed && (cls === "histUnsold" || cls === "histSold")) label = `Timed · ${label.toLowerCase()}`;
      const pct = Math.max(6, Math.round(val / max * 100));
      // Номер лота в каждой записи — ссылкой на ту продажу (как DreamBid/BidCars): машина перевыставляется под новым
      // номером (Volvo XC60: разобранной — лот 62957656, собранной — 69432156), по клику переходим к тому заходу.
      const lotNo = String(h.lot || "").replace(/[^0-9A-Za-z-]/g, "");
      const auc = String(h.auction || curLot?.auction || "").toLowerCase();
      const isCur = curLot && lotNo && String(curLot.lot) === lotNo && (!h.auction || auc === String(curLot.auction).toLowerCase());
      const lotHtml = lotNo ? (isCur ? `<span class="histLotV1 histLotCurV1">#${escapeHtml(lotNo)}</span>`
        : `<a class="histLotV1" href="/auctions/${encodeURIComponent(auc || "copart")}-${encodeURIComponent(lotNo)}">#${escapeHtml(lotNo)}${auc ? ` · ${escapeHtml(auc === "iaai" ? "IAAI" : "Copart")}` : ""}</a>`) : "";
      return `<div class="histRowV1${idx >= HIST_VISIBLE ? " histHiddenV1" : ""}">
        <span class="histDateV1">${escapeHtml(dbDate(h.date))}${lotHtml ? `<br>${lotHtml}` : ""}</span>
        <span class="histBarWrapV1"><span class="histBarV1" style="width:${pct}%"></span></span>
        <span class="histStatusV1 ${cls}">${escapeHtml(L(label))}</span>
        <b class="histBidV1">${val ? escapeHtml(fmt(val)) : "—"}</b>
      </div>`;
    }).join("");
    const range = bids.length ? `${fmt(min)} – ${fmt(hi)}` : "";
    return `<section class="dSec histSecV1">
      <div class="dSecHead">${L("История продаж")} <span class="histCountV1">${history.length} ${recordsWord(history.length)}${range ? ` · ${escapeHtml(range)}` : ""}</span></div>
      <div class="histListV1">${rows}</div>
      ${history.length > HIST_VISIBLE ? `<button type="button" class="histMoreBtnV1" data-hist-more data-hist-total="${history.length}">${escapeHtml(L("Показать все"))} (${history.length})</button>` : ""}
    </section>`;
  }

  function plural(n, one, few, many){
    const m10 = n % 10, m100 = n % 100;
    if(m10 === 1 && m100 !== 11) return one;
    if(m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  }

  // Обратный отсчёт до торгов — только когда осталось меньше 12 часов.
  function timeLeftLabel(auctionDate){
    if(!auctionDate) return "";
    const t = new Date(auctionDate).getTime();
    if(Number.isNaN(t)) return "";
    const diff = t - Date.now();
    if(diff <= 0 || diff > 12 * 3600e3) return "";
    const h = Math.floor(diff / 3600e3);
    const m = Math.floor((diff % 3600e3) / 60e3);
    return h > 0 ? `${h} ${L("ч")} ${m} ${L("мин")}` : `${m} ${L("мин")}`;
  }

  // Перевыставленный лот хранит finalBid прошлых торгов: если дата аукциона в будущем,
  // лот снова активен — finalBid остаётся только в истории цены, показываем current bid.
  function lotSaleState(lot){
    const t = lot.auctionDate ? new Date(lot.auctionDate).getTime() : NaN;
    const upcoming = Number.isFinite(t) && t > Date.now();
    // Явный статус sold авторитетен даже при будущей дате торгов: продажа по
    // Buy Now случается ДО запланированного аукциона. Будущая дата отменяет
    // только косвенные признаки (старый finalBid у перевыставленного лота).
    const hardSold = lot.statusId === 6 || /^sold$/i.test(lot.statusName || lot.lotStatus || "");
    // finalBid сам по себе НЕ признак продажи: фид кладёт туда последнюю ставку и непроданных раундов
    // (BMW M4 64624966: «$78 000 · not_sold» 02.09 при реальных раундах $40 500/$29 750 и текущей ставке $0).
    // Проданным считаем только по статусу.
    // Бриф провайдера §15: «продано» — ТОЛЬКО статус 6. Статус 8 (not_sold) — «наивысшая ставка, не продан», 4 — «ждёт утверждения».
    const nm = String(lot.statusName || lot.lotStatus || "");
    const notSoldName = /not[\s_-]?sold/i.test(nm);
    const soldLike = lot.statusId === 4 || (!notSoldName && /sold|approval/i.test(nm)) || /approval/i.test(nm);
    const isSold = hardSold || (soldLike && !upcoming);
    const notSold = !hardSold && !upcoming && (lot.statusId === 8 || notSoldName);
    const finalBid = isSold ? (lot.finalBid || lot.priceHistory?.[0]?.bid || 0) : 0;
    const highBid = notSold ? (Number(lot.finalBid) || Number(lot.currentBid) || 0) : 0;
    // Торги прошли, ставка ждёт решения продавца (on_approval) — это ещё не продажа: подписываем «На утверждении», а не «Продано»
    const onApproval = isSold && !hardSold && (lot.statusId === 4 || /approval/i.test(lot.statusName || lot.lotStatus || ""));
    return {isSold, finalBid, onApproval, notSold, highBid};
  }

  // «Выгодные лоты» (08.12.2026): метка на фото и причина. lot.deal = {mask, pct, lo, hi} приходит из поиска (api_lots.deal_*), только у ближайших торгов.
  const DEAL_BITS = {buynow:1, bid:2, acv:4, reserve:8, light:16, arch:32};
  const DEAL_WHY = {buynow:"Buy Now ниже ориентира", bid:"Ставка сильно ниже ориентира", reserve:"Резерв продавца ниже ориентира", arch:"Дешевле похожих проданных", acv:"Большой запас до ACV", light:"Лёгкий ремонт при низкой цене"};
  function dealReasons(lot){
    const m = Number(lot && lot.deal && lot.deal.mask) || 0;
    return ["buynow", "bid", "reserve", "arch", "acv", "light"].filter(k => m & DEAL_BITS[k]).map(k => L(DEAL_WHY[k]));
  }
  function dealBadge(lot){
    const r = dealReasons(lot);
    if(!r.length) return "";
    return `<span class="dbDealTagV1" title="${escapeHtml(r.join("; "))}">💎 ${L("Выгодно")}</span>`;
  }
  function dealLine(lot){
    const r = dealReasons(lot);
    if(!r.length) return "";
    const d = lot.deal || {};
    const ref = d.lo > 0 && d.hi > 0 ? ` · ${L("Ориентир")} ${money(d.lo)}–${money(d.hi)}` : "";
    return `<div class="dbDealLineV1"><b>${escapeHtml(r.slice(0, 2).join(" · "))}</b>${ref}</div>`;
  }
  function renderCard(lot, idx){
    const title = lotTitle(lot);
    const [liveLabel, liveTone] = dbLive(lot);
    const isNew = /upcoming|new/i.test(lot.lotStatus || "");
    const hpStr = Number(lot.horsePower) > 0 ? `${lot.horsePower} ${L("л.с.")}` : "";
    const fuelShort = fuelKindRu(lot) || (lot.fuel ? L(ruEnum(RU_FUEL, lot.fuel)) : "");   // тип топлива в строке характеристик — на телефоне отдельной строки «Топливо» нет
    const engineLine = [cleanEngine(lot.engine), hpStr, fuelShort, upAbbr(lot.drive), cleanTrans(lot.transmission)].filter(Boolean).join(" • ");
    const estimate = Number(lot.estimatedRetailValue) > 100 ? money(lot.estimatedRetailValue) : "";
    const {isSold, finalBid: effectiveFinalBid} = lotSaleState(lot);
    // Во вкладке «Купить сейчас» (и когда реальной ставки нет) показываем цену
    // выкупа, а не номинальную стартовую ставку ($25/$50) — иначе Buy Now лоты
    // выглядят копеечными, хотя выкуп стоит тысячи.
    const showBuyNow = !isSold && Number(lot.buyNow) > 0 && (state.tab === "buy_now" || !Number(lot.currentBid));
    // Продан, но финальная цена по VIN пока неизвестна (старый закрытый лот без истории) — всё равно
    // подписываем «Продано»/«На утверждении», а не «Текущая цена»/«ставок пока нет»: иначе выглядит,
    // будто торги ещё не начинались (Федор 28.09.2026, Tesla Model Y IAAI 40041958).
    const _ns = lotSaleState(lot);
    const priceVal = isSold ? effectiveFinalBid : (_ns.notSold && _ns.highBid > 0 ? _ns.highBid : (showBuyNow ? lot.buyNow : (lot.currentBid || lot.buyNow)));
    // Продан/завершён, а цены нет (Copart в /archived-lots не отдаёт финал, ставок не было) — честно «Торги прошли · ставок не было» (Федор 07.11.2026).
    const noPriceEnded = isSold && !(Number(effectiveFinalBid) > 0) && !_ns.onApproval;
    const priceLabel = isSold ? (_ns.onApproval ? "На утверждении" : (noPriceEnded ? "Торги прошли" : "Продано"))
      : _ns.notSold ? "Не продан · наивысшая ставка"
      : showBuyNow ? "Купить сейчас" : "Текущая цена";
    // Канадские площадки торгуют в CAD
    const price = findCanadaLocation(lot) ? moneyCad(priceVal) : money(priceVal);
    const photos = Math.min(CARD_PHOTO_MAX, lot.photoCount || lot.images?.length || 1);
    return `<article class="dbCard">
      <div class="dbPhoto" data-lid="${escapeHtml(String(lot.id))}">
        <a class="dbPhotoLink" href="${detailHref(lot)}">
          ${lot.image ? `<img src="${escapeHtml(cardImg(lot.image))}" data-full="${escapeHtml(lot.image)}" alt="${escapeHtml(title)}" ${idx < 2 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'} decoding="async" class="dbSlideImg">` : `<span class="dbNoPhoto">${L("Нет фото")}</span>`}
        </a>
        ${exportBan(lot) ? `<span class="dbExportTagV1">${L("Экспорт запрещён")}</span>` : ""}
        ${dealBadge(lot)}
        <span class="dbBadgesRowV3"><span class="dbAuc">${escapeHtml(lot.auction.toUpperCase())}</span>${caFlagBadge(lot)}${hasVideo(lot) ? `<span class="dbVideoBadgeV3">▶ ${L("Видео")}</span>` : ""}</span>
        <span class="dbPhotoCount">1/${escapeHtml(String(photos))}</span>
        ${photos > 1 ? `<span class="dbPhotoBarV1" aria-hidden="true"><i style="width:${(100 / photos).toFixed(3)}%"></i></span>` : ""}
        ${Number(priceVal) > 0 ? `<span class="dbPhotoPrice${isSold ? " dbPhotoPriceSold" : ""}">${price}</span>` : ""}
        <span class="dbFav${favHas(lot.id) ? " is-fav" : ""}" role="button" data-fav="${escapeHtml(lot.id)}" title="В избранное">${dbIco("star")}</span>
        ${alertable(lot) ? `<span class="dbBell${alertLots().has(String(lot.id)) ? " is-on" : ""}" role="button" data-alert-lot="${escapeHtml(lot.id)}" title="${escapeHtml(L(alertLots().has(String(lot.id)) ? "Перестать следить за лотом" : "Следить за лотом"))}">${dbIco("bell")}</span>` : ""}
        ${photos > 1 ? `<button class="dbSlideBtn dbSlidePrev" type="button" aria-label="Предыдущее фото" data-dir="-1">‹</button><button class="dbSlideBtn dbSlideNext" type="button" aria-label="Следующее фото" data-dir="1">›</button>` : ""}
      </div>
      <div class="dbBody">
        <a class="dbTitle" href="${detailHref(lot)}">${escapeHtml(title)}</a>
        <div class="dbMobMetaV1">
          <span class="dbMobDateV1${lot.auctionDate ? "" : " dbNoDateV1"}">${dbIco("calendar")}${escapeHtml(dbDate(lot.auctionDate))}${(() => { if(!isSold) return ""; const ago = timeAgoRu(lot.auctionDate); return ago ? ` <i class="dAgoV1">${escapeHtml(ago)}</i>` : ""; })()}${(() => { const lt = lotLocationText(lot); return lt ? `<span class="dbMobLocV1" title="${escapeHtml(lt)}">${dbIco("pin")}<span>${escapeHtml(lt)}</span></span>` : ""; })()}</span>
          <div class="dbMobPanelV1">
          ${Number(priceVal) > 0 || lot.auctionDate || isSold ? `<span class="dbMobPriceV1">${L(priceLabel)}: <b>${Number(priceVal) > 0 ? price : isSold ? L(bidExistsUnknown(lot) ? "цена не опубликована" : "ставок не было") : L("ставок пока нет")}</b></span>` : ""}
          ${Number(lot.sellerReserve) > 0 && !isSold ? `<span class="dbMobReserveV1">${L("Резерв продавца")}: <b>${findCanadaLocation(lot) ? moneyCad(lot.sellerReserve) : money(lot.sellerReserve)}</b></span>` : ""}
          <div class="dbForecastV1 dbMobForecastV1" data-forecast="${escapeHtml(lot.id)}"${forecastPending(lot) ? ' data-pending="1"><span class="dbForecastSkelV1"></span>' : " hidden>"}</div>
          </div>
        </div>
        <div class="dbCols">
          <div class="dbLeftCol">
            <div class="dbIds">
              ${copyChip(lot.vin, "Скопировать VIN", "dbVin", "vin")}
              ${isNew ? `<span class="dbNew">Новый лот</span>` : ""}
            </div>
            <ul class="dbSpecs">
              ${dbSpec("engine", escapeHtml(engineLine))}
              ${isWatercraft(lot) && !Number(lot.odometer) ? "" : dbSpec("odo", dbOdo(lot.odometerText))}
              ${(() => { const eb = exportBan(lot), tag = `<em class="dbExpTagV1">${L("Экспорт запрещён")}</em>`; return `${dbSpec("damage", escapeHtml(ruDamage(lot.damage)) + (eb && eb.kind !== "hi" ? tag : ""))}
              ${dbSpec("doc", escapeHtml(docShort(lot.document)))}
              ${dbSpec("pin", escapeHtml(lotLocationText(lot)) + (eb && eb.kind === "hi" ? tag : ""))}`; })()}
            </ul>
          </div>
          <div class="dbChecksCol">
            <div class="dbLotRowV1">
              ${copyChip(lot.lot, "Скопировать номер лота", "dbLotNo", "tag")}
              ${aucLinkBadge(lot)}
            </div>
            <ul class="dbChecks">
              ${dbCondition(lot.condition)}
              ${dbCheckFuel(lot.fuel, lot)}
              ${dbCheckSeller(lot.seller)}
              ${dbCheckKey(lot.keys)}
              ${dbCheckHistory(lot.priceHistory, lot)}
            </ul>
          </div>
        </div>
      </div>
      <aside class="dbAside">
        <div class="dbWhen">
          <span${lot.auctionDate ? "" : ' class="dbNoDateV1"'}>${dbIco("calendar")}${escapeHtml(dbDate(lot.auctionDate))}</span>
          ${(() => {
            if(isSold){ const ago = timeAgoRu(lot.auctionDate); return ago ? `<span class="dbAgoCardV1">${dbIco("clock")}${escapeHtml(ago)}</span>` : ""; }
            const tl = timeLeftLabel(lot.auctionDate);
            return tl ? `<span class="dbCountdownV1${new Date(lot.auctionDate).getTime() - Date.now() < 6*3600e3 ? " dbCountdownSoonV1" : ""}">${dbIco("clock")}${tl}</span>` : "";
          })()}
          ${liveLabel ? `<span class="dbLive ${liveTone}">${dbIco("clock")}${escapeHtml(liveLabel)}</span>` : ""}
        </div>
        ${dealLine(lot)}
        <div class="dbPriceWrap">
          <div class="dbPriceBox${isSold ? " dbPriceSold" : ""}">
            <span>${priceLabel}</span>
            ${Number(priceVal) > 0 ? `<b>${price}</b>` : isSold ? `<b class="dbNoBidV1">${L(bidExistsUnknown(lot) ? "цена не опубликована" : "ставок не было")}</b>` : `<b class="dbNoBidV1">${L("ставок пока нет")}</b>`}
            ${(() => {
              if(isSold) return "";
              const b = budgetValue();
              if(b > 0 && state.tab !== "archived"){ const mx = budgetMaxBid(lot, b); return mx >= 0 ? `<div class="dbTurnkeyV1 dbTurnkeyBudgetV1">${L("Ставка до")} <b>${findCanadaLocation(lot) ? moneyCad(mx) : money(mx)}</b> ${L("влезает в бюджет")}</div>` : ""; }
              return "";
            })()}
          </div>
          <div class="dbForecastV1 dbForecastInPriceV1" data-forecast="${escapeHtml(lot.id)}"${forecastPending(lot) ? ' data-pending="1"><span class="dbForecastSkelV1"></span>' : " hidden>"}</div>
          ${(() => { const t = Number(lot.sellerReserve) > 0 && !isSold ? (lot.timed ? "Timed аукцион" : "") : saleStatusText(lot); return t ? `<div class="dbSale ${saleClass(t)}">${escapeHtml(t)}</div>` : ""; })()}
          ${Number(lot.sellerReserve) > 0 && !isSold ? `<div class="dbReserveV1">${L("Резерв продавца")}: <b>${findCanadaLocation(lot) ? moneyCad(lot.sellerReserve) : money(lot.sellerReserve)}</b></div>` : ""}
        </div>
      </aside>
    </article>`;
  }

  // ---- Прогноз финальной ставки (вилка, как у DreamBid/BidCars) ----
  // Считаем из нашей рыночной статистики проданных лотов: тот же год модели,
  // при известном двигателе — точная строка по двигателю. Кеш на сессию.
  const statsCache = {};
  function statsRowsFor(makeId, modelId){
    const key = `${makeId}:${modelId}`;
    if(!statsCache[key]){
      statsCache[key] = api(`/api/auctions?action=statistics&manufacturer_id=${encodeURIComponent(makeId)}&model_id=${encodeURIComponent(modelId)}`)
        .then(r => Array.isArray(r.stats) ? r.stats : [])
        .catch(() => { delete statsCache[key]; return []; });
    }
    return statsCache[key];
  }
  function forecastFromRows(rows, lot, tol = 0){
    const yr = Number(lot.year) || 0;
    let scope = yr ? rows.filter(x => Math.abs(Number(x.year) - yr) <= tol) : rows;
    if(!scope.length) return null;
    const byEngine = lot.engineId ? scope.filter(x => x.engine && Number(x.engine.id) === Number(lot.engineId)) : [];
    if(byEngine.length) scope = byEngine;
    let sumW = 0, cnt = 0;
    scope.forEach(x => {
      const c = Number(x.lot_count) || 0, avg = Number(x.avg_final_bid) || 0;
      if(avg > 0 && c > 0){ sumW += avg * c; cnt += c; }
    });
    if(cnt < 2) return null;
    const avg = sumW / cnt;
    return {lo:Math.round(avg * 0.8 / 50) * 50, hi:Math.round(avg * 1.15 / 50) * 50, cnt};
  }
  // Параметры comps для лота — те же, что на странице лота: год, пробег, топливо,
  // поколение, run (1/0) и cq (good/mid/poor) по состоянию и повреждениям.
  function compsParamsFor(lot){
    const cp = new URLSearchParams({action:"comps", manufacturer_id:String(lot.makeId), model_id:String(lot.modelId)});
    if(lot.year) cp.set("year", String(lot.year));
    if(lot.odometer) cp.set("odometer", String(lot.odometer));
    if(lot.fuel) cp.set("fuel", String(lot.fuel));
    // fuel_x — реальный тип по VIN (см. attachPowertrain): фид часто путает гибрид/plug-in/mild-hybrid
    // (Mazda CX-90, Audi A4 и т.п.) — сервер предпочитает его сырому lot.fuel при подборе похожих продаж.
    if(lot.fuelKind) cp.set("fuel_x", String(lot.fuelKind));
    if(lot.generationId) cp.set("generation_id", String(lot.generationId));
    const ci = conditionInfo(lot.condition);
    const runFlag = ci.tone === "good" ? "1" : ci.tone === "bad" ? "0" : "";
    if(runFlag) cp.set("run", runFlag);
    const dmgTxt = `${lot.primaryDamage || ""} ${lot.secondaryDamage || ""} ${lot.damage || ""}`.toLowerCase();
    const heavyDmg = /all over|roll ?over|undercarriage|frame|burn|flood|water|strip|biohazard/.test(dmgTxt);
    // Front End + Left/Right Front (или Rear End + Left/Right Rear) — один угловой удар двумя категориями
    // фида (общая + уточняющая сторона), не повреждение в двух местах (29.09.2026, Федор: «на X3 не бывает
    // копеечных цен» — зеркалит sameCornerZone в server/price-guide.js, менять синхронно).
    const cornerHit = /\bfront end\b/.test(String(lot.primaryDamage || "").toLowerCase()) && /\b(left|right) front\b/.test(String(lot.secondaryDamage || "").toLowerCase())
      || /\brear end\b/.test(String(lot.primaryDamage || "").toLowerCase()) && /\b(left|right) rear\b/.test(String(lot.secondaryDamage || "").toLowerCase());
    const multiDmg = !cornerHit && (/&|,|\band\b|\+/.test(dmgTxt) || (lot.secondaryDamage && lot.secondaryDamage !== "-" && !/unknown|none|normal/.test(String(lot.secondaryDamage).toLowerCase())));
    // тяжёлый удар: торец + обе стороны (зеркалит severeHit в server/price-guide.js)
    const pdl = String(lot.primaryDamage || "").toLowerCase(), sdl = String(lot.secondaryDamage || "").toLowerCase();
    const bothSides = s => /left\s*(&|and|\/)\s*right|both sides?/.test(s), endZone = s => /\b(front|rear) end\b/.test(s);
    const severeHit = (bothSides(pdl) && endZone(sdl)) || (bothSides(sdl) && endZone(pdl));
    let cq = "mid";
    if(ci.tone === "good" && !heavyDmg && !multiDmg) cq = "good";
    else if(ci.tone === "bad" || heavyDmg || severeHit) cq = "poor";
    cp.set("cq", cq);
    // Данные для «ориентира ставки» (формула: база × K × коэффициент состояния считается на сервере).
    const dParts = String(lot.damage || "").split(/\s+\/\s+/);
    const d1 = lot.primaryDamage || dParts[0] || "", d2 = lot.secondaryDamage || dParts[1] || "";
    if(d1) cp.set("dmg", String(d1).slice(0, 60));
    if(d2 && d2 !== "-") cp.set("dmg2", String(d2).slice(0, 60));
    if(lot.condition) cp.set("cond", String(lot.condition).slice(0, 40));
    if(lot.document) cp.set("doc", String(lot.document).slice(0, 60));
    if(lot.make) cp.set("make_name", String(lot.make).slice(0, 40));
    if(lot.model) cp.set("model_name", String(lot.model).slice(0, 40));
    if(lot.title) cp.set("title", String(lot.title).slice(0, 80));
    if(lot.generationName) cp.set("gen", String(lot.generationName).slice(0, 60));
    // Канадские лоты: ACV/оценка ремонта/ставка/резерв/история ставок приходят из фида в CAD (как и bid,
    // см. caMoney/moneyCad выше) — сервер же считает вилку в USD (comps-пул — final_bid проданных, USD).
    // Слать сырые CAD-числа под именем «acv»/«bid» и т.п. раздувало бы вилку/ложно триггерило «ставка выше
    // ориентира» (Федор 29.09.2026: «одна и та же машина, а вилка разная» — гонка «ACV ещё не подъехал» vs
    // «уже есть» отсюда и давала два разных числа на одном и том же лоте между перезагрузками страницы).
    const cadUsd = findCanadaLocation(lot) ? ((typeof liveRates !== "undefined" && Number(liveRates.cadUsd) > 0) ? Number(liveRates.cadUsd) : 0.7325) : 1;
    const toUsd = v => Math.round(Number(v) * cadUsd);
    if(Number(lot.estimatedRetailValue) > 500) cp.set("acv", String(toUsd(lot.estimatedRetailValue)));
    // 07.11.2026 (Федор: «ACV у Copart — делаем»): у ~8% лотов Copart нет pre_accident_price (-1), но есть clean_wholesale_price.
    // Замер на проде (95 лотов, где есть оба): pre_accident ≈ 0.94 × clean_wholesale (медиана; p25–p75 = 0.78–1.03 — разброс широкий).
    // Берём 0.94×CW как ЗАМЕНУ ACV только для расчёта вилки «Ориентира ставки» (на экране как «ACV» не показываем) — грубо, но лучше,
    // чем усреднять весь кузов; разброс ±15% не хуже самой вилки (±15%).
    else if(Number(lot.cleanWholesalePrice) > 500 && String(lot.auction || "").toLowerCase() === "copart") cp.set("acv", String(toUsd(Math.round(lot.cleanWholesalePrice * 0.94))));
    if(lot.airbags) cp.set("airbags", String(lot.airbags).slice(0, 30));
    if(lot.keys) cp.set("keys", String(lot.keys).slice(0, 20));
    // 28.09.2026 (Федор, Tesla Model Y IAAI 40084037): оценка ремонта ЭТОГО VIN — прямой факт, которого
    // не знает ни ACV, ни текстовая категория повреждения («Structural» может быть и копеечной царапиной
    // по раме, и настоящим тяжёлым случаем — оценка ремонта показывает, какой именно).
    if(Number(lot.repairCost) > 0) cp.set("repair", String(toUsd(lot.repairCost)));
    // Самодиагностика (guide_miss): чтобы сервер видел, когда реальная ставка/резерв/прошлый раунд
    // выше вилки, и мог залогировать локацию/штат/пробег для будущей правки формулы.
    // 08.10.2026 (аудит): lot.id уже содержит префикс площадки ("iaai-45899168", см. normalizeLot) —
    // код дописывал его ЕЩЁ РАЗ ("iaai-iaai-45899168"), строки guide_miss не совпадали с id лота на сайте.
    if(lot.id != null) cp.set("lot_id", String(lot.id).slice(0, 80));
    if(lot.auction) cp.set("auction", String(lot.auction).slice(0, 10));
    if(Number(lot.currentBid) > 0) cp.set("bid", String(toUsd(lot.currentBid)));
    if(Number(lot.sellerReserve) > 0) cp.set("reserve", String(toUsd(lot.sellerReserve)));
    const maxHistBid = Array.isArray(lot.priceHistory) ? Math.max(0, ...lot.priceHistory.map(h => Number(h && h.bid) || 0)) : 0;
    if(maxHistBid > 0) cp.set("histbid", String(toUsd(maxHistBid)));
    // 08.12.2026 (Федор, Camry 2026 IAAI 46171161): якорь по прошлым торгам ЭТОЙ машины — макс. ставка в НЕпроданных раундах за ~5 мес.
    // (не текущий раунд). Сервер опускает слишком высокий ориентир к диапазону «ставка…резерв» (priceGuide.historyAnchor).
    if(Array.isArray(lot.priceHistory)){
      const nowMs = Date.now();
      const ub = Math.max(0, ...lot.priceHistory.filter(h => h && !h.current && /not.?sold|unsold/i.test(String(h.status || "")) && Number(h.bid) > 0
        && (!h.date || (Date.parse(h.date) <= nowMs && nowMs - Date.parse(h.date) < 150 * 864e5))).map(h => Number(h.bid) || 0));
      if(ub >= 800) cp.set("ubid", String(toUsd(ub)));
    }
    if(lot.stateCode) cp.set("state", String(lot.stateCode).slice(0, 10));
    if(lot.location) cp.set("loc", String(lot.location).slice(0, 80));
    return cp;
  }
  const compsCache = {};
  // Прогноз для карточки: comps (поколение, состояние, вес по году/пробегу, без
  // утиля, только завершённые торги) → диапазон p25–p75. Если своего поколения
  // мало (<4 продаж) — агрегат по году (точный год, затем ±1).
  async function forecastForLot(lot){
    const cp = compsParamsFor(lot); const key = cp.toString();
    if(!compsCache[key]) compsCache[key] = api(`/api/auctions?${cp}`).catch(() => null);
    const cr = await compsCache[key];
    const c = cr && cr.ok && cr.comps;
    if(c && c.guide && c.p25 > 0) return {lo:c.p25, hi:c.p75, src:"guide", guide:true};
    if(c && c.count && c.p25 > 0 && c.p75 >= c.p25) return {lo:c.p25, hi:c.p75, src:"comps"};
    const rows = await statsRowsFor(lot.makeId, lot.modelId);
    const f = forecastFromRows(rows, lot, 0) || forecastFromRows(rows, lot, 1);
    return f ? {lo:f.lo, hi:f.hi, src:"stats"} : null;
  }
  // Липкая панель на телефоне: вместо названия (оно и так в шапке) — итог «под ключ» из
  // калькулятора лота; тап по нему прокручивает к расчёту. Главная цифра страницы была на 3-м экране.
  // Сообщение менеджеру с лота одним тапом (15.12.2026: на лотах 1 650 посетителей/нед., а написали ~60) — Telegram/WhatsApp с готовым текстом:
  // машина, площадка+лот, цена под ключ из калькулятора на момент нажатия и ссылка на страницу. Ссылки пересобираются при каждом пересчёте.
  function lotMsgText(lot){
    const name = [lot.year, lot.make, displayModel(lot.model)].filter(Boolean).join(" ");
    const tot = (document.getElementById("lotCalcTotal")?.textContent || "").trim();
    const aucLot = [String(lot.auction || "").toUpperCase(), lot.lot].filter(Boolean).join(" ");
    return `${L("Здравствуйте! Интересует лот")}: ${name}${aucLot ? ` (${aucLot})` : ""}${/\d/.test(tot) ? ` — ${L("под ключ")} ≈ ${tot}` : ""}. ${location.origin}${location.pathname}`;
  }
  function syncMsgLinks(){
    const lot = state.selectedLot;
    if(!lot) return;
    const txt = encodeURIComponent(lotMsgText(lot));
    document.querySelectorAll("[data-lot-msg]").forEach(a => {
      a.href = a.dataset.lotMsg === "tg" ? `https://t.me/${TG_USER}?text=${txt}` : `https://api.whatsapp.com/send?phone=${WA_PHONE}&text=${txt}`;
    });
  }
  function syncStickyTotal(){
    syncMsgLinks();
    const box = document.getElementById("lotStickyTotalV1");
    const src = document.getElementById("lotCalcTotal");
    if(!box || !src) return;
    if(src.closest(".calcBannedV1")){ box.hidden = true; const t0 = box.parentElement && box.parentElement.querySelector(".lotStickyTitleV1"); if(t0) t0.hidden = false; return; }   // расчёта нет (запрет экспорта / водный транспорт)
    const txt = (src.textContent || "").trim();
    const ok = /\d/.test(txt);
    box.hidden = !ok;
    if(ok) box.querySelector("b").textContent = txt;
    const title = box.parentElement && box.parentElement.querySelector(".lotStickyTitleV1");
    if(title) title.hidden = ok;
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-sticky-calc]");
    if(!b) return;
    const calc = document.querySelector("#auctionDetail .lotCalcV2");
    if(calc) calc.scrollIntoView({behavior:"smooth", block:"start"});
  });

  // История по VIN для карточек на странице (пачкой). Строка «История» в карточке
  // перерисовывается по VIN-данным: «продавалась N раз · последняя $X (MM/YY)».
  // Живые ставка и резерв для карточек на странице: база обновляется с лагом (Tesla: в базе $13 500,
  // на IAAI уже $17 200, резерв появился после синка). Пачкой ≤30 лотов через action=livebids.
  async function updateCardLiveBids(){
    const cards = [...document.querySelectorAll("#auctionCards .dbCard")];
    const byId = new Map(state.items.map(l => [String(l.id), l]));
    // 26.11.2026 (экономия лимита провайдера): живая сверка нужна лотам, у которых скоро/только что были торги (продан? дата сдвинулась?) и лотам без даты;
    // торги через сутки база и так знает (синк ближайших торгов) — их не опрашиваем.
    const nearNow = l => { const t = Date.parse(l.auctionDate || ""); return !Number.isFinite(t) || (t > Date.now() - 6 * 3600e3 && t < Date.now() + 10 * 3600e3); };
    const ids = cards.map(cd => cd.querySelector(".dbPhoto")?.dataset.lid).filter(id => byId.has(String(id)) && enrichable(byId.get(String(id))) && !lotSaleState(byId.get(String(id))).isSold && nearNow(byId.get(String(id))));
    if(!ids.length) return;
    let live = {};
    const ndIds = ids.slice(0, 30).filter(id => !byId.get(String(id)).auctionDate);   // карточки без даты в списке — серверу нужно сохранить найденную дату
    try{ const r = await api(`/api/auctions?action=livebids&ids=${encodeURIComponent(ids.slice(0, 30).join(","))}${ndIds.length ? `&nd=${encodeURIComponent(ndIds.join(","))}` : ""}`); live = r.items || {}; }catch(e){ return; }
    let healed = false;
    // 30.09.2026 (Федор со скриншота: лот с фильтром «дата 30.09–30.09» показывал машину с торгами 5 окт.) —
    // торги перенесли ПОСЛЕ того, как лот попал в отфильтрованную выдачу; карточка ниже просто перерисовывалась
    // с новой датой на месте, не проверяя, что эта дата вообще ещё попадает в явно выбранный пользователем
    // диапазон. Читаем диапазон один раз до цикла — те же поля, что заполняет форма фильтров.
    const dateFromF = document.querySelector('input[name="auctionDateFrom"]')?.value || "";
    const dateToF = document.querySelector('input[name="auctionDateTo"]')?.value || "";
    cards.forEach(cd => {
      const lid = cd.querySelector(".dbPhoto")?.dataset.lid; const lot = byId.get(String(lid)); const lv = live[lid];
      if(!lot || !lv) return;
      // 07.10.2026: IAAI часто перестаёт отдавать seller_reserve ПОСЛЕ закрытия Timed-лота — наивный Object.assign
      // стирал уже показанный резерв нулём на следующем опросе (карточка «теряла» резерв). Берём новое значение,
      // только если оно реально пришло; иначе оставляем прежнее известное (никогда не регрессируем на 0).
      Object.assign(lot, {currentBid:lv.currentBid, buyNow:lv.buyNow, sellerReserve:(Number(lv.sellerReserve) > 0 ? lv.sellerReserve : lot.sellerReserve), saleStatus:lv.saleStatus || lot.saleStatus, timed:lv.timed});
      // Данные самого лота расходятся со списком: лот уже продан, либо торги перенесены — перерисовываем карточку и лечим базу.
      const liveMs = Date.parse(lv.auctionDate || ""), listMs = Date.parse(lot.auctionDate || "");
      const dateMoved = Number.isFinite(liveMs) && Number.isFinite(listMs) && Math.abs(liveMs - listMs) > 2 * 3600e3;
      // 04.11.2026 (Федор: «есть машины без даты аукциона, а они по факту уже имеют дату»): лот без даты в
      // списке только что получил её у аукциона (`listMs` невалиден, `liveMs` — валиден). Раньше это не ловилось
      // вовсе: `dateMoved` требует ОБЕ даты, поэтому Object.assign ниже никогда не трогал auctionDate для
      // такого лота — карточка молча оставалась «без даты», хотя фид её уже отдаёт.
      const dateAssigned = !Number.isFinite(listMs) && Number.isFinite(liveMs);
      const newDay = String(lv.auctionDate || "").slice(0, 10);
      const dateOutOfFilter = (dateMoved || dateAssigned) && (dateFromF || dateToF) && ((dateFromF && newDay < dateFromF) || (dateToF && newDay > dateToF));
      if(lv.sold || dateMoved || dateAssigned){
        Object.assign(lot, {auctionDate:lv.auctionDate || lot.auctionDate}, lv.sold ? {statusId:6, statusName:"sold", lotStatus:"sold", finalBid:lv.finalBid || lv.currentBid} : {});
        // Текущие вкладки показывают только актуальные торги: сыгравший лот (или перенесённый мимо явного
        // фильтра по дате) убираем (в «Архиве»/«Избранном» и при поиске по VIN/номеру — оставляем как есть).
        const keepSold = ["archived", "favorites"].includes(state.tab) || !!String($("#auctionSmartSearch")?.value || "").trim();
        if((lv.sold || dateOutOfFilter) && !keepSold){
          cd.classList.add("dbCardGoneV1");
          setTimeout(() => { try{ cd.remove(); }catch(e){} }, 350);
          const ix = state.items.indexOf(lot); if(ix >= 0) state.items.splice(ix, 1);
        }else{
          try{ cd.insertAdjacentHTML("afterend", renderCard(lot)); cd.remove(); }catch(e){}
        }
        // 27.11.2026: фоновый detail&fresh=1 убран — livebids уже лечит строку в базе (upsertClosedLot), лишние 2 платных запроса на карточку
        healed = true;
        return;
      }
      const box = cd.querySelector(".dbPriceBox b"); const isCa = !!findCanadaLocation(lot);
      const v = lv.currentBid || (state.tab === "buy_now" ? lv.buyNow : 0);
      if(box && v > 0){ box.textContent = isCa ? moneyCad(v) : money(v); box.classList.remove("dbNoBidV1"); }
      const photoPrice = cd.querySelector(".dbPhotoPrice"); if(photoPrice && v > 0) photoPrice.textContent = isCa ? moneyCad(v) : money(v);
      const mob = cd.querySelector(".dbMobPriceV1 b"); if(mob && v > 0) mob.textContent = isCa ? moneyCad(v) : money(v);
      const wrap = cd.querySelector(".dbPriceWrap"); let res = cd.querySelector(".dbReserveV1");
      if(lv.sellerReserve > 0 && wrap){
        if(!res){ res = document.createElement("div"); res.className = "dbReserveV1"; const sale = cd.querySelector(".dbSale"); (sale || cd.querySelector(".dbPriceBox")).insertAdjacentElement("afterend", res); }
        res.innerHTML = `${L("Резерв продавца")}: <b>${isCa ? moneyCad(lv.sellerReserve) : money(lv.sellerReserve)}</b>`;
      }
    });
    if(healed) idle(updateCardVinHistory);
  }
  const vinHistCache = {}, vinRetryN = {};
  // 27.10.2026 (QA-аудит): vinHistCache растёт на каждый увиденный VIN за всю сессию без эвикции —
  // на долгой сессии (каталог листают часами) копится без возврата памяти. Держим последние N.
  const MAX_VIN_CACHE = 3000;
  function trimVinHistCache(){
    const keys = Object.keys(vinHistCache);
    if(keys.length > MAX_VIN_CACHE) keys.slice(0, keys.length - MAX_VIN_CACHE).forEach(k => delete vinHistCache[k]);
  }
  // «Назад в каталог»: место, откуда открыли лот (фильтры/страница — в URL, положение прокрутки — здесь и в sessionStorage).
  const BACK_KEY = "apexBackV1", BACK_FLAG = "apexBackFlag";
  let pendingScrollRestore = null;
  const catalogSeo = {title:document.title, desc:document.querySelector('meta[name="description"]')?.getAttribute("content") || "",
    canon:document.querySelector('link[rel="canonical"]')?.getAttribute("href") || "", ogUrl:document.querySelector('meta[property="og:url"]')?.getAttribute("content") || ""};
  function saveBackSnap(){
    const snap = {href:location.pathname + location.search, y:Math.round(window.scrollY), t:Date.now()};
    state.backSnap = snap;
    try{ sessionStorage.setItem(BACK_KEY, JSON.stringify(snap)); }catch(e){}
    seqSave();
  }
  // Лента лотов: те же лоты, что были на экране каталога, — на странице лота «‹ предыдущий · следующий ›» (и свайп).
  const SEQ_KEY = "apexLotSeqV1";
  function seqSave(){
    try{
      const ids = (state.items || []).filter(l => l && l.lot && l.auction).slice(0, 120).map(l => [l.auction, String(l.lot), lotSlug(l)]);
      if(ids.length > 1) sessionStorage.setItem(SEQ_KEY, JSON.stringify({t:Date.now(), ids}));
    }catch(e){}
  }
  function seqRead(){
    try{ const v = JSON.parse(sessionStorage.getItem(SEQ_KEY) || "null"); return v && Date.now() - v.t < 6 * 3600e3 && Array.isArray(v.ids) ? v : null; }catch(e){ return null; }
  }
  function seqIndex(seq, lot){
    return seq && lot ? seq.ids.findIndex(x => x[0] === lot.auction && String(x[1]) === String(lot.lot)) : -1;
  }
  function seqMount(lot){
    document.querySelectorAll(".lotSeqV1").forEach(n => n.remove());
    // 23.12.2026 (Федор: «это надо убрать и с мобильной, и с ПК версии»): панель «Предыдущий · 3 из 3 · Следующий» (и свайп по шапке, и ←/→)
    // над лотом больше не показываем. Код оставлен, чтобы вернуть одной строкой: убрать этот return.
    return;
    const seq = seqRead(), i = seqIndex(seq, lot);
    if(i < 0) return;
    const panel = document.querySelector("#auctionDetail .auctionDetailPanelV1");
    if(!panel) return;
    const n = seq.ids.length;
    const arrow = d => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
    const bar = document.createElement("div");
    bar.className = "lotSeqV1";
    bar.innerHTML = `<button type="button" data-seq="-1" ${i <= 0 ? "disabled" : ""}>${arrow("M15 18l-6-6 6-6")}<span>${L("Предыдущий")}</span></button>` +
      `<em>${i + 1} ${L("из")} ${n}</em>` +
      `<button type="button" data-seq="1" ${i >= n - 1 ? "disabled" : ""}><span>${L("Следующий")}</span>${arrow("M9 18l6-6-6-6")}</button>`;
    panel.insertBefore(bar, panel.firstChild);
    bar.addEventListener("click", e => { const b = e.target.closest("[data-seq]"); if(b && !b.disabled) seqGo(Number(b.dataset.seq)); });
    // Свайп влево/вправо по шапке лота (галерея листает свои фото — её не трогаем)
    const head = panel.querySelector(".detailHeaderV1");
    if(head && !head.__seqSwipe){
      head.__seqSwipe = true;
      let sx = 0, sy = 0, st = 0;
      head.addEventListener("touchstart", e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); }, {passive:true});
      head.addEventListener("touchend", e => {
        const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
        if(Date.now() - st < 600 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) seqGo(dx < 0 ? 1 : -1);
      }, {passive:true});
    }
  }
  function seqGo(dir){
    const lot = state.selectedLot, seq = seqRead(), i = seqIndex(seq, lot), j = i + dir;
    if(i < 0 || j < 0 || j >= seq.ids.length) return;
    const [auction, lotNo, slug] = seq.ids[j];
    const href = "/auctions/" + encodeURIComponent(slug);
    const known = (state.items || []).find(l => String(l.lot) === String(lotNo) && l.auction === auction);
    if(!known){ location.href = withLang(href); return; }
    const go = () => {
      try{ history.pushState({apexLot:1, d:((history.state && history.state.d) || 0) + 1}, "", withLang(href)); }catch(_){ location.href = withLang(href); return; }
      renderDetail(known);
      forceTop();
      refreshDetailInBackground({auction, lot:lotNo});
    };
    try{
      if(document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches){
        document.documentElement.dataset.vtDir = dir > 0 ? "next" : "prev";
        const vt = document.startViewTransition(go);
        vt.finished.finally(() => { delete document.documentElement.dataset.vtDir; });
      }else go();
    }catch(_){ go(); }
  }
  document.addEventListener("keydown", e => {
    if((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if(/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || "") || (e.target && e.target.isContentEditable)) return;
    if(document.querySelector(".lbV1:not([hidden]), .lbV1.isOpenV1, #lotLightbox:not([hidden])")) return;
    if(!document.querySelector(".lotSeqV1")) return;
    seqGo(e.key === "ArrowRight" ? 1 : -1);
  });
  function readBackSnap(){
    try{ const v = JSON.parse(sessionStorage.getItem(BACK_KEY) || "null"); return v && Date.now() - v.t < 6 * 3600e3 ? v : null; }catch(e){ return null; }
  }
  // Каталог остался в DOM (лот открывали без перезагрузки) — просто показываем его на прежнем месте
  function showCatalogAgain(){
    const snap = state.backSnap || readBackSnap();
    const det = $("#auctionDetail");
    if(det){ det.hidden = true; det.innerHTML = ""; }
    document.documentElement.classList.remove("aucLotPageV1");
    $("#auctionCatalog").hidden = false;
    document.title = catalogSeo.title;
    const md = document.querySelector('meta[name="description"]'); if(md && catalogSeo.desc) md.setAttribute("content", catalogSeo.desc);
    { const cu = location.origin + location.pathname + location.search; setPageUrlMeta(cu, cu); }   // вернулись в каталог — адрес каталога (с фильтрами), а не лота
    const y = snap ? snap.y : 0;
    window.scrollTo(0, y);
    setTimeout(() => window.scrollTo(0, y), 150);   // картинки подгрузились и чуть сдвинули вёрстку
    state.backSnap = null;
  }
  async function updateCardVinHistory(){
    const cards = [...document.querySelectorAll("#auctionCards .dbCard")];
    const byId = new Map(state.items.map(l => [String(l.id), l]));
    const need = [];
    cards.forEach(card => {
      const lid = card.querySelector(".dbPhoto")?.dataset.lid;
      const lot = byId.get(String(lid));
      if(lot && enrichable(lot) && lot.vin && lot.vin.length === 17 && vinHistCache[lot.vin] === undefined) need.push(lot.vin);
    });
    const uniq = [...new Set(need)];
    for(let i = 0; i < uniq.length; i += 30){
      try{
        const r = await api(`/api/auctions?action=vinhist&vins=${encodeURIComponent(uniq.slice(i, i + 30).join(","))}`);
        Object.assign(vinHistCache, r.items || {});
        uniq.slice(i, i + 30).forEach(v => { if(vinHistCache[v] === undefined) vinHistCache[v] = null; });   // фид не вернул VIN — не оставляем заглушку навсегда
      }catch(e){ uniq.slice(i, i + 30).forEach(v => { vinHistCache[v] = null; }); }
    }
    trimVinHistCache();
    // Не получилось узнать историю (фид не ответил) — пробуем ещё пару раз, а не оставляем карточку «неизвестной»
    const retry = uniq.filter(v => vinHistCache[v] === null && ((vinRetryN[v] = (vinRetryN[v] || 0) + 1) <= 2));
    if(retry.length) setTimeout(() => { retry.forEach(v => { delete vinHistCache[v]; }); updateCardVinHistory(); }, 6000);
    cards.forEach(card => {
      const lid = card.querySelector(".dbPhoto")?.dataset.lid;
      const lot = byId.get(String(lid)); if(!lot || !lot.vin || !enrichable(lot)) return;
      const h = vinHistCache[lot.vin];
      if(!h){
        if(h === null && (vinRetryN[lot.vin] || 0) > 2){
          const pend = card.querySelector(".dbHistPendingV1");
          if(pend){ const tmp = document.createElement("ul"); tmp.innerHTML = dbCheckHistory(lot.priceHistory, lot, true); const li2 = tmp.firstElementChild; if(li2) pend.replaceWith(li2); }
        }
        return;
      }
      const li = [...card.querySelectorAll(".dbChecks li")].find(x => /История/.test(x.textContent));
      if(!li) return;
      // Прошлые заходы = записи ДРУГИХ лотов (текущий номер — это текущие/эти торги, не «ранее»).
      const curDay = String(lot.auctionDate || "").slice(0, 10);
      const entries = foldSameLotSale(Array.isArray(h.entries) ? h.entries : [], lot);
      const {isSold} = lotSaleState(lot);
      // Защита от устаревшего ответа vinhist из CDN-кэша (Федор 16.10.2026, BMW X5 71697016): «sold»
      // ТОГО ЖЕ номера лота с датой раньше текущих торгов, пока лот не продан, — не продажа (лот
      // перевыставили под тем же номером; фид метит прошлый раунд «sold» с пред-ставкой).
      const curMs = Date.parse(lot.auctionDate || "");
      entries.forEach(e => { if(e.status === "sold" && String(e.lot) === String(lot.lot) && !isSold && Number.isFinite(curMs) && Date.parse(e.date) < curMs - 3600e3) e.status = "not_sold"; });
      const past = entries.filter(e => !isCurrentRound(e, lot));
      const pastSold = past.filter(e => e.status === "sold" && !isSameLotEntry(e, lot));
      const fmt = d => { const t = Date.parse(d); return Number.isFinite(t) ? new Date(t).toLocaleDateString(window.APEX_LANG === "ro" ? "ro-RO" : window.APEX_LANG === "en" ? "en-GB" : "ru-RU", {day:"numeric", month:"short", year:"numeric"}) : d; };
      if(!past.length){
        li.className = "dbCheck good";
        li.innerHTML = `${dbIco("check")}<span><b>${L("История:")}</b> ${isSold ? L("Единственная продажа") : L("Ранее не продавалась")}</span>`;
        return;
      }
      // Правило Федора (25.09.2026): менялся номер лота или была продажа — машина подозрительная (перекуп, особенно при неизвестном продавце);
      // страховая выставляет тот же лот 2–4 раза без продаж — обычная машина.
      const lotChanged = past.some(e => e.lot && String(e.lot) !== String(lot.lot));
      const ph = card.querySelector(".dbPhoto");
      if(pastSold.length || lotChanged){
        const last = pastSold[0];
        const laterSale = !!last && curDay && String(last.date).slice(0, 10) > curDay;
        if(pastSold.length && ph && !ph.querySelector(".simResoldV1")) ph.insertAdjacentHTML("beforeend", `<span class="simResoldV1 dbResoldV1">${dbIco(toneIcon("bad"))}${laterSale ? L("Перевыставлена") : L("Продан ранее")}</span>`);
        const txt = pastSold.length
          ? `${laterSale ? L("Перепродана позже") : L("Продаж")}${laterSale ? "" : `: ${pastSold.length}`}${last.bid ? ` · ${findCanadaLocation(lot) ? moneyCad(last.bid) : money(last.bid)}` : ""}`
          : `${L("Менялся лот")}: ${new Set(past.map(e => String(e.lot))).size}`;
        li.className = "dbCheck bad";
        li.innerHTML = `${dbIco(toneIcon("bad"))}<span><b>${L("История:")}</b> ${txt}${!laterSale && !sellerIsInsurance(lot) ? `<em class="dbResaleTagV1">${L("Перекуп")}</em>` : ""}</span>`;
      }else{
        // Тот же НОМЕР ЛОТА повторяется (не продан, не менялся номер) — это НЕ перекуп, машину просто
        // не покупают (частый случай у прокатных компаний). Перекуп бывает только когда номер лота
        // МЕНЯЕТСЯ (см. lotChanged выше) — тогда машина реально уходила на новые торги (Федор 29.09.2026).
        const unknownSeller = !sellerIsInsurance(lot) && past.length >= 3;
        li.className = unknownSeller ? "dbCheck warn" : "dbCheck neutral";
        const histTxt = L("Выставлялась ранее");
        li.innerHTML = `${dbIco(unknownSeller ? toneIcon("warn") : "dot")}<span><b>${L("История:")}</b> ${unknownSeller ? `<span class="dbHistWarnTxtV1">${histTxt}</span>` : histTxt} (${past.length})</span>`;
      }
      // Feduk Clean Select включён, а по истории это перекуп (метка «Перекуп») — карточке здесь не место: убираем (база могла ещё не пометить лот)
      if(document.querySelector('#auctionFiltersForm input[name="smart"]:checked') && card.querySelector(".dbResaleTagV1")){
        card.classList.add("dbCardGoneV1");
        setTimeout(() => { try{ card.remove(); }catch(e){} }, 350);
        const ix = state.items.indexOf(lot); if(ix >= 0) state.items.splice(ix, 1);
      }
    });
  }

  // Прогноз только для 2017+ (старше — не интересно) и только для непроданных.
  const FORECAST_MIN_YEAR = 2017;
  // Федор (25.09.2026): интересуют лоты 2017 г. и свежее; старше — без фоновых проверок (история VIN, оценка, live-ставки), только на странице лота.
  function enrichable(lot){ return (Number(lot && lot.year) || 0) >= FORECAST_MIN_YEAR; }
  // Поля для оценки лота — то же, что compsParamsFor, но ПЛОСКИМ объектом (для JSON-батча).
  function compsFieldsFor(lot){
    const cp = compsParamsFor(lot);
    const o = {}; for(const [k, v] of cp.entries()) o[k] = v;
    if(lot.engineId) o.engine_id = String(lot.engineId);
    return o;
  }
  // 23.09.2026: раньше каждая карточка тянула /api/auctions?action=comps СВОИМ запросом — на
  // странице с 30 лотами это до 19 живых HTTP-запросов подряд (~6с, пока не досчитаются все).
  // Один POST на весь видимый экран — как уже сделано для vinhist/livebids.
  // Оценки лотов кэшируем на клиенте (10 мин): предзагрузка до отрисовки списка → карточки появляются сразу с «Ориентиром».
  const forecastCache = new Map();
  async function forecastBatch(items){
    const fresh = it => { const e = forecastCache.get(it.id); return e && Date.now() - e.t < 10 * 60e3; };
    const need = items.filter(it => !fresh(it));
    if(need.length){
      const r = await api("/api/auctions?action=compsbatch", {method:"POST", body:{items:need}});
      const got = (r && r.items) || {};
      need.forEach(it => {
        forecastCache.set(it.id, {c:got[it.id] || null, t:Date.now()});
        if(forecastCache.size > 2000) forecastCache.delete(forecastCache.keys().next().value);   // 27.10.2026 (QA-аудит)
      });
    }
    const out = {}; items.forEach(it => { const e = forecastCache.get(it.id); if(e && e.c) out[it.id] = e.c; });
    return out;
  }
  async function enrichBeforeRender(list){
    const lots = (list || []).slice(0, 60);
    const fc = lots.filter(forecastPending).map(lot => ({id:String(lot.id), ...compsFieldsFor(lot)}));
    const vins = [...new Set(lots.filter(enrichable).map(l => String(l.vin || "")).filter(v => v.length === 17 && vinHistCache[v] === undefined))];
    const jobs = [];
    if(fc.length) jobs.push(forecastBatch(fc).catch(() => {}));
    for(let i = 0; i < vins.length; i += 30){
      const part = vins.slice(i, i + 30);
      jobs.push(api(`/api/auctions?action=vinhist&vins=${encodeURIComponent(part.join(","))}`)
        .then(r => { Object.assign(vinHistCache, r.items || {}); part.forEach(v => { if(vinHistCache[v] === undefined) vinHistCache[v] = null; }); trimVinHistCache(); })
        .catch(() => {}));
    }
    if(!jobs.length) return;
    // Ждём не дольше 1.1 с: успели — карточки рисуются сразу готовыми, нет — с заглушками (см. dbHistPendingV1 / dbForecastSkelV1).
    await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, 1100))]);
  }
  // Карточка, у которой ожидается «Ориентир»: резервируем место со скелетоном (иначе блок цены вырастал, когда оценка приходила).
  function forecastPending(lot){
    try{ return !!(lot && lot.makeId && lot.modelId && (Number(lot.year) || 0) >= FORECAST_MIN_YEAR && !lotSaleState(lot).isSold); }catch(e){ return false; }
  }
  function clearForecastSkeletons(){
    document.querySelectorAll('[data-forecast][data-pending="1"]').forEach(n => { n.removeAttribute("data-pending"); n.innerHTML = ""; n.hidden = true; });
  }
  async function updateCardForecasts(){
    const nodes = [...document.querySelectorAll("[data-forecast]")];
    if(!nodes.length) return;
    const byId = new Map(state.items.map(l => [String(l.id), l]));
    const jobs = [];
    nodes.forEach(node => {
      const lot = byId.get(node.dataset.forecast);
      if(!lot || !lot.makeId || !lot.modelId) return;
      if((Number(lot.year) || 0) < FORECAST_MIN_YEAR) return;
      if(lotSaleState(lot).isSold) return;
      jobs.push({node, lot});
    });
    if(!jobs.length){ clearForecastSkeletons(); return; }
    const items = jobs.map(({lot}) => ({id:String(lot.id), ...compsFieldsFor(lot)}));
    let results = {};
    try{ results = await forecastBatch(items); }catch(e){ clearForecastSkeletons(); return; }
    jobs.forEach(({node, lot}) => {
      node.removeAttribute("data-pending"); node.innerHTML = ""; node.hidden = true;
      const c = results[String(lot.id)]; if(!c || !document.body.contains(node)) return;
      // Зеркало старого forecastForLot: guide (таблица Федора) → comps (похожие продажи) → stats (агрегат).
      const f = (c.guide && c.p25 > 0) ? {lo:c.p25, hi:c.p75, src:"guide", guide:true}
        : c.src === "stats" ? {lo:c.p25, hi:c.p75, src:"stats"}
        : (c.count && c.p25 > 0 && c.p75 >= c.p25) ? {lo:c.p25, hi:c.p75, src:"comps"}
        : null;
      if(!f || !(f.hi >= f.lo)) return;
      const lo = f.guide ? f.lo : Math.floor(f.lo / 500) * 500, hi = f.guide ? f.hi : Math.max(round500(f.hi), lo + 500);
      // Ставка или резерв продавца уже выше вилки → оценка опровергнута рынком, не показываем (2026 Tesla: ставка $22.5k при «$15–17k»).
      if(Number(lot.currentBid) > hi || Number(lot.sellerReserve) > hi) return;
      node.innerHTML = `<span class="dbForecastLabV1">${dbIco("chart")}${L("Ориентир")}</span><b>${money(lo)} – ${money(hi)}</b>`;
      node.dataset.src = f.src;
      node.hidden = false;
    });
  }

  // ---- Счётчики лотов на вкладках (как у BidCars) ----
  let tabCountSeq = 0;
  // Число Timed-лотов на быстрой кнопке (только без фильтров; тот же запрос греет крон warm)
  async function updateTimedBadge(seq){
    const btn = document.getElementById("quickTimedV1"); if(!btn) return;
    try{
      const r = await api("/api/auctions?action=search&saleStatus=timed&per_page=1&tab=all&auction=all");
      if(seq !== tabCountSeq) return;
      const n = Number(r && r.total) || 0;
      let b = btn.querySelector(".tabCountV1");
      if(!n){ b && b.remove(); return; }
      if(!b){ b = document.createElement("span"); b.className = "tabCountV1"; btn.appendChild(b); }
      b.textContent = n > 999 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n);
    }catch(e){}
  }
  async function updateTabCounts(){
    const seq = ++tabCountSeq;
    const base = formParams();
    base.delete("tab"); base.delete("page"); base.set("per_page", "1");
    const setBadge = (tab, total) => {
      const btn = document.querySelector(`[data-tab="${tab}"]`);
      if(!btn) return;
      let badge = btn.querySelector(".tabCountV1");
      if(!badge){ badge = document.createElement("span"); badge.className = "tabCountV1"; btn.appendChild(badge); }
      badge.textContent = total ? (total > 999 ? `${Math.round(total / 1000)}k` : String(total)) : "";
    };
    // Без фильтров и по всем площадкам — одним запросом action=count (те же числа, что в заголовке),
    // вместо трёх поисков: меньше нагрузки на базу, и вкладки не расходятся с заголовком.
    const fp = new URLSearchParams(base); ["auction","sort","per_page"].forEach(k => fp.delete(k));
    if(![...fp.keys()].length && (base.get("auction") || "all") === "all"){
      try{
        const c = await api("/api/auctions?action=count");
        if(seq !== tabCountSeq) return;
        if(c && c.total > 0){ setBadge("soon", Number(c.soon) || 0); setBadge("buy_now", Number(c.buyNow) || 0); setBadge("archived", Number(c.archived) || 0); updateTimedBadge(seq); return; }
      }catch(e){ /* ниже — обычный путь */ }
    }
    // С фильтрами/площадкой бейджи не считаем: три отдельных запроса шли из разных источников (база/живой фид)
    // и давали «Архив 168» рядом с «170 903» в шапке. Убираем бейджи, чтобы не врать.
    if(true){ document.querySelector("#quickTimedV1 .tabCountV1")?.remove(); ["soon","buy_now","archived"].forEach(tab => { const b = document.querySelector(`[data-tab="${tab}"] .tabCountV1`); if(b) b.remove(); }); return; }
    await Promise.all(["soon","buy_now","archived"].map(async tab => {   // «Завершенные» убраны 15.09.2026: 99% совпадали с архивом
      try{
        const p = new URLSearchParams(base);
        p.set("tab", tab);
        const r = await api(`/api/auctions?action=search&${p}`);
        if(seq !== tabCountSeq) return; // фильтры уже сменились
        const btn = document.querySelector(`[data-tab="${tab}"]`);
        if(!btn) return;
        let badge = btn.querySelector(".tabCountV1");
        if(!badge){ badge = document.createElement("span"); badge.className = "tabCountV1"; btn.appendChild(badge); }
        const total = Number(r.total) || 0;
        badge.textContent = total ? (total > 999 ? `${Math.round(total / 1000)}k` : String(total)) : "";
      }catch(e){ /* счётчики — украшение */ }
    }));
  }

  function matchSale(lot, sale){
    const list = Array.isArray(sale) ? sale : (sale ? String(sale).split(",") : []);
    if(!list.length) return true;
    return list.some(x => x === "timed" ? !!lot.timed
      : x === "on_approval" ? (lot.statusId === 4 || /approval/i.test(lot.statusName || ""))
      : lot.saleStatusKey === x);
  }

  function matchDateRange(lot, dateFrom, dateTo){
    if(!dateFrom && !dateTo) return true;
    if(!lot.auctionDate) return !dateFrom; // undated lots: show only when no "from" is set
    const lotDay = String(lot.auctionDate).slice(0, 10); // "YYYY-MM-DD"
    if(dateFrom && lotDay < dateFrom) return false;
    if(dateTo   && lotDay > dateTo)   return false;
    return true;
  }

  function skeletonCards(n = 6){
    const one = `<article class="dbCard dbSkelV1">
      <div class="dbPhoto skBoxV1"></div>
      <div class="dbBody">
        <div class="skLineV1 skW60"></div>
        <div class="skLineV1 skW40"></div>
        <div class="dbCols">
          <ul class="dbSpecs">${"<li><span class='skLineV1 skW80'></span></li>".repeat(5)}</ul>
          <ul class="dbChecks">${"<li><span class='skLineV1 skW80'></span></li>".repeat(4)}</ul>
        </div>
      </div>
      <aside class="dbAside"><div class="skLineV1 skW80"></div><div class="dbPriceBox skBoxV1" style="height:60px"></div></aside>
    </article>`;
    return one.repeat(n);
  }

  // Пагинация по ВСЕМУ каталогу: страница = запрос к серверу (30 лотов, уже отсортированных
  // по всей выборке). Раньше грузили 100 лотов и строили «страницы 1–4» только из них —
  // казалось, что каталог и сортировка — это пара страниц, остальное пряталось за «Показать ещё».
  // Исключение — фильтры, которые применяются в браузере (статус продажи, диапазон дат): там
  // по-прежнему берём пачки по 100 и листаем загруженное.
  const SERVER_PAGE_SIZE = 30, MAX_SERVER_PAGES = 400;
  // 23.09.2026: статус продажи (Timed / без резерва / на утверждении) и диапазон дат фильтруются НА СЕРВЕРЕ по всей базе
  // (searchFromDb), с честным total и пагинацией, а сортировка работает по всему отфильтрованному каталогу. Раньше эти фильтры
  // шли «клиентскими»: тянули пачки по 100 лотов и сортировали только внутри загруженных — «сортировка по паре страниц».
  // renderCards по-прежнему подстраховывает клиентским фильтром (live-фолбэк, когда база недоступна), но пагинация — серверная.
  function clientFilterActive(){ return budgetApplies(); }
  function isServerPaging(){ return state.tab !== "favorites" && !clientFilterActive(); }
  // Телефон (≤640px): вместо номеров страниц — бесконечная лента (кнопка «Показать ещё» + автоподгрузка при прокрутке, до 4 раз подряд).
  function mobileInf(){ return !!(window.matchMedia && window.matchMedia("(max-width:640px)").matches) && isServerPaging(); }
  let pgIO = null;

  function renderCards(){
    // 23.12.2026 (аудит моб. версии, RO/EN): список лотов часто рисовался раньше, чем пришёл словарь переводов (i18n-dict.js ~250 КБ грузится
    // параллельно), и подписи карточек оставались русскими («Текущая цена:», «Резерв продавца:», «💎 Выгодно», «Страница 1 из 400»).
    // Как только словарь готов — перерисовываем список и пагинацию один раз.
    if(window.APEX_LANG && window.APEX_LANG !== "ru" && !window.__APEX_DICT && !window.__dictRerenderV1 && typeof window.__apexEnsureDict === "function"){
      window.__dictRerenderV1 = true;
      window.__apexEnsureDict(() => { try{ renderCards(); renderPagination(); }catch(e){} });
    }
    const box = $("#auctionCards");
    const sale     = [...document.querySelectorAll('input[name="saleStatus"]:checked')].map(x => x.value);
    const dateFrom = document.querySelector('input[name="auctionDateFrom"]')?.value || "";
    const dateTo   = document.querySelector('input[name="auctionDateTo"]')?.value || "";
    const bOn = budgetApplies();
    const filtered = state.items.filter(lot => matchSale(lot, sale) && matchDateRange(lot, dateFrom, dateTo) && (!bOn || lotFitsBudget(lot)));
    state.filteredCount = filtered.length;
    // Бесконечная лента на телефоне: новая пачка ДОБАВЛЯЕТСЯ в конец, уже нарисованные карточки не перерисовываем
    if(state._appendedItems){
      const add = state._appendedItems.filter(lot => matchSale(lot, sale) && matchDateRange(lot, dateFrom, dateTo)); state._appendedItems = null;
      box.insertAdjacentHTML("beforeend", add.map(renderCard).join(""));
      renderPagination();
      return;
    }
    const start = (state.displayPage - 1) * state.displayPageSize;
    const pageItems = filtered.slice(start, start + state.displayPageSize);
    box.innerHTML = pageItems.map(renderCard).join("");
    if(bOn){
      setResultNum("");
      $("#auctionResultLabel").textContent = `${L("Показано")} ${filtered.length} (${L("влезает в бюджет под ключ")})`;
    }else if(sale.length && !isServerPaging()){
      setResultNum("");
      $("#auctionResultLabel").textContent = `${L("Показано")} ${filtered.length} (${L("фильтр статуса продажи")})`;
    }
    renderPagination();
    // Бюджетный режим: страница после клиентского фильтра может выйти пустой — подгружаем следующие пачки (до 5)
    if(bOn && state.hasMore && !state.loading && filtered.length < state.displayPageSize && (state._bAuto = (state._bAuto || 0) + 1) <= 5){ state.page++; loadLots({append:true}); }
  }

  function renderPagination(){
    const box = document.getElementById("paginationV1");
    if(!box) return;
    const server = isServerPaging();
    const totalPages = server
      ? Math.min(MAX_SERVER_PAGES, Math.max(Math.ceil((state.total || 0) / SERVER_PAGE_SIZE), state.hasMore ? state.page + 1 : state.page))
      : Math.ceil(state.filteredCount / state.displayPageSize);
    const inf = mobileInf();
    const showPageNums = totalPages > 1 && !inf;
    if(inf){
      const more = state.hasMore || state.page < totalPages;
      if(!more || !state.items.length){ box.hidden = true; return; }   // 27.12.2026: после сбоя первой страницы «Показать ещё» не рисуем (автоподгрузка просила стр. 2 при пустой выдаче)
      box.hidden = false;
      box.innerHTML = `<button class="pgLoadMoreBtnV1" id="pgLoadMoreBtn">${L("Показать ещё лоты")}</button><div class="pgInfoV1">${L("Страница")} ${state.page} ${L("из")} ${totalPages}</div>`;
      // автоподгрузка, когда кнопка подъезжает к экрану (не больше 4 раз подряд — потом только по тапу, чтобы не раздувать страницу)
      try{
        if(pgIO) pgIO.disconnect();
        const btn = document.getElementById("pgLoadMoreBtn");
        if(btn && "IntersectionObserver" in window && (state._autoMore || 0) < 4){
          pgIO = new IntersectionObserver(es => { if(es.some(x => x.isIntersecting) && !state.loading){ pgIO.disconnect(); state._autoMore = (state._autoMore || 0) + 1; btn.click(); } }, {rootMargin:"700px 0px"});
          pgIO.observe(btn);
        }
      }catch(_){}
      return;
    }
    if(!showPageNums && !state.hasMore){ box.hidden = true; return; }
    box.hidden = false;
    let html = "";
    if(showPageNums){
      const p = server ? state.page : state.displayPage;
      const vis = new Set([1, totalPages]);
      for(let i = Math.max(1, p - 2); i <= Math.min(totalPages, p + 2); i++) vis.add(i);
      const pages = [...vis].sort((a, b) => a - b);
      html += `<button class="pgBtnV1 pgNavV1"${p === 1 ? " disabled" : ""} data-page="${p - 1}">&#8249;</button>`;
      let prev = 0;
      for(const num of pages){
        if(num - prev > 1) html += `<span class="pgEllipsisV1">…</span>`;
        html += `<button class="pgBtnV1${num === p ? " pgActiveV1" : ""}" data-page="${num}">${num}</button>`;
        prev = num;
      }
      html += `<button class="pgBtnV1 pgNavV1"${p === totalPages ? " disabled" : ""} data-page="${p + 1}">&#8250;</button>`;
    }
    if(state.hasMore && !server){
      html += `<button class="pgLoadMoreBtnV1" id="pgLoadMoreBtn"${state.loading ? " disabled" : ""}>Показать ещё лоты</button>`;
    }
    box.innerHTML = html;
  }

  // Demo lots so the catalog is reviewable on localhost without AUCTIONS_API_KEY.
  function isLocalHost(){ return /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname); }
  function demoLots(){
    const base = o => Object.assign({
      id:"", auction:"copart", year:"", make:"", model:"", vin:"", lot:"", engine:"", drive:"",
      transmission:"", odometerText:"", damage:"", document:"", location:"", condition:"", seller:"",
      keys:"", priceHistory:[], photoCount:6, lotStatus:"upcoming", saleStatus:"На утверждении",
      currentBid:0, buyNow:0, estimatedRetailValue:0, auctionDate:"2026-06-24T19:30:00", image:""
    }, o);
    return [
      base({id:"demo1", year:"2017", make:"Ford", model:"Mustang EcoBoost", vin:"1FA6P8TH7H5205020", lot:"44500315", engine:"I4", drive:"RWD", transmission:"AT", odometerText:"105,000 mi", damage:"Front End / Bio-Chemical", document:"CA • Salvage", location:"Wilmington, CA", condition:"Не на ходу", seller:"Allied Solutions", keys:"Да", currentBid:1050, estimatedRetailValue:5500, image:"/assets/hot-bmw-5.png"}),
      base({id:"demo2", year:"2019", make:"Land Rover", model:"Range Rover Sport", vin:"SALWR2RE8KA828197", lot:"42923654", engine:"5.0L V8", drive:"4×4", transmission:"AT", odometerText:"78,000 mi", damage:"Front End", document:"CA • Salvage", location:"Los Angeles, CA", condition:"Заводится и едет", seller:"Progressive Insurance", keys:"Да", currentBid:15100, estimatedRetailValue:26000, image:"/assets/hot-bmw-x5.png"}),
      base({id:"demo3", year:"2021", make:"Mercedes-Benz", model:"E-Class", vin:"W1KZF8DB4MA948271", lot:"44758603", engine:"2.0L", drive:"RWD", transmission:"AT", odometerText:"41,000 mi", damage:"Rear End", document:"CA • Salvage", location:"Los Angeles, CA", condition:"Заводится и едет", seller:"GEICO", keys:"Да", currentBid:9800, estimatedRetailValue:21000, saleStatus:"Без резерва", image:"/assets/hot-mercedes-e.png"})
    ];
  }

  // Число в подзаголовке рядом с "лотов найдено/доступно" — отдельный span,
  // чтобы i18n-перевод самой фразы не ломался динамическим числом.
  function setResultNum(v){
    const el = document.getElementById("auctionResultNum");
    if(el) el.textContent = v === "" || v == null ? "" : String(v);
  }

  function renderFavorites(){
    state.items = favList();
    state.hasMore = false;
    $("#auctionCards").innerHTML = "";
    const pg = document.getElementById("paginationV1"); if(pg) pg.hidden = true;
    const catN = favCatalogList().length;
    $("#auctionResultCount").textContent = state.items.length + catN;
    setResultNum(state.items.length + catN);
    $("#auctionResultLabel").textContent = "в избранном";
    renderCards(false);
    if(catN) $("#auctionCards").insertAdjacentHTML("afterbegin", favCatalogBlock());
    setMessage(state.items.length || catN ? "" : "В избранном пусто. Нажмите ★ на карточке лота, чтобы сохранить его сюда.");
    // 02.10.2026 (Федор: «в избранном не обновляется актуальная инфа по продаже авто»): карточки
    // избранного — это СНИМОК лота на момент клика по звезде (favList читает localStorage), а
    // loadLots() (обычные вкладки) после рендера всегда досчитывает историю по VIN/ставку/оценку —
    // здесь этих вызовов не было вовсе, поэтому «Продано»/цена так и оставались старыми навсегда,
    // а «История» зависала на «проверяем…». updateCardLiveBids знает про вкладку «Избранное»
    // (keepSold — карточка обновляется на месте, а не исчезает) — просто не вызывался отсюда.
    updateCardVinHistory();
    updateCardForecasts();
    idle(updateCardLiveBids);
    syncUrl();
  }

  // «Ход конём»: дефолтная страница — витрина по типам техники (как BidCars).
  // Любой поиск/фильтр/вкладка выключает витрину (exitDiscovery) и показывает
  // полноценную выдачу.
  const SHOWCASE_TYPES = [[1, "Автомобили"], [2, "Мотоциклы"], [5, "Квадроциклы (ATV)"], [70, "Лодки"], [71, "Гидроциклы"]]; // «Грузовики» убраны из витрины 14.09.2026 — лишний раздел
  // Компактная карточка витрины: фото сверху, несколько в ряд (как BidCars)
  function renderShowcaseCard(lot, eager){
    const title = lotTitle(lot);
    const price = Number(lot.currentBid || 0);
    const buyNow = Number(lot.buyNow || 0);
    const hpStr = Number(lot.horsePower) > 0 ? `${lot.horsePower} ${L("л.с.")}` : "";
    const spec = [cleanEngine(lot.engine), hpStr, upAbbr(lot.drive)].filter(Boolean).join(" • ");
    const priceBar = price || buyNow
      ? `<span class="scPriceV1"><span>${buyNow && !price ? L("Купить сейчас") : L("Ставка")}</span><b>${money(price || buyNow)}</b></span>`
      : `<span class="scPriceV1 scPriceEmptyV1"><span>${L("Ставок пока нет")}</span></span>`;
    return `<a class="scCardV1" href="${detailHref(lot)}">
      <span class="scImgV1">${lot.image ? `<img src="${escapeHtml(cardImg(lot.image))}" data-full="${escapeHtml(lot.image)}" alt="${escapeHtml(title)}" ${eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : ""}<i class="scAucV1 ${lot.auction === "iaai" ? "scAucIaaiV1" : "scAucCopartV1"}">${escapeHtml(String(lot.auction || "").toUpperCase())}</i></span>
      <span class="scBodyV1">
        <b class="scTitleV1">${escapeHtml(title)}</b>
        ${spec ? `<span class="scSpecV1">${escapeHtml(spec)}</span>` : ""}
        <span class="scDateV1">${dbIco("calendar")}<span>${escapeHtml(dbDate(lot.auctionDate))}</span></span>
        ${priceBar}
      </span>
    </a>`;
  }
  async function loadShowcase(){
    const reqId = state.loadSeq = (state.loadSeq || 0) + 1;
    state.loading = true;
    setMessage("");
    if(!state.items.length) $("#auctionCards").innerHTML = skeletonCards(6);
    try{
      // Счётчики (шапка и «Автомобили N») — из ОДНОГО источника action=count; витринные запросы дают только карточки.
      // Страница НЕ ждёт счётчики: карточки рисуем сразу, числа (шапка, «Автомобили N») подставляем, когда придёт count.
      // Раньше Promise.all ждал count до 9с (7 оценок + точный счёт архива) — страница «висела» с пустым экраном.
      const crP = api("/api/auctions?action=count").catch(() => null);
      // 06.12.2026 (аудит скорости): раньше Promise.all ждал ВСЕ четыре запроса типов (легковые, мото, ATV, …) — при занятой базе
      // три побочных шли по 8 с, и карточки легковых (первые на экране) появлялись только после них, а картинки (LCP) — ещё позже
      // (замер: LCP 12 с на мобильном профиле). Теперь каждая секция рисуется в свой слот, как только пришёл её ответ;
      // первой ждём только секцию легковых.
      const reqs = SHOWCASE_TYPES.map(([id]) => api(`/api/auctions?action=search&per_page=30&vehicleType=${id}&sort=smart&auction=all&tab=all`).catch(() => null));
      const hasItems = r => !!(r && Array.isArray(r.items) && r.items.length);
      const shown = [];
      let typeCounts = null;   // числа по типам приходят отдельным запросом count — применяем и к секциям, что дорисовались позже
      const paintTypeNums = root => root.querySelectorAll(".scTypeNumV1[data-type-num]").forEach(b => { const n = typeCounts && Number(typeCounts[b.dataset.typeNum]) || 0; b.textContent = n ? n.toLocaleString("ru-RU") : ""; });
      const fillSlot = (i, r) => {
        const slot = document.querySelector(`#auctionCards [data-sc-slot="${i}"]`);
        if(!slot || !hasItems(r)) return;
        const [id, label] = SHOWCASE_TYPES[i];
        // Ротация как на главной: пул 30 → случайные 5 на каждом обновлении страницы.
        const pool = r.items.slice();
        for(let k = pool.length - 1; k > 0; k--){ const j = Math.floor(Math.random() * (k + 1)); [pool[k], pool[j]] = [pool[j], pool[k]]; }
        const cards = pool.slice(0, 5);
        shown.push(...cards);
        state.items = shown.slice();
        slot.innerHTML = `<section class="showcaseSecV1">
          <div class="showcaseHeadV1"><h2>${escapeHtml(label)}<b class="scTypeNumV1" data-type-num="${id}"></b></h2><button type="button" class="showcaseAllV1" data-showcase-type="${id}">Смотреть все <span aria-hidden="true">→</span></button></div>
          <div class="showcaseGridV1">${cards.map((c, k) => renderShowcaseCard(c, i === 0 && k < 2)).join("")}</div>
        </section>`;
        paintTypeNums(slot);
      };
      const first = await reqs[0];
      if(reqId !== state.loadSeq || !discoveryMode) return;
      let restDone = null;
      if(!hasItems(first)){
        // легковых нет — как раньше: ждём остальные и, если пусто везде, уходим в обычную выдачу
        const rest = await Promise.all(reqs.slice(1));
        if(reqId !== state.loadSeq || !discoveryMode) return;
        if(!rest.some(hasItems)){ discoveryMode = false; loadLots(); return; }
        restDone = rest;
      }
      $("#auctionCards").innerHTML = `<div class="showcaseSlotV1" data-reco-slot></div>` + SHOWCASE_TYPES.map((_, i) => `<div class="showcaseSlotV1" data-sc-slot="${i}"></div>`).join("");
      loadRecoShowcase();
      fillSlot(0, first);
      if(restDone) restDone.forEach((r, k) => fillSlot(k + 1, r));
      else reqs.slice(1).forEach((p, k) => p.then(r => { if(reqId !== state.loadSeq || !discoveryMode) return; fillSlot(k + 1, r); idle(updateCardForecasts); }));
      state.total = 0;
      $("#auctionResultCount").textContent = "";   // пока число не пришло — серая заглушка (CSS :empty), не «0»/«…»
      setResultNum("");
      crP.then(cr => {
        if(reqId !== state.loadSeq || !discoveryMode) return;
        // числа нет — заглушку не крутим вечно, просто прячем число
        if(!cr || !(cr.total > 0)){ $("#auctionResultCount").textContent = "\u00a0"; return; }
        state.total = cr.total;
        $("#auctionResultCount").textContent = cr.total.toLocaleString("ru-RU");
        setResultNum(cr.total.toLocaleString("ru-RU"));
        typeCounts = cr.types || null;
        paintTypeNums(document);
      });
      $("#auctionResultLabel").textContent = "лотов доступно на аукционах";
      const pg = document.getElementById("paginationV1");
      if(pg) pg.hidden = true;
      idle(updateCardForecasts);
      idle(updateTabCounts);
      updateFavCount();
    }catch(e){ /* при сбое — обычная выдача */ discoveryMode = false; loadLots(); }
    finally{ if(reqId === state.loadSeq) state.loading = false; }
  }

  // ---- Архив: сводка цен продаж по выбранной модели ----
  // «За сколько реально уходят такие машины» — главный вопрос к архиву. Считаем по последним
  // (до 100) состоявшимся продажам с ТЕМИ ЖЕ фильтрами, что в выдаче: середина рынка p25–p75,
  // медиана, число продаж. Только когда выбрана модель — по всей марке цифра бессмысленна.
  let archStatsSeq = 0;
  // Страница модели /models/<slug> (цены продаж по годам и повреждениям) — только если она индексируется; карта {model_id: slug} с сервера, один раз
  let modelIndexP = null;
  function modelSlugFor(modelId){
    if(!modelId) return Promise.resolve("");
    if(!modelIndexP) modelIndexP = api("/api/auctions?action=modelindex").then(r => (r && r.models) || {}).catch(() => ({}));
    return modelIndexP.then(m => m[String(modelId)] || "");
  }
  const langQsArch = () => (window.APEX_LANG === "ro" || window.APEX_LANG === "en") ? `&lang=${window.APEX_LANG}` : "";
  async function updateArchiveStats(){
    const seq = ++archStatsSeq;
    const cards = document.getElementById("auctionCards");
    let box = document.getElementById("archStatsV1");
    const modelPicked = !!(document.getElementById("filterModelIdV2")?.value);
    if(state.tab !== "archived" || !modelPicked || !cards){ if(box) box.remove(); return; }
    try{
      const p = formParams();
      p.set("tab", "archived"); p.set("page", "1"); p.set("per_page", "100"); p.set("sort", "date_desc");
      const r = await api(`/api/auctions?action=search&${p}`);
      if(seq !== archStatsSeq || state.tab !== "archived") return;
      const bids = (r.items || []).filter(l => !findCanadaLocation(l)).map(l => {
        const st = lotSaleState(l);
        return st.isSold ? Number(st.finalBid) || 0 : 0;
      }).filter(v => v >= 100).sort((x, y) => x - y);
      if(bids.length < 5){ if(box) box.remove(); return; }
      const q = f => { const i = (bids.length - 1) * f, lo = Math.floor(i), hi = Math.ceil(i); return bids[lo] + (bids[hi] - bids[lo]) * (i - lo); };
      const lo = Math.floor(q(.25) / 100) * 100, hi = Math.ceil(q(.75) / 100) * 100, med = Math.round(q(.5) / 50) * 50;
      if(!box){ box = document.createElement("div"); box.id = "archStatsV1"; box.className = "archStatsV1"; cards.parentNode.insertBefore(box, cards); }
      const totalN = Number(r.total) || 0;
      box.innerHTML = `
        <div><span>${L("Обычно продаются за")}</span><b data-no-i18n="true">${money(lo)} – ${money(hi)}</b></div>
        <div><span>${L("Медиана последних продаж")}</span><b data-no-i18n="true">${money(med)}</b></div>
        <div><span>${totalN > bids.length ? L("Всего продаж в архиве") : L("Продаж в выборке")}</span><b data-no-i18n="true">${totalN > bids.length ? totalN.toLocaleString("ru-RU") : bids.length}</b></div>
        <p>${L("Цены молотка на аукционе, без сборов и доставки. Показаны последние продажи с учётом ваших фильтров. Разброс зависит от повреждений и пробега — точный расчёт под ключ на странице лота.")}<span class="archStatsLinksV1" id="archStatsLinksV1"></span></p>`;
      // Ссылки: страница модели (цены по годам и повреждениям) и расчёт под ключ — если выбрана ровно одна модель
      const mid = String(document.getElementById("filterModelIdV2")?.value || "");
      if(/^\d+$/.test(mid)){
        modelSlugFor(mid).then(slug => {
          const hold = document.getElementById("archStatsLinksV1");
          if(!slug || !hold || seq !== archStatsSeq) return;
          hold.innerHTML = ` <a href="/models/${slug}${langQsArch().replace("&", "?")}">${escapeHtml(L("Цены по годам и повреждениям →"))}</a> <a href="/#calculator">${escapeHtml(L("Рассчитать под ключ →"))}</a>`;
        });
      }
    }catch(e){ if(box) box.remove(); }
  }

  // Заголовок страницы по вкладке: в «Архиве» стояло «Текущие аукционы».
  function updateCatalogH1(){
    const el = document.getElementById("auctionH1TextV1");
    if(!el) return;
    const map = {archived:"Архив аукционов", soon:"Торги сегодня", buy_now:"Купить сейчас", favorites:"Избранное"};
    el.textContent = L(map[state.tab] || "Текущие аукционы");
    document.documentElement.classList.toggle("tabArchV1", state.tab === "archived");   // «Цена продажи» и периоды — только в архиве
  }
  // Снимок последней выдачи (sessionStorage, ≤2 запроса, 20 мин): «Вернуться в каталог» и обновление страницы показывают список мгновенно,
  // а свежие данные подтягиваются следом (stale-while-revalidate на клиенте).
  // Предзагрузка: следующая страница списка (мгновенная пагинация) и лот при наведении (прогрев кэша перед открытием).
  const prefetchStore = new Map(), prefetchedLots = new Set();
  const saveData = () => { try{ return !!(navigator.connection && navigator.connection.saveData); }catch(e){ return false; } };
  function prefetchNextPage(){
    try{
      if(saveData() || discoveryMode || !isServerPaging() || state.loading) return;
      const perPage = state.perPage || SERVER_PAGE_SIZE;
      const pages = Math.min(MAX_SERVER_PAGES, Math.ceil((state.total || 0) / perPage));
      if(state.page >= pages) return;
      const p = formParams(); p.set("page", String(state.page + 1));
      const url = `/api/auctions?action=search&${p}`;
      if(prefetchStore.has(url)) return;
      prefetchStore.set(url, {t:Date.now(), promise:api(url)});
      prefetchStore.get(url).promise.catch(() => prefetchStore.delete(url));
      if(prefetchStore.size > 4) prefetchStore.delete(prefetchStore.keys().next().value);
    }catch(e){}
  }
  // ---- Режим карточек (26.11.2026): листаем лоты как в Tinder — вправо в избранное, влево пропустить, вверх открыть ----
  const DECK_SEEN_KEY = "apexDeckSeenV1";
  const deck = {list:[], idx:0, hist:[], busy:false, more:false, page:1, root:null};
  function deckSeen(){ try{ return new Set(JSON.parse(sessionStorage.getItem(DECK_SEEN_KEY) || "[]")); }catch(e){ return new Set(); } }
  function deckMarkSeen(id){ try{ const a = JSON.parse(sessionStorage.getItem(DECK_SEEN_KEY) || "[]"); a.push(id); sessionStorage.setItem(DECK_SEEN_KEY, JSON.stringify(a.slice(-600))); }catch(e){} }
  function deckUnmarkSeen(id){ try{ const a = JSON.parse(sessionStorage.getItem(DECK_SEEN_KEY) || "[]").filter(x => x !== id); sessionStorage.setItem(DECK_SEEN_KEY, JSON.stringify(a)); }catch(e){} }
  function deckUsable(lot, seen){
    if(!lot || !lot.id || seen.has(lot.id)) return false;
    try{ const st = lotSaleState(lot); if(st.isSold || st.notSold) return false; }catch(e){}
    return !!(lot.image || (lot.images && lot.images.length));
  }
  function deckCardHtml(lot, top){
    const imgs = (lot.images && lot.images.length ? lot.images : [lot.image]).filter(Boolean);
    const ca = !!findCanadaLocation(lot);
    const bid = Number(lot.currentBid) || 0, buy = Number(lot.buyNow) || 0;
    const price = bid || buy;
    const priceTxt = price ? (ca ? moneyCad(price) : money(price)) : "—";
    const tk = price ? turnkeyFor(lot, price) : 0;
    const dmg = lot.primaryDamage || String(lot.damage || "").split("/")[0].trim();
    const when = lot.auctionDate ? dbDate(lot.auctionDate, false) : L("Дата аукциона не назначена");
    return `<div class="deckCardV1 ${top ? "isTopV1" : "isBackV1"}" data-lot="${escapeHtml(lot.id)}" data-img="0">
      <img class="deckImgV1" src="${escapeHtml(cardImg(imgs[0] || ""))}" alt="" draggable="false">
      <div class="deckStampV1 isLikeV1">${L("В избранное")}</div><div class="deckStampV1 isSkipV1">${L("Пропустить")}</div>
      ${imgs.length > 1 ? `<div class="deckDotsV1">${imgs.slice(0, 8).map((_, i) => `<i class="${i === 0 ? "on" : ""}"></i>`).join("")}</div>` : ""}
      <div class="deckInfoV1">
        <b class="deckTitleV1">${escapeHtml(lotTitle(lot))}</b>
        <div class="deckRowV1"><span>${escapeHtml(dbOdo(lot.odometerText))}</span>${dmg ? `<span>${escapeHtml(ruDamage(dmg))}</span>` : ""}<span>${escapeHtml(titleCaseLoc(lot.location) || "")}</span></div>
        <div class="deckRowV1"><span>${escapeHtml(when)}</span></div>
        <div class="deckPriceV1"><div><small>${L(bid ? "Ставка" : buy ? "Выкуп" : "Цена")}</small><b>${escapeHtml(priceTxt)}</b></div>${tk ? `<div><small>${L("Под ключ ≈")}</small><b class="isRedV1">${money(tk)}</b></div>` : ""}</div>
      </div>
    </div>`;
  }
  function deckRender(){
    const root = deck.root; if(!root) return;
    const seen = deckSeen();
    while(deck.idx < deck.list.length && !deckUsable(deck.list[deck.idx], seen)) deck.idx++;
    const stage = root.querySelector(".deckStageV1");
    const cur = deck.list[deck.idx];
    const nxt = deck.list.slice(deck.idx + 1).find(l => deckUsable(l, seen));
    const left = deck.list.slice(deck.idx).filter(l => deckUsable(l, seen)).length;
    root.querySelector("#deckCntV1").textContent = cur ? `${left}${deck.more ? "+" : ""}` : "";
    if(!cur){
      if(deck.more && !deck.fetching) deckLoadMore();
      if(deck.more || deck.fetching){ stage.innerHTML = `<div class="deckEmptyV1"><b>${L("Загружаем…")}</b></div>`; root.querySelector(".deckBtnsV1").hidden = true; return; }
      stage.innerHTML = `<div class="deckEmptyV1"><b>${L("Карточки закончились")}</b><p>${L("Измените фильтры или вернитесь позже — лоты обновляются постоянно.")}</p><button type="button" class="dbBtnPrimary" data-deck-close>${L("Закрыть")}</button></div>`;
      root.querySelector(".deckBtnsV1").hidden = true; return;
    }
    root.querySelector(".deckBtnsV1").hidden = false;
    stage.innerHTML = (nxt ? deckCardHtml(nxt, false) : "") + deckCardHtml(cur, true);
    const likeBtn = root.querySelector('[data-deck="like"]');
    if(likeBtn) likeBtn.classList.toggle("isFavV1", !!favLoad()[cur.id]);
    root.querySelector('[data-deck="undo"]').disabled = !deck.hist.length;
    deckWire(stage.querySelector(".isTopV1"), cur);
    ensureFullImages(cur);
    if(left <= 4) deckLoadMore();
  }
  async function deckLoadMore(){
    if(deck.fetching || !isServerPaging()) return;
    const perPage = state.perPage || SERVER_PAGE_SIZE;
    const pages = Math.min(MAX_SERVER_PAGES, Math.ceil((state.total || 0) / perPage));
    if(deck.page >= pages){ deck.more = false; return; }
    deck.fetching = true;
    try{
      const p = formParams(); p.set("page", String(deck.page + 1));
      const r = await api(`/api/auctions?action=search&${p}`);
      deck.page++;
      const have = new Set(deck.list.map(l => l.id));
      const fresh = (r.items || []).filter(l => l && !have.has(l.id));
      deck.list.push(...fresh);
      deck.more = deck.page < pages;
      if(!deck.list[deck.idx] || !deckUsable(deck.list[deck.idx], deckSeen())) deckRender();
      else root_updateCount();
    }catch(e){ deck.more = false; }
    finally{ deck.fetching = false; }
    function root_updateCount(){ const seen = deckSeen(); const c = deck.root && deck.root.querySelector("#deckCntV1"); if(c) c.textContent = deck.list.slice(deck.idx).filter(l => deckUsable(l, seen)).length + (deck.more ? "+" : ""); }
  }
  function deckAct(kind, silent){
    if(deck.busy) return;
    const lot = deck.list[deck.idx]; if(!lot) return;
    const card = deck.root.querySelector(".isTopV1");
    if(kind === "open"){ deckOpen(lot); return; }
    deck.busy = true;
    const dx = kind === "like" ? 1 : -1;
    let liked = false;
    if(kind === "like" && !favLoad()[lot.id]){ favToggle(lot); liked = true; try{ updateFavCount(); }catch(e){} }
    deck.hist.push({id:lot.id, liked, idx:deck.idx});
    deckMarkSeen(lot.id);
    if(card && !silent){
      card.style.transition = "transform .28s ease, opacity .28s ease";
      card.style.transform = `translate(${dx * 520}px, -40px) rotate(${dx * 22}deg)`; card.style.opacity = "0";
    }
    setTimeout(() => { deck.idx++; deck.busy = false; deckRender(); }, silent ? 0 : 260);
  }
  function deckUndo(){
    if(deck.busy || !deck.hist.length) return;
    const h = deck.hist.pop();
    deckUnmarkSeen(h.id);
    const lot = deck.list.find(l => l.id === h.id);
    if(h.liked && lot && favLoad()[lot.id]){ favToggle(lot); try{ updateFavCount(); }catch(e){} }
    deck.idx = Math.min(deck.idx, h.idx);
    deckRender();
  }
  function deckOpen(lot){
    deckClose();
    if(!(state.items || []).some(l => String(l.id) === String(lot.id))) state.items.push(lot);
    const a = document.createElement("a"); a.href = detailHref(lot); a.style.display = "none"; document.body.appendChild(a);
    a.click(); a.remove();
  }
  function deckWire(card, lot){
    if(!card) return;
    let sx = 0, sy = 0, dx = 0, dy = 0, drag = false, moved = false;
    const like = card.querySelector(".isLikeV1"), skip = card.querySelector(".isSkipV1");
    const imgs = (lot.images && lot.images.length ? lot.images : [lot.image]).filter(Boolean);
    card.addEventListener("pointerdown", e => { if(deck.busy) return; drag = true; moved = false; sx = e.clientX; sy = e.clientY; dx = dy = 0; card.setPointerCapture(e.pointerId); card.style.transition = "none"; });
    card.addEventListener("pointermove", e => {
      if(!drag) return;
      dx = e.clientX - sx; dy = e.clientY - sy;
      if(Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true;
      card.style.transform = `translate(${dx}px, ${Math.min(0, dy) * .6}px) rotate(${dx / 18}deg)`;
      like.style.opacity = String(Math.max(0, Math.min(1, dx / 110)));
      skip.style.opacity = String(Math.max(0, Math.min(1, -dx / 110)));
    });
    const end = e => {
      if(!drag) return; drag = false;
      if(!moved){   // тап по фото: правая половина — следующее фото, левая — предыдущее
        const r = card.getBoundingClientRect(), right = e.clientX - r.left > r.width / 2;
        const all = (lot.images && lot.images.length ? lot.images : imgs).filter(Boolean);
        if(all.length > 1){
          let i = Number(card.dataset.img) || 0; i = (i + (right ? 1 : -1) + all.length) % all.length; card.dataset.img = String(i);
          const im = card.querySelector(".deckImgV1"); if(im) im.src = cardImg(all[i]);
          card.querySelectorAll(".deckDotsV1 i").forEach((d, k) => d.classList.toggle("on", k === i));
        }
        return;
      }
      if(dx > 110) deckAct("like");
      else if(dx < -110) deckAct("skip");
      else if(dy < -120 && Math.abs(dx) < 90) deckAct("open");
      else{ card.style.transition = "transform .22s ease"; card.style.transform = ""; like.style.opacity = skip.style.opacity = "0"; }
    };
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", end);
  }
  function deckClose(){
    if(!deck.root) return;
    deck.root.classList.remove("isOpenV1");
    document.documentElement.style.overflow = "";
    document.removeEventListener("keydown", deckKey);
    try{ window.syncQuickChips && window.syncQuickChips(); updateFavCount(); }catch(e){}
  }
  function deckKey(e){
    if(e.key === "Escape") deckClose();
    else if(e.key === "ArrowRight") deckAct("like");
    else if(e.key === "ArrowLeft") deckAct("skip");
    else if(e.key === "ArrowUp") deckAct("open");
  }
  function deckOpenUI(){
    if(!deck.root){
      const r = document.createElement("div");
      r.id = "deckV1"; r.className = "deckV1"; r.setAttribute("role", "dialog"); r.setAttribute("aria-modal", "true"); r.setAttribute("aria-label", L("Режим карточек"));
      r.innerHTML = `<div class="deckTopV1"><button type="button" data-deck-close aria-label="${escapeHtml(L("Закрыть"))}">×</button><b>${L("Режим карточек")}</b><span id="deckCntV1"></span></div>
        <div class="deckStageV1"></div>
        <div class="deckBtnsV1">
          <button type="button" class="isSkipBtnV1" data-deck="skip" aria-label="${escapeHtml(L("Пропустить"))}"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
          <button type="button" class="isUndoBtnV1" data-deck="undo" aria-label="${escapeHtml(L("Вернуть"))}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg></button>
          <button type="button" class="isLikeBtnV1" data-deck="like" aria-label="${escapeHtml(L("В избранное"))}"><svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M12 21s-7-4.6-9.3-9.1C1.1 8.7 3 5.5 6.2 5.5c2 0 3.4 1.1 4.1 2.2h3.4c.7-1.1 2.1-2.2 4.1-2.2 3.2 0 5.1 3.2 3.5 6.4C19 16.4 12 21 12 21z"/></svg></button>
          <button type="button" class="isOpenBtnV1" data-deck="open" aria-label="${escapeHtml(L("Открыть лот"))}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7M8 7h9v9"/></svg></button>
        </div>
        <p class="deckHintV1">${L("Вправо — в избранное · влево — пропустить · вверх — открыть")}</p>`;
      document.body.appendChild(r);
      r.addEventListener("click", e => {
        if(e.target.closest("[data-deck-close]")) { deckClose(); return; }
        const b = e.target.closest("[data-deck]"); if(!b) return;
        if(b.dataset.deck === "undo") deckUndo(); else deckAct(b.dataset.deck);
      });
      deck.root = r;
    }
    const seen = deckSeen();
    deck.list = (state.items || []).slice(); deck.idx = 0; deck.hist = []; deck.page = state.page || 1; deck.more = isServerPaging() && (state.total || 0) > deck.list.length;
    deck.root.classList.add("isOpenV1");
    document.documentElement.style.overflow = "hidden";
    document.addEventListener("keydown", deckKey);
    deckRender();
  }
  // Карточка каталога (компьютер): фото листается движением мыши влево-вправо (полоска позиции внизу), клик по фото — большое фото, а не страница лота.
  const CARD_PHOTO_MAX = 10;   // Федор 25.09.2026: в карусели карточки каталога не больше 10 фото (остальные — на странице лота)
  const finePointer = () => { try{ return window.matchMedia("(hover:hover) and (pointer:fine)").matches; }catch(e){ return false; } };
  function ensureFullImages(lot){
    if(lot._fullPromise) return lot._fullPromise;
    if(Number(lot.photoCount) <= (lot.images || []).length || (lot.images || []).length >= CARD_PHOTO_MAX){ lot._fullPromise = Promise.resolve(); return lot._fullPromise; }
    lot._fullImgs = lot._fullImgs || "loading";
    lot._fullPromise = api(`/api/auctions?action=detail&auction=${encodeURIComponent(lot.auction)}&lot=${encodeURIComponent(lot.lot)}&light=1`)
      .then(p => { const im = p && p.lot && Array.isArray(p.lot.images) ? p.lot.images.filter(Boolean) : []; if(im.length > lot.images.length) lot.images = im; lot._fullImgs = "done"; })
      .catch(() => { lot._fullImgs = "done"; });
    return lot._fullPromise;
  }
  const lotOfPhoto = ph => ph && state.items.find(l => String(l.id) === String(ph.dataset.lid));
  // Предзагрузка кадров карточки: один раз на URL, промис выполняется и при ошибке (чтобы не зависнуть на битой ссылке).
  const _cardPre = new Map();
  function cardPreload(src){
    if(!src) return Promise.resolve();
    let p = _cardPre.get(src);
    if(!p){ p = new Promise(res => { const im = new Image(); im.decoding = "async"; im.onload = im.onerror = () => res(); im.src = src; }); _cardPre.set(src, p); if(_cardPre.size > 600) _cardPre.delete(_cardPre.keys().next().value); }
    return p;
  }
  // 30.11.2026 (Федор: «подгружать все фотки в превью карточек»): при первом касании/наведении тянем полный набор
  // (action=detail&light=1 читает фото из НАШЕЙ базы, провайдера не трогает) и по очереди прогреваем все кадры.
  function warmCardPhotos(ph, lot){
    if(!lot || saveData() || lot._warmed) return;
    lot._warmed = true;
    ensureFullImages(lot).then(() => {
      const imgs = (lot.images || []).slice(0, CARD_PHOTO_MAX);
      imgs.forEach((u, k) => setTimeout(() => cardPreload(cardImg(u)), k * 60));
      const total = cardPhotoTotal(lot);
      const cnt = ph.querySelector(".dbPhotoCount"), cur = Number(ph.dataset.hov || 0);
      if(cnt && ph.dataset.hov != null && ph.dataset.hov !== "") cnt.textContent = `${cur + 1}/${total}`;
    });
  }
  // Число позиций листания — по ОБЩЕМУ числу фото (не только по 4 загруженным из списка), чтобы полоска и счётчик не перестраивались после догрузки.
  const cardPhotoTotal = lot => Math.min(CARD_PHOTO_MAX, Math.max((lot.images || []).length, Number(lot.photoCount) || 0));
  function showCardPhoto(ph, lot, i){
    const imgs = (lot.images || []).slice(0, CARD_PHOTO_MAX); if(!imgs.length) return;
    const total = cardPhotoTotal(lot); if(i < 0 || i >= total) return;
    const img = ph.querySelector(".dbSlideImg"); if(!img) return;
    const j = Math.min(i, imgs.length - 1);   // пока полный набор не загружен — ближайшее из уже имеющихся
    const src = cardImg(imgs[j]);
    if(img.getAttribute("src") !== src){
      // 30.11.2026: пока новый кадр не загрузился, остаётся предыдущий (раньше показывалась тёмная пустая рамка)
      img.dataset.want = src;
      cardPreload(src).then(() => { if(img.dataset.want === src){ img.src = src; img.dataset.full = imgs[j]; } });
    }
    img.dataset.slide = j; ph.dataset.hov = String(i);
    if(imgs[j + 1]) cardPreload(cardImg(imgs[j + 1]));
    const cnt = ph.querySelector(".dbPhotoCount"); if(cnt) cnt.textContent = `${i + 1}/${total}`;
    const bar = ph.querySelector(".dbPhotoBarV1 i"); if(bar){ bar.style.width = (100 / total).toFixed(3) + "%"; bar.style.left = (i * 100 / total).toFixed(3) + "%"; }
  }
  // Листание фото карточки (стрелки + свайп на телефоне) на шаг dir (-1/1).
  function stepCardPhoto(card, dir){
    const lid = card.dataset.lid;
    const lot = state.items.find(l => String(l.id) === String(lid));
    if(!lot || !lot.images?.length) return;
    const img = card.querySelector(".dbSlideImg");
    const counter = card.querySelector(".dbPhotoCount");
    // В списке у лота только 4 фото, а счётчик показывает 1/N — дотягиваем полный набор (из нашей базы) и прогреваем все кадры.
    warmCardPhotos(card, lot);
    let idx = parseInt(img?.dataset.slide || "0");
    { const cnt = Math.min(CARD_PHOTO_MAX, lot.images.length); idx = (idx + dir + cnt) % cnt; }
    if(img){
      const src = cardImg(lot.images[idx]); img.dataset.want = src; img.dataset.slide = idx;
      cardPreload(src).then(() => { if(img.dataset.want === src){ img.dataset.full = lot.images[idx]; img.src = src; } });
    }
    if(counter) counter.textContent = `${idx + 1}/${Math.min(CARD_PHOTO_MAX, Math.max(lot.images.length, Number(lot.photoCount) || 0))}`;
  }
  // Свайп по фото карточки на телефоне: тач без стрелочек. Обычный тап (без движения) —
  // навигация на лот как раньше; после распознанного свайпа клик по .dbPhotoLink отменяем,
  // чтобы вместо смены фото не улетать на страницу лота.
  // 22.12.2026 (проход на телефоне): главное фото на странице лота листалось только стрелками/миниатюрами — добавляем свайп (клик по фото после свайпа не открывает лайтбокс)
  let galSwX = null, galSwY = 0, galSwAt = 0;
  document.addEventListener("touchstart", e => {
    const g = e.target.closest && e.target.closest(".dGalMainV2");
    galSwX = g && e.touches.length === 1 && !e.target.closest("[data-gal-step],[data-sold-warn],button,a") ? e.touches[0].clientX : null;
    if(galSwX != null) galSwY = e.touches[0].clientY;
  }, {passive:true});
  document.addEventListener("touchend", e => {
    if(galSwX == null || !e.changedTouches[0]) return;
    const dx = e.changedTouches[0].clientX - galSwX, dy = e.changedTouches[0].clientY - galSwY; galSwX = null;
    if(Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    const btn = document.querySelector(`.dGalMainV2 [data-gal-step="${dx < 0 ? 1 : -1}"]`);
    if(btn){ galSwAt = Date.now(); btn.click(); }
  }, {passive:true});
  document.addEventListener("click", e => {
    if(Date.now() - galSwAt < 500 && e.target.closest && e.target.closest(".dGalMainV2") && !e.target.closest("[data-gal-step]")){ e.preventDefault(); e.stopPropagation(); }
  }, true);
  let cardSwipePh = null, cardSwipeX = 0, cardSwipeY = 0, cardSwipeMoved = false, cardSwipeAt = 0;
  document.addEventListener("touchstart", e => {
    const ph = e.target.closest && e.target.closest("#auctionCards .dbPhoto");
    if(!ph || !e.touches[0] || e.touches.length !== 1){ cardSwipePh = null; return; }
    cardSwipePh = ph; cardSwipeX = e.touches[0].clientX; cardSwipeY = e.touches[0].clientY; cardSwipeMoved = false;
    const lt = lotOfPhoto(ph); if(lt) warmCardPhotos(ph, lt);   // телефон: полный набор фото грузим уже при касании
  }, {passive:true});
  document.addEventListener("touchmove", e => {
    if(!cardSwipePh || !e.touches[0]) return;
    if(Math.abs(e.touches[0].clientX - cardSwipeX) > 10 || Math.abs(e.touches[0].clientY - cardSwipeY) > 10) cardSwipeMoved = true;
  }, {passive:true});
  document.addEventListener("touchend", e => {
    if(!cardSwipePh || !cardSwipeMoved || !e.changedTouches[0]) { cardSwipePh = null; return; }
    const card = cardSwipePh; cardSwipePh = null;
    const dx = e.changedTouches[0].clientX - cardSwipeX, dy = e.changedTouches[0].clientY - cardSwipeY;
    if(Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy) * 1.3){
      cardSwipeAt = Date.now();
      stepCardPhoto(card, dx < 0 ? 1 : -1);
    }
  }, {passive:true});
  document.addEventListener("click", e => {
    if(Date.now() - cardSwipeAt >= 500) return;
    const link = e.target.closest && e.target.closest("#auctionCards .dbPhotoLink");
    if(link){ e.preventDefault(); e.stopPropagation(); }
  }, true);
  const noScrub = t => t.closest(".dbFav, .dbBell, .dbSlideBtn, .dbResoldV1, [data-sold-warn]");
  document.addEventListener("mouseover", e => {
    if(!finePointer()) return;
    const card = e.target.closest && e.target.closest("#auctionCards .dbCard"); const ph = card && card.querySelector(".dbPhoto"); if(!ph || ph.dataset.hovInit) return;
    const lot = lotOfPhoto(ph); if(!lot || saveData()) return;
    ph.dataset.hovInit = "1";
    // 27.11.2026 (лимит auctionsapi): раньше наведение на любое фото карточки тянуло action=detail (2 платных запроса к провайдеру: search-lot + search-vin).
    // Теперь по наведению только предзагружаем уже имеющиеся фото; полный набор — при открытии просмотра фото/лота.
    (lot.images || []).slice(1, 3).forEach(u => cardPreload(cardImg(u))); warmCardPhotos(ph, lot); if(ph.dataset.hov != null && ph.dataset.hov !== "") showCardPhoto(ph, lot, Number(ph.dataset.hov));
  }, {passive:true});
  document.addEventListener("mousemove", e => {
    if(!finePointer()) return;
    const ph = e.target.closest && e.target.closest("#auctionCards .dbPhoto"); if(!ph || noScrub(e.target)) return;
    const lot = lotOfPhoto(ph); const n = lot ? cardPhotoTotal(lot) : 0; if(n < 2) return;
    const r = ph.getBoundingClientRect();
    const i = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - r.left) / r.width * n)));
    if(ph.dataset.hov === String(i)) return;
    showCardPhoto(ph, lot, i);
  }, {passive:true});
  document.addEventListener("mouseout", e => {
    if(!finePointer()) return;
    const ph = e.target.closest && e.target.closest("#auctionCards .dbPhoto"); if(!ph) return;
    if(e.relatedTarget && ph.contains(e.relatedTarget)) return;
    const lot = lotOfPhoto(ph); if(lot && ph.dataset.hov && ph.dataset.hov !== "0") showCardPhoto(ph, lot, 0);
    delete ph.dataset.hov;
  }, {passive:true});
  document.addEventListener("click", e => {
    if(!finePointer() || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    const a = e.target.closest && e.target.closest("#auctionCards .dbPhotoLink"); if(!a) return;
    const ph = a.closest(".dbPhoto"); const lot = lotOfPhoto(ph); if(!lot || !(lot.images || []).length) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const href = a.getAttribute("href") || "";
    const idx = Number(ph.dataset.hov) || Number(ph.querySelector(".dbSlideImg")?.dataset.slide) || 0;
    openLightbox(lot.images.slice(0, CARD_PHOTO_MAX), idx, href, String(lot.id));
    ensureFullImages(lot).then(() => { if(lb.lotId === String(lot.id) && !document.getElementById("lotLightbox").hidden && Math.min(CARD_PHOTO_MAX, lot.images.length) > lb.images.length){ lb.images = lot.images.slice(0, CARD_PHOTO_MAX).map(m => typeof m === "string" ? {type:"image", src:m} : m); renderLightbox(); } });
  }, true);
  let hoverTimer = null;
  function prefetchLotOnHover(event){
    if(saveData() || !event.target.closest) return;
    let auction = "", lotNo = "";
    const sc = event.target.closest(".scCardV1");
    if(sc){ const m = /\/auctions\/(copart|iaai)-(\d+)/.exec(sc.getAttribute("href") || ""); if(m){ auction = m[1]; lotNo = m[2]; } }
    else if(event.target.closest(".dbTitle, .dbPhoto")){
      const card = event.target.closest(".dbCard");
      const lid = card && card.querySelector(".dbPhoto")?.dataset.lid;
      const lot = lid && state.items.find(l => String(l.id) === String(lid));
      if(lot && enrichable(lot)){ auction = lot.auction; lotNo = String(lot.lot); }
    }
    if(!auction || !lotNo || prefetchedLots.has(auction + lotNo)) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      prefetchedLots.add(auction + lotNo);
      if(prefetchedLots.size > 2000) prefetchedLots.delete(prefetchedLots.values().next().value);   // 27.10.2026 (QA-аудит)
      fetch(`/api/auctions?action=detail&auction=${encodeURIComponent(auction)}&lot=${encodeURIComponent(lotNo)}`, {credentials:"same-origin", priority:"low"}).catch(() => {});
    }, 120);
  }
  // 27.11.2026: прогрев detail по наведению/касанию отключён (каждый показ каталога давал десятки платных запросов к провайдеру).
  const SNAP_KEY = "apexCatSnapV1";
  function snapRead(key){
    try{ const a = JSON.parse(sessionStorage.getItem(SNAP_KEY) || "[]"); return a.find(x => x.k === key && Date.now() - x.t < 20 * 60e3) || null; }catch(e){ return null; }
  }
  function snapWrite(key, payload){
    try{
      const a = JSON.parse(sessionStorage.getItem(SNAP_KEY) || "[]").filter(x => x.k !== key);
      a.unshift({k:key, t:Date.now(), items:payload.items || [], total:payload.total || 0, hasMore:!!payload.hasMore});
      sessionStorage.setItem(SNAP_KEY, JSON.stringify(a.slice(0, 2)));
    }catch(e){ try{ sessionStorage.removeItem(SNAP_KEY); }catch(_){} }
  }
  // Быстрая кнопка «Timed аукцион» = фильтр «Статус продажи: Timed» одним кликом (тот же серверный фильтр, что в панели фильтров).
  // Быстрая кнопка «💎 Выгодные» = флажок «Только выгодные» (deal=1) + сортировка «Самые выгодные»
  function syncQuickDeal(){
    const btn = document.getElementById("quickDealV1"); if(!btn) return;
    const on = !!document.querySelector('#auctionFiltersForm input[name="deal"]:checked');
    btn.classList.toggle("active", on); btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  function syncQuickTimed(){
    const btn = document.getElementById("quickTimedV1"); if(!btn) return;
    const on = [...document.querySelectorAll('input[name="saleStatus"]:checked')].map(x => x.value).join(",") === "timed";
    btn.classList.toggle("active", on); btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  const totalText = () => state.totalApprox === "pending" ? "…" : (state.total || 0).toLocaleString("ru-RU") + (state.totalApprox ? "+" : "");
  // 15.12.2026: сервер отдал «1000+» (первая страница пришла без долгого точного счёта) — фоном просим настоящее число и подменяем его на месте
  async function refineTotal(reqId){
    try{
      const q = formParams(); q.set("per_page", "1"); q.set("page", "1"); q.set("exactCount", "1");
      const r = await api(`/api/auctions?action=search&${q}`);
      if(reqId !== state.loadSeq || !state.totalApprox) return;
      const n = Number(r && r.total) || 0;
      if(!n){ if(state.totalApprox === "pending"){ state.totalApprox = true; $("#auctionResultCount").textContent = totalText(); setResultNum(totalText()); } return; }
      state.total = Math.max(n, state.total || 0); state.totalApprox = (r && r.totalApprox) || false;
      $("#auctionResultCount").textContent = totalText();
      setResultNum(totalText());
      try{ renderPagination(); }catch(e){}
    }catch(e){ if(reqId === state.loadSeq && state.totalApprox === "pending"){ state.totalApprox = true; try{ $("#auctionResultCount").textContent = totalText(); setResultNum(totalText()); }catch(_){} } }
  }
  // 22.12.2026 (Федор: «при любом выборе в фильтре сразу настраивалось, без «Применить/Показать»): любое изменение фильтра
  // (галочки, марка/модель, ползунки, годы/пробег/цена, даты, повреждения, штат, поколение, поиск) применяется само, с короткой паузой.
  // На телефоне фильтры живут в шторке — при авто-применении шторку НЕ закрываем (закрывает только кнопка «Показать»).
  // Мгновенный отклик на действие пользователя (сортировка/фильтр): витрину сразу меняем на скелетоны, а готовый список — приглушаем,
  // не дожидаясь 450 мс дебаунса и ответа сервера (иначе клик по сортировке выглядит так, будто «ничего не произошло»).
  function instantListFeedback(){
    const box = document.getElementById("auctionCards");
    if(!box || state.tab === "favorites") return;
    if(box.querySelector("[data-sc-slot]")) box.innerHTML = skeletonCards(6);
    else box.classList.add("lotsRefreshingV1");
  }
  let autoApplyTimer = null;
  function autoApplyFilters(delay){
    clearTimeout(autoApplyTimer);
    autoApplyTimer = setTimeout(() => {
      state.page = 1; state.displayPage = 1; exitDiscovery();
      state.keepDrawer = true;
      instantListFeedback();
      $("#auctionFiltersForm").requestSubmit();
    }, delay == null ? 400 : delay);
  }
  async function loadLots({_retry = false, _retryN = 0, append = false} = {}){
    updateCatalogH1();
    if(state.tab === "favorites"){ renderFavorites(); return; }
    if(discoveryMode && state.tab === "all"){ loadShowcase(); return; }
    // Не блокируем повторный вызов, а перебиваем предыдущий: клик по сортировке
    // или вкладке во время загрузки должен выигрывать, не игнорироваться,
    // и устаревший ответ не должен перетирать свежий (race).
    if(!append){ state.perPage = isServerPaging() ? SERVER_PAGE_SIZE : 100; state._bAuto = 0; }
    const reqId = state.loadSeq = (state.loadSeq || 0) + 1;
    state.loading = true;
    setMessage("");
    const snapKey = append ? "" : formParams().toString();
    let fromSnap = false;
    if(!append && state.items.length === 0){
      const sn = snapRead(snapKey);
      if(sn && Array.isArray(sn.items) && sn.items.length){
        state.items = sn.items; state.total = sn.total || 0; state.hasMore = !!sn.hasMore; state.displayPage = 1;
        $("#auctionResultCount").textContent = state.total ? state.total.toLocaleString("ru-RU") : state.items.length;
        setResultNum(state.total ? state.total.toLocaleString("ru-RU") : "");
        try{ renderCards(); fromSnap = true; }catch(e){}
      }
    }
    // Stale-while-revalidate: dim existing cards on page change, skeleton on first load
    if(state.items.length === 0) $("#auctionCards").innerHTML = skeletonCards(6);
    else if(!fromSnap){
      // Приглушаем старые карточки только если загрузка затянулась (>450 мс), и лишь при действии пользователя — не на «серую вспышку» при обновлении страницы.
      clearTimeout(state.dimTimer);
      state.dimTimer = setTimeout(() => { if(reqId === state.loadSeq && state.loading) $("#auctionCards").classList.add("lotsRefreshingV1"); }, 450);
    }
    const archived = state.tab === "archived";
    try{
      const reqUrl = `/api/auctions?action=search&${formParams()}`;
      const pf = prefetchStore.get(reqUrl);
      prefetchStore.delete(reqUrl);
      const payload = (pf && Date.now() - pf.t < 90e3) ? await pf.promise.catch(() => api(reqUrl)) : await api(reqUrl);
      if(reqId !== state.loadSeq) return; // уже запрошено что-то новее
      const nextItems = payload.items || [];
      if(!append && nextItems.length) snapWrite(snapKey, payload);
      await enrichBeforeRender(nextItems);
      if(reqId !== state.loadSeq) return;
      state.hasMore = Boolean(payload.hasMore);
      state._okPage = state.page;   // последняя страница, которая реально загрузилась (откат номера при сбое)
      state.total = payload.total || 0;
      state.totalApprox = payload.totalApprox || false;   // «1000+»: настоящее число подтянется фоном (refineTotal)
      if(append){
        const prevCount = state.items.length;
        state.items = [...state.items, ...nextItems];
        if(mobileInf()){ state._appendedItems = nextItems; }
        else state.displayPage = Math.floor(prevCount / state.displayPageSize) + 1;
      } else {
        state._autoMore = 0;
        state.items = nextItems;
        state.displayPage = 1;
      }
      // Вкладка «Все» без фильтров: total из базы включает лоты без даты торгов (сток «на площадке») —
      // в заголовке показываем реальное число лотов С торгами (action=count), как DreamBid.
      // total поиска без фильтров уже берётся из tabTotal (тот же источник, что у count) — отдельный запрос count
      // здесь не нужен: он блокировал отрисовку списка до 9с.
      $("#auctionResultCount").textContent = state.total
        ? totalText()
        : state.items.length;
      setResultNum(state.total ? totalText() : "");
      $("#auctionResultLabel").textContent = state.total
        ? (discoveryMode ? "лотов доступно на аукционах" : archived ? "лотов в архиве" : "лотов найдено")
        : `${L("Показано")} ${state.items.length} ${L("лотов")}`;
      renderCards();
      if(state.totalApprox && !append) refineTotal(reqId);
      // История по VIN и «Ориентир» — сразу после отрисовки (не ждём простоя браузера): заглушки в карточках заменяются за доли секунды.
      updateCardVinHistory();
      updateCardForecasts();
      idle(updateCardLiveBids);
      if(!append) idle(updateTabCounts);
      if(!append) idle(updateArchiveStats);
      idle(prefetchNextPage);
      updateFavCount();
      if(!state.items.length) setMessage(state.tab === "soon" ? "Сегодня торгов по этим фильтрам нет. Ближайшие торги смотрите во вкладке «Все» (сортировка «Скоро торги»)." : archived ? "В архиве пока нет завершённых лотов по этим фильтрам. Ищете конкретную машину? Введите её VIN в поиск — история продаж находится по полной базе аукционов." : "По этим фильтрам лоты не найдены. Попробуйте изменить параметры поиска.");
      if(!state.items.length) showRecovery();
      if(!append) trackSearchDemand();
    }catch(error){
      if(reqId !== state.loadSeq) return; // устаревший запрос — молча выходим
      state.hasMore = false;
      if(isLocalHost()){
        state.items = demoLots();
        state.total = state.items.length;
        $("#auctionResultCount").textContent = "373 909";
        setResultNum("");
        $("#auctionResultLabel").textContent = "демо-лоты (локально, без AUCTIONS_API_KEY)";
        renderCards();
      }else if(!_retry || _retryN < 3){
        // 27.12.2026: БД бывает занята пиками IO (запрос >8 с → 503 «catalog busy») — серия повторов 2 → 6 → 12 с до того, как показать ошибку
        state.loading = false;
        const nextN = _retryN + 1;
        setTimeout(() => loadLots({_retry:true, _retryN:nextN, append}), [2000, 6000, 12000][_retryN] || 12000);
        return;
      }else{
        // Keep showing existing cards if we have them; just flag the error
        if(!state.items.length){
          $("#auctionResultCount").textContent = "—";
          // 22.12.2026 (проход на телефоне): под сообщением оставались «скелетоны» выдачи и не было кнопки — убираем заглушки, даём «Повторить»,
          // и сами пробуем ещё до 3 раз с паузой 20 с (сервер просит retry-after: 20)
          try{ $("#auctionCards").innerHTML = ""; }catch(_){}
          setMessage("Сервис временно недоступен. Попробуйте ещё раз через минуту.");
          try{
            const box = $("#auctionMessage"), btn = document.createElement("button");
            btn.type = "button"; btn.className = "atBtnV1"; btn.style.cssText = "display:block;margin:10px auto 0"; btn.textContent = L("Повторить");
            btn.addEventListener("click", () => { setMessage(""); loadLots(); });
            box.appendChild(btn);
          }catch(_){}
          state._errRetries = (state._errRetries || 0) + 1;
          if(state._errRetries <= 3) setTimeout(() => { if(!state.items.length && !state.loading && reqId === state.loadSeq) loadLots({_retry:true, append}); }, 20000);
        }else{
          // 25.12.2026 (Федор: «страницы добавляются, а машины те же»): при сбое запроса номер страницы уже был увеличен, а карточки остались
          // старые — пагинация росла (1…5), контент не менялся. Откатываем номер к последней реально загруженной странице.
          if(state._okPage && state.page > state._okPage){ state.page = state._okPage; try{ renderPagination(); }catch(_){} }
          setMessage("Не удалось загрузить эту страницу — сервис занят. Показаны последние загруженные лоты, попробуйте ещё раз через минуту.");
        }
      }
    }finally{
      if(reqId === state.loadSeq){
        state.loading = false;
        syncQuickTimed(); syncQuickDeal(); try{ window.syncQuickChips && window.syncQuickChips(); }catch(_){}
        if(!append){ try{ msApi.refreshFacets && msApi.refreshFacets(); }catch(e){} }
        clearTimeout(state.dimTimer);
        $("#auctionCards").classList.remove("lotsRefreshingV1");
        syncUrl();
        if(pendingScrollRestore != null){
          const y = pendingScrollRestore; pendingScrollRestore = null;
          requestAnimationFrame(() => { window.scrollTo(0, y); setTimeout(() => window.scrollTo(0, y), 300); });
        }
      }
    }
  }

  // /vin/<VIN> — та же страница лота под адресом VIN (22.12.2026): слаг лота лежит в <meta name="apex-lot-slug">
  function isVinPageV1(){ return /^\/vin\/[A-Za-z0-9]{11,17}\/?$/.test(location.pathname); }
  function currentSlug(){
    if(isVinPageV1()){ const m = document.querySelector('meta[name="apex-lot-slug"]'); return m ? m.getAttribute("content") : null; }
    const match = location.pathname.match(/^\/auctions\/([^/?#]+)/);
    return match ? decodeURIComponent(match[1]) : new URLSearchParams(location.search).get("slug");
  }

  function parseSlug(slug){
    const s = String(slug || "");
    const match = s.match(/^(copart|iaai)-(\d{5,12})(?:-.*)?$/i) || s.match(/^(copart|iaai)-(.+)$/i);
    return match ? {auction:match[1].toLowerCase(), lot:match[2]} : null;
  }

  function setSeo(lot){
    if(isVinPageV1()) return;   // на /vin/<VIN> заголовок, описание и canonical уже выставил сервер — не затираем
    const title = `${lotTitle(lot)} — ${lot.auction.toUpperCase()} Lot ${lot.lot} | ApexAuto`;
    let description = `Лот ${lot.auction.toUpperCase()} ${lot.lot}: ${lotTitle(lot)}, VIN ${lot.vin || "не указан"}, пробег ${lot.odometerText || "не указан"}, повреждение ${lot.damage || "не указано"}, дата торгов ${dateText(lot.auctionDate)}.`;
    {
      // RO/EN: не затирать серверное описание русской строкой (SSR уже отдал его на нужном языке)
      const lg = window.APEX_LANG;
      if(lg === "en") description = `${lot.auction.toUpperCase()} lot ${lot.lot}: ${lotTitle(lot)}, VIN ${lot.vin || "n/a"}, mileage ${lot.odometerText || "n/a"}, damage ${lot.damage || "n/a"}. Turnkey cost to Moldova — Apex Auto.`;
      else if(lg === "ro") description = `Lot ${lot.auction.toUpperCase()} ${lot.lot}: ${lotTitle(lot)}, VIN ${lot.vin || "nespecificat"}, rulaj ${lot.odometerText || "nespecificat"}, daune ${lot.damage || "nespecificate"}. Cost la cheie până în Moldova — Apex Auto.`;
    }
    document.title = title;
    setMeta("name", "description", description);
    setMeta("property", "og:title", title);
    setMeta("property", "og:description", description);
    if(lot.image) setMeta("property", "og:image", lot.image);
    // 14.12.2026 (Федор: «копирую ссылку в Safari на айфоне — а там страница поиска»): лот открывается без перезагрузки,
    // адрес в строке меняется pushState, а canonical/og:url оставались от каталога — меню «Скопировать ссылку» в iOS Safari берёт их.
    try{ const u = location.origin + withLang(detailHref(lot)); setPageUrlMeta(u, u); }catch(e){}
  }
  // canonical + og:url + twitter:url — то, что мессенджеры и меню «Поделиться» считают адресом страницы
  function setPageUrlMeta(canon, ogUrl){
    try{
      if(canon){
        let l = document.querySelector('link[rel="canonical"]');
        if(!l){ l = document.createElement("link"); l.setAttribute("rel", "canonical"); document.head.appendChild(l); }
        l.setAttribute("href", canon);
      }
      if(ogUrl){ setMeta("property", "og:url", ogUrl); const tw = document.querySelector('meta[name="twitter:url"]'); if(tw) tw.setAttribute("content", ogUrl); }
    }catch(e){}
  }

  function setMeta(type, key, value){
    const selector = type === "property" ? `meta[property="${key}"]` : `meta[name="${key}"]`;
    let meta = document.querySelector(selector);
    if(!meta){
      meta = document.createElement("meta");
      if(type === "property") meta.setAttribute("property", key);
      else meta.setAttribute("name", key);
      document.head.appendChild(meta);
    }
    meta.setAttribute("content", value);
  }

  function spec(label, value){
    return `<div><span>${escapeHtml(label)}</span><b>${escapeHtml(value || "—")}</b></div>`;
  }

  function altCurrency(calc){
    const usd = calc.usdMdl || liveRates.usdMdl;
    const eur = calc.eurMdl || 20.28;
    const mdl = Math.round(calc.totalMdl || calc.total * usd).toLocaleString("ru-RU");
    const eurV = Math.round(calc.totalEur || calc.total * usd / eur).toLocaleString("ru-RU");
    return `${mdl} MDL · €${eurV}`;
  }

  // Синхронный перевод строки в текущий язык (i18n.js экспортит window.i18nT).
  // Динамический контент (калькулятор, детали лота) строится в JS после apply(),
  // поэтому переводим прямо при сборке — иначе строка мигает по-русски, пока её
  // не догонит асинхронный наблюдатель i18n.
  // lang необязателен (перевод в выбранный язык, не в текущий язык сайта) — нужен посту в Telegram (RO-кнопка).
  function L(s, lang){ try{ return window.i18nT ? window.i18nT(s, lang) : s; }catch(e){ return s; } }
  // Плюрализация «продаж» с учётом языка.
  function salesWord(n){
    const lang = window.APEX_LANG || "ru";
    if(lang === "ro") return n === 1 ? "vânzare" : "vânzări";
    if(lang === "en") return n === 1 ? "sale" : "sales";
    return plural(n, "продажа", "продажи", "продаж");
  }
  // Плюрализация «записей» (история цены) с учётом языка.
  function recordsWord(n){
    const lang = window.APEX_LANG || "ru";
    if(lang === "ro") return n === 1 ? "înregistrare" : "înregistrări";
    if(lang === "en") return n === 1 ? "record" : "records";
    return plural(n, "запись", "записи", "записей");
  }

  function calcRow(label, value, sub, tip){
    const tipHtml = tip ? ` <span class="infoTipV65 rowTipV1" tabindex="0" aria-label="${escapeHtml(L(tip))}">i</span>` : "";
    // 22.12.2026: «Экспортные документы» без галочки — «не требуются» (цену показываем только когда документы нужны)
    const shown = value === null ? L("Уточнить") : label === "Экспортные документы" && !Number(value) ? L("не требуются") : money(value);
    return `<div class="calcRowV2"><span><span class="calcLblV1">${escapeHtml(L(label))}${tipHtml}</span>${sub ? `<small>${escapeHtml(L(sub))}</small>` : ""}</span><b${label === "Экспортные документы" && !Number(value) ? ' class="notReqV1"' : ""}>${shown === "—" ? "—" : escapeHtml(shown)}</b></div>`;
  }

  // Доставка по США: если площадку не нашли — НЕ прочерк, а красная пометка (09.11.2026, Федор: клиент увидел «—» и мы потеряли $300).
  function calcLandRow(calc){
    if(calc.landMissing){
      return `<div class="calcRowV2 calcLandWarnV1"><span><span class="calcLblV1">${escapeHtml(L("Доставка по США"))}</span></span><b>—</b></div>`;
    }
    const label = calc.port ? `${L("Доставка по США")} (${calc.port})` : "Доставка по США";
    return calcRow(label, calc.land);
  }

  // Свёрнутые секции калькулятора переживают перерисовку при изменении инпутов
  const calcClosedSecs = new Set();
  // 14.12.2026: на телефоне длинная секция «Оплата при получении» свёрнута по умолчанию (сумма видна в заголовке, строки — по тапу): калькулятор 1 900px → ~1 500px
  try{ if(window.matchMedia && window.matchMedia("(max-width:640px)").matches) calcClosedSecs.add("clear"); }catch(_){}
  function calcSec(key, title, subtotal, rowsHtml){
    const closed = calcClosedSecs.has(key);
    return `
      <section class="calcSecV2${closed ? " calcClosedV1" : ""}" data-calc-sec="${key}">
        <div class="calcSecHeadV2" role="button" tabindex="0" data-calc-toggle="${key}">
          <span><svg class="calcChevV1" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 3.5 5 6.5 8 3.5"/></svg>${escapeHtml(L(title))}</span>
        </div>
        ${rowsHtml}
      </section>`;
  }
  // Секции — по СРОКУ оплаты (Федор 29.09.2026), не по типу платежа: лот + аукционный
  // сбор оплачиваются сразу после покупки лота, всё остальное (доставка, страховка,
  // комиссия, таможня) — при получении авто в Кишинёве, через ~2 месяца.
  function renderPortRows(calc){
    const info = calc.destInfo || {label:"", country:""};
    const seaName = `${L("Доставка до порта")} ${L(info.label)}`;
    const seaRow = calc.seaAsk ? `<div class="calcRowV2 calcAskV1"><span><span class="calcLblV1">${escapeHtml(seaName)}</span></span><b>${escapeHtml(L("по запросу"))}</b></div>` : calcRow(seaName, calc.sea);
    const lot = state.selectedLot;
    const msg = `${L("Здравствуйте! Нужна доставка до порта")} ${L(info.label)} (${L(info.country)}). ${lot ? `${lotTitle(lot)} · ${String(lot.auction || "").toUpperCase()} ${lot.lot} · ${location.origin}${detailHref(lot)}` : ""}`;
    const ask = calc.seaAsk ? `<div class="calcDestAskV1"><b>${escapeHtml(L("Цену морской доставки до порта назначения назовём по запросу"))}</b><a href="https://t.me/${TG_USER}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${escapeHtml(L("Узнать цену моря в Telegram"))}</a></div>` : "";
    const cu = calc.customs;
    const eur = v => Math.round(v).toLocaleString("en-US") + " €";
    const customsSec = cu ? calcSec("duty", `${L("Растаможка в ЕС (ориентир)")}`, cu.totalUsd, `
        ${calcRow("Таможенная стоимость", cu.baseUsd, eur(cu.baseEur), "Основа для расчёта пошлины и НДС: лот + аукционные сборы + доставка по суше + море до порта в ЕС. Это не отдельный платёж — от этой суммы считаются налоги ниже.").replace('class="calcRowV2"', 'class="calcRowV2 calcInfoRowV1"')}
        ${calcRow(`${L("Пошлина")} ${cu.dutyPct}%`, cu.dutyUsd, `${eur(cu.dutyEur)} · ${L("от таможенной стоимости")} ${eur(cu.baseEur)}`, "Таможенная пошлина считается от таможенной стоимости: лот + аукционные сборы + доставка по США + море до порта в ЕС. Ставка зависит от типа авто: легковые 10%, пикапы 22%.")}
        ${calcRow(`${L("НДС")} ${L(cu.countryName)} ${cu.vatPct}%`, cu.vatUsd, `${eur(cu.vatEur)} · ${L("от стоимости + пошлины")}`, "НДС страны порта считается от таможенной стоимости, увеличенной на сумму пошлины. При оформлении на юридическое лицо взаиморасчёт по НДС осуществляется самостоятельно.")}
        ${calcRow("Портовые сборы и брокер", cu.brokerUsd, cu.brokerEur ? eur(cu.brokerEur) : L("зависит от порта"), "Ориентировочная стоимость работы таможенного брокера и портовых услуг: выгрузка контейнера, хранение и оформление декларации. Итог зависит от порта, числа авто в контейнере и выбранного брокера — мы уточним точную сумму перед отправкой.")}`)
      + `<div class="calcDestAskV1"><span>${escapeHtml(L("Ставки ориентировочные: таможенная стоимость = лот + сборы + доставка до порта. Точный расчёт подтвердит брокер."))}</span></div>` : "";
    if(calc.isCaPort){
      const nowSub = calc.bid + calc.auctionFee + calc.dispatch + calc.bankFee + calc.keeper + calc.canadaFee + (calc.seaAsk ? 0 : calc.sea);
      const laterSub = calc.insurance + calc.exportDocs + calc.service;
      return calcSec("ship", "Оплата после покупки лота", nowSub, `
        ${calcRow("Ставка", calc.bid, `${Math.round(calc.bidCad).toLocaleString("en-US")} CAD × ${calc.cadUsd} (TD Bank)`)}
        ${calcRow("Аукционный сбор", calc.auctionFee)}
        ${calcRow("Доставка по Канаде", calc.dispatch)}
        ${calc.bankFee ? calcRow("Комиссия банка TD", calc.bankFee) : ""}
        ${calcRow("Услуги канадской компании", calc.canadaFee, "", "2% от стоимости лота, минимум $300")}
        ${calcRow("Складирование и погрузка", calc.keeper)}
        ${seaRow}`)
        + calcSec("clear", "Оплата до порта назначения", laterSub, `
        ${calcRow("Страховка (1%)", calc.insurance)}
        ${calcRow("Экспортные документы", calc.exportDocs)}
        ${calcRow("Комиссия", calc.service)}`) + customsSec + ask;
    }
    const nowSub = calc.bid + calc.auctionFee;
    const laterSub = calc.land + (calc.seaAsk ? 0 : calc.sea) + calc.insurance + calc.exportDocs + calc.service;
    return calcSec("ship", "Оплата после покупки лота", nowSub, `
        ${calcRow("Ставка", calc.bid)}
        ${calcRow("Аукционный сбор", calc.auctionFee)}`)
      + calcSec("clear", "Оплата до порта назначения", laterSub, `
        ${calcLandRow(calc)}
        ${seaRow}
        ${calcRow("Страховка (1%)", calc.insurance)}
        ${calcRow("Экспортные документы", calc.exportDocs)}
        ${calcRow("Комиссия", calc.service)}`) + customsSec + ask;
  }
  function renderCalcRows(calc){
    if(calc.isPort) return renderPortRows(calc);
    if(calc.canada){
      // Канада (Федор 29.09.2026): вся канадская логистика до Клайпеды (включая море) оплачивается
      // сразу, одним платежом — не только ставка+сбор, как в США. Позже, при получении в Кишинёве, —
      // только дорога от Клайпеды, таможня, страховка и наша комиссия.
      const payNowSub = calc.bid + calc.auctionFee + calc.dispatch + calc.bankFee + calc.keeper + calc.ocean + calc.canadaFee + (calc.paymentFee || 0);
      const payLaterSub = calc.road + calc.customsUsd + (calc.brokerUsd || 0) + calc.insurance + calc.exportDocs + calc.service;
      return calcSec("ship", "Оплата после покупки лота", payNowSub, `
        ${calcRow("Ставка", calc.bid, `${Math.round(calc.bidCad).toLocaleString("en-US")} CAD × ${calc.cadUsd} (TD Bank)`)}
        ${calcRow("Аукционный сбор", calc.auctionFee)}
        ${calcRow("Доставка по Канаде", calc.dispatch)}
        ${calc.bankFee ? calcRow("Комиссия банка TD", calc.bankFee) : ""}
        ${calcRow("Услуги канадской компании", calc.canadaFee, "", "2% от стоимости лота, минимум $300")}
        ${calcRow("Складирование и погрузка", calc.keeper)}
        ${calcRow("Морская перевозка", calc.ocean)}
        ${calc.paymentFee ? calcRow("Комиссия на оплату", calc.paymentFee, "", "1% от ставки и аукционного сбора (минимум $50) при оплате в MDL") : ""}`)
        + calcSec("clear", "Оплата при получении (~2 мес.)", payLaterSub, `
        ${calcRow("Дорога Клайпеда → Кишинёв", calc.road)}
        ${calcRow("Таможенные платежи", calc.customsUsd)}
        ${calc.brokerUsd ? calcRow("Брокер + утиль сбор", calc.brokerUsd, "", "Фиксированный сбор 2000 MDL при оплате в MDL") : ""}
        ${calcRow("Страховка (1%)", calc.insurance)}
        ${calcRow("Экспортные документы", calc.exportDocs)}
        ${calcRow("Комиссия", calc.service)}`);
    }
    const payNowSub = calc.bid + calc.auctionFee + (calc.paymentFee || 0);
    const payLaterSub = calc.land + calc.sea + calc.customsUsd + (calc.brokerUsd || 0) + calc.insurance + calc.exportDocs + calc.service;
    return calcSec("ship", "Оплата после покупки лота", payNowSub, `
        ${calcRow("Ставка", calc.bid)}
        ${calcRow("Аукционный сбор", calc.auctionFee)}
        ${calc.paymentFee ? calcRow("Комиссия на оплату", calc.paymentFee, "", "1% от ставки и аукционного сбора (минимум $50) при оплате в MDL") : ""}`)
      + calcSec("clear", "Оплата при получении (~2 мес.)", payLaterSub, `
        ${calcLandRow(calc)}
        ${calcRow("Доставка морем", calc.sea)}
        ${calcRow("Таможенные платежи", calc.customsUsd)}
        ${calc.brokerUsd ? calcRow("Брокер + утиль сбор", calc.brokerUsd, "", "Фиксированный сбор 2000 MDL при оплате в MDL") : ""}
        ${calcRow("Страховка (1%)", calc.insurance)}
        ${calcRow("Экспортные документы", calc.exportDocs)}
        ${calcRow("Комиссия", calc.service)}`);
  }

  function renderLotCalculator(lot){
    const _st = lotSaleState(lot);
    const {isSold, finalBid: effectiveFinalBid} = _st;
    // Финалку НЕ показываем на таймед-проданных: в фиде она расходится с реальной
    // (клиент: «пишете $10600, а купил за $11100»). auctionsapi часто НЕ помечает
    // IAAI-таймед как timed (лот 2022 Tesla шёл как «live»), поэтому прячем на
    // timed ИЛИ на всех IAAI-проданных; Copart-живые продажи достоверны — оставляем.
    // 22.09.2026: скрытие снято (Федор). Финал теперь берётся по VIN только у состоявшихся продаж,
    // а история цены ниже и так показывала ту же цифру — «по запросу» сверху выглядело как противоречие.
    const initialBid = (isSold && effectiveFinalBid ? effectiveFinalBid : (lot.currentBid || lot.buyNow)) || 0;
    // Идут ли торги прямо сейчас (аукцион начался ≤3ч назад, ещё не продан).
    // Во время live-аукциона ставка на Copart/IAAI растёт в реальном времени,
    // а фид отдаёт последнюю синхронизированную — честно предупреждаем клиента.
    const [, liveTone] = dbLive(lot);
    const isLive = !isSold && liveTone === "live";
    // Timed-аукцион закрывается РОВНО в дату торгов (не лейнами). Если дата Timed-лота
    // прошла (>1.5ч назад), а фид ещё не пометил продажу (лаг auctionsapi; на самом
    // аукционе лот уже снят) — не показываем его как активный/торгуемый.
    const aucTs = lot.auctionDate ? new Date(lot.auctionDate).getTime() : NaN;
    const timedEnded = !isSold && !!lot.timed && Number.isFinite(aucTs) && aucTs < Date.now() - 90 * 60 * 1000;
    const liveEnded = !isSold && !lot.timed && !lotSaleState(lot).notSold && auctionOver(lot);   // онлайн-торги прошли, результат в данных ещё не появился
    // 06.12.2026 (Федор): показанный резерв бывает выше реального на $50–200 — ставка в пределах допуска считается достигшей резерва (как на сервере, reserveSlack)
    const reserveSlack = Math.min(200, (Number(lot.sellerReserve) || 0) * 0.03);
    const reserveMet = Number(lot.currentBid) > 0 && Number(lot.sellerReserve) > 0 && Number(lot.currentBid) >= Number(lot.sellerReserve) - reserveSlack;
    // isSold теперь всегда уходит в отдельный calcSoldCardV1 (см. ниже) — эта метка только для активных торгов.
    const bidLabel = _st.notSold ? "Последняя ставка" : liveEnded ? "Последняя ставка в данных" : timedEnded ? "Ставка на закрытии Timed" : isLive ? "Ставка на торгах" : "Текущая ставка";
    const kind = vehicleKind(lot);
    const fuelVal = mapFuel(lot.fuel, false, lot);
    const engL = numberFromEngine(lot.engine);
    const yearVal = Number(lot.year) || new Date().getFullYear();
    const calc = calcLotTotal(lot, {bid:initialBid, insurance:true, exportDocs:false, paymentFee:true, vehicleType:kind, fuel:fuelVal, engineLiters:engL, year:yearVal});
    const est = Number(lot.estimatedRetailValue) > 100 ? `оценка ${money(lot.estimatedRetailValue)}` : "";
    const fOpt = v => `<option value="${v}"${fuelVal===v?" selected":""}>`;
    const countdown = isSold ? "" : timeLeftLabel(lot.auctionDate);
    // Канадские аукционы торгуют в CAD: показываем CAD как основную валюту
    // ставки + пересчёт в USD по курсу TD; сам расчёт всегда в USD
    const isCa = !!calc.canada;
    const fmtBid = v => isCa ? moneyCad(v) : money(v);
    const usdHint = v => isCa && v ? `<i class="calcBidUsdV1" id="bidUsdHintV1">≈ ${money(Math.round(v * calc.cadUsd))}</i>` : "";
    // Buy Now лоты: фикс-цена выкупа показывается отдельной кнопкой,
    // а «Текущая ставка» — только реальная ставка торгов
    const buyNowPrice = !isSold ? Number(lot.buyNow || 0) : 0;
    const currOnly = Number(lot.currentBid || 0);
    const topBidValue = isSold ? initialBid : currOnly;
    const water = isWatercraft(lot);
    const banned = exportBan(lot);
    const waterCa = water && !!findCanadaLocation(lot);   // канадские лодки/гидроциклы пока без расчёта (правил Канады для них нет)
    const noCalc = !!banned || waterCa;
    const noGuide = noCalc || water;   // «Ориентир ставки» и «Сколько ставить» для лодок не считаем
    return `<aside class="lotCalcV2${noCalc ? " calcBannedV1" : ""}">
      ${_st.notSold ? `<div class="calcTimedEndedV1">${dbIco("clock")}<span>${L("Торги завершены — лот не продан")}${_st.highBid > 0 ? ` · ${L("Наивысшая ставка")}: <b>${fmtBid(_st.highBid)}</b>` : ""}${lot.auctionDate ? `<br><small>${L("Дата аукциона")}: ${escapeHtml(dbDate(lot.auctionDate, true))}${timeAgoRu(lot.auctionDate) ? ` · ${escapeHtml(timeAgoRu(lot.auctionDate))}` : ""}</small>` : ""}</span></div>` : ""}
      ${!isSold ? delVinHtml(lot, "dDelVinCalcV1") : ""}
      ${isSold ? `
      <div class="calcSoldCardV1">
        <span>${L(lotSaleState(lot).onApproval ? "На утверждении" : (effectiveFinalBid ? "Продано" : "Торги прошли"))}</span>
        ${effectiveFinalBid ? `
        <b id="soldFinalV1">${fmtBid(effectiveFinalBid)}</b>
        ${isCa ? `<i id="soldUsdHintV1">≈ ${money(Math.round(effectiveFinalBid * calc.cadUsd))}</i>` : ""}
        ` : `<b id="soldFinalV1" class="soldFinalUnknownV1">${L(bidExistsUnknown(lot) ? "Цена не опубликована" : "Ставок не было")}</b>`}
        ${(() => {
          if(!lot.auctionDate) return "";
          const ago = timeAgoRu(lot.auctionDate);
          return `<div class="soldDateV1"><small>${L("Дата продажи")}</small><b>${escapeHtml(dbDate(lot.auctionDate, true))}</b>${ago ? `<i>${escapeHtml(ago)}</i>` : ""}</div>`;
        })()}
        ${lot.buyerCountry ? `<div class="soldDateV1"><small>${L("Страна покупателя")}</small><b>${buyerCountryHtml(lot.buyerCountry)}</b></div>` : ""}
      </div>
      ${delVinHtml(lot, "dDelVinCalcV1")}
` : `
      <div class="calcTopV2">
        ${isLive ? `<div class="calcLiveBadgeV1"><span class="calcLiveDotV1"></span>${L("Идут торги")}</div>` : ""}
        ${(topBidValue || !buyNowPrice) && !(liveEnded && !topBidValue) ? `<div class="calcBidLabelV2"><span>${L(bidLabel)}</span><b id="liveBidValueV1"${!topBidValue && !lot.auctionDate ? ' class="calcNoDateBV1"' : ""}>${topBidValue ? fmtBid(topBidValue) : (lot.auctionDate ? "—" : L("Ставок пока нет"))}</b>${usdHint(topBidValue)}</div>` : ""}
        ${!isSold && !lot.auctionDate ? `<div class="calcNoDateNoteV1">${dbIco("calendar")}<span>${L("Дата аукциона не назначена")}</span></div>` : ""}
        ${liveEnded ? `<div class="calcTimedEndedV1">${dbIco("clock")}<span>${L("Торги по этому лоту уже прошли — результат уточняем у аукциона. Ставка выше может быть не итоговой.")}</span></div>` : ""}
        ${timedEnded ? `<div class="calcTimedEndedV1">${dbIco("clock")}<span>${L(reserveMet ? "Timed-торги завершены — ставка превысила резерв, уточняем финал у аукциона." : "Timed-торги завершены — уточняем результат у аукциона.")}</span></div>` : ""}
        ${!noGuide ? `<div id="lotMarketLineV1" class="lotMarketLineV1" hidden></div>` : ""}
        <!-- 31.12.2026 (Федор): блок «Сколько ставить» (#bidPlanV1) убран с страницы лота; bidPlanRender без контейнера выходит сразу -->
        ${isLive ? `<p class="calcLiveNoteV1">${L("Аукцион идёт в прямом эфире — ставка растёт в реальном времени. Актуальную цену уточните у нас.")}</p>` : ""}
      </div>`}
      ${!isSold ? `<div id="lotQueueV1" class="lotQueueV1" hidden></div>` : ""}
      ${banned && !isSold ? `<div class="calcBanNoteV1"><p>${L("Этот лот нельзя вывезти в Молдову, поэтому расчёт не делаем. Подберём похожую машину, которую можно привезти.")}</p><button type="button" class="dbBtnPrimary" data-lead="${escapeHtml(lot.id)}">${L("Подобрать похожую")}</button></div>` : ""}
      ${waterCa && !banned && !isSold ? `<div class="calcBanNoteV1 calcWaterNoteV1"><p>${L("Таможня на водный транспорт — 20% от таможенной стоимости. Доставку считаем индивидуально: оставьте заявку — менеджер рассчитает стоимость под ключ до Кишинёва.")}</p><button type="button" class="dbBtnPrimary" data-lead="${escapeHtml(lot.id)}">${L("Узнать стоимость под ключ")}</button></div>` : ""}
      ${isSold ? `<div class="soldPitchV1">
        <p>${L("Этот лот уже продан. Но мы подберём похожую машину на актуальных аукционах и привезём под ключ.")}</p>
        <button type="button" class="dbBtnPrimary soldPitchCtaV1" data-lead="${escapeHtml(lot.id)}">${L("Подобрать похожую")}</button>
      </div>` : ""}
      ${countdown ? `<div class="calcCountdownV1">${dbIco("clock")}<span>${L("Осталось")} <b id="lotCalcCountdown">${countdown}</b> ${L("до начала торгов")}</span></div>` : ""}
      ${buyNowPrice ? `<button class="calcBuyNowV1" type="button" data-lead="${escapeHtml(lot.id)}"><span>${L("Купить сейчас")}</span><b>${fmtBid(buyNowPrice)}</b></button>` : ""}
      ${!isSold ? `<button class="dbBtnPrimary calcTopCtaV1" type="button" data-lead="${escapeHtml(lot.id)}" data-bid="1">${L("Сделать ставку")}</button>` : ""}
      ${(() => { const t = Number(lot.sellerReserve) > 0 ? "" : lot.saleStatus; return t && !isSold ? `<div class="calcSaleV2 ${saleClass(t)}">${escapeHtml(t)}</div>` : ""; })()}
      ${(() => {
        if(isSold) return "";
        if(Number(lot.sellerReserve) > 0){
          const isTimed = !!lot.timed, belowReserve = Number(lot.currentBid) > 0 && Number(lot.currentBid) < Number(lot.sellerReserve) - reserveSlack;
          const sub = [isTimed ? `<em>${L("Timed аукцион")}</em>` : "", belowReserve ? `<span>${L("ставка ниже резерва")}</span>` : (reserveMet ? `<span>${L("резерв достигнут")}</span>` : "")].filter(Boolean).join(`<i class="crDotV1">·</i>`);
          // Надпись о резерве: раньше «не достигнут» висела у ЛЮБОГО timed, даже когда резерв достигнут.
          // Теперь по факту: завершённый timed → «вероятно продан» (резерв достигнут) / «уходит на онлайн» (не достигнут);
          // активный timed → предупреждаем только если ставка пока ниже резерва.
          let note = "";
          if(isTimed){
            if(timedEnded) note = reserveMet ? L("Ставка превысила резерв — лот, вероятно, продан. Уточняем финал у аукциона.") : L("Резерв не достигнут — лот уходит на онлайн-торги.");
            else if(belowReserve) note = L("Не достигнут — лот выйдет на онлайн-торги.");
          }
          return `<div class="calcReserveV1"><div class="crRowV1"><span>${L("Резерв продавца")}</span><b>${fmtBid(lot.sellerReserve)}</b></div>${sub ? `<div class="crSubV1">${sub}</div>` : ""}${note ? `<p>${note}</p>` : ""}</div>`;
        }
        // 30.09.2026 (Федор: «стартовую цену на Timed тоже можно вывести»): у части Timed-лотов IAAI
        // seller_reserve в фиде вообще не приходит — раньше в этом блоке не было ничего. timed_start_bid
        // почти всегда есть: честная «с чего начинаются торги» вместо пустоты.
        // 01.10.2026 (Федор: «стартовая цена не так важна, важнее резерв — она просто для вида»):
        // crStartOnlyV1 визуально приглушает блок (мелкий номер, нейтральный фон), чтобы не читался
        // как настоящий резерв, когда реального lot.sellerReserve у фида для этого лота просто нет.
        if(lot.timed && Number(lot.timedStartBid) > 0){
          return `<div class="calcReserveV1 crStartOnlyV1"><div class="crRowV1"><span>${L("Стартовая цена")}</span><b>${fmtBid(lot.timedStartBid)}</b></div></div>`;
        }
        return "";
      })()}
      <div class="calcStepperV2">
        <button type="button" data-bid-step="-1" aria-label="Уменьшить ставку">−</button>
        ${isCa ? '<div class="bidFieldV1">' : ""}<input id="lotBidInput" data-calc-input type="number" min="0" step="1" value="${escapeHtml(initialBid || "")}" placeholder="${isCa ? "Ваша ставка" : "Ваша ставка, $"}">${isCa ? '<span class="bidFieldSideV1"><b class="bidFieldCurV1">CAD</b><small class="bidFieldUsdV1" id="bidFxUsdV1"></small></span></div>' : ""}
        <button type="button" data-bid-step="1" aria-label="Увеличить ставку">+</button>
      </div>
      <div class="calcOptsV2">
        ${noCalc ? "" : destSelectHtml(lot)}
        <div class="calcPairV1 calcPairV2Row1">
          <label class="calcOptColV1">
            <span>Тип кузова</span>
            <select id="lotCalcVehType" data-calc-input class="calcSelectV2">
              ${["sedan","crossover","suv","minivan","pickup","vanLarge","moto","atv"].concat(water ? ["jetski","boat"] : []).map(v => `<option value="${v}"${kind===v?" selected":""}>${{sedan:"Седан",crossover:"Кроссовер",suv:"Внедорожник",minivan:"Минивен / Van",pickup:"Пикап",vanLarge:"Бус",moto:"Мото",atv:"Квадро / ATV",jetski:"Гидроцикл",boat:"Лодка / катер"}[v]}</option>`).join("")}
            </select>
          </label>
          <label class="calcOptColV1">
            <span>Топливо</span>
            <select id="lotCalcFuel" data-calc-input class="calcSelectV2">
              ${fOpt("gasoline")}Бензин</option>
              ${fOpt("diesel")}Дизель</option>
              ${fOpt("hybrid")}Гибрид</option>
              ${fOpt("phev")}Plug-in гибрид</option>
              ${fOpt("electric")}Электро</option>
            </select>
          </label>
          <label class="calcOptColV1">
            <span>Объём</span>
            <select id="lotCalcEngine" data-calc-input class="calcSelectV2" data-ekind="${kind === "atv" ? "atv" : "std"}">
              ${engineOptionsHtml(kind, engL)}
            </select>
          </label>
          <label class="calcOptColV1" id="lotCalcEvMassRow"${fuelVal === "electric" && rulesNow() === "2027" ? "" : " hidden"} title="${L("С 2027 года акциз на электро считается по массе без нагрузки — чем тяжелее, тем дороже.")}">
            <span>${L("Масса, кг")}</span>
            <input id="lotCalcEvMass" data-calc-input class="calcSelectV2" type="number" inputmode="numeric" min="700" max="5000" step="1" placeholder="${defaultEvKg(kind)}">
          </label>
          <label class="calcOptColV1">
            <span>Год</span>
            <select id="lotCalcYear" data-calc-input class="calcSelectV2">
              ${(() => {
                // Компактный список: текущий год … −40 (41 пункт, как у «Объём»). Старый год лота добавляем.
                const cur = new Date().getFullYear();
                const vals = Array.from({length:41}, (_, i) => cur - i);
                if(yearVal && !vals.includes(yearVal)) vals.push(yearVal);
                vals.sort((a, b) => b - a);
                return vals.map(v => `<option value="${v}"${v === yearVal ? " selected" : ""}>${v}</option>`).join("");
              })()}
            </select>
          </label>
        </div>
        <div class="calcRulesV1" id="lotCalcRulesRow">
          <span>${L("Правила таможни")}</span>
          <div class="rulesToggleV1" role="group" aria-label="${L("Правила растаможки")}">
            <button type="button" data-lot-rules="2026" class="${rulesNow() === "2026" ? "isOnV1" : ""}">2026</button>
            <button type="button" data-lot-rules="2027" class="${rulesNow() === "2027" ? "isOnV1" : ""}">2027</button>
          </div>
        </div>
        <div class="calcPairRowV1">
          <label class="calcOptV2"><input type="checkbox" id="lotCalcExportDocs" data-calc-input><span>Экспорт-документы</span></label>
          <label class="calcOptV2" title="Машина не на основной локации аукциона · +$100"><input type="checkbox" id="lotCalcOffsite" data-calc-input><span>Offsite / Sublot</span></label>
          <label class="calcOptV2" title="При оплате в MDL: комиссия 1% (от ставки и аукционного сбора, мин. $50) + брокер и утиль сбор 2000 MDL"><input type="checkbox" id="lotCalcPaymentFee" data-calc-input checked><span>${L("Оплата в MDL")}</span></label>
        </div>
      </div>
      <div id="lotCalcBody" class="calcBodyV2">${renderCalcRows(calc)}</div>
      <div class="calcGrandV2">
        <span id="lotCalcGrandLbl">${L("Итого под ключ до Кишинёва")}</span>
        <b id="lotCalcTotal">${money(calc.total)}</b>
        <small id="lotCalcTotalAlt">${altCurrency(calc)}</small>
      </div>
      <p class="calcTrustV1"><span title="${escapeHtml(L("В цену входит всё: ставка, сборы аукциона, доставка по США, море, страховка, таможня и услуги Apex Auto."))}">${dbIco("check")}<i>${L("Всё включено до Кишинёва")}</i></span><a href="/#reviews">★ 4,5 · ${L("46 отзывов в Google")}</a></p>
      <details class="calcRatesDetV1"${window.matchMedia && window.matchMedia("(max-width:640px)").matches ? "" : " open"}>
        <summary>${L("Курсы валют")}</summary>
        <div class="calcRatesV2">
          <label><span>USD → MDL</span><input id="lotCalcUsdMdl" data-calc-input type="number" step="0.01" min="1" value="${liveRates.usdMdl.toFixed(2)}"></label>
          <label><span>EUR → MDL</span><input id="lotCalcEurMdl" data-calc-input type="number" step="0.01" min="1" value="${liveRates.eurMdl.toFixed(2)}"></label>
        </div>
      </details>
      ${(() => { const dw = deliveryWindow(lot); return `<div class="calcEtaV1">${dbIco("calendar")}<span class="calcEtaLinesV1"><span>${L("Доставка")} <b>${dw.days}</b> ${L("дней")}</span><span>${L("Выдача в Кишинёве:")} <b>${dw.label}</b></span></span></div>`; })()}
      <div class="calcCtasV2">
        <button class="dbBtnPrimary" type="button" data-lead="${escapeHtml(lot.id)}"${isSold ? "" : ' data-bid="1"'}>${L(isSold ? "Подобрать похожую" : "Сделать ставку")}</button>
        <button class="dbBtnGhost" type="button" data-copy-calc>${L("Скопировать расчёт")}</button>
      </div>
      <div class="calcMsgRowV1">
        <a class="calcMsgBtnV1 isTgV1" data-lot-msg="tg" href="https://t.me/${TG_USER}" target="_blank" rel="noopener">${TG_ICO}<span>${L("Написать в Telegram")}</span></a>
        <a class="calcMsgBtnV1 isWaV1" data-lot-msg="wa" href="https://api.whatsapp.com/send?phone=${WA_PHONE}" target="_blank" rel="noopener">${WA_ICO}<span>WhatsApp</span></a>
      </div>
      ${delVinHtml(lot, "dDelVinCtaV1")}
      <p class="calcNoteV2">${L("Расчёт предварительный, для ориентира. Итоговую сумму подтверждаем перед покупкой. Курсы валют — по данным НБМ (bnm.md).")}</p>
    </aside>`;
  }

  // Ориентир выдачи: дата торгов (или сегодня, если торги прошли) + 6–12 недель доставки
  // Сроки доставки по портам (в днях), отсчёт от даты торгов лота:
  // NJ/NY/GA — 60–75, TX — 60–90, Калифорния — 90–120,
  // Канада — 50–60, Британская Колумбия (Ванкувер) — 70–90.
  // Канада (Федор 25.09.2026): восток (Монреаль, Торонто, Лондон…) — 1,5–2 мес., Калгари/Эдмонтон (Альберта) — 2 мес., Ванкувер (BC) — 2,5 мес.
  const PORT_DAYS = {nj:[60,75], savannah:[60,75], houston:[60,90], la:[90,120], canada:[45,60], canada_ab:[55,65], canada_bc:[70,80]};
  function canadaPortKey(caLoc){ return caLoc.zone === "bc" ? "canada_bc" : (caLoc.province === "AB" || caLoc.province === "SK") ? "canada_ab" : "canada"; }
  const CA_DELIVERY_TXT = {canada:"1,5–2 месяца", canada_ab:"≈ 2 месяца", canada_bc:"≈ 2,5 месяца"};
  // Маленький флаг Канады — чтобы канадские лоты узнавались сразу
  const CA_FLAG_SVG = '<svg class="caFlagV1" viewBox="0 0 24 13" width="20" height="11" aria-hidden="true"><rect width="24" height="13" fill="#fff"/><rect width="6" height="13" fill="#d52b1e"/><rect x="18" width="6" height="13" fill="#d52b1e"/><path fill="#d52b1e" d="M12 1.7l.9 1.8 1.3-.5-.4 2.7 1.4-1.1.4 1-1.4 1.1 1.8.6-.4 1.1-2.4-.3.3 1.5h-1.4v2h-.9v-2H9.4l.3-1.5-2.4.3-.4-1.1 1.8-.6-1.4-1.1.4-1 1.4 1.1-.4-2.7 1.3.5z"/></svg>';
  // Страна покупателя проданного лота (buyer_country, ISO-2): флаг-картинка + название на языке сайта (Федор 07.11.2026).
  function buyerCountryHtml(code){
    const c = String(code || "").trim().toLowerCase();
    if(!/^[a-z]{2}$/.test(c)) return "";
    let name = c.toUpperCase();
    try{ const lg = window.APEX_LANG === "ro" ? "ro" : window.APEX_LANG === "en" ? "en" : "ru"; name = new Intl.DisplayNames([lg], {type:"region"}).of(c.toUpperCase()) || name; }catch(_){}
    return `<span class="buyerCtV1"><img src="https://flagcdn.com/w40/${c}.png" srcset="https://flagcdn.com/w80/${c}.png 2x" width="20" height="15" alt="" loading="lazy" onerror="this.remove()">${escapeHtml(name)}</span>`;
  }
  function caFlagBadge(lot){
    const ca = findCanadaLocation(lot); if(!ca) return "";
    return `<span class="dbCaFlagV1" title="${escapeHtml(L("Канада"))} · ${escapeHtml(L("доставка"))} ${escapeHtml(L(CA_DELIVERY_TXT[canadaPortKey(ca)]))}">${CA_FLAG_SVG}</span>`;
  }
  function deliveryWindow(lot){
    const caLoc = findCanadaLocation(lot);
    const port = caLoc ? canadaPortKey(caLoc) : (findLotLocation(lot)?.autoPort || "");
    const [d1, d2] = PORT_DAYS[port] || [60, 90];
    const t = lot.auctionDate ? new Date(lot.auctionDate).getTime() : NaN;
    const base = Number.isFinite(t) ? t : Date.now(); // от даты торгов, даже прошедшей
    const lang = window.APEX_LANG || "ru";
    const loc = lang === "ro" ? "ro-RO" : lang === "en" ? "en-US" : "ru-RU";
    const f = ms => new Date(ms).toLocaleDateString(loc, {day:"numeric", month:"short"});
    return {days:`${d1}–${d2}`, label:`${f(base + d1 * 864e5)} – ${f(base + d2 * 864e5)}`};
  }

  // Список объёмов двигателя: авто/мото 1.0–5.0 л, квадроциклы (ATV) 0.5–2.0 л.
  // Реальный объём лота вне диапазона (kei <1.0, крупные V8 >5.0) добавляем, чтобы значение не терялось.
  function rulesNow(){ return window.ApexCalc && ApexCalc.getCustomsRules ? ApexCalc.getCustomsRules() : "2026"; }
  function paintLotRules(){
    const cur = rulesNow();
    document.querySelectorAll("[data-lot-rules]").forEach(b => b.classList.toggle("isOnV1", b.dataset.lotRules === cur));
  }
  // выбор правил хранится в localStorage (общий с главной); применяем при загрузке скрипта
  try{ const st = localStorage.getItem("apexCustomsRulesV1"); if((st === "2026" || st === "2027") && window.ApexCalc) ApexCalc.setCustomsRules(st); }catch(_){}

  function defaultEvKg(kind){ return window.ApexCalc && window.ApexCalc.defaultCurbKg ? window.ApexCalc.defaultCurbKg(kind) : 1950; }

  function engineOptionsHtml(kind, engL, current){
    const atv = kind === "atv";
    const vals = atv ? Array.from({length:16}, (_, i) => ((5 + i) / 10).toFixed(1))
                     : Array.from({length:41}, (_, i) => ((10 + i) / 10).toFixed(1));
    const act = engL > 0 ? (Math.round(engL * 10) / 10).toFixed(1) : "";
    if(act && !vals.includes(act)) vals.push(act);
    vals.sort((a, b) => Number(a) - Number(b));
    const cur = current && vals.includes(current) ? current : "";
    const sel = cur || (act && vals.includes(act) ? act : (atv ? "1.0" : "2.0"));
    return vals.map(v => `<option value="${v}"${v === sel ? " selected" : ""}>${v} ${L("л")}</option>`).join("");
  }

  // ---- «Сколько ставить» (26.11.2026): ползунок ставки → цена под ключ и вердикт относительно «Ориентира ставки» ----
  function bidPlanBand(lot){
    const b = state.lotBand;
    if(!b || !b.hi || !(b.hi > 0)) return null;
    const ca = !!findCanadaLocation(lot);
    const k = ca ? 1 / (Number(liveRates.cadUsd) > 0 ? Number(liveRates.cadUsd) : 0.6923) : 1;   // вилка в USD → валюта ставки лота
    return {lo:Math.round(b.lo * k / 50) * 50, hi:Math.round(b.hi * k / 50) * 50, ca};
  }
  function bidPlanZone(v, band){ return v < band.lo ? "low" : v > band.hi ? "high" : "mid"; }
  function bidPlanRender(lot){
    const box = document.getElementById("bidPlanV1");
    if(!box || state.selectedLot !== lot) return;
    const band = bidPlanBand(lot);
    if(!band || lotAuctionEnded(lot)){ box.hidden = true; return; }
    const cur = Number(document.getElementById("lotBidInput")?.value) || Number(lot.currentBid) || 0;
    const max = Math.max(2000, Math.ceil(Math.max(band.hi * 1.6, cur * 1.3) / 500) * 500);
    const mid = Math.round((band.lo + band.hi) / 2 / 50) * 50;
    const start = Math.min(max, Math.max(0, Math.round((cur || mid) / 50) * 50));
    const fmt = v => band.ca ? moneyCad(v) : money(v);
    const pct = v => Math.max(0, Math.min(100, v / max * 100)).toFixed(2);
    box.innerHTML = `
      <div class="bpHeadV1"><b>${L("Сколько ставить")}</b><span>${L("Двигайте ползунок — увидите цену под ключ")}</span></div>
      <div class="bpRowV1">
        <div><small>${L("Ваша ставка")}</small><b id="bpBidV1">${fmt(start)}</b></div>
        <div><small>${L("Под ключ ≈")}</small><b id="bpTotalV1">—</b></div>
      </div>
      <input id="bpRangeV1" class="bpRangeV1" type="range" min="0" max="${max}" step="50" value="${start}" aria-label="${escapeHtml(L("Ваша ставка"))}" style="--bpLo:${pct(band.lo)}%;--bpHi:${pct(band.hi)}%">
      <div class="bpScaleV1"><span>${band.ca ? "0 CAD" : "$0"}</span><span>${L("Ориентир")}: ${fmt(band.lo)}–${fmt(band.hi)}</span><span>${fmt(max)}</span></div>
      <div id="bpVerdictV1" class="bpVerdictV1" role="status"></div>
      <div class="bpQuickV1">
        <button type="button" data-bp="${band.lo}"><span>${L("Низ")}</span><b>${fmt(band.lo)}</b></button>
        <button type="button" data-bp="${mid}"><span>${L("Середина")}</span><b>${fmt(mid)}</b></button>
        <button type="button" data-bp="${band.hi}"><span>${L("Верх")}</span><b>${fmt(band.hi)}</b></button>
      </div>`;
    box.hidden = false;
    const range = box.querySelector("#bpRangeV1");
    const apply = (v, push) => {
      v = Math.max(0, Math.min(max, Math.round(v / 50) * 50));
      range.value = String(v);
      const input = document.getElementById("lotBidInput");
      if(push && input){ input.value = String(v); try{ updateLotCalculator(); }catch(e){} }
      bidPlanPaint(lot, band, v);
    };
    range.addEventListener("input", () => apply(Number(range.value), true));
    box.addEventListener("click", e => { const b = e.target.closest("[data-bp]"); if(b) apply(Number(b.dataset.bp), true); });
    bidPlanPaint(lot, band, start);
  }
  function bidPlanPaint(lot, band, v){
    const bidEl = document.getElementById("bpBidV1"), totEl = document.getElementById("bpTotalV1"), ver = document.getElementById("bpVerdictV1");
    if(!bidEl) return;
    bidEl.textContent = band.ca ? moneyCad(v) : money(v);
    let total = 0;
    try{
      const form = document.getElementById("lotCalcTotal");
      total = turnkeyFor(lot, v);
      // после движения ползунка калькулятор уже пересчитан под те же опции — берём его итог (учитывает галочки/тип/топливо)
      if(form && !form.dataset.port && document.getElementById("lotBidInput") && Number(document.getElementById("lotBidInput").value) === v){
        const t = Number(String(form.textContent).replace(/[^\d]/g, ""));
        if(t > 0) total = t;
      }
    }catch(e){}
    totEl.textContent = total ? money(total) : "—";
    const z = bidPlanZone(v, band);
    const txt = z === "low" ? "Ниже ориентира: выгодно, но шанс выиграть невелик" : z === "high" ? "Выше ориентира: есть риск переплатить" : "В пределах ориентира: разумная ставка";
    ver.className = "bpVerdictV1 is" + z[0].toUpperCase() + z.slice(1) + "V1";
    ver.textContent = L(txt);
  }
  function bidPlanSync(calc){
    const range = document.getElementById("bpRangeV1");
    if(!range || document.activeElement === range) return;
    const lot = state.selectedLot, band = lot && bidPlanBand(lot);
    if(!band) return;
    const v = Number(document.getElementById("lotBidInput")?.value) || 0;
    if(v > Number(range.max)) range.max = String(Math.ceil(v / 500) * 500);
    range.value = String(Math.round(v / 50) * 50);
    bidPlanPaint(lot, band, v);
  }

  function updateLotCalculator(){
    if(!state.selectedLot || !$("#lotBidInput")) return;
    const veh = $("#lotCalcVehType")?.value || vehicleKind(state.selectedLot);
    const fuel = $("#lotCalcFuel")?.value || mapFuel(state.selectedLot.fuel, false, state.selectedLot);
    // Электро: объём не участвует в расчёте — в поле «—», поле заблокировано; смена топлива возвращает прежний объём
    const engSel = $("#lotCalcEngine");
    if(engSel){
      // Смена типа техники на/с квадроцикла — пересобираем список объёмов (ATV: 0.5–2.0 л)
      const ek = veh === "atv" ? "atv" : "std";
      if(engSel.dataset.ekind !== ek){
        const wasDisabled = engSel.disabled;
        const prev = engSel.dataset.prev || (engSel.value !== "0" ? engSel.value : "");
        engSel.innerHTML = engineOptionsHtml(ek, numberFromEngine(state.selectedLot.engine), prev);
        engSel.dataset.ekind = ek;
        engSel.disabled = wasDisabled;
        delete engSel.dataset.prev;
      }
      let dash = engSel.querySelector('option[value="0"]');
      if(fuel === "electric"){
        if(!dash){ if(engSel.value && engSel.value !== "0") engSel.dataset.prev = engSel.value; dash = document.createElement("option"); dash.value = "0"; dash.textContent = "—"; engSel.insertBefore(dash, engSel.firstChild); }
        engSel.value = "0"; engSel.disabled = true;
      } else if(dash){ dash.remove(); engSel.value = engSel.dataset.prev || "2.0"; engSel.disabled = false; }
      else engSel.disabled = false;
    }
    const engineLiters = Number($("#lotCalcEngine")?.value) || numberFromEngine(state.selectedLot.engine);
    const evRow = $("#lotCalcEvMassRow");
    if(evRow){
      const showMass = fuel === "electric" && rulesNow() === "2027";
      evRow.hidden = !showMass;
      const engCol = $("#lotCalcEngine")?.closest("label"); if(engCol) engCol.hidden = showMass;
      const evIn = $("#lotCalcEvMass"); if(evIn) evIn.placeholder = String(defaultEvKg(veh));
    }
    const curbKg = (fuel === "electric" && rulesNow() === "2027") ? (Number($("#lotCalcEvMass")?.value) || 0) : 0;
    const year = Number($("#lotCalcYear")?.value) || Number(state.selectedLot.year) || new Date().getFullYear();
    const usdMdl = Number($("#lotCalcUsdMdl")?.value) || liveRates.usdMdl;
    const eurMdl = Number($("#lotCalcEurMdl")?.value) || liveRates.eurMdl;
    const dest = $("#lotCalcDest")?.value || "md";
    const calc = calcLotTotal(state.selectedLot, {
      dest,
      bid:Number($("#lotBidInput").value || 0),
      insurance:true, // страховка обязательна — в стоимости всегда
      exportDocs:$("#lotCalcExportDocs")?.checked,
      offsite:$("#lotCalcOffsite")?.checked,
      paymentFee:$("#lotCalcPaymentFee") ? $("#lotCalcPaymentFee").checked : true,
      vehicleType:veh, fuel, engineLiters, year, usdMdl, eurMdl, curbKg
    });
    $("#lotCalcBody").innerHTML = renderCalcRows(calc);
    const aside = $("#lotCalcTotal").closest(".lotCalcV2");
    if(aside) aside.classList.toggle("calcDestPortV1", !!calc.isPort);
    $("#lotCalcTotal").dataset.port = calc.isPort ? "1" : "";
    $("#lotCalcTotal").textContent = money(calc.total) + (calc.isPort && calc.seaAsk ? ` + ${L("море")}` : "");
    $("#lotCalcTotalAlt").textContent = altCurrency(calc);
    const gl = $("#lotCalcGrandLbl");
    if(gl) gl.textContent = calc.isPort ? `${L(calc.customs ? "Итого до порта и растаможка" : "Итого до порта")} ${L(calc.destInfo.label)}` : L("Итого под ключ до Кишинёва");
    syncStickyTotal();
    try{ bidPlanSync(calc); }catch(e){}
    // ≈USD (карточка «Продано» и текущая ставка) пересчитываем живым курсом TD
    if(calc.canada || calc.isCaPort){
      const fx = document.getElementById("bidFxUsdV1");
      if(fx){ const v = Number($("#lotBidInput").value || 0); fx.innerHTML = v > 0 ? `≈ ${money(Math.round(v * calc.cadUsd))}<span class="bidFieldUsdCodeV1"> USD</span>` : ""; fx.title = `1 CAD = ${calc.cadUsd} USD (TD Bank)`; }
      const soldHint = document.getElementById("soldUsdHintV1");
      if(soldHint){
        const {finalBid} = lotSaleState(state.selectedLot);
        if(finalBid) soldHint.textContent = `≈ ${money(Math.round(finalBid * calc.cadUsd))}`;
      }
      const bidHint = document.getElementById("bidUsdHintV1");
      if(bidHint){
        const cur = Number(state.selectedLot.currentBid || state.selectedLot.buyNow || 0);
        if(cur) bidHint.textContent = `≈ ${money(Math.round(cur * calc.cadUsd))}`;
      }
    }
    return calc;
  }

  // Строки разбивки для текста и картинки: [подпись, сумма USD, пояснение]
  function calcRowsData(calc){
    if(calc.isPort){
      const seaLbl = `${L("Доставка до порта")} ${L(calc.destInfo.label)}`;
      return (calc.isCaPort ? [
        ["Ставка", calc.bid, `${Math.round(calc.bidCad).toLocaleString("en-US")} CAD × ${calc.cadUsd}`],
        ["Аукционный сбор", calc.auctionFee], ["Доставка по Канаде", calc.dispatch], ["Комиссия банка TD", calc.bankFee],
        ["Услуги канадской компании", calc.canadaFee], ["Складирование и погрузка", calc.keeper], [seaLbl, calc.sea || 0],
        ["Страховка (1%)", calc.insurance], ["Экспортные документы", calc.exportDocs], ["Комиссия", calc.service]
      ] : [
        ["Ставка", calc.bid], ["Аукционный сбор", calc.auctionFee], ["Доставка по США", calc.land, calc.port || ""], [seaLbl, calc.sea || 0],
        ["Страховка (1%)", calc.insurance], ["Экспортные документы", calc.exportDocs], ["Комиссия", calc.service]
      ]).concat(calc.customs ? [
        [`${L("Пошлина")} ${calc.customs.dutyPct}%`, calc.customs.dutyUsd], [`${L("НДС")} ${L(calc.customs.countryName)} ${calc.customs.vatPct}%`, calc.customs.vatUsd]
      ] : []);
    }
    return calc.canada ? [
      ["Ставка", calc.bid, `${Math.round(calc.bidCad).toLocaleString("en-US")} CAD × ${calc.cadUsd}`],
      ["Аукционный сбор", calc.auctionFee],
      ["Доставка по Канаде", calc.dispatch],
      ["Комиссия банка TD", calc.bankFee],
      ["Услуги канадской компании", calc.canadaFee],
      ["Складирование и погрузка", calc.keeper],
      ["Морская перевозка", calc.ocean],
      ["Дорога Клайпеда → Кишинёв", calc.road],
      ["Таможенные платежи", calc.customsUsd],
      ["Брокер + утиль сбор", calc.brokerUsd],
      ["Страховка (1%)", calc.insurance],
      ["Экспортные документы", calc.exportDocs],
      ["Комиссия", calc.service],
      ["Комиссия на оплату", calc.paymentFee]
    ] : [
      ["Ставка", calc.bid],
      ["Аукционный сбор", calc.auctionFee],
      ["Доставка по США", calc.land, calc.port || ""],
      ["Доставка морем", calc.sea],
      ["Таможенные платежи", calc.customsUsd],
      ["Брокер + утиль сбор", calc.brokerUsd],
      ["Страховка (1%)", calc.insurance],
      ["Экспортные документы", calc.exportDocs],
      ["Комиссия", calc.service],
      ["Комиссия на оплату", calc.paymentFee]
    ];
  }
  // «Поделиться расчётом» (26.11.2026): картинка 1080 px для WhatsApp/Telegram — фото лота, разбивка и итог под ключ.
  function loadImg(src){
    return new Promise(res => { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = () => res(null); im.src = src; setTimeout(() => res(null), 6000); });
  }
  function rrect(ctx, x, y, w, h, r){ ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  async function buildCalcImage(){
    const lot = state.selectedLot;
    const calc = updateLotCalculator();
    if(!calc || !lot) return null;
    const rows = calcRowsData(calc).filter(r => r[1] > 0);
    const photo = await loadImg((lot.images && lot.images[0]) || lot.image || "");
    const W = 1080, PAD = 56, FONT = "Onest, Inter, system-ui, -apple-system, Segoe UI, sans-serif";
    const photoH = photo ? 520 : 0, rowH = 64;
    const H = 130 + photoH + 150 + rows.length * rowH + 250 + 90;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#f4f6f9"; ctx.fillRect(0, 0, W, H);
    // шапка
    ctx.fillStyle = "#ed0012"; ctx.fillRect(0, 0, W, 110);
    ctx.fillStyle = "#fff"; ctx.textBaseline = "middle";
    ctx.font = `800 44px ${FONT}`; ctx.fillText("APEX AUTO", PAD, 56);
    ctx.font = `600 28px ${FONT}`; ctx.textAlign = "right"; ctx.fillText(L("Расчёт под ключ"), W - PAD, 56); ctx.textAlign = "left";
    let y = 130;
    if(photo){
      ctx.save(); rrect(ctx, PAD, y, W - PAD * 2, photoH - 20, 28); ctx.clip();
      const bw = W - PAD * 2, bh = photoH - 20, k = Math.max(bw / photo.width, bh / photo.height);
      ctx.drawImage(photo, PAD + (bw - photo.width * k) / 2, y + (bh - photo.height * k) / 2, photo.width * k, photo.height * k);
      ctx.restore();
      y += photoH;
    }
    // название и ссылка
    ctx.fillStyle = "#11141a"; ctx.font = `800 44px ${FONT}`;
    const title = lotTitle(lot);
    let t = title; while(ctx.measureText(t).width > W - PAD * 2 && t.length > 8) t = t.slice(0, -2);
    ctx.fillText(t === title ? t : t + "…", PAD, y + 36);
    ctx.fillStyle = "#667080"; ctx.font = `500 28px ${FONT}`;
    ctx.fillText(`${String(lot.auction || "").toUpperCase()} · ${L("Лот")} ${lot.lot}${lot.vin ? " · VIN " + lot.vin : ""}`, PAD, y + 86);
    y += 130;
    // карточка разбивки
    const cardH = rows.length * rowH + 30;
    ctx.fillStyle = "#fff"; rrect(ctx, PAD, y, W - PAD * 2, cardH, 24); ctx.fill();
    ctx.strokeStyle = "#e6eaf0"; ctx.lineWidth = 2; ctx.stroke();
    rows.forEach((r, i) => {
      const ry = y + 15 + i * rowH + rowH / 2;
      ctx.fillStyle = "#44505f"; ctx.font = `500 30px ${FONT}`; ctx.textAlign = "left";
      ctx.fillText(L(r[0]) + (r[2] && !calc.canada ? ` (${r[2]})` : ""), PAD + 28, ry);
      ctx.fillStyle = "#11141a"; ctx.font = `700 31px ${FONT}`; ctx.textAlign = "right";
      ctx.fillText(money(r[1]), W - PAD - 28, ry);
      if(i < rows.length - 1){ ctx.fillStyle = "#eef0f3"; ctx.fillRect(PAD + 28, y + 15 + (i + 1) * rowH, W - PAD * 2 - 56, 2); }
    });
    ctx.textAlign = "left";
    y += cardH + 28;
    // итог
    ctx.fillStyle = "#11141a"; rrect(ctx, PAD, y, W - PAD * 2, 190, 28); ctx.fill();
    ctx.fillStyle = "#c8ced8"; ctx.font = `600 28px ${FONT}`; ctx.fillText(L("Итого под ключ"), PAD + 36, y + 52);
    ctx.fillStyle = "#fff"; ctx.font = `800 84px ${FONT}`; ctx.fillText(money(calc.total), PAD + 36, y + 126);
    ctx.fillStyle = "#c8ced8"; ctx.font = `500 26px ${FONT}`; ctx.textAlign = "right"; ctx.fillText(altCurrency(calc).replace(/\s+/g, " "), W - PAD - 36, y + 126); ctx.textAlign = "left";
    y += 190 + 44;
    // подвал
    ctx.fillStyle = "#11141a"; ctx.font = `700 30px ${FONT}`; ctx.fillText("apexauto.md  ·  +373 68 832 032", PAD, y);
    ctx.fillStyle = "#8a94a3"; ctx.font = `500 24px ${FONT}`; ctx.fillText(L("Расчёт предварительный. Итоговую сумму подтверждаем перед покупкой."), PAD, y + 44);
    return new Promise(res => { try{ cv.toBlob(b => res(b), "image/png"); }catch(e){ res(null); } });
  }
  async function shareCalcImage(){
    const btn = document.querySelector("[data-share-calc]");
    const orig = btn ? btn.textContent : "";
    if(btn){ btn.disabled = true; btn.textContent = L("Готовим картинку…"); }
    try{
      let blob = await buildCalcImage();
      if(!blob){
        // фото площадки не отдалось с CORS и «испортило» холст — строим без фото
        const lot = state.selectedLot, saved = lot.images, savedImg = lot.image;
        lot.images = []; lot.image = "";
        try{ blob = await buildCalcImage(); }finally{ lot.images = saved; lot.image = savedImg; }
      }
      if(!blob) throw new Error("no blob");
      const lot = state.selectedLot;
      const file = new File([blob], `apex-auto-${lot.auction}-${lot.lot}.png`, {type:"image/png"});
      const text = `${lotTitle(lot)} — ${L("Расчёт под ключ")}\n${location.origin}${withLang(detailHref(lot))}`;
      if(navigator.canShare && navigator.canShare({files:[file]})){
        try{ await navigator.share({files:[file], title:lotTitle(lot), text}); }catch(e){ if(e && e.name === "AbortError") return; throw e; }
      }else{
        const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      }
    }catch(e){ window.alert(L("Не удалось подготовить картинку")); }
    finally{ if(btn){ btn.disabled = false; btn.textContent = orig; } }
  }
  // Текст расчёта для буфера — тот же полный формат, что «Скопировать расчёт» на
  // главной: аукцион, локация с маршрутом (как на экране), ссылки на лот (наш сайт +
  // площадка), номер лота, VIN, вся разбивка платежей, итог USD + MDL/EUR.
  function buildCalcText(){
    const lot = state.selectedLot;
    const calc = updateLotCalculator();
    if(!calc || !lot) return "";
    const row = (label, v, sub) => v > 0 ? `• ${L(label)}${sub ? ` (${sub})` : ""} — ${money(v)}` : "";
    const rows = calcRowsData(calc).map(r => row(r[0], r[1], r[2]));
    // Локация: где стоит машина + маршрут до порта и морем — то же, что показано в калькуляторе.
    // Фид отдаёт место строчными («hillsborough, new jersey») — приводим к Title Case.
    const place = titleCaseLoc(lot.location);
    const landRoute = calc.canada ? calc.dispatchRoute : calc.landRoute;
    const locParts = [place, landRoute && landRoute !== place ? landRoute : ""].filter(Boolean);
    const siteUrl = `${location.origin}${withLang(detailHref(lot))}`;
    const aucName = String(lot.auction || "").toLowerCase() === "iaai" ? "IAAI" : "Copart";
    return [
      `APEX AUTO | ${L("Расчёт под ключ")}`, "",
      lotTitle(lot),
      `${L("Аукцион")}: ${String(lot.auction || "").toUpperCase()}`,
      locParts.length ? `${L("Локация")}: ${locParts.join(" → ")}` : null,
      calc.seaRoute ? `${L("Морем")}: ${calc.seaRoute}` : null,
      `${L("Ссылка на лот")}: ${siteUrl}`,
      lot.url ? `${aucName}: ${lot.url}` : null,
      lot.lot ? `${L("Номер лота")}: ${lot.lot}` : null,
      lot.vin ? `VIN: ${lot.vin}` : null,
      "", ...rows.filter(Boolean),
      "",
      calc.isPort ? `${L(calc.customs ? "Итого до порта и растаможка" : "Итого до порта")} ${L(calc.destInfo.label)}: ${money(calc.total)}${calc.seaAsk ? ` + ${L("море")} (${L("по запросу")})` : ""}` : `${L("Итого под ключ")}: ${money(calc.total)}`,
      altCurrency(calc),
      "", L("Расчёт предварительный.")
    ].filter(l => l !== null).join("\n");
  }
  async function copyCalculation(){
    const text = buildCalcText();
    if(!text) return;
    const btn = document.querySelector("[data-copy-calc]");
    try{ await navigator.clipboard.writeText(text); }
    catch(e){ window.prompt(L("Скопируйте расчёт"), text); return; }
    if(btn){ const orig = btn.textContent; btn.textContent = L("Скопировано"); setTimeout(() => { btn.textContent = orig; }, 1400); }
  }

  function dMain(label, value, iconOverride){
    if(value == null || value === "") return "";
    const t = statusTone(value) || "neutral";
    const ic = iconOverride || toneIcon(t);
    return `<div class="dRowV2"><span class="dRowLbl">${escapeHtml(L(label))}</span><span class="dRowVal dTone-${t}"><span class="dValUnit">${dbIco(ic)}<span>${escapeHtml(L(value))}</span></span></span></div>`;
  }
  // 08.12.2026: оценка ремонта из фида у разбитых лотов часто неполная (Camry 2026: удар спереди + обе стороны, «ремонт $2 450» при ACV $43 465).
  // Зеркалит trustedRepair в server/price-guide.js: тяжёлый удар и ремонт <15% ACV (или <$4 000 без ACV).
  function repairLooksLow(lot){
    const r = Number(lot.repairCost) || 0, a = Number(lot.estimatedRetailValue) || 0;
    if(!(r > 0)) return false;
    const p = String(lot.primaryDamage || "").toLowerCase(), q = String(lot.secondaryDamage || "").toLowerCase();
    const both = x => /left\s*(&|and|\/)\s*right|both sides?/.test(x), end = x => /\b(front|rear) end\b/.test(x);
    const severe = (both(p) && end(q)) || (both(q) && end(p)) || /all over|roll ?over|undercarriage|frame|strip/.test(p + " " + q);
    return severe && (a > 0 ? r < a * 0.15 : r < 4000);
  }
  function dPlain(label, valueHtml, iconName, tone){
    if(valueHtml == null || valueHtml === "") return "";
    const inner = iconName ? `<span class="dValUnit">${dbIco(iconName)}<span>${valueHtml}</span></span>` : valueHtml;
    return `<div class="dRowV2"><span class="dRowLbl">${escapeHtml(L(label))}</span><span class="dRowVal${tone ? ` dTone-${tone}` : ""}">${inner}</span></div>`;
  }

  const lb = {images:[], index:0, zoom:1, panX:0, panY:0};
  const LB_ZOOM_STEPS = [1, 2, 3];   // двойной клик: 1× → 2× → 3× → обратно 1×
  function ensureLightbox(){
    let el = document.getElementById("lotLightbox");
    if(el) return el;
    el = document.createElement("div");
    el.id = "lotLightbox";
    el.className = "lbV1";
    el.hidden = true;
    el.tabIndex = -1;   // фокусируем контейнер при открытии — Escape ловится document'ом, а не улетает внутрь кросс-доменного iframe (360°)
    el.innerHTML = `
      <div class="lbTopV1">
        <span id="lbCount" class="lbCountV1"></span>
        <div class="lbActionsV1">
          <a class="lbBtnV1 lbLotV1" data-lb-lot href="#" hidden>Открыть лот →</a>
          <button class="lbBtnV1" type="button" data-lb-copy>Скопировать ссылку</button>
          <button class="lbBtnV1 lbCloseV1" type="button" data-lb-close aria-label="Закрыть">✕</button>
        </div>
      </div>
      <button class="lbNavV1 lbPrevV1" type="button" data-lb-prev aria-label="Предыдущее фото">‹</button>
      <div id="lbStage" class="lbStageV1"></div>
      <button class="lbNavV1 lbNextV1" type="button" data-lb-next aria-label="Следующее фото">›</button>`;
    document.body.appendChild(el);
    lbWireZoom(el);
    return el;
  }
  // Зум фото в лайтбоксе — двойной клик (десктоп) / двойной тап (телефон) циклом 1×→2×→3×→1×,
  // колесо мыши и щипок двумя пальцами — плавно в тех же границах, перетаскивание — когда увеличено.
  // Только для фото (`.lbPhotoV1`): видео/360°-iframe зумить не нужно, у них своё управление.
  function lbApplyZoom(){
    const img = document.querySelector("#lbStage .lbPhotoV1");
    if(!img) return;
    img.style.transform = lb.zoom > 1 ? `translate(${lb.panX}px,${lb.panY}px) scale(${lb.zoom})` : "";
    img.classList.toggle("isZoomedV1", lb.zoom > 1);
  }
  function lbResetZoom(){
    lb.zoom = 1; lb.panX = 0; lb.panY = 0;
    lbApplyZoom();
  }
  function lbCycleZoom(){
    const next = LB_ZOOM_STEPS[(LB_ZOOM_STEPS.indexOf(lb.zoom) + 1) % LB_ZOOM_STEPS.length];
    if(next === 1){ lbResetZoom(); return; }
    lb.zoom = next; lb.panX = 0; lb.panY = 0;
    lbApplyZoom();
  }
  function lbWireZoom(el){
    let dblAt = 0, dragging = false, dragX0 = 0, dragY0 = 0, panX0 = 0, panY0 = 0;
    const photoTarget = e => e.target.closest(".lbPhotoV1");
    el.addEventListener("dblclick", e => {
      if(e.target.closest("[data-lb-close],[data-lb-prev],[data-lb-next],[data-lb-copy],[data-lb-lot]")) return;
      if(!photoTarget(e) && e.target.id !== "lbStage") return;
      const now = Date.now();
      if(now - dblAt < 150) return;   // гасим «двойной» двойной клик (эмуляция в тестах)
      dblAt = now;
      e.preventDefault();
      lbCycleZoom();
    });
    el.addEventListener("wheel", e => {
      if(el.hidden || !photoTarget(e)) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      lb.zoom = Math.max(1, Math.min(3, lb.zoom * factor));
      if(lb.zoom === 1){ lb.panX = 0; lb.panY = 0; }
      lbApplyZoom();
    }, {passive:false});
    el.addEventListener("mousedown", e => {
      if(lb.zoom <= 1 || !photoTarget(e)) return;
      dragging = true; dragX0 = e.clientX; dragY0 = e.clientY; panX0 = lb.panX; panY0 = lb.panY;
      e.preventDefault();
    });
    window.addEventListener("mousemove", e => {
      if(!dragging) return;
      lb.panX = panX0 + (e.clientX - dragX0); lb.panY = panY0 + (e.clientY - dragY0);
      lbApplyZoom();
    });
    window.addEventListener("mouseup", () => { dragging = false; });
    // Телефон: щипок — зум, двойной тап — цикл, перетаскивание одним пальцем — панорамирование
    let pinchDist0 = 0, pinchZoom0 = 1, isPinching = false, pinchEndAt = 0, tapLast = 0;
    let lbSwX = null, lbSwY = 0;
    el.addEventListener("touchstart", e => {
      if(!photoTarget(e) && e.target.id !== "lbStage") return;
      if(e.touches.length === 2){
        isPinching = true;
        pinchDist0 = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        pinchZoom0 = lb.zoom;
        e.preventDefault();
      }else if(e.touches.length === 1 && !isPinching && lb.zoom > 1){
        dragging = true; dragX0 = e.touches[0].clientX; dragY0 = e.touches[0].clientY; panX0 = lb.panX; panY0 = lb.panY;
        lbSwX = null;
      }else if(e.touches.length === 1 && !isPinching){ lbSwX = e.touches[0].clientX; lbSwY = e.touches[0].clientY; }   // 22.12.2026: свайп по фото листает (не увеличено)
    }, {passive:false});
    el.addEventListener("touchmove", e => {
      if(e.touches.length === 2 && isPinching){
        e.preventDefault();
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        lb.zoom = Math.max(1, Math.min(3, pinchZoom0 * (d / pinchDist0)));
        if(lb.zoom === 1){ lb.panX = 0; lb.panY = 0; }
        lbApplyZoom();
      }else if(e.touches.length === 1 && dragging){
        e.preventDefault();
        lb.panX = panX0 + (e.touches[0].clientX - dragX0); lb.panY = panY0 + (e.touches[0].clientY - dragY0);
        lbApplyZoom();
      }
    }, {passive:false});
    el.addEventListener("touchend", e => {
      dragging = false;
      if(isPinching){ if(e.touches.length < 2){ isPinching = false; pinchEndAt = Date.now(); } return; }
      if(Date.now() - pinchEndAt < 250) return;
      if(!photoTarget(e) && e.target.id !== "lbStage") return;
      if(lb.zoom > 1) return;   // увеличено — тап не листает/не закрывает
      // Свайп влево/вправо — следующее/предыдущее фото (раньше на телефоне листать можно было только стрелками)
      if(lbSwX != null && e.changedTouches && e.changedTouches[0]){
        const sdx = e.changedTouches[0].clientX - lbSwX, sdy = e.changedTouches[0].clientY - lbSwY; lbSwX = null;
        if(Math.abs(sdx) > 45 && Math.abs(sdx) > Math.abs(sdy) * 1.4){ tapLast = 0; lbMove(sdx < 0 ? 1 : -1); return; }
      }
      const now = Date.now();
      if(tapLast && now - tapLast < 300){ lbCycleZoom(); tapLast = 0; return; }
      tapLast = now;
    });
  }
  let lbPanoFocusTimer = null;
  function lbStartPanoFocusGuard(){
    clearInterval(lbPanoFocusTimer);
    lbPanoFocusTimer = setInterval(() => {
      const el = document.getElementById("lotLightbox");
      if(!el || el.hidden){ clearInterval(lbPanoFocusTimer); return; }
      const ifr = document.querySelector("#lbStage .lbPanoV1");
      if(!ifr){ clearInterval(lbPanoFocusTimer); return; }
      if(document.activeElement === ifr) el.focus({preventScroll:true});
    }, 700);
  }
  function lbStopPanoFocusGuard(){ clearInterval(lbPanoFocusTimer); lbPanoFocusTimer = null; }
  const hasVideo = l => !!(l && (l.video || l.videoYoutubeId));
  const hasPano360 = l => !!(l && (l.panoramaUrl || l.interiorUrl || (Array.isArray(l.spinFrames) && l.spinFrames.length > 1)));
  // Крутилка 360° по кадрам exterior[]: автоповорот ~120 мс/кадр, перетаскивание (≈8 px на кадр), колесо — шаг, кнопки ◀ ▶ ⏯ и счётчик.
  let lbSpinTimer = null;
  let lbPanoViewer = null, pannellumP = null;
  function lbStopSpin(){ clearInterval(lbSpinTimer); lbSpinTimer = null; if(lbPanoViewer){ try{ lbPanoViewer.destroy(); }catch(_){} lbPanoViewer = null; } }
  // Панорама салона Copart (images.interior) — ЭТО картинка 2:1 (equirectangular JPEG), не страница: в iframe показывалась бы плоская лента.
  // Настоящий обзор — Pannellum 2.5.6 (MIT, лежит в /vendor/pannellum, грузится лениво при первом открытии). Нет WebGL/сбой — запасной iframe.
  function loadPannellum(){
    if(window.pannellum) return Promise.resolve();
    if(pannellumP) return pannellumP;
    pannellumP = new Promise((resolve, reject) => {
      const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "/vendor/pannellum/pannellum.css?v=2.5.6"; document.head.appendChild(css);
      const sc = document.createElement("script"); sc.src = "/vendor/pannellum/pannellum.js?v=2.5.6"; sc.onload = () => resolve(); sc.onerror = () => { pannellumP = null; reject(new Error("pannellum")); };
      document.head.appendChild(sc);
    });
    return pannellumP;
  }
  function lbStartPano(stage, url, fallback){
    stage.innerHTML = `<div class="lbPanoBoxV1"><div id="lbPanoViewerV1" class="lbPanoViewerV1"></div></div>`;
    loadPannellum().then(() => {
      if(!document.getElementById("lbPanoViewerV1")) return;   // лайтбокс уже перерисован
      lbPanoViewer = window.pannellum.viewer("lbPanoViewerV1", {type:"equirectangular", panorama:url, autoLoad:true, autoRotate:-3, showFullscreenCtrl:true, showZoomCtrl:true, hfov:100, minHfov:50, maxHfov:120, compass:false});
      lbPanoViewer.on("error", fallback);
    }).catch(fallback);
  }
  function lbStartSpin(stage, frames){
    lbStopSpin();
    stage.innerHTML = `<div class="lbSpinV1"><img class="lbSpinImgV1" alt="" draggable="false"><div class="lbSpinBarV1"><button type="button" data-sp="prev" aria-label="‹">‹</button><button type="button" data-sp="play" aria-label="play">❚❚</button><button type="button" data-sp="next" aria-label="›">›</button><span class="lbSpinCntV1"></span></div></div>`;
    const img = stage.querySelector(".lbSpinImgV1"), cnt = stage.querySelector(".lbSpinCntV1"), playBtn = stage.querySelector('[data-sp="play"]');
    const n = frames.length; let i = 0, playing = true;
    frames.forEach(u => { const im = new Image(); im.src = u; });   // прогрев всех кадров
    const show = k => { i = ((k % n) + n) % n; img.src = frames[i]; cnt.textContent = `${i + 1} / ${n}`; };
    const setPlay = on => { playing = on; playBtn.textContent = on ? "❚❚" : "▶"; };
    show(0);
    lbSpinTimer = setInterval(() => { if(playing) show(i + 1); }, 120);
    let down = false, sx = 0, acc = 0;
    img.addEventListener("pointerdown", e => { down = true; sx = e.clientX; acc = 0; setPlay(false); try{ img.setPointerCapture(e.pointerId); }catch(_){} });
    img.addEventListener("pointermove", e => { if(!down) return; acc += e.clientX - sx; sx = e.clientX; const st = Math.trunc(acc / 8); if(st){ show(i - st); acc -= st * 8; } });
    const up = () => { down = false; };
    img.addEventListener("pointerup", up); img.addEventListener("pointercancel", up);
    stage.querySelector(".lbSpinV1").addEventListener("wheel", e => { e.preventDefault(); setPlay(false); show(i + (e.deltaY > 0 ? 1 : -1)); }, {passive:false});
    stage.querySelector(".lbSpinBarV1").addEventListener("click", e => {
      const b = e.target.closest("[data-sp]"); if(!b) return; e.stopPropagation();
      if(b.dataset.sp === "play") setPlay(!playing); else { setPlay(false); show(i + (b.dataset.sp === "next" ? 1 : -1)); }
    });
  }
  function renderLightbox(){
    const stage = document.getElementById("lbStage");
    const item = lb.images[lb.index];
    lb.zoom = 1; lb.panX = 0; lb.panY = 0;   // смена фото/видео/360° — зум предыдущего кадра не переносим
    lbStopPanoFocusGuard();
    lbStopSpin();
    if(stage && item){
      // Перерисовка innerHTML заодно останавливает видео при листании
      if(item.type === "video" && item.yt){
        stage.innerHTML = `<iframe class="lbPanoV1" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(item.yt)}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
      }else if(item.type === "spin"){
        lbStartSpin(stage, item.frames);
      }else if(item.type === "video"){
        stage.innerHTML = `<video class="lbImgV1" src="${escapeHtml(item.src)}" controls autoplay playsinline${item.poster ? ` poster="${escapeHtml(item.poster)}"` : ""}></video>`;
      }else if(item.type === "pano" && /\.(jpe?g|png|webp)(\?|#|$)/i.test(String(item.src || ""))){
        const asFrame = () => { lbStopSpin(); const st = document.getElementById("lbStage"); if(st) st.innerHTML = `<iframe class="lbPanoV1" src="${escapeHtml(item.src)}" allowfullscreen loading="lazy"></iframe>`; };
        lbStartPano(stage, item.src, asFrame);
      }else if(item.type === "pano"){
        // 360°-обзор площадки (пока подтверждён только у IAAI) — готовый вьюер в iframe, своя навигация внутри.
        stage.innerHTML = `<iframe class="lbPanoV1" src="${escapeHtml(item.src)}" allow="accelerometer; gyroscope" allowfullscreen loading="lazy"></iframe>`;
        // Клик/перетаскивание внутри вьюера уводит клавиатурный фокус в кросс-доменный iframe — Escape
        // туда физически не долетает (чужой домен, никакой JS-трюк это не обходит). mouseleave чинит это
        // для мыши, но для пальца на телефоне такого события нет вообще (касание целиком остаётся внутри
        // чужого iframe, наружу ничего не долетает) — поэтому вдобавок раз в 700мс проверяем фокус и
        // забираем его обратно, если он застрял в iframe. Это НЕ мешает вращать панораму (фокус контейнера
        // никак не связан с тем, куда идут события перетаскивания внутри iframe).
        const ifr = stage.querySelector(".lbPanoV1");
        if(ifr) ifr.addEventListener("mouseleave", () => { document.getElementById("lotLightbox")?.focus({preventScroll:true}); });
        lbStartPanoFocusGuard();
      }else{
        // .lbPhotoV1 — только фото зумится (двойной клик/тап, колесо, щипок); видео/360° — своё управление.
        stage.innerHTML = `<img class="lbImgV1 lbPhotoV1" src="${escapeHtml(item.src)}" alt="">`;
      }
    }
    const c = document.getElementById("lbCount");
    if(c) c.textContent = `${lb.index + 1} / ${lb.images.length}`;
    const multi = lb.images.length > 1;
    document.querySelectorAll(".lbNavV1").forEach(b => b.style.display = multi ? "" : "none");
  }
  function openLightbox(images, index, lotHref, lotId){
    if(!images || !images.length) return;
    lb.lotId = lotId || "";
    { const el0 = ensureLightbox(); const a = el0.querySelector("[data-lb-lot]"); if(a){ a.hidden = !lotHref; if(lotHref) a.setAttribute("href", lotHref); } }
    // Принимаем и строки-URL (старые вызовы), и медиа-объекты {type, src, poster}
    lb.images = images.map(m => typeof m === "string" ? {type:"image", src:m} : m);
    lb.index = Math.max(0, Math.min(index || 0, images.length - 1));
    const el = ensureLightbox();
    el.hidden = false;
    document.body.classList.add("lbOpenV1");
    renderLightbox();
    el.focus({preventScroll:true});
  }
  // 14.12.2026 (Федор: «нажал мимо фотографии — не закрывается»): <img> занимает 92vw×82vh с object-fit:contain, поэтому пустые поля
  // по бокам фото — это тоже <img>, а не подложка. Считаем реальную рамку отрисованного снимка и закрываем, если клик за её пределами.
  function lbClickedOutside(e){
    if(lb.zoom > 1) return false;
    const t = e.target;
    if(!t || !t.classList) return false;
    if(t.id === "lotLightbox" || t.id === "lbStage" || t.classList.contains("lbTopV1")) return true;
    if(t.classList.contains("lbPhotoV1")){
      const r = t.getBoundingClientRect(), nw = t.naturalWidth, nh = t.naturalHeight;
      if(!nw || !nh) return false;
      const k = Math.min(r.width / nw, r.height / nh), w = nw * k, h = nh * k;
      const x0 = r.left + (r.width - w) / 2, y0 = r.top + (r.height - h) / 2;
      return e.clientX < x0 || e.clientX > x0 + w || e.clientY < y0 || e.clientY > y0 + h;
    }
    return false;
  }
  function closeLightbox(){
    const el = document.getElementById("lotLightbox");
    if(el) el.hidden = true;
    // Убираем содержимое сцены — иначе скрытое видео продолжает играть звуком
    const stage = document.getElementById("lbStage");
    if(stage) stage.innerHTML = "";
    document.body.classList.remove("lbOpenV1");
    lb.zoom = 1; lb.panX = 0; lb.panY = 0;
    lbStopPanoFocusGuard();
    lbStopSpin();
    // Видео могло уйти в НАТИВНЫЙ fullscreen (кнопка в его собственных controls) — такой режим рисуется
    // браузером ПОВЕРХ нашего оверлея; закрывая лайтбокс, выходим и из него, иначе пользователь остаётся
    // в полноэкранном видео, которое выглядит так, будто «ничего не закрылось».
    if(document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  function lbMove(step){
    if(!lb.images.length) return;
    lb.index = (lb.index + step + lb.images.length) % lb.images.length;
    renderLightbox();
  }
  function lbCopyLink(){
    const url = lb.images[lb.index] && lb.images[lb.index].src;
    if(!url) return;
    navigator.clipboard?.writeText(url);
    const btn = document.querySelector("[data-lb-copy]");
    if(btn){ btn.textContent = L("Скопировано"); setTimeout(() => { btn.textContent = L("Скопировать ссылку"); }, 1500); }
  }

  function renderSimilarCard(lot){
    const title = lotTitle(lot);
    const specLine = [cleanEngine(lot.engine), Number(lot.horsePower) > 0 ? `${lot.horsePower} ${L("л.с.")}` : "", upAbbr(lot.drive), cleanTrans(lot.transmission)].filter(Boolean).join(" • ");
    // Компактно: короткий цветной статус («На ходу»/«Не на ходу») вместо длинного
    // «Заводится и едет», и пробег ОДНОЙ единицей (тыс. км) — иначе не вмещалось.
    const tone = conditionInfo(lot.condition).tone;
    const condShort = tone === "good" ? L("На ходу") : tone === "bad" ? L("Не на ходу") : L(conditionInfo(lot.condition).label);
    const condCls = tone === "good" ? "compsRunV1" : tone === "bad" ? "compsNoRunV1" : "";
    const miNum = Number(lot.odometer) || Number(String(lot.odometerText || "").replace(/[^0-9]/g, "").slice(0, 7)) || 0;
    const odoShort = miNum ? `${Math.round(miNum * 1.609 / 1000)} ${L("тыс. км")}` : "";
    const {isSold, finalBid: effectiveBid} = lotSaleState(lot);
    const bid = isSold && effectiveBid ? effectiveBid : (lot.currentBid || lot.buyNow);
    // Цены как у DreamBid: «Купить сейчас» — красный бейдж, текущая ставка — синий, продано — тёмный.
    const fmtB = v => findCanadaLocation(lot) ? moneyCad(v) : money(v);
    const bidBadges = isSold && effectiveBid ? `<span class="simBidV1 simBidSoldV1" title="${L("Продано")}">${dbIco("gavel")}${fmtB(effectiveBid)}</span>`
      : [Number(lot.buyNow) > 0 ? `<span class="simBidV1 simBidBuyV1" title="${L("Купить сейчас")}">${dbIco("tag")}${fmtB(lot.buyNow)}</span>` : "",
         Number(lot.currentBid) > 0 ? `<span class="simBidV1 simBidCurV1" title="${L("Текущая ставка")}">${dbIco("gavel")}${fmtB(lot.currentBid)}</span>` : ""].join("");
    // Дата торгов/продажи: «26 сент.» (в другом году — «12 сент. 2025»). Формат MM/YY «09/26» читался как непонятно что (Федор 23.09.2026).
    const sd = Date.parse(lot.auctionDate || lot.saleDate || "");
    const dateMMYY = Number.isFinite(sd)
      ? dbDate(new Date(sd).toISOString()).replace(/^[^,]+,\s*/, "").replace(/,?\s*\d{1,2}:\d{2}$/, "") + (new Date(sd).getFullYear() !== new Date().getFullYear() ? ` ${new Date(sd).getFullYear()}` : "")
      : "";
    return `<a class="simCardV1" href="${detailHref(lot)}" data-sim-vin="${escapeHtml(lot.vin || "")}" data-sim-lot="${escapeHtml(String(lot.lot || ""))}">
      <div class="simPhotoV1">${lot.image ? `<img src="${escapeHtml(lot.image)}" alt="${escapeHtml(title)}" loading="lazy">` : ""}${bidBadges ? `<span class="simBidsV1">${bidBadges}</span>` : ""}</div>
      <h4>${escapeHtml(title)}</h4>
      <span class="simVinV1">${dbIco("vin")}${escapeHtml(lot.vin || "—")}${dateMMYY ? ` · ${dateMMYY}` : ""}</span>
      <span>${dbIco("engine")}${escapeHtml(specLine || "—")}</span>
      <span class="simCondV1">${dbIco("odo")}<span class="${condCls}">${escapeHtml(condShort)}</span>${odoShort ? ` · ${escapeHtml(odoShort)}` : ""}</span>
    </a>`;
  }

  // Диапазоны лет поколений (кузовов) по model_id — зеркало серверных GEN_OVERRIDES.
  // Нужно, т.к. у свежих лотов (2025/2026 Panamera) generation_id в фиде ПУСТ, а в
  // справочнике поколений нового кузова нет — фильтруем «такие же» по диапазону лет.
  const SIM_GEN_OV = {
    1634:[[2010,2016],[2017,2023],[2024,null]], // Porsche Panamera
    2220:[[2015,2022],[2023,null]],             // Lexus NX
    1904:[[2006,2012],[2013,2020]],             // Ford Fusion
    350:[[2013,2017],[2018,2022],[2023,null]],  // Honda Accord
    872:[[2012,2017],[2018,2024],[2025,null]],  // Toyota Camry
    94:[[2011,2016],[2017,2023],[2024,null]]    // BMW 5
  };
  function genYearRange(modelId, year){
    const ov = SIM_GEN_OV[Number(modelId)], cur = new Date().getFullYear() + 1;
    if(!ov || !year) return null;
    const cont = ov.filter(g => year >= g[0] && year <= (g[1] || cur));
    if(cont.length){ const g = cont.reduce((a, b) => (b[0] > a[0] ? b : a)); return {from:g[0], to:g[1] || cur}; }
    const newest = ov.reduce((a, b) => (b[0] > a[0] ? b : a));
    if(year > (newest[1] || newest[0])) return {from:newest[0], to:cur};
    return null;
  }
  // «Такие же»: то же ПОКОЛЕНИЕ (диапазон лет кузова) + топливо → поколение без
  // топлива. БЕЗ подмешивания других поколений. Если модели нет в карте — тот же год.
  async function fetchSimilarLots(lot, archived){
    // Диапазон лет поколения: сначала серверный (работает для ВСЕХ моделей —
    // overrides+справочник+синтетика), затем клиентская карта, затем тот же год.
    const gr = (Number(lot.genFrom) && Number(lot.genTo))
      ? {from:Number(lot.genFrom), to:Number(lot.genTo)}
      : genYearRange(lot.modelId, lot.year);
    const query = withFuel => {
      const p = new URLSearchParams({action:"search", per_page:"12"});
      if(archived) p.set("tab", "archived"); else p.set("sort", "soon");
      if(lot.makeId) p.set("make", String(lot.makeId));
      if(lot.modelId) p.set("model", String(lot.modelId));
      if(gr){ p.set("yearFrom", String(gr.from)); p.set("yearTo", String(gr.to)); }
      else if(lot.year){ p.set("yearFrom", String(lot.year)); p.set("yearTo", String(lot.year)); }
      if(withFuel && lot.fuel) p.set("fuel", String(lot.fuel));
      return api(`/api/auctions?${p}`)
        .then(r => (r.items || []).filter(x => String(x.id) !== String(lot.id)))
        .catch(() => []);
    };
    // Топливо — НЕ жёсткий фильтр, а приоритет: тот же тип (гибрид/бензин) идёт первым, дальше
    // добираем другими из того же поколения. Иначе, когда своего топлива в фиде мало (напр. 1
    // гибрид), показывалась одна одинокая карточка, хотя того же кузова десяток.
    // 23.09.2026: оба запроса (любое топливо + то же топливо) независимы — раньше шли последовательно
    // (await, потом await), удваивая время ответа секции «Похожие» без всякой пользы; genAll пустым
    // бывает крайне редко, так что запускаем оба сразу.
    const [genAll, sameFuel] = await Promise.all([query(false), lot.fuel ? query(true) : Promise.resolve([])]);
    if(!genAll.length) return [];
    if(!lot.fuel) return genAll.slice(0, 12);
    const seen = new Set(), out = [];
    for(const x of [...sameFuel, ...genAll]){
      const k = String(x.id);
      if(seen.has(k)) continue;
      seen.add(k); out.push(x);
    }
    return out.slice(0, 12);
  }

  // ---- Персональные рекомендации по просмотрам (16.12.2026, Федор: «рекомендуемые лоты клиентам: то, что они чаще смотрят, и подобное предлагать») ----
  // Что смотрел человек, помним в localStorage (без регистрации и без отправки на сервер): модель, год, цена. Чаще и свежее смотрел / добавил
  // в избранное → выше вес. Предлагаем ТЕКУЩИЕ лоты тех же моделей (год ±3), которых он ещё не открывал.
  const VIEWED_KEY = "apexViewedV1";
  function viewedLoad(){ try{ const a = JSON.parse(localStorage.getItem(VIEWED_KEY) || "[]"); return Array.isArray(a) ? a : []; }catch(e){ return []; } }
  function viewedRemember(lot){
    try{
      if(!lot || lot.id == null || !lot.makeId || !lot.modelId) return;
      const id = String(lot.id);
      const list = viewedLoad().filter(v => v.id !== id);
      list.unshift({id, mk:Number(lot.makeId), md:Number(lot.modelId), y:Number(lot.year) || 0, n:[lot.make, displayModel(lot.model)].filter(Boolean).join(" "), t:Date.now()});
      localStorage.setItem(VIEWED_KEY, JSON.stringify(list.slice(0, 40)));
    }catch(e){}
  }
  const recoCache = new Map();
  async function recoItems(excludeLot, want){
    const views = viewedLoad(), seen = new Set(views.map(v => v.id));
    if(excludeLot) seen.add(String(excludeLot.id));
    const favs = favLoad(), now = Date.now(), groups = new Map();
    for(const v of views){
      if(excludeLot && Number(v.md) === Number(excludeLot.modelId)) continue;
      const w = Math.pow(0.5, Math.max(0, now - v.t) / (14 * 864e5)) * (favs[v.id] ? 3 : 1);
      const g = groups.get(v.md) || {md:v.md, mk:v.mk, w:0, ys:[], n:v.n};
      g.w += w; if(v.y) g.ys.push(v.y); groups.set(v.md, g);
    }
    const top = [...groups.values()].sort((a, b) => b.w - a.w).slice(0, 3);
    if(!top.length) return {items:[], names:[]};
    const key = top.map(g => `${g.md}:${Math.round(g.ys.reduce((a, b) => a + b, 0) / (g.ys.length || 1))}`).join("|") + "#" + [...seen].length;
    let lists = recoCache.get(key);
    if(!lists){
      lists = await Promise.all(top.map(g => {
        const y = g.ys.length ? Math.round(g.ys.reduce((a, b) => a + b, 0) / g.ys.length) : 0;
        const p = new URLSearchParams({action:"search", per_page:"10", sort:"soon", make:String(g.mk), model:String(g.md)});
        if(y){ p.set("yearFrom", String(y - 3)); p.set("yearTo", String(y + 3)); }
        return api(`/api/auctions?${p}`).then(r => r.items || []).catch(() => []);
      }));
      recoCache.set(key, lists);
    }
    // по кругу из моделей по убыванию веса, без уже открытых и дублей
    const out = [], used = new Set();
    for(let i = 0; out.length < want && i < 10; i++){
      for(const l of lists){
        const x = l[i]; if(!x || seen.has(String(x.id)) || used.has(String(x.id))) continue;
        used.add(String(x.id)); out.push(x); if(out.length >= want) break;
      }
    }
    return {items:out, names:top.map(g => g.n).filter(Boolean)};
  }
  async function loadRecoLot(lot){
    const sec = document.getElementById("recoLotSection"), box = document.getElementById("recoLotItems");
    if(!sec || !box) return;
    const {items, names} = await recoItems(lot, 6);
    const cur = document.getElementById("recoLotSection");
    if(!cur || !items.length || !state.selectedLot || String(state.selectedLot.id) !== String(lot.id)) return;
    box.innerHTML = items.map(renderSimilarCard).join("");
    const sub = document.getElementById("recoLotSub"); if(sub) sub.textContent = `${L("На основе ваших просмотров")}: ${names.slice(0, 3).join(", ")}`;
    cur.hidden = false;
    markResoldSimilar(box);
  }
  async function loadRecoShowcase(){
    if(!viewedLoad().length) return;
    const {items, names} = await recoItems(null, 5);
    const slot = document.querySelector("#auctionCards [data-reco-slot]");
    if(!slot || !items.length || !discoveryMode) return;
    slot.innerHTML = `<section class="showcaseSecV1 recoSecV1"><div class="showcaseHeadV1"><h2>${escapeHtml(L("Подобрано по вашим просмотрам"))}</h2></div>
      <p class="recoSubV1">${escapeHtml(L("На основе ваших просмотров"))}: ${escapeHtml(names.slice(0, 3).join(", "))}</p>
      <div class="showcaseGridV1">${items.map((c, k) => renderShowcaseCard(c, false)).join("")}</div></section>`;
  }
  document.addEventListener("click", ev => { if(ev.target.closest && ev.target.closest(".recoSecV1 a, #recoLotSection a")) track("reco_click"); });

  async function loadSimilarActive(lot){
    const box = document.getElementById("similarActiveLots");
    const sec = document.getElementById("similarActiveSection");
    if(!box || !sec) return;
    let items = [];
    if(isLocalHost()){ items = demoLots().filter(x => String(x.id) !== String(lot.id)).slice(0, 6); }
    else items = await fetchSimilarLots(lot, false);
    if(!items.length) return;
    box.innerHTML = items.map(renderSimilarCard).join("");
    sec.hidden = false;
    markResoldSimilar(box);
  }

  // Перекуп: машина уже продавалась под ДРУГИМ номером лота (VIN тот же) — красная метка на фото, чтобы клиент видел сразу.
  async function markResoldSimilar(box){
    try{
      const cards = [...box.querySelectorAll(".simCardV1[data-sim-vin]")].filter(c => (c.dataset.simVin || "").length === 17);
      const vins = [...new Set(cards.map(c => c.dataset.simVin))].slice(0, 30);
      if(!vins.length) return;
      const r = await api(`/api/auctions?action=vinhist&vins=${encodeURIComponent(vins.join(","))}`);
      const items = r && r.items || {};
      cards.forEach(c => {
        const h = items[c.dataset.simVin]; if(!h || !Array.isArray(h.entries)) return;
        const resold = h.entries.some(e => e.status === "sold" && e.lot && String(e.lot) !== String(c.dataset.simLot));
        if(resold && !c.querySelector(".simResoldV1")) c.querySelector(".simPhotoV1")?.insertAdjacentHTML("beforeend", `<span class="simResoldV1">${dbIco(toneIcon("bad"))}${L("Продан ранее")}</span>`);
      });
    }catch(e){}
  }

  async function loadSimilarArchived(lot){
    const box = document.getElementById("similarArchivedLots");
    const sec = document.getElementById("similarArchivedSection");
    if(!box || !sec) return;
    const items = await fetchSimilarLots(lot, true);
    if(!items.length) return;
    box.innerHTML = items.map(renderSimilarCard).join("");
    sec.hidden = false;
    markResoldSimilar(box);
  }


  // 04.12.2026 (Федор: «внизу лота — статистика по истории цен: медиана, самый дорогой, средняя, сколько похожих продано — чтобы клиент
  // понял, почём уходили похожие машины»). Данные — action=lotstats (наша база проданных, без провайдера; тот же кузов и тип топлива).
  const lotStatsCache = new Map();
  // Где ориентир ставки и резерв продавца относительно статистики прошлых продаж (06.12.2026, Федор: «показывать, где в статистике ориентир и резерв»)
  function lsRefresh(){
    const el = document.getElementById("lsRefV1"), lot = state.selectedLot;
    if(!el || !lot) return;
    const band = state.lotBand && state.lotBand.hi ? state.lotBand : null;
    const ca = !!findCanadaLocation(lot), fm = ca ? moneyCad : money;
    const reserve = Number(lot.sellerReserve) || 0, bid = Number(lot.currentBid) || 0;
    const items = [];
    if(band) items.push(`<span><small>${escapeHtml(L("Ориентир ставки"))}</small><b>${escapeHtml(fm(band.lo))} – ${escapeHtml(fm(band.hi))}</b></span>`);
    if(reserve > 0) items.push(`<span><small>${escapeHtml(L("Резерв продавца"))}</small><b>${escapeHtml(fm(reserve))}</b></span>`);
    if(bid > 0) items.push(`<span><small>${escapeHtml(L("Текущая ставка"))}</small><b>${escapeHtml(fm(bid))}</b></span>`);
    if(!items.length){ el.hidden = true; return; }
    el.innerHTML = `${items.join("")}<p>${escapeHtml(L(band ? "Ориентир может быть выше медианы прошлых продаж: он считается для этого лота (состояние, оценка ACV, резерв), а статистика — по всем похожим, в том числе по самым дешёвым." : "Резерв и ставка — для сравнения с тем, как уходили похожие машины."))}</p>`;
    el.hidden = false;
  }
  async function loadLotStats(lot){
    const sec = document.getElementById("lotStatsV1");
    if(!sec || !lot || !lot.makeId || !lot.modelId) return;
    const ca = !!findCanadaLocation(lot);
    const p = new URLSearchParams({action:"lotstats", make_id:String(lot.makeId), model_id:String(lot.modelId), country:ca ? "ca" : "us"});
    p.set("v", "5");   // 15.12.2026: у похожих продаж появились фото (image); 06.12.2026: ответ по похожим машинам (scope, год/пробег/состояние) — сбрасываем кэш CDN со старым форматом
    { const cp = compsParamsFor(lot); for(const k of ["dmg", "dmg2", "cond", "run", "doc"]) if(cp.get(k)) p.set(k, cp.get(k)); }   // состояние лота — как у «Ориентира ставки»
    if(lot.year) p.set("year", String(lot.year));
    if(Number(lot.odometer) > 0) p.set("odometer", String(Math.round(lot.odometer / 5000) * 5000));   // шаг 5 тыс. — чтобы CDN-кэш работал
    if(lot.fuel) p.set("fuel", String(lot.fuel));
    if(lot.fuelKind) p.set("fuel_x", String(lot.fuelKind));
    if(lot.generationId) p.set("generation_id", String(lot.generationId));
    const key = p.toString();
    let stats = lotStatsCache.get(key);
    try{
      if(stats === undefined){
        const r = await api(`/api/auctions?${key}`);
        stats = r && r.stats || null;
        lotStatsCache.set(key, stats);
      }
    }catch(e){ return; }
    const cur = document.getElementById("lotStatsV1");
    if(!cur || !stats || stats.n < 5 || !state.selectedLot || String(state.selectedLot.id) !== String(lot.id)) return;
    cur.innerHTML = lotStatsHtml(lot, stats, ca);
    cur.hidden = false;
    lsRefresh();
    // Ссылки: весь архив продаж этой модели и страница модели (цены по годам и повреждениям)
    const hold = document.getElementById("lsLinksV1");
    if(hold && hold.dataset.model){
      const name = hold.dataset.name || "", mk = hold.dataset.make, md = hold.dataset.model;
      hold.innerHTML = `<a href="/auctions?tab=archived&make=${encodeURIComponent(mk)}&model=${encodeURIComponent(md)}">${escapeHtml(L("Весь архив продаж"))} ${escapeHtml(name)} →</a>`;
      modelSlugFor(md).then(slug => {
        if(!slug || !document.getElementById("lsLinksV1")) return;
        hold.insertAdjacentHTML("beforeend", ` <a href="/models/${slug}${langQsArch().replace("&", "?")}">${escapeHtml(L("Цены по годам и повреждениям →"))}</a>`);
      });
    }
  }
  function lotStatsHtml(lot, st, ca){
    const fm = ca ? moneyCad : money;
    const sale = lotSaleState(lot);
    const refBid = sale.isSold ? Number(sale.finalBid) || 0 : Number(lot.currentBid) || 0;
    const genTxt = st.genFrom ? `${st.genFrom}–${st.genTo && st.genTo < new Date().getFullYear() + 1 ? st.genTo : ""}` : "";
    // Основная статистика — по самым похожим продажам (тот же год, близкий пробег), а не по всему кузову (06.12.2026, Федор)
    const sc = st.scope || {kind:"gen"};
    const miTxt = v => ca ? `${Math.round(v * 1.609 / 1000)}` : `${Math.round(v / 1000)}`;
    const yrTxt = sc.yearFrom ? (sc.yearFrom === sc.yearTo ? String(sc.yearFrom) : `${sc.yearFrom}–${sc.yearTo}`) : "";
    const mileTxt = sc.kind === "ymi" ? `${miTxt(sc.miFrom)}–${miTxt(sc.miTo)} ${L(ca ? "тыс. км" : "тыс. миль")}` : "";
    const scopeTxt = sc.kind === "gen" ? [genTxt ? `${L("Тот же кузов")} ${genTxt}` : "", sc.facelift === "post" ? L("рестайлинг") : sc.facelift === "pre" ? L("до рестайлинга") : ""].filter(Boolean).join(", ") : [`${L("год")} ${yrTxt}`, mileTxt ? `${L("пробег")} ${mileTxt}` : "", sc.cond ? L("похожее состояние") : "", sc.facelift === "post" ? L("рестайлинг") : sc.facelift === "pre" ? L("до рестайлинга") : ""].filter(Boolean).join(", ");
    const sub = [[lot.make, displayModel(lot.model)].filter(Boolean).join(" "), scopeTxt, `${st.n} ${L("продаж")}`].filter(Boolean).join(" · ");
    const scopeNote = sc.kind !== "gen" && st.gen && st.gen.n > st.n ? `<p class="lsScopeV1">${escapeHtml(L("Считаем по самым похожим машинам"))}: ${escapeHtml(scopeTxt)}. ${escapeHtml(L("Весь кузов"))}${genTxt ? " " + escapeHtml(genTxt) : ""}: ${st.gen.n} ${escapeHtml(L("продаж"))}, ${escapeHtml(L("медиана"))} <b>${escapeHtml(fm(st.gen.median))}</b>.</p>` : "";
    const link = h => h && h.lot && h.auction ? `/auctions/${encodeURIComponent(String(h.auction).toLowerCase())}-${encodeURIComponent(h.lot)}` : "";
    const tile = (label, value, note, extra) => `<div class="lsTileV1${extra ? " " + extra : ""}"><small>${escapeHtml(L(label))}</small><b>${value}</b>${note ? `<span>${note}</span>` : ""}</div>`;
    const hiLink = link(st.max), loLink = link(st.min);
    // 15.12.2026 (Федор: «блок слишком большой»): три главные цифры вместо шести; средняя/самый дорогой/самый дешёвый убраны
    const tiles = [
      tile("Медиана", escapeHtml(fm(st.median)), escapeHtml(L("половина продана дороже, половина дешевле")), "isMainV1"),
      tile("Типичный диапазон", `${escapeHtml(fm(st.p25))} – ${escapeHtml(fm(st.p75))}`, escapeHtml(L("так уходит большинство"))),
      tile("Продано похожих", escapeHtml(String(st.n)), st.last12m ? `${escapeHtml(L("за последние 12 мес."))}: ${st.last12m}` : "")
    ].join("");
    // Где ставка относительно рынка
    let vs = "";
    if(refBid > 0 && st.median > 0){
      const d = Math.round((refBid / st.median - 1) * 100);
      const word = Math.abs(d) < 5 ? L("на уровне медианы продаж") : d < 0 ? `${Math.abs(d)}% ${L("ниже медианы продаж")}` : `${d}% ${L("выше медианы продаж")}`;
      vs = `<p class="lsVsV1">${escapeHtml(L(sale.isSold ? "Этот лот продан за" : "Текущая ставка"))} <b>${escapeHtml(fm(refBid))}</b> — ${escapeHtml(word)}</p>`;
    }
    // 16.12.2026 (Федор: «в Молдове без ремонта выйдет ± такие деньги; лоты подешевели или держатся в цене — крутая статистика»):
    // две карточки — цена под ключ в Молдове при уходе за медиану/типичный диапазон и динамика медианы за полгода.
    const lang = window.APEX_LANG === "ro" ? "ro-RO" : window.APEX_LANG === "en" ? "en-GB" : "ru-RU";
    let insights = "";
    {
      let md = "";
      const tkMed = !isWatercraft(lot) && !exportBan(lot) ? turnkeyFor(lot, st.median) : 0;
      if(tkMed > 0){
        const tkLo = turnkeyFor(lot, st.p25), tkHi = turnkeyFor(lot, st.p75);
        md = `<div class="lsInsV1 isMdV1"><small>${escapeHtml(L("В Молдове под ключ, без ремонта"))}</small><b>≈ ${escapeHtml(money(tkMed))}</b>
          ${tkLo > 0 && tkHi > tkLo ? `<span class="lsInsRangeV1">${escapeHtml(L("обычно"))} ${escapeHtml(money(tkLo))} – ${escapeHtml(money(tkHi))}</span>` : ""}
          <p>${escapeHtml(L("Если такая машина уйдёт за медиану продаж"))} (${escapeHtml(fm(st.median))}): ${escapeHtml(L("цена на аукционе + сборы, доставка, растаможка и услуги Apex. Ремонт в сумму не входит — его стоимость зависит от повреждений."))}</p></div>`;
      }
      let tr = "";
      const t = st.trend;
      if(t && t.recent && t.prev){
        const word = t.dir === "down" ? L("Дешевеют") : t.dir === "up" ? L("Дорожают") : L("Держатся в цене");
        const sentence = t.dir === "flat"
          ? `${L("Медиана за последние 6 мес.")} ${fm(t.recent.median)} — ${L("почти как полгода назад")} (${fm(t.prev.median)}).`
          : `${L("Медиана за последние 6 мес.")} ${fm(t.recent.median)}, ${L("полгода назад")} — ${fm(t.prev.median)}: ${t.pct > 0 ? "+" : "−"}${Math.abs(t.pct)}%.`;
        const qs = (t.quarters || []);
        const qmax = Math.max(1, ...qs.map(q => q.median)), qmin = Math.min(...qs.map(q => q.median)) * 0.8;   // шкала от 80% минимума — разница между кварталами видна
        const bars = qs.length > 1 ? `<div class="lsSparkV1">${qs.map(q => `<span title="${escapeHtml(fm(q.median))} · ${q.n} ${escapeHtml(L("продаж"))}"><i style="height:${Math.max(14, Math.round((q.median - qmin) / Math.max(1, qmax - qmin) * 100))}%"></i><b>${escapeHtml((ca ? "C$" : "$") + (q.median >= 1000 ? String(Math.round(q.median / 100) / 10).replace(/\.0$/, "") + "k" : q.median))}</b><em>${escapeHtml(new Date(q.from).toLocaleDateString(lang, {month:"short", year:"2-digit"}))}</em></span>`).join("")}</div>` : "";
        tr = `<div class="lsInsV1 isTrV1 is-${t.dir}"><small>${escapeHtml(L("Динамика цен"))}</small><b>${t.dir === "down" ? "↓" : t.dir === "up" ? "↑" : "→"} ${escapeHtml(word)}</b>
          <p>${escapeHtml(sentence)}${t.basis === "gen" ? ` ${escapeHtml(L("Считано по всему кузову: своих продаж мало."))}` : ""}</p>${bars}</div>`;
      }
      if(md || tr) insights = `<div class="lsInsGridV1${md && tr ? "" : " isOneV1"}">${md}${tr}</div>`;
    }
    // По годам
    const ymax = Math.max(1, ...(st.years || []).map(y => y.median));
    const years = (st.years || []).length > 1 ? `<div class="lsBoxV1"><h3>${L("По годам выпуска")}</h3>${st.years.slice(0, 6).map(y => `<div class="lsYearV1${Number(lot.year) === y.year ? " isCurV1" : ""}"><span>${y.year}</span><span class="lsYBarV1"><i style="width:${Math.max(6, Math.round(y.median / ymax * 100))}%"></i></span><b>${escapeHtml(fm(y.median))}</b><em>${y.n} ${escapeHtml(L("продаж"))}</em></div>`).join("")}</div>` : "";
    // Самые похожие продажи
    const mi = m => { const n = Number(m) || 0; if(n < 1000) return ""; return ca ? `${Math.round(n * 1.609 / 1000)} ${L("тыс. км")}` : `${Math.round(n / 1000)} ${L("тыс. миль")}`; };
    const rows = (st.recent || []).slice(0, 8).map(h => {
      const d = h.date ? new Date(h.date) : null;
      const ds = d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(window.APEX_LANG === "ro" ? "ro-RO" : window.APEX_LANG === "en" ? "en-GB" : "ru-RU", {day:"2-digit", month:"2-digit", year:"2-digit"}) : "";
      const l = link(h);
      const img = h.image ? `<img src="${escapeHtml(cardImg(h.image))}" alt="${escapeHtml([h.year, lot.make, displayModel(lot.model)].filter(Boolean).join(" "))}" loading="lazy" decoding="async">` : `<em>${escapeHtml(L("Нет фото"))}</em>`;
      return `<${l ? "a" : "div"} class="lsCardV1" ${l ? `href="${l}"` : ""}><span class="lsCImgV1">${img}</span><b>${escapeHtml(fm(h.price))}</b><span class="lsCMetaV1">${escapeHtml([h.year, mi(h.miles)].filter(Boolean).join(" · "))}</span><small>${escapeHtml([ds, h.damage ? ruDamage(h.damage) : ""].filter(Boolean).join(" · "))}</small></${l ? "a" : "div"}>`;
    }).join("");
    const recent = rows ? `<div class="lsRecentV1"><h3>${L("Похожие проданные")}</h3><div class="lsCardsV1">${rows}</div></div>` : "";
    const fuelNote = st.fuelNote === "mixed" ? ` ${L("В выборке разное топливо — своего типа продаж мало.")}` : "";
    const period = st.from && st.to ? ` ${L("Период")}: ${escapeHtml(st.from.slice(0, 7))} – ${escapeHtml(st.to.slice(0, 7))}.` : "";
    return `<div class="lsHeadV1"><h2>${L("Статистика продаж похожих машин")}</h2><span>${escapeHtml(sub)}</span></div>
      <p class="lsSubV1">${escapeHtml(L("Факты: за сколько реально продавались такие машины раньше. Ожидаемую цену именно этого лота показывает «Ориентир ставки»."))}</p>
      <div class="lsKpiV1">${tiles}</div>
      ${scopeNote}
      <div class="lsThisV1"><div class="lsRefV1" id="lsRefV1" hidden></div>${vs}</div>
      ${insights}
      <div class="lsBodyV1">${recent}${years}</div>
      <p class="lsLinksV1" id="lsLinksV1" data-model="${escapeHtml(String(lot.modelId || ""))}" data-make="${escapeHtml(String(lot.makeId || ""))}" data-name="${escapeHtml([lot.make, displayModel(lot.model)].filter(Boolean).join(" "))}"></p>
      <p class="lsNoteV1">${escapeHtml(L("Цена молотка на аукционах Copart и IAAI — без аукционных сборов, доставки и растаможки. Лоты на утиль, сгоревшие и затопленные в выборку не входят."))}${escapeHtml(fuelNote)}${period}</p>`;
  }

  // История по VIN не загрузилась (сбой фида) — не оставляем «недоступно»: тихо перезапрашиваем лот и перерисовываем.
  let vinRetryTimer = null;
  function scheduleVinRetry(lot, attempt){
    clearTimeout(vinRetryTimer);
    if(!lot || lot.vinChecked !== false || attempt > 3) return;
    vinRetryTimer = setTimeout(async () => {
      try{
        const r = await api(`/api/auctions?action=detail&auction=${encodeURIComponent(lot.auction)}&lot=${encodeURIComponent(lot.lot)}&fresh=1`);
        const cur = document.getElementById("auctionDetail");
        if(!cur || cur.hidden || !r.lot || String(r.lot.lot) !== String(lot.lot)) return;
        if(r.lot.vinChecked === false){ scheduleVinRetry(r.lot, attempt + 1); return; }
        // 23.12.2026 (Федор: «через пару секунд блок с ценой и калькулятором справа обновляется»): раньше ЛЮБОЙ успешный
        // повтор перерисовывал страницу целиком — правая колонка мигала и теряла ввод. Если ничего видимого не изменилось
        // (ставка, фото, дата, продавец, история) — правим только строку «История» на месте.
        const sel = state.selectedLot;
        if(sel && String(sel.lot) === String(r.lot.lot) && detailFingerprint(r.lot) === detailFingerprint(sel) && (r.lot.priceHistory || []).length === (sel.priceHistory || []).length){
          sel.vinChecked = true; if(r.lot.vinStale) sel.vinStale = r.lot.vinStale;
          const row = document.querySelector("[data-vin-hist]");
          if(row && !(sel.priceHistory || []).length){
            const tmp = document.createElement("div");
            tmp.innerHTML = dMain("История", lotSaleState(sel).isSold ? "Единственная продажа" : "Ранее не продавалась");
            const nr = tmp.firstElementChild;
            if(nr){ nr.setAttribute("data-vin-hist", "1"); row.replaceWith(nr); }
          }
          return;
        }
        const y = window.scrollY; renderDetail(r.lot); window.scrollTo(0, y);
      }catch(e){ scheduleVinRetry(lot, attempt + 1); }
    }, [0, 4000, 10000, 20000][attempt] || 20000);
  }
  // Открыли другой лот без перезагрузки (похожие, крошки, поиск) — показываем его с самого начала. На телефоне одного scrollTo(0,0)
  // до подмены разметки мало: iOS игнорирует его во время инерции прокрутки, а страница нового лота короче — и человек оставался «внизу».
  // Поэтому повторяем сразу, после отрисовки и с небольшой задержкой, но не мешаем, если человек уже сам начал листать.
  let lastTouchAt = 0;
  window.addEventListener("touchstart", () => { lastTouchAt = Date.now(); }, {passive:true});
  function forceTop(){
    const go = () => { try{ window.scrollTo({top:0, left:0, behavior:"instant"}); }catch(e){ window.scrollTo(0, 0); } document.documentElement.scrollTop = 0; if(document.body) document.body.scrollTop = 0; };
    const startedAt = Date.now();
    go();
    requestAnimationFrame(go);
    [60, 180, 400, 800].forEach(ms => setTimeout(() => { if(lastTouchAt <= startedAt) go(); }, ms));
  }
  // ── Публикация лота в Telegram-канал (кнопка видна только админу) ──
  let tgDiag = null, tgChecked = false;
  async function checkTgAdmin(){
    if(tgChecked) { if(tgDiag) document.querySelectorAll(".tgPostBtnV1").forEach(b => b.hidden = false); return; }
    tgChecked = true;
    try{
      const r = await api("/api/auctions?action=tgdiag");   // 401 у не-админа → api() бросит → кнопка скрыта
      if(r && r.ok){
        tgDiag = r; document.querySelectorAll(".tgPostBtnV1").forEach(b => b.hidden = false);
        try{ localStorage.setItem("apexAdminV1", "1"); }catch(_){}
        // Ссылка «Лот дня» из Telegram менеджера (?post=1): сразу открываем окно публикации (один раз)
        try{
          if(/[?&]post=1(&|$)/.test(location.search) && state.selectedLot && !state._tgAutoOpened){ state._tgAutoOpened = true; openTgCompose(state.selectedLot); }
        }catch(_){}
      }
    }catch(_){ /* не админ — кнопки остаются скрытыми */ }
  }
  const TG_FUEL = {1:"Дизель", 2:"Электро", 3:"Гибрид", 4:"Бензин", 5:"Plug-in гибрид"};
  // 16.10.2026 (Федор: «нужно добавить мой телеграм и мой телефон») — контакты для прямой связи,
  // одной строкой в каждом шаблоне поста. Статичные (не из данных лота) — отдельные константы.
  const TG_PHONE = "068-832-032", TG_HANDLE = "@fedukusa";
  // 14.10.2026 (Федор: «нужна кнопка перевода на румынский, чтобы заливать и на русском, и на
  // румынском») — фразы, которых НЕТ больше нигде на сайте (значит их нет и в общем словаре
  // i18n-dict.js), собраны тут отдельно, как server/og-lot.js делает для превью-описаний. Слова,
  // которые УЖЕ переводятся на сайте («Текущая ставка», «Резерв продавца», «Продан», топливо,
  // «Пробег не указан» и т.п.) — не дублируем, берём через L(s, lang) из общего словаря ниже.
  const TG_L = {
    ru:{turnkeyHead:"Доставка - таможня - комиссия:", band:"Ориентир на аукционе:", linkLbl:"Смотреть и рассчитать на сайте:",
      delivery:"Доставка:", customs:"Таможенное оформление:", insurance:"Страховка: 1% от цены лота", fee:"Комиссия:",
      auctionDate:"Торги:", auctionTonight:"Торги сегодня ночью:", freshLot:"Свежий лот", hurry:"успеваем оформить заявку",
      belowMarket:"Ниже рынка примерно на", soldFor:"Продан за", sold:"Продан", lotWord:"лот", contact:"Связь с Федором:"},
    ro:{turnkeyHead:"Livrare - vamă - comision:", band:"Reper la licitație:", linkLbl:"Vezi și calculează pe site:",
      delivery:"Livrare:", customs:"Vămuire:", insurance:"Asigurare: 1% din prețul lotului", fee:"Comision:",
      auctionDate:"Licitație:", auctionTonight:"Licitație în noaptea asta:", freshLot:"Lot proaspăt", hurry:"reușim să depunem cererea",
      belowMarket:"Sub piață cu aproximativ", soldFor:"Vândut cu", sold:"Vândut", lotWord:"lot", contact:"Contact Fedor:"}
  };
  function tgL(key, lang){ const d = TG_L[lang] || TG_L.ru; return d[key] || TG_L.ru[key] || key; }
  // 03.10.2026 (Федор прислал живой пример поста Kia Sorento — «давай вот так описание сделаем»):
  // пробег ОТДЕЛЬНОЙ строкой, состояние+повреждение вместе (связанные факты), мотор/топливо/привод/
  // КПП вместе отдельной строкой — полностью «по одной характеристике в строке» (прошлая правка
  // этого же дня) оказалось мельче, чем нужно. tgSpecs отдаёт МАССИВ ГОТОВЫХ СТРОК (не отдельных
  // значений) — buildTgCaption просто кладёт их через \n, ничего больше не склеивая.
  // 14.10.2026 (Федор: «нужно чтоб был вин код») — отдельной строкой, во всех шаблонах сразу (specs
  // кладётся в каждый из 4 шаблонов поста).
  function tgSpecs(lot, lang){
    const lines = [];
    try{ const od = dbOdo(lot.odometerText || (Number(lot.odometer) ? Math.round(lot.odometer) + " mi" : ""), lang); if(od) lines.push(od); }catch(_){}
    const condDmg = [];
    try{ const ci = conditionInfo(lot.condition); if(ci && ci.label) condDmg.push(L(ci.label, lang)); }catch(_){ if(lot.condition) condDmg.push(lot.condition); }
    const dmg = lot.primaryDamage || lot.damage;
    if(dmg) condDmg.push(dmg);
    if(condDmg.length) lines.push(condDmg.join(" · "));
    if(lot.vin) lines.push(`VIN: ${lot.vin}`);
    return lines;
  }
  // 03.10.2026 (Федор: «Тип коробки писать не будем») — убрал КПП (Автомат/Механика) из строки.
  function tgDrive(lot, lang){
    const fk = L(TG_FUEL[lot.fuelKind] || lot.fuel || "", lang);
    const liters = String(lot.engine || "").match(/(\d[.,]\d)\s*l/i);
    const eng = liters ? liters[1].replace(",", ".") + "L" : "";
    return [eng, fk, lot.drive].filter(Boolean).join(" · ");
  }
  function tgLotUrl(lot){ try{ return location.origin + "/auctions/" + lotSlug(lot); }catch(_){ return location.href; } }
  function tgHashtags(lot){
    const slug = s => String(s || "").toLowerCase().replace(/[^a-zа-я0-9]+/gi, "");
    // Обязательные бренд-теги идут первыми на КАЖДОМ посте (просьба Федора 29.09.2026).
    const fixed = ["apexautoimport", "fedukusa"];
    const dyn = [slug(lot.make), slug((lot.model || "").split(" ")[0]), lot.auction ? slug(lot.auction) : "", TG_FUEL[lot.fuelKind] === "Plug-in гибрид" ? "plugin" : ""].filter(Boolean);
    return [...new Set([...fixed, ...dyn])].map(t => "#" + t).join(" ");
  }
  function tgSaleDate(lot, lang){ const d = lot.auctionDate ? new Date(lot.auctionDate) : null; return (d && !isNaN(d)) ? d.toLocaleDateString(lang === "ro" ? "ro-RO" : "ru-RU", {day:"numeric", month:"long"}) : ""; }
  // 03.10.2026 (Федор: «это Таймед аукцион, пиши торги сегодня ночью в ХХХ», затем живой пример Kia
  // Sorento — «Торги сегодня ночью: 4 октября»): Timed у IAAI закрывается В ТУ ЖЕ НОЧЬ (см. правило
  // в проекте), голая календарная дата («Торги: 4 октября») читается как «когда-то потом», хотя лот
  // играет сегодня вечером-ночью — дату саму НЕ убираем (часто уже следующее число из-за ночных часов,
  // и это та дата, что увидят, открыв пост утром), только добавляем «сегодня ночью» для обычных Timed.
  function tgDateLabel(lot, lang){
    const d = tgSaleDate(lot, lang);
    if(!d) return "";
    return lot.timed ? `${tgL("auctionTonight", lang)} ${d}` : `${tgL("auctionDate", lang)} ${d}`;
  }
  // 03.10.2026 (Федор: «доставка - таможня - комиссия итд, укажи эти расходы») — короткая раскладка
  // суммы «под ключ», чтобы цифра не выглядела взятой с потолка. calcLotTotal (тот же расчёт, что
  // и сама цифра турникея) у США и Канады отдаёт разные поля — своя логистика сводится в один пункт.
  // 03.10.2026 (Федор, зол на предыдущую версию):
  // 1) «откуда такая комиссия, когда она у меня 300дол» — «Комиссия» ДОЛЖНА быть company-сбор
  //    (companyFeeFor = фикс $300 для обычных лотов), а я туда же приплюсовывал paymentFee (1% —
  //    «комиссия на оплату») и exportDocs, отсюда $521 вместо $300.
  // 2) «почему нельзя написать что страховка 1% (если победная ставка неизвестна)» — insuranceFor
  //    и paymentFeeFor ОБЕ считаются как 1% от цены лота (calc-core.js), а цена лота на активных
  //    торгах — это наша ПРИКИДКА (ориентир/Buy Now), не факт. Вместо выдуманного доллара от
  //    прикидочной базы — показываем формулой (1%), это и точнее, и честнее.
  // 3) «зачем пишешь общую цену, если она ниже расписана» — убрал сумму из заголовка строки вовсе,
  //    только название + раскладка (доставка/таможня — у них dollar-сумма стабильна и НЕ зависит
  //    от того, насколько точна наша прикидка цены лота, в отличие от страховки/комиссии на оплату).
  function tgBreakdown(lot, basis, lang){
    try{
      const c = calcLotTotal(lot, {bid:basis, insurance:true});
      const logistics = c.canada
        ? (c.dispatch || 0) + (c.bankFee || 0) + (c.keeper || 0) + (c.ocean || 0) + (c.road || 0) + (c.canadaFee || 0)
        : (c.land || 0) + (c.sea || 0);
      const customs = (c.customsUsd || 0) + (c.brokerUsd || 0);
      const lines = [];
      if(logistics) lines.push(`${tgL("delivery", lang)} ${money(Math.round(logistics))}`);
      if(customs) lines.push(`${tgL("customs", lang)} ${money(customs)}`);
      lines.push(tgL("insurance", lang));
      // 03.10.2026 (Федор: «нам это в телеграме не нужно») — пометку про 1% при оплате в MDL убрал.
      lines.push(`${tgL("fee", lang)} ${money(c.service || 300)}`);
      return lines;
    }catch(_){ return []; }
  }
  // 4 шаблона поста. Возвращают HTML (parse_mode=HTML), данные экранированы. lang: "ru" (по умолчанию) | "ro".
  function buildTgCaption(lot, tpl, lang){
    lang = lang === "ro" ? "ro" : "ru";
    const e = escapeHtml;
    // 03.10.2026 (Федор: «ты также пропускаешь полное название авто») — год+марка+модель обрезали
    // комплектацию/трим («2025 Kia Sorento» вместо «2025 Kia Sorento Plug-In Hybrid SX Prestige»).
    // lotTitle() — тот же источник полного имени с версией из API, что на самой странице лота (H1).
    const title = lotTitle(lot) || [lot.year, lot.make, displayModel(lot.model)].filter(Boolean).join(" ");
    const specs = tgSpecs(lot, lang).map(e).join("\n"), drive = e(tgDrive(lot, lang));
    const isCaLot = !!findCanadaLocation(lot);
    const money1 = v => isCaLot ? moneyCad(v) : money(v);
    const bid = Number(lot.currentBid) || 0, bn = Number(lot.buyNow) || 0;
    const sold = Number(lot.statusId) === 6;
    // 03.10.2026 (Федор, Audi Q6 e-tron IAAI 45450047: ставка $18 100, а пост писал «Рынок (ориентир):
    // $5 900–$10 800» — вилка для СОВСЕМ другого состояния/выборки, рынок её давно опроверг). Тот же
    // contradicted, что на странице лота уже прячет/помечает вилку (см. loadStats) — раньше сюда не
    // доезжал, пост уходил с заведомо неверной, самим рынком отменённой цифрой.
    const band = state.lotBand && state.lotBand.hi && !state.lotBandContradicted ? state.lotBand : null;
    // «Под ключ» считаем от рыночного ориентира (середина вилки), а не от текущей
    // ставки: ставка ранняя/заниженная, реально лот уйдёт по рынку (просьба Федора 29.09.2026).
    // 03.10.2026 (Федор: «не логично писать под ключ до Кишинёва от текущей цены») — фолбэк «|| bid»
    // нарушал именно этот принцип: без вилки (нет данных / рынок её опроверг) тихо считал «под ключ»
    // от той же ранней/заниженной ставки, от которой явно просили не считать. Buy Now — фиксированная
    // цена (не растущая ставка), от неё считать можно; без вилки и без Buy Now строку просто не пишем.
    const marketMid = band ? Math.round((Number(band.lo) + Number(band.hi)) / 2) : 0;
    const turnkeyBasis = sold ? (Number(lot.finalBid) || bid) : (marketMid || bn);
    // Полная цена под ключ (лот+сборы+доставка+таможня+...) — используется ТОЛЬКО для сравнения
    // с рынком в шаблоне «Выгодная сделка» (eco ниже), в саму строку поста больше не идёт как есть.
    const turnkey = (function(){ try{ return Math.round(Number(turnkeyFor(lot, turnkeyBasis)) || 0); }catch(_){ return 0; } })();
    const url = tgLotUrl(lot) + "?utm_source=telegram&utm_medium=channel&utm_campaign=lot_post", tags = tgHashtags(lot);   // метка — чтобы аналитика видела заявки из поста
    // 07.10.2026: «Продан за …» единственная строка здесь шла через money() вместо money1() — у канадских
    // лотов finalBid сырой в CAD, пост в Telegram показывал «$36 250» вместо «36 250 CAD ≈ $26 573» (≈35% завышение).
    const priceLine = sold ? `✅ <b>${lot.finalBid ? tgL("soldFor", lang) + " " + money1(lot.finalBid) : tgL("sold", lang)}</b>`
      : (bn && !bid) ? `💰 <b>Buy Now: ${money1(bn)}</b>`
      : `💰 <b>${L("Текущая ставка", lang)}: ${money1(bid || bn)}</b>${bn && bid ? ` · Buy Now ${money1(bn)}` : ""}`;
    // 03.10.2026 (Федор, живой пример Kia Sorento): резерв продавца — отдельной строкой сразу под
    // ставкой, видно без захода на сайт, важно для решения «имеет ли смысл участвовать».
    const reserveLine = (!sold && Number(lot.sellerReserve) > 0) ? `📊 ${L("Резерв продавца", lang)}: <b>${money1(lot.sellerReserve)}</b>` : "";
    // 03.10.2026 (Федор: «рынок ориентир люди думаю что это в молдове рыночная») — слово «Рынок»
    // читается как розничная цена в Молдове. Это ориентир цены самого лота НА АУКЦИОНЕ в США (цена
    // под ключ в Кишинёве — отдельная строка ниже, её и так не спутать).
    const bandLine = band ? `📊 ${tgL("band", lang)} <b>${money(band.lo)}–${money(band.hi)}</b>` : "";
    // 03.10.2026 (Федор: «не пиши слово под ключ, пиши "Доставка - таможня - комиссия"», затем:
    // «зачем в доставку-таможню пишешь сборы и стоимость лота?!», затем: «зачем пишешь общую цену,
    // если она ниже расписана!») — только заголовок-подпись БЕЗ суммы (страховка/комиссия на оплату
    // внизу — формулой в процентах, не долларом: вместе их в одну цифру уже не сложить осмысленно).
    const breakdownLines = tgBreakdown(lot, turnkeyBasis, lang);
    const turnkeyHead = breakdownLines.length ? `🚗 <b>${tgL("turnkeyHead", lang)}</b>` : "";
    const turnkeyBreakdown = breakdownLines.map(x => `   – ${e(x)}`).join("\n");
    // «Коротко» — без раскладки (сама суть шаблона), везде ещё — полная расшифровка под итогом.
    const turnkeyLine = [turnkeyHead, turnkeyBreakdown].filter(Boolean).join("\n");
    const dateLabel = tgDateLabel(lot, lang);
    const dateLine = (!sold && dateLabel) ? `⏰ ${e(dateLabel)}` : "";
    // 14.10.2026 (Федор: «ссылку когда пересылаешь, становится неактивной и получается просто текст»):
    // Telegram-клиент, при копировании (не официальной пересылке) текста с HTML-ссылкой <a href>,
    // копирует только видимую подпись «Смотреть и рассчитать на сайте» — реальный URL в href при
    // копировании/форварде в другое приложение теряется безвозвратно. Вместо подписи-ссылки — САМ
    // URL виден в тексте поста: Telegram сам подсвечивает голый URL кликабельным (без HTML-тега),
    // а скопированный текст содержит настоящий адрес, а не мёртвую надпись.
    const link = `🔗 ${tgL("linkLbl", lang)}\n${e(url)}`;
    // 16.10.2026 (Федор: «нужно добавить мой телеграм и мой телефон») — прямая связь, той же строкой
    // во всех 4 шаблонах (как VIN в specs выше). @fedukusa Telegram сам подсвечивает кликабельным,
    // как и голый URL ссылки — по той же причине HTML-тегом НЕ оборачиваем.
    const contact = `📞 ${tgL("contact", lang)} ${e(TG_PHONE)} · ${e(TG_HANDLE)}`;
    const L1 = `🔥 <b>${e(title)}</b>`;
    if(tpl === "deal"){
      const eco = (band && turnkey && band.lo > turnkey) ? `\n📉 ${tgL("belowMarket", lang)} ${money(band.lo - turnkey)}` : "";
      return [L1, specs, drive, "", priceLine, reserveLine, turnkeyLine, bandLine + eco, "", link, contact, "", tags].filter(x => x !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    if(tpl === "urgent"){
      const head = dateLabel ? `⏰ <b>${e(dateLabel)}</b> — ${tgL("hurry", lang)}` : `🔥 <b>${tgL("freshLot", lang)}</b>`;
      return [head, "", L1, specs, "", priceLine, reserveLine, bandLine, turnkeyLine, "", link, contact, "", tags].join("\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    if(tpl === "short"){
      // Без цельной цифры «под ключ» (см. выше) короткому шаблону показывать нечего — сама
      // раскладка многострочная и для «Коротко» не подходит; оставляем только ставку и ссылку.
      return [L1, specs, priceLine, "", link, contact, tags].filter(Boolean).join("\n").trim();
    }
    // "auction" — классика
    return [L1, specs, drive, "", priceLine, reserveLine, bandLine, turnkeyLine, dateLine, lot.location ? `📍 ${e(titleCaseLoc(lot.location))}` : "", lot.auction ? `🏷 ${e(String(lot.auction).toUpperCase())}${lot.lot ? " · " + tgL("lotWord", lang) + " " + e(lot.lot) : ""}` : "", "", link, contact, "", tags].filter(x => x !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  // Для Telegram берём МАКСИМАЛЬНОЕ разрешение фото (Telegram сам ужмёт по своим правилам):
  // Copart _thb/_ful → _hrs (1280×960), IAAI resizer → width=1280&height=960.
  function tgImg(url){
    let u = String(url || "");
    if(/cs\.copart\.com\/.*_(thb|ful|hrs)\.jpg/i.test(u)) return u.replace(/_(thb|ful)\.jpg/i, "_hrs.jpg");
    if(/vis\.iaai\.com\/resizer/i.test(u)) return u.replace(/width=\d+/i, "width=1280").replace(/height=\d+/i, "height=960");
    return u;
  }
  function tgPhotoSet(lot, mode){
    const card = location.origin + "/og/lot/" + encodeURIComponent(lot.id);
    const real = (Array.isArray(lot.images) && lot.images.length ? lot.images : (lot.image ? [lot.image] : [])).filter(Boolean).map(tgImg);
    if(mode === "real") return real.slice(0, 10);
    if(mode === "both") return [card, ...real.slice(0, 9)];
    return [card];
  }
  function openTgCompose(lot){
    if(!lot) return;
    let modal = document.getElementById("tgComposeV1");
    if(!modal){
      modal = document.createElement("div");
      modal.id = "tgComposeV1";
      modal.className = "tgComposeV1";
      modal.innerHTML = `<div class="tgBoxV1">
        <button type="button" class="tgCloseV1" data-tg-close aria-label="Закрыть">✕</button>
        <h3>Пост в Telegram-канал</h3>
        <div class="tgWarnV1" id="tgWarnV1" hidden></div>
        <div class="tgRowLblV1">Шаблон</div>
        <div class="tgTplV1" id="tgTplV1">
          <button type="button" class="tgChipV1 is-on" data-tpl="auction">Аукцион</button>
          <button type="button" class="tgChipV1" data-tpl="deal">Выгодная сделка</button>
          <button type="button" class="tgChipV1" data-tpl="urgent">Срочно</button>
          <button type="button" class="tgChipV1" data-tpl="short">Коротко</button>
        </div>
        <div class="tgRowLblV1">Язык</div>
        <div class="tgTplV1" id="tgLangV1">
          <button type="button" class="tgChipV1 is-on" data-lang="ru">RU</button>
          <button type="button" class="tgChipV1" data-lang="ro">RO</button>
        </div>
        <div class="tgRowLblV1">Фото</div>
        <div class="tgPhotoOptV1">
          <label><input type="radio" name="tgPhotos" value="card" checked> Брендовая карточка</label>
          <label><input type="radio" name="tgPhotos" value="real"> Реальные фото с аукциона</label>
          <label><input type="radio" name="tgPhotos" value="both"> Карточка + фото</label>
        </div>
        <div class="tgRowLblV1">Текст (можно править)</div>
        <textarea id="tgCapV1" class="tgCapV1" rows="12"></textarea>
        <div class="tgActionsV1">
          <button type="button" class="tgPubV1" id="tgPubV1">Опубликовать в канал</button>
        </div>
        <div class="tgResV1" id="tgResV1"></div>
      </div>`;
      document.body.appendChild(modal);
      modal.addEventListener("click", ev => { if(ev.target === modal || ev.target.closest("[data-tg-close]")) modal.hidden = true; });
      // 14.10.2026: язык поста — независим от шаблона, оба влияют на один и тот же regen. RO-словарь
      // (250 КБ) на RU-версии сайта обычно ещё не грузился (ensureDict грузит его только при смене
      // языка САЙТА) — ждём его явно перед первой генерацией RO-текста, не раньше.
      const regenCap = () => {
        const tpl = modal.querySelector("#tgTplV1 .is-on")?.dataset?.tpl || "auction";
        modal.querySelector("#tgCapV1").value = buildTgCaption(modal._lot, tpl, modal._lang || "ru");
      };
      modal.querySelector("#tgTplV1").addEventListener("click", ev => {
        const chip = ev.target.closest("[data-tpl]"); if(!chip) return;
        modal.querySelectorAll("#tgTplV1 .tgChipV1").forEach(c => c.classList.toggle("is-on", c === chip));
        regenCap();
      });
      modal.querySelector("#tgLangV1").addEventListener("click", ev => {
        const chip = ev.target.closest("[data-lang]"); if(!chip) return;
        modal.querySelectorAll("#tgLangV1 .tgChipV1").forEach(c => c.classList.toggle("is-on", c === chip));
        modal._lang = chip.dataset.lang;
        if(modal._lang === "ro" && typeof window.__apexEnsureDict === "function"){
          chip.disabled = true;
          window.__apexEnsureDict(() => { chip.disabled = false; if(modal._lang === "ro") regenCap(); });
        }else regenCap();
      });
      modal.querySelector("#tgPubV1").addEventListener("click", () => tgPublish(modal));
      modal._regenCap = regenCap;
    }
    modal._lot = lot;
    modal._lang = "ru";
    modal.querySelectorAll("#tgTplV1 .tgChipV1").forEach((c, i) => c.classList.toggle("is-on", i === 0));
    modal.querySelectorAll("#tgLangV1 .tgChipV1").forEach(c => c.classList.toggle("is-on", c.dataset.lang === "ru"));
    const warn = modal.querySelector("#tgWarnV1");
    if(tgDiag && !tgDiag.configured){ warn.hidden = false; warn.textContent = "Постинг не настроен: добавьте POST_BOT_TOKEN и POST_CHANNEL_ID в переменные окружения Vercel."; }
    else if(tgDiag && tgDiag.configured && tgDiag.canPost === false){ warn.hidden = false; warn.textContent = "Бот не может писать в канал: " + (tgDiag.channelError || tgDiag.botError || "проверьте, что бот — админ канала с правом публикации."); }
    else warn.hidden = true;
    modal.querySelector("#tgResV1").textContent = "";
    modal.querySelector("#tgCapV1").value = buildTgCaption(lot, "auction", "ru");
    modal.hidden = false;
  }
  async function tgPublish(modal){
    const lot = modal._lot; if(!lot) return;
    const btn = modal.querySelector("#tgPubV1"), res = modal.querySelector("#tgResV1");
    const mode = (modal.querySelector('input[name="tgPhotos"]:checked') || {}).value || "card";
    const caption = modal.querySelector("#tgCapV1").value;
    btn.disabled = true; res.className = "tgResV1"; res.textContent = "Публикуем…";
    try{
      const r = await api("/api/auctions?action=tgpost", {method:"POST", body:{caption, photos:tgPhotoSet(lot, mode)}});
      res.className = "tgResV1 is-ok";
      res.innerHTML = r.link ? `Опубликовано ✓ <a href="${escapeHtml(r.link)}" target="_blank" rel="noopener">открыть пост</a>` : "Опубликовано ✓";
      setTimeout(() => { modal.hidden = true; }, 2600);
    }catch(error){
      res.className = "tgResV1 is-err";
      res.textContent = "Не удалось: " + String((error && error.message) || error);
    }finally{ btn.disabled = false; }
  }
  document.addEventListener("click", ev => {
    const b = ev.target.closest("[data-tg-post]");
    if(b){ ev.preventDefault(); openTgCompose(state.selectedLot); }
  });

  // ── Подборка клиенту: админ отправляет лот в личный кабинет выбранного клиента (кнопка «Клиенту») ──
  let pickAdmin = false, pickChecked = false, pickClients = null;
  async function checkPickAdmin(){
    if(pickChecked){ if(pickAdmin) document.querySelectorAll(".pickBtnV1").forEach(b => b.hidden = false); return; }
    pickChecked = true;
    try{ const r = await api("/api/clients?ping=1"); if(r && r.ok){ pickAdmin = true; document.querySelectorAll(".pickBtnV1").forEach(b => b.hidden = false); } }catch(_){ /* не админ */ }
  }
  function openPickModal(lot){
    if(!lot) return;
    let modal = document.getElementById("pickClientV1");
    if(!modal){
      modal = document.createElement("div");
      modal.id = "pickClientV1"; modal.className = "tgComposeV1";
      modal.innerHTML = `<div class="tgBoxV1">
        <button type="button" class="tgCloseV1" data-pick-close aria-label="Закрыть">✕</button>
        <h3>Подборка клиенту</h3>
        <div class="tgRowLblV1" id="pickLotV1"></div>
        <input type="search" class="pickSearchV1" id="pickSearchV1" placeholder="Найти клиента: имя, телефон, город" autocomplete="off">
        <div class="pickListV1" id="pickListV1"></div>
        <div class="tgRowLblV1">Комментарий клиенту (необязательно)</div>
        <textarea id="pickNoteV1" class="tgCapV1" rows="3" maxlength="600" placeholder="Например: подходит по бюджету, ставка до 9 000 $"></textarea>
        <div class="tgActionsV1"><button type="button" class="tgPubV1" id="pickSendV1">Отправить в кабинет</button></div>
        <div class="tgResV1" id="pickResV1"></div>
      </div>`;
      document.body.appendChild(modal);
      modal.addEventListener("click", ev => { if(ev.target === modal || ev.target.closest("[data-pick-close]")) modal.hidden = true; });
      modal.querySelector("#pickSearchV1").addEventListener("input", () => renderPickList(modal));
      modal.querySelector("#pickListV1").addEventListener("click", ev => {
        const row = ev.target.closest("[data-chat]"); if(!row) return;
        modal._chat = row.dataset.chat; renderPickList(modal);
      });
      modal.querySelector("#pickSendV1").addEventListener("click", async () => {
        const res = modal.querySelector("#pickResV1"), btn = modal.querySelector("#pickSendV1");
        if(!modal._chat){ res.className = "tgResV1 is-err"; res.textContent = "Выберите клиента"; return; }
        btn.disabled = true; res.className = "tgResV1"; res.textContent = "Отправляем…";
        try{
          const r = await api("/api/clients", {method:"POST", body:{action:"pick", chat:modal._chat, ids:[modal._lot.id], note:modal.querySelector("#pickNoteV1").value}});
          res.className = "tgResV1 is-ok";
          res.textContent = r.notified ? "Добавлено в кабинет ✓ Клиенту ушло сообщение в Telegram" : "Добавлено в кабинет ✓ (сообщение в Telegram не доставлено)";
          modal.querySelector("#pickNoteV1").value = "";
          setTimeout(() => { modal.hidden = true; }, 2200);
        }catch(error){
          res.className = "tgResV1 is-err"; res.textContent = "Не удалось: " + String((error && error.message) || error);
        }finally{ btn.disabled = false; }
      });
    }
    modal._lot = lot; modal._chat = modal._chat || "";
    modal.querySelector("#pickLotV1").textContent = [lot.year, lot.make, lot.model].filter(Boolean).join(" ") + " · " + lot.id;
    modal.querySelector("#pickResV1").textContent = ""; modal.querySelector("#pickResV1").className = "tgResV1";
    modal.hidden = false;
    const list = modal.querySelector("#pickListV1");
    if(pickClients) return renderPickList(modal);
    list.innerHTML = `<p class="pickEmptyV1">Загрузка клиентов…</p>`;
    api("/api/clients").then(r => { pickClients = r.items || []; renderPickList(modal); }).catch(e => { list.innerHTML = `<p class="pickEmptyV1">${escapeHtml(String(e.message || e))}</p>`; });
  }
  function renderPickList(modal){
    const list = modal.querySelector("#pickListV1"), qv = modal.querySelector("#pickSearchV1").value.trim().toLowerCase();
    const items = (pickClients || []).filter(c => !qv || [c.name, c.phone, c.city].join(" ").toLowerCase().includes(qv));
    list.innerHTML = items.length ? items.slice(0, 60).map(c => `<div class="pickRowV1${modal._chat === c.chat ? " is-on" : ""}" data-chat="${escapeHtml(c.chat)}"><i class="pickDotV1${c.online ? " on" : ""}"></i><b>${escapeHtml(c.name || "Без имени")}</b><span>${escapeHtml([c.phone, c.city].filter(Boolean).join(" · "))}</span></div>`).join("")
      : `<p class="pickEmptyV1">Клиентов с подключённым Telegram пока нет.</p>`;
  }
  document.addEventListener("click", ev => {
    const b = ev.target.closest("[data-pick-lot]");
    if(b){ ev.preventDefault(); openPickModal(state.selectedLot); }
  });

  // 28.09.2026: renderDetail собирает составные строки (Продавец/Пробег/Двигатель и привод/Локация —
  // join(" · ") из кусков, переведённых через L() ПРИ СБОРКЕ) — если это самый первый, самый быстрый
  // рендер страницы лота (SSR-лот из #ssrLotV1, синхронно, без сетевого запроса) и словарь RO/EN (250 КБ)
  // ещё не успел догрузиться, эти куски остаются русскими НАВСЕГДА: общий MutationObserver-переводчик
  // (i18n.js) чинит потом только ОДИНОЧНЫЕ узлы текста, целиком совпадающие с ключом словаря — склеенную
  // через " · " фразу так не найти. Зовём обычный renderDetail сразу (быстрый первый показ), а следом —
  // ещё раз тем же лотом, когда словарь точно готов (для ru или уже загруженного словаря коллбек прилетает
  // немедленно, лишней перерисовки не будет заметно).
  function renderDetailI18nSafe(lot, opts){
    renderDetail(lot, opts);
    if(window.APEX_LANG !== "ru" && typeof window.__apexEnsureDict === "function"){
      window.__apexEnsureDict(() => { if(state.selectedLot === lot) renderDetail(lot, opts); });
    }
  }
  // ---- Карта повреждений (26.11.2026): вид сверху, зоны подсвечены по полям «основное / вторичное повреждение» ----
  // Уровни: 2 — само повреждение, 1 — соседняя зона (может быть задета). Карта показывается, только если есть пространственная зона.
  const DMG_ZONES = [
    [/left front|front left/, {FL:2, F:1, L:1}],
    [/right front|front right/, {FR:2, F:1, R:1}],
    [/left rear|rear left/, {RL:2, B:1, L:1}],
    [/right rear|rear right/, {RR:2, B:1, R:1}],
    [/front end|^front$/, {F:2, FL:2, FR:2}],
    [/rear end|^rear$/, {B:2, RL:2, RR:2}],
    [/left side|^left$/, {L:2, FL:1, RL:1}],
    [/right side|^right$/, {R:2, FR:1, RR:1}],
    [/^side$/, {L:1, R:1}],
    [/top|roof/, {T:2}],
    [/hail|град/, {T:2, F:1, B:1}],
    [/rollover|переворот/, {T:2, L:1, R:1}],
    [/all over|total burn/, {F:2, FL:2, FR:2, L:2, R:2, T:2, RL:2, RR:2, B:2}],
    [/vandal/, {F:1, FL:1, FR:1, L:1, R:1, T:1, RL:1, RR:1, B:1}]
  ];

  function dmgZonesOf(raw, weaken){
    const out = {};
    String(raw || "").toLowerCase().split(/\s*[\/,&;]\s*|\s+and\s+/).map(x => x.replace(/[_-]+/g, " ").trim()).filter(Boolean).forEach(part => {
      for(const [re, zones] of DMG_ZONES){
        if(!re.test(part)) continue;
        for(const k in zones){ const lv = weaken ? Math.max(1, zones[k] - 1) : zones[k]; out[k] = Math.max(out[k] || 0, lv); }
        break;
      }
    });
    return out;
  }
  // Главная зона основного повреждения (для камеры и подписи в 3D): первая зона с уровнем 2 из ПЕРВОГО сработавшего правила.
  function dmgMainZone(raw){
    const parts = String(raw || "").toLowerCase().split(/\s*[\/,&;]\s*|\s+and\s+/).map(x => x.replace(/[_-]+/g, " ").trim()).filter(Boolean);
    for(const part of parts){
      for(const [re, zones] of DMG_ZONES){
        if(!re.test(part)) continue;
        const k = Object.keys(zones).find(z => zones[z] >= 2);
        if(k) return k;
        break;
      }
    }
    return "";
  }
  const DMG_ZONE_NAMES = {F:"Спереди", FL:"Слева спереди", FR:"Справа спереди", L:"Слева", R:"Справа", T:"Крыша", RL:"Слева сзади", B:"Сзади", RR:"Справа сзади"};
  function damageMapHtml(lot){
    const dmgParts = String(lot.damage || "").split("/").map(x => x.trim()).filter(Boolean);
    const d1 = lot.primaryDamage || dmgParts[0] || "", d2 = lot.secondaryDamage || dmgParts[1] || "";
    if(!d1) return "";
    const z1 = dmgZonesOf(d1, false), z2 = dmgZonesOf(d2, true);
    const zones = Object.assign({}, z2);
    for(const k in z1) zones[k] = Math.max(zones[k] || 0, z1[k]);
    if(!Object.keys(zones).length) return "";
    const main = dmgMainZone(d1) || Object.keys(z1).find(k => z1[k] >= 2) || "";
    const names = {}; for(const k in DMG_ZONE_NAMES) names[k] = L(DMG_ZONE_NAMES[k]);
    // 2D-схема сверху — запасной вариант (нет WebGL/библиотека не загрузилась) и заглушка до первого кадра 3D
    const R = {F:[52,8,36,76], FL:[28,8,24,76], FR:[88,8,24,76], L:[28,84,24,106], T:[52,84,36,106], R:[88,84,24,106], RL:[28,190,24,64], B:[52,190,36,64], RR:[88,190,24,64]};
    const rects = Object.keys(R).map(k => { const r = R[k], lv = zones[k] || 0; return `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" class="dmgZ${lv}"/>`; }).join("");
    const body = "M46 16 Q70 6 94 16 Q108 28 110 60 L112 200 Q110 238 94 246 Q70 256 46 246 Q30 238 28 200 L30 60 Q32 28 46 16 Z";
    const wheels = [[20,44],[110,44],[20,176],[110,176]].map(w => `<rect x="${w[0]}" y="${w[1]}" width="10" height="34" rx="4" class="dmgWheel"/>`).join("");
    const flat = `<svg viewBox="0 0 140 262" role="img" aria-label="${escapeHtml(L("Вид сверху"))}">
          <defs><clipPath id="dmgClipV1"><path d="${body}"/></clipPath></defs>
          ${wheels}
          <g clip-path="url(#dmgClipV1)">${rects}</g>
          <path d="${body}" class="dmgBody"/>
          <path d="M42 80 Q70 70 98 80 L94 104 Q70 98 46 104 Z" class="dmgGlass"/>
          <path d="M46 168 Q70 174 94 168 L98 190 Q70 198 42 190 Z" class="dmgGlass"/>
          <text x="70" y="38" class="dmgTxt">${escapeHtml(L("Перед"))}</text>
          <text x="70" y="236" class="dmgTxt">${escapeHtml(L("Зад"))}</text>
        </svg>`;
    const legend = [d1 && `<li><i class="dmgDot2"></i><span>${escapeHtml(L("Основное повреждение"))}<b>${escapeHtml(ruDamage(d1))}</b></span></li>`, d2 && `<li><i class="dmgDot1"></i><span>${escapeHtml(L("Вторичное повреждение"))}<b>${escapeHtml(ruDamage(d2))}</b></span></li>`].filter(Boolean).join("");
    const chips = Object.keys(zones).sort((a, b) => zones[b] - zones[a]).map(k => `<span class="dmgChipV1 lv${zones[k]}"><i></i>${escapeHtml(names[k] || k)}</span>`).join("");
    const attr = s => escapeHtml(JSON.stringify(s));
    const art = typeof window.apexDamageArt === "function"
      ? window.apexDamageArt(zones, main, names, {front:L("Перед"), rear:L("Зад"), aria:L("Вид сверху")})
      : flat;
    return `<section class="dSec dmgMapV1" aria-label="${escapeHtml(L("Карта повреждений"))}">
      <div class="dSecHead dmgHeadV1"><span>${L("Карта повреждений")}</span></div>
      <div class="dmgMapBodyV1">
        <div class="dmgArtStageV1">${art}</div>
        <div class="dmg3dSideV1">
          <ul class="dmgLegendV1">${legend}</ul>
          <div class="dmgZonesV1"><div class="dmgZonesTtlV1">${escapeHtml(L("Затронутые зоны"))}</div><div class="dmgChipsV1">${chips}</div></div>
          <p class="dmgNoteV1">${L("Подсветка показывает зоны по данным площадки. Красным — основной удар, жёлтым — вторичный или соседние зоны.")}</p>
        </div>
      </div>
    </section>`;
  }

  function renderDetail(lot, opts){
    scheduleVinRetry(lot, 1);
    // 27.11.2026: лот из базы (SSR/при нагрузке на API) хранит только 4 фото — дотягиваем полный набор ОДНИМ лёгким запросом
    // (light=1: один /search-lot, кэш 30 мин) и перерисовываем страницу один раз.
    try{
      if(lot && lot.auction && lot.lot && !lot._photosTopped && (lot.images || []).length <= 6){
        lot._photosTopped = true;
        api(`/api/auctions?action=detail&auction=${encodeURIComponent(lot.auction)}&lot=${encodeURIComponent(lot.lot)}&light=1`).then(p => {
          const im = p && p.lot && Array.isArray(p.lot.images) ? p.lot.images.filter(Boolean) : [];
          const cur = state.selectedLot;
          if(im.length > (lot.images || []).length && cur && String(cur.lot) === String(lot.lot)){
            lot.images = im; if(p.lot.photoCount) lot.photoCount = p.lot.photoCount;
            const y = window.scrollY; renderDetail(lot, opts); window.scrollTo(0, y);
          }
        }).catch(() => {});
      }
    }catch(e){}
    // Личный кабинет: «недавно смотрели» (один раз на лот, когда уже известно название)
    try{
      const rk = lot && lot.id && lot.title ? lot.id : "";
      if(rk && state._recentSeen !== rk && window.apexCab){ state._recentSeen = rk; window.apexCab.recentPush(lot); }
    }catch(e){}
    state.lotBand = null;   // вилка пересчитается в loadStats для этого лота (для поста в Telegram)
    state.lotBandContradicted = false;
    _caLotFlag = !!findCanadaLocation(lot);
    // Keep the address bar shareable: VIN/lot search renders the detail in place,
    // so push the canonical /auctions/<auction>-<lot> URL if we're not on it yet.
    try{
      if(lot && lot.auction && lot.lot && !isVinPageV1()){
        const href = detailHref(lot);
        // тот же лот, отличается только «хвост» ссылки (название/VIN) — заменяем адрес, а не плодим записи в истории
        const sameLot = decodeURIComponent(location.pathname).startsWith(`/auctions/${lot.auction}-${lot.lot}`);
        if(location.pathname !== href){
          // 26.10.2026 (Федор: «кнопка назад иногда не работает»): холодный заход по ссылке
          // /auctions?q=<лот> (Telegram, сохранённые ссылки) сразу открывает карточку лота и
          // пушит канонический адрес НОВОЙ записью — за ней в истории остаётся «ловушка»
          // /auctions?q=…, которая при возврате назад перезагружается и САМА тут же снова
          // редиректит на тот же лот (см. initAuctions). Назад выглядело нерабочим — по факту
          // сразу шёл вперёд обратно. Для такого холодного захода адрес ЗАМЕНЯЕМ (без лишней
          // записи), а не пушим — ловушку ставить не из чего.
          if(sameLot || (opts && opts.replaceUrl)) history.replaceState(history.state, "", withLang(href));
          else{ history.pushState({apexLot:1, d:((history.state && history.state.d) || 0) + 1}, "", withLang(href)); forceTop(); }
        }
      }
    }catch(e){}
    const images = lot.images?.length ? lot.images : [lot.image].filter(Boolean);
    const title = lotTitle(lot);
    const dmgParts = String(lot.damage || "").split("/").map(s => s.trim()).filter(Boolean);
    const primaryDmg = lot.primaryDamage || dmgParts[0] || "";
    const secondaryDmg = lot.secondaryDamage || dmgParts[1] || "";
    // Тип топлива — сразу в спек-строке, чтобы бензин/дизель/гибрид был виден без скролла
    const fuelRu = fuelKindRu(lot) ? L(fuelKindRu(lot)) : lot.fuel ? L(ruEnum(RU_FUEL, lot.fuel)) : "";   // в составной строке «2.0 · Бензин · AWD» словарь i18n не сработает сам
    const driveLine = [cleanEngine(lot.engine), fuelRu, upAbbr(lot.drive), cleanTrans(lot.transmission)].filter(Boolean).join(" · ");
    const specLine  = [cleanEngine(lot.engine), Number(lot.horsePower) > 0 ? `${lot.horsePower} ${L("л.с.")}` : "", fuelRu, upAbbr(lot.drive), cleanTrans(lot.transmission)].filter(Boolean).join(" • ");
    // «Отчёт истории VIN» — раньше уводил в гугл-поиск по VIN (тупик, никак не связан с нами).
    // 07.10.2026, Федор: сделать так, чтобы люди писали ему в Telegram — диплинк с предзаполненным
    // сообщением (тот же приём, что у «Отправить заявку» на главной, index.html).
    const vinReport = lot.vin ? `https://t.me/fedukusa?text=${encodeURIComponent(`${L("Здравствуйте! Хочу получить отчёт истории VIN.")}\n\n${L("Автомобиль")}: ${title}\nVIN: ${lot.vin}\n${L("Лот")}: ${String(lot.auction || "").toUpperCase()} ${lot.lot || ""}\n\n${L("Ссылка")}: ${tgLotUrl(lot)}`)}` : "";
    // History summary for Главное section
    // Запись текущих торгов (h.current) — не история: впервые выставленная
    // машина не должна выглядеть как «продавалась ранее»
    // «Ранее» = записи ДРУГИХ лотов по этому VIN. Запись текущего номера (в т.ч. его продажа) — это
    // эти торги, а не история. Продан один раз под текущим номером → «Единственная продажа».
    const curLotNo = String(lot.lot || ""), curDay = String(lot.auctionDate || "").slice(0, 10);
    const pastHistory = foldSameLotSale((Array.isArray(lot.priceHistory) ? lot.priceHistory : []), lot).filter(h => !isCurrentRound(h, lot));
    const histCount = pastHistory.length;
    const pastSold = pastHistory.filter(h => { const s = String(h.status || "").toLowerCase(); return s.includes("sold") && !s.includes("not") && !isSameLotEntry(h, lot); });
    // Единый блок «Прошлые торги» (Федор 16.12.2026: «дубли по блокам»): только перекупская машина — менялся номер лота, продавец не страховая.
    // Тогда красная плашка «выставлена снова» и «История продаж» в колонке уступают место одному красному блоку наверху; предупреждение «продан ранее» на фото остаётся (Федор 16.12.2026).
    const showPastBlock = !sellerIsInsurance(lot) && pastHistory.some(h => h.lot && String(h.lot) !== curLotNo);
    const fmtHd = d => { const t = Date.parse(d); return Number.isFinite(t) ? new Date(t).toLocaleDateString(window.APEX_LANG === "ro" ? "ro-RO" : window.APEX_LANG === "en" ? "en-GB" : "ru-RU", {day:"numeric", month:"short", year:"numeric"}) : ""; };
    const curMs = Date.parse(lot.auctionDate || "");
    const soldEarlier = pastSold.filter(h => !Number.isFinite(curMs) || Date.parse(h.date) < curMs);
    const soldTotal = pastSold.length + (lotSaleState(lot).isSold ? 1 : 0);
    const histStr = histCount === 0
      ? (lot.vinChecked === false ? L("История по VIN временно недоступна") : lotSaleState(lot).isSold ? L("Единственная продажа") : L("Ранее не продавалась"))
      : pastSold.length ? `${histCount} ${recordsWord(histCount)} • ${L(soldEarlier.length ? "Был продан ранее!" : "Продан снова позже!")}${soldTotal >= 2 ? ` • ${L("Продаж по VIN")}: ${soldTotal}` : ""}${sellerIsInsurance(lot) ? "" : ` • ${L("Перекуп")}`}`
      : `${L("Выставлялась ранее")}: ${histCount} ${recordsWord(histCount)}${pastHistory.some(h => /sold/i.test(String(h.status || "")) && !/not/i.test(String(h.status || ""))) ? "" : `, ${L("не продана")}`}`;   // 17.12.2026: раунд этого же лота помечен «продан» — не пишем «не продана» рядом с ним
    // Перекуп (те же правила, что метка в карточке): была продажа ИЛИ менялся номер лота — и продавец не
    // страховая. Просто много повторов ТОГО ЖЕ номера (не продан) — не перекуп, машину не покупают
    // (Федор 29.09.2026). Блок «Apex рекомендует» такому лоту не показываем.
    const isResaleLot = !sellerIsInsurance(lot) && (pastSold.length > 0 || pastHistory.some(h => h.lot && String(h.lot) !== curLotNo));
    // Seller type detection — как у DreamBid: галочка в слоте иконки + обычный
    // текст «Страховая · Имя», без цветных плашек внутри таблицы.
    // Первичен seller_type из API (mapfre и др. по имени не распознать).
    const sellerTypeRaw = String(lot.sellerType || "").toLowerCase();
    const isIns = (/insurance/.test(sellerTypeRaw) && !/non.?insurance/.test(sellerTypeRaw))
      || /insurance|state farm|allstate|progressive|geico|nationwide|farmers|usaa|liberty mutual|statefarm|mapfre/i.test(String(lot.seller || ""));
    const isFleet = isFleetName(lot.seller);
    const sellerTypeLabel = L(isRentalName(lot.seller) ? "Прокат" : isFleet ? "Автопарк / лизинг" : isIns ? "Страховая"
      : /financ|credit|bank/.test(sellerTypeRaw) ? "Банк / кредитная"
      : /fleet|lease|rental/.test(sellerTypeRaw) ? "Автопарк / лизинг"
      : /dealer/.test(sellerTypeRaw) ? "Дилер"
      : "Дилер / банк");
    const sellerName = L(tc(String(lot.seller || "")).replace(/\s*·\s*(Страховая|Прокат)\s*$/i, ""));
    $("#auctionCatalog").hidden = true;
    const detail = $("#auctionDetail");
    detail.hidden = false;
    detail.innerHTML = `
      <section class="auctionDetailPanelV1">
        <div class="detailHeaderV1">
          <div>
            <span class="auctionCrumbsV1"><a class="detailBackV1 detailBackIconV1" href="/auctions" title="${escapeHtml(L("Вернуться к каталогу"))}" aria-label="${escapeHtml(L("Вернуться к каталогу"))}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg></a><span class="crumbRootV1"><a href="/">Главная</a> / <a href="/auctions" data-back-crumb>Аукционы</a> / </span>${lot.make ? `<a href="${lot.makeId ? `/auctions?make=${lot.makeId}` : `/auctions?name=${encodeURIComponent(lot.make)}`}">${escapeHtml(lot.make)}</a>` : ""}${lot.make && lot.model ? ` / <span class="crumbDropV1"><a href="${lot.makeId && lot.modelId ? `/auctions?make=${lot.makeId}&model=${lot.modelId}` : `/auctions?name=${encodeURIComponent(`${lot.make} ${lot.model}`)}`}">${escapeHtml(displayModel(lot.model))}</a>${lot.makeId ? `<button type="button" class="crumbChevV1" data-crumb-drop="model" aria-label="Другие модели"><svg width="11" height="11" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 3.5 5 6.5 8 3.5"/></svg></button>` : ""}</span>` : ""}${lot.generationId && lot.generationName && lot.makeId && lot.modelId ? ` / <span class="crumbDropV1"><a href="/auctions?make=${lot.makeId}&model=${lot.modelId}&generation=${lot.generationId}">${escapeHtml(lot.generationName)}</a><button type="button" class="crumbChevV1" data-crumb-drop="gen" aria-label="Другие поколения"><svg width="11" height="11" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 3.5 5 6.5 8 3.5"/></svg></button></span>` : ""}<span class="crumbCurV1"> / ${escapeHtml(lotTitle(lot))}</span></span>
            <div class="dTitleRowV1">
              <h1>${escapeHtml(title)}</h1>
              <button type="button" class="dShareBtnV1" data-share-page>${dbIco("ext")}<span>Поделиться</span></button>
              <button type="button" class="dShareBtnV1 tgPostBtnV1" data-tg-post="${escapeHtml(lot.id)}" hidden title="${escapeHtml(L("Опубликовать в Telegram-канал"))}">📣<span>В Telegram</span></button>
              <button type="button" class="dShareBtnV1 pickBtnV1" data-pick-lot="${escapeHtml(lot.id)}" hidden title="Отправить лот в личный кабинет клиента">🎯<span>Клиенту</span></button>
            </div>
            <p class="dSpecLine">${dbIco("engine")}<span>${escapeHtml(specLine || "—")}</span>${lot.vin ? copyChip(lot.vin, "Скопировать VIN", "dSpecVin", "vin") : ""}${(() => {
              // Локация — дубль строки «Аукцион → Локация» (та же через lotLocationText), компактной
              // меткой справа от VIN, в той же строке (Федор 27.10.2026: «правее вин кода»).
              const locTxt = lotLocationText(lot);
              if(!locTxt) return "";
              return `<span class="dMobLocV1">${dbIco("pin")}<span>${findCanadaLocation(lot) ? CA_FLAG_SVG + " " : ""}${escapeHtml(locTxt)}</span></span>`;
            })()}${(() => {
              // 22.12.2026 (Федор: «для ПК добавим локацию сверху и дату/время аукциона — так быстрее видно»): на ПК дата и время торгов — чипом в той же строке (на телефоне это блок .dMobSumV1 ниже).
              if(!lot.auctionDate) return "";
              const st = lotSaleState(lot);
              const lbl = st.isSold ? (st.onApproval ? "Дата торгов" : "Продано") : "Аукцион";
              return `<span class="dDeskDateV1">${dbIco("calendar")}<span><small>${L(lbl)}</small> ${escapeHtml(dbDate(lot.auctionDate))}</span></span>`;
            })()}</p>
            ${(() => {
              const st = lotSaleState(lot), b = st.isSold ? (st.finalBid || lot.finalBid || 0) : (lot.currentBid || 0);
              const when = lot.auctionDate ? dbDate(lot.auctionDate) : L("Дата аукциона не назначена");
              if(st.isSold){
                const ago = timeAgoRu(lot.auctionDate);
                return `<div class="dMobSumV1 isSoldV1"><span class="dmsPriceV1"><small>${L(st.onApproval ? "На утверждении" : (b ? "Продано за" : "Торги прошли"))}</small><b>${b ? money(b) : L(bidExistsUnknown(lot) ? "Цена не опубликована" : "Ставок не было")}</b></span><span class="dmsDateV1"><small>${L(st.onApproval ? "Дата торгов" : "Дата продажи")}</small><b>${escapeHtml(when)}</b>${ago ? ` <i class="dAgoV1">${escapeHtml(ago)}</i>` : ""}</span></div>`;
              }
              return `<div class="dMobSumV1">${b ? `<span><small>${L(st.onApproval ? "На утверждении" : st.isSold ? "Продано" : "Ставка")}</small><b>${money(b)}</b></span>` : ""}<span class="dmsDateRowV1"><small>${L("Дата аукциона")}</small><b>${escapeHtml(when)}</b></span></div>`;
            })()}
          </div>
          <div class="dHeadSideV1">
          <div class="dHeadActionsV1">
            <button type="button" class="dFavBtnV1${favHas(lot.id) ? " is-fav" : ""}" data-fav="${escapeHtml(lot.id)}">${dbIco("star")}<span>${favHas(lot.id) ? dualLbl("В избранном", "В избранном") : dualLbl("В избранное", "Избранное")}</span></button>
            ${alertable(lot) ? `<button type="button" class="dFavBtnV1 dBellBtnV1${alertLots().has(String(lot.id)) ? " is-on" : ""}" data-alert-lot="${escapeHtml(lot.id)}" title="${escapeHtml(L(alertLots().has(String(lot.id)) ? "Перестать следить за лотом" : "Следить за лотом"))}">${dbIco(alertLots().has(String(lot.id)) ? "bellOff" : "bell")}<span>${alertLots().has(String(lot.id)) ? dualLbl("Больше не следить", "Не следить") : dualLbl("Следить за лотом", "Следить")}</span></button>` : ""}
            ${vinReport ? `<a class="dVinBtn" href="${vinReport}" target="_blank" rel="noopener">${dbIco("vin")}<span>${L("VIN отчёт")}</span></a>` : ""}
          </div>
          ${delVinHtml(lot, "dDelVinHdrV1")}
          </div>
        </div>
        ${(() => {
          // 15.12.2026 (Федор: «на подобных машинах всегда показывай сверху блок: показать прошлые торги»): у машины есть прошлые торги по VIN —
          // сразу под заголовком компактная плашка с итогом и кнопкой, по нажатию раскрывается вся история (дата, лот-ссылка, статус, цена).
          if(!showPastBlock) return "";
          const isCad = !!findCanadaLocation(lot), fm = isCad ? moneyCad : money;
          const lastSold = [...pastSold].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
          const bits = [`${histCount} ${recordsWord(histCount)}`];
          if(lastSold && Number(lastSold.bid) > 0) bits.push(`${L("последняя продажа")} ${fmtHd(lastSold.date)} · ${fm(Number(lastSold.bid))}`);
          else if(!pastSold.length) bits.push(L("не продана"));
          // Эти торги уже прошли, а машину выставили снова под другим номером — строка и кнопка на живой лот (раньше была отдельная красная плашка).
          const rl = lot.relisted;
          const rlOk = rl && (lotSaleState(lot).isSold || Date.parse(lot.auctionDate || "") < Date.now());
          const ra = rlOk ? String(rl.auction || lot.auction || "copart").toLowerCase() : "", rn = rlOk ? String(rl.lot || "").replace(/[^0-9A-Za-z-]/g, "") : "";
          const relistLine = rn ? `<span class="dPastRelistV1">${L("Эта машина выставлена снова")}: ${L("лот")} ${escapeHtml(rn)} · ${escapeHtml(ra === "iaai" ? "IAAI" : "Copart")} · ${L("торги")} ${escapeHtml(dbDate(rl.date))}${rl.bid ? ` · ${L("ставка")} ${money(rl.bid)}` : ""}</span>` : "";
          return `<div class="dPastV1 isResaleV1${rn ? " isRelistV1" : ""}" data-past-wrap>
            <div class="dPastHeadV1"><div><b>${L("Прошлые торги этой машины")}</b><span>${escapeHtml(bits.join(" · "))}</span>${relistLine}</div>
              <div class="dPastBtnsV1">${rn ? `<a class="dRelistBtnV1" href="/auctions/${encodeURIComponent(ra)}-${encodeURIComponent(rn)}">${L("Открыть актуальный лот")}</a>` : ""}
              <button type="button" class="dPastBtnV1" data-past-toggle aria-expanded="false">${L("Показать прошлые торги")}</button></div></div>
            <div class="dPastPanelV1" hidden>${renderPriceHistory(pastHistory, isCad, lot)}</div>
          </div>`;
        })()}
        ${(() => {
          // Этот заход уже прошёл, а машину выставили снова под другим номером (перекуп) — ведём на живой лот.
          if(showPastBlock) return "";   // её содержимое — внутри блока «Прошлые торги» выше
          const rl = lot.relisted;
          if(!rl || !(lotSaleState(lot).isSold || Date.parse(lot.auctionDate || "") < Date.now())) return "";
          const ra = String(rl.auction || lot.auction || "copart").toLowerCase(), rn = String(rl.lot || "").replace(/[^0-9A-Za-z-]/g, "");
          if(!rn) return "";
          return `<div class="dRelistV1"><div><b>${L("Эта машина выставлена снова")}</b><span>${L("Лот")} ${escapeHtml(rn)} · ${escapeHtml(ra === "iaai" ? "IAAI" : "Copart")} · ${L("торги")} ${escapeHtml(dbDate(rl.date))}${rl.bid ? ` · ${L("ставка")} ${money(rl.bid)}` : ""}</span></div><a class="dRelistBtnV1" href="/auctions/${encodeURIComponent(ra)}-${encodeURIComponent(rn)}">${L("Открыть актуальный лот")}</a></div>`;
        })()}
        <div class="lotDetailGridV1">
          <div class="detailGalleryV1">
            <div class="dGalMainV2" data-lb-open role="button" tabindex="0" aria-label="Открыть фото в HD">
              <img id="detailMainImage" class="detailMainImageV1" src="${escapeHtml(images[0] || "")}" alt="${escapeHtml(title)}">
              ${(() => {
                // Предупреждение как у DreamBid: машина уже продавалась под другим номером лота — показываем дату и ссылку на тот заход.
                const ps = pastSold[0];
                if(!ps) return "";
                try{ if(sessionStorage.getItem("soldWarnHide:" + (lot.vin || lot.id))) return ""; }catch(e){}
                const d = new Date(ps.date); const dd = Number.isFinite(d.getTime()) ? `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}` : "";
                const pa = String(ps.auction || lot.auction || "copart").toLowerCase(); const pl = String(ps.lot || "").replace(/[^0-9A-Za-z-]/g, "");
                return `<div class="dSoldWarnV1" data-sold-warn>
                  <b>${L("Предупреждение!")}</b>
                  <p>${L(Number.isFinite(curMs) && Date.parse(ps.date) > curMs ? "Позже этот автомобиль был продан снова" : "Этот автомобиль был продан на другом аукционе")} ${escapeHtml(dd)}${ps.bid ? ` · ${money(ps.bid)}` : ""}</p>
                  <div class="dSoldWarnBtnsV1">
                    <button type="button" class="dSoldHideV1" data-sold-hide="${escapeHtml(lot.vin || lot.id)}">${L("Скрыть информацию")}</button>
                    ${pl ? `<a class="dSoldPrevV1" href="/auctions/${encodeURIComponent(pa)}-${encodeURIComponent(pl)}" data-sold-prev>${L("Предыдущий аукцион")}</a>` : ""}
                  </div>
                </div>`;
              })()}
              <span class="dAuc dGalChipV2">${escapeHtml(lot.auction.toUpperCase())}</span>
              ${hasPano360(lot) ? `<span class="dGalTagV2 dGalPanoBtnV1" data-open-pano role="button">360°</span>` : ""}
              ${images.length > 1 ? `
              <button class="dGalNavV1 dGalPrevV1" type="button" data-gal-step="-1" aria-label="Предыдущее фото">‹</button>
              <button class="dGalNavV1 dGalNextV1" type="button" data-gal-step="1" aria-label="Следующее фото">›</button>` : ""}
              <div class="dGalBadgesV2">
                ${hasVideo(lot) ? `<span class="dGalTagV2" data-open-video role="button">${dbIco("play")} ${L("Видео")}</span>` : ""}
                <span class="dGalTagV2">${dbIco("zoom")} ${L("HD")} · ${escapeHtml(images.length || 1)} ${L("фото")}</span>
              </div>
            </div>
            <div class="detailThumbsV1">
              ${images.map((src, i) => `<img class="dThumbV2${i === 0 ? " isActiveThumbV2" : ""}" src="${escapeHtml(src)}" alt="${escapeHtml(title)}" data-detail-image="${escapeHtml(src)}" data-detail-index="${i}"${i > 0 ? ' loading="lazy"' : ""}>`).join("")}
              ${hasVideo(lot) ? `<span class="dThumbV2 dThumbVideoV1" role="button" data-open-video title="${escapeHtml(L("Видео осмотра"))}"><img src="${escapeHtml(images[0] || "")}" alt="${escapeHtml(L("Видео осмотра"))}" loading="lazy"><i class="dThumbPlayV1">${dbIco("play")}</i></span>` : ""}
              ${hasPano360(lot) ? `<span class="dThumbV2 dThumbPanoV1" role="button" data-open-pano title="360°"><img src="${escapeHtml(images[0] || "")}" alt="360°" loading="lazy"><i class="dThumbPanoIcoV1">360°</i></span>` : ""}
            </div>
            <div class="dNoteV1">
              <label for="dNoteTextV1">${dbIco("note")}<span>${L("Моя заметка")}</span><span class="dNoteSavedV1" data-note-saved>${L("Сохранено ✓")}</span></label>
              <textarea id="dNoteTextV1" data-note="${escapeHtml(lot.id)}" maxlength="600" placeholder="${escapeHtml(L("Видно только вам на этом устройстве — например, до какой ставки торговаться"))}">${escapeHtml(noteGet(lot.id))}</textarea>
            </div>
            ${damageMapHtml(lot)}
          </div>
          <div class="lotDetailCenterV1">
            <section class="dSec">
              <div class="dSecHead">${L("Главное")}</div>
              ${dMain("Состояние", conditionInfo(lot.condition).label === "—" ? "Не указано площадкой" : conditionInfo(lot.condition).label)}
              ${lot.seller ? dMain("Продавец", isIns ? `${L(isRentalName(lot.seller) ? "Прокат" : "Страховая")} · ${sellerName}` : sellerName) : ""}
              ${(() => {
                const k = String(lot.keys || "").trim();
                if(!k) return "";
                const yes = /^(yes|да|present|available)/i.test(k);
                const no = /^(no|нет|not )/i.test(k);
                // Ключ есть — зелёный, нет — жёлтый (внимание, но не приговор); фид отдаёт "Yes"/"No" — переводим.
                const shown = yes ? "Да" : no ? "Нет" : tc(k);
                const keyTone = yes ? "good" : no ? "warn" : "neutral";
                return dPlain("Ключ доступен", escapeHtml(L(shown)), toneIcon(keyTone), keyTone);
              })()}
              ${(() => {
                const doc = parseDocTitle(docRaw(lot));
                if(!doc) return "";
                const verdict = doc.tone === "rework" ? "Требуется переделка · 30–40 дней" : doc.tone === "good" ? "Хорошие" : tc(doc.label);
                const docTone = doc.tone === "rework" ? "warn" : doc.tone === "good" ? "good" : "neutral";
                return dMain("Статус документов", verdict)
                  + dPlain("Тип документа", escapeHtml(docShort(docRaw(lot))), "doc", docTone);
              })()}
              ${dMain("История", histStr).replace('class="dRowV2"', 'class="dRowV2" data-vin-hist="1"')}
              ${dPlain("Двигатель и привод", escapeHtml(driveLine), "drive")}
              ${(() => {
                const odoNote = odoStatusNote(lot.odometerStatus);
                // Одометр ненадёжен по данным площадки (Федор 16.10.2026): пишем «Необходимо проверить»
                // (причину — в подсказке при наведении), а не длинную красную плашку. Если число всё же есть —
                // показываем его и короткую пометку.
                const odoText = dbOdo(lot.odometerText);
                const odoKnown = odoText !== L("Пробег не указан");
                if(isWatercraft(lot) && !odoKnown) return "";   // у лодок/гидроциклов пробега нет (моточасы фид не отдаёт)
                if(odoNote && !odoKnown) return dPlain("Пробег", `<span title="${escapeHtml(odoNote)}">${L("Необходимо проверить")}</span>`, "odo");
                return dPlain("Пробег", `${escapeHtml(odoText)}${odoNote ? ` <span class="odoWarnV1" title="${escapeHtml(odoNote)}">${L("Необходимо проверить")}</span>` : ""}`, "odo");
              })()}
              ${primaryDmg ? dMain("Основное повреждение", ruDamage(primaryDmg), "damage") : ""}
              ${secondaryDmg ? dMain("Вторичное повреждение", ruDamage(secondaryDmg), "damage") : ""}
              ${lot.saleType ? dMain("Тип ущерба", ruDamage(lot.saleType), "damage") : ""}
              ${vinReport ? dPlain("Экстра", `<a class="dLink" href="${vinReport}" target="_blank" rel="noopener">${L("Отчет VIN")}</a>`, "gem") : ""}
            </section>
            ${(() => { const b = exportBan(lot); return b ? `<div class="dExportBanV1">${dbIco(toneIcon("warn"))}<div><b>${L("Экспорт запрещён")}</b><p>${L(b.long)}</p></div></div>` : ""; })()}
            <section class="dSec dSecAucV1">
              <div class="dSecHead">${L("Аукцион")}</div>
              ${dPlain("VIN", copyChip(lot.vin, "Скопировать VIN", "dCopyValV1", ""))}
              ${/^[A-HJ-NPR-Z0-9]{17}$/i.test(lot.vin || "") ? dPlain("История по VIN", `<a class="dLink" href="/vin/${escapeHtml(String(lot.vin).toUpperCase())}">${L("Подробнее")} →</a> · <a class="dLink dLinkMutedV1" href="/vin-remove?vin=${escapeHtml(String(lot.vin).toUpperCase())}" rel="nofollow">${L("Убрать данные")}</a>`) : ""}
              ${dPlain("Номер лота", `${copyChip(lot.lot, "Скопировать номер лота", "dCopyValV1", "")} ${aucLinkBadge(lot)}`)}
              ${Number(lot.sellerReserve) > 0 ? dPlain("Резерв продавца", `<b>${money(lot.sellerReserve)}</b>${lot.sellerReserveAt ? ` <i class="dReserveAtV1">${L("от")} ${escapeHtml(shortDate(lot.sellerReserveAt))}</i>` : ""}`) : ""}
              ${lot.timed && Number(lot.timedStartBid) > 0 ? dPlain("Стартовая цена", `<b>${findCanadaLocation(lot) ? moneyCad(lot.timedStartBid) : money(lot.timedStartBid)}</b>`) : ""}
              ${lot.saleStatus ? dPlain("Статус продажи", escapeHtml(saleStatusText(lot) === "Продан на Timed" ? L("Продан на Timed") : (lot.timed && Number(lot.sellerReserve) > 0 ? "Timed аукцион" : lot.saleStatus))) : ""}
              ${lot.seller ? dPlain("Тип продавца", sellerTypeLabel) : ""}
              ${dPlain("Продавец", escapeHtml(sellerName))}
              ${(() => {
                if(!lot.auctionDate) return dPlain("Дата аукциона", L("Не назначена"));
                const ago = lotSaleState(lot).isSold ? timeAgoRu(lot.auctionDate) : "";
                return dPlain("Дата аукциона", `${escapeHtml(dbDate(lot.auctionDate, true))}${lot.auctionDateInferredTo ? escapeHtml("–" + new Date(lot.auctionDateInferredTo).toLocaleTimeString((window.APEX_LANG === "ro" ? "ro-RO" : window.APEX_LANG === "en" ? "en-US" : "ru-RU"), {hour:"2-digit", minute:"2-digit"})) : ""}${ago ? ` <span class="dAgoV1">(${escapeHtml(ago)})</span>` : ""}${lot.auctionDateInferred ? ` <span class="dAgoV1" title="${escapeHtml(L("Фид аукциона ещё не отдал точное время — берём по остальным лотам этой линии"))}">· ${escapeHtml(L("по расписанию линии"))}</span>` : ""}`);
              })()}
              ${lotSaleState(lot).isSold && lot.buyerCountry ? dPlain("Страна покупателя", buyerCountryHtml(lot.buyerCountry)) : ""}
              ${dPlain("Локация", (findCanadaLocation(lot) ? CA_FLAG_SVG + " " : "") + escapeHtml(lotLocationText(lot)))}
              ${lot.sellerNote ? dPlain("Примечание продавца", escapeHtml(tc(lot.sellerNote))) : ""}
              ${Number(lot.estimatedRetailValue) > 100 ? dPlain("Оценка (ACV)", caMoney(lot.estimatedRetailValue)) : ""}
              ${lot.repairCost ? dPlain("Оценка ремонта", caMoney(lot.repairCost) + (repairLooksLow(lot) ? ` <span class="dRepLowV1">${escapeHtml(L("· вероятно занижена"))}</span>` : "")) : ""}
            </section>
            ${delVinHtml(lot, "dDelVinMobV1")}
            <section class="dSec">
              <div class="dSecHead">${L("Описание")}</div>
              ${dPlain("Тип топлива", escapeHtml(fuelKindRu(lot) ? L(fuelKindRu(lot)) : ruEnum(RU_FUEL, lot.fuel)))}
              ${dPlain("Цвет кузова", escapeHtml(ruEnum(RU_COLOR, lot.color)))}
              ${dPlain("Тип кузова", escapeHtml(ruEnum(RU_BODY, lot.body)))}
              ${lot.cylinders ? dPlain("Цилиндры", escapeHtml(lot.cylinders)) : ""}
              ${lot.airbags ? dPlain("Подушки безопасности", L(/intact/i.test(lot.airbags) ? "Целые" : /deploy/i.test(lot.airbags) ? "Сработали" : escapeHtml(tc(lot.airbags)))) : ""}
              ${Number(lot.preAccidentPrice) > 100 ? dPlain("Оценка до аварии", caMoney(lot.preAccidentPrice)) : ""}
              ${Number(lot.cleanWholesalePrice) > 100 ? dPlain("Оптовая (clean)", money(lot.cleanWholesalePrice)) : ""}
              ${hasVideo(lot) ? dPlain("Видео осмотра", `<button type="button" class="dLink dLinkBtnV1" data-open-video>${L("Смотреть видео")}</button>`) : ""}
            </section>
            ${showPastBlock ? "" : renderPriceHistory(lot.priceHistory, !!findCanadaLocation(lot), lot)}
          </div>
          ${renderLotCalculator(lot)}
        </div>
        <section class="lotStatsV1" id="lotStatsV1" hidden></section>
        <section class="simSecV1" id="similarActiveSection" hidden>
          <h2>${L("Похожие текущие аукционы")}</h2>
          <div class="simGridV1" id="similarActiveLots"></div>
        </section>
        <section class="simSecV1 recoSecV1" id="recoLotSection" hidden>
          <h2>${L("Подобрано по вашим просмотрам")}</h2>
          <p class="recoSubV1" id="recoLotSub"></p>
          <div class="simGridV1" id="recoLotItems"></div>
        </section>
        <section class="simSecV1" id="similarArchivedSection" hidden>
          <h2>${L("Похожие архивные аукционы")}</h2>
          <div class="simGridV1" id="similarArchivedLots"></div>
        </section>
      </section>
      ${(() => { const s = lotSaleState(lot).isSold; return `
      <div class="lotStickyCtaV1">
        <button type="button" class="lotStickyInfoV1" data-sticky-calc aria-label="${L("Расчёт под ключ")}">
          <span class="lotStickyTitleV1">${escapeHtml([lot.year, lot.make, displayModel(lot.model)].filter(Boolean).join(" "))}</span>
          <span class="lotStickyTotalV1" id="lotStickyTotalV1" hidden><small>${L("Под ключ в Кишинёве")} ≈</small> <b data-no-i18n="true"></b></span>
        </button>
        <a class="lotStickyIcoV1 lotStickyCallV1" href="tel:+37368832032" aria-label="${L("Позвонить")}"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg></a>
        <a class="lotStickyIcoV1 lotStickyTgV1" data-lot-msg="tg" href="https://t.me/${TG_USER}" target="_blank" rel="noopener" aria-label="Telegram">${TG_ICO}</a>
        <button type="button" class="dbBtnPrimary lotStickyBtnV1" data-lead="${escapeHtml(lot.id)}"${s || exportBan(lot) ? "" : ' data-bid="1"'}>${s || exportBan(lot) ? L("Подобрать похожую") : L("Сделать ставку")}</button>
      </div>`; })()}
    `;
    state.selectedLot = lot;
    state.detailImages = images;
    lotColsLayout(); lotCalcStick();
    setTimeout(syncStickyTotal, 0);
    // Липкая панель прячется, пока на экране кнопка «Оставить заявку» из калькулятора (08.11.2026)
    try{
      if(window.__stickyIO) window.__stickyIO.disconnect();
      const bar = document.querySelector(".lotStickyCtaV1");
      const ctas = document.querySelectorAll(".calcTopCtaV1, .calcCtasV2 .dbBtnPrimary[data-lead]");
      if(bar && ctas.length && "IntersectionObserver" in window){
        const seen = new Set();
        window.__stickyIO = new IntersectionObserver(es => {
          es.forEach(en => { if(en.isIntersecting) seen.add(en.target); else seen.delete(en.target); });
          bar.classList.toggle("isHiddenV1", seen.size > 0);
        }, {threshold:0.6});
        ctas.forEach(el => window.__stickyIO.observe(el));
      }
    }catch(e){}
    // Единый медиа-набор для лайтбокса: фото + видео осмотра последней плиткой
    state.detailMedia = images.map(src => ({type:"image", src}));
    if(lot.videoYoutubeId) state.detailMedia.push({type:"video", yt:lot.videoYoutubeId, poster:images[0] || ""});
    else if(lot.video) state.detailMedia.push({type:"video", src:lot.video, poster:images[0] || ""});
    // 360° (бриф провайдера §17): кадры exterior[] → своя крутилка; интерьер — панорама в iframe; иначе родной вьюер площадки.
    if(Array.isArray(lot.spinFrames) && lot.spinFrames.length > 1) state.detailMedia.push({type:"spin", frames:lot.spinFrames});
    if(lot.interiorUrl) state.detailMedia.push({type:"pano", src:lot.interiorUrl});
    if(lot.panoramaUrl) state.detailMedia.push({type:"pano", src:lot.panoramaUrl});
    state.detailIndex = 0;
    setSeo(lot);
    updateLotCalculator();
    loadSimilarActive(lot);
    loadSimilarArchived(lot);
    viewedRemember(lot);
    loadRecoLot(lot);
    loadStats(lot);   // оценка лота под ценой (#lotMarketLineV1)
    loadLotStats(lot);   // статистика продаж похожих машин — внизу страницы на всю ширину (#lotStatsV1)
    checkTgAdmin();   // кнопка «В Telegram» — только для админа
    checkPickAdmin();   // кнопка «Клиенту» (подборка в кабинет) — только для админа
    seqMount(lot);      // «‹ предыдущий · следующий ›» по ленте каталога
    fetchLiveRates();
    startLotCountdown(lot);
    startLiveBidWatch(lot);
    startQueueWatch(lot);
    fillGenCrumb(lot);
  }

  // Live-обновление ставки: пока идут торги (±3 часа вокруг даты аукциона),
  // раз в 2 минуты тянем свежую ставку мимо кешей (fresh=ts) и обновляем блок.
  let liveBidTimer = null;
  function startLiveBidWatch(lot){
    if(liveBidTimer){ clearInterval(liveBidTimer); liveBidTimer = null; }
    const t = Date.parse(lot.auctionDate || "");
    const {finalBid} = lotSaleState(lot);
    if(!Number.isFinite(t) || finalBid > 0) return;
    const over = auctionOver(lot) && !lot.timed;
    if(Math.abs(t - Date.now()) > 3 * 3600e3 && !(over && Date.now() - t < 36 * 3600e3)) return;
    const tick = async () => {
      if(document.hidden) return;
      const cur = parseSlug(currentSlug());
      if(!cur || String(cur.lot) !== String(lot.lot)){ clearInterval(liveBidTimer); liveBidTimer = null; return; }
      try{
        const p = await api(`/api/auctions?action=detail&auction=${encodeURIComponent(lot.auction)}&lot=${encodeURIComponent(lot.lot)}&fresh=${Date.now()}`);
        const nl = p.lot;
        if(!nl) return;
        const bid = Number(nl.currentBid) || 0;
        const prev = Number(state.selectedLot?.currentBid) || 0;
        if(bid && bid !== prev){
          if(state.selectedLot) state.selectedLot.currentBid = bid;
          const el = document.getElementById("liveBidValueV1");
          if(el){
            const isCa = !!findCanadaLocation(lot);
            el.textContent = isCa ? moneyCad(bid) : money(bid);
            el.classList.remove("bidPulseV1");
            void el.offsetWidth; // перезапуск анимации
            el.classList.add("bidPulseV1");
          }
        }
        const {finalBid: fb} = lotSaleState(nl);
        if(fb > 0){ clearInterval(liveBidTimer); liveBidTimer = null; }
        // 08.12.2026: появился результат (продан / не продан / на утверждении) или лот перевыставлен — перерисовываем страницу целиком
        const ns = lotSaleState(nl), os = lotSaleState(state.selectedLot || lot);
        if((ns.isSold && !os.isSold) || (ns.notSold && !os.notSold) || (nl.auctionDate && nl.auctionDate !== (state.selectedLot || lot).auctionDate)){
          clearInterval(liveBidTimer); liveBidTimer = null;
          const y = window.scrollY; renderDetail(nl); window.scrollTo(0, y);
        }
      }catch(e){ /* live-обновление — не критично */ }
    };
    liveBidTimer = setInterval(tick, 120e3);
    if(over) setTimeout(tick, 1500);   // лот уже должен был отыграть — сверяемся сразу, не ждём 2 минуты
  }

  // Онлайн-торги (упрощено по решению Федора 25.09.2026): линия и номер лота с сервера, дальше всё считаем по времени старта —
  // 1 лот ≈ 1 минута, значит лот №102 выйдет примерно через 102 минуты после начала торгов.
  let queueTimer = null, queueSeq = 0;
  function fmtEta(min){
    const m = Math.max(1, Math.round(min));
    return m >= 60 ? `${Math.floor(m / 60)} ${L("ч")} ${m % 60} ${L("мин")}` : `${m} ${L("мин")}`;
  }
  function startQueueWatch(lot){
    if(queueTimer){ clearInterval(queueTimer); queueTimer = null; }
    const seq = ++queueSeq;
    if(!lot || !document.getElementById("lotQueueV1")) return;
    const t = Date.parse(lot.auctionDate || "");
    if(!Number.isFinite(t) || lotSaleState(lot).isSold || lot.timed) return;
    const dt = t - Date.now();
    if(dt > 30 * 3600e3 || dt < -6 * 3600e3) return;
    // 27.10.2026 (Федор: лот играет завтра, а блок пишет «Старт в 15:00» без даты — днём можно
    // перепутать с «сегодня»): время без даты показываем, только если торги ещё не начались и
    // приходятся на СЕГОДНЯ (по часам посетителя). Уже идущие/недавно прошедшие (dt≤0) — не
    // ограничиваем календарным днём, это тот же -6ч допуск, что был.
    if(dt > 0 && new Date(t).toDateString() !== new Date().toDateString()) return;
    const hm = ms => new Date(ms).toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit"});
    let info = null;
    const draw = () => {
      const box = document.getElementById("lotQueueV1");
      if(seq !== queueSeq || !box || !info){ if(queueTimer && !box){ clearInterval(queueTimer); queueTimer = null; } return; }
      // 29.09.2026 (Федор: лот №2050, реально 50-й в очереди — сайт писал «сейчас в эфире»): 60с/лот
      // для Copart было занижено (реальный темп ≈76–79с/лот, см. refresh_live_until в CLAUDE.md) —
      // на 50-м лоте это уже ~13–16 мин systematic-ошибки, а буфер до «сейчас в эфире» был всего 4 мин.
      // Темп поднят до замеренного; формулировки мимо ETA смягчены — не утверждаем факт, оценка есть оценка.
      const paceSec = String(lot.auction).toLowerCase() === "iaai" ? 30 : 78;   // IAAI ≈ 30 с/лот, Copart ≈ 78 с/лот
      const start = Date.parse(info.startsAt), etaAt = start + info.position * paceSec * 1000, now = Date.now();
      let line;
      if(now < start){
        line = `${L("Старт в")} <b>${hm(start)}</b> · ${L("ваш лот")} ≈ <b>${hm(etaAt)}</b> (${L("через")} ${fmtEta(info.position * paceSec / 60)} ${L("после старта")})`;
      }else{
        const left = Math.ceil((etaAt - now) / 60e3);
        const GRACE_MIN = 15; // запас на реальный разброс темпа (торги, задержки) — не считаем «в эфире» категорично сразу после ETA
        line = `<span class="calcLiveDotV1"></span><b class="lqLiveV1">${L("Идут онлайн-торги")}</b> · ` + (left > 0
          ? `${L("до вашего лота")} ≈ ${fmtEta(left)} (${hm(etaAt)})`
          : L(left > -GRACE_MIN ? "должны дойти прямо сейчас — точное время зависит от темпа торгов" : "лот, скорее всего, уже сыгран — уточните у нас"));
      }
      box.hidden = false;
      box.innerHTML = `<div class="lqHeadV1"><span>${L("Онлайн-торги")}</span><span>${L("Линия")} ${escapeHtml(info.lane)} · №${escapeHtml(String(info.runNo))}</span></div><div class="lqLineV1">${line}</div>`;
    };
    api(`/api/auctions?action=queue&auction=${encodeURIComponent(lot.auction)}&lot=${encodeURIComponent(lot.lot)}`).then(r => {
      if(seq !== queueSeq) return;
      if(!r || !r.available || !(r.position > 0)){ const box = document.getElementById("lotQueueV1"); if(box) box.hidden = true; return; }   // линия ещё не назначена (у IAAI — за пару часов до торгов)
      // Минут = номер лота на аукционе (клиент видит его же: «№102» → ≈102 мин); если нумерация не с единицы (у Copart бывает 2001+) — место в линии по нашей базе
      const rn = Number(r.runNo); info = {...r, position:rn >= 1 && rn <= 999 ? rn : r.position}; draw(); queueTimer = setInterval(draw, 30e3);
    }).catch(() => {});
  }

  // Живой отсчёт до торгов в сайдбаре (обновление раз в 30 сек)
  let lotCdTimer = null;
  function startLotCountdown(lot){
    if(lotCdTimer){ clearInterval(lotCdTimer); lotCdTimer = null; }
    if(!document.getElementById("lotCalcCountdown")) return;
    lotCdTimer = setInterval(() => {
      const node = document.getElementById("lotCalcCountdown");
      if(!node){ clearInterval(lotCdTimer); lotCdTimer = null; return; }
      const tl = timeLeftLabel(lot.auctionDate);
      if(tl){ node.textContent = tl; return; }
      const box = node.closest(".calcCountdownV1");
      if(box) box.innerHTML = `${dbIco("clock")}<span>Торги начались</span>`;
      clearInterval(lotCdTimer); lotCdTimer = null;
    }, 30e3);
  }

  // Market statistics for this make/model (avg sale price, range, sample size).
  // Короткая строка рынка в сайдбаре калькулятора.
  function setMarketLine(median, count){
    const marketLine = document.getElementById("lotMarketLineV1");
    if(marketLine){ marketLine.innerHTML = `${dbIco("chart")}<span>${L("Рынок")}: ${L("средняя")} <b>${money500(median)}</b></span>`; marketLine.hidden = false; }
  }
  // Подпись: какие факторы учтены (динамически из match).
  function compsNote(match){
    if(!match) return L("По данным проданных лотов Copart и IAAI.");
    const parts = [];
    if(match.fuel) parts.push(L("топлива"));
    if(match.cond) parts.push(L("состояния"));
    if(match.year) parts.push(L("года"));
    if(match.mileage) parts.push(L("пробега"));
    if(match.gen) parts.push(L("поколения"));
    return parts.length ? `${L("С учётом:")} ${parts.join(", ")}.` : L("По данным проданных лотов Copart и IAAI.");
  }

  async function loadStats(lot){
    // Большой блок «Рыночная статистика» убран (c7f3499); остаётся строка оценки под ценой — #lotMarketLineV1. Пишем в отсоединённый узел, если блока нет.
    const box = document.getElementById("lotStatsBox") || document.createElement("div");
    if(!lot.makeId || !lot.modelId) return;
    // Префетч агрегата ПАРАЛЛЕЛЬНО с comps (не ждём провала comps) — если comps
    // уйдёт в фолбэк, статистика уже загружена и рендер мгновенный.
    const statsPrefetch = statsRowsFor(lot.makeId, lot.modelId);
    try{
      // 1) Точная оценка по РЕАЛЬНЫМ сопоставимым продажам: тот же тип топлива,
      // близкий год и пробег (медиана устойчивее к выбросам). Пробег/топливо
      // критичны — гибрид не усредняем с бензином, свежий с пробежным.
      // Параметры те же, что у карточек каталога (один источник правды — compsParamsFor).
      const cp = compsParamsFor(lot);
      const cr = await api(`/api/auctions?${cp}`).catch(() => null);
      // 03.10.2026 (Федор, BMW 330e IAAI 45707369: «под ключ» в посте Telegram посчитан от старой
      // ставки $3 500, хотя на самой странице вилка уже «резерв продавца выше ориентира» — contradicted
      // ЕСТЬ, просто к моменту клика «В Telegram» ответ comps для ЭТОГО лота ещё не пришёл, а
      // state.lotBand/lotBandContradicted остались от лота, который смотрели ПЕРЕД этим (SPA-переход
      // без перезагрузки — loadStats прошлого лота мог дорезолвиться позже и перезаписать global state
      // уже после смены лота). Без этой проверки поздний ответ правит state не того лота.
      if(state.selectedLot !== lot) return;
      // Ставка/резерв продавца/прошлый раунд торгов из истории лота выше вилки — рынок
      // ориентир опроверг. Раньше в этом случае цифру просто прятали (23.09.2026), но
      // на практике это срабатывало слишком часто и ориентир пропадал без замены, хотя
      // в каталоге та же карточка его показывает (там этой проверки нет вовсе). Теперь
      // (Федор 27.09.2026) ориентир не прячем — помечаем «ставка выше ориентира».
      const maxHistBid = Math.max(0, ...(Array.isArray(lot.priceHistory) ? lot.priceHistory.filter(h => !h.current).map(h => Number(h.bid) || 0) : [0]));
      // Ставка/резерв/прошлый раунд — одни и те же «наблюдаемые» значения для обеих ветвей
      // ниже (таблица Федора и фолбэк-статистика), нужны и для бейджа на странице, и для
      // поста в Telegram (03.10.2026: там этот contradicted раньше не учитывался вовсе —
      // Audi Q6 e-tron co ставкой $18 100 постился с «Рынок (ориентир): $5 900–$10 800»).
      const bidV = Number(lot.currentBid) || 0, reserveV = Number(lot.sellerReserve) || 0;
      if(cr && cr.ok && cr.comps && cr.comps.guide && Number(cr.comps.p25) > 0){
        // Ориентир ставки по формуле «база × K × состояние» (см. server/price-guide.js).
        const c = cr.comps;
        state.lotBand = {lo:Number(c.p25) || 0, hi:Number(c.p75) || 0};   // для поста в Telegram
        const title = [lot.year, lot.make, displayModel(lot.model)].filter(Boolean).join(" ");
        // 28.09.2026 (Федор со скриншота Tesla Model Y Copart 64229956): бейдж всегда писал «ставка выше
        // ориентира», даже когда саму СТАВКУ вилка ещё не опровергла (ставка $18 300 ниже низа вилки
        // $18 400) — опровергал резерв продавца ($23 000 > верха вилки $21 700). Текст должен называть
        // ИМЕННО ТО значение, которое выше вилки, а не всегда «ставка» — иначе выглядит как противоречие
        // (ставка меньше показанной вилки, а рядом надпись «ставка выше»).
        const observed = Math.max(bidV, reserveV, maxHistBid);
        const contradicted = observed > Number(c.p75);
        state.lotBandContradicted = contradicted;   // для поста в Telegram — не показывать опровергнутый ориентир
        bidPlanRender(lot);
        lsRefresh();
        const warnText = !contradicted ? "" : observed === reserveV && reserveV >= bidV && reserveV >= maxHistBid ? "резерв продавца выше ориентира"
          : observed === maxHistBid && maxHistBid >= bidV && maxHistBid >= reserveV ? "прошлая ставка выше ориентира" : "ставка выше ориентира";
        box.innerHTML = `
          <div class="dSecHead">${L("Ориентир ставки")} <span class="histCountV1">${escapeHtml(title)}</span></div>
          <div class="statGridV1">
            <div class="statCellV1"><span>${L("Разумная ставка для этого лота")}</span><b>${money(c.p25)} – ${money(c.p75)}</b></div>
          </div>
          <p class="statNoteV1">${L("Считаем от средней цены продаж этого кузова с поправкой на состояние лота: повреждения и на ходу ли машина. Это ориентир, а не гарантия — перед ставкой проверяем лот вручную.")}</p>`;
        box.hidden = false;
        const marketLine = document.getElementById("lotMarketLineV1");
        if(marketLine && contradicted && lotAuctionEnded(lot)){ marketLine.hidden = true; }
        else if(marketLine){
          marketLine.title = L("Ожидаемая цена этого лота: считается по формуле с учётом состояния. Статистика прошлых продаж — ниже на странице.");
          marketLine.innerHTML = `${dbIco("chart")}<span>${L("Ориентир ставки")}: <b>${money(c.p25)}–${money(c.p75)}</b></span>${contradicted ? `<i class="marketLineWarnV1">${L(warnText)}</i>` : ""}`;
          marketLine.hidden = false;
        }
        return;
      }
      if(cr && cr.ok && cr.comps && cr.comps.count){
        const c = cr.comps;
        const title = [lot.year, lot.make, lot.model].filter(Boolean).join(" ");
        const lo = c.p25 || c.min, hi = c.p75 || c.max;
        if(lo && hi && hi >= lo){
          state.lotBand = {lo:Number(lo), hi:Number(hi)};   // для поста в Telegram
          state.lotBandContradicted = Math.max(bidV, reserveV, maxHistBid) > Number(hi);
          bidPlanRender(lot);
        }
        const hasRange = lo && hi && hi > lo;
        // Список отдельных проданных лотов убран — ниже показываем реальные лоты
        // того же года (открытые + архив), их можно открыть.
        box.innerHTML = `
          <div class="dSecHead">${L("Рыночная статистика")} <span class="histCountV1">${escapeHtml(title)}</span></div>
          <div class="statGridV1">
            ${hasRange ? `<div class="statCellV1"><span>${L("Оценочная стоимость")}</span><b>${money500(lo)} – ${money500(hi)}</b></div>` : ""}
            <div class="statCellV1"><span>${L("Средняя цена рынка")}</span><b>${money500(c.median)}</b></div>
          </div>
          <p class="statNoteV1">${compsNote(c.match)} ${L("Помогает оценить адекватную ставку.")}</p>`;
        box.hidden = false;
        const marketLine = document.getElementById("lotMarketLineV1");
        if(marketLine){ marketLine.innerHTML = `${dbIco("chart")}<span>${L("Оценочная стоимость")}: <b>${hasRange ? `${money500(lo)}–${money500(hi)}` : money500(c.median)}</b></span>`; marketLine.hidden = false; }
        return;
      }
      // 2) Фолбэк: агрегат /statistics (когда база недоступна или мало продаж).
      // ВАЖНО: year в API НЕ шлём. /statistics?year=X отдаёт строки только за X,
      // и тогда клиентское «расширить окно на год-3…год» (ниже) ломается —
      // расширять не из чего, а подпись врёт («за 2020–2023» на данных 2023).
      // Тянем все годы модели, скоуп считаем сами. Используем ПАРАЛЛЕЛЬНЫЙ префетч
      // (запущен в начале loadStats) — обычно уже готов, ждать не приходится.
      const rows = await statsPrefetch;
      if(state.selectedLot !== lot) return;   // лот сменился, пока ждали — не правим чужой state (см. выше)
      if(!Array.isArray(rows) || !rows.length) return;
      // Скоуп: сначала точный год. Если продаж этого года мало (свежая модель),
      // расширяем на последние 4 года — НЕ на все года модели, иначе средняя
      // тонет в старых дешёвых лотах (Tesla 2025 усреднялась с 2020-ми).
      const yr = Number(lot.year) || null;
      const cntOf = arr => arr.reduce((s, x) => s + (Number(x.lot_count) || 0), 0);
      let scope = rows, scopeLabel = "";
      if(yr){
        const exact = rows.filter(x => Number(x.year) === yr);
        if(cntOf(exact) >= 5){ scope = exact; scopeLabel = `${L("за")} ${yr} ${L("год")}`; }
        else {
          const win = rows.filter(x => { const y = Number(x.year); return y && y <= yr && y >= yr - 3; });
          if(cntOf(win) >= 3){ scope = win; scopeLabel = `${L("за")} ${yr - 3}–${yr}`; }
          else { scope = rows; scopeLabel = ""; }
        }
      }
      // Сузить до того же двигателя лота (напр. 2.5 гибрид), чтобы не мешать с
      // 2.0/2.4-бензином других комплектаций. Если своих мало — оставляем шире.
      if(lot.engineId){
        const byEng = scope.filter(x => x.engine && Number(x.engine.id) === Number(lot.engineId));
        if(cntOf(byEng) >= 3) scope = byEng;
      }
      // ИНДИВИДУАЛЬНО по состоянию лота, даже на агрегате: у каждой корзины есть
      // avg/min/max — берём взвешенную среднюю A и темперированные верх (HI) и низ
      // (LO) (пики/шум $100 обрезаем). Хороший экземпляр (cq=good) → к HI, убитый
      // (poor) → к LO, средний → A. Диапазон показываем ОТ средней и вверх.
      let sumW = 0, cnt = 0, sHi = 0, sLo = 0;
      scope.forEach(x => {
        const c = Number(x.lot_count) || 0, a = Number(x.avg_final_bid) || 0;
        if(a > 0 && c > 0){
          sumW += a * c; cnt += c;
          const mx = Number(x.max_final_bid) || a, mn = Number(x.min_final_bid) || a;
          sHi += Math.min(mx, a * 1.6) * c;     // темперируем разовые пики
          sLo += Math.max(mn, a * 0.55) * c;    // темперируем шум (не-продажи $100)
        }
      });
      if(!cnt) return;
      const A = sumW / cnt, HI = sHi / cnt, LO = sLo / cnt;
      let center = A;
      if(cq === "good") center = A + (HI - A) * 0.7;
      else if(cq === "poor") center = LO + (A - LO) * 0.35;
      const avg = Math.round(center);
      const min = Math.round(center), max = Math.round(Math.max(HI, center * 1.06));
      const title = [yr, lot.make, lot.model].filter(Boolean).join(" ");
      box.innerHTML = `
        <div class="dSecHead">${L("Рыночная статистика")} <span class="histCountV1">${escapeHtml(title)}</span></div>
        <div class="statGridV1">
          <div class="statCellV1"><span>${L("Оценочная стоимость")}</span><b>${money500(min)} – ${money500(max)}</b></div>
          <div class="statCellV1"><span>${L("Средняя цена рынка")}</span><b>${money500(avg)}</b></div>
        </div>
        <p class="statNoteV1">${L("По данным проданных лотов Copart и IAAI")}${scopeLabel ? ` ${scopeLabel}` : ""}. ${L("Помогает оценить адекватную ставку.")}</p>`;
      box.hidden = false;
      setMarketLine(avg, cnt);
    }catch(e){ /* stats optional — ignore */ }
  }

  // Фоновая дотяжка полного лота после мгновенного рендера каталожной версии.
  // Перерисовываем только если полная версия реально отличается (не сбиваем
  // введённую ставку/скролл зря).
  function detailFingerprint(l){
    return [l.images?.length || 0, (l.priceHistory || []).length, l.currentBid, l.buyNow,
      l.auctionDate, l.seller, l.sellerType, l.body, l.color, l.cylinders, l.video, l.saleStatus].join("|");
  }
  async function refreshDetailInBackground(slug){
    try{
      const payload = await api(`/api/auctions?action=detail&auction=${encodeURIComponent(slug.auction)}&lot=${encodeURIComponent(slug.lot)}`);
      const lot = payload.lot;
      const cur = parseSlug(currentSlug());
      if(!lot || !cur || String(cur.lot) !== String(slug.lot)) return; // уже ушли со страницы
      if(detailFingerprint(lot) !== detailFingerprint(state.selectedLot || {})){
        const y = window.scrollY;
        renderDetail(lot);
        window.scrollTo(0, y);
      }
    }catch(e){ /* фоновое обновление — не критично */ }
  }

  document.addEventListener("click", event => {
    const all = event.target.closest("[data-showcase-type]");
    if(all){
      exitDiscovery();
      document.querySelectorAll('input[name="vehicleType"]').forEach(x => { x.checked = x.value === all.dataset.showcaseType; });
      state.page = 1; state.displayPage = 1;
      window.scrollTo({top:0, behavior:"smooth"});
      loadLots();
      return;
    }
  });

  // Телефон: строка поиска — под заголовком, до вкладок и фильтров (в HTML она внутри блока результатов, ниже панели инструментов).
  (function moveSearchRow(){
    try{
      const row = document.querySelector(".auctionSearchRowV2"), head = document.querySelector(".auctionsHeadV2");
      const input = row && row.querySelector("#auctionSmartSearch");
      if(!row || !head || !input) return;
      const home = row.parentElement, wide = input.getAttribute("placeholder") || "";
      const mq = window.matchMedia("(max-width:640px)");
      const place = () => {
        if(mq.matches){ head.after(row); row.classList.add("searchTopV1"); input.setAttribute("placeholder", L("Марка, модель, VIN")); }
        else{ home.prepend(row); row.classList.remove("searchTopV1"); input.setAttribute("placeholder", wide); }
      };
      place();
      if(mq.addEventListener) mq.addEventListener("change", place);
    }catch(e){}
  })();

  // Переход из каталога на лот без перезагрузки: данные карточки уже есть
  // в state — рендерим мгновенно, полную версию дотягиваем в фоне.
  document.addEventListener("click", event => {
    const link = event.target.closest('a[href^="/auctions/"]');
    if(!link || event.defaultPrevented) return;
    if(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const slug = parseSlug(decodeURIComponent(link.getAttribute("href").replace(/^\/auctions\//, "").split(/[?#]/)[0]));
    if(!slug) return;
    const fromCatalog = !$("#auctionCatalog").hidden;
    if(fromCatalog) saveBackSnap();   // запоминаем место в каталоге и для обычной навигации (витрина, «похожие» и т.п.)
    const known = (state.items || []).find(l => String(l.lot) === String(slug.lot) && l.auction === slug.auction);
    if(!known) return; // нет данных под рукой — обычная навигация через SSR
    event.preventDefault();
    try{ history.pushState({apexLot:1, d:fromCatalog ? 1 : ((history.state && history.state.d) || 0) + 1}, "", withLang(link.getAttribute("href"))); }catch(_){ location.href = link.href; return; }
    forceTop();
    renderDetail(known);
    forceTop();
    refreshDetailInBackground(slug);
  });

  // Дропдауны в крошках: список моделей марки и поколений модели —
  // выбор без возврата в каталог (как у DreamBid)
  document.addEventListener("click", async event => {
    const openMenu = document.querySelector(".crumbMenuV1");
    const chev = event.target.closest("[data-crumb-drop]");
    if(!chev){
      if(openMenu && !event.target.closest(".crumbMenuV1")) openMenu.remove();
      return;
    }
    event.preventDefault();
    const wasOpen = openMenu && openMenu.parentElement === chev.parentElement;
    if(openMenu) openMenu.remove();
    if(wasOpen) return;
    const lot = state.selectedLot;
    if(!lot || !lot.makeId) return;
    const menu = document.createElement("div");
    menu.className = "crumbMenuV1";
    menu.innerHTML = `<div class="crumbMenuLoadV1">Загрузка…</div>`;
    chev.parentElement.appendChild(menu);
    try{
      if(chev.dataset.crumbDrop === "model"){
        const r = await api(`/api/auctions?action=models&manufacturer_id=${encodeURIComponent(lot.makeId)}`);
        menu.innerHTML = (r.items || []).map(m => {
          const cur = Number(m.id) === Number(lot.modelId);
          return `<a class="crumbOptV1${cur ? " isCurV1" : ""}" href="/auctions?make=${encodeURIComponent(lot.makeId)}&model=${encodeURIComponent(m.id)}"><span>${escapeHtml(displayModel(m.name))}</span><i>${cur ? "✓" : escapeHtml(String(m.qty || ""))}</i></a>`;
        }).join("") || `<div class="crumbMenuLoadV1">Пусто</div>`;
      }else{
        const r = await api(`/api/auctions?action=generations&model_id=${encodeURIComponent(lot.modelId)}`);
        const curGenA = chev.parentElement.querySelector("a");
        const curGenId = curGenA ? (curGenA.href.match(/generation=(\d+)/) || [])[1] : null;
        menu.innerHTML = (r.items || []).map(g => {
          const yrs = g.fromYear ? `${g.fromYear}–${g.toYear || "…"} · ` : "";
          const cur = String(g.id) === String(curGenId);
          return `<a class="crumbOptV1${cur ? " isCurV1" : ""}" href="/auctions?make=${encodeURIComponent(lot.makeId)}&model=${encodeURIComponent(lot.modelId)}&generation=${encodeURIComponent(g.id)}"><span>${escapeHtml(yrs + g.name)}</span><i>${cur ? "✓" : escapeHtml(String(g.qty || ""))}</i></a>`;
        }).join("") || `<div class="crumbMenuLoadV1">Пусто</div>`;
      }
    }catch(e){
      menu.innerHTML = `<div class="crumbMenuLoadV1">Не удалось загрузить</div>`;
    }
  });

  // API часто отдаёт generation: null — подбираем поколение по году лота
  // из справочника поколений модели (как делает DreamBid своим маппингом).
  async function fillGenCrumb(lot){
    if(lot.generationId || !lot.makeId || !lot.modelId || !lot.year) return;
    try{
      const r = await api(`/api/auctions?action=generations&model_id=${encodeURIComponent(lot.modelId)}`);
      const y = Number(lot.year);
      // Год смены поколения попадает в оба интервала (2011: E90 2005-13 и F3x 2011-20) —
      // берём то, к чьей середине выпуска год ближе, а не просто самое новое.
      const mid = x => ((x.fromYear || y) + (x.toYear || new Date().getFullYear())) / 2;
      const g = (r.items || [])
        .filter(x => x.fromYear && y >= x.fromYear && (!x.toYear || y <= x.toYear))
        .sort((a, b) => Math.abs(y - mid(a)) - Math.abs(y - mid(b)) || (b.fromYear || 0) - (a.fromYear || 0))[0];
      if(!g) return;
      const cur = parseSlug(currentSlug());
      if(!cur || String(cur.lot) !== String(lot.lot)) return;
      const crumbs = document.querySelector(".auctionCrumbsV1");
      if(!crumbs || crumbs.querySelector('a[href*="generation="]')) return;
      const lastText = [...crumbs.childNodes].reverse().find(n => n.nodeType === 3 && /\S/.test(n.nodeValue));
      if(!lastText) return;
      const wrap = document.createElement("span");
      wrap.className = "crumbDropV1";
      wrap.innerHTML = `<a href="/auctions?make=${encodeURIComponent(lot.makeId)}&model=${encodeURIComponent(lot.modelId)}&generation=${encodeURIComponent(g.id)}">${escapeHtml(g.name)}</a><button type="button" class="crumbChevV1" data-crumb-drop="gen" aria-label="Другие поколения"><svg width="11" height="11" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="2 3.5 5 6.5 8 3.5"/></svg></button>`;
      crumbs.insertBefore(document.createTextNode(" / "), lastText);
      crumbs.insertBefore(wrap, lastText);
    }catch(e){ /* поколение — украшение крошек */ }
  }

  async function loadDetailFromUrl(){
    const slug = parseSlug(currentSlug());
    if(!slug) return false;
    $("#auctionCatalog").hidden = true;
    $("#auctionDetail").hidden = false;
    // Заход на лот НЕ из каталога этой вкладки (прямая ссылка, Telegram, поиск,
    // переход из «Похожих лотов» другого лота — обычная навигация, не SPA-клик)
    // → старый снимок «где были в каталоге» (живёт до 6ч, apexBackV1) к этому
    // заходу не относится. Иначе «Вернуться к каталогу» уводила на случайное
    // место из прошлого, не связанного просмотра — сюда попадали через реальную
    // навигацию браузера, значит проверяем document.referrer.
    try{
      const ref = document.referrer ? new URL(document.referrer) : null;
      if(!ref || ref.origin !== location.origin || ref.pathname !== "/auctions") sessionStorage.removeItem(BACK_KEY);
    }catch(e){}
    // SSR: лот уже вшит в HTML сервером (lot-page) — рендерим без запроса
    let ssr = window.__ssrLot;
    if(!ssr){
      const ssrEl = document.getElementById("ssrLotV1");
      if(ssrEl){ try{ ssr = JSON.parse(ssrEl.textContent); }catch(e){ ssr = null; } ssrEl.remove(); }
    }
    if(ssr && String(ssr.lot) === String(slug.lot) && ssr.auction === slug.auction){
      window.__ssrLot = null;
      renderDetailI18nSafe(ssr);
      return true;
    }
    $("#auctionDetail").innerHTML = '<div class="auctionMessageV1">Загружаем данные лота...</div>';
    try{
      const payload = await api(`/api/auctions?action=detail&auction=${encodeURIComponent(slug.auction)}&lot=${encodeURIComponent(slug.lot)}`);
      renderDetailI18nSafe(payload.lot);
    }catch(error){
      const demo = isLocalHost() && demoLots().find(l => String(l.lot) === String(slug.lot));
      if(demo){
        renderDetailI18nSafe(demo);
      }else{
        $("#auctionDetail").innerHTML = `<a class="detailBackV1" href="/auctions">← Вернуться к каталогу</a><div class="auctionMessageV1">${escapeHtml(error.message || "Лот временно недоступен.")}</div>`;
      }
    }
    return true;
  }

  // VIN report — uses the dedicated /search-vin endpoint (car info + price history).
  async function openVinReport(vin, opts){
    const clean = String(vin || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    $("#auctionCatalog").hidden = true;
    $("#auctionDetail").hidden = false;
    window.scrollTo(0, 0);
    // Строгая проверка VIN: ровно 17 символов, без букв I, O, Q. Иначе показываем
    // понятную ошибку формата, а не вводящее в заблуждение «лот не найден». P2-4.
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(clean)){
      $("#auctionDetail").innerHTML = `<a class="detailBackV1" href="/auctions">← ${L("Назад к каталогу")}</a>
        <div class="vinEmptyV1">
          <h2>${L("Некорректный VIN")}</h2>
          <p>${L("VIN должен содержать ровно 17 символов, без букв I, O, Q. Проверьте номер и попробуйте снова.")}</p>
          <a class="vinLeadBtnV1" href="/#lead">${L("Оставить заявку")}</a>
        </div>`;
      return;
    }
    $("#auctionDetail").innerHTML = '<div class="auctionMessageV1">Получаем отчёт по VIN…</div>';
    try{
      const payload = await api(`/api/auctions?action=vin&vin=${encodeURIComponent(clean)}`);
      renderDetailI18nSafe(payload.lot, opts);
    }catch(error){
      // 26.11.2026: лимит провайдера/сбой/таймаут — это НЕ «лот не найден» (раньше любая ошибка писала именно так)
      if(error && (error.rateLimited || !error.status || error.status >= 500)){
        $("#auctionDetail").innerHTML = `<a class="detailBackV1" href="/auctions">← ${L("Назад к каталогу")}</a>
        <div class="vinEmptyV1">
          <h2>${L("Данные по VIN сейчас недоступны")}</h2>
          <p>${L("Не удалось загрузить данные (лимит запросов к аукционам или сбой связи). Повторите через минуту — машина могла не пропасть.")}</p>
          <a class="vinLeadBtnV1" href="${escapeHtml(location.pathname + location.search)}" onclick="location.reload();return false">${L("Повторить")}</a>
        </div>`;
        return;
      }
      $("#auctionDetail").innerHTML = `<a class="detailBackV1" href="/auctions">← Назад к каталогу</a>
        <div class="vinEmptyV1">
          ${trackArt()}
          <h2>По VIN ${escapeHtml(clean)} лот не найден</h2>
          <p>Возможно, машина ещё не выставлена на Copart/IAAI или VIN указан с ошибкой. Проверьте номер или оставьте заявку — найдём и проверим вручную.</p>
          <a class="vinLeadBtnV1" href="/#lead">Оставить заявку</a>
        </div>`;
    }
  }

  // Пришли на страницу лота по ссылке (например, «похожий» лот, открытый обычной навигацией): начинаем с начала страницы,
  // даже если браузер телефона по ошибке перенёс прежнюю прокрутку. Назад/вперёд/обновление не трогаем — там браузер вернёт место сам.
  try{
    const navType = (performance.getEntriesByType("navigation")[0] || {}).type;
    if(navType === "navigate" && !location.hash && parseSlug(currentSlug())){
      forceTop();
      window.addEventListener("load", () => forceTop(), {once:true});
    }
  }catch(e){}

  window.addEventListener("popstate", ev => {
    if(window.ApexBack && window.ApexBack.handled(ev)) return;   // «назад» закрыл окно (фото на весь экран, ставка, фильтры…) — страницу не трогаем
    // Вернулись на каталог, а он ещё в DOM (лот открывали из него без перезагрузки) — без перезагрузки и на том же месте
    if(!parseSlug(currentSlug()) && state.backSnap && (state.items || []).length && $("#auctionCatalog")){ showCatalogAgain(); return; }
    try{ sessionStorage.setItem(BACK_FLAG, "1"); }catch(e){}   // после перезагрузки вернём прокрутку
    location.reload();
  });
  // Кнопка «Вернуться к каталогу»: на то же место, откуда пришли (фильтры, страница, прокрутка), а не в начало каталога
  document.addEventListener("click", event => {
    const back = event.target.closest(".detailBackV1, [data-back-crumb]");   // стрелка и крошка «Аукционы» — на то же место каталога, откуда пришли
    if(!back || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    const d = history.state && history.state.d;
    if(d && state.backSnap && (state.items || []).length){ event.preventDefault(); history.go(-d); return; }
    const snap = readBackSnap();
    if(snap){
      event.preventDefault();
      try{ sessionStorage.setItem(BACK_FLAG, "1"); }catch(e){}
      location.href = snap.href;
    }
  });

  // Номер лота ищем напрямую через detail (search_query API по лотам не ищет):
  // сначала Copart, затем IAAI.
  async function openLotByNumber(lotNo, opts){
    $("#auctionCatalog").hidden = true;
    $("#auctionDetail").hidden = false;
    $("#auctionDetail").innerHTML = '<div class="auctionMessageV1">Ищем лот…</div>';
    window.scrollTo(0, 0);
    // Номер лота НЕ уникален между площадками (46053676 = Tesla на IAAI и Camaro на Copart) —
    // спрашиваем обе параллельно; нашлись две разные машины → даём выбрать, а не открываем первую.
    const res = await Promise.allSettled(["copart", "iaai"].map(auc => api(`/api/auctions?action=detail&auction=${auc}&lot=${encodeURIComponent(lotNo)}`)));
    const found = res.map(r => r.status === "fulfilled" && r.value && r.value.lot && r.value.lot.lot ? r.value.lot : null).filter(Boolean);
    const distinct = found.filter((l, i) => !found.slice(0, i).some(o => (o.vin && l.vin && o.vin === l.vin) || String(o.auction) === String(l.auction)));
    if(distinct.length === 1 || (distinct.length > 1 && distinct.every(l => l.vin && l.vin === distinct[0].vin))){ renderDetail(distinct[0], opts); return; }
    if(distinct.length > 1){
      $("#auctionDetail").innerHTML = `<a class="detailBackV1" href="/auctions">${L("← Вернуться к каталогу")}</a>
        <div class="auctionMessageV1">${L("Номер лота")} ${escapeHtml(lotNo)} ${L("есть на обеих площадках — это разные машины. Выберите нужную:")}</div>
        <div class="lotPickV1">${distinct.map(c => renderShowcaseCard(c, false)).join("")}</div>`;
      return;
    }
    $("#auctionDetail").innerHTML = `<a class="detailBackV1" href="/auctions">← Вернуться к каталогу</a><div class="auctionMessageV1">Лот ${escapeHtml(lotNo)} не найден на Copart и IAAI.</div>`;
  }

  async function triggerSearch(){
    const smart = parseSmartSearch($("#auctionSmartSearch")?.value);
    // 27.10.2026 (Федор: «вернуться в каталог» иногда уводит на пустой каталог без фильтра/сортировки):
    // поиск по VIN/номеру лота из строки поиска каталога уводит на страницу лота в обход delegated-клика
    // по карточке (единственное место, где раньше запоминался снимок каталога) — снимок (URL с фильтрами
    // + прокрутка) не сохранялся, «Вернуться к каталогу» падал на обычную ссылку href="/auctions" без фильтров.
    const fromCatalog = !$("#auctionCatalog").hidden;
    // A complete VIN → open the VIN report instead of filtering the list.
    if(smart.vin){ if(fromCatalog) saveBackSnap(); openVinReport(smart.vin); return; }
    if(smart.lot){ if(fromCatalog) saveBackSnap(); openLotByNumber(smart.lot); return; }
    // Умный поиск: распознанные слова (марка, топливо, повреждение, штат, год…) становятся фильтрами, остальное — поиск по названию.
    try{ if(msApi.saveRecent) msApi.saveRecent($("#auctionSmartSearch")?.value); }catch(e){}
    try{ if(msApi.hideSuggest) msApi.hideSuggest(); if(msApi.applySmart && String($("#auctionSmartSearch")?.value || "").trim()){ const q = $("#auctionSmartSearch").value; if(msApi.clearAll && msApi.hasSmartItems && msApi.hasSmartItems(q)) msApi.clearAll(true); await msApi.applySmart(q); } }catch(e){}
    state.page = 1; state.displayPage = 1;
    const form = $("#auctionFiltersForm");
    if(form && form.requestSubmit) form.requestSubmit(); else loadLots();
  }

  // 18.12.2026 (Федор: «Оставить заявку» → «Сделать ставку»): кнопки с data-bid открывают окно в режиме ставки —
  // поле «Максимальная ставка» (подставляется из калькулятора лота) и пояснение «оплата лота только после выигрыша».
  // Остальные кнопки («Подобрать похожую», «Купить сейчас», «Узнать стоимость») — прежняя форма заявки.
  function setLeadMode(lot, bidMode){
    const form = $("#auctionLeadForm");
    const wrap = document.getElementById("leadBidWrapV1");
    const kicker = form.querySelector(".auctionsKickerV1");
    const h2 = form.querySelector("h2");
    const submit = form.querySelector('button[type="submit"]');
    form.dataset.mode = bidMode ? "bid" : "lead";
    if(wrap) wrap.hidden = !bidMode;
    const bidInput = document.getElementById("leadBidInput");
    if(bidInput){
      bidInput.required = !!bidMode;
      if(bidMode){
        const calc = document.getElementById("lotBidInput");
        const isCa = !!(calc && /CAD/i.test(calc.placeholder || ""));
        const fromCalc = calc ? Number(calc.value) : 0;
        const cur = Number(lot.currentBid) || Number(lot.finalBid) || 0;
        bidInput.value = fromCalc > 0 ? Math.round(fromCalc) : (cur > 0 ? Math.round(cur) : "");
        const lbl = document.getElementById("leadBidLabelV1");
        if(lbl) lbl.textContent = L("Максимальная ставка") + (isCa ? ", CAD" : ", $");
        const note = document.getElementById("leadBidNoteV1");
        if(note) note.textContent = L("Поставим от вашего имени. Оплата лота — только после выигрыша.");
      } else bidInput.value = "";
    }
    if(kicker) kicker.textContent = bidMode ? L("СТАВКА") : L("ЗАЯВКА");
    if(h2) h2.textContent = bidMode ? L("Ваша ставка") : L("Получить расчет по лоту");
    if(submit) submit.textContent = bidMode ? L("Сделать ставку") : L("Отправить заявку");
  }

  function openLead(lot, opts){
    track(opts && opts.bid ? "bid_open" : "lead_open");
    state.selectedLot = lot;
    const modal = $("#leadModal");
    const form = $("#auctionLeadForm");
    form.vin.value = lot.vin || "";
    form.lot.value = lot.lot || "";
    form.auction.value = lot.auction?.toUpperCase() || "";
    // Показать клиенту, по какой именно машине он оставляет заявку.
    const titleEl = document.getElementById("leadCarTitle");
    if(titleEl){
      const t = lotTitle(lot);
      titleEl.textContent = t || "";
      titleEl.hidden = !t;
    }
    setLeadMode(lot, !!(opts && opts.bid));
    const status = $("#leadFormStatus");
    status.textContent = "";
    status.className = "";
    modal.hidden = false;
    document.body.classList.add("leadModalOpenV1");
  }

  function closeLead(){
    const modal = $("#leadModal");
    if(modal) modal.hidden = true;
    document.body.classList.remove("leadModalOpenV1");
  }

  async function submitLead(event){
    event.preventDefault();
    const form = event.currentTarget;
    const btn = form.querySelector('button[type="submit"]');
    const data = Object.fromEntries(new FormData(form).entries());
    data.page = location.href;   // Федор 07.10.2026: видеть, с какой страницы пришла заявка
    // Режим ставки: сумма уходит менеджеру первой строкой комментария (бэкенд принимает только comment).
    const bidMode = form.dataset.mode === "bid";
    const bidVal = Number(data.bid) || 0;
    delete data.bid;
    if(bidMode && bidVal > 0){
      const cur = /CAD/i.test((document.getElementById("leadBidLabelV1") || {}).textContent || "") ? "CAD " : "$";
      data.comment = "СТАВКА: макс. " + cur + Math.round(bidVal).toLocaleString("en-US") + (data.comment ? "\n" + data.comment : "");
      data.source = "Ставка";
    }
    const status = $("#leadFormStatus");
    status.className = "";
    status.textContent = L("Отправляем заявку...");
    if(btn) btn.disabled = true; // защита от двойной отправки
    try{
      await api("/api/auctions?action=lead", {method:"POST", body:data});
      status.className = "leadOkV1";
      status.textContent = bidMode ? L("Ставка передана менеджеру. Мы свяжемся с вами.") : L("Заявка отправлена. Мы свяжемся с вами.");
      form.name.value = "";
      form.phone.value = "";
      form.comment.value = "";
      // Автозакрытие после подтверждения — клиенту не нужно жать «×».
      // Кнопку держим disabled до закрытия: иначе в окне 2.2с можно нажать
      // submit повторно и уйдёт пустой запрос (P3-1).
      setTimeout(() => { closeLead(); status.textContent = ""; status.className = ""; if(btn) btn.disabled = false; }, 2200);
    }catch(error){
      status.className = "leadErrV1";
      // Сетевой сбой (fetch reject) даёт техническое «Failed to fetch/Load failed» —
      // показываем дружелюбный fallback. Серверная ошибка уже приходит понятным текстом.
      const msg = String((error && error.message) || "");
      const isNetwork = !msg || /failed to fetch|load failed|networkerror|fetch/i.test(msg);
      status.textContent = isNetwork
        ? L("Не удалось отправить заявку. Напишите нам в Telegram или попробуйте позже.")
        : (L(msg) || L("Не удалось отправить заявку. Напишите нам в Telegram или попробуйте позже."));
      if(btn) btn.disabled = false; // ошибка — разрешаем повтор
    }
  }

  function rangeUnitFactor(rangeEl){
    const t = rangeEl.closest("details")?.querySelector("[data-odo-unit].active");
    return (t && t.dataset.odoUnit === "km") ? 1.609 : 1;
  }
  function initRanges(){
    document.querySelectorAll("[data-range]").forEach(range => {
      if(range.dataset.init) return;
      range.dataset.init = "1";
      const min = Number(range.dataset.min), max = Number(range.dataset.max), dec = range.hasAttribute("data-decimal");
      const lo = range.querySelector(".rLoV2"), hi = range.querySelector(".rHiV2"), fill = range.querySelector(".rangeFillV2");
      const nums = range.querySelectorAll(".rangeNumsV2 input"), numLo = nums[0], numHi = nums[1];
      const rangeTitle = (range.closest("details")?.querySelector("summary")?.textContent || "").trim();
      lo.setAttribute("aria-label", rangeTitle + " — от"); hi.setAttribute("aria-label", rangeTitle + " — до");
      // 27.09.2026 (Федор: «пробег до 60к мышкой не выбрать» — на линейной шкале 0–250к каждый пиксель = сотни
      // миль, а именно малый пробег людям важнее всего). data-curve="sqrt" — родной <input type=range> двигается
      // по РАВНОМЕРНОЙ внутренней шкале 0..SCALE, а реальное значение = min + (max-min)×t² — нижняя часть трека
      // (где обычно ищут «до 30–80к») растянута на бОльшую часть длины ползунка, верх сжат. Остальные диапазоны
      // (год/цена/объём) без data-curve — работают как раньше, один в один.
      const curved = range.dataset.curve === "sqrt";
      const SCALE = 1000;
      const sliderMin = curved ? 0 : min, sliderMax = curved ? SCALE : max;
      if(curved){ lo.min = hi.min = "0"; lo.max = hi.max = String(SCALE); lo.step = hi.step = "1"; }
      const toValue = raw => curved ? min + (max - min) * Math.pow((raw - sliderMin) / (sliderMax - sliderMin), 2) : raw;
      const toRaw = v => curved ? sliderMin + Math.sqrt(Math.max(0, Math.min(1, (v - min) / (max - min)))) * (sliderMax - sliderMin) : v;
      const pct = v => ((toRaw(v) - sliderMin) / (sliderMax - sliderMin)) * 100;
      const paint = () => {
        const a = Math.min(toValue(Number(lo.value)), toValue(Number(hi.value))), b = Math.max(toValue(Number(lo.value)), toValue(Number(hi.value)));
        fill.style.left = pct(a) + "%";
        fill.style.width = (pct(b) - pct(a)) + "%";
      };
      const fromSlider = () => {
        if(Number(lo.value) > Number(hi.value)){ const t = lo.value; lo.value = hi.value; hi.value = t; }
        let a = toValue(Number(lo.value)), b = toValue(Number(hi.value));
        const f = rangeUnitFactor(range);
        const step = Number(range.dataset.step) || 1;
        const rd = v => dec ? (Math.round(v * 10) / 10).toFixed(1) : Math.round(Math.round(v / step) * step * f);
        numLo.value = a > min ? rd(a) : "";
        numHi.value = b < max ? rd(b) : "";
        paint();
      };
      const fromNum = () => {
        const f = rangeUnitFactor(range);
        const a = numLo.value !== "" ? Math.min(max, Math.max(min, Number(numLo.value) / f)) : min;
        const b = numHi.value !== "" ? Math.min(max, Math.max(min, Number(numHi.value) / f)) : max;
        lo.value = toRaw(a);
        hi.value = toRaw(b);
        paint();
      };
      lo.addEventListener("input", fromSlider);
      hi.addEventListener("input", fromSlider);
      if(numLo) numLo.addEventListener("input", fromNum);
      if(numHi) numHi.addEventListener("input", fromNum);
      range._refresh = fromSlider;
      range._applyNums = fromNum; // sync slider position from the number inputs (used on URL restore)
      paint();
    });
  }

  // optionsFn returns an array of strings or {id,name,image,qty}. onPick(option) fires on selection.
  function setupCombo(inputId, menuId, optionsFn, onPick){
    const input = document.getElementById(inputId);
    const menu = document.getElementById(menuId);
    if(!input || !menu) return;
    const wrap = input.closest(".comboV2");
    const norm = o => (typeof o === "string" ? {id:null, name:o} : o);
    const render = (showAll) => {
      const q = showAll ? "" : input.value.trim().toLowerCase();
      const opts = (optionsFn() || []).map(norm).filter(o => !q || String(o.name).toLowerCase().includes(q));
      menu._opts = opts;
      menu.innerHTML = opts.length
        ? opts.map((o, i) => `<div class="comboOptV2" data-i="${i}">${o.image ? `<img class="comboLogoV2" src="${escapeHtml(o.image)}" alt="" loading="lazy">` : ""}<span>${escapeHtml(o.name)}</span>${o.qty ? `<span class="comboQtyV2">${escapeHtml(o.qty)}</span>` : ""}</div>`).join("")
        : `<div class="comboEmptyV2">Ничего не найдено</div>`;
    };
    const close = () => { menu.hidden = true; };
    input.addEventListener("focus", () => { render(true); menu.hidden = false; setTimeout(() => { try{ input.select(); }catch(e){} }, 0); });
    input.addEventListener("click", () => { render(true); menu.hidden = false; });
    input.addEventListener("input", () => { render(false); menu.hidden = false; });
    input.addEventListener("keydown", e => { if(e.key === "Escape") close(); });
    menu.addEventListener("mousedown", e => {
      const el = e.target.closest("[data-i]");
      if(!el) return;
      e.preventDefault();
      const opt = menu._opts[Number(el.dataset.i)];
      input.value = opt.name;
      close();
      if(onPick) onPick(opt);
    });
    document.addEventListener("click", e => { if(e.target.closest(".comboV2") !== wrap) close(); });
  }

  // Плейсхолдер, который меняется на лету: i18n кэширует ПЕРВЫЙ русский текст поля и на RO/EN
  // возвращал бы его перевод поверх нового — обновляем и кэш, и сам атрибут.
  function setPhV1(el, text){ if(!el) return; el.__i18nPh = text; el.setAttribute("placeholder", L(text)); }

  function initCarData(){
    const data = window.CAR_DATA || {};
    const makeInput = document.getElementById("filterMakeV2");
    const makeId = document.getElementById("filterMakeIdV2");
    const modelInput = document.getElementById("filterModelV2");
    const modelId = document.getElementById("filterModelIdV2");
    const genInput = document.getElementById("filterGenV2");
    const genId = document.getElementById("filterGenIdV2");
    let manufacturers = [];
    let models = [];
    let generations = [];
    // 02.10.2026 (Федор: «на странице лота года по поколениям пишешь, а в фильтрах — нет»): на лоте
    // крошки подмешивают годы к названию (fromYear–toYear · код), а список в панели фильтров показывал
    // голый код кузова без годов — то же самое оформление здесь, чтобы было видно, что за поколение выбираешь.
    const withGenYears = items => (items || []).map(g => ({...g, name:(g.fromYear ? `${g.fromYear}–${g.toYear || "…"} · ` : "") + g.name}));

    function resetGenerations(){
      generations = [];
      if(genInput){ genInput.value = ""; setPhV1(genInput, "Сначала выберите модель"); }
      if(genId) genId.value = "";
    }

    // Марка + Модель: списки с галочками и мультивыбором (как DreamBid). Выбранные — сверху, список фильтруется поиском.
    const makeSearch = makeInput, modelSearch = modelInput;
    const makeList = document.getElementById("makeListV1"), modelList = document.getElementById("modelListV1");
    const modelsCache = {};
    let applyTimer = null;
    const queueApply = () => autoApplyFilters(350);
    const syncHidden = () => { if(makeId) makeId.value = ms.makes.map(m => m.id).join(","); if(modelId) modelId.value = ms.models.map(m => m.id).join(","); };
    async function ensureModels(mid){
      if(!modelsCache[mid]){
        try{ const r = await api(`/api/auctions?action=models&manufacturer_id=${encodeURIComponent(mid)}`); modelsCache[mid] = (r.items || []).map(x => ({id:String(x.id), name:displayModel(x.name), makeId:String(mid), qty:x.qty})); }
        catch(e){ modelsCache[mid] = []; }
      }
      return modelsCache[mid];
    }
    const rowHtml = (kind, id, name, image, qty, checked, sub) => `<label class="msRowV1${checked ? " isOnV1" : ""}"><input type="checkbox" data-ms-${kind}="${escapeHtml(String(id))}"${checked ? " checked" : ""}>${image ? `<img class="msLogoV1" src="${escapeHtml(image)}" alt="" loading="lazy">` : (kind === "make" ? `<span class="msLogoV1 msLogoLetterV1" aria-hidden="true">${escapeHtml(String(name || "?").trim().charAt(0).toUpperCase())}</span>` : "")}<span class="msNameV1">${escapeHtml(name)}${sub ? `<small> · ${escapeHtml(sub)}</small>` : ""}</span>${qty ? `<i>${escapeHtml(String(qty))}</i>` : ""}</label>`;
    // Фасеты: счётчики марок/моделей по ТЕКУЩИМ фильтрам (action=facets). Без фильтров или с неподдерживаемыми — глобальные числа из справочника.
    let facet = null, facetKey = "", facetSeq = 0;
    const facetMem = new Map();
    const FACET_KEYS = new Set(["tab", "auction", "saleStatus", "vehicleType", "fuel", "body", "drive", "transmission", "cylinders", "condition", "country", "state", "yearFrom", "yearTo", "bidFrom", "bidTo", "buyNowFrom", "buyNowTo", "mileageFrom", "mileageTo", "mileageFromKm", "mileageToKm", "engineFrom", "engineTo", "smart"]);
    const FACET_IGNORE = new Set(["make", "model", "makeAny", "generation", "page", "per_page", "sort"]);
    async function refreshFacets(){
      const out = new URLSearchParams(); let unsupported = false, active = false;
      for(const [k, v] of formParams().entries()){
        if(FACET_IGNORE.has(k)) continue;
        if(FACET_KEYS.has(k)){ out.set(k, v); if(!((k === "tab" || k === "auction") && v === "all")) active = true; }
        else unsupported = true;
      }
      if(unsupported || !active || !["all", "soon", "buy_now", "archived"].includes(state.tab)){
        if(facet){ facet = null; facetKey = ""; renderMakes(); renderModels(); }
        return;
      }
      const key = out.toString();
      if(facet && key === facetKey) return;
      const seq = ++facetSeq;
      let next = null;
      if(facetMem.has(key)) next = facetMem.get(key);
      else{
        try{ const r = await api(`/api/auctions?action=facets&${out}`); if(r && r.ok){ next = {makes:r.makes || {}, models:r.models || {}}; facetMem.set(key, next); if(facetMem.size > 30) facetMem.delete(facetMem.keys().next().value); } }catch(e){}
      }
      if(seq !== facetSeq) return;
      facet = next; facetKey = next ? key : "";
      renderMakes(); renderModels();
      // Без марки/модели сумма фасетов = точное число лотов по фильтрам (у поиска число — оценка планировщика и может расходиться): показываем его.
      if(next && !ms.makes.length && !ms.models.length && Number(next.total) > 0 && isServerPaging() && !state.loading){
        const tot = Number(next.total); state.total = tot;
        $("#auctionResultCount").textContent = tot.toLocaleString("ru-RU"); setResultNum(tot.toLocaleString("ru-RU"));
        try{ renderPagination(); }catch(e){}
      }
    }
    // 15.12.2026: счётчики по фильтрам — самый тяжёлый запрос базы. Не дёргаем на каждый клик: ждём 700 мс тишины (ползунок года, галочки),
    // запоминаем уже полученное на сессию, а повторные одинаковые не шлём.
    let facetDebT = null;
    msApi.refreshFacets = () => { clearTimeout(facetDebT); facetDebT = setTimeout(() => { try{ refreshFacets(); }catch(e){} }, 700); };
    // У редких марок логотипа на стороне поставщика нет (битая иконка) — заменяем круглым значком с первой буквой.
    const letterLogo = img => {
      const nm = (img.closest("label")?.querySelector(".msNameV1")?.textContent || "?").trim().charAt(0).toUpperCase();
      const sp = document.createElement("span"); sp.className = "msLogoV1 msLogoLetterV1"; sp.setAttribute("aria-hidden", "true"); sp.textContent = nm; img.replaceWith(sp);
    };
    if(makeList) makeList.addEventListener("error", e => { if(e.target && e.target.classList && e.target.classList.contains("msLogoV1") && e.target.tagName === "IMG") letterLogo(e.target); }, true);
    const fixBrokenLogos = () => { if(makeList) makeList.querySelectorAll("img.msLogoV1").forEach(img => { if(img.complete && img.naturalWidth === 0) letterLogo(img); }); };
    function renderMakes(){
      if(!makeList) return;
      if(!manufacturers.length){ makeList.innerHTML = `<p class="msEmptyV1">${escapeHtml(L("Список марок недоступен"))}</p>`; return; }
      const q = (makeSearch?.value || "").trim().toLowerCase();
      const on = new Set(ms.makes.map(m => m.id));
      const FM = facet && facet.makes;
      // Счётчики и список марок — по текущим фильтрам (вкладка, тип продажи, год…): марки без подходящих лотов скрываем.
      const list = manufacturers.filter(m => m.id != null && (!q || String(m.name).toLowerCase().includes(q)))
        .filter(m => !FM || (FM[m.id] || 0) > 0 || on.has(String(m.id)))
        .map(m => FM ? {...m, qty:FM[m.id] || 0} : m);
      // 28.09.2026 (Федор: «галочка — и марка уходит наверх, пусть остаётся на месте»): раньше
      // отмеченные марки всплывали в начало списка — убрано, порядок как в справочнике.
      const rows = list;
      makeList.innerHTML = rows.length ? rows.map(m => rowHtml("make", m.id, m.name, m.image, m.qty, on.has(String(m.id)))).join("") : `<p class="msEmptyV1">${escapeHtml(L("Ничего не найдено"))}</p>`;
      setTimeout(fixBrokenLogos, 400);
    }
    function renderModels(){
      if(!modelList) return;
      if(!ms.makes.length){ modelList.innerHTML = `<p class="msEmptyV1">${escapeHtml(L("Сначала выберите марку"))}</p>`; return; }
      const q = (modelSearch?.value || "").trim().toLowerCase();
      const on = new Set(ms.models.map(m => m.id));
      const multi = ms.makes.length > 1;
      let all = [];
      ms.makes.forEach(mk => (modelsCache[mk.id] || []).forEach(m => all.push({...m, makeName:mk.name})));
      if(ms.makes.some(mk => modelsCache[mk.id] === undefined)){ modelList.innerHTML = `<p class="msEmptyV1">${escapeHtml(L("Загрузка моделей…"))}</p>`; return; }
      const FMD = facet && facet.models;
      all = all.filter(m => !q || m.name.toLowerCase().includes(q))
        .filter(m => !FMD || (FMD[m.id] || 0) > 0 || on.has(m.id))
        .map(m => FMD ? {...m, qty:FMD[m.id] || 0} : m);
      // 28.09.2026: как и у марок — отмеченная модель больше не улетает наверх списка.
      const rows = all;
      modelList.innerHTML = rows.length ? rows.map(m => rowHtml("model", m.id, m.name, "", m.qty, on.has(m.id), multi ? m.makeName : "")).join("") : `<p class="msEmptyV1">${escapeHtml(L("Ничего не найдено"))}</p>`;
    }
    async function refreshGenerationsForSelection(){
      resetGenerations();
      if(ms.models.length !== 1){ if(genInput) setPhV1(genInput, ms.models.length > 1 ? "Выберите одну модель" : "Сначала выберите модель"); return; }
      if(genInput) setPhV1(genInput, "Загрузка поколений…");
      try{ const r = await api(`/api/auctions?action=generations&model_id=${encodeURIComponent(ms.models[0].id)}`); generations = withGenYears(r.items); }
      catch(e){ generations = []; }
      if(genInput) setPhV1(genInput, generations.length ? "Любое поколение" : "Поколения не найдены");
    }
    makeList?.addEventListener("change", async e => {
      const cb = e.target.closest("[data-ms-make]"); if(!cb) return;
      const id = cb.dataset.msMake, m = manufacturers.find(x => String(x.id) === id);
      if(cb.checked){ if(m && !ms.makes.some(x => x.id === id)) ms.makes.push({id, name:m.name}); }
      else{ ms.makes = ms.makes.filter(x => x.id !== id); ms.models = ms.models.filter(x => x.makeId !== id); }
      syncHidden(); renderMakes(); renderModels();
      if(cb.checked){ await ensureModels(id); renderModels(); }
      refreshGenerationsForSelection();
      queueApply();
    });
    modelList?.addEventListener("change", e => {
      const cb = e.target.closest("[data-ms-model]"); if(!cb) return;
      const id = cb.dataset.msModel;
      if(cb.checked){
        const found = ms.makes.map(mk => (modelsCache[mk.id] || []).find(x => x.id === id)).find(Boolean);
        if(found && !ms.models.some(x => x.id === id)) ms.models.push({id, name:found.name, makeId:found.makeId});
      }else ms.models = ms.models.filter(x => x.id !== id);
      syncHidden(); renderModels(); refreshGenerationsForSelection(); queueApply();
    });
    makeSearch?.addEventListener("input", renderMakes);
    modelSearch?.addEventListener("input", renderModels);
    msApi.removeMake = id => { ms.makes = ms.makes.filter(x => x.id !== id); ms.models = ms.models.filter(x => x.makeId !== id); syncHidden(); renderMakes(); renderModels(); refreshGenerationsForSelection(); state.page = 1; state.displayPage = 1; loadLots(); };
    msApi.removeModel = id => { ms.models = ms.models.filter(x => x.id !== id); syncHidden(); renderModels(); refreshGenerationsForSelection(); state.page = 1; state.displayPage = 1; loadLots(); };
    msApi.reset = () => { ms.makes = []; ms.models = []; syncHidden(); if(makeSearch) makeSearch.value = ""; if(modelSearch) modelSearch.value = ""; renderMakes(); renderModels(); resetGenerations(); };

    // ================= Умный поиск (25.09.2026) =================
    // Строка поиска разбирается на фильтры: марка/модель, топливо, повреждение, штат/провинция, год/диапазон, объём двигателя, кузов, привод, КПП, площадка, страна.
    // Всё, что не распознано, остаётся текстом для поиска по названию (все слова должны встретиться). Распознанное превращается в обычные фильтры (чипы, сохранение, уведомления).
    const sN = s => String(s || "").toLowerCase().replace(/[^a-zа-я0-9]/g, "");
    const SM_STATE_RU = {"алабама":"alabama", "аляска":"alaska", "аризона":"arizona", "арканзас":"arkansas", "калифорния":"california", "колорадо":"colorado", "коннектикут":"connecticut", "делавэр":"delaware", "флорида":"florida", "джорджия":"georgia", "грузия":"georgia", "гавайи":"hawaii", "айдахо":"idaho", "иллинойс":"illinois", "индиана":"indiana", "айова":"iowa", "канзас":"kansas", "кентукки":"kentucky", "луизиана":"louisiana", "мэн":"maine", "мэриленд":"maryland", "массачусетс":"massachusetts", "мичиган":"michigan", "миннесота":"minnesota", "миссисипи":"mississippi", "миссури":"missouri", "монтана":"montana", "небраска":"nebraska", "невада":"nevada", "ньюгэмпшир":"newhampshire", "ньюджерси":"newjersey", "ньюмексико":"newmexico", "ньюйорк":"newyork", "севернаякаролина":"northcarolina", "севернаядакота":"northdakota", "огайо":"ohio", "оклахома":"oklahoma", "орегон":"oregon", "пенсильвания":"pennsylvania", "родайленд":"rhodeisland", "южнаякаролина":"southcarolina", "южнаядакота":"southdakota", "теннесси":"tennessee", "техас":"texas", "юта":"utah", "вермонт":"vermont", "виргиния":"virginia", "вашингтон":"washington", "западнаявиргиния":"westvirginia", "висконсин":"wisconsin", "вайоминг":"wyoming", "онтарио":"ontario", "квебек":"quebec", "альберта":"alberta", "манитоба":"manitoba", "саскачеван":"saskatchewan", "новаяшотландия":"novascotia", "ньюбрансуик":"newbrunswick", "британскаяколумбия":"britishcolumbia", "ньюфаундленд":"newfoundlandandlabrador"};
    const SM_FUEL = {gasoline:4, petrol:4, gas:4, benzin:4, "бензин":4, "бензиновый":4, "бензиновая":4, diesel:1, "дизель":1, "дизельный":1, hybrid:3, "гибрид":3, "гибридный":3, electric:2, ev:2, "электро":2, "электромобиль":2, "электрический":2, "электрокар":2};
    const SM_FUEL_RU = {1:"Дизель", 2:"Электро", 3:"Гибрид", 4:"Бензин"};
    const SM_DMG = [
      [/^(front|перед|передний|спереди|фронт)$/, "Front End", "Перед"], [/^(rear|зад|задний|сзади)$/, "Rear End", "Зад"], [/^(side|бок|боковой|сбоку)$/, "Side", "Бок"],
      [/^(water|flood|вода|воды|затопление|затоплен|затопленный|утопленник|утоплен)$/, "Water / Flood", "Вода / затопление"], [/^(fire|burn|burnt|огонь|пожар|сгорел|сгоревший)$/, "Burn / Fire", "Огонь"],
      [/^(hail|град|градом)$/, "Hail / Storm", "Град"], [/^(rollover|переворот|перевернут)$/, "Rollover", "Переворот"], [/^(undercarriage|днище)$/, "Undercarriage", "Днище"],
      [/^(mechanical|механика|электрика)$/, "Mechanical / Electrical", "Механика"], [/^(roof|крыша)$/, "Roof / Top", "Крыша"], [/^(frame|рама)$/, "Frame / Structural", "Рама"],
      [/^(vandalism|вандализм|угон|theft)$/, "Vandalism / Theft", "Вандализм"], [/^(scratches|царапины|minor|мелкие)$/, "Minor / Normal Wear", "Мелкие повреждения"], [/^(glass|window|windows|стекло|стекла)$/, "Glass / Windows", "Стёкла"],
      [/^(allover)$/, "All Over", "Весь кузов"]
    ];
    const SM_BODY = {sedan:"седан", "седан":"седан", suv:"suv", crossover:"suv", "кроссовер":"suv", "внедорожник":"suv", coupe:"купе", "купе":"купе", convertible:"кабриолет", cabrio:"кабриолет", cabriolet:"кабриолет", "кабриолет":"кабриолет",
      pickup:"пикап", "пикап":"пикап", truck:"грузовик", "грузовик":"грузовик", hatchback:"хэтчбек", hatch:"хэтчбек", "хэтчбек":"хэтчбек", wagon:"универсал", estate:"универсал", "универсал":"универсал", minivan:"минивэн", van:"минивэн", "минивэн":"минивэн", "вэн":"минивэн"};
    const SM_DRIVE = {awd:"полный", "4wd":"полный", "4x4":"полный", "полный":"полный", fwd:"передний", "передний":"передний", rwd:"задний", "задний":"задний"};
    const SM_TRANS = {automatic:"автомат", "автомат":"автомат", "акпп":"автомат", manual:"механика", "механика":"механика", "мкпп":"механика"};
    const SM_MAKE_ALIAS = {vw:"volkswagen", chevy:"chevrolet", merc:"mercedesbenz", mercedes:"mercedesbenz", benz:"mercedesbenz", bimmer:"bmw",
      "тойота":"toyota", "хонда":"honda", "ниссан":"nissan", "мазда":"mazda", "субару":"subaru", "мицубиси":"mitsubishi", "митсубиси":"mitsubishi", "лексус":"lexus", "инфинити":"infiniti", "акура":"acura", "хендай":"hyundai", "хюндай":"hyundai", "киа":"kia",
      "ауди":"audi", "бмв":"bmw", "мерседес":"mercedesbenz", "фольксваген":"volkswagen", "вольво":"volvo", "порше":"porsche", "форд":"ford", "шевроле":"chevrolet", "додж":"dodge", "джип":"jeep", "крайслер":"chrysler", "тесла":"tesla", "кадиллак":"cadillac",
      "линкольн":"lincoln", "бьюик":"buick", "ягуар":"jaguar", "мини":"mini", "фиат":"fiat", "сузуки":"suzuki", "рам":"ram", "джимси":"gmc", "ленд ровер":"landrover", "ландровер":"landrover"};
    const SM_SUGGEST = [["hybrid","Топливо: Гибрид"], ["гибрид","Топливо: Гибрид"], ["electric","Топливо: Электро"], ["электро","Топливо: Электро"], ["diesel","Топливо: Дизель"], ["дизель","Топливо: Дизель"], ["gasoline","Топливо: Бензин"], ["бензин","Топливо: Бензин"],
      ["water","Повреждение: Вода / затопление"], ["flood","Повреждение: Вода / затопление"], ["затопление","Повреждение: Вода / затопление"], ["front","Повреждение: Перед"], ["rear","Повреждение: Зад"], ["hail","Повреждение: Град"], ["rollover","Повреждение: Переворот"], ["fire","Повреждение: Огонь"],
      ["sedan","Кузов: Седан"], ["suv","Кузов: SUV / Кроссовер"], ["pickup","Кузов: Пикап"], ["coupe","Кузов: Купе"], ["hatchback","Кузов: Хэтчбек"], ["wagon","Кузов: Универсал"], ["minivan","Кузов: Минивэн"], ["awd","Привод: Полный"], ["copart","Площадка: Copart"], ["iaai","Площадка: IAAI"]];
    let smartStates = null;
    // ---- Коды кузова в поиске (26.09.2026): «g05», «c7», «b8», «w205», «audi a6 c7» → марка + модель + поколение ----
    let genCodeIdx = null, genModelNames = new Set(), smPendingGen = null;
    async function loadGenIndex(){
      if(genCodeIdx) return;
      genCodeIdx = new Map();
      try{
        const r = await api("/api/auctions?action=genindex");
        const m = new Map(), names = new Set();
        (r.items || []).forEach(e => { names.add(sN(e.mn)); (e.c || []).forEach(c => { if(!m.has(c)) m.set(c, []); m.get(c).push(e); }); });
        genCodeIdx = m; genModelNames = names;
      }catch(e){ genCodeIdx = null; }   // не загрузился — попробуем при следующем вводе
    }
    async function ensureSmartStates(){
      await loadGenIndex();
      if(smartStates) return smartStates;
      try{
        const [us, ca] = await Promise.all(["us", "ca"].map(c => api(`/api/auctions?action=usadict&dict=states&country=${c}&v=2`).then(r => r.items || []).catch(() => [])));
        smartStates = [...us, ...ca].filter(s => s && s.name);
      }catch(e){ smartStates = []; }
      return smartStates;
    }
    const smMakeIndex = () => {
      const idx = new Map(); (manufacturers || []).forEach(m => { if(m.id != null) idx.set(sN(m.name), m); });
      return idx;
    };
    const smBodyInput = kw => [...document.querySelectorAll('#auctionFiltersForm input[name="body"]')].find(i => (i.closest("label")?.textContent || "").toLowerCase().includes(kw));
    const smOpt = (name, kw) => [...document.querySelectorAll(`#auctionFiltersForm input[name="${name}"]`)].find(i => (i.closest("label")?.textContent || "").toLowerCase().includes(kw));
    // ---- Фразы с числами и «намерения» (цена, пробег, год, вкладка, сортировка…) — разбираются ДО разбивки на слова ----
    const SMN = "(\\d{1,3}(?:[ \\u00a0,]\\d{3})+|\\d+(?:[.,]\\d+)?)\\s*(?:(k|к|тыс(?:\\.|яч[а-я]*)?|thousand)(?![a-zа-я]))?";
    const SM_TO = "(?:до|под|дешевле|не\\s+дороже|макс(?:имум|\\.)?|менее|меньше|under|below|max|up\\s+to|less\\s+than|cheaper\\s+than|sub|<=?)";
    const SM_FROM = "(?:от|дороже|мин(?:имум|\\.)?|более|больше|over|above|min|more\\s+than|peste|>=?)";
    const SM_PRE = "(?:^|[\\s,;(])", SM_POST = "(?=$|[\\s,;)])";
    const SM_UNIT = "(км|km|kilometers?|kilometres?|миль|мили|mi|miles?)";
    const smRe = s => new RegExp(s, "gi");
    const smParseNum = (n, k) => { let t = String(n).replace(/[  ]/g, ""); if(/^\d{1,3}(,\d{3})+$/.test(t)) t = t.replace(/,/g, ""); else t = t.replace(",", "."); let v = parseFloat(t); if(k) v *= 1000; return Math.round(v); };
    const smIsYear = v => v >= 1980 && v <= 2039;
    const smMoney = v => "$" + Number(v).toLocaleString("ru-RU");
    const smFmtInt = v => Number(v).toLocaleString("ru-RU");
    const smIsDirTo = d => !!d && new RegExp("^" + SM_TO + "$", "i").test(d.trim());
    const smIsDirFrom = d => !!d && new RegExp("^" + SM_FROM + "$", "i").test(d.trim());
    function smSetNum(name, v){
      const el = document.querySelector(`#auctionFiltersForm [name="${name}"]`); if(el) el.value = v;
      document.querySelectorAll("[data-range]").forEach(r => { if(r._applyNums) r._applyNums(); });
    }
    function smSetSort(key){
      const sel = document.getElementById("auctionSort"); if(!sel) return;
      sel.value = key;
      const opt = document.querySelector(`#sortDropMenuV1 .sortOptV1[data-sort="${key}"]`), lbl = document.getElementById("sortDropLabelV1");
      if(lbl && opt) lbl.textContent = opt.textContent.trim();
      document.querySelectorAll("#sortDropMenuV1 .sortOptV1").forEach(el => el.classList.toggle("sortOptActiveV1", el.dataset.sort === key));
    }
    const SM_TABS = {soon:"Сегодня", buy_now:"Купить сейчас", archived:"Архив"};
    function smTab(tab){ state.tab = tab; document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === tab)); }
    const smOdoUi = () => (document.querySelector("[data-odo-unit].active")?.dataset.odoUnit === "km" ? "km" : "mi");
    // Возвращает {text (без распознанных фраз), items}
    function smartPre(raw){
      let s = " " + String(raw || "") + " ";
      const items = [];
      const sweep = (re, fn) => { s = s.replace(re, (m, ...g) => { const r = fn(m, g); return r ? " " : m; }); };
      const push = (type, label, apply) => items.push({type, label, apply});
      // --- бюджет «под ключ» (до Кишинёва): «под ключ до 12000», «бюджет 12к», «до 12 000 под ключ» ---
      const budgetPush = (n, k) => { const v = smParseNum(n, k); if(v < 1000) return false; push("budget", `${L("Бюджет под ключ")}: ${L("до")} ${smMoney(v)}`, () => smSetNum("budget", v)); return true; };
      sweep(smRe(`${SM_PRE}(?:под\\s+ключ|бюджет|turnkey|all[\\s-]?in|la\\s+cheie|buget|budget)\\s*(?:${SM_TO}|=|:)?\\s*\\$?\\s*${SMN}\\s*(?:\\$|usd|долл[а-я]*)?${SM_POST}`), (m, g) => budgetPush(g[0], g[1]));
      sweep(smRe(`${SM_PRE}(?:${SM_TO})?\\s*\\$?\\s*${SMN}\\s*(?:\\$|usd|долл[а-я]*)?\\s*(?:под\\s+ключ|turnkey|la\\s+cheie|all[\\s-]?in)${SM_POST}`), (m, g) => budgetPush(g[0], g[1]));
      // --- год со словами ---
      sweep(smRe(`${SM_PRE}(?:не\\s+старше|новее|после|since|from|newer\\s+than|after|с)\\s*(19[89]\\d|20[0-3]\\d)(?!\\d)`), (m, g) => { const y = g[0]; push("year", `${L("Год")}: ${L("от")} ${y}`, () => smSetNum("yearFrom", y)); return true; });
      sweep(smRe(`${SM_PRE}(?:не\\s+новее|старше|раньше|older\\s+than|before)\\s*(19[89]\\d|20[0-3]\\d)(?!\\d)`), (m, g) => { const y = g[0]; push("year", `${L("Год")}: ${L("до")} ${y}`, () => smSetNum("yearTo", y)); return true; });
      sweep(smRe(`${SM_PRE}(19[89]\\d|20[0-3]\\d)\\s+(?:и\\s+новее|и\\s+свежее|or\\s+newer|and\\s+newer)${SM_POST}`), (m, g) => { const y = g[0]; push("year", `${L("Год")}: ${L("от")} ${y}`, () => smSetNum("yearFrom", y)); return true; });
      // --- малый пробег ---
      sweep(smRe(`${SM_PRE}(?:малый|низкий|небольшой|маленький)\\s+пробег${SM_POST}|${SM_PRE}low\\s+(?:mileage|miles)${SM_POST}|${SM_PRE}kilometraj\\s+redus${SM_POST}`), () => { push("mileage", `${L("Пробег")}: ${L("до")} 30 000 mi`, () => smSetNum("mileageTo", smOdoUi() === "km" ? 48280 : 30000)); return true; });
      // --- пробег с числом ---
      const odo = (dir, n, k, unit) => {
        const v = smParseNum(n, k); const isKm = /^(к|k)/i.test(unit || "") && !/^(миль|мили)/i.test(unit || "") && !/^mi/i.test(unit || "");
        const miles = isKm ? Math.round(v * 0.621371) : v; const from = smIsDirFrom(dir);
        const ui = smOdoUi() === "km" ? Math.round(miles * 1.609) : miles;
        push("mileage", `${L("Пробег")}: ${from ? L("от") : L("до")} ${smFmtInt(v)} ${isKm ? L("км") : "mi"}`, () => smSetNum(from ? "mileageFrom" : "mileageTo", ui));
        return true;
      };
      sweep(smRe(`${SM_PRE}(?:пробег|mileage|odometer|kilometraj)\\s*(${SM_TO}|${SM_FROM})?\\s*${SMN}\\s*${SM_UNIT}?${SM_POST}`), (m, g) => odo(g[0], g[1], g[2], g[3]));
      sweep(smRe(`${SM_PRE}(${SM_TO}|${SM_FROM})\\s*${SMN}\\s*${SM_UNIT}${SM_POST}`), (m, g) => odo(g[0], g[1], g[2], g[3]));
      // --- выкуп (Buy Now) с ценой ---
      sweep(smRe(`${SM_PRE}(?:выкуп|buy\\s*now|buynow|купить\\s+сейчас)\\s*(${SM_TO}|${SM_FROM})?\\s*\\$?\\s*${SMN}`), (m, g) => {
        const v = smParseNum(g[1], g[2]), from = smIsDirFrom(g[0]);
        push("buynow", `${L("Выкуп")}: ${from ? L("от") : L("до")} ${smMoney(v)}`, () => { smSetNum(from ? "buyNowFrom" : "buyNowTo", v); smTab("buy_now"); });
        return true;
      });
      // --- диапазон цен (со знаком $ или валютой; пары лет — не цены) ---
      sweep(smRe(`${SM_PRE}(\\$)?\\s*${SMN}\\s*[-–—]\\s*\\$?\\s*${SMN}\\s*(\\$|usd|долл[а-я]*)?`), (m, g) => {
        const a = smParseNum(g[1], g[2]), b = smParseNum(g[3], g[4]), hasCur = !!(g[0] || g[5]);
        if(!hasCur && (smIsYear(a) || smIsYear(b) || a < 100 || b < 100)) return false;
        push("bid", `${L("Ставка")}: ${smMoney(Math.min(a, b))}–${smMoney(Math.max(a, b))}`, () => { smSetNum("bidFrom", Math.min(a, b)); smSetNum("bidTo", Math.max(a, b)); });
        return true;
      });
      // --- «до N» / «от N»: год, если число похоже на год и нет валюты; иначе ставка ---
      const dirPrice = (from) => sweep(smRe(`${SM_PRE}(${from ? SM_FROM : SM_TO})\\s*(\\$)?\\s*${SMN}\\s*(\\$|usd|долл[а-я]*)?`), (m, g) => {
        const v = smParseNum(g[2], g[3]), cur = !!(g[1] || g[4]);
        if(!cur && !g[3] && smIsYear(v) && (from || v >= 2010)){ push("year", `${L("Год")}: ${from ? L("от") : L("до")} ${v}`, () => smSetNum(from ? "yearFrom" : "yearTo", v)); return true; }
        if(v < 100 && !cur) return false;
        push("bid", `${L("Ставка")}: ${from ? L("от") : L("до")} ${smMoney(v)}`, () => smSetNum(from ? "bidFrom" : "bidTo", v)); return true;
      });
      dirPrice(false); dirPrice(true);
      sweep(smRe(`${SM_PRE}${SMN}\\s*(\\$|usd|долл[а-я]*)${SM_POST}`), (m, g) => { const v = smParseNum(g[0], g[1]); push("bid", `${L("Ставка")}: ${L("до")} ${smMoney(v)}`, () => smSetNum("bidTo", v)); return true; });
      sweep(smRe(`${SM_PRE}\\$\\s*${SMN}${SM_POST}`), (m, g) => { const v = smParseNum(g[0], g[1]); push("bid", `${L("Ставка")}: ${L("до")} ${smMoney(v)}`, () => smSetNum("bidTo", v)); return true; });
      // --- намерения словами ---
      const kw = (words, fn) => sweep(smRe(`${SM_PRE}(?:${words})${SM_POST}`), () => { fn(); return true; });
      kw("не\\s+на\\s+ходу|не\\s+едет|non-?runners?|not\\s+running|nu\\s+merge", () => push("cond", `${L("Состояние")}: ${L("Не на ходу")}`, () => smCheck("condition", "3")));
      kw("plug[\\s-]?in(?:\\s+hybrid)?|phev|плаг[иі]н(?:\\s*гибрид)?|плагин-гибрид|подзаряжаем\\S*(?:\\s+гибрид)?|гибрид\\s+с\\s+подзарядкой|hibrid\\s+plug[\\s-]?in", () => push("fuel", `${L("Топливо")}: Plug-in ${L("гибрид")}`, () => smCheck("fuel", "5")));
      kw("без\\s+запрещ[её]нных|можно\\s+(?:вывезти|экспортировать)|экспорт\\s+разрешён|экспорт\\s+разрешен|exportable|export\\s+ok", () => push("export", L("Без запрещённых к экспорту"), () => smCheck("noBan", "1")));
      kw("на\\s+ходу|заводится\\s+и\\s+едет|runs?\\s+and\\s+drives?|run\\s+and\\s+drive|drives?|merge", () => push("cond", `${L("Состояние")}: ${L("Заводится и едет")}`, () => smCheck("condition", "0")));
      kw("таймед|timed", () => push("sale", `${L("Статус продажи")}: Timed`, () => smCheck("saleStatus", "timed")));
      kw("без\\s+резерва|no\\s+reserve|fără\\s+rezervă", () => push("sale", `${L("Статус продажи")}: ${L("Без резерва")}`, () => smCheck("saleStatus", "no_reserve")));
      kw("на\\s+утверждении|on\\s+approval", () => push("sale", `${L("Статус продажи")}: ${L("На утверждении")}`, () => smCheck("saleStatus", "on_approval")));
      kw("без\\s+перекупов|не\\s+перекуп|чистые|clean\\s+select|no\\s+resellers|fără\\s+revânzători", () => push("smart", "Feduk Clean Select™", () => smCheck("smart", "1")));
      kw("сегодня|завтра|today|tomorrow|astăzi|mâine", () => push("tab", `${L("Вкладка")}: ${L(SM_TABS.soon)}`, () => smTab("soon")));
      kw("архив|проданные|sold|archive|arhivă", () => push("tab", `${L("Вкладка")}: ${L(SM_TABS.archived)}`, () => smTab("archived")));
      kw("выкуп|buy\\s*now|купить\\s+сейчас|cumpără\\s+acum", () => push("tab", `${L("Вкладка")}: ${L(SM_TABS.buy_now)}`, () => smTab("buy_now")));
      kw("новые|свежие|новейшие|newest|fresh|noi", () => push("sort", `${L("Сортировка")}: ${L("Год 9-1")}`, () => smSetSort("year_desc")));
      kw("скоро|ближайшие|soonest|în\\s+curând", () => push("sort", `${L("Сортировка")}: ${L("Скоро торги")}`, () => smSetSort("soon")));
      return {text: s.trim(), items};
    }
    const smLev = (a, b) => { const m = a.length, n = b.length; if(!m) return n; if(!n) return m; const d = Array.from({length:m + 1}, (_, i) => [i]); for(let j = 1; j <= n; j++) d[0][j] = j;
      for(let i = 1; i <= m; i++) for(let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
    // Опечатки в марке («toyta», «hyundia», «mersedes»): расстояние ≤1 (≤2 для длинных названий), только однозначное совпадение
    function smFuzzyMake(nm, makeIdx){
      if(nm.length < 4 || /^\d/.test(nm)) return null;
      const lim = nm.length >= 8 ? 2 : 1; let best = null, bestD = 99, tie = false;
      for(const [key, m] of makeIdx){ if(Math.abs(key.length - nm.length) > lim) continue; const d = smLev(nm, key); if(d <= lim){ if(d < bestD){ best = m; bestD = d; tie = false; } else if(d === bestD && m !== best) tie = true; } }
      return best && !tie ? best : null;
    }
    // Разбор строки → {items:[{type,label,apply}], leftover:[слова]} (без побочных эффектов)
    function smartParse(raw){
      // 17.12.2026: русские марки/модели и «кириллические» коды (х5, а4, камри, ленд крузер) → английские названия лотов (search-ru.js)
      try{ if(window.ApexSearchRu) raw = window.ApexSearchRu.norm(raw) || raw; }catch(e){}
      const pre = smartPre(raw);
      const items = [...pre.items], leftover = [];
      const tokens = String(pre.text || "").split(/[\s,;]+/).filter(Boolean);
      const makeIdx = smMakeIndex();
      const stateByName = new Map(); const stateByCode = new Map();
      (smartStates || []).forEach(s => { stateByName.set(sN(s.name), s); if(s.code && s.code.length === 2) stateByCode.set(s.code.toLowerCase(), s); });
      let i = 0;
      const push = (type, label, apply, extra) => items.push({type, label, apply, ...(extra || {})});
      while(i < tokens.length){
        let consumed = 0;
        for(let len = Math.min(3, tokens.length - i); len >= 1 && !consumed; len--){
          const orig = tokens.slice(i, i + len).join(" "), low = orig.toLowerCase(), nm = sN(orig);
          if(!nm) continue;
          // марка
          const aliasTarget = SM_MAKE_ALIAS[nm] || SM_MAKE_ALIAS[low];
          let mk = makeIdx.get(aliasTarget || nm);
          if(mk){ push("make", `${L("Марка")}: ${mk.name}`, () => smAddMake(mk), {makeId:String(mk.id)}); consumed = len; break; }
          if(!mk && len === 1 && !aliasTarget){ const fz = smFuzzyMake(nm, makeIdx); if(fz){ push("make", `${L("Марка")}: ${fz.name} ≈`, () => smAddMake(fz), {makeId:String(fz.id)}); consumed = 1; break; } }
          if(nm === "rangerover" && makeIdx.get("landrover")){ const lr = makeIdx.get("landrover"); push("make", `${L("Марка")}: ${lr.name}`, () => smAddMake(lr), {makeId:String(lr.id)}); leftover.push("range", "rover"); consumed = len; break; }
          // штат/провинция (полное название, до 3 слов; двухбуквенный код — только заглавными)
          const st = stateByName.get(SM_STATE_RU[nm] || nm) || (len === 1 && /^[A-Z]{2}$/.test(orig) ? stateByCode.get(low) : null);
          if(st){ push("state", `${L("Штат / провинция")}: ${st.name.replace(/\b\w/g, c => c.toUpperCase())}`, () => smSetState(st)); consumed = len; break; }
          if(len === 2 && nm === "allover"){ push("damage", `${L("Повреждение")}: ${L("Весь кузов")}`, () => smAddDamage("All Over")); consumed = len; break; }
          if(len > 1) continue;
          // одиночные слова
          if(SM_FUEL[nm]){ const fid = SM_FUEL[nm]; push("fuel", `${L("Топливо")}: ${L(SM_FUEL_RU[fid])}${fid === 3 ? " + Plug-in" : ""}`, () => { smCheck("fuel", String(fid)); if(fid === 3) smCheck("fuel", "5"); }); consumed = 1; break; }
          const dm = SM_DMG.find(d => d[0].test(nm));
          if(dm){ push("damage", `${L("Повреждение")}: ${L(dm[2])}`, () => smAddDamage(dm[1])); consumed = 1; break; }
          if(SM_BODY[nm] && smBodyInput(SM_BODY[nm])){ const bi = smBodyInput(SM_BODY[nm]); push("body", `${L("Кузов")}: ${bi.closest("label").textContent.trim()}`, () => { bi.checked = true; }); consumed = 1; break; }
          if(SM_DRIVE[nm] && smOpt("drive", SM_DRIVE[nm])){ const di = smOpt("drive", SM_DRIVE[nm]); push("drive", `${L("Привод")}: ${di.closest("label").textContent.trim()}`, () => { di.checked = true; }); consumed = 1; break; }
          if(SM_TRANS[nm] && smOpt("transmission", SM_TRANS[nm])){ const ti = smOpt("transmission", SM_TRANS[nm]); push("trans", `${L("Коробка")}: ${ti.closest("label").textContent.trim()}`, () => { ti.checked = true; }); consumed = 1; break; }
          if(nm === "copart" || nm === "копарт"){ push("auction", `${L("Площадка")}: Copart`, () => smAuction("copart")); consumed = 1; break; }
          if(nm === "iaai" || nm === "iaa" || nm === "иаа"){ push("auction", `${L("Площадка")}: IAAI`, () => smAuction("iaai")); consumed = 1; break; }
          if(nm === "canada" || nm === "канада"){ push("country", `${L("Страна")}: ${L("Канада")}`, () => smCheck("country", "CA")); consumed = 1; break; }
          if(nm === "usa" || nm === "us" || nm === "сша"){ push("country", `${L("Страна")}: ${L("США")}`, () => smCheck("country", "US")); consumed = 1; break; }
          let m2;
          if((m2 = /^((?:19[89]|20[0-3])\d)[-–]{1,2}((?:19[89]|20[0-3])\d)$/.exec(low))){ const a = m2[1], b = m2[2]; push("year", `${L("Год")}: ${a}–${b}`, () => smYears(a, b)); consumed = 1; break; }
          if((m2 = /^((?:19[89]|20[0-3])\d)\+$/.exec(low))){ push("year", `${L("Год")}: ${L("от")} ${m2[1]}`, () => smYears(m2[1], "")); consumed = 1; break; }
          if(/^(?:19[89]|20[0-3])\d$/.test(low)){ push("year", `${L("Год")}: ${low}`, () => smYears(low, low)); consumed = 1; break; }
          if((m2 = /^(\d\.\d)\s*(?:l|л)?$/.exec(low)) && (m2[0].includes("l") || m2[0].includes("л") || true)){ const v = m2[1]; push("engine", `${L("Объём двигателя")}: ${v}L`, () => smEngine(v)); consumed = 1; break; }
        }
        if(consumed) i += consumed; else { const w = tokens[i]; if(!SMART_STOP_WORDS.has(w.toLowerCase())) leftover.push(w); i++; }
      }
      smartGenCodes(items, leftover, push);
      return {items, leftover};
    }
    // Код кузова из оставшихся слов. Контекст: уже найденные марки и названия моделей из запроса.
    // Одна модель → марка+модель+поколение (диапазон лет); несколько моделей ОДНОЙ марки (B8 у Audi = A4/S4/A5…) → марка + модели + общий диапазон лет;
    // разные марки (C7 = Audi A6 и Corvette) без подсказки в запросе — ничего не применяем, но и не теряем слово.
    function smartGenCodes(items, leftover, push){
      if(!genCodeIdx || !genCodeIdx.size || !leftover.length) return;
      const ctx = new Set(leftover.map(w => sN(w)));
      const makeIds = new Set(items.filter(it => it.type === "make").map(it => String(it.makeId)));
      for(let k = 0; k < leftover.length; k++){
        const w = leftover[k], code = String(w).toLowerCase().replace(/[^a-z0-9]/g, "");
        let cand = genCodeIdx.get(code);
        if(!cand || genModelNames.has(sN(w)) || /^(?:a[1-8]|q[2-8]|s[3-8]|x[1-7]|m[2-8]|i[3-8]|z[3-8])$/.test(code)) continue;   // «a6», «x5» — это модели, а не кузова
        if(makeIds.size) cand = cand.filter(e => makeIds.has(String(e.k)));
        if(!cand.length) continue;
        // в запросе названа модель из таблицы, у которой такого кода нет («passat b8», а B8 есть только у Audi) — не подсовываем чужие кузова
        const named = [...ctx].filter(x => x !== sN(w) && genModelNames.has(x));
        if(named.length && !cand.some(e => named.includes(sN(e.mn)))) continue;
        if(new Set(cand.map(e => e.m)).size > 1){ const byModel = cand.filter(e => ctx.has(sN(e.mn))); if(byModel.length) cand = byModel; }
        const modelIds = new Set(cand.map(e => e.m)), makeSet = new Set(cand.map(e => e.k));
        const yrs = e => `${e.f}–${e.t || ""}`;
        if(modelIds.size === 1){
          const e = cand[0];
          push("gen", `${e.kn} ${e.mn} · ${e.n} · ${yrs(e)}`, () => { smAddMake({id:e.k, name:e.kn}); if(!ms.models.some(x => String(x.id) === String(e.m))) ms.models.push({id:String(e.m), name:e.mn, makeId:String(e.k)}); smPendingGen = e; }, {makeId:String(e.k)});
        }else if(makeSet.size === 1){
          const from = Math.min(...cand.map(e => e.f)), to = cand.some(e => !e.t) ? "" : Math.max(...cand.map(e => e.t));
          const list = [...new Map(cand.map(e => [e.m, e])).values()];
          push("gen", `${list[0].kn} · ${String(w).toUpperCase()}: ${list.map(e => e.mn).join(", ")} · ${from}–${to}`, () => { smAddMake({id:list[0].k, name:list[0].kn}); list.forEach(e => { if(!ms.models.some(x => String(x.id) === String(e.m))) ms.models.push({id:String(e.m), name:e.mn, makeId:String(e.k)}); }); smYears(String(from), String(to)); }, {makeId:String(list[0].k)});
        }else continue;
        leftover.splice(k, 1); k--;
      }
    }
    const SMART_STOP_WORDS = new Set(["и", "в", "на", "с", "для", "из", "от", "or", "and", "the", "with"]);
    function smAddMake(mk){
      const id = String(mk.id);
      if(!ms.makes.some(x => x.id === id)) ms.makes.push({id, name:mk.name});
    }
    function smCheck(name, value){ const el = document.querySelector(`#auctionFiltersForm input[name="${name}"][value="${value}"]`); if(el) el.checked = true; }
    function smAddDamage(label){ setDamageList([...damageList(), label]); }
    function smSetState(st){
      const sid = document.getElementById("filterStateIdV2"), inp = document.getElementById("filterStateV2");
      if(sid) sid.value = st.code || String(st.id || ""); if(inp) inp.value = st.name.replace(/\b\w/g, c => c.toUpperCase());
    }
    function smYears(a, b){
      const f = document.querySelector('#auctionFiltersForm [name="yearFrom"]'), t = document.querySelector('#auctionFiltersForm [name="yearTo"]');
      if(f) f.value = a; if(t) t.value = b;
      document.querySelectorAll("[data-range]").forEach(r => { if(r._applyNums) r._applyNums(); });
    }
    function smEngine(v){
      const f = document.querySelector('#auctionFiltersForm [name="engineFrom"]'), t = document.querySelector('#auctionFiltersForm [name="engineTo"]');
      if(f) f.value = v; if(t) t.value = v;
      document.querySelectorAll("[data-range]").forEach(r => { if(r._applyNums) r._applyNums(); });
    }
    function smAuction(a){
      state.auction = a;
      document.querySelectorAll("[data-auction-switch]").forEach(b => b.classList.toggle("active", b.getAttribute("data-auction-switch") === a));
    }
    // Применить: фильтры → форма; выбранные слова-модели → модель; остаток → строка поиска (название). Возвращает число применённых фильтров.
    msApi.hasSmartItems = raw => { try{ return smartParse(raw).items.length > 0; }catch(e){ return false; } };
    msApi.applySmart = async raw => {
      await ensureSmartStates();
      const {items, leftover} = smartParse(raw);
      items.forEach(it => { try{ it.apply(); }catch(e){} });
      let left = leftover.slice();
      const makeIds = ms.makes.map(m => m.id);
      if(makeIds.length && left.length){
        await Promise.all(makeIds.map(ensureModels));
        const models = makeIds.flatMap(id => modelsCache[id] || []);
        let changed = true;
        while(changed && left.length){
          changed = false;
          for(let len = Math.min(3, left.length); len >= 1 && !changed; len--){
            for(let k = 0; k + len <= left.length && !changed; k++){
              const nm = sN(left.slice(k, k + len).join(" "));
              const m = nm && models.find(x => sN(x.name) === nm);
              if(m){ if(!ms.models.some(x => x.id === m.id)) ms.models.push({id:m.id, name:m.name, makeId:m.makeId}); left.splice(k, len); changed = true; }
            }
          }
        }
      }
      // Марки в запросе нет («camry», «x5», «model y») — ищем модель среди моделей популярных марок (по индексам), а не поиском по названию на 700k лотов
      if(!ms.makes.length && left.length && !items.some(it => it.type === "gen")){
        try{
          const TOP = ["toyota","honda","ford","chevrolet","nissan","bmw","mercedesbenz","hyundai","kia","jeep","tesla","audi","lexus","volkswagen","mazda","subaru","dodge","landrover","volvo","gmc"];
          const tops = TOP.map(n => manufacturers.find(m => sN(m.name) === n)).filter(Boolean);
          await Promise.all(tops.map(m => ensureModels(String(m.id))));
          let best = null;
          for(let len = Math.min(3, left.length); len >= 1 && !best; len--){
            for(let k = 0; k + len <= left.length; k++){
              const nm = sN(left.slice(k, k + len).join(" "));
              if(nm.length < 2) continue;
              tops.forEach(mk => { const md = (modelsCache[String(mk.id)] || []).find(x => sN(x.name) === nm); if(md && (!best || (md.qty || 0) > (best.md.qty || 0))) best = {mk, md, k, len}; });
              if(best) break;
            }
          }
          if(best){ smAddMake(best.mk); ms.models.push({id:best.md.id, name:best.md.name, makeId:String(best.mk.id)}); left.splice(best.k, best.len); }
        }catch(e){}
      }
      syncHidden(); renderMakes(); renderModels();
      if(smPendingGen && ms.models.length === 1 && String(ms.models[0].id) === String(smPendingGen.m)){
        const g = smPendingGen; smPendingGen = null;
        await refreshGenerationsForSelection();
        if(genId) genId.value = String(g.g);
        if(genInput) genInput.value = g.n;
      }else{ smPendingGen = null; refreshGenerationsForSelection(); }
      const inp = document.getElementById("auctionSmartSearch"); if(inp) inp.value = left.join(" ");
      return items.length;
    };
    // Подсказки под строкой поиска: что будет применено + автодополнение последнего слова (марки, штаты, топливо, повреждения…)
    (function initSmartSuggest(){
      const inp = document.getElementById("auctionSmartSearch"); if(!inp || !inp.parentElement) return;
      const row = inp.parentElement;
      const panel = document.createElement("div"); panel.id = "smartSuggestV1"; panel.className = "smartPanelV1"; panel.hidden = true;
      row.style.position = "relative"; row.appendChild(panel);
      let timer = null;
      const RK = "apexRecentSearchV1";
      const recents = () => { try{ const a = JSON.parse(localStorage.getItem(RK) || "[]"); return Array.isArray(a) ? a.filter(x => typeof x === "string").slice(0, 5) : []; }catch(e){ return []; } };
      msApi.saveRecent = raw => { const t = String(raw || "").trim(); if(t.length < 2 || t.length > 80) return; try{ localStorage.setItem(RK, JSON.stringify([t, ...recents().filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, 5))); }catch(e){} };
      const EXAMPLES = ["Toyota Camry гибрид до $8000", "Tesla Model Y без резерва", "BMW Флорида на ходу", "электро от 2021 новые", "Ford F-150 Texas timed", "Honda Accord пробег до 60к"];
      const renderEmpty = () => {
        const rc = recents();
        panel.innerHTML = (rc.length ? `<div class="spHeadV1">${escapeHtml(L("Недавние поиски"))}</div>${rc.map((t, k) => `<button type="button" class="spRowV1 spRecentV1" data-rs="r${k}">${escapeHtml(t)}</button>`).join("")}` : "")
          + `<div class="spHeadV1">${escapeHtml(L("Попробуйте"))}</div>${EXAMPLES.map((t, k) => `<button type="button" class="spRowV1" data-rs="e${k}">${escapeHtml(L(t))}</button>`).join("")}`;
        panel._rs = {r:rc, e:EXAMPLES.map(t => L(t))}; panel._sugg = []; panel.hidden = false;
      };
      const render = async () => {
        const raw = inp.value;
        if(!raw.trim()){ renderEmpty(); return; }
        if(parseSmartSearch(raw).vin || parseSmartSearch(raw).lot){ panel.hidden = true; return; }
        await ensureSmartStates();
        const {items, leftover} = smartParse(raw);
        const last = (/([^\s,;]+)$/.exec(raw) || [])[1] || "", ln = sN(last);
        const sugg = [];
        if(ln.length >= 2 && !/[\s,;]$/.test(raw)){
          (manufacturers || []).filter(m => sN(m.name).startsWith(ln) && sN(m.name) !== ln).slice(0, 5).forEach(m => sugg.push({text:m.name, label:`${L("Марка")}: ${m.name}`}));
          (smartStates || []).filter(s => sN(s.name).startsWith(ln) && sN(s.name) !== ln).slice(0, 3).forEach(s => sugg.push({text:s.name.replace(/\b\w/g, c => c.toUpperCase()), label:`${L("Штат / провинция")}: ${s.name.replace(/\b\w/g, c => c.toUpperCase())}`}));
          SM_SUGGEST.filter(([w]) => sN(w).startsWith(ln) && sN(w) !== ln).slice(0, 4).forEach(([w, lab]) => sugg.push({text:w, label:lab.replace(/^(\\S+):/, (m0, k) => L(k) + ":")}));
        }
        const chips = items.map(it => `<span class="spChipV1 sp-${it.type}">${escapeHtml(it.label)}</span>`).join("") + (leftover.length ? `<span class="spChipV1 sp-name">${escapeHtml(L("Название"))}: ${escapeHtml(leftover.join(" "))}</span>` : "");
        panel.innerHTML = `${chips ? `<div class="spHeadV1">${escapeHtml(L("Будет найдено"))}</div><div class="spChipsV1">${chips}</div>` : ""}${sugg.length ? `<div class="spHeadV1">${escapeHtml(L("Подсказки"))}</div>${sugg.map((s, k) => `<button type="button" class="spRowV1" data-sp="${k}">${escapeHtml(s.label)}</button>`).join("")}` : ""}`;
        panel._sugg = sugg; panel.hidden = !panel.innerHTML;
      };
      inp.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(render, 140); });
      inp.addEventListener("focus", () => render());
      inp.addEventListener("keydown", e => { if(e.key === "Escape") panel.hidden = true; });
      document.addEventListener("click", e => { if(!panel.hidden && !panel.contains(e.target) && e.target !== inp) panel.hidden = true; });
      panel.addEventListener("mousedown", e => e.preventDefault());
      panel.addEventListener("click", e => {
        const rs = e.target.closest("[data-rs]");
        if(rs){ const k = rs.dataset.rs; const t = (panel._rs || {})[k[0]]?.[Number(k.slice(1))]; if(t){ inp.value = t; panel.hidden = true; document.getElementById("auctionSearchBtn")?.click(); } return; }
        const b = e.target.closest("[data-sp]"); if(!b) return;
        const s = (panel._sugg || [])[Number(b.dataset.sp)]; if(!s) return;
        inp.value = inp.value.replace(/([^\s,;]+)$/, s.text) + " "; inp.focus(); render();
      });
      msApi.hideSuggest = () => { panel.hidden = true; };
      // Голосовой ввод (Chrome/Safari/Edge): говорите «Toyota Camry до пяти тысяч» — строка разбирается так же, как набранная
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if(SR){
        const mic = document.createElement("button"); mic.type = "button"; mic.className = "spMicV1"; mic.setAttribute("aria-label", L("Голосовой поиск"));
        mic.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg>';
        const wrap = document.createElement("div"); wrap.className = "spWrapV1"; row.insertBefore(wrap, inp); wrap.appendChild(inp); wrap.appendChild(mic);
        let rec = null;
        mic.addEventListener("click", () => {
          if(rec){ try{ rec.stop(); }catch(e){} return; }
          rec = new SR(); rec.lang = {ro:"ro-RO", en:"en-US"}[window.APEX_LANG] || "ru-RU"; rec.interimResults = true; rec.maxAlternatives = 1;
          mic.classList.add("on");
          rec.onresult = ev => { inp.value = Array.from(ev.results).map(r => r[0].transcript).join(" "); if(ev.results[ev.results.length - 1].isFinal){ panel.hidden = true; document.getElementById("auctionSearchBtn")?.click(); } };
          rec.onend = () => { rec = null; mic.classList.remove("on"); };
          rec.onerror = () => { rec = null; mic.classList.remove("on"); };
          try{ rec.start(); }catch(e){ rec = null; mic.classList.remove("on"); }
        });
      }
    })();

    // Generation → generation_id (depends on the selected model)
    setupCombo("filterGenV2", "genMenuV2", () => generations, (opt) => { if(genId) genId.value = opt.id != null ? opt.id : ""; autoApplyFilters(350); });
    genInput?.addEventListener("input", () => { if(genId) genId.value = ""; });

    // Каталог открыт по ссылке (?make=16&model=93&generation=…): в форме стоят только id, а поля
    // показывали «Выбрать марку» — человек не видел, по чему отфильтровано, и не мог сбросить.
    // Подставляем названия и подгружаем зависимые списки.
    async function hydrateNamesFromIds(){
      const mkIds = msIdsOf("filterMakeIdV2"), mdIds = msIdsOf("filterModelIdV2"), gn = genId && genId.value;
      ms.makes = mkIds.map(id => manufacturers.find(m => String(m.id) === id)).filter(Boolean).map(m => ({id:String(m.id), name:m.name}));
      await Promise.all(ms.makes.map(m => ensureModels(m.id)));
      ms.models = mdIds.map(id => { for(const mk of ms.makes){ const f = (modelsCache[mk.id] || []).find(x => x.id === id); if(f) return {id, name:f.name, makeId:mk.id}; } return null; }).filter(Boolean);
      renderMakes(); renderModels();
      if(ms.models.length === 1){
        try{ const r = await api(`/api/auctions?action=generations&model_id=${encodeURIComponent(ms.models[0].id)}`); generations = withGenYears(r.items); }catch(e){ generations = []; }
        if(genInput) setPhV1(genInput, generations.length ? "Любое поколение" : "Поколения не найдены");
        if(gn && genInput && !genInput.value){ const g = generations.find(x => String(x.id) === String(gn)); if(g) genInput.value = g.name; }
      }
    }
    msApi.ready = api(`/api/auctions?action=manufacturers`).then(r => { manufacturers = r.items || []; Promise.resolve(hydrateNamesFromIds()).then(() => renderActiveFilters()).catch(() => {}); }).catch(() => { manufacturers = []; renderMakes(); });

    // Damage, state: mutable arrays — filled from API on load
    let damages = [];
    let states  = [];

    // Damage: sent as text (confirmed filterable by API)
    setupCombo("filterDamageV2", "damageMenuV2", () => damages.filter(d => !damageList().includes(typeof d === "string" ? d : d.name)), opt => {
      const input = document.getElementById("filterDamageV2");
      if(input) input.value = "";
      setDamageList([...damageList(), opt.name]);
      autoApplyFilters(450);
    });
    document.getElementById("damageChipsV1")?.addEventListener("click", e => {
      const b = e.target.closest(".dmgChipV1");
      if(!b) return;
      const l = damageList(); l.splice(Number(b.dataset.i), 1); setDamageList(l); autoApplyFilters(450);
    });


    // State: store state_code (e.g. "CA"), NOT numeric id
    const stateId = document.getElementById("filterStateIdV2");
    setupCombo("filterStateV2", "stateMenuV2", () => states, (opt) => {
      if(stateId) stateId.value = opt.code || String(opt.id || "");
      autoApplyFilters(350);
    });
    document.getElementById("filterStateV2")?.addEventListener("input", () => { if(stateId) stateId.value = ""; });

    // Словари грузим ЛЕНИВО — только при первом открытии соответствующего
    // фильтра, а не веером на старте. Раньше dict=damages тянул все страницы
    // live-API (~6с) прямо на критическом пути каталога и тормозил первый экран.
    const pickedCountries = [...document.querySelectorAll('input[name="country"]:checked')].map(x => x.value);
    const country = pickedCountries.length === 1 ? pickedCountries[0] : "US";
    const lazyDict = (inputId, menuId, url, assign) => {
      const input = document.getElementById(inputId);
      const menu = document.getElementById(menuId);
      if(!input) return;
      let started = false;
      input.addEventListener("focus", () => {
        if(started) return; started = true;
        api(url).then(r => {
          assign(r.items || []);
          // данные приехали позже открытия — перерисовать, если меню ещё открыто
          if(menu && !menu.hidden) input.dispatchEvent(new Event("click"));
        }).catch(() => {});
      });
    };
    lazyDict("filterDamageV2", "damageMenuV2", "/api/auctions?action=usadict&dict=damages&v=3", v => { damages = v; });
    lazyDict("filterStateV2",  "stateMenuV2",  `/api/auctions?action=usadict&dict=states&country=${country}&v=2`, v => { states = v; });
  }

  function bindEvents(){
    // Колесо мыши/тачпад над числовым полем в фокусе меняло значение (ставку,
    // курс) — легко ошибиться. Снимаем фокус: значение не трогается, страница
    // скроллится как обычно.
    document.addEventListener("wheel", event => {
      const t = event.target;
      if(t && t.tagName === "INPUT" && t.type === "number" && document.activeElement === t) t.blur();
    }, {passive:true});

    // Поиск со страницы лота: VIN → фильтр по VIN, номер лота → поиск лота,
    // текст → поиск по названию; уводим в каталог с готовым запросом
    document.addEventListener("submit", event => {
      const form = event.target.closest("[data-detail-search]");
      if(!form) return;
      event.preventDefault();
      const smart = parseSmartSearch(form.querySelector("input")?.value);
      // VIN — сразу VIN-отчёт (ищет и в архиве), как смарт-поиск каталога;
      // фильтр каталога по VIN показал бы пусто для проданных машин
      if(smart.vin){ try{ history.pushState({apexVin:1}, "", `/auctions?vin=${encodeURIComponent(smart.vin)}`); }catch(e){} openVinReport(smart.vin); }
      else if(smart.lot) location.href = `/auctions?q=${encodeURIComponent(smart.lot)}`;
      else if(smart.name) location.href = `/auctions?name=${encodeURIComponent(smart.name)}`;
    });
    // «Поделиться» — системный share на мобильном, буфер обмена на десктопе
    $("#shareCatalogBtn")?.addEventListener("click", async () => {
      const btn = $("#shareCatalogBtn");
      const url = location.origin + withLang(location.pathname + location.search);
      try{
        if(navigator.share){ await navigator.share({title:document.title, url}); return; }
        await navigator.clipboard.writeText(url);
        const label = btn.querySelector("span");
        if(label){ const t = label.textContent; label.textContent = L("Скопировано"); setTimeout(() => { label.textContent = t; }, 1400); }
      }catch(_){}
    });
    // Инфо-баннер: показываем, пока пользователь не закрыл
    (function(){
      const banner = $("#auctionInfoBanner");
      if(!banner) return;
      try{ if(localStorage.getItem("apexAucInfoHidden")) banner.hidden = true; }catch(_){}
      $("#infoCloseBtn")?.addEventListener("click", () => {
        banner.hidden = true;
        try{ localStorage.setItem("apexAucInfoHidden", "1"); }catch(_){}
      });
    })();
    $("#auctionSearchBtn").addEventListener("click", () => { exitDiscovery(); triggerSearch(); });
    ["#auctionSmartSearch"].forEach(selector => {
      $(selector)?.addEventListener("keydown", event => {
        if(event.key === "Enter"){ event.preventDefault(); triggerSearch(); }
      });
    });
    (function initSortDrop(){
      const drop = document.getElementById("sortDropV1");
      const trig = document.getElementById("sortDropTrigV1");
      const menu = document.getElementById("sortDropMenuV1");
      const lbl  = document.getElementById("sortDropLabelV1");
      const inp  = document.getElementById("auctionSort");
      if(!drop) return;
      function setSort(val, silent){
        const opt = menu.querySelector(`[data-sort="${val}"]`);
        if(!opt) return;
        menu.querySelectorAll(".sortOptV1").forEach(el => el.classList.remove("sortOptActiveV1"));
        opt.classList.add("sortOptActiveV1");
        lbl.textContent = opt.textContent.trim();
        inp.value = val;
        if(!silent){ exitDiscovery(); state.page = 1; state.displayPage = 1; instantListFeedback(); loadLots(); }
      }
      const urlSort = new URLSearchParams(location.search).get("sort");
      if(urlSort) setSort(urlSort, true);
      // 25.12.2026 (Федор: «окно сортировки заходит за пределы экрана»): меню ставим по месту — прижимаем к правому краю, если не влезает вправо,
      // и ограничиваем высоту доступным местом (при нехватке места снизу открываем вверх), чтобы последние пункты не уезжали за экран.
      const placeSortMenu = () => {
        menu.classList.remove("sortMenuRightV1", "sortMenuUpV1"); menu.style.maxHeight = "";
        const vw = document.documentElement.clientWidth, vh = window.innerHeight, tr = trig.getBoundingClientRect();
        const mw = menu.offsetWidth || 240;
        if(tr.left + mw > vw - 8) menu.classList.add("sortMenuRightV1");
        const below = vh - tr.bottom - 14, above = tr.top - 14;
        if(below < 260 && above > below){ menu.classList.add("sortMenuUpV1"); menu.style.maxHeight = Math.max(180, Math.min(420, above)) + "px"; }
        else menu.style.maxHeight = Math.max(180, Math.min(420, below)) + "px";
      };
      trig.addEventListener("click", e => { e.stopPropagation(); drop.classList.toggle("openV1"); menu.hidden = !menu.hidden; if(!menu.hidden) placeSortMenu(); });
      window.addEventListener("resize", () => { if(!menu.hidden) placeSortMenu(); });
      document.addEventListener("click", e => { if(!drop.contains(e.target)){ drop.classList.remove("openV1"); menu.hidden = true; } });
      menu.addEventListener("click", e => {
        const opt = e.target.closest(".sortOptV1");
        if(!opt || opt.classList.contains("sortOptActiveV1")) return;
        setSort(opt.dataset.sort);
        drop.classList.remove("openV1"); menu.hidden = true;
      });
    }());
    document.querySelectorAll("[data-auction-switch]").forEach(button => {
      button.addEventListener("click", () => {
        document.querySelectorAll("[data-auction-switch]").forEach(item => item.classList.remove("active"));
        button.classList.add("active");
        state.auction = button.dataset.auctionSwitch;
        exitDiscovery(); state.page = 1; state.displayPage = 1;
        loadLots();
      });
    });
    document.querySelectorAll("[data-tab]").forEach(button => {
      button.addEventListener("click", () => {
        document.querySelectorAll("[data-tab]").forEach(item => item.classList.remove("active"));
        button.classList.add("active");
        state.tab = button.dataset.tab || "all";
        exitDiscovery(); state.page = 1; state.displayPage = 1;
        loadLots();
      });
    });
    // Быстрые фильтры-чипы (только телефон): одним тапом то, что чаще всего ищут; те же поля формы, что в шторке фильтров.
    {
      const F = sel => [...document.querySelectorAll(sel)];
      const boxOn = (name, vals) => F(`#auctionFiltersForm input[name="${name}"]`).filter(x => !vals || vals.includes(x.value));
      const CHIPS = [
        {key:"clean", label:"Без перекупов", on:() => boxOn("smart").some(x => x.checked), set:v => boxOn("smart").forEach(x => { x.checked = v; })},
        {key:"ev", label:"Электро и гибриды", on:() => boxOn("fuel", ["2","3","5"]).some(x => x.checked) && !boxOn("fuel", ["1","4"]).some(x => x.checked), set:v => { boxOn("fuel").forEach(x => { x.checked = v && ["2","3","5"].includes(x.value); }); }},
        {key:"ins", label:"Страховые", on:() => boxOn("sellerKind", ["1"]).some(x => x.checked), set:v => boxOn("sellerKind").forEach(x => { x.checked = v && x.value === "1"; })},
        {key:"runs", label:"Заводятся и едут", on:() => boxOn("condition", ["0"]).some(x => x.checked), set:v => boxOn("condition").forEach(x => { x.checked = v && x.value === "0"; })},
        {key:"ban", label:"Без запретов экспорта", on:() => boxOn("noBan").some(x => x.checked), set:v => boxOn("noBan").forEach(x => { x.checked = v; })}
      ];
      const bar = document.createElement("div");
      bar.className = "quickChipsV1"; bar.id = "quickChipsV1"; bar.setAttribute("role", "group"); bar.setAttribute("aria-label", L("Быстрые фильтры"));
      bar.innerHTML = CHIPS.map(c => `<button type="button" class="qChipV1" data-qchip="${c.key}" aria-pressed="false">${escapeHtml(L(c.label))}</button>`).join("");
      const tb = document.querySelector(".auctionToolbarV2");
      if(tb && tb.parentNode) tb.parentNode.insertBefore(bar, tb);
      window.syncQuickChips = function(){ bar.querySelectorAll("[data-qchip]").forEach(b => { const c = CHIPS.find(x => x.key === b.dataset.qchip); const on = c && c.on(); b.classList.toggle("active", !!on); b.setAttribute("aria-pressed", on ? "true" : "false"); }); };
      bar.addEventListener("click", e => {
        const b = e.target.closest("[data-qchip]"); if(!b) return;
        const c = CHIPS.find(x => x.key === b.dataset.qchip); if(!c) return;
        if(["archived", "favorites"].includes(state.tab) && c.key !== "ban"){ state.tab = "all"; document.querySelectorAll("[data-tab]").forEach(item => item.classList.toggle("active", item.dataset.tab === "all")); }
        c.set(!c.on()); window.syncQuickChips();
        state.page = 1; state.displayPage = 1; exitDiscovery();
        $("#auctionFiltersForm").requestSubmit();
      });
      window.syncQuickChips();
    }
    document.getElementById("quickDealV1")?.addEventListener("click", () => {
      const cb = document.querySelector('#auctionFiltersForm input[name="deal"]'); if(!cb) return;
      const turnOn = !cb.checked;
      cb.checked = turnOn;
      if(!turnOn) document.querySelectorAll('#auctionFiltersForm input[name="dealType"]').forEach(x => { x.checked = false; });
      const sel = $("#auctionSort");
      if(sel){
        const key = turnOn ? "deal_best" : "soon";
        sel.value = key;
        const opt = document.querySelector(`#sortDropMenuV1 .sortOptV1[data-sort="${key}"]`);
        const lbl = document.getElementById("sortDropLabelV1"); if(lbl && opt) lbl.textContent = opt.textContent.trim();
        document.querySelectorAll("#sortDropMenuV1 .sortOptV1").forEach(el => el.classList.toggle("sortOptActiveV1", el.dataset.sort === key));
      }
      if(turnOn && ["archived", "favorites"].includes(state.tab)){
        state.tab = "all";
        document.querySelectorAll("[data-tab]").forEach(item => item.classList.toggle("active", item.dataset.tab === "all"));
      }
      syncQuickDeal();
      state.page = 1; state.displayPage = 1; exitDiscovery();
      $("#auctionFiltersForm").requestSubmit();
    });
    // «Уведомлять о выгодных в Telegram» (подписка на фильтр deal=1 с текущими марками/бюджетом/типами; уведомления — о лотах, которые СТАЛИ выгодными)
    document.getElementById("dealSubBtnV1")?.addEventListener("click", () => {
      const p = new URLSearchParams(alertQs());
      ["page", "per_page", "sort", "tab"].forEach(k => p.delete(k));
      p.set("deal", "1");
      const types = [...document.querySelectorAll('#auctionFiltersForm input[name="dealType"]:checked')].map(x => x.value);
      if(types.length) p.set("dealType", types.join(",")); else p.delete("dealType");
      const nm = [L("Выгодные лоты")].concat(activeChips.map(c => c.label).filter(l => !/выгодн|deal/i.test(l))).join(" · ").slice(0, 110);
      alertSubscribe("search", {qs:p.toString(), name:nm});
    });
    document.getElementById("quickTimedV1")?.addEventListener("click", () => {
      const btn = document.getElementById("quickTimedV1"), on = btn.classList.contains("active");
      document.querySelectorAll('input[name="saleStatus"]').forEach(x => { x.checked = false; });
      // Timed: сортировка от свежих годов к старым (Федор 25.09.2026); при выключении возвращаем прежнюю.
      const setSort = key => {
        const sel = $("#auctionSort"); if(!sel) return;
        sel.value = key;
        const opt = document.querySelector(`#sortDropMenuV1 .sortOptV1[data-sort="${key}"]`);
        const lbl = document.getElementById("sortDropLabelV1"); if(lbl && opt) lbl.textContent = opt.textContent.trim();
        document.querySelectorAll("#sortDropMenuV1 .sortOptV1").forEach(el => el.classList.toggle("sortOptActiveV1", el.dataset.sort === key));
      };
      if(on){ setSort(state.sortBeforeTimed || "soon"); state.sortBeforeTimed = ""; }
      else{ state.sortBeforeTimed = $("#auctionSort")?.value || "soon"; setSort("year_desc"); }
      if(!on){
        const t = document.querySelector('input[name="saleStatus"][value="timed"]'); if(t) t.checked = true;
        if(["archived", "favorites"].includes(state.tab)){   // Timed бывает только у текущих торгов
          state.tab = "all";
          document.querySelectorAll("[data-tab]").forEach(item => item.classList.toggle("active", item.dataset.tab === "all"));
        }
      }
      syncQuickTimed();
      state.page = 1; state.displayPage = 1; exitDiscovery();
      $("#auctionFiltersForm").requestSubmit();
    });
    $("#auctionFiltersForm").addEventListener("submit", event => {
      event.preventDefault();
      exitDiscovery(); state.page = 1; state.displayPage = 1;
      if(!state.keepDrawer) document.body.classList.remove("filtersOpenV1");
      state.keepDrawer = false;
      // Timed-очередь живёт часами — сортируем по времени окончания,
      // как IAAI («Auction Date: Soonest First»), если стоит дефолтный сорт
      // Правило Федора (22.09.2026): «Рекомендованные» — только для витрины без фильтров.
      // Как только пользователь применил любой фильтр — сортируем по ближайшим торгам.
      const fp = formParams(); ["auction","tab","sort","page","per_page"].forEach(k => fp.delete(k));
      const anyFilter = [...fp.keys()].length > 0;
      const saleVal = [...document.querySelectorAll('input[name="saleStatus"]:checked')].some(x => x.value === "timed");
      if((anyFilter || saleVal) && $("#auctionSort").value === "smart"){
        $("#auctionSort").value = "soon";
        const lbl = document.getElementById("sortDropLabelV1");
        if(lbl) lbl.textContent = "Скоро торги";
        document.querySelectorAll("#sortDropMenuV1 .sortOptV1").forEach(el => el.classList.toggle("sortOptActiveV1", el.dataset.sort === "soon"));
      }
      loadLots();
    });
    document.querySelector('#auctionFiltersForm [name="budget"]')?.addEventListener("change", () => autoApplyFilters(150));
    document.getElementById("smartSelV1")?.addEventListener("change", () => autoApplyFilters(150));
    // Все контролы фильтра применяются сразу (десктоп и шторка телефона): галочки, числа (год/пробег/объём/цена), ползунки, даты, строка поиска.
    // Числа и текст — с паузой, чтобы не искать по «2» на пути к «2021»; ползунок — когда отпустили.
    const filtersForm = $("#auctionFiltersForm");
    filtersForm.addEventListener("change", e => {
      const t = e.target;
      if(t.name === "smart" || t.id === "smartSelV1" || t.name === "budget") return;   // у них свои обработчики выше
      if(t.closest(".optV2")){ autoApplyFilters(450); return; }
      if(t.matches('input[type="range"]')){ autoApplyFilters(300); return; }
      if(t.matches('input[type="number"], input[type="date"]')){ autoApplyFilters(200); return; }
    });
    filtersForm.addEventListener("input", e => {
      const t = e.target;
      if(t.matches('input[type="number"]') && t.name !== "budget") autoApplyFilters(1000);
      else if(t.name === "q") autoApplyFilters(900);
      else if((t.id === "filterStateV2" || t.id === "filterGenV2") && t.value === "") autoApplyFilters(500);   // стёрли штат/поколение — снять фильтр
    });
    document.getElementById("activeFiltersV1")?.addEventListener("click", e => {
      const chip = e.target.closest(".afChipV1");
      if(chip){
        const c = activeChips[Number(chip.dataset.af)];
        if(!c) return;
        c.remove();
        state.page = 1; state.displayPage = 1;
        loadLots();
        return;
      }
      if(e.target.closest("#afClearV1")){ $("#resetFiltersBtn").click(); return; }
      if(e.target.closest("#afBellV1")){ alertSubscribe("search", {qs:alertQs(), name:searchAlertName()}); return; }
      if(e.target.closest("#afFavBellV1")){
        const lots = favList().filter(alertable).map(l => ({id:l.id, title:lotTitle(l), saleDate:l.auctionDate, vin:l.vin || ""}));
        alertSubscribe("lot", {lots}, () => alertLotMark(lots.map(l => l.id)));
        return;
      }
      const sv = e.target.closest("#afSaveV1");
      if(sv){
        const ok = saveCurrentSearch();
        const old = sv.textContent;
        sv.textContent = ok ? L("Сохранено ✓") : old;
        setTimeout(() => { sv.textContent = old; }, 1600);
      }
    });
    // 08.10.2026 (Федор: «не вижу свои подписки, нет такой кнопки») — единственный вход был последней
    // вкладкой в горизонтально скроллящемся на мобильной ряду вкладок (`.auctionTabsV1`, затухает справа,
    // см. «Мобильная v2» в CLAUDE.md) — реально существовал, но практически не обнаруживался на телефоне.
    // Добавлена вторая, всегда видимая кнопка-колокольчик рядом с «Поделиться» в шапке каталога. 08.10.2026
    // (Федор: «запутал сохранённые поиски и сохранённые машины, сделай одну кнопку») — старая вкладка
    // в ряду статусов убрана совсем, остаётся только эта.
    function toggleSavedPanel(){
      const panel = document.getElementById("savedPanelV1"), btn = document.getElementById("savedQuickBtnV1");
      if(!panel) return;
      const open = panel.hidden;
      if(open) renderSavedPanel();
      panel.hidden = !open;
      if(btn){ btn.classList.toggle("active", open); btn.setAttribute("aria-expanded", String(open)); }
      if(open) setTimeout(() => panel.scrollIntoView({behavior:"smooth", block:"nearest"}), 60);
    }
    document.getElementById("savedQuickBtnV1")?.addEventListener("click", toggleSavedPanel);
    document.getElementById("savedPanelV1")?.addEventListener("change", e => {
      if(!e.target.closest("[data-pref]")) return;
      const prefs = {};
      document.querySelectorAll("#svAlertsV1 [data-pref]").forEach(c => { prefs[c.dataset.pref] = c.checked; });
      api("/api/auctions?action=alertprefs", {method:"POST", body:{token:alertTokenGet(), prefs}}).catch(() => {});
    });
    document.getElementById("savedPanelV1")?.addEventListener("click", e => {
      const alDel = e.target.closest("[data-al-del]");
      if(alDel){
        api("/api/auctions?action=alertdel", {method:"POST", body:{token:alertTokenGet(), id:Number(alDel.dataset.alDel)}}).then(() => { loadAlertSubsInto(document.getElementById("svAlertsV1")); updateSavedCount(); }).catch(() => {});
        return;
      }
      const del = e.target.closest("[data-sv-del]");
      const list = savedLoad();
      if(del){ list.splice(Number(del.dataset.svDel), 1); savedStore(list); updateSavedCount(); renderSavedPanel(); return; }
      const open = e.target.closest("[data-sv-open]");
      if(open && list[Number(open.dataset.svOpen)]) location.href = `${location.pathname}?${list[Number(open.dataset.svOpen)].qs}`;
    });
    updateSavedCount();
    function clearAllFilters(soft){
      $("#auctionFiltersForm").reset();
      // Скрытые ID комбо-фильтров form.reset() не чистит — фильтр «залипал»
      ["filterMakeIdV2","filterModelIdV2","filterGenIdV2","filterMakeV2","filterModelV2","filterGenV2","filterStateIdV2","filterStateV2"].forEach(id => {
        const el = document.getElementById(id);
        if(el) el.value = "";
      });
      msApi.reset();
      setDamageList([]);
      const dInp = document.getElementById("filterDamageV2"); if(dInp) dInp.value = "";
      if(!soft){ const input = $("#auctionSmartSearch"); if(input) input.value = ""; }
      document.querySelectorAll(".dateQuickV2 button.active").forEach(b => b.classList.remove("active"));
      document.querySelectorAll("[data-range]").forEach(range => { if(range._refresh) range._refresh(); });
      if(!soft){
        state.auction = "all";
        document.querySelectorAll("[data-auction-switch]").forEach(b => b.classList.toggle("active", b.getAttribute("data-auction-switch") === "all"));
      }
    }
    msApi.clearAll = clearAllFilters;
    $("#resetFiltersBtn").addEventListener("click", () => {
      clearAllFilters(false);
      state.page = 1; state.displayPage = 1;
      loadLots();
    });
    document.getElementById("paginationV1")?.addEventListener("click", e => {
      if(e.target.id === "pgLoadMoreBtn"){
        // На телефоне (серверная пагинация) hasMore из ответа может быть false, хотя страниц ещё много — смотрим на total
        const moreSrv = mobileInf() && state.page < MAX_SERVER_PAGES && state.page * SERVER_PAGE_SIZE < (state.total || 0);
        if(state.loading || (!state.hasMore && !moreSrv)) return;
        // Мгновенная обратная связь: подгрузка может занять несколько секунд
        e.target.disabled = true;
        e.target.textContent = "Загружаем…";
        state.page++;
        loadLots({append: true});
        return;
      }
      const btn = e.target.closest(".pgBtnV1");
      if(!btn || btn.disabled || btn.classList.contains("pgActiveV1")) return;
      const page = parseInt(btn.dataset.page);
      if(!page || page < 1) return;
      if(isServerPaging()){
        state.page = page; state.displayPage = 1;
        const top = document.getElementById("auctionCards")?.offsetTop ?? 0;
        window.scrollTo({top: Math.max(0, top - 80), behavior:"smooth"});
        loadLots();
        return;
      }
      const loadedPages = Math.ceil(state.items.length / state.displayPageSize);
      if(page > loadedPages && state.hasMore){
        state.page++;
        state.displayPage = page;
        loadLots({append: true});
        return;
      }
      state.displayPage = page;
      const cardsTop = document.getElementById("auctionCards")?.offsetTop ?? 0;
      window.scrollTo({top: Math.max(0, cardsTop - 80), behavior:"smooth"});
      renderCards();
    });
    const sidebar = $("#auctionFilters");
    function openFiltersDrawer(){ document.body.classList.add("filtersOpenV1"); }
    function closeFiltersDrawer(){ document.body.classList.remove("filtersOpenV1"); }
    $("#openFiltersBtn").addEventListener("click", openFiltersDrawer);
    $("#searchSettingsBtn")?.addEventListener("click", openFiltersDrawer);
    $("#closeFiltersBtn").addEventListener("click", closeFiltersDrawer);
    document.addEventListener("click", e => { if(e.target === document.body && document.body.classList.contains("filtersOpenV1")) closeFiltersDrawer(); });   // клик по затемнению
    document.addEventListener("click", event => {
      const warn = event.target.closest("[data-sold-warn]");
      if(warn){
        event.stopPropagation();
        const hide = event.target.closest("[data-sold-hide]");
        if(hide){ event.preventDefault(); try{ sessionStorage.setItem("soldWarnHide:" + hide.dataset.soldHide, "1"); }catch(e){} warn.remove(); }
        return;   // ссылка «Предыдущий аукцион» — обычный переход
      }
      const slideBtn = event.target.closest(".dbSlideBtn");
      if(slideBtn){
        event.preventDefault();
        event.stopPropagation();
        const card = slideBtn.closest(".dbPhoto");
        if(!card) return;
        stepCardPhoto(card, parseInt(slideBtn.dataset.dir) || 1);
        return;
      }
      const copyEl = event.target.closest("[data-copy]");
      if(copyEl){
        event.preventDefault();
        event.stopPropagation();
        const val = copyEl.dataset.copy || "";
        const done = () => { copyEl.classList.add("copiedV1"); setTimeout(() => copyEl.classList.remove("copiedV1"), 1100); };
        if(navigator.clipboard && navigator.clipboard.writeText){
          navigator.clipboard.writeText(val).then(done).catch(() => {
            const ta = document.createElement("textarea"); ta.value = val; document.body.appendChild(ta); ta.select();
            try{ document.execCommand("copy"); }catch(e){} ta.remove(); done();
          });
        }else{
          const ta = document.createElement("textarea"); ta.value = val; document.body.appendChild(ta); ta.select();
          try{ document.execCommand("copy"); }catch(e){} ta.remove(); done();
        }
        return;
      }
      const expBtn = event.target.closest(".dbExpandV1");
      if(expBtn){
        event.preventDefault();
        const card = expBtn.closest(".dbCard");
        const open = card.classList.toggle("dbOpenV1");
        expBtn.textContent = open ? "Свернуть" : "Развернуть";
        return;
      }
      const pastTg = event.target.closest("[data-past-toggle]");
      if(pastTg){
        const wrap = pastTg.closest("[data-past-wrap]"), panel = wrap && wrap.querySelector(".dPastPanelV1");
        if(panel){
          const open = panel.hidden;
          panel.hidden = !open;
          pastTg.setAttribute("aria-expanded", open ? "true" : "false");
          pastTg.textContent = L(open ? "Скрыть прошлые торги" : "Показать прошлые торги");
          if(open) track("past_auctions_open");
        }
        return;
      }
      const histMore = event.target.closest("[data-hist-more]");
      if(histMore){
        const total = Number(histMore.dataset.histTotal) || 0;
        const rows = [...(histMore.closest(".dSec")?.querySelectorAll(".histRowV1") || [])];
        const isOpen = histMore.dataset.histOpen === "1";
        if(isOpen){
          rows.forEach((r, i) => r.classList.toggle("histHiddenV1", i >= HIST_VISIBLE));
          histMore.textContent = `${L("Показать все")} (${total})`;
          histMore.dataset.histOpen = "0";
        }else{
          rows.forEach(r => r.classList.remove("histHiddenV1"));
          histMore.textContent = L("Скрыть");
          histMore.dataset.histOpen = "1";
        }
        return;
      }
      const bellBtn = event.target.closest("[data-alert-lot]");
      if(bellBtn){
        event.preventDefault();
        event.stopPropagation();
        const id = bellBtn.dataset.alertLot;
        if(alertLots().has(String(id))){ alertUnsubscribeLot(id); return; }    // 04.11.2026: повторный клик по колокольчику = отписка, не повторная подписка
        const lot = state.items.find(l => String(l.id) === String(id)) || (state.selectedLot && String(state.selectedLot.id) === String(id) ? state.selectedLot : null);
        if(lot) alertSubscribe("lot", {lots:[{id:String(lot.id), title:lotTitle(lot), saleDate:lot.auctionDate, vin:lot.vin || ""}]}, () => alertLotMark([String(lot.id)]));
        return;
      }
      const favBtn = event.target.closest("[data-fav]");
      if(favBtn){
        event.preventDefault();
        event.stopPropagation();
        const id = favBtn.dataset.fav;
        const lot = state.items.find(l => String(l.id) === String(id)) || (state.selectedLot && String(state.selectedLot.id) === String(id) ? state.selectedLot : null);
        if(lot){
          const on = favToggle(lot);
          favBtn.classList.toggle("is-fav", on);
          const label = favBtn.querySelector("span");
          if(label) label.innerHTML = on ? dualLbl("В избранном", "В избранном") : dualLbl("В избранное", "Избранное");
          if(state.tab === "favorites") renderFavorites();
        }
        return;
      }
      if(event.target.closest("#openFiltersBtn")) document.body.classList.add("filtersOpenV1");
      if(event.target.closest("#searchSettingsBtn")) document.body.classList.add("filtersOpenV1");
      if(event.target.closest("#closeFiltersBtn")) document.body.classList.remove("filtersOpenV1");
      const odoBtn = event.target.closest("[data-odo-unit]");
      if(odoBtn){
        const wrap = odoBtn.closest("details");
        wrap.querySelectorAll("[data-odo-unit]").forEach(b => b.classList.toggle("active", b === odoBtn));
        const range = wrap.querySelector("[data-range]");
        if(range && range._refresh) range._refresh();
      }
      // Клик в любое место поля даты открывает системный календарь,
      // а не только по маленькой иконке справа.
      const dateInput = event.target.closest('input[type="date"]');
      if(dateInput && typeof dateInput.showPicker === "function"){
        try{ dateInput.showPicker(); }catch(e){ /* без жеста/фокуса браузер может отказать — не страшно */ }
      }
      const dq = event.target.closest("[data-date-range]");
      if(dq){
        const form = $("#auctionFiltersForm");
        const pad = n => String(n).padStart(2, "0");
        const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const from = new Date(); from.setHours(0, 0, 0, 0);
        const to = new Date(from);
        const kind = dq.dataset.dateRange;
        if(kind === "tomorrow"){ from.setDate(from.getDate() + 1); to.setDate(to.getDate() + 1); }
        else if(kind === "week"){ to.setDate(to.getDate() + 7); }
        else if(kind === "nextweek"){ from.setDate(from.getDate() + 7); to.setDate(to.getDate() + 14); }
        else if(kind === "yesterday"){ from.setDate(from.getDate() - 1); to.setDate(to.getDate() - 1); }
        else if(/^past(7|30|90)$/.test(kind)){ from.setDate(from.getDate() - Number(kind.slice(4))); }   // архив: «за последние N дней»
        if(form.auctionDateFrom) form.auctionDateFrom.value = fmt(from);
        if(form.auctionDateTo) form.auctionDateTo.value = fmt(to);
        dq.closest(".dateQuickV2").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === dq));
        autoApplyFilters(200);   // с 22.12.2026 все быстрые даты применяются сразу
      }
      const leadButton = event.target.closest("[data-lead]");
      if(leadButton){
        const lot = state.items.find(item => item.id === leadButton.dataset.lead) || state.selectedLot;
        if(lot) openLead(lot, {bid: leadButton.hasAttribute("data-bid")});
      }
      const bidMode = event.target.closest("[data-bid-mode]");
      if(bidMode && state.selectedLot){
        document.querySelectorAll("[data-bid-mode]").forEach(item => item.classList.remove("active"));
        bidMode.classList.add("active");
        const input = $("#lotBidInput");
        if(bidMode.dataset.bidMode === "current") input.value = state.selectedLot.currentBid || "";
        if(bidMode.dataset.bidMode === "buy") input.value = state.selectedLot.buyNow || "";
        input.focus();
        updateLotCalculator();
      }
      const bidStep = event.target.closest("[data-bid-step]");
      if(bidStep && $("#lotBidInput")){
        const input = $("#lotBidInput");
        const dir = Number(bidStep.dataset.bidStep) < 0 ? -1 : 1;
        const cur = Number(input.value || 0);
        // Шаг ставки: до $25k — по $100, свыше — по $250. При уменьшении с
        // порога шаг берём по целевому уровню (25000 → 24900, не 24750).
        const step = (dir > 0 ? cur >= 25000 : cur > 25000) ? 250 : 100;
        input.value = Math.max(0, cur + dir * step);
        updateLotCalculator();
      }
      if(event.target.closest("[data-copy-calc]")) copyCalculation();
      if(event.target.closest("[data-share-calc]")) shareCalcImage();
      const calcToggle = event.target.closest("[data-calc-toggle]");
      if(calcToggle){
        const key = calcToggle.dataset.calcToggle;
        const sec = calcToggle.closest("[data-calc-sec]");
        if(calcClosedSecs.has(key)) calcClosedSecs.delete(key); else calcClosedSecs.add(key);
        sec?.classList.toggle("calcClosedV1", calcClosedSecs.has(key));
      }
      const shareBtn = event.target.closest("[data-share-page]");
      if(shareBtn){
        (async () => {
          const url = location.origin + withLang(location.pathname + location.search);
          try{
            if(navigator.share){ await navigator.share({title:document.title, url}); return; }
            await navigator.clipboard.writeText(url);
            const label = shareBtn.querySelector("span");
            if(label){ const old = label.textContent; label.textContent = L("Скопировано"); setTimeout(() => { label.textContent = old; }, 1600); }
          }catch(e){}
        })();
      }
      const thumb = event.target.closest("[data-detail-image]");
      if(thumb){
        if($("#detailMainImage")) $("#detailMainImage").src = thumb.dataset.detailImage;
        state.detailIndex = Number(thumb.dataset.detailIndex || 0);
        document.querySelectorAll(".detailThumbsV1 .dThumbV2").forEach(t => t.classList.remove("isActiveThumbV2"));
        thumb.classList.add("isActiveThumbV2");
      }
      // Lightbox controls
      if(event.target.closest("[data-lb-copy]")){ lbCopyLink(); return; }
      if(event.target.closest("[data-lb-prev]")){ lbMove(-1); return; }
      if(event.target.closest("[data-lb-next]")){ lbMove(1); return; }
      if(event.target.closest("[data-lb-close]")){ closeLightbox(); return; }
      if(lbClickedOutside(event)){ closeLightbox(); return; }
      const galStep = event.target.closest("[data-gal-step]");
      if(galStep){
        // Листание главного фото стрелками — без открытия лайтбокса
        const imgs = state.detailImages || [];
        if(imgs.length > 1){
          state.detailIndex = ((state.detailIndex || 0) + Number(galStep.dataset.galStep) + imgs.length) % imgs.length;
          const main = $("#detailMainImage");
          if(main) main.src = imgs[state.detailIndex];
          document.querySelectorAll(".detailThumbsV1 .dThumbV2").forEach(t => t.classList.toggle("isActiveThumbV2", Number(t.dataset.detailIndex) === state.detailIndex));
        }
        return;
      }
      if(event.target.closest("[data-open-video]")){
        const media = state.detailMedia || [];
        const vi = media.findIndex(m => m.type === "video");
        if(vi >= 0) openLightbox(media, vi);
        return;
      }
      if(event.target.closest("[data-open-pano]")){
        const media = state.detailMedia || [];
        const pi = media.findIndex(m => m.type === "pano" || m.type === "spin");
        if(pi >= 0) openLightbox(media, pi);
        return;
      }
      if(event.target.closest("[data-lb-open]")){
        openLightbox(state.detailMedia || state.detailImages || [], state.detailIndex || 0);
        return;
      }
      if(event.target.closest("[data-close-lead]") || event.target.id === "leadModal") closeLead();
      const rb = event.target.closest("[data-lot-rules]");
      if(rb && window.ApexCalc){
        ApexCalc.setCustomsRules(rb.dataset.lotRules);
        try{ localStorage.setItem("apexCustomsRulesV1", rb.dataset.lotRules); }catch(_){}
        paintLotRules();
        updateLotCalculator();
      }
    });
    document.addEventListener("input", event => {
      if(event.target.closest("[data-calc-input]")){ updateLotCalculator(); trackCalcUse(); }
      const noteEl = event.target.closest("[data-note]");
      if(noteEl) noteSaveDebounced(noteEl.dataset.note, noteEl.value);
    });
    document.addEventListener("change", event => {
      if(event.target.closest("[data-calc-input]")){ updateLotCalculator(); trackCalcUse(); }
    });
    document.addEventListener("keydown", event => {
      const lbOpen = document.getElementById("lotLightbox") && !document.getElementById("lotLightbox").hidden;
      if(lbOpen){
        if(event.key === "Escape"){ closeLightbox(); return; }
        if(event.key === "ArrowLeft"){ lbMove(-1); return; }
        if(event.key === "ArrowRight"){ lbMove(1); return; }
      }
      if(event.key === "Escape") closeLead();
    });
    // Видео в лайтбоксе могли открыть в НАТИВНЫЙ fullscreen (кнопка самих controls браузера) — Escape там
    // сначала выходит из fullscreen (это делает сам браузер), а наш лайтбокс остаётся открытым «под» ним.
    // Как только fullscreen снят — закрываем весь лайтбокс сразу, одним нажатием Escape, а не оставляем
    // пользователя разбираться, почему экран «не закрылся» с первого раза.
    document.addEventListener("fullscreenchange", () => {
      if(document.fullscreenElement) return;
      const el = document.getElementById("lotLightbox");
      if(el && !el.hidden && document.querySelector("#lbStage video")) closeLightbox();
    });
    $("#auctionLeadForm").addEventListener("submit", submitLead);
  }

  // Fire-and-forget пинг синхронизации каталога: сайт сам поддерживает базу
  // лотов свежей от трафика (endpoint защищён локом, чаще раза в ~5 мин не сработает).
  // Синк базы лотов запускает только GitHub Actions (hourly) — веб-пинг убран:
  // посетитель триггерил импорт, Supabase занималась записью и каталог
  // открывался по 7-8 секунд вместо одной.
  async function initAuctions(){
    closeLead();
    bindEvents();
    initRanges();
    initCarData();
    updateFavCount();
    updateSavedCount();
    const isDetail = await loadDetailFromUrl();
    if(!isDetail){
      // Вход по ссылке /auctions?vin=… — сразу VIN-отчёт (ищет и в архиве),
      // а не фильтр каталога, который пуст для проданных машин
      const vinParam = new URLSearchParams(location.search).get("vin");
      if(vinParam && parseSmartSearch(vinParam).vin){
        // Та же логика, что у ?q=<лот> ниже — холодный заход заменяет адрес, не пушит новую запись.
        openVinReport(vinParam, {replaceUrl:true});
        return;
      }
      // Вход по ссылке /auctions?q=<номер лота> — сразу страница лота
      const qParam = new URLSearchParams(location.search).get("q");
      if(qParam && parseSmartSearch(qParam).lot){
        const inp = $("#auctionSmartSearch");
        if(inp) inp.value = qParam;
        // Холодный заход по /auctions?q=<лот> — адрес сразу заменяем на канонический, не пушим
        // новую запись (см. комментарий в renderDetail — иначе «Назад» зацикливается на себя).
        openLotByNumber(parseSmartSearch(qParam).lot, {replaceUrl:true});
        return;
      }
      restoreFromUrl();
      try{
        const snap = readBackSnap();
        if(sessionStorage.getItem(BACK_FLAG) && snap && snap.href === location.pathname + location.search) pendingScrollRestore = snap.y;
        sessionStorage.removeItem(BACK_FLAG);
      }catch(e){}
      // 17.12.2026: ссылка с текстом (/auctions?q=тойота+камри — из поиска в шапке): марка, модель, год → фильтры (по индексам),
      // иначе весь запрос уходит поиском по названию на 700k лотов и упирается в таймаут («catalog busy»). Остаток слов — в строку поиска.
      try{
        const sp = String($("#auctionSmartSearch")?.value || "").trim();
        const ps = parseSmartSearch(sp);
        if(sp && !ps.vin && !ps.lot && msApi.applySmart && msApi.hasSmartItems){
          const wait = ms => new Promise(r => setTimeout(r, ms));
          await Promise.race([Promise.resolve(msApi.ready), wait(3500)]);
          await Promise.race([msApi.applySmart(sp), wait(5000)]);
          const f0 = $("#auctionFiltersForm");   // q/name из адреса — это тот же текст: фильтры уже применены, в поиск по названию он не нужен
          if(f0){ ["q", "name"].forEach(k => { if(f0.elements[k] && f0.elements[k].type !== "radio") try{ f0.elements[k].value = ""; }catch(e){} }); }
        }
      }catch(e){}
      loadLots();
    }
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", () => { initAuctions(); fetchLiveRates(); });
  }else{
    initAuctions();
    fetchLiveRates();
  }
})();
