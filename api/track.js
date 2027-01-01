// Лёгкая аналитика без cookie: просмотры страниц, «онлайн сейчас», события. Сводка для админки — GET ?stats=1&days=7.
// Посетитель = хэш(ip + ua + соль суток): без хранения идентификаторов в браузере и без персональных данных.
const crypto = require("crypto");
const {sendJson, getQuery, readBody} = require("../server/http");
const {isAuthenticated} = require("../server/auth");

const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|pingdom|uptime|monitor|curl\/|wget|python|axios|node-fetch|go-http|vercel|GTmetrix|Chrome-Lighthouse/i;
const EVENTS = new Set(["fav_add", "save_search", "alert_search", "alert_lot", "alert_connected", "lead_open", "calc_use",
  // 27.11.2026 (воронка заявок): lead_sent:<откуда> · calc_result · contact_click:<tg|wa|phone|email> · calc_share:<tg|copy> · wizard_start · wizard_done · hero_cta:<calc|catalog|transit|match>
  "past_auctions_open", "reco_click", "newbie_open", "newbie_hide", "newbie_q", "newbie_click", "lead_sent", "calc_result", "contact_click", "dest_pick", "calc_share", "wizard_start", "wizard_done", "hero_cta",
  // 04.12.2026: спрос — поиски в каталогах: search_q (нашлось) / search_zero (ничего не нашлось); подпись и число результатов — в x
  "search_q", "search_zero"]);
const SEARCH_EV = new Set(["search_q", "search_zero"]);
// Канал трафика («google/organic», «instagram/social», «(direct)/(none)»): только безопасные символы, до 40 знаков
function cleanCh(c){ return typeof c === "string" && /^[a-z0-9_.\-\/()]{3,40}$/i.test(c) ? c.toLowerCase() : null; }
// Подпись поиска: без VIN, длинных номеров и почты (в аналитику не должно попадать ничего личного)
function cleanX(x){
  if(!x || typeof x !== "object") return null;
  let l = typeof x.l === "string" ? x.l : "";
  l = l.replace(/\b[A-HJ-NPR-Z0-9]{17}\b/gi, "").replace(/\S+@\S+/g, "").replace(/\d{6,}/g, "").replace(/\s+/g, " ").trim().slice(0, 70);
  if(!l) return null;
  const out = {l};
  const n = Number(x.n);
  if(Number.isFinite(n) && n >= 0) out.n = Math.min(Math.round(n), 9999999);
  if(typeof x.s === "string" && /^[a-z]{2,6}$/.test(x.s)) out.s = x.s;
  return out;
}
// Колонки ch/x появились в миграции 20261204_attribution.sql; пока её нет — пишем без них (просмотры не должны пропасть)
let hitExtraOk = true, hitExtraRetryAt = 0;
async function insertHit(row){
  const extra = (row.ch != null || row.x != null);
  if(extra && (hitExtraOk || Date.now() > hitExtraRetryAt)){
    try{
      await sb("/site_hits", {method:"POST", headers:{prefer:"return=minimal"}, body:JSON.stringify(row)});
      hitExtraOk = true;
      return;
    }catch(e){
      if(!/column|schema cache|PGRST/i.test(String(e.message || e))) throw e;
      hitExtraOk = false; hitExtraRetryAt = Date.now() + 10 * 60e3;
    }
  }
  const {ch, x, ...plain} = row;
  await sb("/site_hits", {method:"POST", headers:{prefer:"return=minimal"}, body:JSON.stringify(plain)});
}
// событие = база из белого списка + необязательный суффикс (латиница/цифры/_ до 20 знаков)
function cleanEvent(e){
  if(typeof e !== "string") return null;
  const m = /^([a-z_]{2,20})(?::([a-z0-9_]{1,20}))?$/.exec(e);
  return m && EVENTS.has(m[1]) ? e : null;
}
const SELF_HOSTS = new Set(["apexauto.md", "www.apexauto.md"]);
const rate = new Map();
const dashCache = new Map();

