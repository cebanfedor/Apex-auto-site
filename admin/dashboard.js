/* Админка → главная: дашборд сайта (16.12.2026). Данные — GET /api/track?view=dash&days=N (RPC site_dashboard + заявки).
   Посетитель = анонимный хэш за сутки (без cookie), поэтому «посетители» — сумма уникальных по дням; «визит» = серия просмотров без пауз > 30 мин. */
(function(){
  "use strict";
  const e = escapeHtml, N = n => Number(n || 0).toLocaleString("ru-RU");
  const DAYS_KEY = "apexDashDaysV1";
  let days = (() => { try{ const v = Number(localStorage.getItem(DAYS_KEY)); return [1, 7, 14, 30].includes(v) ? v : 7; }catch(_){ return 7; } })();
  let metric = "visitors", data = null, busy = false, timer = null, loadedAt = 0;
  const MET = {visitors:["Посетители", "#4f46e5"], views:["Просмотры", "#2563eb"], sessions:["Визиты", "#0d9488"]};
  const DOW = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  const DEV = {m:["📱", "Телефон", "#4f46e5"], d:["💻", "Компьютер", "#f59e0b"], t:["📟", "Планшет", "#0d9488"]};
  const EVN = {search_q:"Поиск в каталоге", search_zero:"Поиск без результата", fav_add:"Добавили в избранное", alert_lot:"Подписались на лот", alert_search:"Подписались на поиск",
    alert_connected:"Подключили Telegram", save_search:"Сохранили поиск", calc_use:"Считали в калькуляторе", dest_pick:"Выбрали порт доставки", calc_result:"Получили расчёт", calc_share:"Поделились расчётом",
    lead_open:"Открыли форму заявки", lead_sent:"Отправили заявку", contact_click:"Нажали на контакт", wizard_start:"Начали «Подбери мне»", wizard_done:"Прошли «Подбери мне»",
    hero_cta:"Кнопка на первом экране", newbie_open:"Открыли «Я новичок»", past_auctions_open:"Открыли «Прошлые торги» на лоте", reco_click:"Клик по рекомендации «по вашим просмотрам»", newbie_hide:"Скрыли «Я новичок»", newbie_q:"Вопрос в «Я новичок»", newbie_click:"Ссылка в «Я новичок»"};
  const EVS = {tg:"Telegram", wa:"WhatsApp", phone:"звонок", email:"e-mail", copy:"копия", home:"главная", lot:"лот", catalog:"каталог", transit:"в пути", carcat:"Корея/Канада",
    contacts:"контакты", vin:"VIN", other:"другое", calc:"калькулятор", match:"подбор"};
  const evLabel = ev => { const [b, s] = String(ev).split(":"); const base = EVN[b] || b; return s && !/^\d+$/.test(s) ? `${base} · ${EVS[s] || s}` : base; };
  // «/auctions/iaai-46610009-2022-BMW-X3-XDrive30i-5UX53DP05N9J25989» → «2022 BMW X3 XDrive30i»
  function carTitle(p){
    p = String(p || "");
    let tag = "", t = p;
    let m = /^\/auctions\/(copart|iaai)-(\d+)-?(.*)$/i.exec(p);
    if(m){ tag = m[1].toUpperCase(); t = m[3] || ("лот " + m[2]); }
    else if((m = /^\/(korea|canada|in-transit)\/(.*)$/.exec(p))){ tag = m[1] === "korea" ? "Корея" : m[1] === "canada" ? "Канада" : "В пути"; t = m[2].replace(/^\d+-(?=\d{4}-)/, ""); }
    else return p;
    t = t.replace(/-[A-HJ-NPR-Z0-9]{17}(?:-.*)?$/i, "").replace(/^\d+-(?=\d{4}-)/, "").replace(/-/g, " ").trim();
    return {tag, title: t || p};
  }
  const flag = c => /^[A-Z]{2}$/.test(c || "") ? String.fromCodePoint(...[...c].map(ch => 127397 + ch.charCodeAt(0))) : "🌐";
  const cname = (() => { try{ const dn = new Intl.DisplayNames(["ru"], {type:"region"}); return c => { try{ return dn.of(c) || c; }catch(_){ return c; } }; }catch(_){ return c => c; } })();
  const ago = ts => { const s = Math.max(0, Math.round((Date.now() - Date.parse(ts)) / 1000)); return s < 60 ? s + " с" : s < 3600 ? Math.round(s / 60) + " мин" : Math.round(s / 3600) + " ч"; };
  const dur = s => { s = Math.max(0, Math.round(Number(s) || 0)); const m = Math.floor(s / 60); return m ? `${m}м ${String(s % 60).padStart(2, "0")}с` : `${s}с`; };

  function delta(cur, prev, invert){
    cur = Number(cur) || 0; prev = Number(prev) || 0;
    if(!prev) return cur ? `<span class="dhDelta">новое</span>` : `<span class="dhDelta">—</span>`;
    const p = Math.round((cur / prev - 1) * 100);
    if(p === 0) return `<span class="dhDelta">0%</span>`;
    const good = invert ? p < 0 : p > 0;
    return `<span class="dhDelta ${good ? "isUp" : "isDown"}" title="Было ${N(prev)} за прошлый такой же период">${p > 0 ? "▲" : "▼"} ${Math.abs(p)}%</span>`;
  }
  function spark(vals, color){
    if(!vals || vals.length < 2) return "";
    const w = 120, h = 30, mx = Math.max(1, ...vals), st = w / (vals.length - 1);
    const pts = vals.map((v, i) => `${(i * st).toFixed(1)},${(h - 3 - v / mx * (h - 6)).toFixed(1)}`).join(" ");
    return `<svg class="dhSpark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }
  const bar = (v, max, color) => `<i class="dhBar" style="width:${Math.max(v > 0 ? 3 : 0, Math.round(v / Math.max(1, max) * 100))}%;${color ? "background:" + color : ""}"></i>`;

  // ── блоки ──
  function liveCard(d){
    const hrs = d.hours24 || [], mx = Math.max(1, ...hrs.map(x => x.v));
    const bars = hrs.map(x => `<i style="height:${Math.max(6, Math.round(x.v / mx * 100))}%" title="${new Date(x.t).toLocaleTimeString("ru-RU", {timeZone:"Europe/Chisinau", hour:"2-digit", minute:"2-digit"})}: ${x.v}"></i>`).join("");
    const pages = (d.online_pages || []).slice(0, 5).map(p => { const c = carTitle(p.path); return `<li><span>${e(typeof c === "string" ? (c === "/" ? "Главная" : c) : `${c.tag} · ${c.title}`)}</span><b>${p.n}</b></li>`; }).join("");
    return `<article class="dhLive"><span><i class="dhPulse"></i>Сейчас на сайте</span><b>${N(d.online)}</b>
      <small>за последние 30 минут — ${N(d.online30)}</small>
      <div class="dhHours" title="Посетители по часам за последние сутки">${bars}</div><small class="dhHoursCap">последние 24 часа</small>
      ${pages ? `<ul class="dhOnPages">${pages}</ul>` : ""}</article>`;
  }
  function kpiCards(d, leads){
    const c = (d.kpi || {}).cur || {}, p = (d.kpi || {}).prev || {};
    const ser = d.series || [];
    const lc = leads ? leads.cur : null, lp = leads ? leads.prev : null;
    const conv = c.visitors && lc != null ? lc / c.visitors * 100 : null, convP = p.visitors && lp != null ? lp / p.visitors * 100 : null;
    const card = (label, val, sub, dl, sp, tip) => `<article title="${e(tip || "")}"><span>${label}</span><b>${val}</b><div class="dhKRow">${dl || ""}<small>${sub || ""}</small></div>${sp || ""}</article>`;
    return `<div class="dhKpis">
      ${card("Посетители", N(c.visitors), "уникальных по дням", delta(c.visitors, p.visitors), spark(ser.map(x => x.visitors), "#4f46e5"), "Анонимный посетитель считается заново каждые сутки")}
      ${card("Просмотры", N(c.views), `${c.pps || 0} стр. за визит`, delta(c.views, p.views), spark(ser.map(x => x.views), "#2563eb"))}
      ${card("Визиты", N(c.sessions), "серия страниц без пауз >30 мин", delta(c.sessions, p.sessions), spark(ser.map(x => x.sessions), "#0d9488"))}
      ${card("Время на сайте", dur(c.avg_dur), `медиана ${dur(c.med_dur)}`, delta(c.avg_dur, p.avg_dur), "", "Среднее время визита; медиана — типичный посетитель (половина сидит меньше)")}
      ${card("Отказы", (c.bounce || 0) + "%", "ушли после одной страницы", delta(c.bounce, p.bounce, true))}
      ${card("Смотрели машины", N((d.funnel || {}).lot), (c.visitors ? Math.round(((d.funnel || {}).lot || 0) / c.visitors * 100) : 0) + "% посетителей", "", "", "Открыли карточку лота, машины Кореи, Канады или «в пути»")}
      ${card("Заявки", lc != null ? N(lc) : "—", "из формы на сайте", lc != null ? delta(lc, lp) : "")}
      ${card("Конверсия", conv != null ? conv.toFixed(2).replace(".", ",") + "%" : "—", "заявок на посетителя", conv != null && convP ? delta(conv, convP) : "")}
    </div>`;
  }
  // Бот и заявки: подключённые Telegram, подписки, сделки в работе, непрочитанные сообщения, необработанные заявки (клик — переход во вкладку)
  const plural = (n, a, b, c) => { n = Math.abs(n) % 100; const k = n % 10; return n > 10 && n < 20 ? c : k === 1 ? (a === "клиента" ? "клиента" : a) : k > 1 && k < 5 ? b : c; };
  function bizCards(b, leads){
    if(!b) return "";
    const money = v => "$" + N(v);
    const card = (go, label, val, sub, dl, warn) => `<article class="dhGo${warn ? " isWarn" : ""}" data-go="${go}" role="button" tabindex="0"><span>${label}</span><b>${val}</b><div class="dhKRow">${dl || ""}<small>${sub || ""}</small></div></article>`;
    const out = [];
    if(b.bot) out.push(card("cabclients", "Клиентов в Telegram", N(b.bot.bound), `новых за период: ${N(b.bot.cur)}`, delta(b.bot.cur, b.bot.prev)));
    if(b.subs) out.push(card("cabclients", "Подписок на уведомления", N(b.subs.search + b.subs.lot), `${N(b.subs.search)} на поиск · ${N(b.subs.lot)} на лот`));
    if(b.deals) out.push(card("deals", "Сделок в работе", N(b.deals.open), b.deals.total ? `на ${money(b.deals.total)}${b.deals.debt ? ` · к доплате ${money(b.deals.debt)}` : ""}` : "пока без сумм"));
    if(b.unread) out.push(card("cabclients", "Непрочитанных сообщений", N(b.unread.msgs), b.unread.msgs ? `от ${N(b.unread.clients)} ${plural(b.unread.clients, "клиента", "клиентов", "клиентов")} — ответьте` : "всё прочитано", "", b.unread.msgs > 0));
    if(b.openLeads != null) out.push(card("leads", "Необработанных заявок", N(b.openLeads), leads ? `всего за период: ${N(leads.cur)}` : "со статусом «Новый»", "", b.openLeads > 0));
    return out.length ? `<div class="dhBizH">Бот и заявки</div><div class="dhBiz">${out.join("")}</div>` : "";
  }
  function mainChart(d){
    const ser = d.series || [], prev = d.prev_series || [];
    if(!ser.length) return `<p class="muted">Пока нет данных</p>`;
    const W = 880, H = 250, L = 38, R = 12, T = 14, B = 26, iw = W - L - R, ih = H - T - B;
    const key = metric, col = MET[key][1];
    const cv = ser.map(x => Number(x[key]) || 0), pv = prev.map(x => Number(x[key]) || 0);
    const mx = Math.max(1, ...cv, ...(key === "sessions" ? [] : pv)), nice = Math.ceil(mx / 4 / Math.pow(10, Math.floor(Math.log10(mx / 4 || 1)))) * Math.pow(10, Math.floor(Math.log10(mx / 4 || 1))) * 4 || mx;
    const X = i => L + (ser.length === 1 ? iw / 2 : i * iw / (ser.length - 1)), Y = v => T + ih - v / nice * ih;
    const grid = [0, 1, 2, 3, 4].map(k => { const v = nice * k / 4, y = Y(v); return `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="dhGrid"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" class="dhAx">${N(Math.round(v))}</text>`; }).join("");
    const line = (vals, off) => vals.map((v, i) => `${i ? "L" : "M"}${X(i + (off || 0)).toFixed(1)},${Y(v).toFixed(1)}`).join("");
    const area = `${line(cv)} L${X(cv.length - 1).toFixed(1)},${Y(0)} L${X(0).toFixed(1)},${Y(0)} Z`;
    const step = Math.ceil(ser.length / 8);
    const xl = ser.map((x, i) => i % step === 0 || i === ser.length - 1 ? `<text x="${X(i)}" y="${H - 6}" text-anchor="${i === ser.length - 1 && ser.length > 1 ? "end" : "middle"}" class="dhAx">${String(x.day).slice(8, 10)}.${String(x.day).slice(5, 7)}</text>` : "").join("");
    const w1 = ser.length === 1 ? 60 : iw / (ser.length - 1);
    const pts = ser.map((x, i) => {
      const p = prev[i]; const dd = String(x.day).slice(0, 10);
      const tip = `${dd.split("-").reverse().join(".")} (${DOW[(new Date(dd + "T12:00:00Z").getUTCDay() + 6) % 7]}) — ${MET[key][0]}: ${N(cv[i])}${p ? `; в прошлом периоде: ${N(pv[i])}` : ""}`;
      return `<g class="dhPt"><rect x="${X(i) - w1 / 2}" y="${T}" width="${w1}" height="${ih}" fill="transparent"/><circle cx="${X(i)}" cy="${Y(cv[i])}" r="4.5" fill="${col}" stroke="#fff" stroke-width="2"/><title>${e(tip)}</title></g>`;
    }).join("");
    const prevPath = key !== "sessions" && pv.length ? `<path d="${line(pv)}" fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-dasharray="5 4"/>` : "";
    return `<svg class="dhChart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Посещаемость по дням">${grid}${xl}
      <defs><linearGradient id="dhG" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".22"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#dhG)"/>${prevPath}<path d="${line(cv)}" fill="none" stroke="${col}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>${pts}</svg>
      <p class="dhLegend"><i style="background:${col}"></i>${MET[key][0]} <i class="dhDash"></i>прошлый такой же период</p>`;
  }
  function funnel(d){
    const f = d.funnel || {}, all = f.all || 0;
    const steps = [["Посетили сайт", f.all, "#6b7280"], ["Открыли каталог", f.catalog, "#2563eb"], ["Смотрели карточку машины", f.lot, "#0d9488"], ["Считали или искали в калькуляторе", f.calc, "#d97706"],
      ["Нажали на контакт / открыли заявку", f.contact, "#7c3aed"], ["Отправили заявку", f.lead, "#4f46e5"]];
    return steps.map(([l, v, c]) => `<div class="dhFRow"><div class="dhFLabel"><span>${l}</span><b>${N(v)}</b><small>${all ? (v / all * 100).toFixed(v / all < 0.1 ? 1 : 0).replace(".", ",") + "%" : "—"}</small></div><div class="dhTrack">${bar(v, all, c)}</div></div>`).join("")
      + `<p class="muted dhNote">Доля от всех посетителей. Шаги не обязательно идут по порядку: на карточку можно попасть из Google, минуя каталог.</p>`;
  }
  function channels(d){
    const rows = d.channels || [], tot = rows.reduce((a, r) => a + r.sessions, 0) || 1, mx = Math.max(1, ...rows.map(r => r.sessions));
    if(!rows.length) return `<p class="muted">Пока нет данных</p>`;
    return `<div class="dhScroll"><table class="dhTable"><thead><tr><th>Канал</th><th class="num">Визитов</th><th></th><th class="num">Время</th><th class="num">Страниц</th><th class="num">Отказы</th></tr></thead><tbody>${rows.map(r =>
      `<tr><td>${e(typeof chName === "function" ? chName(r.ch) : r.ch)}</td><td class="num">${N(r.sessions)} <small class="muted">${Math.round(r.sessions / tot * 100)}%</small></td><td class="dhBarCell"><div class="dhTrack">${bar(r.sessions, mx, "#4f46e5")}</div></td><td class="num">${dur(r.avg_dur)}</td><td class="num">${r.pps}</td><td class="num">${r.bounce}%</td></tr>`).join("")}</tbody></table></div>`;
  }
  function heat(d){
    const h = d.heat || [], mx = Math.max(1, ...h.map(x => x.n)), m = new Map(h.map(x => [x.dow + ":" + x.h, x.n]));
    const hours = d.hourly || [], pk = hours.slice().sort((a, b) => b.n - a.n)[0];
    const dsum = DOW.map((_, i) => h.filter(x => x.dow === i + 1).reduce((a, x) => a + x.n, 0)), pd = dsum.indexOf(Math.max(...dsum));
    let cells = `<span></span>` + Array.from({length:24}, (_, i) => `<span class="dhHl">${i % 3 === 0 ? i : ""}</span>`).join("");
    for(let r = 1; r <= 7; r++){
      cells += `<span class="dhDl">${DOW[r - 1]}</span>`;
      for(let c = 0; c < 24; c++){ const n = m.get(r + ":" + c) || 0; cells += `<i class="dhCell" style="background:rgba(79,70,229,${n ? (0.08 + n / mx * 0.92).toFixed(2) : 0.04})" title="${DOW[r - 1]} ${String(c).padStart(2, "0")}:00 — ${N(n)} просмотров"></i>`; }
    }
    return `<div class="dhHeat">${cells}</div><p class="muted dhNote">${pk ? `Пик — около <b>${String(pk.h).padStart(2, "0")}:00</b> (время Кишинёва)` : ""}${dsum[pd] ? `, чаще всего заходят в <b>${["понедельник", "вторник", "среду", "четверг", "пятницу", "субботу", "воскресенье"][pd]}</b>` : ""}. Чем темнее клетка, тем больше просмотров.</p>`;
  }
  function distro(obj, labels, color){
    obj = obj || {}; const keys = Object.keys(labels), tot = keys.reduce((a, k) => a + (obj[k] || 0), 0) || 1, mx = Math.max(1, ...keys.map(k => obj[k] || 0));
    return keys.map(k => `<div class="dhDRow"><span>${labels[k]}</span><div class="dhTrack">${bar(obj[k] || 0, mx, color)}</div><b>${Math.round((obj[k] || 0) / tot * 100)}%</b></div>`).join("");
  }
  function sections(d){
    const rows = d.sections || [], mx = Math.max(1, ...rows.map(r => r.views));
    return rows.map(r => `<div class="dhDRow dhSecRow"><span>${e(r.sec)}</span><div class="dhTrack">${bar(r.views, mx, "#2563eb")}</div><b>${N(r.views)}</b>${delta(r.views, r.prev)}</div>`).join("") || `<p class="muted">Пока нет данных</p>`;
  }
  function devices(d){
    const rows = d.devices || [], tot = rows.reduce((a, r) => a + r.visitors, 0) || 1; let off = 0;
    const R = 38, C = 2 * Math.PI * R;
    const arcs = rows.map(r => { const len = r.visitors / tot * C, a = `<circle cx="50" cy="50" r="${R}" fill="none" stroke="${(DEV[r.d] || ["", "", "#9ca3af"])[2]}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 50 50)"/>`; off += len; return a; }).join("");
    const legend = rows.map(r => { const t = DEV[r.d] || ["❔", "Другое", "#9ca3af"]; return `<li><i style="background:${t[2]}"></i>${t[0]} ${t[1]} <b>${Math.round(r.visitors / tot * 100)}%</b></li>`; }).join("");
    return `<div class="dhDonutWrap"><svg viewBox="0 0 100 100" class="dhDonut">${arcs}</svg><ul class="dhLeg">${legend}</ul></div>`;
  }
  function countries(d){
    const rows = d.countries || [], mx = Math.max(1, ...rows.map(r => r.visitors));
    return rows.map(r => `<div class="dhDRow"><span>${flag(r.c)} ${e(r.c === "—" ? "Не определено" : cname(r.c))}</span><div class="dhTrack">${bar(r.visitors, mx, "#0d9488")}</div><b>${N(r.visitors)}</b></div>`).join("");
  }
  // 24.12.2026: страны — кто заходит, кто считает, кому нужен контакт, кто оставил заявку; какие порты выбирают (SQL site_countries)
  const PORTN = {klaipeda:"Клайпеда", bremerhaven:"Бремерхафен", rotterdam:"Роттердам", constanta:"Констанца", poti:"Поти", md:"Молдова"};
  function countryTable(cx){
    if(!cx) return `<p class="muted">Не подключено: выполните SQL site_countries в Supabase (файл supabase/migrations/20261224_site_countries.sql).</p>`;
    const rows = cx.countries || [];
    if(!rows.length) return `<p class="muted">Пока нет данных</p>`;
    const pct = (a, b) => b ? Math.round(a / b * 100) + "%" : "—";
    const tr = rows.map(r => `<tr><td>${flag(r.c)} ${e(r.c === "—" ? "Не определено" : cname(r.c))}</td><td>${N(r.visitors)}</td><td>${N(r.calc)} <small class="muted">${pct(r.calc, r.visitors)}</small></td><td>${N(r.contact)}</td><td>${N(r.lead)}</td><td>${N(r.import)}</td></tr>`).join("");
    const dest = {}; (cx.dest || []).forEach(r => { (dest[r.c] = dest[r.c] || []).push(`${e(PORTN[r.d] || r.d)} ×${r.n}`); });
    const dl = Object.keys(dest).map(c => `<li>${flag(c)} ${e(cname(c))}: ${dest[c].join(", ")}</li>`).join("");
    return `<div style="overflow-x:auto"><table class="dhTbl"><thead><tr><th>Страна</th><th>Посетители</th><th>Считали</th><th>Контакт</th><th>Заявки</th><th>Страница «Импорт»</th></tr></thead><tbody>${tr}</tbody></table></div>
      <h3 class="dhH3">Какие порты выбирают сами (ручной выбор)</h3>${dl ? `<ul class="dhLeg">${dl}</ul>` : `<p class="muted">Пока никто не менял порт вручную</p>`}
      <p class="muted dhNote">Посетители — уникальные за день. «Считали» — открыли расчёт, «Контакт» — нажали Telegram/WhatsApp/телефон или открыли заявку.</p>`;
  }
  function topList(rows, kind){
    if(!rows || !rows.length) return `<p class="muted">Пока нет просмотров</p>`;
    const mx = Math.max(1, ...rows.map(r => r.views));
    return `<ol class="dhTopList">${rows.map((r, i) => { const c = carTitle(r.path); const t = typeof c === "string" ? {tag:"", title:c} : c;
      return `<li><span class="dhRank">${i + 1}</span><div class="dhTopBody"><a href="${e(r.path)}" target="_blank" rel="noopener">${t.tag ? `<em>${e(t.tag)}</em>` : ""}${e(t.title)}</a><div class="dhTrack">${bar(r.views, mx, kind === "cars" ? "#0d9488" : "#4f46e5")}</div></div><b>${N(r.views)}<small>${N(r.visitors)} чел.</small></b></li>`; }).join("")}</ol>`;
  }
  function events(d){
    const rows = (d.events || []).filter(r => !/^newbie_q|^newbie_click|^hero_cta/.test(r.ev) || r.n > 2).slice(0, 14);
    if(!rows.length) return `<p class="muted">Пока нет действий</p>`;
    const mx = Math.max(1, ...rows.map(r => r.n));
    return rows.map(r => `<div class="dhDRow dhEvRow"><span>${e(evLabel(r.ev))}</span><div class="dhTrack">${bar(r.n, mx, "#7c3aed")}</div><b>${N(r.n)}</b>${delta(r.n, r.prev)}</div>`).join("");
  }
  function landing(d){
    const rows = d.landing || [];
    if(!rows.length) return `<p class="muted">Пока нет данных</p>`;
    return `<div class="dhScroll"><table class="dhTable"><thead><tr><th>Страница входа</th><th class="num">Визитов</th><th class="num">Отказы</th></tr></thead><tbody>${rows.map(r =>
      `<tr><td>${e(r.page === "/" ? "Главная" : r.page)}</td><td class="num">${N(r.sessions)}</td><td class="num"><span class="${r.bounce >= 65 ? "dhBad" : r.bounce <= 35 ? "dhGood" : ""}">${r.bounce}%</span></td></tr>`).join("")}</tbody></table></div>`;
  }
  function feed(d){
    const rows = d.recent || [];
    if(!rows.length) return `<p class="muted">За последние 3 часа ничего</p>`;
    return `<ul class="dhFeed">${rows.slice(0, 18).map(r => {
      let what;
      if(r.ev){ what = evLabel(r.ev); }
      else { const c = carTitle(r.path); what = typeof c === "string" ? "смотрит " + (c === "/" ? "главную" : c) : `смотрит ${c.tag} · ${c.title}`; }
      // Страница, которую смотрит человек, — ссылкой (откроется в новой вкладке)
      const pth = String(r.path || "");
      const href = /^\/[^\/\\]/.test(pth) || pth === "/" ? pth : "";
      const txt = href ? `<a class="dhFeedLink" href="${e(href)}" target="_blank" rel="noopener" title="${e(href)}">${e(what)}</a>` : e(what);
      return `<li><time>${ago(r.ts)}</time><span title="${e(r.ch || "")}">${(DEV[r.dev] || ["•"])[0]} ${flag(r.ctry)}</span><div>${txt}</div></li>`;
    }).join("")}</ul>`;
  }

  function periodBar(){
    const btn = (v, t) => `<button type="button" data-dd="${v}" class="${v === days ? "active" : ""}">${t}</button>`;
    return `<div class="dhHead"><div><h2>Обзор сайта</h2><p class="muted">Посещаемость, источники и поведение клиентов. Обновляется само раз в минуту.</p></div>
      <div class="dhPeriod">${btn(1, "Сегодня")}${btn(7, "7 дней")}${btn(14, "14 дней")}${btn(30, "30 дней")}</div></div>`;
  }
  function render(){
    const box = document.getElementById("dashV1"); if(!box) return;
    if(!data){ box.innerHTML = periodBar() + `<div class="panel"><p class="muted">Загружаю статистику…</p></div>`; return; }
    if(!data.ok){ box.innerHTML = periodBar() + `<div class="panel"><p>${e(data.error || "Нет данных")}</p></div>`; return; }
    const d = data.dash || {};
    const metBtns = Object.keys(MET).map(k => `<button type="button" data-metric="${k}" class="${k === metric ? "active" : ""}">${MET[k][0]}</button>`).join("");
    box.innerHTML = `${periodBar()}
      <div class="dhTop">${liveCard(d)}<div class="dhTopR">${kpiCards(d, data.leads)}</div></div>
      ${bizCards(data.biz, data.leads)}
      <div class="panel"><div class="panelHead"><h2>Посещаемость по дням</h2><div class="dhMetric">${metBtns}</div></div>${mainChart(d)}</div>
      <div class="dhTwo">
        <div class="panel"><div class="panelHead"><h2>Путь клиента: от визита до заявки</h2></div>${funnel(d)}</div>
        <div class="panel"><div class="panelHead"><h2>Откуда приходят</h2></div>${channels(d)}<p class="muted dhNote">«Прямой заход» — набрали адрес, закладка или ссылка без метки (часто это Telegram и мессенджеры).</p></div>
      </div>
      <div class="dhTwo">
        <div class="panel"><div class="panelHead"><h2>Самые просматриваемые лоты</h2></div>${topList(d.top_lots)}</div>
        <div class="panel"><div class="panelHead"><h2>Машины Кореи, Канады и «в пути»</h2></div>${topList(d.top_cars, "cars")}</div>
      </div>
      <div class="dhTwo">
        <div class="panel"><div class="panelHead"><h2>Что делают клиенты</h2></div>${events(d)}</div>
        <div class="panel"><div class="panelHead"><h2>Прямо сейчас (последние 3 часа)</h2></div>${feed(d)}</div>
      </div>
      <div class="dhTwo">
        <div class="panel"><div class="panelHead"><h2>Когда заходят</h2></div>${heat(d)}</div>
        <div class="panel"><div class="panelHead"><h2>Сколько сидят и сколько страниц смотрят</h2></div>
          <h3 class="dhH3">Время визита</h3>${distro(d.dur, {lt10:"до 10 с", lt30:"10–30 с", lt60:"30–60 с", lt180:"1–3 мин", lt600:"3–10 мин", ge600:"больше 10 мин"}, "#2563eb")}
          <h3 class="dhH3">Страниц за визит</h3>${distro(d.pages, {p1:"1 страница", p2:"2", p3_5:"3–5", p6_10:"6–10", p11:"больше 10"}, "#0d9488")}</div>
      </div>
      <div class="dhThree">
        <div class="panel"><div class="panelHead"><h2>Разделы сайта</h2></div>${sections(d)}</div>
        <div class="panel"><div class="panelHead"><h2>Страницы входа</h2></div>${landing(d)}<p class="muted dhNote">Отказ — ушёл, посмотрев одну страницу. Красным — выше 65%.</p></div>
        <div class="panel"><div class="panelHead"><h2>Устройства и страны</h2></div>${devices(d)}<h3 class="dhH3">Страны</h3>${countries(d)}</div>
      </div>
      <div class="panel"><div class="panelHead"><h2>Страны: кто заходит и кто пишет</h2></div>${countryTable(data.cx)}</div>
      <p class="muted dhFoot">Обновлено ${new Date(data.at || Date.now()).toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit", second:"2-digit"})}${data.stale ? " (показаны прошлые данные: база не ответила)" : ""} · данные анонимны, без cookie; боты и ваши заходы не считаются. Подробнее — вкладка «Аналитика».</p>`;
  }

  async function load(force){
    if(busy) return; busy = true;
    try{
      const r = await api(`/api/track?view=dash&days=${days}${force ? "&fresh=1" : ""}`);
      data = r; loadedAt = Date.now();
    }catch(err){ if(!data) data = {ok:false, error:err.message}; }
    busy = false; render();
  }
  window.loadDash = () => { render(); return load(false); };
  function go(el){ const t = document.querySelector(`.tabs button[data-view="${el.dataset.go}"]`); if(t) t.click(); }
  document.addEventListener("keydown", ev => { const g = ev.target.closest && ev.target.closest(".dhGo"); if(g && (ev.key === "Enter" || ev.key === " ")){ ev.preventDefault(); go(g); } });
  document.addEventListener("click", ev => {
    const g = ev.target.closest && ev.target.closest(".dhGo"); if(g){ go(g); return; }
    const p = ev.target.closest && ev.target.closest(".dhPeriod button");
    if(p){ days = Number(p.dataset.dd) || 7; try{ localStorage.setItem(DAYS_KEY, String(days)); }catch(_){} data = null; render(); load(true); return; }
    const m = ev.target.closest && ev.target.closest(".dhMetric button");
    if(m){ metric = m.dataset.metric; render(); }
  });
  clearInterval(timer);
  timer = setInterval(() => {
    const onDash = typeof state !== "undefined" && state.view === "dashboard" && !document.hidden && document.getElementById("dashV1");
    if(onDash && Date.now() - loadedAt > 55e3) load(false);
  }, 15000);
})();