function sbConf(){
  return {
    url:(process.env.SUPABASE_URL || "").replace(/\/$/, ""),
    key:process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || ""
  };
}
async function sb(path, options = {}, timeoutMs = 5000){
  const {url, key} = sbConf();
  // Таймаут: зависшая аналитическая запись не должна держать высокочастотный
  // публичный эндпоинт до платформенного лимита. Ошибка ловится вызывающим (аналитика не критична).
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try{
    res = await fetch(`${url}/rest/v1${path}`, {
      ...options,
      signal:ctrl.signal,
      headers:{apikey:key, authorization:`Bearer ${key}`, "content-type":"application/json", ...(options.headers || {})}
    });
  }finally{ clearTimeout(timer); }
  const text = await res.text();
  if(!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 160)}`);
  return text ? JSON.parse(text) : null;
}

function cleanPath(p){
  if(typeof p !== "string") return "";
  let s = p.split("?")[0].split("#")[0];
  if(s.length > 1) s = s.replace(/\/+$/, "");
  if(!/^\/[A-Za-z0-9/_\-.%~]*$/.test(s) || s.length > 200) return "";
  if(/^\/(admin|api)(\/|$)/.test(s)) return "";
  return s || "/";
}
function refHost(r){
  try{
    const h = new URL(String(r || "")).hostname.replace(/^www\./, "").toLowerCase();
    return !h || SELF_HOSTS.has(h) || SELF_HOSTS.has("www." + h) ? "" : h.slice(0, 60);
  }catch(_){ return ""; }
}

module.exports = async function handler(request, response){
  const query = getQuery(request);

  // ---- сводка для админки ----
  if(request.method === "GET"){
    const need = query.get("view") === "dash" ? "dashboard" : query.get("view") === "digest" ? [] : "analytics";   // [] — дайджест шлёт только админ
    if(!await require("../server/managers").gate(request, response, need)) return;
    const days = Math.max(1, Math.min(90, Number(query.get("days")) || 7));
    const view = query.get("view");
    if(view === "demand"){
      // 15.12.2026: «Спрос» — что ищут, какие лоты смотрят/избранят/считают/пишут, лента последних действий (RPC demand_stats)
      try{
        const demand = await sb("/rpc/demand_stats", {method:"POST", body:JSON.stringify({days})});
        sendJson(response, 200, {ok:true, demand}, {"cache-control":"no-store"});
      }catch(e){
        const msg = String(e.message || e);
        sendJson(response, 200, {ok:false, error:/demand_stats|does not exist|schema cache/i.test(msg) ? "Спрос не подключён: выполните SQL demand_stats в Supabase." : msg.slice(0, 200)});
      }
      return;
    }
    if(view === "dash"){
      // 16.12.2026: дашборд на главной странице админки — один RPC site_dashboard (KPI с прошлым периодом, сессии, каналы, воронка, часы, лоты…)
      // + заявки из leads (текущий и прошлый период). Кэш 60 с на период: на холодной таблице RPC считает до ~15 с.
      const dd = [1, 7, 14, 30].includes(days) ? days : (days > 14 ? 30 : days > 7 ? 14 : days > 1 ? 7 : 1);
      const hit = dashCache.get(dd);
      if(hit && Date.now() - hit.t < 60e3 && query.get("fresh") !== "1"){ sendJson(response, 200, hit.v, {"cache-control":"no-store"}); return; }
      try{
        // 24.12.2026: страны (кто заходит / считает / пишет, какие порты выбирают) — отдельной функцией; нет SQL — просто нет карточки
        const cxP = sb("/rpc/site_countries", {method:"POST", body:JSON.stringify({days:dd === 1 ? 7 : dd})}, 15000).catch(() => null);
        const dash = await sb("/rpc/site_dashboard", {method:"POST", body:JSON.stringify({days:dd})}, 28000);
        const cx = await cxP;
        let leads = null;
        try{
          const since = Date.parse(dash && dash.since) || (Date.now() - dd * 864e5);
          const rows = await sb(`/leads?created_at=gte.${encodeURIComponent(new Date(since - dd * 864e5).toISOString())}&select=created_at&order=created_at.desc&limit=5000`, {}, 8000);
          const list = Array.isArray(rows) ? rows : [];
          leads = {cur: list.filter(r => Date.parse(r.created_at) >= since).length, prev: list.filter(r => Date.parse(r.created_at) < since).length};
        }catch(_){}
        // 16.12.2026: цифры бота и CRM для верхнего ряда (каждая часть необязательна: нет таблицы/ответа — просто нет карточки)
        const since0 = Date.parse(dash && dash.since) || (Date.now() - dd * 864e5), prev0 = since0 - dd * 864e5;
        const q = (path, ms) => sb(path, {}, ms || 6000).then(r => Array.isArray(r) ? r : null).catch(() => null);
        const [links, subs, deals, unread, openLeads] = await Promise.all([
          q(`/alert_links?chat_id=not.is.null&select=bound_at&limit=5000`),
          q(`/alert_subs?active=eq.true&select=kind&limit=5000`),
          q(`/cab_deals?active=eq.true&select=stage,total_usd,paid_usd&limit=500`),
          q(`/cab_msgs?dir=eq.in&seen=eq.false&select=chat_id&limit=1000`),
          q(`/leads?status=eq.${encodeURIComponent("Новый")}&select=id&limit=2000`)
        ]);
        const biz = {};
        if(links) biz.bot = {bound:links.length, cur:links.filter(r => Date.parse(r.bound_at) >= since0).length, prev:links.filter(r => { const t = Date.parse(r.bound_at); return t >= prev0 && t < since0; }).length};
        if(subs) biz.subs = {search:subs.filter(r => r.kind === "search").length, lot:subs.filter(r => r.kind === "lot").length};
        if(deals){ const open = deals.filter(r => r.stage !== "done"); biz.deals = {open:open.length, total:Math.round(open.reduce((a, r) => a + (Number(r.total_usd) || 0), 0)), debt:Math.round(open.reduce((a, r) => a + Math.max(0, (Number(r.total_usd) || 0) - (Number(r.paid_usd) || 0)), 0))}; }
        if(unread) biz.unread = {msgs:unread.length, clients:new Set(unread.map(r => r.chat_id)).size};
        if(openLeads) biz.openLeads = openLeads.length;
        const out = {ok:true, dash, leads, biz, cx, days:dd, at:new Date().toISOString()};
        dashCache.set(dd, {t:Date.now(), v:out});
        sendJson(response, 200, out, {"cache-control":"no-store"});
      }catch(e){
        const msg = String(e.message || e);
        if(hit){ sendJson(response, 200, {...hit.v, stale:true}, {"cache-control":"no-store"}); return; }
        sendJson(response, 200, {ok:false, error:/site_dashboard|does not exist|schema cache/i.test(msg) ? "Дашборд не подключён: выполните SQL site_dashboard в Supabase." : /abort/i.test(msg) ? "База долго считает статистику — повторите через минуту." : msg.slice(0, 200)});
      }
      return;
    }
    if(view === "attr" || view === "digest"){
      // 04.12.2026: каналы → заявки → сделки → деньги, спрос по поискам; digest — тот же текст, что уходит в Telegram по понедельникам
      try{
        const ss = require("../server/site-stats");
        if(view === "digest"){
          const d = await ss.buildDigest(sb, 7);
          let sent = null;
          if(query.get("send") === "1") sent = await require("../server/clients").notifyManager(sb, "weekly", d.text, [{text:"Открыть аналитику", url:"https://apexauto.md/admin/#analytics"}]).catch(() => false);
          sendJson(response, 200, {ok:true, text:d.text, sent}, {"cache-control":"no-store"});
          return;
        }
        const [attr, funnel] = await Promise.all([
          ss.attrStats(sb, days).catch(e => ({error:String(e.message || e).slice(0, 200)})),
          ss.leadFunnel(sb, {from:new Date(Date.now() - days * 864e5).toISOString()}).catch(e => ({error:String(e.message || e).slice(0, 200)}))
        ]);
        sendJson(response, 200, {ok:true, attr, funnel}, {"cache-control":"no-store"});
      }catch(e){
        sendJson(response, 200, {ok:false, error:String(e.message || e).slice(0, 200)});
      }
      return;
    }
    try{
      const stats = await sb("/rpc/site_stats", {method:"POST", body:JSON.stringify({days})});
      // 15.12.2026: «среднее время на сайте» в site_stats считалось как max(ts)-min(ts) за сутки (вкладка, открытая утром и вечером, давала часы).
      // site_engagement режет сессии по паузе 30 мин; нет функции (SQL ещё не выполнен) — остаётся прежняя цифра.
      try{
        const eng = await sb("/rpc/site_engagement", {method:"POST", body:JSON.stringify({days})});
        if(eng && typeof eng === "object") stats.engagement = {...(stats.engagement || {}), ...eng};
      }catch(_){}
      sendJson(response, 200, {ok:true, stats}, {"cache-control":"no-store"});
    }catch(e){
      const msg = String(e.message || e);
      sendJson(response, 200, {ok:false, error:/site_stats|site_hits|does not exist|schema cache/i.test(msg) ? "Аналитика не подключена: запустите SQL-миграцию analytics в Supabase." : msg.slice(0, 200)});
    }
    return;
  }
  if(request.method !== "POST"){ response.status(405).end(); return; }

  // ---- приём событий ----
  try{
    const ua = String(request.headers["user-agent"] || "");
    if(!ua || BOT_RE.test(ua) || request.headers["dnt"] === "1" || isAuthenticated(request)){ response.status(204).end(); return; }
    const body = await readBody(request).catch(() => ({}));
    const path = cleanPath(body.p);
    if(!path){ response.status(204).end(); return; }
    const ip = String(request.headers["x-forwarded-for"] || request.socket?.remoteAddress || "").split(",")[0].trim();
    const day = new Date().toISOString().slice(0, 10);
    const secret = process.env.ANALYTICS_SALT || process.env.ADMIN_SESSION_SECRET || "apex";
    const vh = crypto.createHash("sha256").update(`${secret}|${day}|${ip}|${ua}`).digest("hex").slice(0, 20);

    const now = Date.now();
    const bucket = rate.get(vh);
    if(!bucket || now - bucket.t > 60e3) rate.set(vh, {t:now, n:1});
    else if(++bucket.n > 40){ response.status(204).end(); return; }
    if(rate.size > 5000) rate.clear();

    const ev = cleanEvent(body.e);
    const ch = cleanCh(body.ch);
    const x = ev && SEARCH_EV.has(ev) ? cleanX(body.x) : null;
    const hb = body.hb ? true : false;
    const dev = /iPad|Tablet/i.test(ua) ? "t" : /Mobi|Android|iPhone/i.test(ua) ? "m" : "d";
    const ctry = String(request.headers["x-vercel-ip-country"] || "").slice(0, 2).toUpperCase() || null;

    const jobs = [
      sb("/site_online?on_conflict=vh", {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({vh, ts:new Date().toISOString(), path})})
    ];
    // Хартбиты (45с, пока вкладка открыта) теперь тоже идут в site_hits — служебной меткой '_hb',
    // НЕ из публичного EVENTS (её нельзя прислать с клиента как обычное событие). Нужны, чтобы
    // site_stats() мог посчитать длительность визита (max(ts)-min(ts)) — раньше хартбит обновлял
    // только «последний раз был онлайн» в site_online, сама история/длительность нигде не копилась.
    // На «просмотры»/«посетителей» не влияет — те места фильтруют ev is null, как и раньше.
    jobs.push(insertHit({vh, path, ref:(hb || ev) ? null : (refHost(body.r) || null), dev, ctry, ev:hb ? "_hb" : ev, ch, x}));
    await Promise.all(jobs);
    response.setHeader("x-track", "ok");

    // Уборка: онлайн-строки старше суток и просмотры старше 120 дней (изредка, чтобы не нагружать каждый запрос)
    const roll = Math.random();
    if(roll < 0.004) sb(`/site_online?ts=lt.${encodeURIComponent(new Date(now - 864e5).toISOString())}`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
    else if(roll < 0.005) sb(`/site_hits?ts=lt.${encodeURIComponent(new Date(now - 120 * 864e5).toISOString())}`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
  }catch(_){ try{ response.setHeader("x-track", "err"); }catch(e){} /* аналитика не должна ломать сайт */ }
  response.status(204).end();
};

module.exports.cleanX = cleanX;
module.exports.cleanCh = cleanCh;
