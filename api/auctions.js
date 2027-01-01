const {sendJson, methodNotAllowed, readBody, getQuery} = require("../server/http");
const powertrain = require("../server/powertrain");
const tesla = require("../server/tesla");
const supabase = require("../server/supabase");
const priceGuide = require("../server/price-guide");
const {isValidContact, isValidVin} = require("../server/validators");
const {lotSlug} = require("../server/slug");

const AUCTIONS_API_BASE = "https://auctionsapi.com/api";
const CACHE_TTL = 7 * 60 * 1000;
const cache = new Map();
const freshStamp = new Map();   // ключ кэша → когда в последний раз реально обходили кэш (fresh)

// Учёт расхода запросов к auctionsapi (аудит 30.09.2026): счётчик по эндпоинтам,
// в памяти инстанса (без записи в БД, per-instance, сбрасывается на холодном старте).
// Читается admin-экшеном ?action=apiusage — «разобраться, куда уходят запросы».
const apiUsage = { since: Date.now(), total: 0, rateLimited: 0, forbidden: 0, lastForbidden: "", byEndpoint: Object.create(null) };
const {AsyncLocalStorage} = require("node:async_hooks");
const callCtx = new AsyncLocalStorage();   // {action} — какой экшен (крон/запрос клиента) сейчас делает вызов к провайдеру
function ctxAction(){ const c = callCtx.getStore(); return (c && c.action) || "none"; }
// Кто вызвал (для отчёта расхода: `detail~bot` / `detail~user` …): int — наши SSR/превью, cron — крон/Actions, bot — поисковики/мессенджеры/краулеры,
// script — curl/питон/пустой UA, user — обычный браузер. Нужен только для диагностики, на логику защит не влияет.
function clientClass(req){
  try{
    const h = req.headers || {};
    if(h["x-internal"]) return "int";
    if(/^Bearer\s/i.test(String(h["authorization"] || ""))) return "cron";
    const ua = String(h["user-agent"] || "");
    if(!ua) return "script";
    if(/bot|crawl|spider|slurp|facebookexternalhit|telegram|whatsapp|preview|google-inspection|lighthouse|pagespeed|gptbot|claude|perplexity|bytespider|petalbot|semrush|ahrefs|mj12|yandex|baidu/i.test(ua)) return "bot";
    if(/curl|python|axios|node-fetch|undici|go-http|java\/|okhttp|scrapy|httpclient|wget|headless|libwww|php/i.test(ua)) return "script";
    return "user";
  }catch(_){ return "user"; }
}
// Кто тратит запросы (ip | браузер): копим в памяти, раз в минуту пишем топ-20 в alert_meta `apiwho:<экземпляр>` (перезапись), читает apiusage.
const whoCalls = new Map(); let whoDirty = false, whoSavedAt = 0;
function whoFlush(){
  if(!whoDirty || Date.now() - whoSavedAt < 60e3) return;
  whoSavedAt = Date.now(); whoDirty = false;
  const top = [...whoCalls.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify([{k:"apiwho:" + USAGE_INST, v:{top}, updated_at:new Date().toISOString()}])}).catch(() => {});
}
function ctxCls(){ const c = callCtx.getStore(); return (c && c.cls) || ""; }

// ПРЕДОХРАНИТЕЛЬ ЛИМИТА (26.11.2026, лимит провайдера 500 000/сутки ≈ 20,8k/ч). Уровень считается по общему счётчику (alert_meta apiuse:*):
//  1 (≥ LOAD_L1 вызовов/ч) — отключаем необязательные фоновые проверки (перекупы, Buy Now, опрос лотов для уведомлений);
//  2 (≥ LOAD_L2) — плюс карточки каталога (vinhist/livebids), страницы /vin, отчёты истории; «живые» fresh-запросы отдают кэш.
// Всегда работают: синк (cars), syncclosed, syncsettle, detail/vin/search клиента (без fresh на уровне 2).
const LOAD_L1 = 14000, LOAD_L2 = 19000;
// 27.11.2026 (лимит 500k/сутки исчерпан уже на новом ключе): уровень теперь считается ещё и по СКОЛЬЗЯЩИМ 24 часам —
// час-в-час порог не ловил равномерный перерасход (20k/ч весь день). DAY_L1/L2/L3 — доли суточного лимита 500k (46% / 66% / 84%).
const DAY_L1 = 230000, DAY_L2 = 330000, DAY_L3 = 420000;
const OPTIONAL_L1 = new Set(["resalecheck", "buynowcheck", "alerttick", "timedsync", "ptfill", "factsrefresh"]);
const OPTIONAL_L2 = new Set(["vinhist", "livebids", "vinarchive", "comps", "compsbatch", "statistics", "syncsettle"]);
// 26.11.2026: провайдер на 429 отдал Retry-After 41718 с от 21:31 UTC = сброс в 09:07 UTC — суточный лимит у него по фиксированным суткам
// (от активации ключа), а не по скользящим 24 ч. Считаем «сутки» от последнего 09:00 UTC (часовая корзина), чтобы после сброса провайдера
// наш предохранитель сразу отпустил ограничения, а не держал их ещё сутки. Час сброса — env API_QUOTA_RESET_HOUR_UTC.
const QUOTA_RESET_H = Number.isFinite(Number(process.env.API_QUOTA_RESET_HOUR_UTC)) && process.env.API_QUOTA_RESET_HOUR_UTC !== undefined && process.env.API_QUOTA_RESET_HOUR_UTC !== "" ? Number(process.env.API_QUOTA_RESET_HOUR_UTC) : 9;
function quotaDayStartKey(now){
  const d = new Date(now);
  let b = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), QUOTA_RESET_H);
  if(b > now) b -= 86400e3;
  const k = usageHourKey(b);
  return k > QUOTA_KEY_SWITCH_HOUR ? k : QUOTA_KEY_SWITCH_HOUR;   // не считаем расход по старому ключу
}
// 26.11.2026 21:37 UTC: ключ auctionsapi заменён на новый (свой суточный лимит) — расход по старому в сутки не входит.
const QUOTA_KEY_SWITCH_HOUR = "2026112621";   // новый ключ с 21:37 UTC (в корзине 21 ч — единицы вызовов старого ключа)
let apiLoad = {level:0, rate:0, day:0, at:0, loading:null};
function apiLoadLevel(){ return apiLoad.level; }
async function apiLoadRefresh(){
  if(Date.now() - apiLoad.at < 45000) return;
  if(apiLoad.loading) return apiLoad.loading;
  apiLoad.at = Date.now();
  apiLoad.loading = (async () => {
    try{
      const now = Date.now(), hCur = usageHourKey(now), hPrev = usageHourKey(now - 3600e3);
      const rows = await syncSbFetch(`/alert_meta?k=like.${encodeURIComponent("apiuse:*")}&updated_at=gte.${encodeURIComponent(new Date(now - 25 * 3600e3).toISOString())}&select=k,v&limit=3000`);
      let sum = 0, day = 0;
      const dayFrom = quotaDayStartKey(now);   // квотные сутки провайдера, а не скользящие 24 ч (см. QUOTA_RESET_H)
      for(const r of rows || []){
        const h = String(r.k).split(":")[1];
        let rowSum = 0;
        for(const n of Object.values(r.v || {})) rowSum += Number(n) || 0;
        if(h >= dayFrom) day += rowSum;
        if(h === hCur || h === hPrev) sum += rowSum;
      }
      const elapsed = (now - Date.parse(new Date(now).toISOString().slice(0, 13) + ":00:00Z")) / 3600e3;
      apiLoad.rate = Math.round(sum / (1 + elapsed));
      apiLoad.day = day;
      const lvlH = apiLoad.rate >= LOAD_L2 ? 2 : apiLoad.rate >= LOAD_L1 ? 1 : 0;
      const lvlD = day >= DAY_L3 ? 3 : day >= DAY_L2 ? 2 : day >= DAY_L1 ? 1 : 0;
      const lvl = Math.max(lvlH, lvlD);
      if(lvl !== apiLoad.level) console.error(`[api-load] уровень ${apiLoad.level} → ${lvl}, ~${apiLoad.rate} запросов/ч, за 24ч ${apiLoad.day}`);
      apiLoad.level = lvl;
    }catch(_){ /* не удалось прочитать — уровень не меняем */ }
    finally{ apiLoad.loading = null; }
  })();
  return apiLoad.loading;
}
function apiGateDenied(){
  const lvl = apiLoad.level;
  if(!lvl) return false;
  const a = ctxAction();
  if(OPTIONAL_L1.has(a)) return true;
  if(lvl >= 2 && OPTIONAL_L2.has(a)) return true;
  // уровень 3 (≥420k за сутки): живые запросы клиентов без кэша тоже не идут к провайдеру — остаются только синк /cars и /archived-lots
  if(lvl >= 3 && (a === "detail" || a === "vin" || a === "queue" || a === "livebids" || a === "vinhist" || a === "vinarchive")) return true;
  return false;
}
function noteApiCall(url){
  if(apiGateDenied()){ const e = apiLimitedError(); e.gate = true; throw e; }
  apiUsage.total++;
  const m = String(url || "").match(/auctionsapi\.com\/api\/([a-z-]+)/i);
  const ep = m ? m[1] : "other";
  apiUsage.byEndpoint[ep] = (apiUsage.byEndpoint[ep] || 0) + 1;
  usageBump(ep + "@" + ctxAction() + (ctxCls() ? "~" + ctxCls() : ""));
  try{ const c = callCtx.getStore(); if(c && c.who){ whoCalls.set(c.who, (whoCalls.get(c.who) || 0) + 1); if(whoCalls.size > 400) whoCalls.clear(); whoDirty = true; } }catch(_){}
}

// Общий счётчик по ВСЕМ экземплярам (26.11.2026): каждый экземпляр копит часовые корзины
// {час → {эндпоинт → число}} и раз в 5 мин пишет их накопленными значениями в alert_meta
// (k = apiuse:<YYYYMMDDHH>:<id экземпляра>, upsert — идемпотентно). ?action=apiusage&hours=24 суммирует.
const USAGE_INST = Math.random().toString(36).slice(2, 8);
const usageBuckets = Object.create(null);
let usageFlushAt = 0, usageDirty = false;
function usageHourKey(t){ return new Date(t).toISOString().slice(0, 13).replace(/[-T]/g, ""); }
function usageBump(ep){
  const h = usageHourKey(Date.now());
  const b = usageBuckets[h] || (usageBuckets[h] = Object.create(null));
  b[ep] = (b[ep] || 0) + 1;
  usageDirty = true;
  if(Date.now() - usageFlushAt > 5 * 60 * 1000) usageFlush();
}
function usageFlush(force){
  if(!force) usageFlushAt = Date.now();
  if(!usageDirty) return Promise.resolve();
  usageDirty = false;
  let p = Promise.resolve();
  try{
    const rows = Object.keys(usageBuckets).map(h => ({k:`apiuse:${h}:${USAGE_INST}`, v:usageBuckets[h], updated_at:new Date().toISOString()}));
    p = syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify(rows)}).catch(() => {});
    for(const h of Object.keys(usageBuckets)) if(h < usageHourKey(Date.now() - 3 * 3600e3)) delete usageBuckets[h];
    if(Math.random() < 0.02){
      const old = new Date(Date.now() - 4 * 86400e3).toISOString();
      syncSbFetch(`/alert_meta?k=like.${encodeURIComponent("apiuse:*")}&updated_at=lt.${encodeURIComponent(old)}`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
    }
  }catch(e){}
  return p;
}

// Лимит «живых» запросов (кэш-промах → вызов провайдера) с одного IP: 90 в минуту на инстанс.
const LIVE_ACTIONS = new Set(["detail", "vin", "vinhist", "livebids", "vinarchive", "queue"]);
const LIVE_RATE_MAX = 30, liveRateMap = new Map();   // 27.11.2026: 90 → 30 в минуту на IP
const searchLiveGate = {min:0, n:0};
const liveSearchSamples = []; let liveSearchSaved = 0;
function liveRateOk(ip){
  const now = Date.now();
  if(liveRateMap.size > 2000) for(const [k, v] of liveRateMap) if(now - v.start > 60000) liveRateMap.delete(k);
  const e = liveRateMap.get(ip);
  if(!e || now - e.start > 60000){ liveRateMap.set(ip, {start:now, n:1}); return true; }
  e.n++;
  return e.n <= LIVE_RATE_MAX;
}

// Rate limiting: max 3 lead submissions per IP per 10 minutes
const LEAD_RATE_LIMIT = 3;
const LEAD_RATE_WINDOW = 10 * 60 * 1000;
const leadRateMap = new Map();

function getClientIp(request){
  const forwarded = request.headers["x-forwarded-for"] || "";
  return forwarded.split(",")[0].trim() || request.socket?.remoteAddress || "unknown";
}

function checkLeadRate(ip){
  const now = Date.now();
  // Purge stale entries every ~100 calls to prevent unbounded growth
  if(leadRateMap.size > 500){
    for(const [k, v] of leadRateMap) if(now - v.start > LEAD_RATE_WINDOW) leadRateMap.delete(k);
  }
  const entry = leadRateMap.get(ip);
  if(!entry || now - entry.start > LEAD_RATE_WINDOW){
    leadRateMap.set(ip, {count:1, start:now});
    return true;
  }
  if(entry.count >= LEAD_RATE_LIMIT) return false;
  entry.count++;
  return true;
}

// 07.10.2026 (Федор: «уведомление мне в телеграм, что пришла новая заявка»): TELEGRAM_BOT_TOKEN/
// TELEGRAM_CHAT_ID НИКОГДА не были заведены в Vercel (проверено — их нет в списке env) — этот код
// существовал, но notifyTelegram() всегда падал на самой первой строке и молча возвращал false.
// Вместо нового секрета переиспользуем уже настроенный ALERTS_BOT_TOKEN (бот уведомлений о лотах/
// поисках, server/alerts.js) — админ один раз привязывает чат через action=alertadminbind
// (кнопка в CRM, «Заявки»), токен и chat_id живут в тех же таблицах alert_links/alert_meta,
// что и у обычных подписчиков. Кэш в памяти — это КРИТИЧЕСКИЙ путь handleLead (ответ клиенту
// ждёт notifyTelegram), два похода в Supabase на каждую заявку недопустимы.
let adminChatCache = {chatId:null, at:0};
async function resolveAdminChatId(){
  if(Date.now() - adminChatCache.at < 5 * 60e3) return adminChatCache.chatId;
  try{
    const meta = await syncSbFetch(`/alert_meta?k=eq.admin_lead_token&select=v`);
    const token = meta && meta[0] && meta[0].v && meta[0].v.token;
    if(!token){ adminChatCache = {chatId:null, at:Date.now()}; return null; }
    const links = await syncSbFetch(`/alert_links?token=eq.${encodeURIComponent(token)}&select=chat_id&limit=1`);
    const chatId = links && links[0] && links[0].chat_id || null;
    adminChatCache = {chatId, at:Date.now()};
    return chatId;
  }catch(_){ return adminChatCache.chatId; }
}
async function leadCabinetNote(phone, name, ref){
  const sb = require("../server/supabase").rest;
  const cl = require("../server/clients");
  const key = String(phone || "").replace(/\D/g, "").slice(-8);
  const m = key.length >= 7 ? await sb(`/alert_meta?k=eq.${encodeURIComponent("phonekey:" + key)}&select=v&limit=1`).catch(() => null) : null;
  const chat = m && m[0] && m[0].v && m[0].v.chat;
  // Реферальная ссылка: заявка пришла по коду клиента — менеджеру видно, кто привёл (+ счётчик в кабинете приглашающего)
  const code = /^[A-Z0-9]{6}$/.test(String(ref || "")) ? String(ref) : "";
  let refChat = null;
  if(code){
    const r = await sb(`/alert_meta?k=eq.${encodeURIComponent("refcode:" + code)}&select=v&limit=1`).catch(() => null);
    refChat = r && r[0] && r[0].v && r[0].v.chat || null;
    if(refChat && String(refChat) === String(chat || "")) refChat = null;   // свой собственный код
    if(refChat){
      const h = await sb(`/alert_meta?k=eq.${encodeURIComponent("refhits:" + code)}&select=v&limit=1`).catch(() => []);
      await cl.metaSet(sb, "refhits:" + code, {n: (Number(h && h[0] && h[0].v && h[0].v.n) || 0) + 1}).catch(() => {});
    }
  }
  if(!chat && !refChat) return;
  const adm = await cl.adminChat(sb).catch(() => null);
  if(!adm) return;
  if(chat){
    const who = await cl.clientLabel(sb, chat);
    await cl.tgSend(adm, `🔗 Заявка от клиента из кабинета: <b>${who.text}</b>. Смотрите, что он просматривал и сохранял — перед звонком.`, [{text: "Карточка клиента", url: cl.SITE + "/admin/#client=" + chat}]);
  }
  if(refChat){
    const rw = await cl.clientLabel(sb, refChat);
    await cl.tgSend(adm, `🎁 Заявку привёл по реферальной ссылке клиент: <b>${rw.text}</b>. Учтите в условиях для обоих.`, [{text: "Карточка приглашающего", url: cl.SITE + "/admin/#client=" + refChat}]);
  }
}
async function notifyTelegram(data){
  const token = process.env.ALERTS_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID || await resolveAdminChatId().catch(() => null);
  if(!token || !chatId) return false;
  // parse_mode=HTML + экранирование значений: поля лида (имя/коммент/лот/vin) —
  // пользовательский ввод. На Markdown клиент мог вставить [текст](ссылку) или сломать
  // разметку (`*`/`_`) → Telegram 400 и молчаливая потеря уведомления менеджеру.
  const esc = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // Время в зоне Кишинёва — сообщение видно в ленте Telegram со своей меткой времени,
  // но в самом тексте удобнее явно (Федор 07.10.2026: «время когда оставил заявку»).
  const when = new Date().toLocaleString("ru-RU", {timeZone:"Europe/Chisinau", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit"});
  const lines = [
    "🚗 <b>Новая заявка — Apex Auto</b>",
    `🕒 ${esc(when)}${data.source ? ` · ${esc(data.source)}` : ""}`,
    `👤 <b>Имя:</b> ${esc(data.name) || "—"}`,
    `📞 <b>Телефон:</b> ${esc(data.phone) || "—"}${data.phoneRaw && data.phoneRaw !== data.phone ? ` <i>(клиент ввёл: ${esc(data.phoneRaw)})</i>` : ""}`,
  ];
  if(data.contactMethod) lines.push(`📲 <b>Как связаться (выбрал клиент):</b> ${({telegram:"Telegram", whatsapp:"WhatsApp", phone:"звонок", email:"email"})[data.contactMethod]}`);
  if(data.email) lines.push(`✉️ <b>Email:</b> ${esc(data.email)}`);
  if(data.waLink) lines.push(`🟢 <b>WhatsApp:</b> ${esc(data.waLink)}`);
  if(data.clientLang || data.clientCountry) lines.push(`🌐 <b>Язык сайта у клиента:</b> ${esc(String(data.clientLang || "—").toUpperCase())}${data.clientCountry ? ` · страна по IP: ${esc(data.clientCountry)}` : ""}`);
  if(data.comment) lines.push(`💬 <b>Комментарий:</b> ${esc(data.comment)}`);
  if(data.lot) lines.push(`📋 <b>Лот:</b> ${esc(data.lot)}`);
  if(data.vin) lines.push(`🔑 <b>VIN:</b> ${esc(data.vin)}`);
  if(data.auction) lines.push(`🏷 <b>Аукцион:</b> ${esc(String(data.auction).toUpperCase())}`);
  // Прямая ссылка на лот — менеджер открывает машину одним кликом, без поиска.
  if(data.lotUrl) lines.push(`🔗 ${esc(data.lotUrl)}`);
  // Страница, с которой ушла заявка (пусто для lotUrl-заявок — там своя ссылка уже есть выше).
  if(data.page && data.page !== data.lotUrl) lines.push(`📍 ${esc(data.page)}`);
  // Откуда пришёл клиент (канал последнего касания) — видно сразу, без захода в аналитику
  if(data.channel && data.channel !== "(direct)/(none)") lines.push(`🧭 <b>Канал:</b> ${esc(data.channel)}${data.campaign ? ` · ${esc(data.campaign)}` : ""}${data.landing ? ` · зашёл на ${esc(data.landing)}` : ""}`);
  // 29.09.2026 (аудит): без AbortController зависший fetch к Telegram мог держать весь запрос
  // до истечения общего таймаута платформы — таймаут 8с, как у аналогичной обёртки в server/alerts.js.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try{
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({chat_id:chatId, text:lines.join("\n"), parse_mode:"HTML", disable_web_page_preview:true}),
      signal:ctl.signal
    });
    return !!(r && r.ok); // успех уведомления менеджеру — критический канал заявки
  }catch(_){ return false; }
  finally{ clearTimeout(timer); }
}

// ── Публикация лота в Telegram-канал (админ жмёт кнопку на странице лота) ──
// Постит бот POST_BOT_TOKEN в канал POST_CHANNEL_ID (@fedukauto). Подпись и выбор
// фото собирает клиент (там уже есть вилка/под-ключ), сервер только отправляет.
async function tgApi(token, method, body){
  // 29.09.2026 (аудит): был без AbortController — зависший fetch держал бы весь admin-запрос tgpost.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  let res;
  try{
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body), signal:ctl.signal
    });
  }catch(e){
    throw new Error(e.name === "AbortError" ? "Telegram не отвечает (таймаут)" : String(e.message || e));
  }finally{ clearTimeout(timer); }
  const payload = await res.json().catch(() => null);
  if(!payload || !payload.ok) throw new Error((payload && payload.description) || `Telegram HTTP ${res.status}`);
  return payload.result;
}
// Разрешённые хосты фото (админ-only, но подстраховка от произвольных URL).
const TG_PHOTO_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(apexauto\.md|copart\.com|iaai\.com|import-motor\.com|lionwood\.software|w8shipping\.com|encar\.com|auctionsapi\.com|kar-media\.com|openlane\.(?:ca|com))\//i;
function tgChannelLink(chatId, messageId){
  const u = String(chatId || "").replace(/^@/, "");
  return (u && !/^-?\d/.test(u) && messageId) ? `https://t.me/${u}/${messageId}` : "";
}
// Имена переменных окружения для постинга. Поддерживаем оба варианта: короткий
// (POST_BOT_TOKEN/POST_CHANNEL_ID) и с префиксом TELEGRAM_ — на Vercel Федор
// завёл их как TELEGRAM_POST_BOT_TOKEN/TELEGRAM_POST_CHANNEL_ID.
function tgPostToken(){ return process.env.POST_BOT_TOKEN || process.env.TELEGRAM_POST_BOT_TOKEN || ""; }
function tgPostChannel(){ return process.env.POST_CHANNEL_ID || process.env.TELEGRAM_POST_CHANNEL_ID || ""; }
async function postLotToChannel({caption, photos}){
  const token = tgPostToken();
  const chatId = tgPostChannel();
  if(!token || !chatId){ const e = new Error("Постинг не настроен: добавьте POST_BOT_TOKEN и POST_CHANNEL_ID в переменные окружения Vercel и передеплойте."); e.status = 400; throw e; }
  const text = String(caption || "").trim();
  const pics = (Array.isArray(photos) ? photos : []).filter(u => typeof u === "string" && TG_PHOTO_HOSTS.test(u)).slice(0, 10);
  const CAP = 1024;
  let first;
  if(!pics.length){
    if(!text){ const e = new Error("Пустой пост: нет ни текста, ни фото."); e.status = 400; throw e; }
    first = await tgApi(token, "sendMessage", {chat_id:chatId, text:text.slice(0, 4096), parse_mode:"HTML", disable_web_page_preview:false});
  }else if(pics.length === 1){
    const capFits = text.length <= CAP;
    first = await tgApi(token, "sendPhoto", {chat_id:chatId, photo:pics[0], caption:capFits ? text : "", parse_mode:"HTML"});
    if(!capFits && text) await tgApi(token, "sendMessage", {chat_id:chatId, text:text.slice(0, 4096), parse_mode:"HTML"});
  }else{
    const capFits = text.length <= CAP;
    const media = pics.map((url, i) => ({type:"photo", media:url, ...(i === 0 && capFits && text ? {caption:text, parse_mode:"HTML"} : {})}));
    const arr = await tgApi(token, "sendMediaGroup", {chat_id:chatId, media});
    first = Array.isArray(arr) ? arr[0] : arr;
    if(!capFits && text) await tgApi(token, "sendMessage", {chat_id:chatId, text:text.slice(0, 4096), parse_mode:"HTML"});
  }
  return {messageId:first && first.message_id, link:tgChannelLink(chatId, first && first.message_id)};
}

// CACHE_VER бампается при изменении нормализации/сортировки: кеш хранит уже
// обработанные ответы, и без этого старая выдача живёт до 6 часов.
const CACHE_VER = "n6";
function cacheKey(action, params){
  return `${CACHE_VER}:${action}:${Array.from(params.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}=${v}`).join("&")}`;
}

// Edge-кэш Vercel (CDN) для медленно меняющихся оценок: повторные открытия того
// же лота/модели отдаются с CDN мгновенно, без вызова функции. stale-while-
// revalidate — отдаём кэш сразу, а обновляем в фоне.
const COMPS_EDGE_CACHE = {"cache-control": "public, s-maxage=900, stale-while-revalidate=86400"};
const STATS_EDGE_CACHE = {"cache-control": "public, s-maxage=3600, stale-while-revalidate=86400"};

// DB_TTL in seconds: search=6h, detail=30мин (аукционы переносят даты — 24h кеш
// показывал устаревшую дату торгов), vin=7d, dict/lists=12h
// search: 3 мин — иначе лот, сыгравший час назад, до 6 часов не появлялся в архиве (кэш живого ответа).
const DB_TTL = {search:180, detail:1800, vin:604800, gens:2592000, showcase:3600, _default:43200};

// Supabase может лечь/тормозить (переполнение, пауза проекта) — его никогда
// не ждём дольше 1.5с (живая база отвечает <300мс), а после двух подряд
// таймаутов/ошибок пропускаем его целиком на 3 минуты (circuit breaker):
// иначе каждый MISS-запрос детальной/каталога терял секунды на мёртвой базе.
const SB_WAIT_MS = 2500;   // 23.09.2026: под нагрузкой (purge + тяжёлые вкладки) чтения кэша выходили за 1.5с и выбивали базу на 3 мин
let sbFails = 0, sbDownUntil = 0;
// 27.12.2026: раньше 2 таймаута подряд выключали базу для ВСЕХ запросов инстанса на 3 минуты — каталог отдавал мгновенные 503, пока база уже отвечала.
// Теперь: 3 подряд и пауза 25 с (после неё следующий запрос сам проверяет базу).
const SB_FAIL_LIMIT = 3, SB_DOWN_MS = 25e3;
function sbUp(){ return Date.now() > sbDownUntil; }
const SB_TIMEOUT = Symbol("sbTimeout");

// AuctionsAPI 429 circuit breaker (29.09.2026, Федор: «идёт большой расход запросов»): у пользовательских
// action уже была обработка 429 (см. конец файла), а крон-пути (sync/buynow/resale/settle/closed) её не
// проверяли вовсе — получив «limit reached», просто продолжали дёргать API на следующем тике (2–10 мин)
// с тем же объёмом, превращая разовое превышение лимита в затяжное. Общий на весь модуль брейкер: как
// только ЛЮБОЙ вызов (крон или пользовательский) поймал 429 — 5 минут все вызовы отваливаются мгновенно
// синтетической 429-ошибкой, без реального похода к API. Отдельно от sbUp — разные апстримы.
let apiDownUntil = 0;
function apiUp(){ return Date.now() > apiDownUntil; }
// Бриф провайдера §11: 429 — ждать Retry-After (секунды или дата); 403 (ключ неверный/подписка истекла/не активна) — остановить
// все вызовы и оповестить, повторять бессмысленно. Без заголовка — прежние 5 минут.
function noteApiRateLimit(retryAfter){
  let wait = 5 * 60e3;
  const ra = String(retryAfter || "").trim();
  if(ra){
    const sec = /^\d+$/.test(ra) ? Number(ra) : (Date.parse(ra) - Date.now()) / 1000;
    if(Number.isFinite(sec) && sec > 0) wait = Math.min(Math.max(sec * 1000, 30e3), 60 * 60e3);
  }
  apiDownUntil = Math.max(apiDownUntil, Date.now() + wait); apiUsage.rateLimited++;
  // 26.11.2026: помним, ЧТО ответил провайдер на 429 (Retry-After сообщает, когда сбросится лимит) — смотреть в ?action=apiusage&hours=N → `last429`.
  try{
    if(Date.now() - last429Saved > 60e3){
      last429Saved = Date.now();
      const v = {at:new Date().toISOString(), retryAfter:ra || null, waitSec:Math.round(wait / 1000), breakerUntil:new Date(apiDownUntil).toISOString()};
      syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify([{k:"api_429", v, updated_at:v.at}])}).catch(() => {});
    }
  }catch(_){}
}
let last429Saved = 0;
function noteApiForbidden(msg){
  apiDownUntil = Math.max(apiDownUntil, Date.now() + 15 * 60e3);
  apiUsage.forbidden++; apiUsage.lastForbidden = String(msg || "").slice(0, 160);
  console.error("[auctionsapi] 403 — вызовы остановлены на 15 мин:", apiUsage.lastForbidden);   // «alert»: виден в логах Vercel и в ?action=apiusage
}
function apiLimitedError(){
  const error = new Error("AuctionsAPI rate-limited (circuit breaker)");
  error.status = 429;
  return error;
}
async function sbGuard(promise, ms){
  if(!sbUp()) return null;
  try{
    const res = await Promise.race([
      promise,
      new Promise(resolve => setTimeout(() => resolve(SB_TIMEOUT), ms || SB_WAIT_MS))
    ]);
    if(res === SB_TIMEOUT){
      if(++sbFails >= SB_FAIL_LIMIT){ sbDownUntil = Date.now() + SB_DOWN_MS; sbFails = 0; }
      return null;
    }
    sbFails = 0;
    return res;
  }catch(_){
    if(++sbFails >= SB_FAIL_LIMIT){ sbDownUntil = Date.now() + SB_DOWN_MS; sbFails = 0; }
    return null;
  }
}

async function getDbCache(key){
  const now = new Date().toISOString();
  const rows = await sbGuard(supabase.list("api_cache", {
    cache_key:`eq.${key}`, expires_at:`gt.${now}`, select:"data", limit:1
  }));
  return rows && rows[0] ? rows[0].data : null;
}

// Stale read: same row, but ignores expires_at — used when the upstream API is down/rate-limited.
async function getDbCacheStale(key){
  const rows = await sbGuard(supabase.list("api_cache", {
    cache_key:`eq.${key}`, select:"data", limit:1
  }));
  return rows && rows[0] ? rows[0].data : null;
}

async function setDbCache(key, data, action, ttlSec){
  try{
    const ttl = ttlSec || DB_TTL[action] || DB_TTL._default;
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    // Запись — best-effort: медленный upsert большого ответа не должен выбивать базу на 3 мин для всех чтений.
    await Promise.race([
      supabase.upsert("api_cache", {cache_key:key, data, expires_at:expiresAt}, "cache_key"),
      new Promise(resolve => setTimeout(resolve, 4000))
    ]);
  }catch(_){}
}

function getCached(key){
  const item = cache.get(key);
  if(!item || item.expires < Date.now()){
    cache.delete(key);
    return null;
  }
  return item.value;
}

function setCached(key, value, ttl){
  cache.set(key, {value, expires:Date.now() + (ttl || CACHE_TTL)});
  // 27.10.2026 (QA-аудит): ключ — весь query-набор фильтров, почти уникален на каждый просмотр
  // каталога — без верхнего предела растёт, пока инстанс тёплый (протухшие записи чистятся только
  // при повторном чтении того же ключа, которого может не быть). Тот же guard, что уже есть у
  // соседних кэшей в этом файле (vinStoreThrottle/filteredCountCache/undatedCountCache/...).
  if(cache.size > 5000) cache.delete(cache.keys().next().value);
}

function safeName(value){
  return value && typeof value === "object" ? value.name || value.title || value.value || "" : String(value || "");
}

function safeNumber(value){
  if(value && typeof value === "object"){
    return safeNumber(value.value || value.amount || value.usd || value.price || value.bid);
  }
  // Фид кодирует «значения нет» отрицательным числом (Copart pre_accident_price: -1). Раньше регэксп
  // срезал минус, и «-1» превращался в 1 → «Оценка (ACV): $1» на странице лота. Отрицательное = нет данных.
  if(typeof value === "number" && value < 0) return 0;
  if(typeof value === "string" && /^\s*-/.test(value)) return 0;
  const number = Number(String(value || "").replace(/[^\d.]/g, ""));
  return Number.isFinite(number) ? number : 0;
}

function normalizeAuction(value){
  // value may be a string ("iaai_com") or an object ({name:"iaai_com", id:1})
  const text = (value && typeof value === "object" ? (value.name || value.title || "") : String(value || "")).toLowerCase();
  if(text.includes("iaai") || text === "1" || value === 1) return "iaai";
  return "copart";
}

function auctionsApiDomain(auction){
  return auction === "iaai" ? "iaai_com" : "copart_com";
}

function auctionsApiDomainId(auction){
  return auction === "iaai" ? "1" : "3";
}

function iaaiSuffix(lot, isCanada){
  if(/^ICB_/i.test(lot)) return "~";   // Canadian CBE — no country code
  // 27.10.2026 (QA-аудит, подтверждено на живом лоте BMW M2 IAAI 12700052, Oshawa, Ontario):
  // «чисто цифровой номер = США» — только эвристика, бывает неверна для Канады. Когда страна
  // лота уже известна (есть location.country из фида) — доверяем ЕЙ, а не формату номера.
  if(isCanada === true) return "~CA";
  if(isCanada === false) return "~US";
  if(/^\d+$/.test(lot))  return "~US"; // страна неизвестна — прежняя эвристика как запасной вариант
  return "~CA";                         // Any other prefix (Imp_, C_, etc.) = Canadian
}

function auctionUrl(auction, lot, isCanada){
  if(!lot) return "";
  return auction === "iaai"
    ? `https://www.iaai.com/VehicleDetail/${encodeURIComponent(lot)}${iaaiSuffix(lot, isCanada)}`
    : `https://www.copart.com/lot/${encodeURIComponent(lot)}`;
}

// vis.iaai.com/deepzoom — полноразмерные тайлы по ~700KB: 18 фото кладут
// страницу в ~12MB и IAAI обрывает часть запросов (битые картинки у канадских
// лотов). Переписываем на их же resizer: 1280px ≈ 230KB, качества хватает
// и карточкам, и лайтбоксу.
function normalizeImageUrl(url){
  const m = String(url || "").match(/^https?:\/\/vis\.iaai\.com\/deepzoom\?.*?imageKey=([^&]+)/i);
  if(!m) return url;
  const key = decodeURIComponent(m[1]).replace(/~RW.*$/i, "");
  return `https://vis.iaai.com/resizer?imageKeys=${encodeURIComponent(key)}&width=1280&height=960`;
}

function imageList(value){
  // images.normal and images.big are the same photos at two resolutions — pick one set only
  const imgNormal = Array.isArray(value?.images?.normal) ? value.images.normal : [];
  const imgBig    = Array.isArray(value?.images?.big)    ? value.images.big    : [];
  const imgArr    = imgBig.length ? imgBig : imgNormal.length ? imgNormal
    : Array.isArray(value?.images) ? value.images : [];

  const sources = [
    imgArr,
    value?.photos,
    value?.photo,
    value?.image,
    value?.image_url,
    value?.thumbnail
  ];
  const list = [];
  for(const source of sources){
    if(Array.isArray(source)) list.push(...source);
    else if(source) list.push(source);
  }
  return list
    .map(item => typeof item === "string" ? item : item?.url || item?.src || "")
    .filter(Boolean)
    .map(normalizeImageUrl)
    .filter((item, index, all) => all.indexOf(item) === index);
}

// Seller: real name + type badge. IAAI has seller_type; Copart detects from name.
function sellerLabel(lot, item){
  let name = safeName(lot?.seller || item?.seller);
  // Фид иногда кладёт в seller имя файла («dsc2.jpg») — это мусор, не продавец.
  if(/\.(jpe?g|png|webp|gif)$/i.test(name) || /^https?:/i.test(name)) name = "";
  const t = safeName(lot?.seller_type || item?.seller_type).toLowerCase();
  // Detect insurance from seller_type or from well-known insurer names
  const nameUp = name.toUpperCase();
  const insurerKeywords = /INSURANCE|GEICO|USAA|CSAA|PROGRESSIVE|ALLSTATE|NATIONWIDE|LIBERTY MUTUAL|STATE FARM|FARMERS|BRISTOL WEST|TRAVELERS|ERIE|MERCURY|ESURANCE|21ST CENTURY|AAA|METLIFE|KEMPER|AMERICAN FAMILY/;
  // seller_type «non_insurance» тоже содержит «insurance» — раньше любой не страховой продавец с именем помечался «· Страховая» (07.11.2026)
  const isInsurance = (/insurance/.test(t) && !/non.?insurance/.test(t)) || (!t && insurerKeywords.test(nameUp));
  const isDealer = /non.?insurance|dealer|dealership|private/.test(t);
  const sObj = (lot?.seller && typeof lot.seller === "object") ? lot.seller : ((item?.seller && typeof item.seller === "object") ? item.seller : null);
  if(name && sObj){
    if(sObj.is_rental === true) return name + " · Прокат";
    if(sObj.is_insurance === true && !/non.?insurance/.test(t)) return name + " · Страховая";
  }
  if(name){
    if(/SIXT|TURO|AVIS|HERTZ|ENTERPRISE|BUDGET RENT|NATIONAL CAR|ALAMO|DOLLAR RENT|THRIFTY|ZIPCAR|GETAROUND|U-?HAUL|RYDER|PENSKE|FIREFLY|PAYLESS|FOX RENT/.test(nameUp)) return name + " · Прокат";   // прокат — хороший продавец, но не страховая
    if(isInsurance) return name + " · Страховая";
    if(isDealer) return name + " · Дилер";
    return name;
  }
  // No name — show type category only
  if(isDealer) return "Дилер / частник";
  if(/insurance/.test(t) && !/non.?insurance/.test(t)) return "Страховая компания";
  if(t) return t.replace(/_/g, " ");
  return "";
}

function keysLabel(lot, item){
  const v = lot?.keys_available != null ? lot.keys_available
    : item?.keys_available != null ? item.keys_available
    : (lot?.keys != null ? lot.keys : item?.keys);
  if(v === true) return "Да";
  if(v === false) return "Нет";
  return safeName(v);
}

function driveLabel(value){
  const t = safeName(value).toLowerCase();
  if(!t) return "";
  if(/all|awd/.test(t)) return "AWD";
  if(/front|fwd/.test(t)) return "FWD";
  if(/rear|rwd/.test(t)) return "RWD";
  if(/4|four/.test(t)) return "4×4";
  return safeName(value);
}

// Штат площадки по названию филиала. Фид у части IAAI-лотов кладёт в location.state штат ТАЙТЛА (Salvage (Idaho)), а не двора:
// «shirley, idaho» при selling_branch «boston - shirley (ma)» и координатах Массачусетса. Штат в скобках филиала — надёжный.
const US_STATE_NAMES = {"al": "alabama", "ak": "alaska", "az": "arizona", "ar": "arkansas", "ca": "california", "co": "colorado", "ct": "connecticut", "de": "delaware", "dc": "district of columbia", "fl": "florida", "ga": "georgia", "hi": "hawaii", "id": "idaho", "il": "illinois", "in": "indiana", "ia": "iowa", "ks": "kansas", "ky": "kentucky", "la": "louisiana", "me": "maine", "md": "maryland", "ma": "massachusetts", "mi": "michigan", "mn": "minnesota", "ms": "mississippi", "mo": "missouri", "mt": "montana", "ne": "nebraska", "nv": "nevada", "nh": "new hampshire", "nj": "new jersey", "nm": "new mexico", "ny": "new york", "nc": "north carolina", "nd": "north dakota", "oh": "ohio", "ok": "oklahoma", "or": "oregon", "pa": "pennsylvania", "ri": "rhode island", "sc": "south carolina", "sd": "south dakota", "tn": "tennessee", "tx": "texas", "ut": "utah", "vt": "vermont", "va": "virginia", "wa": "washington", "wv": "west virginia", "wi": "wisconsin", "wy": "wyoming"};
// Грубые рамки штатов (lat0,lat1,lon0,lon1) — только чтобы поймать ЗАВЕДОМО неверный штат из фида по координатам лота.
// 07.11.2026: IAAI «dallas» (без «(xx)» в названии филиала) с титулом «Salvage (Kansas)» → фид клал state=Kansas при координатах
// Техаса → «grand prairie, kansas», калькулятор считал доставку из Канзаса. Рамки с запасом 0.25°: если точка ВНУТРИ рамки заявленного
// штата — доверяем фиду; вне её — штат заведомо неверен.
const US_STATE_BOX = {al:[30.2,35,-88.5,-84.9],az:[31.3,37,-114.8,-109],ar:[33,36.5,-94.6,-89.6],ca:[32.5,42,-124.4,-114.1],co:[37,41,-109.1,-102],ct:[41,42.1,-73.7,-71.8],de:[38.4,39.8,-75.8,-75],dc:[38.8,39,-77.1,-76.9],fl:[24.5,31,-87.6,-80],ga:[30.4,35,-85.6,-80.8],id:[42,49,-117.2,-111],il:[37,42.5,-91.5,-87.5],in:[37.8,41.8,-88.1,-84.8],ia:[40.4,43.5,-96.6,-90.1],ks:[37,40,-102.1,-94.6],ky:[36.5,39.1,-89.6,-81.9],la:[28.9,33,-94,-89],me:[43,47.5,-71.1,-66.9],md:[37.9,39.7,-79.5,-75],ma:[41.2,42.9,-73.5,-69.9],mi:[41.7,48.3,-90.4,-82.4],mn:[43.5,49.4,-97.3,-89.5],ms:[30.2,35,-91.7,-88.1],mo:[36,40.6,-95.8,-89.1],mt:[44.4,49,-116.1,-104],ne:[40,43,-104.1,-95.3],nv:[35,42,-120,-114],nh:[42.7,45.3,-72.6,-70.6],nj:[38.9,41.4,-75.6,-73.9],nm:[31.3,37,-109.1,-103],ny:[40.5,45,-79.8,-71.9],nc:[33.8,36.6,-84.3,-75.4],nd:[45.9,49,-104.1,-96.5],oh:[38.4,42,-84.8,-80.5],ok:[33.6,37,-103,-94.4],or:[42,46.3,-124.6,-116.5],pa:[39.7,42.3,-80.5,-74.7],ri:[41.1,42,-71.9,-71.1],sc:[32,35.2,-83.4,-78.5],sd:[42.5,45.9,-104.1,-96.4],tn:[35,36.7,-90.3,-81.6],tx:[25.8,36.5,-106.7,-93.5],ut:[37,42,-114.1,-109],vt:[42.7,45,-73.4,-71.5],va:[36.5,39.5,-83.7,-75.2],wa:[45.5,49,-124.8,-116.9],wv:[37.2,40.6,-82.7,-77.7],wi:[42.5,47.1,-92.9,-86.8],wy:[41,45,-111.1,-104]};
function stateByCoords(lat, lon, claimed){
  if(!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  const pad = 0.25, inBox = b => lat >= b[0] - pad && lat <= b[1] + pad && lon >= b[2] - pad && lon <= b[3] + pad;
  const cb = US_STATE_BOX[claimed];
  if(cb && inBox(cb)) return null;           // фид прав (или не опровергнут)
  if(!cb && claimed) return null;            // AK/HI и пр. — рамки нет, не трогаем
  let best = null, bd = Infinity;
  for(const [code, b] of Object.entries(US_STATE_BOX)){
    if(!inBox(b)) continue;
    const d = Math.hypot(lat - (b[0] + b[1]) / 2, (lon - (b[2] + b[3]) / 2) * 0.8);
    if(d < bd){ bd = d; best = code; }
  }
  return best;
}
function yardFix(lot){
  try{
    if(String(lot?.location?.country?.iso || "us").toLowerCase() !== "us") return null;
    const claimed = String(lot?.location?.state?.code || "").toLowerCase();
    const m = safeName(lot?.selling_branch || lot?.branch).toLowerCase().match(/\(([a-z]{2})\)\s*$/);
    if(m && US_STATE_NAMES[m[1]]){
      if(claimed === m[1]) return null;
      return {code:m[1], name:US_STATE_NAMES[m[1]]};
    }
    // Филиал без «(xx)» («dallas»): проверяем штат из фида по координатам двора
    const code = stateByCoords(Number(lot?.location?.latitude), Number(lot?.location?.longitude), claimed);
    if(code && code !== claimed && US_STATE_NAMES[code]) return {code, name:US_STATE_NAMES[code]};
    return null;
  }catch(_){ return null; }
}

function locationLabel(loc){
  if(!loc) return "";
  if(typeof loc === "string") return loc;
  if(typeof loc === "object"){
    const city = safeName(loc.city || loc.name);
    const state = safeName(loc.state || loc.state_code || loc.region);
    const country = safeName(loc.country || loc.country_code);
    const tail = state || country;
    return [city, tail].filter(Boolean).join(", ");
  }
  return "";
}

// Sale status = reserve type of the lot (not the vehicle condition).
// Sources: lots[0].auction_type ("pure_sale"), lots[0].seller_reserve, is_timed_auction.
function saleStatusInfo(lot, item, auction){
  // seller_reserve: раньше число, с сентября 2026 — объект {price, updated_at} (резерв продавца на Timed).
  const rawRes = lot?.seller_reserve != null ? lot.seller_reserve : item?.seller_reserve;
  let reserve = rawRes && typeof rawRes === "object" ? Number(rawRes.price) || 0 : Number(rawRes) || 0;
  // 27.11.2026 (IAAI 46399247: «резерв $777 725» при ACV $16 500): у части лотов фид кладёт в seller_reserve мусор. Резерв выше
  // max(3×ACV, $15 000) или выше $300 000 — не данные, игнорируем (иначе «пол Timed» поднимал финал продажи до мусорной суммы).
  { const acvN = safeNumber(lot?.actual_cash_value || lot?.pre_accident_price || item?.acv); if(reserve > 300000 || (reserve > 0 && reserve > Math.max(acvN > 0 ? acvN * 3 : 0, 15000) && acvN > 0)) reserve = 0; }
  const reserveAt = rawRes && typeof rawRes === "object" ? (rawRes.updated_at || "") : "";
  const auctionType = safeName(lot?.auction_type || item?.auction_type).toLowerCase();
  // 30.09.2026 (Федор: «Timed показывает 426, а реально ~4182» — проверил: в БД лежит ~19.7k «скоро»
  // IAAI-лотов, 23% из них по факту должно быть Timed (≈4.5k, почти сходится с 4182), а timed:true
  // стоит только у 426 — 90%+ настоящих Timed-лотов ТЕРЯЛИСЬ). Причина: is_timed_auction на массовом
  // /cars (используется синком upcoming/changes) не всегда отдаётся — а те же самые доп. сигналы
  // (auction_type/sale_type текстом, характерное НЕ :00/:15/:30/:45 время закрытия) УЖЕ применялись
  // в этом файле для прошлых раундов истории цены (priceHistoryRaw, looksTimed — исправление 23.09.2026),
  // но не были подключены сюда, к статусу САМОГО лота — источнику бейджа «Timed» и фильтра saleStatus=timed.
  // looksTimed — только для IAAI: у Copart Timed не бывает вовсе (правило подтверждено ?action=feedcount
  // 23.09.2026), не хотим ложных «Timed» на его собственных нестандартных датах.
  const saleTypeText = safeName(lot?.sale_type || item?.sale_type || lot?.type || item?.type).toLowerCase();
  // 30.09.2026 (второй проход): проверил напрямую по данным — для лотов дальше ~14ч до торгов ни
  // is_timed_auction, ни «кривая» минута sale_date ещё не проставлены фидом вообще (это не наш баг
  // детекции, IAAI решает/публикует Timed-статус близко к торгам). Но чуть выше в этой же функции
  // (currentBid) уже используется timed_start_bid — поле, которое, по документированному наблюдению,
  // бывает заполнено ТОЛЬКО у timed-лотов (у обычных живёт bid/current_bid). Раз оно уже используется
  // как признак «это timed» для расчёта ставки, но не для самого флага timed — добавляю сюда тоже.
  const hasTimedStartBid = lot?.timed_start_bid != null && lot?.timed_start_bid !== "";
  // 01.10.2026 (Федор: «Timed работает только на сегодня ночью — если торгов пока не видно на
  // площадке, значит и даты у фида быть не должно; дата отсутствует → это НЕ активный Timed, а
  // залежавшееся значение timed_start_bid от прошлого захода»): реальный пример — IAAI 44896282
  // и ещё ~1% текущих Timed-лотов отдавали бейдж «Timed» вообще без даты торгов, что по словам
  // Федора физически не бывает. Комментарий 30.09.2026 ниже предполагал обратное (ловить Timed
  // ДО того, как фид проставит дату) — по факту это была неверная гипотеза, проверка на живых
  // лотах (41632468: timed_start_bid $66k при реальной ставке $5.2k) показала как раз залежь.
  // Теперь hasTimedStartBid/looksTimed доверяем ТОЛЬКО когда у лота есть сама дата торгов.
  const feedSaleDate = lot?.sale_date || item?.sale_date;
  const hasFeedSaleDate = Number.isFinite(Date.parse(feedSaleDate || ""));
  const timed = lot?.is_timed_auction === true || item?.is_timed_auction === true || lot?._timedActive === true
    || /timed/.test(auctionType) || /timed/.test(saleTypeText)
    || (auction === "iaai" && hasFeedSaleDate && (hasTimedStartBid || looksTimed(feedSaleDate)));
  let key = "", label = "";
  if(reserve != null && Number(reserve) > 0){ key = "min_reserve"; label = "Минимальный резерв"; }
  // 08.12.2026 (Федор, Copart Jetta 71240436): тип торгов «on_approval» — у DreamBid «На утверждении», а не «Минимальный резерв» (ключ фильтра не меняем)
  if(auctionType === "on_approval"){ if(!key) key = "on_approval_type"; label = "На утверждении"; }
  else if(auctionType === "pure_sale"){ key = "no_reserve"; label = "Без резерва"; }
  if(!label && timed){ key = "timed"; label = "Timed аукцион"; }
  else if(label && timed){ label += " · Timed"; }
  return {key, label, timed, reserve:reserve > 0 ? Math.round(reserve) : 0, reserveAt};
}

function lotStatus(item, lot){
  const text = [
    item?.status,
    item?.lot_status,
    item?.lotStatus,
    lot?.status,
    lot?.lot_status,
    lot?.lotStatus
  ].map(safeName).find(Boolean) || "";
  const lowered = text.toLowerCase();
  if(lowered.includes("sold")) return "sold";
  if(lowered.includes("buy")) return "buy now";
  if(lowered.includes("upcoming") || lowered.includes("future")) return "upcoming";
  if(lowered.includes("live") || lowered.includes("active")) return "live";
  // 27.10.2026 (Федор: лоты без даты торгов показывались «Идут торги»): раньше пустой/непонятный
  // статус фида (нет status/lot_status у item и lot) по умолчанию давал "live" — клиентский dbLive()
  // без auctionDate падал на regex по lotStatus/statusName и матчил «live» буквально, показывая
  // «Идут торги» лоту, у которого в фиде вообще нет даты аукциона. Неизвестный статус — нейтральный
  // "sale", не "live".
  return text || "sale";
}

// Для мото/ATV/спецтехники фид не отдаёт manufacturer/model (null) — марки нет
// в справочнике /manufacturers. Достаём её из title по известному списку брендов,
// остаток заголовка после марки считаем моделью (BidCars делает так же).
const TITLE_MAKES = [
  "Harley-Davidson", "Harley Davidson", "Can-Am", "Can Am", "Cf Moto", "CFMoto",
  "Polaris", "Arctic Cat", "Yamaha", "Kawasaki", "Suzuki", "Honda", "KTM",
  "Ducati", "Triumph", "Indian", "Aprilia", "Moto Guzzi", "Royal Enfield",
  "Vespa", "Piaggio", "Zero", "Segway", "Hisun", "Kayo", "Coleman", "SSR",
  "Tao Tao", "TaoTao", "Benelli", "Husqvarna", "Gas Gas", "GasGas", "Sherco",
  "Beta", "Sea-Doo", "Ski-Doo", "Seadoo", "Skidoo", "Bombardier", "Odes",
  "Massimo", "Linhai", "Argo", "American Landmaster", "Landmaster",
  "Intimidator", "Tracker", "Textron", "Cub Cadet", "John Deere", "Kubota", "Bobcat"
];
// Марка/модель по названию, когда фид их не отдал (30.11.2026, Федор: у ~40% лотов IAAI Канада нет manufacturer/model — «2025 Chevrolet Trax», «2024 Toyota Tundra» —
// и фильтр по марке/модели их терял). Берём справочник server/gen-models.js (model_id → [make_id, марка, модель]); марка — по началу названия, модель — по самому длинному совпадению.
let _mkIndex = null;
function mkIndex(){
  if(_mkIndex) return _mkIndex;
  const GM = require("../server/gen-models");
  const makes = new Map(), models = new Map();
  for(const [mid, v] of Object.entries(GM)){
    const [makeId, makeName, modelName] = v;
    if(!makes.has(makeId)) makes.set(makeId, {id:makeId, name:makeName, low:String(makeName).toLowerCase()});
    if(!models.has(makeId)) models.set(makeId, []);
    models.get(makeId).push({id:Number(mid), name:modelName, low:String(modelName).toLowerCase()});
  }
  for(const arr of models.values()) arr.sort((a, b) => b.low.length - a.low.length);
  _mkIndex = {makes:[...makes.values()].sort((a, b) => b.low.length - a.low.length), models};
  return _mkIndex;
}
function deriveMakeModel(title, year){
  let rest = String(title || "").trim();
  if(!rest) return null;
  if(year) rest = rest.replace(new RegExp(`^\\s*${year}\\s+`), "");
  const low = rest.toLowerCase();
  const idx = mkIndex();
  const mk = idx.makes.find(m => low.startsWith(m.low + " ") || low === m.low);
  if(!mk) return null;
  const after = low.slice(mk.low.length).trim();
  const md = (idx.models.get(mk.id) || []).find(m => after === m.low || (after.startsWith(m.low) && !/[a-z0-9]/.test(after.charAt(m.low.length) || " ")));
  return {makeId:mk.id, make:mk.name, modelId:md ? md.id : null, model:md ? md.name : ""};
}
function makeFromTitle(title, year){
  let rest = String(title || "").trim();
  if(!rest) return null;
  if(year) rest = rest.replace(new RegExp(`^\\s*${year}\\s+`), "");
  const low = rest.toLowerCase();
  let best = "";
  for(const m of TITLE_MAKES){
    const ml = m.toLowerCase();
    if(low.startsWith(ml + " ") || low === ml){
      if(ml.length > best.length) best = m;
    }
  }
  if(!best) return null;
  return {make:best, model:rest.slice(best.length).trim()};
}
// Фид иногда отдаёт item.manufacturer/model от СТАРОЙ машины, переиспользовавшей номер лота: площадка обновляет
// title/VIN/фото под новый автомобиль, а ссылка на марку/модель у поставщика феда — нет (02.10.2026, IAAI 40081510:
// title «2015 Toyota Rav4 Le», VIN Toyota, но manufacturer/model = Tesla/Model Y — лот вылезал в каталоге по фильтру
// «Tesla Model Y»). Title почти всегда содержит имя производителя целиком (оба поля — из одного источника феда);
// если нет — доверять make_id/model_id для ФИЛЬТРА каталога нельзя. Title/VIN/фото не трогаем, только числовые id.
function titleMakeMismatch(title, manufacturerName){
  const mk = String(manufacturerName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if(mk.length < 3) return false;   // короткое/пустое имя — не на чем надёжно сверять
  const t = String(title || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return t.length > 0 && !t.includes(mk);
}

// 07.11.2026 (документация auctionsapi «Автомобили, лоты и ID» + реальный ответ /cars): во вложенных lots машины лежат записи РАЗНЫХ площадок и заходов,
// порядок НЕ «новые первыми» (BMW M3 CS: lots[0] — старый IAAI-лот со ставкой $575 от 07.10, а продан он на Copart за $77 000 23.10, lots[1]).
// «Текущий» лот выбираем явно: 1) запрошенный номер лота (страница лота), 2) лот нужной площадки (обход по domain_id), 3) самый свежий по created_at.
// Остальные остаются после него — это «прошлые заходы» для истории (код читает lots.slice(1)). Однажды упорядоченное помечаем (_lotsPinned).
function orderLots(item, {lot = "", domainId = 0} = {}){
  if(!item || !Array.isArray(item.lots) || item.lots.length < 2 || item._lotsPinned) return item;
  const want = Number(domainId) || 0;
  const wantLot = String(lot || "").replace(/~.*/, "");
  const idOf = l => { const d = l && l.domain; return Number(d && typeof d === "object" ? d.id : NaN); };
  const lotMatch = l => !!wantLot && [l?.lot, l?.external_id].some(v => v != null && String(v).replace(/~.*/, "") === wantLot);
  const createdTs = l => { const t = Date.parse(l?.created_at || ""); return Number.isFinite(t) ? t : 0; };
  const ranked = item.lots.map((l, i) => ({l, i, a:lotMatch(l) ? 1 : 0, b:want && idOf(l) === want ? 1 : 0, c:createdTs(l)}));
  ranked.sort((x, y) => (y.a - x.a) || (y.b - x.b) || (y.c - x.c) || (x.i - y.i));
  item.lots = ranked.map(r => r.l);
  Object.defineProperty(item, "_lotsPinned", {value:true, enumerable:false, configurable:true});
  return item;
}

// /archived-lots (simple_paginate=1) отдаёт числа и даты объектами {value, updated_at} — bid, final_bid, sale_date…
// (26.09.2026: из-за этого ВСЕ закрытые лоты из этого фида писались живыми без финала и в архив не попадали). Разворачиваем на месте:
// поле = value, время обновления — в <поле>_updated_at. seller_reserve ({price, updated_at}) не трогаем — его разбирает saleStatusInfo.
function unwrapFeedValues(obj){
  if(!obj || typeof obj !== "object") return obj;
  for(const k of Object.keys(obj)){
    const v = obj[k];
    if(v && typeof v === "object" && !Array.isArray(v) && "value" in v && Object.keys(v).every(x => x === "value" || x === "updated_at")){
      if(v.updated_at !== undefined && obj[k + "_updated_at"] === undefined) obj[k + "_updated_at"] = v.updated_at;
      obj[k] = v.value;
    }
  }
  return obj;
}

function normalizeLot(source, fallbackAuction = "copart"){
  const item = source?.data && !Array.isArray(source.data) ? source.data : source;
  tesla.fixTeslaItem(item);   // модель Tesla — по VIN, фид её путает
  orderLots(item);
  const lots = Array.isArray(item?.lots) ? item.lots : [];
  // плоская запись (как отдаёт /archived-lots): поля лота лежат в самом item, а item.lot — просто номер лота (строка/число), не объект
  let lot = unwrapFeedValues(lots[0] || (item?.lot && typeof item.lot === "object" ? item.lot : item));
  unwrapFeedValues(item);
  // 30.11.2026 (Федор: новый формат Copart/IAAI): sale_date = дата ОСНОВНОГО аукциона, timed_sale_date = дата/время окончания Timed-аукциона
  // (null, если нет). Раньше у Timed-лота фид клал в sale_date «следующий слот», из-за чего проданные на Timed лоты висели активными с будущей датой.
  // Эффективная дата = ближайшее будущее событие; Timed уже закончился, а основной аукцион впереди — показываем основной; продан на Timed — дата Timed.
  let timedEndIso = "";
  {
    const tTs = Date.parse(String(lot?.timed_sale_date || item?.timed_sale_date || ""));
    if(Number.isFinite(tTs)){
      timedEndIso = new Date(tTs).toISOString();
      const mTs = Date.parse(String(lot?.sale_date || lot?.auction_date || ""));
      const sv = lot?.status != null ? lot.status : item?.status;
      const stId = sv && typeof sv === "object" ? Number(sv.id) : Number(sv);
      const soldLike = stId === 6 || /^sold$/i.test(String(sv && typeof sv === "object" ? sv.name : sv || ""));
      const now = Date.now();
      let eff = tTs;
      if(Number.isFinite(mTs)){
        if(soldLike && tTs <= now) eff = tTs;
        else if(tTs > now) eff = mTs > now ? Math.min(tTs, mTs) : tTs;
        else{
          // 17.12.2026 (Федор: «если на Timed ставка перебила резерв — машина продана, новых торгов уже не будет; дата основного аукциона показана просто базово»,
          // IAAI 46423084: Timed закрылся 17.12 со ставкой $16 900 > резерв $15 800, а в sale_date остался слот основного аукциона 24.12). Timed закончился и ставка
          // достигла резерва → продан на Timed (дата = окончание Timed), будущую дату основного аукциона игнорируем. Резерв не набран — лот уходит на основной аукцион.
          const rr = lot?.seller_reserve != null ? lot.seller_reserve : item?.seller_reserve;
          const resv = rr && typeof rr === "object" ? Number(rr.price) || 0 : Number(rr) || 0;
          const bidNow = safeNumber(lot?.bid || lot?.current_bid || item?.current_bid || item?.bid);
          const acvN = safeNumber(lot?.actual_cash_value || lot?.pre_accident_price || item?.acv);
          const resvOk = resv > 0 && resv <= 300000 && !(acvN > 0 && resv > Math.max(acvN * 3, 15000));   // мусорный резерв (см. saleStatusInfo) не считаем
          const metOnTimed = resvOk && bidNow > 0 && bidNow >= resv - reserveSlack(resv);
          eff = mTs > now ? (metOnTimed ? tTs : mTs) : Math.max(tTs, mTs);
        }
      }
      const effIso = new Date(eff).toISOString();
      lot = {...lot, sale_date:effIso, _timedActive:eff === tTs};
    }
  }
  const auction = normalizeAuction(item?.auction || lot?.auction || item?.domain || lot?.domain || fallbackAuction);
  let make = safeName(item?.manufacturer || item?.make || item?.brand);
  let model = safeName(item?.model);
  const year = safeNumber(item?.year);
  if(!make){
    const parsed = makeFromTitle(item?.title, year);
    if(parsed){ make = parsed.make; model = model || parsed.model; }
  }
  const lotNumber = String(lot?.lot || lot?.lot_number || lot?.lotNumber || lot?.external_id || item?.lot || item?.lot_number || item?.lotNumber || "").replace(/~.*/, "");
  // For IAAI: external_id is the stock number used in the URL (lot.lot is the internal API id).
  const iaaiExternalId = auction === "iaai" ? String(lot?.external_id || lotNumber).replace(/~.*/, "") : "";
  const title = powertrain.cleanTitle(item?.title || [year, make, model].filter(Boolean).join(" ") || "Автомобиль");
  // 30.11.2026 (Федор, IAAI 40096913 — «2024 Hyundai Elantra» в превью, а на странице BMW i5 M60 «продан за 1 050 CAD 15.09.2024»):
  // IAAI переиспользует номер лота (stock #) под другую машину, а фид у такой записи обновляет title/VIN/фото/линию, но оставляет
  // от СТАРОЙ машины (1) manufacturer/model/generation и (2) данные продажи (sale_date, status sold, bid). На странице лота
  // получались «Hyundai/Elantra» в крошках и превью и «Продано 1 050 CAD» у живой BMW i5 (ACV 86 884 CAD, торги реально 30.11.2026).
  // (1) Марку/модель берём из title по справочнику, чужие id (марка/модель/поколение/двигатель) сбрасываем.
  // (2) Продажу считаем чужой только при совокупности: марка в title не совпала с manufacturer, продажа старше 14 дней и цена
  //     < 4% оценки авто (ACV) — у обычного проданного лота такого сочетания нет. Тогда дату/статус/ставки/раунды лота обнуляем:
  //     честнее «дата аукциона не назначена», чем «продано» чужой ценой. Реальную дату торгов фид в этом случае не отдаёт.
  const mmBad = titleMakeMismatch(title, item?.manufacturer?.name || make);
  let mmFix = null;
  if(mmBad){
    try{ mmFix = deriveMakeModel(title, year); }catch(_){ mmFix = null; }
    if(mmFix && mmFix.make && !titleMakeMismatch(title, mmFix.make)){
      make = mmFix.make;
      // справочник моделей может не знать новую модель (i5) — тогда модель = хвост названия после года и марки
      model = mmFix.model || String(title).replace(new RegExp(`^\\s*${year}\\s+`), "").slice(make.length).trim();
    }
    else mmFix = null;
  }
  let staleSale = "";
  if(mmBad){
    const rs = lot?.status ?? item?.status;
    const rsId = typeof rs === "number" ? rs : (typeof rs === "string" && /^\d+$/.test(rs) ? Number(rs) : (rs && rs.id != null ? Number(rs.id) : null));
    const soldish = rsId === 6 || /sold/i.test(safeName(rs));
    const sdTs0 = Date.parse(lot?.sale_date || lot?.auction_date || "");
    const paid0 = safeNumber(lot?.final_bid || lot?.finalBid || lot?.winning_bid || lot?.sale_price || lot?.bid);
    const acv0 = safeNumber(lot?.actual_cash_value || lot?.estimated_retail_value || item?.estimated_retail_value);
    if(soldish && Number.isFinite(sdTs0) && sdTs0 < Date.now() - 14 * 864e5 && acv0 > 5000 && paid0 > 0 && paid0 < acv0 * 0.04){
      staleSale = new Date(sdTs0).toISOString();
      lot = {...lot, sale_date:"", auction_date:"", status:{id:3, name:"sale"}, bid:0, current_bid:0, final_bid:0, winning_bid:0, sale_price:0,
        bid_updated_at:"", final_bid_updated_at:"", prices:[], timed_start_bid:0};
    }
  }
  const yard = yardFix(lot);
  const location = yard ? [safeName(lot?.location?.city), yard.name].filter(Boolean).join(", ") : (locationLabel(lot?.location) || safeName(lot?.branch || lot?.selling_branch) || locationLabel(item?.location));
  // Служебный код фида «Ao» (id 84257) — не повреждение, а мусор справочника: скрываем (Федор 07.11.2026).
  const dmgClean = v => { const n = safeName(v).trim(); return (/^ao$/i.test(n) || (v && typeof v === "object" && Number(v.id) === 84257)) ? "" : safeName(v); };
  const primaryDamage = dmgClean(lot?.damage?.main || lot?.primary_damage || lot?.primaryDamage || item?.primary_damage || item?.damage);
  const secondaryDamage = dmgClean(lot?.damage?.second || lot?.secondary_damage || lot?.secondaryDamage || item?.secondary_damage);
  const isCanadaLot = (() => {
    // 07.11.2026: документация «Цены» — суммы без кода валюты, но у лота есть отдельное поле currency («USD»/«CAD»).
    // Раньше канадские лоты узнавали только по локации; валюта лота — прямой признак, не зависящий от того, как записан город.
    const curRaw = lot?.currency ?? item?.currency;
    const cur = String(curRaw && typeof curRaw === "object" ? (curRaw.code || curRaw.name || "") : (curRaw || "")).toUpperCase();
    if(cur === "CAD") return true;
    const iso = String(lot?.location?.country?.iso || lot?.location?.country_code || lot?.location?.country || "").toLowerCase();
    if(iso === "ca" || iso === "canada") return true;
    return /\bcanada\b|,\s*(qc|on|ab|bc|mb|sk|ns|nb|nl|pe)\s*$/i.test(String(location || ""));
  })();
  // Одометр Канады — хроника правок (не трогать логику без новых фото приборки, см. ниже):
  // 28.09.2026 отменили канадскую поправку («фид сам отдаёт корректные mi/km»).
  // 27.10.2026 утро (Федор, Audi S7 COPART 69341226): кластер «85075 km», фид дал только
  // odometer.mi=85075 без km → вернули поправку для Copart: сырое число = км, мили делением.
  // 27.10.2026 вечер (Федор, Toyota Prius IAAI 12640239 + BMW M2 IAAI 12700052): у IAAI поле .mi
  // оказалось настоящими милями (Prius) или честной парой mi+km (BMW M2) → поправку сузили ТОЛЬКО
  // до Copart (`auction === "copart"`), IAAI Канада снова доверяет mi/km фида напрямую.
  // ⚠️ 28.10.2026 (Федор, 4 новых лота IAAI Канада с фото приборки + 2 из них сверены НАПРЯМУЮ со
  // страницей iaai.com, где сам аукцион подписывает «Odometer: N Km (Actual)»): Infiniti Q50
  // 12560044 (кластер 157 856 км, мы показали 98 087 км), фургон 12546008 Montreal/Laval (кластер
  // 6 087 км, мы показали 3 782 км), Range Rover Sport 12058614 Hamilton ON (iaai.com «76 196 Km»,
  // мы показали 47 346 км), Tesla Model Y 12528899 (iaai.com «36 260 km», мы показали 22 531 км) —
  // у ВСЕХ четырёх в поле .mi от фида ПУСТО, а .km содержит число, которое ≈ истинные км / 1.609
  // (т.е. фид положил в ключ km как раз МИЛИ, а не км — зеркальный баг к Audi S7, только наоборот и
  // под другим ключом). Доверие IAAI-полям как есть (правка того же дня, вечер) было верно для
  // Prius/BMW M2 (у обоих .mi был заполнен и честен), но ломается именно на лотах, где .mi ПУСТ, а
  // заполнен только .km — тогда .km и есть замаскированные мили.
  // Итог — узкое правило именно под эти 4 подтверждённых случая: IAAI + Канада + .mi ПУСТ + .km
  // заполнен → .km трактуем как мили, умножаем на 1.609 для настоящих км. Если .mi заполнен (один
  // или в паре с .km) — как раньше, доверяем напрямую. Это НЕ отменяет копартовскую поправку и не
  // трогает случаи, где у IAAI mi заполнено (Prius/BMW M2 остаются верными).
  // ⚠️ Фид по одометру Канады систематически ненадёжен (минимум 3 РАЗНЫХ класса бага на 7 проверенных
  // лотах — mi=км у Copart, mi=мили честно у части IAAI, km=мили у другой части IAAI) — предсказать
  // новый случай по формуле нельзя, только по фото приборки/странице аукциона. Новый контрпример —
  // чинить точечно по номеру лота (как GEN_OVERRIDES), не переписывать правило вслепую в третий раз.
  const odoMi = safeNumber(lot?.odometer?.mi);
  const odoKm = safeNumber(lot?.odometer?.km);
  const odoLegacy = safeNumber(typeof lot?.odometer === "object" ? 0 : lot?.odometer) || safeNumber(item?.odometer) || safeNumber(item?.mileage);
  let odometer, odometerKmVal;
  if(isCanadaLot && auction === "copart"){
    const rawKm = odoMi || odoKm || odoLegacy;
    odometerKmVal = rawKm;
    odometer = rawKm ? Math.round(rawKm / 1.609) : 0;
  } else if(isCanadaLot && auction === "iaai" && !odoMi && odoKm){
    odometer = odoKm;
    odometerKmVal = Math.round(odoKm * 1.609);
  } else {
    odometer = odoMi || (odoKm ? Math.round(odoKm / 1.609) : odoLegacy);
    odometerKmVal = odoKm || (odoMi ? Math.round(odoMi * 1.609) : (odoLegacy ? Math.round(odoLegacy * 1.609) : 0));
  }
  // У timed-аукционов ставка живёт в timed_start_bid, а bid пуст. 01.10.2026 (тот же разбор, что
  // у saleStatusInfo ниже): доверяем timed_start_bid как ставке, только если у лота есть дата
  // торгов — без даты это не реальный активный Timed, а залежавшееся значение прошлого захода.
  const hasFeedSaleDateForBid = Number.isFinite(Date.parse(lot?.sale_date || item?.sale_date || ""));
  const currentBid = safeNumber(lot?.bid || lot?.current_bid || lot?.currentBid || item?.current_bid || item?.bid)
    || (hasFeedSaleDateForBid ? safeNumber(lot?.timed_start_bid) : 0);
  const finalBid = safeNumber(lot?.final_bid || lot?.finalBid || lot?.winning_bid || lot?.sale_price);
  const buyNow = safeNumber(lot?.buy_now || lot?.buyNow || item?.buy_now || item?.buyNow);
  const statusName = safeName(lot?.status || item?.status);
  const rawStatusId = (lot?.status ?? item?.status);
  const statusId = typeof rawStatusId === "number" ? rawStatusId
    : typeof rawStatusId === "string" && /^\d+$/.test(rawStatusId) ? Number(rawStatusId)
    : (rawStatusId?.id != null ? Number(rawStatusId.id) : null);
  const sale = saleStatusInfo(lot, item, auction);
  const rawHistory = (Array.isArray(lot?.prices) && lot.prices.length) ? lot.prices
    : (Array.isArray(item?.prices) && item.prices.length) ? item.prices
    : (() => {
        if(!Array.isArray(item?.lots)) return [];
        // Prefer a nested prices array inside any lot
        const withPrices = item.lots.find(l => Array.isArray(l?.prices) && l.prices.length);
        if(withPrices) return withPrices.prices;
        // Search results: item.lots[1+] are prior auction attempts for the same VIN
        if(item.lots.length > 1) return item.lots.slice(1);
        return [];
      })();
  // История цены = только реальные прошлые аукционы (по sale_date).
  // final_bid_updated_at — это время обновления записи в API, не дата торгов:
  // с ним снапшоты ставок выглядели как «2 аукциона за ночь с разницей 7 минут».
  if(rawHistory[0] && typeof rawHistory[0] === "object") normalizeLot.lastRawHistKeys = Object.keys(rawHistory[0]);
  const priceHistoryRaw = rawHistory.map(p => ({
    bid:safeNumber(p?.bid || p?.final_bid || p?.current_bid),
    buyNow:safeNumber(p?.buy_now_price || p?.buy_now),
    date:p?.sale_date || "",
    status:safeName(p?.status),
    // Timed-раунд (Федор 23.09.2026): в истории показываем «Timed · не продан» и сумму.
    timed:p?.is_timed_auction === true || p?.timed === true || /timed/i.test(String(p?.auction_type || p?.sale_type || p?.type || "")) || looksTimed(p?.sale_date),
    lot:String(p?.lot || p?.lot_number || p?.lotNumber || p?.external_id || "").replace(/~.*/, "")
  })).filter(p => (p.bid || p.buyNow) && p.date && new Date(p.date).getTime() < Date.now());
  // Один аукцион — одна запись: дедуп по дню торгов, оставляем максимальную ставку.
  const byDay = new Map();
  for(const p of priceHistoryRaw){
    const day = String(p.date).slice(0, 10);
    const prev = byDay.get(day);
    if(!prev || (p.bid || 0) > (prev.bid || 0)) byDay.set(day, p);
  }
  // «Не продан за $200» — это перенос лота без реальных ставок (пребид-заглушка),
  // а не финальная ставка торгов. DreamBid такие записи не показывает — мы тоже:
  // скрываем not_sold с копеечной ставкой (< $300 или < 2% от оценки авто).
  const ervForNoise = safeNumber(lot?.actual_cash_value || lot?.estimated_retail_value || item?.estimated_retail_value || 0);
  const noiseCap = Math.max(300, ervForNoise * 0.02);
  // Перенос даты торгов (Copart Future → новая дата) создаёт запись not_sold
  // с промежуточным пребидом — это не прошлые торги. Признак: лот активен
  // с будущей датой, а его пребид-цикл непрерывен (текущая ставка выше
  // «финала» недавней записи). При честной непродаже ставка обнуляется,
  // так что реальные relist-записи под правило не попадают.
  const saleTs = Date.parse(lot?.sale_date || lot?.auction_date || "");
  const saleUpcoming = Number.isFinite(saleTs) && saleTs > Date.now();
  // Проверка на здравый смысл: «не продан за $78 000» при оценке авто $54 000 и выкупе $41 500
  // (BMW M4, лот 64624966) — не ставка. Продавец не откажется от 78k, чтобы выставить выкуп за 41.5k:
  // фид записал в поле ставки что-то иное (запрос продавца/сорванную ставку). Такие записи непроданных
  // раундов выбрасываем: ставка выше 115% оценочной стоимости или в 1.5+ раза выше текущего «Купить сейчас».
  const buyNowNow = safeNumber(lot?.buy_now || item?.buy_now);
  const absurdBid = p => /not_sold/i.test(p.status) && (p.bid || 0) > 0
    && ((ervForNoise > 0 && p.bid > ervForNoise * 1.15) || (buyNowNow > 0 && p.bid > buyNowNow * 1.5));
  const priceHistory = Array.from(byDay.values())
    .filter(p => !absurdBid(p))
    .filter(p => !(/not_sold/i.test(p.status) && (p.bid || 0) > 0 && (p.bid || 0) < noiseCap && !p.buyNow))
    .filter(p => !(saleUpcoming && currentBid > 0 && /not_sold/i.test(p.status)
      && (p.bid || 0) > 0 && (p.bid || 0) < currentBid
      && Date.parse(p.date) > Date.now() - 30 * 864e5))
    .sort((a, b) => a.date < b.date ? 1 : -1);
  // Запись с датой текущих торгов — это финал ЭТОГО аукциона, а не прошлая
  // продажа: машина, впервые вышедшая на торги, не должна выглядеть как
  // «продавалась ранее». Помечаем — фронт не считает её историей.
  // Пока аукцион не завершён (final_bid нет), API вешает на prices-записи
  // технические таймстампы постановки/переноса лота — они попадают на соседние
  // дни (у 45050740: снапшот «not_sold $10,300» за 27 авг при торгах 28-го).
  // DreamBid такие относит к текущему циклу — записи в пределах ±3 суток
  // от даты торгов у незавершённого лота тоже считаем текущими.
  const currentSaleDay = String(lot?.sale_date || lot?.auction_date || "").slice(0, 10);
  if(currentSaleDay){
    priceHistory.forEach(p => {
      if(String(p.date).slice(0, 10) === currentSaleDay){ p.current = true; return; }
      const ts = Date.parse(p.date);
      if(!finalBid && Number.isFinite(ts) && Number.isFinite(saleTs)
        && Math.abs(ts - saleTs) < 3 * 864e5) p.current = true;
    });
  }
  // For on-approval / sold lots where final_bid isn't explicitly set, infer from price history
  // ⚠️ Раньше финал «додумывался» из ЛЮБОЙ последней записи истории, даже «не продан» — так у лота без
  // ставок появлялась «финальная цена» непроданного раунда. Додумываем только из записи со статусом продажи.
  const topHist = priceHistory[0];
  const topIsSale = topHist && /sold|approval/i.test(topHist.status || "") && !/not_sold/i.test(topHist.status || "");
  // 07.11.2026: /archived-lots у ПРОДАННЫХ лотов IAAI отдаёт final_bid=null, а цену продажи кладёт в bid (41613432: sold, bid 2700,
  // bid.updated_at на 20 мин позже торгов). Раньше финал 0 → продажа писалась в архив без цены и выпадала из выдачи.
  // Берём bid как финал, только если статус «продан», торги УЖЕ прошли и ставка обновлялась не раньше торгов (не пред-ставка).
  const soldBidTs = Date.parse(lot?.sale_date || lot?.auction_date || "");
  const bidUpdTs = Date.parse(lot?.bid_updated_at || "");
  const soldBidFinal = (Number(statusId) === 6 && currentBid > 0 && Number.isFinite(soldBidTs) && soldBidTs < Date.now() - 5 * 60e3
    && Number.isFinite(bidUpdTs) && bidUpdTs >= soldBidTs - 10 * 60e3) ? currentBid : 0;
  // Только новый формат {value, updated_at}: руководство по синку — «старое скалярное bid не гарантирует подтверждённую цену продажи»
  // (без bid_updated_at не берём). Сверено: 43485236 bid 9100 = итог settle 9100; 44512659 bid 600 = итог 600.
  const resolvedFinalBid = finalBid || soldBidFinal || (!currentBid && topIsSale ? (topHist.bid || 0) : 0);
  const images = imageList(lot).length ? imageList(lot) : imageList(item);
  // ⚠️ Фид ставит статус «sold» (6) лотам, торги по которым ЕЩЁ НЕ ПРОШЛИ, а в final_bid кладёт текущую
  // пред-ставку. Торги в будущем → лот не может быть продан: это активный лот со ставкой. Иначе в архиве
  // висели «торги 23 сентября · финальная цена $1 700».
  const saleTsN = Date.parse(lot?.sale_date || lot?.auction_date || "");
  const soldByStatus = Number(statusId) === 6 || Number(statusId) === 8 || /sold/i.test(String(statusName || ""));
  // 07.11.2026 (реальный ответ /cars, фильтр buy_now=1): покупка по Buy Now ДО аукциона — status «sold», final_bid = bid = buy_now,
  // final_bid_updated_at раньше даты торгов (Altima: куплена 27.09, торги по плану 28.09; Seltos, Pathfinder IAAI, Murano… — то же).
  // Раньше такой лот при будущей дате торгов считался «пред-ставкой» (ниже) и висел активным с кнопкой «Купить сейчас».
  // Ставка = цене выкупа ⇒ сработал выкуп, продано (иначе пред-ставка сама бы купила лот). Обычная продажа: final < buy_now или buy_now=0.
  const feedBnSale = (() => {
    if(Number(statusId) !== 6 || !(finalBid > 0) || !(buyNow > 0) || finalBid < buyNow * 0.99) return null;
    const upd = Date.parse(lot?.final_bid_updated_at || "");
    const st = Date.parse(lot?.sale_date || lot?.auction_date || "");
    if(!Number.isFinite(upd) || upd > Date.now()) return null;
    if(Number.isFinite(st) && upd >= st - 30 * 60e3) return null;   // обновлена на/после торгов — обычная продажа, не выкуп до аукциона
    return {bid:finalBid, date:new Date(upd).toISOString()};
  })();
  const preBidSold = soldByStatus && Number.isFinite(saleTsN) && saleTsN > Date.now() && !feedBnSale;
  // Покупка по Buy Now (BMW 530e IAAI 45914882, 24.09.2026): фид пишет раунд «sold» с «живым» временем (14:13:29 — не время аукциона, секунды ≠ 0)
  // и ставкой = цене выкупа, а основная запись лота остаётся «в продаже» (устарела, updated_at раньше продажи, торги «28.09»). Такой лот продан.
  const bnSaleHist = (() => {
    if(!(buyNow > 0) || Number(statusId) === 6) return null;
    const upd = Date.parse(lot?.updated_at || "");
    for(const ph of priceHistory){
      if(!/sold/i.test(ph.status || "") || /not/i.test(ph.status || "")) continue;
      const t = Date.parse(ph.date);
      if(!Number.isFinite(t) || t > Date.now() || new Date(t).getUTCSeconds() === 0) continue;
      if(!(ph.bid > 0) || Math.abs(ph.bid - buyNow) > buyNow * 0.01) continue;
      // 07.10.2026: «updated_at обновился после продажи → перевыставили» было слишком грубо — фид трогает
      // updated_at и по другим причинам (пересчёт цены, статус документа и т.п.), не только при релисте.
      // Это ложно отбрасывало настоящую Buy Now покупку (лот оставался «в продаже» с устаревшей ценой —
      // ровно жалоба «байнау остаётся на машине что продалась»). Настоящий признак перевыставления — у лота
      // теперь ДРУГАЯ дата торгов, не та, что у этого проданного раунда; простое обновление поля без смены
      // даты — не релист.
      if(Number.isFinite(upd) && upd > t + 10 * 60e3){
        const curSaleTs = Date.parse(lot?.sale_date || lot?.auction_date || lot?.saleDate || lot?.date || "");
        if(Number.isFinite(curSaleTs) && Math.abs(curSaleTs - t) > 20 * 3600e3) continue;
      }
      return {bid:ph.bid, date:new Date(t).toISOString()};
    }
    return null;
  })();
  const bnSale = feedBnSale || bnSaleHist;

  // Timed-аукцион (IAAI) закрывается РОВНО в дату торгов. Если дата уже прошла (>1ч),
  // а финальная ставка достигла/превысила резерв продавца — лот ПРОДАН по этой ставке
  // (так же видят DreamBid/BidCars), даже если auctionsapi ещё не переставил статус в
  // sold (лаг провайдера). Для Timed это детерминировано: резерв достигнут = молоток.
  // Требуем и резерв, и ставку из фида — без них не утверждаем продажу (у части Timed
  // IAAI резерв не приходит → такой лот останется «торги завершены, уточняем»).
  const timedSold = (() => {
    if(bnSale || Number(statusId) === 6) return null;
    if(!sale.timed) return null;
    if(!(Number.isFinite(saleTsN) && saleTsN < Date.now() - 60 * 60e3)) return null; // торги завершились
    const reserve = Number(sale.reserve) || 0;
    if(!(reserve > 0)) return null;
    // Финальная ставка Timed: фид в current_bid часто кладёт УСТАРЕВШЕЕ значение, а реальная
    // закрывающая ставка лежит в истории (мислейбл not_sold рядом с датой торгов — Lexus RX
    // 46048508: current_bid $34 750, а молоток $36 250 в истории; DreamBid/autoAstat = $36 250).
    // Берём максимум из current_bid и ставок истории ТОГО ЖЕ лота в окне ±14 дней от даты торгов.
    let best = currentBid;
    for(const ph of priceHistory){
      const b = Number(ph.bid) || 0, pt = Date.parse(ph.date);
      if(b > best && Number.isFinite(pt) && Math.abs(pt - saleTsN) < 14 * 864e5 &&
         String(ph.lot || "").replace(/~.*/, "") === String(lotNumber)) best = b;
    }
    if(!(best > 0 && best >= reserve - reserveSlack(reserve))) return null;  // закрывающая ставка достигла резерва (с допуском: показанный резерв бывает выше реального на $50–200) → продан
    return {bid:best, date:new Date(saleTsN).toISOString()};
  })();
  const makeModelTrusted = !mmBad;
  const derivedMM = (!item?.manufacturer?.id && !make) ? (() => { try{ return deriveMakeModel(title, year); }catch(_){ return null; } })() : null;

  return {
    id:`${auction}-${lotNumber || item?.vin || Math.random().toString(36).slice(2)}`,
    auction,
    title,
    year,
    make:make || (derivedMM ? derivedMM.make : ""),
    model:model || (derivedMM ? derivedMM.model : ""),
    makeId:makeModelTrusted ? (item?.manufacturer && item.manufacturer.id) || (derivedMM ? derivedMM.makeId : null) || null : (mmFix ? mmFix.makeId : null),
    modelId:makeModelTrusted ? (item?.model && item.model.id) || (derivedMM ? derivedMM.modelId : null) || null : (mmFix ? mmFix.modelId : null),
    generationId:makeModelTrusted ? ((item?.generation && item.generation.id) || null) : null,
    engineId:makeModelTrusted ? ((item?.engine && item.engine.id) || null) : null,
    ...(staleSale ? {saleStale:staleSale} : {}),
    vin:item?.vin || lot?.vin || "",
    lot:lotNumber,
    url:auctionUrl(auction, iaaiExternalId || lotNumber, isCanadaLot),
    location,
    stateCode:yard ? yard.code : String(lot?.location?.state?.code || lot?.location?.state_code || "").toLowerCase(),
    bidUpdatedAt:String(lot?.bid_updated_at || ""),   // ставка обновлялась после торгов → ставка была, даже если фид не отдал сумму (Copart, Jetta 71240436, 08.12.2026)
    auctionDate:bnSale ? bnSale.date : (lot?.sale_date || lot?.auction_date || lot?.saleDate || lot?.date || ""),
    currentBid:bnSale ? bnSale.bid : (preBidSold ? Math.max(currentBid, resolvedFinalBid) : currentBid),
    finalBid:bnSale ? bnSale.bid : (timedSold ? timedSold.bid : (preBidSold ? 0 : resolvedFinalBid)),
    buyNow:bnSale ? 0 : buyNow,
    soldByBuyNow:!!bnSale,
    soldOnTimed:!!timedSold,
    ...(timedEndIso ? {timedEnd:timedEndIso} : {}),
    odometer,
    odometerKm:odometerKmVal,
    // Для Канады текст — в км (как на Copart), чтобы клиент не считал дважды.
    odometerText:isCanadaLot ? (odometerKmVal ? `${odometerKmVal.toLocaleString("en-US")} km` : "") : (odometer ? `${odometer.toLocaleString("en-US")} mi` : ""),
    odometerUnit:isCanadaLot ? "km" : "mi",
    odometerStatus:safeName(lot?.odometer?.status),
    primaryDamage,
    secondaryDamage,
    damage:[primaryDamage, secondaryDamage].filter(Boolean).join(" / "),
    document:safeName(lot?.document || item?.document || lot?.detailed_title || lot?.title),
    titleStatus:safeName(lot?.detailed_title || lot?.title || item?.title),
    saleType:safeName(lot?.loss_type || lot?.casualty_type || lot?.damage_type || item?.loss_type || item?.casualty_type),
    fuel:safeName(item?.fuel || lot?.fuel),
    engine:safeName(item?.engine || lot?.engine),
    // Лошадиные силы зашиты в имя двигателя ("2.0l i-4 di, vvt, turbo, 255hp")
    horsePower:(() => { const m = safeName(item?.engine || lot?.engine).match(/(\d{2,4})\s*hp\b/i); return m ? Number(m[1]) : 0; })(),
    generationName:safeName(item?.generation),
    transmission:safeName(item?.transmission || lot?.transmission),
    drive:driveLabel(item?.drive_wheel || lot?.drive_wheel || item?.drive || item?.drive_type || lot?.drive),
    body:safeName(item?.body_type || item?.vehicle_type || lot?.body_type),
    vehicleTypeId:enumIdOf(item?.vehicle_type) || 0,   // 2 мото, 5 квадро (09.11.2026: для типа техники в калькуляторе лота)
    cylinders:safeName(item?.cylinders || lot?.cylinders),
    color:safeName(item?.color || lot?.color),
    keys:keysLabel(lot, item),
    video:(lot?.images?.video) || (item?.images?.video) || "",
    // 360°-обзор: фид отдаёт готовую ссылку на родной вьюер площадки (пока подтверждено только у IAAI,
    // vis.iaai.com/Home/ThreeSixtyView?...&iframeview=true — сделана специально под встраивание в iframe).
    // У Copart поле не проверено — просто показываем кнопку, когда ссылка реально есть, никаких допущений.
    panoramaUrl:(lot?.images?.external_panorama_url) || (item?.images?.external_panorama_url) || "",
    // Бриф провайдера §17: видео — YouTube-id (walk-around) ИЛИ прямой mp4; 360 внешний — кадры exterior[] (крутилка), интерьер — одна ссылка-панорама.
    videoYoutubeId:(() => { const v = String(lot?.images?.video_youtube_id || item?.images?.video_youtube_id || ""); return /^[A-Za-z0-9_-]{8,}$/.test(v) ? v : ""; })(),
    spinFrames:(() => { const a = lot?.images?.exterior || item?.images?.exterior; return Array.isArray(a) ? a.filter(u => /^https?:\/\//i.test(String(u || ""))).map(String) : []; })(),
    interiorUrl:(() => { const u = String(lot?.images?.interior || item?.images?.interior || ""); return /^https?:\/\//i.test(u) ? u : ""; })(),
    // Страна покупателя (Copart/IAAI, ISO-2, только у проданных): lowercase → верхний регистр.
    tags:(() => { const t = lot?.tags ?? item?.tags; const a = Array.isArray(t) ? t : (typeof t === "string" ? t.split(",") : []); return a.map(x => safeName(x).trim()).filter(Boolean).slice(0, 12); })(),
    imagesDl:(() => { const a = lot?.images?.downloaded || item?.images?.downloaded; return Array.isArray(a) ? a.filter(u => /^https?:\/\//i.test(String(u || ""))).slice(0, 40).map(String) : []; })(),
    buyerCountry:(() => { const c = String(lot?.buyer_country || item?.buyer_country || "").trim().toUpperCase(); return /^[A-Z]{2}$/.test(c) ? c : ""; })(),
    // ACV: IAAI actual_cash_value → Copart pre_accident_price. При pre_accident_price = -1 («оценки нет») НЕ падаем на
    // clean_wholesale_price: это другая величина (оптовая «чистой» машины), модель оценки калибровалась без неё — решение
    // «использовать ли её как замену ACV у Copart» требует отдельной калибровки по проданным (этап 2 разбора /cars).
    estimatedRetailValue:safeNumber(lot?.actual_cash_value || lot?.estimated_retail_value || safeNumber(lot?.pre_accident_price) || (Number(lot?.pre_accident_price) === -1 ? 0 : lot?.clean_wholesale_price) || item?.estimated_retail_value || item?.acv),
    repairCost:safeNumber(lot?.estimate_repair_price || lot?.estimated_repair_cost),
    airbags:safeName(lot?.airbags),
    sellerNote:safeName(lot?.note).slice(0,200),   // примечание продавца (Copart: «REPOSSESSION» и т.п.)
    preAccidentPrice:safeNumber(lot?.pre_accident_price),
    cleanWholesalePrice:safeNumber(lot?.clean_wholesale_price),
    seller:sellerLabel(lot, item),
    sellerType:safeName(lot?.seller_type || item?.seller_type),
    condition:safeName(lot?.condition || item?.condition),
    priceHistory,
    photoCount:images.length,
    lotStatus:bnSale ? "sold" : (timedSold ? "sold" : (preBidSold ? "sale" : lotStatus(item, lot))),
    statusName:bnSale ? "sold" : (timedSold ? "sold" : (preBidSold ? "On sale" : statusName)),
    statusId:(bnSale || timedSold) ? 6 : (preBidSold ? 3 : statusId),
    saleStatus:bnSale ? "Продан по Buy Now" : (timedSold ? "Продан на Timed" : sale.label),
    sellerReserve:sale.reserve || 0,          // резерв продавца, $ (0 = не указан)
    sellerReserveAt:sale.reserveAt || "",
    // 30.09.2026 (Федор: «стартовая цена на Timed — тоже можно вывести»): раньше timed_start_bid
    // использовался ТОЛЬКО как запасное значение currentBid, когда bid/current_bid пустые — свою
    // «стартовую цену» лот терял, как только на него ставили выше старта. Отдельное поле сохраняет
    // её всегда. Полезно и как замена резерву — у части Timed-лотов IAAI seller_reserve в фиде вообще
    // не приходит (26.09.2026), а timed_start_bid есть почти всегда: честная нижняя граница вместо «нет данных».
    timedStartBid:safeNumber(lot?.timed_start_bid) || 0,
    ...(() => {
      // Copart: "B/2113"; IAAI: "1 - #40" (или "tbd" — ещё не назначено). Нумерация идёт внутри филиала, поэтому ключ линии = филиал|линия.
      const m = /^([A-Za-z0-9]+)\s*[-\/]\s*#?(\d{1,6})$/.exec(String((lot?.line ?? item?.line) || "").trim());
      if(!m) return {lane:"", laneKey:"", runNo:0};
      const br = lot?.selling_branch?.id || lot?.location?.location?.id || 0;
      return {lane:m[1].toUpperCase(), laneKey:`${br}|${m[1].toUpperCase()}`, runNo:Number(m[2])};
    })(),
    saleStatusKey:sale.key,
    timed:sale.timed,
    images,
    image:images[0] || ""
  };
}

function findItems(payload){
  if(Array.isArray(payload)) return payload;
  const candidates = [
    payload?.data?.items,
    payload?.data?.lots,
    payload?.data?.results,
    payload?.data?.cars,
    payload?.data,
    payload?.items,
    payload?.lots,
    payload?.results,
    payload?.cars
  ];
  for(const value of candidates){
    if(Array.isArray(value)) return value;
  }
  return [];
}

// Pull every page of a paginated /usa/* dictionary (small lists; capped).
// Stops when a page repeats (some endpoints ignore ?page) or last_page is hit.
async function fetchAllPages(path, cap = 12){
  const all = [];
  let prevFirstId;
  for(let page = 1; page <= cap; page++){
    const sep = path.includes("?") ? "&" : "?";
    const payload = await fetchJson(`${AUCTIONS_API_BASE}${path}${sep}page=${page}`);
    const rows = findItems(payload);
    if(!rows.length) break;
    const firstId = rows[0] && rows[0].id;
    if(page > 1 && firstId != null && firstId === prevFirstId) break; // page param ignored → repeated page
    prevFirstId = firstId;
    all.push(...rows);
    const meta = payload?.meta || payload?.data?.meta || payload;
    const lastPage = Number(meta?.last_page || meta?.lastPage || 0);
    if(lastPage && page >= lastPage) break;
    if(!lastPage && rows.length < 20) break;
  }
  // de-duplicate by id (then by name) — some lists return overlapping rows
  const seen = new Set();
  return all.filter(r => {
    const k = r && r.id != null ? `id:${r.id}` : `n:${safeName(r?.name || r?.title || r)}`;
    if(seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Сдвигает YYYY-MM-DD на deltaDays (может быть отрицательным), возвращает тоже YYYY-MM-DD или null,
// если строка не распарсилась. Нужно для sale_date_from/sale_date_to API — они EXCLUSIVE и сравнивают
// по календарному дню UTC (раздел 4 офиц. доки), поэтому включительный диапазон требует сдвига границ.
function shiftYmd(ymd, deltaDays){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ""))) return null;
  const d = new Date(`${ymd}T00:00:00Z`);
  if(Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function buildSearchParams(query){
  const params = new URLSearchParams();
  const map = {
    q:"search_query",
    vin:"vin",
    name:"name",
    yearFrom:"from_year",
    yearTo:"to_year",
    bidFrom:"bid_price_from",
    bidTo:"bid_price_to",
    buyNowFrom:"buy_now_price_from",
    buyNowTo:"buy_now_price_to",
    mileageFrom:"odometer_from_mi",
    mileageTo:"odometer_to_mi",
    mileageFromKm:"odometer_from_km",
    mileageToKm:"odometer_to_km",
    // fuel — ниже отдельно: /cars принимает одно значение, мультивыбор дофильтровываем после нормализации

    body:"body_type",
    transmission:"transmission",
    drive:"drive_wheel",
    condition:"condition",
    color:"color",
    vehicleType:"vehicle_type",
    cylinders:"cylinders",
    damage:"damage",
    document:"document_title",
    state:"state_code",
    country:"country",
    generation:"generation_id",
    auctionDateFrom:"sale_date_from",
    auctionDateTo:"sale_date_to",
    daysAhead:"sale_date_in_days",
    nextHours:"next_hours_auction",
    withoutSaleDate:"without_sale_date",
    engineName:"engine_name",
    lotStatus:"status"
  };
  for(const [from, to] of Object.entries(map)){
    let value = query.get(from);
    if(from === "damage" && value) value = damageTerms(value)[0] || "";
    if(value) params.set(to, value);
  }
  // 02.10.2026 (аудит офиц. доки): body_type/transmission/drive_wheel/condition/vehicle_type —
  // ОДНО числовое значение, не массив (как domain_id; доки прямо перечисляют «unknown transmission/
  // drive_wheel» среди причин 400). Фильтры в каталоге — чекбоксы (мультивыбор), генерик-петля выше
  // слала «1,2» как есть → на live-фолбэке такой запрос падал бы 400 и ронял ВЕСЬ поиск, не только
  // этот фильтр. Модель/fuel уже были защищены так же (см. ниже/выше) — теперь остальные тоже:
  // при мультивыборе параметр вообще не шлём в API (дофильтровываем в normalizeItems ниже), один
  // выбранный — шлём как есть.
  for(const key of ["body_type", "transmission", "drive_wheel", "condition", "vehicle_type", "cylinders"]){
    const v = params.get(key);
    if(v && v.includes(",")) params.delete(key);
  }
  // Документация «Синтаксис фильтров»: несколько статусов — повторяющиеся ключи status[]=4&status[]=5, не «4,5».
  const stCsv = params.get("status");
  if(stCsv && stCsv.includes(",")){ params.delete("status"); stCsv.split(",").map(x => x.trim()).filter(Boolean).forEach(v => params.append("status[]", v)); }
  const fuelCsv = String(query.get("fuel") || "");
  if(/^\d+$/.test(fuelCsv)) params.set("fuel_type", fuelCsv === "5" ? "3" : fuelCsv);
  // Поколение из нашей таблицы (синтетический id) → диапазон лет вместо generation_id.
  const synGenLive = parseSynGen(query.get("generation"));
  if(synGenLive){
    params.delete("generation_id");
    const yf = Number(params.get("from_year")) || 0, yt = Number(params.get("to_year")) || 0;
    params.set("from_year", String(Math.max(yf, synGenLive.from)));
    if(synGenLive.to) params.set("to_year", String(yt ? Math.min(yt, synGenLive.to) : synGenLive.to));
  }
  const make = query.get("make");
  const model = query.get("model");
  if(make && /^[\d,]+$/.test(make)) params.set("manufacturer_id", make);
  if(model && /^\d+$/.test(model)) params.set("model_id", model);
  // Sale status (reserve type) is not a server-side filter on /cars — applied
  // client-side over loaded lots. "На утверждении" maps to the status param.
  const saleList = parseSaleList(query);
  if(saleList.length === 1 && saleList[0] === "on_approval") params.set("status", "4");
  // Timed-аукционы: у /cars нет фильтра по auction_type (проверено по доке
  // и живым запросам), но timed-лоты — это торги ближайших дней (IAAI гоняет
  // их тысячами ежедневно). Сужаем окно до 72 часов — в нём доля timed ~100%,
  // а остаток отфильтровывается после нормализации (см. fetchSearch).
  if(saleList.length === 1 && saleList[0] === "timed" && !query.get("nextHours") && !query.get("daysAhead")){
    params.set("next_hours_auction", "30");
  }
  const tab = query.get("tab");
  if(tab === "buy_now") params.set("buy_now", "1");
  if(tab === "soon" && !params.get("next_hours_auction")) params.set("next_hours_auction", String(Math.max(1, Math.ceil((chisinauMidnight(1) - Date.now()) / 3600e3))));   // «Сегодня» = до полуночи по Кишинёву
  if(tab === "sold") params.set("status", "6");
  // Archive = completed auctions (sold + not sold). sale_date filters are
  // unreliable in this API, so use the status field (CSV is accepted).
  if(tab === "archived" && !params.get("status") && query.get("lotStatus") == null){
    params.set("status", "6");   // Архив = только ПРОДАННЫЕ (Федор 22.09.2026): непроданные раунды никому не нужны
  }
  // 02.10.2026 (аудит офиц. доки auctionsapi.com/docs/ai-prompt): sale_date_from/sale_date_to —
  // рабочий документированный фильтр, НЕ «ломает API», как считал старый комментарий. Два нюанса,
  // из-за которых прошлая попытка, похоже, увидела «0 результатов» и отказалась от параметров:
  // (1) сравнение EXCLUSIVE (строго «после»/«до», не включительно) — from=X&to=X для одного дня
  // при такой семантике и правда даёт пустой диапазон; (2) сравнение ПО КАЛЕНДАРНОМУ ДНЮ (UTC),
  // формат ровно YYYY-MM-DD. Старый код эти параметры вообще не слал, тянул широкое окно через
  // sale_date_in_days и обещал в комментарии «matchDateRange() на клиенте» — такой функции в файле
  // не было: точный диапазон на самом деле НЕ применялся, live-фолбэк отдавал лишние даты.
  // ⚠️ АСИММЕТРИЯ from/to (нашёл при повторной проверке — чуть не сделал двойной сдвиг): клиент
  // (auctions.js formParams(), строка «sale_date_to is exclusive — bump the "До" day by 1») УЖЕ
  // сдвигает auctionDateTo на +1 день ДО отправки — это нужно для своего Postgres-запроса в
  // searchFromDb (.lt. там же, без повторного сдвига, см. комментарий «dateTo приходит уже
  // сдвинутым»). Этот же +1 ровно совпадает с тем, что нужно live-API для sale_date_to — значит
  // sale_date_to сюда приходит УЖЕ готовым, сдвигать второй раз нельзя. auctionDateFrom клиент НЕ
  // трогает (Postgres .gte. и так включительный) — для live-API это сырое значение, сдвиг -1 нужен
  // именно здесь.
  const tabUpcoming = tab !== "buy_now" && tab !== "sold" && tab !== "archived";
  const hasExplicitDays = params.get("sale_date_in_days") || params.get("next_hours_auction");
  const userDateFrom = params.get("sale_date_from");
  const userDateTo   = params.get("sale_date_to");
  params.delete("sale_date_from");
  params.delete("sale_date_to");
  if(tabUpcoming && !hasExplicitDays){
    if(userDateFrom || userDateTo){
      const fromShifted = userDateFrom ? shiftYmd(userDateFrom, -1) : null;
      const toShifted = userDateTo ? shiftYmd(userDateTo, 0) : null;   // уже +1 от клиента — только валидируем формат
      if(fromShifted) params.set("sale_date_from", fromShifted);
      if(toShifted) params.set("sale_date_to", toShifted);
      // Дата не распарсилась (не YYYY-MM-DD) — не шлём мусор в API (400), берём старое широкое окно.
      if(!fromShifted && !toShifted){
        const farStr = userDateTo || userDateFrom;
        const today = new Date(); today.setHours(0,0,0,0);
        const far   = new Date(farStr + "T00:00:00");
        const days  = Number.isNaN(far.getTime()) ? 90 : Math.max(14, Math.ceil((far - today) / 86400000) + 7);
        params.set("sale_date_in_days", String(Math.min(days, 180)));
      }
    } else {
      params.set("sale_date_in_days", "60"); // default: no user date selected
    }
  }
  // Сортировку API /cars не поддерживает (подтверждено докой) — глобальная
  // сортировка выполняется поиском по локальной базе (searchFromDb); в live-
  // фоллбеке страницу сортирует клиентский sortItems().
  params.set("page", query.get("page") || "1");
  params.set("per_page", query.get("per_page") || query.get("limit") || "50");
  params.set("simple_paginate", "0");
  const status = params.get("status");
  const wantsPast = tab === "archived" || tab === "sold" || status === "6" || status === "8";
  // exclude_expired_auctions=0 for all live tabs: the API's definition of "expired"
  // excludes lots whose auction time passed today (e.g. 01:00 lots by afternoon).
  // We want those to still appear in the main view — our statusId filter handles
  // removing actually-sold lots (6/8) instead.
  params.set("exclude_expired_auctions", "0");
  params.set("prices_history", "1");
  return params;
}

async function fetchJson(url){
  if(!apiUp()) throw apiLimitedError();
  noteApiCall(url);
  const key = process.env.AUCTIONS_API_KEY;
  if(!key){
    const error = new Error("AUCTIONS_API_KEY is not configured");
    error.status = 500;
    throw error;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let response;
  try{
    response = await fetch(url, {
      headers:{"x-api-key":key,"accept":"application/json"},
      signal:controller.signal
    });
  }catch(e){
    const error = new Error(e.name === "AbortError" ? "Сервис аукционов не отвечает (таймаут)" : "Ошибка соединения с AuctionsAPI");
    error.status = 502;
    throw error;
  }finally{ clearTimeout(timer); }
  if(response.status === 429) noteApiRateLimit(response.headers.get("retry-after"));
  const payload = await response.json().catch(() => null);
  if(response.status === 403) noteApiForbidden(payload?.error || payload?.message);
  if(!response.ok || payload?.error){
    const error = new Error(payload?.message || payload?.error || "Auctions API request failed");
    error.status = response.status;
    error.apiUrl = url.replace(key, "***");
    throw error;
  }
  return payload;
}

// ── Eridan API (Copart supplement) ───────────────────────────────────────
// Auth: ERIDAN_TOKEN (static API token, preferred) OR ERIDAN_USERNAME +
// ERIDAN_PASSWORD (token is then obtained via /auth/login/ and cached).
// Covers only Copart lots.
const ERIDAN_BASE = "https://eridan-catalog.com/api";
let eridanMem = {token:null, expiry:0};

function eridanConfigured(){
  return Boolean(process.env.ERIDAN_TOKEN || (process.env.ERIDAN_USERNAME && process.env.ERIDAN_PASSWORD));
}

async function getEridanToken(){
  if(process.env.ERIDAN_TOKEN) return process.env.ERIDAN_TOKEN;
  if(eridanMem.token && Date.now() < eridanMem.expiry) return eridanMem.token;
  try{
    const cached = await getDbCache("eridan:token");
    if(cached && cached.token && new Date(cached.expiry) > new Date()){
      eridanMem = {token:cached.token, expiry:new Date(cached.expiry).getTime()};
      return eridanMem.token;
    }
  }catch(_){}
  const user = process.env.ERIDAN_USERNAME;
  const pass = process.env.ERIDAN_PASSWORD;
  if(!user || !pass){
    const err = new Error("Eridan auth is not configured (ERIDAN_TOKEN or ERIDAN_USERNAME/ERIDAN_PASSWORD)");
    err.status = 500;
    throw err;
  }
  // 29.09.2026 (аудит): логин был без таймаута — сам eridanFetch защищён (12с), а вход в аккаунт нет.
  const loginCtl = new AbortController();
  const loginTimer = setTimeout(() => loginCtl.abort(), 12000);
  let res;
  try{
    res = await fetch(`${ERIDAN_BASE}/auth/login/`, {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({username:user, password:pass}),
      signal:loginCtl.signal
    });
  }finally{ clearTimeout(loginTimer); }
  const data = await res.json().catch(() => null);
  if(!res.ok || !data?.token){
    const err = new Error(data?.detail || "Eridan auth failed");
    err.status = 502;
    throw err;
  }
  const expiry = new Date(Date.now() + 23 * 60 * 60 * 1000);
  eridanMem = {token:data.token, expiry:expiry.getTime()};
  setDbCache("eridan:token", {token:data.token, expiry:expiry.toISOString()}, "_default").catch(() => {});
  return data.token;
}

async function eridanFetch(path, token){
  // The API schema declares bearer auth, but Django-style backends usually
  // expect the "Token" prefix — try Token first, then Bearer on 401.
  let res;
  for(const prefix of ["Token", "Bearer"]){
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try{
      res = await fetch(`${ERIDAN_BASE}${path}`, {
        headers:{"Authorization":`${prefix} ${token}`, "Accept":"application/json"},
        signal:controller.signal
      });
    }catch(e){
      const err = new Error(e.name === "AbortError" ? "Eridan timeout" : "Eridan connection error");
      err.status = 502;
      throw err;
    }finally{ clearTimeout(timer); }
    if(res.status !== 401) break;
  }
  if(res.status === 401){
    eridanMem = {token:null, expiry:0};
    const err = new Error("Eridan token expired");
    err.status = 401;
    throw err;
  }
  const json = await res.json().catch(() => null);
  if(!res.ok){
    const err = new Error(json?.detail || "Eridan API error");
    err.status = res.status;
    throw err;
  }
  return json;
}

function normalizeEridanLot(item){
  const lotId = String(item.lot_id || item.id || "");
  const make = item.make?.name || "";
  const model = item.model?.name || "";
  const year = Number(item.year) || 0;
  const title = item.name || [year, make, model].filter(Boolean).join(" ") || "Автомобиль";
  const city = item.city?.name || "";
  const state = item.state?.code || item.state?.name || "";
  const location = [city, state].filter(Boolean).join(", ");
  const odometer = Math.round(Number(item.odometer) || 0);
  const primaryDamage = item.primary_damage?.name || "";
  const secondaryDamage = item.secondary_damage?.name || "";
  const currentBid = Math.round(Number(item.current_bid) || 0);
  const buyNow = Math.round(Number(item.buy_now_price) || 0);
  const engineSize = Number(item.engine_type?.size) || 0;
  const engineDisplay = item.engine_type?.display_name || (engineSize > 0 ? `${engineSize.toFixed(1)}L` : "");
  const cylinders = Number(item.engine_type?.cylinders) > 0 ? String(item.engine_type.cylinders) : "";
  const hasKeys = item.has_keys;
  const keysStr = hasKeys === "YES" || hasKeys === true ? "Да"
    : hasKeys === "NO" || hasKeys === false ? "Нет"
    : String(hasKeys || "");
  const images = [
    ...(item.high_res_images || []),
    ...(item.full_images    || []),
    ...(item.thumbnail_images || [])
  ].filter((v, i, a) => v && typeof v === "string" && a.indexOf(v) === i);

  return {
    id:`copart-${lotId}`,
    auction:"copart",
    title,
    year,
    make,
    model,
    makeId:item.make?.id || null,
    modelId:item.model?.id || null,
    generationId:null,
    engineId:null,
    vin:item.vin || "",
    lot:lotId,
    url:item.url || (lotId ? `https://www.copart.com/lot/${lotId}` : ""),
    location,
    auctionDate:item.sale_date || "",
    currentBid,
    finalBid:item.is_sold ? currentBid : 0,
    buyNow,
    odometer,
    odometerKm:0,
    odometerText:odometer ? `${odometer.toLocaleString("en-US")} mi` : "",
    odometerStatus:item.odometer_status?.name || "",
    primaryDamage,
    secondaryDamage,
    damage:[primaryDamage, secondaryDamage].filter(Boolean).join(" / "),
    document:item.document?.title || "",
    titleStatus:item.document?.title || "",
    saleType:"",
    fuel:item.fuel_type?.name || "",
    engine:engineDisplay,
    transmission:item.transmission_type?.name || "",
    drive:driveLabel(item.drive_type?.name),
    body:item.body_style?.name || item.vehicle_type?.name || "",
    cylinders,
    color:item.color?.name || "",
    keys:keysStr,
    video:"",
    estimatedRetailValue:Math.round(Number(item.est_retail_value) || 0),
    preAccidentPrice:0,
    cleanWholesalePrice:0,
    seller:"",
    sellerType:"",
    condition:item.highlight?.title || "",
    priceHistory:[],
    photoCount:images.length,
    // 27.10.2026 (Федор: лоты без даты торгов показывались «Идут торги»): было statusName:"Live" для
    // ЛЮБОГО непроданного лота Eridan — а у части из них sale_date пустой (дата ещё не назначена).
    // Клиентский dbLive() без даты падал на регекс по статусу и матчил «live» → показывал «Идут торги»
    // машине без даты вообще. "sale"/"On sale" — нейтральный статус, как у остальных источников
    // (см. normalizeLot, statusName:"On sale" для аналогичного «в продаже, дата не подтверждена»).
    lotStatus:item.is_sold ? "sold" : "sale",
    statusName:item.is_sold ? "Sold" : "On sale",
    statusId:item.is_sold ? 6 : null,
    saleStatus:"",
    saleStatusKey:"",
    timed:false,
    images,
    image:images[0] || item.thumb || ""
  };
}

async function fetchEridanSearch(query){
  let token = await getEridanToken();

  const buildEridanParams = () => {
    const p = new URLSearchParams();
    const make = query.get("make");
    if(make && !/^\d/.test(make)) p.set("make__name", make);
    const model = query.get("model");
    if(model && !/^\d/.test(model)) p.set("model__name", model);
    const yearFrom = query.get("yearFrom"); if(yearFrom) p.set("year_from", yearFrom);
    const yearTo   = query.get("yearTo");   if(yearTo)   p.set("year_to",   yearTo);
    const mileFrom = query.get("mileageFrom"); if(mileFrom) p.set("odometer_from", mileFrom);
    const mileTo   = query.get("mileageTo");   if(mileTo)   p.set("odometer_to",   mileTo);
    const fuel     = query.get("fuel");        if(fuel)     p.set("fuel_type__name", fuel);
    p.set("page", query.get("page") || "1");
    const sortMap = {
      soon:"sale_date", date_asc:"sale_date", date_desc:"-sale_date",
      year_asc:"year",  year_desc:"-year",
      mileage_asc:"odometer", mileage_desc:"-odometer"
    };
    const ordering = sortMap[query.get("sort") || "soon"];
    if(ordering) p.set("ordering", ordering);
    return p;
  };

  const doSearch = async (tok) => {
    const data = await eridanFetch(`/copart/lots/?${buildEridanParams()}`, tok);
    const tab = query.get("tab") || "all";
    const wantsPast = tab === "sold" || tab === "archived";
    const results = Array.isArray(data.results) ? data.results : [];
    const items = results
      .map(normalizeEridanLot)
      .filter(lot => wantsPast ? String(lot.statusId) === "6" : String(lot.statusId) !== "6")
      .filter(lot => !wantsPast || !(Date.parse(lot.auctionDate || "") > Date.now()));
    return {
      items,
      total:data.count || items.length,
      shown:items.length,
      page:Number(query.get("page") || 1),
      perPage:50,
      hasMore:Boolean(data.next),
      _source:"eridan"
    };
  };

  try{
    return await doSearch(token);
  }catch(e){
    if(e.status === 401){
      eridanMem = {token:null, expiry:0};
      token = await getEridanToken();
      return await doSearch(token);
    }
    throw e;
  }
}
// ── end Eridan ────────────────────────────────────────────────────────────

async function fetchSearch(query){
  const rawAuction = String(query.get("auction") || "").toLowerCase();
  const isAll = rawAuction === "all" || rawAuction === "both" || rawAuction === "";
  const auction = normalizeAuction(query.get("auction"));
  const params = buildSearchParams(query);
  const domain = auctionsApiDomain(auction);
  // "all" → omit domain_id so Copart (3) + IAAI (1) come together (domain_id
  // does not accept a CSV). Encar/Korea (12) is filtered out below.
  if(!isAll) params.set("domain_id", auctionsApiDomainId(auction));
  // Платный ключ: /cars отдаёт до 1000 записей на страницу (проверено live —
  // per_page=1000 возвращает ровно 1000; демо-лимит 50 к нам не относится).
  // Синк уже тянет 1000/стр, живой фолбэк держим таким же потолком.
  const API_MAX_PER_PAGE = 1000;
  const requestedPerPage = safeNumber(params.get("per_page")) || 50;
  params.set("per_page", String(Math.min(requestedPerPage, API_MAX_PER_PAGE)));
  const isEncar = it => { const d = it && it.domain; const id = d && d.id; const nm = String((d && d.name) || d || "").toLowerCase(); return id === 12 || nm.includes("encar") || nm.includes("korea"); };
  const perPage = safeNumber(query.get("per_page") || query.get("limit") || 50) || 50;

  const run = async () => {
    const attempts = isAll
      ? [`${AUCTIONS_API_BASE}/cars?${params}`]
      : [
          `${AUCTIONS_API_BASE}/cars?${params}`,
          `${AUCTIONS_API_BASE}/cars?${new URLSearchParams({...Object.fromEntries(params), domain})}`
        ];
    const normalizeItems = payload => {
      const tab = query.get("tab") || "all";
      const wantsPast = tab === "archived" || tab === "sold";
      return findItems(payload)
        .filter(item => !isAll || !isEncar(item))
        .map(item => normalizeLot(item, isAll ? (item?.domain || auction) : auction))
        .filter(lot => !isFakeLot(lot))
        // 02.10.2026 (аудит офиц. доки): search_query (поиск по номеру лота из умного поиска) «works
        // best on its own: combined with other filters it can return vehicles outside them» — у нас
        // он может уйти в одном запросе вместе с фильтрами боковой панели (make/body/...). Раз ищем
        // ОДИН конкретный номер лота, просто отсекаем всё, что ему не равно — нейтрализует риск
        // полностью, не трогая остальную логику.
        .filter(lot => { const q = query.get("q"); return !q || !/^\d{6,10}$/.test(q) || String(lot.lot) === q; })
        // For live tabs strip definitively sold/unsold lots (status 6/8).
        // Don't filter by past auction date — recently ended lots may not have
        // status 6/8 yet (feed lag). sortItems("soon") puts future lots first,
        // recently ended ones at the bottom — same as bid.cars behavior.
        .filter(lot => wantsPast || (String(lot.statusId) !== "6" && String(lot.statusId) !== "8"))
        // Архив = только состоявшиеся торги: лот с будущей датой (фид помечает его sold с пред-ставкой) — не архив.
        .filter(lot => !wantsPast || !(Date.parse(lot.auctionDate || "") > Date.now()))
        // Timed-фильтр: /cars не умеет auction_type — дофильтровываем сами
        // (окно next_hours=30ч сужено в buildSearchParams — timed-торги идут ежедневно)
        .filter(lot => { const sl = parseSaleList(query); return !sl.length || sl.some(x => x === "timed" ? lot.timed : x === "on_approval" ? Number(lot.statusId) === 4 : lot.saleStatusKey === x); })
        // Мультивыбор повреждений (live): фид принимает одно значение (первое), остальные — ИЛИ здесь
        .filter(lot => {
          const t = damageTerms(query.get("damage"));
          if(t.length < 2) return true;
          const d = String(lot.damage || "").toLowerCase();
          return t.some(x => d.includes(x.toLowerCase()));
        })
        // Объём двигателя (live): фид не фильтрует по нему — читаем литры из строки двигателя
        .filter(lot => {
          const eng = parseEngineRange(query);
          if(eng.from == null && eng.to == null) return true;
          const l = engineLitersOf(lot.engine);
          return l > 0 && (eng.from == null || l >= eng.from) && (eng.to == null || l <= eng.to);
        })
        // Мультивыбор состояния (live, найдено аудитом 02.10.2026): фильтр «Состояние» в каталоге —
        // чекбоксы (мультивыбор), но /cars принимает только ОДНО числовое значение condition
        // (как domain_id/transmission/drive_wheel — не массив, CSV не задокументирован). Генерик-map
        // слал «0,3» как есть — для большинства таких параметров доки говорят, что невалидное
        // значение вернёт 400. Остальные значения, кроме первого, дофильтровываем здесь по тексту
        // lot.condition (тот же приём, что уже был для damage/model/fuel).
        .filter(lot => {
          const ids = String(query.get("condition") || "").split(",").filter(x => /^\d+$/.test(x));
          if(ids.length < 2) return true;
          const names = {0:"run_and_drives", 1:"for_repair", 2:"to_be_dismantled", 3:"not_run", 4:"used", 5:"unconfirmed", 6:"engine_starts", 7:"enhanced"};
          const c = String(lot.condition || "").toLowerCase();
          return ids.some(id => names[id] && c === names[id]);
        })
        // Мультивыбор кузова (live, тот же класс бага, что у condition выше)
        .filter(lot => {
          const ids = String(query.get("body") || "").split(",").filter(x => /^\d+$/.test(x));
          if(ids.length < 2) return true;
          const names = {1:"sedan", 2:"wagon", 3:"coupe", 4:"pickup", 5:"suv", 6:"cabrio", 7:"van", 8:"moto", 9:"furgon", 10:"combi", 11:"hatchback", 12:"roadster", 13:"limousine", 14:"truck"};
          const b = String(lot.body || "").toLowerCase();
          return ids.some(id => names[id] && b === names[id]);
        })
        // Мультивыбор привода (live) — lot.drive уже человекочитаемый (driveLabel): AWD/FWD/RWD/4×4
        .filter(lot => {
          const ids = String(query.get("drive") || "").split(",").filter(x => /^\d+$/.test(x));
          if(ids.length < 2) return true;
          const names = {1:"RWD", 2:"FWD", 3:"AWD"};
          return ids.some(id => names[id] && lot.drive === names[id]);
        })
        // Мультивыбор КПП (live)
        .filter(lot => {
          const ids = String(query.get("transmission") || "").split(",").filter(x => /^\d+$/.test(x));
          if(ids.length < 2) return true;
          const names = {1:"automatic", 2:"manual"};
          const t = String(lot.transmission || "").toLowerCase();
          return ids.some(id => names[id] && t === names[id]);
        })
        // Мультивыбор цилиндров (live) — lot.cylinders уже строка-число из фида
        .filter(lot => {
          const vals = String(query.get("cylinders") || "").split(",").filter(x => /^\d+$/.test(x));
          if(vals.length < 2) return true;
          return vals.includes(String(lot.cylinders || "").trim());
        })
        // Мультивыбор моделей (live): фид принимает одну — остальные отсекаем здесь
        .filter(lot => {
          const ids = String(query.get("model") || "").split(",").filter(x => /^\d+$/.test(x));
          return ids.length < 2 || ids.includes(String(lot.modelId));
        })
        // Мультивыбор топлива (live): список id → фильтр по нормализованному fuel
        .filter(lot => {
          const ids = String(query.get("fuel") || "").split(",").filter(x => /^\d+$/.test(x));
          if(ids.length < 2) return true;
          const T = {1:"diesel", 2:"electric", 3:"hybrid", 4:"gasoline", 5:"hybrid"};
          const f = String(lot.fuel || "").toLowerCase();
          return ids.some(id => T[id] && f.includes(T[id]));
        });
    };

    // API /cars не сортирует ВООБЩЕ: сортировка одной страницы из 50 лотов
    // давала кашу («Год 9-1» начинался с 2024 при живых 2026-х). При явных
    // пользовательских сортировках собираем пул из нескольких страниц API
    // параллельно и сортируем его целиком (в handler) — первые страницы
    // выглядят честно. Юзер-страница p = окно API-страниц (p-1)*POOL+1..p*POOL.
    const sortParam = String(query.get("sort") || "soon");
    // Дата-сортировки НЕ пулим: POOL тянет live-API без окна «только актуальные»
    // и подмешивает прошедшие проданные лоты, которые date_asc ставит наверх.
    // Дата идёт через searchFromDb (окно + сортировка по всей базе).
    const POOL_SORTS = new Set(["year_desc","year_asc","mileage_asc","mileage_desc","price_asc","price_desc","buy_now_asc","buy_now_desc"]);
    const POOL_PAGES = 5;
    const userPage = safeNumber(query.get("page")) || 1;

    const runPooled = async () => {
      const startPage = (userPage - 1) * POOL_PAGES + 1;
      const payloads = await Promise.all(Array.from({length:POOL_PAGES}, (_, i) => {
        const p = new URLSearchParams(params);
        p.set("page", String(startPage + i));
        return fetchJson(`${AUCTIONS_API_BASE}/cars?${p}`).catch(() => null);
      }));
      const got = payloads.filter(Boolean);
      if(!got.length) throw new Error("Auctions search failed");
      const items = got.flatMap(normalizeItems);
      const total = safeNumber(got[0]?.total || got[0]?.count || got[0]?.data?.total || got[0]?.data?.count || got[0]?.meta?.total);
      const apiPerPage = safeNumber(params.get("per_page")) || 50;
      return {
        items, total, shown:items.length,
        page:userPage, perPage:POOL_PAGES * apiPerPage,
        hasMore:total ? userPage * POOL_PAGES * apiPerPage < total : items.length >= POOL_PAGES * apiPerPage - 5,
        endpoint:"pooled"
      };
    };

    if(POOL_SORTS.has(sortParam)) return runPooled();

    let lastError, lastEndpoint = attempts[0];
    for(const url of attempts){
      try{
        lastEndpoint = url;
        const payload = await fetchJson(url);
        const items = normalizeItems(payload);
        const total = safeNumber(payload?.total || payload?.count || payload?.data?.total || payload?.data?.count || payload?.meta?.total);
        return {
          items, total, shown:items.length,
          page:safeNumber(query.get("page")) || 1, perPage,
          hasMore:total ? (safeNumber(query.get("page")) || 1) * perPage < total : items.length >= perPage
        };
      }catch(error){ lastError = error; }
    }
    throw lastError || new Error("Auctions search failed");
  };

  // Safety net: if our injected date filter yields nothing (e.g. the feed has no
  // recently-dated lots), retry once without it so the catalog is never empty.
  const userDate = query.get("daysAhead") || query.get("auctionDateFrom") || query.get("auctionDateTo") || query.get("nextHours");
  const injectedDate = !userDate && params.get("sale_date_in_days");

  // Eridan: Copart-only supplement. Start in parallel with primary for live tabs.
  const tab = query.get("tab") || "all";
  const canUseEridan = eridanConfigured() && tab !== "sold" && tab !== "archived";
  const eridanPromise = canUseEridan
    ? fetchEridanSearch(query).catch(() => null)
    : Promise.resolve(null);

  let result;
  try {
    result = await run();
    if(!result.items.length && injectedDate){
      params.delete("sale_date_in_days");
      result = await run();
      result._fallback = true;
    }
  } catch(primaryErr) {
    // Primary failed — use Eridan as sole source if available
    const eridanResult = await eridanPromise;
    if(eridanResult){ return eridanResult; }
    throw primaryErr;
  }

  // Primary succeeded — merge unique Eridan lots (dedupe by id)
  if(canUseEridan){
    const eridanResult = await eridanPromise;
    if(eridanResult && eridanResult.items && eridanResult.items.length){
      const seen = new Set(result.items.map(l => l.id));
      const fresh = eridanResult.items.filter(l => !seen.has(l.id));
      if(fresh.length) result.items = [...result.items, ...fresh];
    }
  }

  return result;
}


// 27.11.2026 (лимит auctionsapi исчерпан: `detail → search-lot/search-vin` по 22,9 тыс. за 3 ч — краулер открывал тысячи страниц лотов, каждая
// = 2 запроса): запись лота из НАШЕЙ базы (id = <площадка>-<номер>) без обращения к провайдеру. Для SSR страниц лота и превью, а также как
// запасной вариант, когда лимит поджимает. Возвращает лот или null.
async function lotFromDbRow(auction, lotNo){
  try{
    const id = `${String(auction).toLowerCase()}-${String(lotNo).replace(/[^\w-]/g, "")}`;
    const withPh = await photosColReady();
    const rows = await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(id)}&select=payload,fuel_x,fuel_src,vin_trim${withPh ? ",photos" : ""}&limit=1`);
    const r = Array.isArray(rows) ? rows[0] : null;
    if(!r || !r.payload) return null;
    const l = sanitizeStoredLot(r.payload);
    if(Array.isArray(r.photos) && r.photos.length > (l.images || []).length){ l.images = r.photos; l.photoCount = r.photos.length; }
    l.title = powertrain.cleanTitle(l.title);
    if(r.fuel_x){ l.fuelKind = r.fuel_x; l.fuelSrc = r.fuel_src || 0; }
    if(r.vin_trim !== undefined && r.vin_trim !== null) l.title = powertrain.fullTitle(l.title, {trim:r.vin_trim, kind:l.fuelKind === 3 && l.fuelSrc !== 4 ? 3 : l.fuelKind});
    // 06.12.2026 (Федор, Lucid Air 79180436): лот из базы приходил с 2 раундами ТЕКУЩЕГО номера и без истории по VIN — клиент уверенно писал
    // «выставлялась ранее, не продана», хотя тот же VIN продан под лотом 93097285. Подмешиваем сохранённую историю по VIN (vin_hist, без запроса к провайдеру);
    // нет её — честно «история недоступна» (клиент перезапросит), а не «не продавалась».
    try{
      if(isValidVin(String(l.vin || ""))){
        const st = await loadVinHist(String(l.vin).toUpperCase(), 30 * 864e5);
        if(st && Array.isArray(st.entries) && st.entries.length){
          const curDay = String(l.auctionDate || "").slice(0, 10);
          l.priceHistory = st.entries.map(x => ({...x, ...(String(x.date).slice(0, 10) === curDay ? {current:true} : {})}));
          const rel = relistedFor(l, st.latest); if(rel) l.relisted = rel;
          l.vinChecked = true; l.vinStale = st.checked_at;
        }else if(!(Array.isArray(l.priceHistory) && l.priceHistory.some(h => h && h.lot && String(h.lot) !== String(l.lot)))) l.vinChecked = false;
      }
    }catch(_){}
    // «скудная» строка (нет названия/марки или нет ни пробега, ни повреждений, ни двигателя) — база не годится для показа клиенту, лучше живой запрос
    if(!l.title || !l.make || (!Number(l.odometer) && !l.primaryDamage && !l.engine)) l._skimpy = true;
    // 09.12.2026 (Федор, Porsche Macan 76042766: при обновлении страницы «меняется инфа»): торги по строке давно прошли (>1 ч), а статус не «продан/не продан»
    // (6/7/8) — база отстаёт от фида, страница из неё показывает «ориентир/резерв/история недоступна», а живой запрос — «продан». Такую строку не отдаём как есть.
    { const t = Date.parse(l.auctionDate || ""), sid = Number(l.statusId) || 0;
      if(Number.isFinite(t) && Date.now() - t > 3600e3 && ![6, 7, 8].includes(sid) && !l.soldOnTimed && !l.soldByBuyNow) l._skimpy = true; }
    return l;
  }catch(_){ return null; }
}

async function fetchDetail(query){
  const auction = normalizeAuction(query.get("auction"));
  const lot = String(query.get("lot") || "").replace(/[^\w-]/g, "");
  if(!lot){
    const error = new Error("Missing lot");
    error.status = 400;
    throw error;
  }
  // Бриф провайдера §1/§5: номер лота — цифры и, возможно, одна буква в конце; всё остальное (VIN, слаг) API отвергает 400,
  // а каждый запрос, даже с ошибкой, идёт в лимит подписки — проверяем локально.
  if(!/^\d{1,12}[A-Za-z]?$/.test(lot)){
    const error = new Error("lot should be a number or number with last letter");
    error.status = 400;
    throw error;
  }

  const params = new URLSearchParams({prices_history:"1"});
  const domains = [auctionsApiDomain(auction), auction];
  let lastError;
  for(const domain of domains){
    try{
      const payload = await fetchJson(`${AUCTIONS_API_BASE}/search-lot/${encodeURIComponent(lot)}/${domain}?${params}`);
      orderLots(payload?.data && !Array.isArray(payload.data) ? payload.data : payload, {lot});   // запрошенный номер — первым (у машины могут быть лоты других площадок)
      return normalizeLot(payload, auction);
    }catch(error){
      lastError = error;
      if(error && isFinalApiStatus(error.status)) break;   // 404/423/403…: второй запрос с тем же результатом только съест лимит
    }
  }
  throw lastError || new Error("Lot detail failed");
}

// История продаж ПО VIN: у перевыставленной машины каждый заход на аукцион — новый номер лота, и
// /search-lot видит только историю текущего номера (Volvo XC60 69432156: «ранее не продавалась», хотя
// под лотом 62957656 продана 25.08 за $7 600). /search-vin отдаёт все заходы — сливаем их в priceHistory.
// Timed-раунд по времени закрытия: живые торги Copart/IAAI назначены на :00/:15/:30/:45 без секунд, а Timed
// закрывается в произвольную минуту («28 авг., 20:32:16»). Флаг is_timed_auction у фида есть только у ТЕКУЩЕГО
// захода, по прошлым раундам он не сохраняется — поэтому для истории признак выводим из времени.
function looksTimed(dateStr){
  const d = new Date(dateStr || "");
  if(Number.isNaN(d.getTime())) return false;
  return d.getUTCSeconds() !== 0 || d.getUTCMinutes() % 15 !== 0;
}
// ---- Надёжность истории по VIN: повтор запроса + постоянное хранилище (vin_hist) как запасной источник ----
// Бриф провайдера §11: 400/401/403/404/423 повторять без изменений нельзя (каждый запрос, даже с ошибкой, идёт в лимит подписки).
// 423 = «vin was excluded» — VIN удалён по просьбе владельца, для нас то же, что 404.
function isFinalApiStatus(st){ return st === 400 || st === 401 || st === 403 || st === 404 || st === 423; }
async function fetchJsonRetry(url, tries = 2){
  let err;
  for(let i = 0; i < tries; i++){
    try{ return await fetchJson(url); }
    catch(e){ err = e; if(e && isFinalApiStatus(e.status)) throw e; if(i < tries - 1) await new Promise(r => setTimeout(r, 400)); }
  }
  throw err;
}
const vinStoreThrottle = new Map();
const vinFailStat = {fail:0, fallback:0, ok:0, since:Date.now()};
function compactVinEntries(list){
  return (Array.isArray(list) ? list : []).slice(0, 80).map(e => {
    const o = {date:e.date, bid:e.bid || 0, status:e.status, lot:e.lot || "", auction:e.auction || ""};
    if(e.buyNow) o.buyNow = e.buyNow;
    if(e.timed) o.timed = true;
    if(e.noPrice) o.noPrice = true;
    if(e.prebid) o.prebid = e.prebid;
    return o;
  });
}
async function saveVinHist(vin, entries, latest){
  if(require("../server/vin-hidden").current().has(String(vin || "").toUpperCase())) return;   // скрытый VIN историю больше не копим
  const last = vinStoreThrottle.get(vin);
  if(last && Date.now() - last < 10 * 60e3) return;
  vinStoreThrottle.set(vin, Date.now()); if(vinStoreThrottle.size > 5000) vinStoreThrottle.clear();
  try{
    const list = compactVinEntries(entries);
    await syncSbFetch(`/vin_hist?on_conflict=vin`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
      body:JSON.stringify({vin, entries:list, latest:latest || null, sold_n:list.filter(e => e.status === "sold").length, rounds_n:list.length, checked_at:new Date().toISOString()})});
  }catch(_){}
}
async function loadVinHist(vin, maxAgeMs){
  try{
    const rows = await syncSbFetch(`/vin_hist?vin=eq.${encodeURIComponent(vin)}&select=entries,latest,checked_at&limit=1`);
    const r = rows && rows[0];
    if(!r || (maxAgeMs && Date.now() - Date.parse(r.checked_at) > maxAgeMs)) return null;
    if(!maxAgeMs || maxAgeMs <= 48 * 3600e3){ if(Date.parse(r.checked_at) < Date.parse("2026-09-24T20:55:00Z")) return null; }   // записи до правки «тот же лот выставлен снова» — не продажа
    return r;
  }catch(_){ return null; }
}

// Ручная коррекция финальной цены (Федор 09.10.2026, Tesla Model Y IAAI 44985240: наш фид отдаёт $14,400,
// DreamBid (другой источник) — $14,700, Федор подтверждает правильность их цифры). Наш фид этого числа не
// содержит нигде (ни в одном раунде VIN-истории) — это не баг вычисления, а пробел источника, поэтому
// правим точечно по конкретному lot_id, не трогая общую логику «финалку не выдумываем». Таблица
// lot_price_override (миграция 20261009_lot_price_override.sql) — админ добавляет туда SQL-строкой,
// когда у него есть подтверждённая реальная цена из другого источника. Кэш в памяти 5 мин (вся таблица
// маленькая, читаем целиком, как adminChatCache выше).
let lotOverrideCache = {map:null, at:0};
async function lotPriceOverride(lotId){
  if(!lotId) return null;
  if(!lotOverrideCache.map || Date.now() - lotOverrideCache.at > 5 * 60e3){
    try{
      const rows = await syncSbFetch(`/lot_price_override?select=lot_id,final_bid`);
      const map = new Map();
      for(const r of (Array.isArray(rows) ? rows : [])) map.set(String(r.lot_id), Number(r.final_bid));
      lotOverrideCache = {map, at:Date.now()};
    }catch(_){ if(!lotOverrideCache.map) lotOverrideCache = {map:new Map(), at:Date.now()}; }
  }
  const v = lotOverrideCache.map.get(String(lotId));
  return (v > 0) ? v : null;
}
// Допуск на неточность показанного резерва продавца (фид округляет/завышает): до $200 и не больше 3% резерва.
function reserveSlack(reserve){ return Math.min(200, (Number(reserve) || 0) * 0.03); }
async function attachVinHistory(lot){
  try{
    if(!lot || !isValidVin(String(lot.vin || ""))) return lot;
    const params = new URLSearchParams({prices_history:"1"});
    const payload = await fetchJsonRetry(`${AUCTIONS_API_BASE}/search-vin/${encodeURIComponent(lot.vin)}?${params}`);
    const lotsArr = Array.isArray(payload?.lots) ? payload.lots : Array.isArray(payload?.data?.lots) ? payload.data.lots : [];
    // История ТОЛЬКО по VIN (правило Федора 22.09.2026): номер лота — не идентификатор машины (один номер
    // может быть у разных машин на Copart и IAAI), поэтому историю текущего номера НЕ используем —
    // берём всё, что фид знает по этому VIN, включая текущий заход, и пересобираем с нуля.
    const entries = [];
    const skipRound = new Set();   // раунды, уже учтённые как продажа (см. inferred ниже)
    const curDay = String(lot.auctionDate || "").slice(0, 10);
    // Диагностика (detail&debug=1): сырые заходы и раунды по VIN — чтобы видеть, что именно отдаёт фид.
    attachVinHistory.lastRaw = lotsArr.slice(0, 6).map(l => ({lot:l?.lot, sale_date:l?.sale_date, status:safeName(l?.status), final_bid:l?.final_bid, bid:l?.bid, timed:l?.is_timed_auction,
      prices:(Array.isArray(l?.prices) ? l.prices : []).slice(0, 8).map(p => ({sale_date:p?.sale_date, status:safeName(p?.status), bid:p?.bid, buy_now:p?.buy_now_price}))}));
    for(const l of lotsArr){
      // 17.12.2026 (Федор, IAAI 46423084: «продан на другом аукционе», а это его же раунд): запись без номера лота не отличить от чужой — для текущего захода (orderLots ставит его первым)
      // подставляем номер самого лота, иначе клиент принимал её за продажу «на другом аукционе».
      const lotNo = String(l?.lot || l?.lot_number || l?.external_id || (l === lotsArr[0] ? lot.lot : "") || "").replace(/~.*/, "");
      const dom = normalizeAuction(l?.domain || payload?.domain || lot.auction);
      const st = safeName(l?.status).toLowerCase();
      const sid = Number(enumIdOf(l?.status));
      const fb = safeNumber(l?.final_bid || l?.winning_bid);
      const sd = l?.sale_date || l?.auction_date || "";
      const past = sd && Date.parse(sd) < Date.now();
      const soldReal = past && fb > 0 && (sid === 6 || (/sold/.test(st) && !/not/.test(st)));
      // Timed-раунд по данным фида: флаг на заходе (lot) или на записи цены.
      const lotTimed = l?.is_timed_auction === true || /timed/i.test(String(l?.auction_type || l?.sale_type || ""));
      if(soldReal) entries.push({bid:fb, buyNow:0, date:new Date(sd).toISOString(), status:"sold", lot:lotNo, auction:dom, timed:lotTimed});
      // Продан без указанной цены (фид: status sold, final_bid пуст, дата прошла — Tesla 58144806, прошлый заход 92059535).
      // Считаем продажей, только если ПОЗЖЕ тот же VIN выставили под другим номером лота (перепродажа). Цену не выдумываем.
      if(!soldReal && past && !(fb > 0) && (sid === 6 || (/sold/.test(st) && !/not/.test(st))) && lotNo !== String(lot.lot || "")){
        const sdMs = Date.parse(sd);
        const firstOf = o => { const ds = [o?.sale_date, ...(Array.isArray(o?.prices) ? o.prices.map(x => x?.sale_date) : [])].map(x => Date.parse(x || "")).filter(Number.isFinite); return ds.length ? Math.min(...ds) : NaN; };
        const later = lotsArr.some(o => String(o?.lot || o?.lot_number || o?.external_id || "").replace(/~.*/, "") !== lotNo && firstOf(o) > sdMs);
        if(later){
          // 06.12.2026 (Федор, Copart 79180436 / VIN 50EA1TEA3SA005996: DreamBid «продан по Buy Now 13 000 $ 25.05», у нас «цена не указана»):
          // фид помечает ЗАХОД проданным без цены, а закрывающая ставка лежит в его последнем раунде — с «живым» временем (секунды ≠ 0:
          // Buy Now/закрытие Timed) за несколько суток до даты захода. Берём её как цену продажи (раунд помечаем inferred и не дублируем как «не продан»).
          // Раунды со слотовым временем (:00/:15/:30/:45) не трогаем — там цену не угадать.
          let guess = null;
          for(const p of (Array.isArray(l?.prices) ? l.prices : [])){
            const pms = Date.parse(p?.sale_date || ""), pbid = safeNumber(p?.bid || p?.final_bid || p?.current_bid);
            if(!Number.isFinite(pms) || !(pbid > 0) || pms > sdMs || sdMs - pms > 7 * 864e5 || new Date(pms).getUTCSeconds() === 0) continue;
            if(!guess || pms > guess.ms) guess = {ms:pms, bid:pbid, date:p.sale_date};
          }
          if(guess){
            skipRound.add(lotNo + "|" + new Date(guess.ms).toISOString());
            entries.push({bid:guess.bid, buyNow:0, date:new Date(guess.ms).toISOString(), status:"sold", lot:lotNo, auction:dom, timed:true, inferred:true});
          }else entries.push({bid:0, buyNow:0, date:new Date(sd).toISOString(), status:"sold", lot:lotNo, auction:dom, timed:lotTimed, noPrice:true});
        }
      }
      for(const p of (Array.isArray(l?.prices) ? l.prices : [])){
        const pd = p?.sale_date || ""; const pb = safeNumber(p?.bid || p?.final_bid || p?.current_bid);
        if(pd && skipRound.has(lotNo + "|" + new Date(pd).toISOString())) continue;
        const noBidRound = !(pb > 0) && /not_sold/.test(safeName(p?.status).toLowerCase());
        if(!((pb > 0 || noBidRound) && pd && Date.parse(pd) < Date.now())) continue;
        if(p && typeof p === "object" && !attachVinHistory.rawKeys) attachVinHistory.rawKeys = {price:Object.keys(p), lot:Object.keys(l || {})};
        let pst = safeName(p?.status).toLowerCase() || st;
        // Правило Федора 24.09.2026: тот же номер лота выставлен ЕЩЁ РАЗ позже (Honda Insight 62067926: раунд 24.09 фид помечает sold со ставкой,
        // а лот снова на торгах 01.10) — значит раунд не закончился продажей (резерв не набран). Продажа — только последний заход номера.
        if(/sold/.test(pst) && !/not/.test(pst)){
          const pdMs = Date.parse(pd), recMs = Date.parse(l?.sale_date || l?.auction_date || "");
          const laterRound = (Number.isFinite(recMs) && recMs > pdMs + 3600e3) || (Array.isArray(l?.prices) && l.prices.some(o => Date.parse(o?.sale_date || "") > pdMs + 3600e3));
          // Покупка по Buy Now (живое время раунда, ставка = цена выкупа записи) — реальная продажа, даже если лот потом снова в списке
          const rawBn = safeNumber(l?.buy_now), bnEvent = new Date(pdMs).getUTCSeconds() !== 0 && rawBn > 0 && pb > 0 && Math.abs(pb - rawBn) <= rawBn * 0.01;
          if(laterRound && !bnEvent) pst = "not_sold";
        }
        const ptimed = p?.is_timed_auction === true || p?.timed === true || /timed/i.test(String(p?.auction_type || p?.sale_type || p?.type || "")) || (lotTimed && String(pd).slice(0, 10) === curDay) || looksTimed(pd);
        // пред-ставки текущих торгов (тот же день) — не история
        const cur = String(pd).slice(0, 10) === curDay;
        const bnRound = /sold/.test(pst) && !/not/.test(pst) && new Date(pd).getUTCSeconds() !== 0 && safeNumber(l?.buy_now) > 0 && pb > 0 && Math.abs(pb - safeNumber(l?.buy_now)) <= safeNumber(l?.buy_now) * 0.01;
        // 17.12.2026: лот продан на Timed — промежуточные раунды ЭТОГО ЖЕ лота (15.12 $15 900 → закрытие 17.12 $16 900) не история, а ход этих же торгов.
        // 31.12.2026 (Федор, IAAI 46698486 BMW X3, логика как у DreamBid): у лота назначен ОБЫЧНЫЙ онлайн-аукцион (04.01), но за несколько дней машину ставят на Timed;
        // если на Timed перебит резерв — продажа там, онлайна уже не будет. Поэтому и проданный по статусу Timed-лот (statusId 6, lot.timed), а не только
        // «наш» вывод soldOnTimed: ставки того же лота в окне до закрытия — ход ЭТИХ ЖЕ торгов, не отдельные «продан $25 500» / «не продан $25 500».
        const soldTimedLot = !!lot.soldOnTimed || (lot.timed === true && Number(lot.statusId) === 6 && Number(lot.finalBid) > 0 && Date.parse(lot.auctionDate || "") < Date.now());
        const interimTimed = soldTimedLot && lotNo === String(lot.lot || "") && Math.abs(Date.parse(pd) - Date.parse(lot.auctionDate || "")) < 14 * 864e5;
        entries.push({bid:pb, buyNow:0, date:new Date(pd).toISOString(), status:pst, lot:lotNo, auction:dom, current:cur || interimTimed, timed:bnRound ? false : ptimed, ...(bnRound ? {bn:true} : {})});
      }
    }
    // Чужая продажа под переиспользованным номером лота (см. staleSale в normalizeLot): раунд этого же номера с той же датой — не наш.
    if(lot.saleStale){
      const sd = String(lot.saleStale).slice(0, 10), ln = String(lot.lot || "");
      for(let i = entries.length - 1; i >= 0; i--) if(String(entries[i].lot || "") === ln && String(entries[i].date || "").slice(0, 10) === sd) entries.splice(i, 1);
    }
    try{ Object.defineProperty(lot, "_vinOk", {value:true, enumerable:false, configurable:true}); }catch(_){}   // запрос к фиду прошёл (отличаем «VIN не найден» от сбоя)
    lot.vinChecked = true;   // клиент: история по VIN проверена (иначе — не утверждаем «единственная продажа»)
    if(!lotsArr.length) return lot;   // VIN не найден — оставляем как есть
    // «не продан» за копейки (перенос без ставок) — не история
    const erv = Number(lot.estimatedRetailValue) || 0, cap = Math.max(300, erv * 0.02);
    const seen = new Set();
    const bn = Number(lot.buyNow) || 0;
    const absurd = e => /not_sold/.test(e.status) && ((erv > 1 && e.bid > erv * 1.15) || (bn > 0 && e.bid > bn * 1.5));
    const absurdSold = e => erv >= 1000 && e.bid > Math.max(erv * 3, 15000);   // 27.11.2026: «продан $777 725» при ACV $16 500 — мусор фида, не продажа по такой цене
    lot.priceHistory = entries
      // Копеечный пребид ($100 у Volvo 06.08) — это не ставка, но сам раунд был: показываем как «не продан · без ставок» (как DreamBid).
      .map(e => (/not_sold/.test(e.status) && e.bid > 0 && e.bid < cap) ? {...e, bid:0, prebid:e.bid} : e)
      .filter(e => !absurd(e) && !absurdSold(e))
      // одна продажа, отданная и «заходом», и «раундом» на соседний день — одна запись
      .filter((e, i, arr) => !(e.status === "sold" && arr.some((o, j) => j < i && o.status === "sold" && o.lot === e.lot && o.bid === e.bid && Math.abs(Date.parse(o.date) - Date.parse(e.date)) < 3 * 864e5)))
      .filter(e => { const k = e.date.slice(0, 10) + "|" + e.lot + "|" + e.status; if(seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => a.date < b.date ? 1 : -1);
    // Актуальный заход по VIN: самая поздняя запись, которая ещё не сыграла (или только что сыграла) и НЕ продана — не зависит от лота, храним в vin_hist.
    let latest = null;
    for(const l of lotsArr){
      const no = String(l?.lot || l?.lot_number || l?.external_id || "").replace(/~.*/, "");
      const sd = Date.parse(l?.sale_date || l?.auction_date || "");
      if(!no || !Number.isFinite(sd) || sd < Date.now() - 12 * 3600e3) continue;
      if((Number(enumIdOf(l?.status)) === 6 || (/sold/.test(safeName(l?.status).toLowerCase()) && !/not/.test(safeName(l?.status).toLowerCase()))) && safeNumber(l?.final_bid || l?.winning_bid) > 0 && sd < Date.now()) continue;
      if(!latest || sd > latest.ms) latest = {ms:sd, lot:no, auction:normalizeAuction(l?.domain || payload?.domain || lot.auction), date:new Date(sd).toISOString(), bid:safeNumber(l?.bid || l?.current_bid)};
    }
    if(latest){ latest = {lot:latest.lot, auction:latest.auction, date:latest.date, bid:latest.bid}; }
    lot.relisted = undefined; delete lot.relisted;
    { const rel = relistedFor(lot, latest); if(rel) lot.relisted = rel; }
    saveVinHist(lot.vin, lot.priceHistory, latest);
    vinFailStat.ok++;
    // Финал — только если ТЕКУЩИЙ заход реально продан (прошедшая дата + статус) — по VIN-данным
    const curEntry = lotsArr.find(l => String(l?.lot || l?.lot_number || "").replace(/~.*/, "") === String(lot.lot));
    if(curEntry){
      const sid = Number(enumIdOf(curEntry.status)), fb = safeNumber(curEntry.final_bid || curEntry.winning_bid);
      const sd = curEntry.sale_date || curEntry.auction_date || "";
      const sold = sid === 6 && fb > 0 && sd && Date.parse(sd) < Date.now();
      // soldByBuyNow и soldOnTimed — проданность определена на стороне лота (не из VIN-истории),
      // VIN-ветка не должна обнулять их финал (фид по VIN отстаёт от факта закрытия Timed).
      if(!lot.soldByBuyNow && !lot.soldOnTimed) lot.finalBid = sold ? fb : 0;
    }
    // 22.12.2026 (Федор, Copart 70602346 BMW X7: «почему предлагаешь купить сейчас, если лот реально продан»): основная запись лота (/search-lot) устарела — «в продаже» со ставкой
    // $20 600 и Buy Now $21 500, дата торгов 30.09, — а по VIN есть раунд «продан по Buy Now $21 500» от 28.09 17:32:20 (секунды ≠ 0, ставка = цене выкупа). normalizeLot такое замечает только
    // по истории самого /search-lot; здесь — по истории, пересобранной по VIN. Нет более позднего захода (relisted) и поле ставки у лота старше продажи → лот продан по Buy Now.
    try{
      const bnNow = Number(lot.buyNow) || 0;
      if(!lot.soldByBuyNow && !lot.soldOnTimed && Number(lot.statusId) !== 6 && bnNow > 0 && !lot.relisted){
        const bnE = (lot.priceHistory || []).find(e => e.status === "sold" && e.bn === true && String(e.lot || "").replace(/~.*/, "") === String(lot.lot) && Math.abs(e.bid - bnNow) <= bnNow * 0.01);
        const t = bnE ? Date.parse(bnE.date) : NaN;
        const bidUpd = Date.parse(lot.bidUpdatedAt || "");
        if(Number.isFinite(t) && t < Date.now() && (!Number.isFinite(bidUpd) || bidUpd <= t + 10 * 60e3)){
          lot.soldByBuyNow = true; lot.statusId = 6; lot.lotStatus = "sold"; lot.statusName = "sold";
          lot.auctionDate = bnE.date; lot.currentBid = bnE.bid; lot.finalBid = bnE.bid; lot.buyNow = 0;
        }
      }
    }catch(_){}
    // Проданный Timed — финал = РЕАЛЬНЫЙ молоток. Касается и soldOnTimed (наша инференция), и
    // feed-sold (statusId 6): фид часто кладёт в финал/историю устаревшую/заниженную ставку.
    // Берём максимум из: финал, текущая ставка, лучший раунд истории того же лота в окне ±14 дней,
    // и РЕЗЕРВ ПРОДАВЦА как жёсткий пол (Timed НЕ продаётся ниже резерва).
    // Lexus RX 46048508: current_bid $34 750 → молоток из истории $36 250.
    // Tesla M3 45937998: фид «продан $8 300» при резерве $9 100 (невозможно) → пол по резерву $9 100
    //   (реальный молоток $9 500 в наш фид не попал — показываем минимально корректное, не заниженное).
    if(lot.timed && !lot.soldByBuyNow && (lot.soldOnTimed || Number(lot.statusId) === 6)){   // покупка по Buy Now — цена = выкуп, пол по резерву не применяем
      const saleTs = Date.parse(lot.auctionDate || "");
      let best = Math.max(Number(lot.finalBid) || 0, Number(lot.currentBid) || 0);
      for(const ph of (lot.priceHistory || [])){
        const b = Number(ph.bid) || 0, pt = Date.parse(ph.date);
        if(b > best && Number.isFinite(pt) && Number.isFinite(saleTs) && Math.abs(pt - saleTs) < 14 * 864e5 &&
           String(ph.lot || "").replace(/~.*/, "") === String(lot.lot)) best = b;
      }
      const reserve = Number(lot.sellerReserve) || 0;
      // 06.12.2026 (Федор, IAAI 46567929 VW Jetta: куплена за $7 000 при показанном резерве $7 100): реальный резерв бывает на $50–200 ниже показанного,
      // поэтому пол не поднимает финал, если ставка отстаёт от резерва в пределах допуска — молоток остаётся настоящим ($7 000, не $7 100).
      if(reserve > 0 && reserve - best > reserveSlack(reserve)) best = reserve;   // резерв — пол: Timed не продаётся заметно ниже него
      if(best > 0) lot.finalBid = best;
    }
  }catch(e){
    if(lot && isValidVin(String(lot.vin || ""))){
      if(e && (e.status === 404 || e.status === 423)){ lot.vinChecked = true; }                 // фид не знает этот VIN — истории нет, это не сбой
      else{
        vinFailStat.fail++;
        // Запасной источник: последняя удачная история этого VIN из нашей базы (до 14 дней)
        const st = await loadVinHist(String(lot.vin).toUpperCase(), 14 * 864e5);
        if(st && Array.isArray(st.entries)){
          const curDay = String(lot.auctionDate || "").slice(0, 10);
          lot.priceHistory = st.entries.map(x => ({...x, ...(String(x.date).slice(0, 10) === curDay ? {current:true} : {})}));
          const rel = relistedFor(lot, st.latest); if(rel) lot.relisted = rel;
          lot.vinChecked = true; lot.vinStale = st.checked_at;
          vinFailStat.fallback++;
        }else lot.vinChecked = false;   // ни фид, ни запас — честно скажем «недоступно»
      }
    }
  }
  // Ручная коррекция — после всей логики фида/Timed-пола, не зависит от try/catch выше.
  try{
    const ov = lot && lot.id ? await lotPriceOverride(lot.id) : null;
    if(ov != null){
      lot.finalBid = ov;
      if(Array.isArray(lot.priceHistory) && lot.priceHistory[0] && lot.priceHistory[0].status === "sold" &&
         String(lot.priceHistory[0].lot).replace(/~.*/, "") === String(lot.lot)){
        lot.priceHistory = [{...lot.priceHistory[0], bid:ov}, ...lot.priceHistory.slice(1)];
      }
    }
  }catch(_){}
  return lot;
}
function relistedFor(lot, latest){
  if(!latest || !latest.lot || String(latest.lot) === String(lot.lot)) return null;
  const ownMs = Date.parse(lot.auctionDate || "");
  return !Number.isFinite(ownMs) || Date.parse(latest.date) > ownMs ? {lot:latest.lot, auction:latest.auction, date:latest.date, bid:latest.bid} : null;
}
function enumIdOf(v){ return (v && typeof v === "object" && v.id != null) ? Number(v.id) : (typeof v === "number" ? v : null); }
async function fetchVin(query){
  const vin = String(query.get("vin") || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  // Строгая проверка VIN и на сервере (17 символов, без I/O/Q) — defense-in-depth
  // к клиентской проверке в openVinReport. P2-4.
  if(!isValidVin(vin)){
    const error = new Error("VIN должен содержать 17 символов, без букв I, O, Q");
    error.status = 400;
    throw error;
  }
  const params = new URLSearchParams({prices_history:"1"});
  const payload = await fetchJson(`${AUCTIONS_API_BASE}/search-vin/${encodeURIComponent(vin)}?${params}`);
  return normalizeLot(payload, normalizeAuction(payload?.domain || payload?.data?.domain || payload?.auction));
}

async function handleDebug(query, response){
  const auction = normalizeAuction(query.get("auction"));
  const searchParams = buildSearchParams(query);
  searchParams.set("domain_id", auctionsApiDomainId(auction));
  const endpoint = `${AUCTIONS_API_BASE}/cars?${searchParams}`;
  const debug = {
    ok:true,
    hasAuctionsApiKey:Boolean(process.env.AUCTIONS_API_KEY),
    endpoint,
    page:searchParams.get("page"),
    per_page:searchParams.get("per_page"),
    source:"real-api",
    returned:0,
    error:null
  };

  if(!process.env.AUCTIONS_API_KEY){
    debug.source = "none";
    debug.error = "AUCTIONS_API_KEY is not configured";
    sendJson(response, 200, debug);
    return;
  }

  try{
    const payload = await fetchJson(endpoint);
    debug.returned = findItems(payload).length;
    debug.total = safeNumber(payload?.total || payload?.count || payload?.data?.total || payload?.data?.count || payload?.meta?.total);
    sendJson(response, 200, debug);
  }catch(error){
    debug.error = error.message || "Auctions API request failed";
    sendJson(response, 200, debug);
  }
}

// «Рекомендованные» (дефолт каталога): качественные лоты наверх — страховые
// и банковские продавцы, чистая история, ключи, живые повреждения и документы.
// Перекупы-дилеры с многократными перепостановками уходят вниз.
function lotQualityScore(l, todayStart){
  let s = 0;
  const st = String(l.sellerType || "").toLowerCase();
  const seller = String(l.seller || "");
  if((/insurance/.test(st) && !/non.?insurance/.test(st)) || /Страховая/.test(seller)) s += 30;
  else if(/financ|credit|bank/.test(st)) s += 22;
  else if(/fleet|lease|rental/.test(st)) s += 18;
  else if(seller) s += 6; // известный продавец лучше «Неизвестен»
  const hist = (l.priceHistory || []).filter(h => !h.current);
  if(!hist.length) s += 14;
  else{
    if(hist.some(h => { const t = String(h.status || "").toLowerCase(); return t.includes("sold") && !t.includes("not"); })) s -= 25;
    s -= Math.min(12, hist.length * 3);
  }
  if(l.keys === "Да") s += 8;
  else if(l.keys === "Нет") s -= 6;
  const doc = String(l.document || "").toLowerCase();
  if(/bill of sale|acq|parts only|junk|non.?repair|destruction/.test(doc)) s -= 15;
  const dmg = String(l.damage || "").toLowerCase();
  if(/burn|fire|water|flood|roll ?over/.test(dmg)) s -= 20;
  else if(/minor|dent|scratch|normal wear|hail/.test(dmg)) s += 8;
  const cond = String(l.condition || "").toLowerCase();
  if(/run/.test(cond)) s += 6;
  else if(/engine.?start/.test(cond)) s += 2;
  else if(/not.?run|stationar|dismantl/.test(cond)) s -= 12;
  if(!l.photoCount) s -= 10;
  // Год: свежие машины выше (2020+ ≈ +20, 2017 ≈ +8, 2015 = 0, старше 2012 ≈ −15).
  // Без этого «Рекомендованные» поднимали 2004 Civic из-за страхового продавца.
  const yr = Number(l.year) || 0;
  if(yr) s += Math.max(-15, Math.min(20, (yr - 2015) * 4));
  // Спецтехника/лодки/прицепы идут без полного VIN — в рекомендациях не нужны
  if(String(l.vin || "").length < 17) s -= 25;
  // Прошедшие торги без Buy Now в рекомендациях не нужны
  const t = l.auctionDate ? new Date(l.auctionDate).getTime() : NaN;
  if(!Number.isNaN(t) && t < todayStart && !(l.buyNow > 0)) s -= 60;
  return s;
}

function sortItems(items, sort, {pastTab = false} = {}){
  const list = [...items];
  if(sort === "smart" && pastTab) return sortItems(list, "date_desc");
  if(sort === "smart"){
    const soon = sortItems(list, "soon");
    const d = new Date(); d.setHours(0, 0, 0, 0);
    const todayStart = d.getTime();
    // Стабильно поверх «скоро торги»: внутри равного балла — ближайшие первыми
    return soon
      .map((l, i) => ({l, i, s:lotQualityScore(l, todayStart)}))
      .sort((a, b) => (b.s - a.s) || (a.i - b.i))
      .map(x => x.l);
  }
  // «Дата 1-9» = ближайшие БУДУЩИЕ торги первыми, прошедшие/проданные в конце
  // (как DreamBid Date 1-9). Чистое возрастание ставило бы прошедшие наверх.
  if(sort === "date_asc")     return sortItems(list, "soon", {pastTab});
  if(sort === "date_desc")    return list.sort((a, b) => (a.auctionDate || "") > (b.auctionDate || "") ? -1 : 1);
  if(sort === "deal_best")    return list.sort((a, b) => ((b.deal && b.deal.pct) || 0) - ((a.deal && a.deal.pct) || 0));
  if(sort === "year_asc")     return list.sort((a, b) => (a.year || 0) - (b.year || 0));
  if(sort === "year_desc")    return list.sort((a, b) => (b.year || 0) - (a.year || 0));
  if(sort === "mileage_asc")  return list.sort((a, b) => (a.odometer || 0) - (b.odometer || 0));
  if(sort === "mileage_desc") return list.sort((a, b) => (b.odometer || 0) - (a.odometer || 0));
  // архив (pastTab): цена = цена продажи (finalBid), как и в запросе к базе — иначе страница пересортировывалась по ставке
  const pr = l => pastTab ? (l.finalBid || l.currentBid || l.buyNow || 0) : (l.currentBid || l.buyNow || 0);
  if(sort === "price_asc")    return list.sort((a, b) => pr(a) - pr(b));
  if(sort === "price_desc")   return list.sort((a, b) => pr(b) - pr(a));
  if(sort === "buy_now_asc")  return list.sort((a, b) => (a.buyNow || 0) - (b.buyNow || 0));
  if(sort === "buy_now_desc") return list.sort((a, b) => (b.buyNow || 0) - (a.buyNow || 0));
  // "soon": today's lots first (even if auction time passed), then future days,
  // then past days (yesterday and earlier) last. Boundary = start of today (midnight),
  // not current time — so a lot auctioned at 01:00 today still counts as "today".
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const todayStart = d.getTime();
  const ts = v => { const t = v ? new Date(v).getTime() : NaN; return Number.isNaN(t) ? null : t; };
  return list.sort((a, b) => {
    const ta = ts(a.auctionDate), tb = ts(b.auctionDate);
    const fa = ta !== null && ta >= todayStart, fb = tb !== null && tb >= todayStart;
    if(fa && fb) return ta - tb; // both today/future: soonest first
    if(fa) return -1;            // a is today/future, b is past: a first
    if(fb) return 1;             // b is today/future, a is past: b first
    // Buy Now lots with no date: show before past-dated lots
    const bna = ta === null && (a.buyNow || 0) > 0;
    const bnb = tb === null && (b.buyNow || 0) > 0;
    if(bna && bnb) return 0;
    if(bna) return -1;
    if(bnb) return 1;
    if(ta === null && tb === null) return 0;
    if(ta === null) return 1;    // undated (no buy_now) after past-dated
    if(tb === null) return -1;
    return tb - ta;              // both past: most recent first
  });
}

// Топливо словом → числовой id auctionsapi (как в UI-радио).
function normalizeFuelParam(query){
  const raw = String(query.get("fuel") || "").trim().toLowerCase();
  if(!raw || /^[\d,]+$/.test(raw)) return;   // id или список id («3,2» — мультивыбор)
  const map = {
    gasoline:"4", petrol:"4", gas:"4", "бензин":"4", "benzina":"4",
    diesel:"1", "дизель":"1", "motorina":"1",
    hybrid:"3", "гибрид":"3", "hibrid":"3",
    electric:"2", ev:"2", "электро":"2", "электрический":"2", "electric":"2"
  };
  if(map[raw]) query.set("fuel", map[raw]);
  else query.delete("fuel"); // неизвестное значение — просто игнорируем, не роняем запрос
}

async function handleLead(request, response){
  if(request.method !== "POST"){
    methodNotAllowed(response, ["POST"]);
    return;
  }

  const ip = getClientIp(request);
  if(!checkLeadRate(ip)){
    sendJson(response, 429, {ok:false,error:"Слишком много заявок. Подождите несколько минут и попробуйте снова."});
    return;
  }

  try{
    const body = await readBody(request);
    if(String(body.hp_website || "")){
      sendJson(response, 200, {ok:true});
      return;
    }
    // 15.12.2026: имя необязательно (форма на лоте: людей открывало 29, отправляло 4) — нужен только контакт; без имени пишем «Без имени».
    const name = String(body.name || "").trim().slice(0, 120) || "Без имени";
    // 23.12.2026: контакт может быть и просто email (страница «Удалить данные по VIN»: Telegram / WhatsApp / телефон / email) — тогда он же идёт в поле «телефон» CRM
    const emailEarlyRaw = String(body.email || "").trim().slice(0, 120);
    const emailEarly = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(emailEarlyRaw) ? emailEarlyRaw : "";
    let phone = String(body.phone || "").trim().slice(0, 60);
    const emailOnly = !phone && !!emailEarly;
    if(emailOnly) phone = emailEarly;
    if(!phone){
      sendJson(response, 400, {ok:false,error:"Укажите телефон, Telegram или email"});
      return;
    }
    // Контакт валиден, если телефон (≥8 цифр: +373/+40/+7) или Telegram (@username /
    // t.me). Мусор "aaaaa"/"00000" отсекаем — не плодим грязных клиентов. P2-3.
    if(!emailOnly && !isValidContact(phone)){
      sendJson(response, 400, {ok:false,error:"Укажите телефон (+373…, +40…, +7…) или Telegram (@username)"});
      return;
    }

    // 23.12.2026 (Федор: «заявка из Ганы — телефон 0244767512 без кода страны, связи с клиентом нет; на каком языке клиент и откуда?»):
    // сайт шлёт email (необязательный), язык интерфейса и страну по IP; в Telegram — всё это + ссылка WhatsApp, если номер международный.
    const email = emailEarly;
    const contactMethod = /^(telegram|whatsapp|phone|email)$/.test(String(body.contact_method || "")) ? String(body.contact_method) : "";
    const clientLang = /^(ru|ro|en)$/.test(String(body.lang || "")) ? String(body.lang) : "";
    const clientCountry = /^[A-Z]{2}$/.test(String(body.country || "").toUpperCase()) ? String(body.country).toUpperCase() : "";
    const phoneRaw = String(body.phone_raw || "").trim().slice(0, 60);
    const phoneDigits = String(phone).replace(/\D/g, "");
    const waLink = /^\+\d{8,15}$/.test(String(phone).replace(/[\s().-]/g, "")) ? `https://wa.me/${phoneDigits}` : "";
    // Источник заявки: с формы аукционов по умолчанию, но формы главной
    // (подбор / контакт) передают свой source, чтобы различать в CRM.
    const source = String(body.source || "").trim().slice(0, 40) || "Аукционы";
    const comment = String(body.comment || "").trim().slice(0, 1000);
    const vin = String(body.vin || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 17);
    const lot = String(body.lot || "").replace(/[^A-Za-z0-9_~-]/g, "").slice(0, 30);
    const auction = String(body.auction || "").replace(/[^a-zA-Z]/g, "").toLowerCase().slice(0, 10);
    // Прямая ссылка на лот на сайте — в заявку и в Telegram, чтобы менеджер
    // открывал нужную машину одним кликом.
    const lotUrl = (auction && lot) ? `https://apexauto.md/auctions/${auction}-${lot.replace(/~.*/, "")}` : "";
    // Страница, с которой пришла заявка (location.href клиента) — Федор 07.10.2026: «показывай,
    // с какой страницы клиент пришёл на заявку». Отдельно от lotUrl: lotUrl есть только у заявок
    // по лоту, page — у ЛЮБОЙ формы (главная «Подбор»/«Контакт», «Авто в пути», лот). Только
    // наш домен — чужой referrer/URL в сообщение/Telegram не пускаем.
    const pageRaw = String(body.page || "").slice(0, 300);
    const page = /^https:\/\/apexauto\.md\//.test(pageRaw) ? pageRaw : "";
    // Канал, из которого пришёл клиент (04.12.2026): analytics.js кладёт attr {ch, ft, cmp, lp} в каждую заявку.
    // Только безопасные символы — это уходит в CRM и в Telegram менеджеру.
    const attrRaw = body.attr && typeof body.attr === "object" ? body.attr : {};
    const chOk = v => { v = String(v || "").toLowerCase(); return /^[a-z0-9_.\-\/()]{3,40}$/.test(v) ? v : ""; };
    const channel = chOk(attrRaw.ch), firstTouch = chOk(attrRaw.ft);
    const campaign = String(attrRaw.cmp || "").toLowerCase().replace(/[^a-z0-9_.\-]/g, "").slice(0, 30);
    const landing = /^\/[A-Za-z0-9/_\-.%~]{0,119}$/.test(String(attrRaw.lp || "")) ? String(attrRaw.lp) : "";

    // Уведомление менеджеру в Telegram — КРИТИЧЕСКИЙ канал заявки. Шлём ПЕРВЫМ и
    // независимо от БД: даже если CRM-таблицы недоступны/со старой схемой, заявка
    // всё равно дойдёт до менеджера. (Фон: после обслуживания базы у leads пропала
    // колонка message, у customers — UNIQUE на phone → запись в CRM падала и
    // блокировала всю заявку.)
    const tgComment = source === "Скрыть VIN" && vin.length === 17 ? `${comment}${comment ? "\n" : ""}Скрыть в админке: https://apexauto.md/admin/#vinhide=${vin.toUpperCase()}` : comment;
    const tgOk = await notifyTelegram({name, phone, comment:tgComment, lot, vin, auction, lotUrl, source, page, channel, campaign, landing, email, clientLang, clientCountry, waLink, phoneRaw, contactMethod}).catch(() => false);
    // Заявка от человека, который уже в кабинете (подтверждённый номер): менеджеру — отдельная короткая строка с кнопкой на его карточку.
    // Жёсткий лимит 3 с: заявка уже ушла, это приятное дополнение, а не критичный канал.
    await Promise.race([leadCabinetNote(phone, name, body.ref), new Promise(r => setTimeout(r, 3000))]).catch(() => {});

    // Запись в CRM — best-effort, не должна валить заявку. Снисходительный insert:
    // если схема таблицы отстала и колонки нет («Could not find the 'X' column»),
    // выкидываем её и повторяем — пишем в то, что есть.
    async function insertLenient(table, row){
      let payload = {...row};
      for(let i = 0; i < 8; i++){
        try{ return await supabase.create(table, payload); }
        catch(e){
          const m = String((e && (e.message || (e.details && e.details.message))) || "");
          const col = (m.match(/Could not find the '([^']+)' column/) || [])[1];
          if(col && Object.prototype.hasOwnProperty.call(payload, col)){ delete payload[col]; continue; }
          throw e;
        }
      }
      return null;
    }

    let customer = null, lead = null;
    try{
      // найти-или-создать клиента по телефону (без on_conflict — UNIQUE на phone пропал)
      try{
        const found = await supabase.list("customers", {phone:`eq.${phone}`, select:"*", order:"id.desc", limit:1});
        if(Array.isArray(found) && found[0]) customer = found[0];
      }catch(_){ /* чтение не критично */ }
      if(!customer) customer = await insertLenient("customers", {name, phone, email:email || null, status:"Новый", source});

      lead = await insertLenient("leads", {
        customer_id:customer?.id || null,
        title:`Заявка по лоту ${auction} ${lot}`.trim(),
        message:[
          comment,
          email ? `Email: ${email}` : "",
          clientLang ? `Язык сайта: ${clientLang.toUpperCase()}${clientCountry ? " · страна по IP: " + clientCountry : ""}` : "",
          vin ? `VIN: ${vin}` : "",
          lot ? `LOT: ${lot}` : "",
          auction ? `Аукцион: ${auction.toUpperCase()}` : "",
          lotUrl ? `Ссылка: ${lotUrl}` : "",
          page ? `Страница: ${page}` : "",
          channel ? `Канал: ${channel}${campaign ? " · " + campaign : ""}` : ""
        ].filter(Boolean).join("\n"),
        status:"Новый",
        source,
        // колонки каналов — из миграции 20261204_attribution.sql (insertLenient выбросит их, пока колонок нет)
        channel:channel || null, first_touch:firstTouch || null, landing:landing || null, campaign:campaign || null
      });
    }catch(_){ /* CRM недоступна — заявка уже у менеджера в Telegram */ }

    // Успех, если заявка дошла ХОТЯ БЫ одним путём (Telegram или CRM).
    if(tgOk || lead){
      sendJson(response, 200, {ok:true}); // клиента/заявку из CRM наружу НЕ отдаём (анонимный POST с чужим телефоном возвращал карточку клиента)
    }else{
      sendJson(response, 502, {ok:false, error:"Не удалось отправить заявку. Напишите нам в Telegram или попробуйте позже."});
    }
  }catch(error){
    sendJson(response, error.status || 500, {ok:false,error:"Не удалось отправить заявку. Напишите нам в Telegram или попробуйте позже."});
  }
}

// ================= Поиск по локальной базе (Supabase api_lots) =================
// DreamBid-модель: каталог синхронизирован в Supabase (см. api/sync-lots.js),
// фильтры/сортировка/пагинация выполняются по SQL на ВСЁМ каталоге — в отличие
// от live-запросов к /cars, где API не поддерживает сортировку вовсе.

let dbReadyCache = {value:null, at:0};
async function lotsDbReady(){
  if(Date.now() - dbReadyCache.at < 60e3) return dbReadyCache.value;
  if(!sbUp()) return false; // Supabase в отключке — сразу на живой API
  try{
    const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
    if(!url || !key) throw new Error("no supabase env");
    const controller = new AbortController();
    // Это чтение ОДНОЙ строки по ключу — ему незачем жить на жёстком 1.5с-бюджете
    // circuit-breaker. На слабом compute (nano) весь ответ бывает ~1.7с, из-за чего
    // готовность ложно падала в false. Даём отдельный, более щедрый таймаут.
    const timer = setTimeout(() => controller.abort(), 4000);
    let r;
    try{
      r = await fetch(`${url}/rest/v1/api_sync_state?k=eq.main&select=v`, {
        headers:{apikey:key, authorization:`Bearer ${key}`},
        signal:controller.signal
      });
    }finally{ clearTimeout(timer); }
    const rows = r.ok ? await r.json() : null;
    let value = !!(rows && rows[0] && rows[0].v && rows[0].v.phase === "incr");
    // 27.12.2026: сбой/таймаут чтения одной строки под нагрузкой базы — не «база не готова»: держим последнее известное true (фаза синка не откатывается)
    if(!value && !rows && dbReadyCache.value === true) value = true;
    lotsDbReady.last = {at:new Date().toISOString(), status:r.status, value, phase:rows && rows[0] && rows[0].v && rows[0].v.phase};
    // Отрицательный ответ держим 15с, положительный — 60с: раньше один сбой уводил инстанс в live на минуту.
    dbReadyCache = {value, at:value ? Date.now() : Date.now() - 45e3};
  }catch(e){
    lotsDbReady.last = {at:new Date().toISOString(), err:String(e && e.message || e).slice(0, 80)};
    dbReadyCache = {value:dbReadyCache.value === true, at:Date.now() - 45e3};   // 27.12.2026: см. выше — ошибка чтения не сбрасывает известное true
  }
  return dbReadyCache.value;
}

// Группы повреждений для фильтра: пункт меню = метка, поиск = ИЛИ по подстрокам (ilike *term*) в поле damage лота.
const DAMAGE_GROUPS = [
  {label:"Front End", terms:["front"]},
  {label:"Rear End", terms:["rear"]},
  {label:"Side", terms:["side"]},
  {label:"Minor / Normal Wear", terms:["minor dent", "normal wear", "scratches"]},
  {label:"Water / Flood", terms:["water", "flood"]},
  {label:"Burn / Fire", terms:["burn", "fire"]},
  {label:"Hail / Storm", terms:["hail", "storm"]},
  {label:"Rollover", terms:["rollover", "roll over"]},
  {label:"Undercarriage", terms:["undercarriage", "under carriage"]},
  {label:"Mechanical / Electrical", terms:["mechanical", "mech.", "electrical", "engine", "transmission", "suspension", "steering"]},
  {label:"All Over", terms:["all over"]},
  {label:"Roof / Top", terms:["roof", "top/"]},
  {label:"Frame / Structural", terms:["frame", "structural"]},
  {label:"Stripped", terms:["strip"]},
  {label:"Vandalism / Theft", terms:["vandal", "theft"]},
  {label:"Biohazard", terms:["biohazard", "bio hazard"]},
  {label:"VIN Missing / Replaced", terms:["altered vin", "replaced vin"]},
  {label:"Partial / Rejected Repair", terms:["partial repair", "rejected repair"]},
  {label:"Glass / Windows", terms:["window"]}
];
const DAMAGE_GROUP_BY_LABEL = new Map(DAMAGE_GROUPS.map(g => [g.label.toLowerCase(), g.terms]));

// «Статус продажи» — мультивыбор: no_reserve,timed,on_approval через запятую
function parseSaleList(query){
  return String(query.get("saleStatus") || "").split(",").map(x => x.trim()).filter(x => x === "timed" || x === "no_reserve" || x === "on_approval");
}

function damageTerms(raw){
  const out = [];
  for(const part of String(raw || "").split("|")){
    const label = part.trim().toLowerCase();
    if(DAMAGE_GROUP_BY_LABEL.has(label)){ out.push(...DAMAGE_GROUP_BY_LABEL.get(label)); continue; }
    const t = part.replace(/[(),*%\\]/g, " ").trim();
    if(t) out.push(t);
  }
  return [...new Set(out)].slice(0, 40);
}

function pgEscape(value){
  // Значение для PostgREST-фильтра: убираем спецсимволы синтаксиса запросов.
  return String(value).replace(/[(),*%\\]/g, " ").trim();
}

// Справочник поколений модели (годовые диапазоны) с кэшем на 6ч — для
// year-based фильтра поколения в searchFromDb.
// Своя таблица поколений (классификация DreamBid: коды кузова + годы, см.
// server/gen-table.js). Для моделей из таблицы поколение = ДИАПАЗОН ЛЕТ, а его id —
// синтетический: from*10000 + to (20192025; to=0 — выпускается). Фильтр каталога по
// такому id работает по году лота, а не по generation_id фида (тот пуст/врёт).
const GEN_TABLE = require("../server/gen-table");
const SYN_GEN_MIN = 19000000;
function parseSynGen(id){
  const n = Number(String(id || "").replace(/[^0-9]/g, ""));
  if(!(n >= SYN_GEN_MIN)) return null;
  const from = Math.floor(n / 10000), to = n % 10000;
  return from >= 1900 && from <= 2100 ? {from, to:to || 0} : null;
}
const GEN_NAMES = require("../server/gen-names");
// Название поколения «римский номер (код)»: «VI (F30)», «IV (YD8)». В таблице у записи бывает список кодов через запятую
// («F30, F31, F34») — берём первый; если в коде уже есть номер («Gen VI», «Epsilon (VII)») или это слово (Juniper) — оставляем как есть.
function genLabel(roman, code){
  // как у DreamBid: номер поколения и ВСЕ коды кузова («VI (F30, F31, F34)»), но не больше четырёх
  const parts = String(code || "").split(",").map(x => x.trim()).filter(Boolean);
  const c0 = parts[0] || "";
  if(!c0) return roman || "";
  if(!roman || /^Gen\s+[IVXL]+/i.test(c0) || /\([IVXL]+\)/.test(c0) || /[а-яё]/i.test(c0) || c0.split(/\s+/).length > 2) return c0;
  return `${roman} (${parts.slice(0, 4).join(", ")})`;
}
function tableGens(modelId){
  const id = Number(String(modelId).replace(/[^0-9]/g, ""));
  const t = GEN_TABLE[id];
  const nm = GEN_NAMES[id] || [];
  return t ? t.map(([from, to, c], i) => ({id:from * 10000 + (to || 0), name:genLabel(nm[i] || "", c), code:String(c || "").split(",")[0].trim(), from, to:to || null})) : null;
}
const genRangeCache = new Map();
async function generationsFor(modelId){
  const tg = tableGens(modelId);
  if(tg) return tg;
  const key = String(modelId);
  const now = Date.now();
  const c = genRangeCache.get(key);
  if(c && now - c.at < 6 * 3600e3) return c.items;
  // 26.11.2026 (экономия лимита провайдера: `detail → generations` ~1,4 тыс. за 2 ч): справочник поколений почти не меняется —
  // держим в api_cache 30 суток, а не только в памяти инстанса.
  try{
    const dbg = await getDbCache("gens:" + key.replace(/[^0-9]/g, ""));
    if(dbg && Array.isArray(dbg.items)){ genRangeCache.set(key, {items:dbg.items, at:now}); return dbg.items; }
  }catch(_){}
  try{
    const list = await fetchJson(`${AUCTIONS_API_BASE}/generations/${key.replace(/[^0-9]/g, "")}`);
    const items = (Array.isArray(list?.data) ? list.data : []).map(m => ({
      id:m.id,
      name:/^[IVXL]+$/.test(String(m.name || "").trim()) ? `Gen ${String(m.name).trim()}` : (m.name || ""),   // голый «I» без кода → «Gen I»
      from:m.from_year || m.year_from || m.start_year || null,
      to:m.to_year || m.year_to || m.end_year || null
    }));
    // Справочник API обрывается на ~2022: у самого свежего поколения to=2022 —
    // граница ДАННЫХ, а не конец кузова (Malibu IX «2015-2022» реально 2016–2025).
    // Без этого любой 2023+ авто выпадал из всех диапазонов и получал ложный
    // «новый кузов». Открываем верх у поколения с максимальным from.
    const withFrom = items.filter(x => x.from);
    if(withFrom.length){
      const newest = withFrom.reduce((a, b) => (b.from > a.from ? b : a));
      if(newest.to != null && newest.to >= 2021) newest.to = null;
    }
    genRangeCache.set(key, {items, at:now});
    if(genRangeCache.size > 2000) genRangeCache.clear();
    if(items.length) setDbCache("gens:" + key.replace(/[^0-9]/g, ""), {items}, "gens").catch(() => {});
    return items;
  }catch(e){ return c ? c.items : []; }
}

// РЕАЛЬНЫЕ поколения (кузова) по model_id — справочник auctionsapi часто врёт или
// неполон (Fusion: только «I 2002-2012», нет 2-го кузова; NX «II» помечен 2021-2022,
// хотя AL20 идёт 2022+; Panamera «II» до 2023, хотя 972 — с 2024). Здесь зашиты
// верные границы по рынку US. `to` не указан = поколение действующее (открыто до
// текущего года). Это ПЕРЕКРЫВАЕТ справочник; для не занесённых моделей — фолбэк
// на API + синтетику. Расширяется по мере надобности.
const GEN_OVERRIDES = {
  // Toyota
  872:  [{from:2012, to:2017}, {from:2018, to:2024}, {from:2025}],   // Camry XV50→XV70→XV80
  876:  [{from:2014, to:2019}, {from:2020}],                         // Corolla E170→E210
  906:  [{from:2013, to:2018}, {from:2019, to:2025}, {from:2026}],   // RAV4 XA40→XA50→gen6(2026)
  887:  [{from:2014, to:2019}, {from:2020}],                         // Highlander XU50→XU70
  1307: [{from:2016, to:2023}, {from:2024}],                         // Tacoma N300→N400
  1390: [{from:2014, to:2021}, {from:2022}],                         // Tundra XK50→XK70
  860:  [{from:2010, to:2024}, {from:2025}],                         // 4Runner N280→N300
  902:  [{from:2016, to:2022}, {from:2023}],                         // Prius XW50→XW60
  // Honda
  350:  [{from:2013, to:2017}, {from:2018, to:2022}, {from:2023}],   // Accord 9→10→11
  354:  [{from:2016, to:2021}, {from:2022}],                         // Civic 10→11
  356:  [{from:2017, to:2022}, {from:2023}],                         // CR-V 5→6
  371:  [{from:2016, to:2022}, {from:2023}],                         // Pilot 3→4
  360:  [{from:2016, to:2022}, {from:2023}],                         // HR-V
  // Ford
  1387: [{from:2015, to:2020}, {from:2021}],                         // F-150 13→14
  323:  [{from:2013, to:2019}, {from:2020}],                         // Escape 3→4
  303:  [{from:2011, to:2019}, {from:2020}],                         // Explorer 5→6
  1904: [{from:2006, to:2012}, {from:2013, to:2020}],                // Fusion (снят 2020)
  324:  [{from:2015, to:2023}, {from:2024}],                         // Mustang S550→S650
  1436: [{from:2021}],                                               // Bronco (2021+)
  309:  [{from:2022}],                                               // Maverick (2022+)
  // Chevrolet / GMC
  1078: [{from:2018, to:2024}, {from:2025}],                         // Equinox 3→4
  1349: [{from:2014, to:2018}, {from:2019}],                         // Silverado
  150:  [{from:2015, to:2020}, {from:2021}],                         // Tahoe
  1686: [{from:2018, to:2023}, {from:2024}],                         // Traverse
  1153: [{from:2014, to:2018}, {from:2019}],                         // GMC Sierra
  // Nissan
  658:  [{from:2013, to:2018}, {from:2019}],                         // Altima 5→6
  1364: [{from:2014, to:2020}, {from:2021}],                         // Rogue 2→3
  689:  [{from:2013, to:2019}, {from:2020}],                         // Sentra 7→8
  // Tesla
  2741: [{from:2017, to:2023}, {from:2024}],                         // Model 3 → Highland 2024
  1772: [{from:2012, to:2020}, {from:2021}],                         // Model S refresh 2021
  2497: [{from:2016, to:2021}, {from:2022}],                         // Model X refresh 2022
  // BMW
  93:   [{from:2012, to:2018}, {from:2019}],                         // 3er F30→G20
  94:   [{from:2011, to:2016}, {from:2017, to:2023}, {from:2024}],   // 5er F10→G30→G60
  1895: [{from:2018, to:2024}, {from:2025}],                         // X3 G01→G45
  1665: [{from:2014, to:2018}, {from:2019}],                         // X5 F15→G05
  // Lexus / Mercedes / Porsche / Audi
  2220: [{from:2015, to:2022}, {from:2023}],                         // Lexus NX (по Фёдору с 2023)
  481:  [{from:2016, to:2022}, {from:2023}],                         // Lexus RX 4→5
  476:  [{from:2013, to:2018}, {from:2019}],                         // Lexus ES 6→7
  2426: [{from:2016, to:2022}, {from:2023}],                         // Mercedes GLC
  2396: [{from:2016, to:2019}, {from:2020}],                         // Mercedes GLE W166→W167
  1634: [{from:2010, to:2016}, {from:2017, to:2023}, {from:2024}],   // Porsche Panamera 970→971→972
  762:  [{from:2011, to:2018}, {from:2019}],                         // Porsche Cayenne
  58:   [{from:2009, to:2016}, {from:2017}],                         // Audi A4 B8→B9
  1577: [{from:2009, to:2017}, {from:2018}],                         // Audi Q5
  // Hyundai / Kia
  394:  [{from:2017, to:2020}, {from:2021}],                         // Elantra 6→7
  400:  [{from:2015, to:2019}, {from:2020}],                         // Sonata 7→8
  1034: [{from:2016, to:2021}, {from:2022}],                         // Tucson 3→4
  398:  [{from:2019, to:2023}, {from:2024}],                         // Santa Fe TM→MX5
  449:  [{from:2017, to:2022}, {from:2023}],                         // Sportage 4→5
  448:  [{from:2016, to:2020}, {from:2021}],                         // Sorento 3→4
  2764: [{from:2021}],                                               // Kia K5
  // Jeep / Dodge / Ram
  431:  [{from:2011, to:2021}, {from:2022}],                         // Grand Cherokee WK2→WL
  432:  [{from:2007, to:2017}, {from:2018}],                         // Wrangler JK→JL
  1321: [{from:2017}],                                               // Compass
  1360: [{from:2011, to:2023}, {from:2024}],                         // Dodge Charger
  3181: [{from:2009, to:2018}, {from:2019}],                         // Ram 1500 DS→DT
  // VW / Subaru / Mazda
  1201: [{from:2011, to:2018}, {from:2019}],                         // VW Jetta A6→A7
  1485: [{from:2018}],                                               // VW Tiguan 2nd
  1501: [{from:2015, to:2019}, {from:2020}],                         // Subaru Outback 5→6
  828:  [{from:2014, to:2018}, {from:2019}],                         // Subaru Forester 4→5
  1812: [{from:2013, to:2016}, {from:2017}],                         // Mazda CX-5 1→2
  1036: [{from:2014, to:2018}, {from:2019}],                          // Mazda3 3→4
  // ---- Аудит 14.09.2026: перекрытия/обрыв справочника, US-модельные годы ----
  7: [{from:2001, to:2006}, {from:2007, to:2013}, {from:2014, to:2020}, {from:2022}], // Acura MDX
  12: [{from:2004, to:2008}, {from:2009, to:2014}],                      // Acura TL
  115: [{from:2003, to:2007}, {from:2008, to:2013}, {from:2014, to:2019}], // Cadillac CTS
  118: [{from:2002, to:2006}, {from:2007, to:2014}, {from:2015, to:2020}, {from:2021}], // Cadillac Escalade
  130: [{from:2019}],                                                    // Chevrolet Blazer
  131: [{from:2010, to:2015}, {from:2016, to:2024}],                     // Chevrolet Camaro
  137: [{from:2005, to:2013}, {from:2014, to:2019}, {from:2020}],        // Chevrolet Corvette
  138: [{from:2000, to:2005}, {from:2006, to:2013}, {from:2014, to:2020}], // Chevrolet Impala
  141: [{from:1997, to:2003}, {from:2004, to:2007}, {from:2008, to:2012}, {from:2013, to:2015}, {from:2016, to:2025}], // Chevrolet Malibu
  149: [{from:2000, to:2006}, {from:2007, to:2014}, {from:2015, to:2020}, {from:2021}], // Chevrolet Suburban
  152: [{from:2002, to:2009}, {from:2021}],                              // Chevrolet TrailBlazer
  163: [{from:2004, to:2008}, {from:2017}],                              // Chrysler Pacifica
  168: [{from:2001, to:2007}, {from:2008, to:2016}],                     // Chrysler Town & Country
  241: [{from:2001, to:2007}, {from:2008, to:2020}],                     // Dodge Caravan
  243: [{from:2004, to:2009}, {from:2011}],                              // Dodge Durango
  302: [{from:2003, to:2006}, {from:2007, to:2017}, {from:2018}],        // Ford Expedition
  304: [{from:2011, to:2019}],                                           // Ford Fiesta
  305: [{from:2000, to:2007}, {from:2008, to:2011}, {from:2012, to:2018}], // Ford Focus
  322: [{from:1992, to:2014}],                                           // Ford Econoline
  325: [{from:2000, to:2007}, {from:2008, to:2009}, {from:2010, to:2019}], // Ford Taurus
  338: [{from:2000, to:2006}, {from:2007, to:2014}, {from:2015, to:2020}, {from:2021}], // GMC Yukon
  359: [{from:2007, to:2008}, {from:2009, to:2014}, {from:2015, to:2020}], // Honda Fit
  388: [{from:2006, to:2011}, {from:2012, to:2017}, {from:2018, to:2022}], // Hyundai Accent
  429: [{from:2002, to:2007}, {from:2008, to:2013}, {from:2014, to:2023}], // Jeep Cherokee
  445: [{from:2006, to:2011}, {from:2012, to:2017}, {from:2018, to:2023}], // Kia Rio
  478: [{from:2001, to:2005}, {from:2006, to:2013}, {from:2014}],        // Lexus IS
  570: [{from:2001, to:2007}, {from:2008, to:2014}, {from:2015, to:2021}, {from:2022}], // Mercedes C
  573: [{from:2003, to:2009}, {from:2010, to:2016}, {from:2017, to:2023}, {from:2024}], // Mercedes E
  617: [{from:2014}],                                                    // Mitsubishi Mirage
  618: [{from:2007, to:2013}, {from:2014, to:2021}, {from:2022}],        // Mitsubishi Outlander
  677: [{from:2003, to:2007}, {from:2009, to:2014}, {from:2015, to:2024}], // Nissan Murano
  678: [{from:2005, to:2012}, {from:2013, to:2020}, {from:2022}],        // Nissan Pathfinder
  829: [{from:2008, to:2011}, {from:2012, to:2016}, {from:2017, to:2023}, {from:2024}], // Subaru Impreza
  831: [{from:2005, to:2009}, {from:2010, to:2014}, {from:2015, to:2019}, {from:2020}], // Subaru Legacy
  864: [{from:2005, to:2012}, {from:2013, to:2018}, {from:2019, to:2022}], // Toyota Avalon
  910: [{from:2004, to:2010}, {from:2011, to:2020}, {from:2021}],        // Toyota Sienna
  919: [{from:2007, to:2011}, {from:2012, to:2019}, {from:2020}],        // Toyota Yaris
  976: [{from:2006, to:2010}, {from:2012, to:2019}, {from:2020, to:2022}], // VW Passat
  1002: [{from:2003, to:2014}, {from:2016}],                             // Volvo XC90
  1016: [{from:2002, to:2008}, {from:2009, to:2018}, {from:2019}],       // Ram 1500
  1020: [{from:2004, to:2008}, {from:2009, to:2014}, {from:2016, to:2023}], // Nissan Maxima
  1039: [{from:2004, to:2009}, {from:2010, to:2016}],                    // Cadillac SRX
  1073: [{from:2005, to:2009}, {from:2010, to:2016}, {from:2017, to:2019}], // Buick LaCrosse
  1092: [{from:2007, to:2015}, {from:2017}],                             // Audi Q7
  1097: [{from:2005, to:2021}, {from:2022}],                             // Nissan Frontier
  1123: [{from:2013, to:2015}, {from:2016, to:2022}],                    // Chevrolet Spark
  1151: [{from:1998, to:2011}, {from:2019, to:2023}, {from:2024}],       // Ford Ranger
  1161: [{from:2004, to:2015}, {from:2017, to:2024}],                    // Nissan Titan
  1189: [{from:2003, to:2008}, {from:2009, to:2013}, {from:2014, to:2021}], // Mazda6
  1311: [{from:2007, to:2012}, {from:2013, to:2018}, {from:2019}],       // Acura RDX
  1365: [{from:2007, to:2015}, {from:2016, to:2023}],                    // Mazda CX-9
  1385: [{from:2011, to:2015}, {from:2016, to:2020}],                    // Kia Optima
  1427: [{from:2004, to:2012}, {from:2015, to:2022}, {from:2023}],       // Chevrolet Colorado
  1449: [{from:2007, to:2011}, {from:2012, to:2019}, {from:2020}],       // Nissan Versa
  1464: [{from:2007, to:2012}, {from:2013, to:2020}],                    // Lincoln MKZ
  1471: [{from:2007, to:2016}, {from:2017, to:2023}, {from:2024}],       // GMC Acadia
  1483: [{from:2007, to:2014}, {from:2015, to:2024}],                    // Ford Edge
  1506: [{from:2008, to:2017}, {from:2018, to:2024}, {from:2025}],       // Buick Enclave
  1517: [{from:2008, to:2023}],                                          // Dodge Challenger
  1574: [{from:2009, to:2020}],                                          // Dodge Journey
  1600: [{from:2011, to:2015}, {from:2016, to:2019}],                    // Chevrolet Cruze
  1608: [{from:2010, to:2013}, {from:2014, to:2019}, {from:2020}],       // Kia Soul
  1675: [{from:2010, to:2017}, {from:2018}],                             // GMC Terrain
  1804: [{from:2003, to:2006}, {from:2007, to:2013}],                    // Infiniti G
  1808: [{from:2012, to:2020}],                                          // Chevrolet Sonic
  1884: [{from:2013, to:2017}, {from:2018, to:2023}, {from:2024}],       // Subaru Crosstrek
  1894: [{from:2013, to:2015}, {from:2016, to:2022}, {from:2023}],       // BMW X1
  1945: [{from:2003}],                                                   // Chevrolet Express
  1959: [{from:2011, to:2014}, {from:2015, to:2017}],                    // Chrysler 200
  1967: [{from:1999, to:2004}, {from:2005, to:2010}, {from:2011, to:2017}, {from:2018}], // Honda Odyssey
  2070: [{from:2014, to:2020}, {from:2021}],                             // BMW 4er
  2124: [{from:2014}],                                                   // Infiniti Q50
  2127: [{from:2013, to:2020}, {from:2022}],                             // Infiniti QX60
  2156: [{from:2018, to:2022}],                                          // Ford EcoSport
  2218: [{from:2013, to:2022}],                                          // Buick Encore
  2228: [{from:2015, to:2020}, {from:2021}],                             // Acura TLX
  2231: [{from:2015}],                                                   // Jeep Renegade
  2723: [{from:2018, to:2023}, {from:2024}],                             // Hyundai Kona
  2763: [{from:2010, to:2013}, {from:2014, to:2018}, {from:2019, to:2024}], // Kia Forte
  3220: [{from:2015}],                                                   // Ford Transit
  // ---- Аудит 14.09.2026, часть 2: остальные модели (<1000 лотов) ----
  6: [{from:1994, to:2001}, {from:2023}],                                // Acura Integra
  13: [{from:2004, to:2008}, {from:2009, to:2014}],                      // Acura TSX
  29: [{from:2017}],                                                     // Alfa Romeo Giulia
  57: [{from:2006, to:2013}, {from:2015, to:2020}, {from:2022}],         // Audi A3
  60: [{from:1998, to:2004}, {from:2005, to:2011}, {from:2012, to:2018}, {from:2019}], // Audi A6
  61: [{from:1997, to:2003}, {from:2004, to:2010}, {from:2011, to:2018}, {from:2019}], // Audi A8
  71: [{from:2000, to:2002}, {from:2004, to:2008}, {from:2010, to:2016}, {from:2018}], // Audi S4
  95: [{from:2004, to:2010}, {from:2012, to:2018}],                      // BMW 6er
  96: [{from:2002, to:2008}, {from:2009, to:2015}, {from:2016, to:2022}, {from:2023}], // BMW 7er
  103: [{from:1997, to:2005}],                                           // Buick Century
  105: [{from:1992, to:1999}, {from:2000, to:2005}],                     // Buick LeSabre
  108: [{from:2011, to:2017}, {from:2018, to:2020}],                     // Buick Regal
  116: [{from:1994, to:1999}, {from:2000, to:2005}],                     // Cadillac DeVille
  147: [{from:1994, to:2004}],                                           // Chevrolet S-10
  166: [{from:2001, to:2006}, {from:2007, to:2010}],                     // Chrysler Sebring
  171: [{from:2020}],                                                    // Chrysler Voyager (US 2020+)
  240: [{from:2008, to:2014}],                                           // Dodge Avenger
  242: [{from:1997, to:2004}, {from:2005, to:2011}],                     // Dodge Dakota
  273: [{from:2012, to:2019}],                                           // Fiat 500
  320: [{from:1992, to:1997}, {from:1998, to:2011}],                     // Ford Crown Victoria
  334: [{from:1998, to:2001}, {from:2002, to:2009}],                     // GMC Envoy
  361: [{from:2000, to:2006}, {from:2010, to:2014}, {from:2019, to:2022}], // Honda Insight
  370: [{from:1994, to:1997}, {from:1998, to:2002}, {from:2019}],        // Honda Passport
  407: [{from:2003, to:2008}, {from:2009, to:2013}],                     // Infiniti FX
  427: [{from:2004, to:2009}, {from:2011, to:2019}],                     // Jaguar XJ
  435: [{from:2022}],                                                    // Kia Carnival (US 2022+)
  472: [{from:2005, to:2009}, {from:2010, to:2016}, {from:2017}],        // LR Discovery
  474: [{from:2003, to:2012}, {from:2013, to:2021}, {from:2022}],        // Range Rover
  475: [{from:2006, to:2013}, {from:2014, to:2022}, {from:2023}],        // Range Rover Sport
  477: [{from:2003, to:2009}, {from:2010, to:2023}, {from:2024}],        // Lexus GX
  479: [{from:2001, to:2006}, {from:2007, to:2017}, {from:2018}],        // Lexus LS
  483: [{from:2003, to:2005}, {from:2020}],                              // Lincoln Aviator
  484: [{from:2003, to:2006}, {from:2007, to:2017}, {from:2018}],        // Lincoln Navigator
  485: [{from:1998, to:2011}],                                           // Lincoln Town Car
  520: [{from:2014}],                                                    // Maserati Ghibli
  548: [{from:2011, to:2014}],                                           // Mazda2
  552: [{from:1999, to:2005}, {from:2006, to:2015}, {from:2016}],        // Mazda MX-5
  569: [{from:2019, to:2022}],                                           // Mercedes A (US)
  572: [{from:1998, to:2002}, {from:2003, to:2009}],                     // Mercedes CLK
  575: [{from:1998, to:2005}, {from:2006, to:2011}, {from:2012, to:2015}], // Mercedes ML
  576: [{from:1992, to:1999}, {from:2000, to:2006}, {from:2007, to:2013}, {from:2014, to:2020}, {from:2021}], // Mercedes S
  577: [{from:1998, to:2004}, {from:2005, to:2011}, {from:2012, to:2016}], // Mercedes SLK
  608: [{from:1995, to:1999}, {from:2000, to:2005}, {from:2006, to:2012}], // Mitsubishi Eclipse
  685: [{from:2004, to:2009}, {from:2011, to:2017}],                     // Nissan Quest
  752: [{from:1997, to:2003}, {from:2004, to:2008}],                     // Pontiac Grand Prix
  756: [{from:2003, to:2008}, {from:2009, to:2010}],                     // Pontiac Vibe
  757: [{from:1999, to:2004}, {from:2005, to:2011}, {from:2012, to:2019}, {from:2020}], // Porsche 911
  805: [{from:2002, to:2007}, {from:2008, to:2010}],                     // Saturn VUE
  890: [{from:1998, to:2007}, {from:2008, to:2021}, {from:2024}],        // Toyota Land Cruiser
  908: [{from:2001, to:2007}, {from:2008, to:2022}, {from:2023}],        // Toyota Sequoia
  970: [{from:2006, to:2009}, {from:2010, to:2014}, {from:2015, to:2021}, {from:2022}], // VW Golf
  975: [{from:1998, to:2010}, {from:2012, to:2019}],                     // VW Beetle
  983: [{from:2004, to:2010}, {from:2011, to:2017}],                     // VW Touareg
  996: [{from:2001, to:2009}, {from:2011, to:2018}, {from:2019}],        // Volvo S60
  1037: [{from:2001, to:2007}, {from:2008, to:2016}],                    // Volvo XC70
  1040: [{from:2004, to:2011}],                                          // Chevrolet Aveo
  1045: [{from:2003, to:2011}],                                          // Honda Element
  1047: [{from:2002, to:2005}, {from:2006, to:2014}, {from:2015, to:2021}], // Kia Sedona
  1052: [{from:2006, to:2011}, {from:2012, to:2018}, {from:2019}],       // Mercedes CLS
  1065: [{from:2004, to:2006}, {from:2008, to:2015}],                    // Scion xB
  1066: [{from:2005, to:2010}, {from:2011, to:2016}],                    // Scion tC
  1075: [{from:2005, to:2010}],                                          // Chevrolet Cobalt
  1098: [{from:2007, to:2012}],                                          // Mazda CX-7
  1099: [{from:2007, to:2012}, {from:2013, to:2016}],                    // Mercedes GL
  1103: [{from:2012, to:2015}],                                          // Chevrolet Captiva Sport
  1129: [{from:2005, to:2010}, {from:2011, to:2023}],                    // Chrysler 300
  1171: [{from:1998, to:2005}, {from:2006, to:2011}, {from:2013, to:2020}], // Lexus GS
  1192: [{from:2002, to:2007}, {from:2008, to:2017}],                    // Mitsubishi Lancer
  1205: [{from:1998, to:2002}, {from:2003, to:2011}],                    // Mercury Grand Marquis
  1225: [{from:2004, to:2015}, {from:2017}],                             // Nissan Armada
  1298: [{from:2003, to:2008}, {from:2009, to:2013}],                    // Toyota Matrix
  1320: [{from:2006, to:2010}, {from:2012, to:2015}],                    // Mazda5
  1327: [{from:2000, to:2004}, {from:2005, to:2009}],                    // Kia Spectra
  1346: [{from:2006, to:2014}, {from:2017}],                             // Honda Ridgeline
  1355: [{from:2017, to:2022}],                                          // Nissan Rogue Sport (Qashqai)
  1363: [{from:2007, to:2010}, {from:2011, to:2015}, {from:2016, to:2018}], // Lincoln MKX
  1381: [{from:2002, to:2006}, {from:2007, to:2013}],                    // Chevrolet Avalanche
  1388: [{from:2002, to:2007}, {from:2008, to:2012}],                    // Jeep Liberty
  1461: [{from:2008, to:2016}, {from:2017}],                             // Audi A5
  1492: [{from:2013, to:2018}],                                          // Ford C-MAX
  1502: [{from:2009, to:2015}, {from:2016}],                             // Jaguar XF
  1510: [{from:2009, to:2014}, {from:2015, to:2016}],                    // Hyundai Genesis
  1535: [{from:2011, to:2016}, {from:2017, to:2024}, {from:2025}],       // MINI Countryman
  1599: [{from:2010, to:2017}, {from:2018}],                             // Volvo XC60
  1627: [{from:2001, to:2005}, {from:2007, to:2010}],                    // Ford Sport Trac
  1644: [{from:2011, to:2017}, {from:2018}],                             // Nissan Leaf
  1655: [{from:1984, to:1991}, {from:2022}],                             // Jeep Grand Wagoneer
  1671: [{from:2003, to:2012}, {from:2013, to:2020}, {from:2022}],       // Mercedes SL
  1715: [{from:2012, to:2018}, {from:2019}],                             // Audi A7
  1718: [{from:2011, to:2017}],                                          // Nissan Juke
  1725: [{from:2003, to:2005}, {from:2006, to:2010}, {from:2011, to:2013}], // Infiniti M
  1740: [{from:2011, to:2017}],                                          // Lexus CT
  1785: [{from:2012, to:2017}, {from:2019, to:2022}],                    // Hyundai Veloster
  1788: [{from:2015, to:2018}, {from:2019}],                             // Audi Q3
  1792: [{from:2012, to:2019}, {from:2020}],                             // Range Rover Evoque
  1794: [{from:2011, to:2015}, {from:2016, to:2019}],                    // Chevrolet Volt
  1797: [{from:2014, to:2016}, {from:2017, to:2019}],                    // Kia Cadenza
  1807: [{from:2004, to:2010}, {from:2011, to:2013}],                    // Infiniti QX56
  1825: [{from:2008, to:2017}, {from:2018}],                             // Audi S5
  1829: [{from:2013, to:2022}],                                          // Acura ILX
  1896: [{from:2008, to:2014}, {from:2015, to:2019}, {from:2020}],       // BMW X6
  1908: [{from:2020}],                                                   // LR Defender
  1926: [{from:2014, to:2019}, {from:2020}],                             // Mercedes CLA
  1936: [{from:2013, to:2020}, {from:2022}],                             // Subaru BRZ
  1949: [{from:2004, to:2012}, {from:2015, to:2022}, {from:2023}],       // GMC Canyon
  2071: [{from:2013, to:2016}],                                          // Dodge Dart
  2094: [{from:2015, to:2020}, {from:2021}],                             // Mercedes GLA
  2119: [{from:2014, to:2017}, {from:2018}],                             // Audi SQ5
  2125: [{from:2014, to:2017}, {from:2019}],                             // Infiniti QX50
  2126: [{from:2014, to:2016}, {from:2017, to:2022}],                    // Infiniti Q60
  2128: [{from:2014, to:2024}, {from:2025}],                             // Infiniti QX80
  2135: [{from:2014, to:2021}, {from:2022}],                             // BMW 2er
  2137: [{from:2015}],                                                   // Lexus RC
  2139: [{from:2015}],                                                   // Porsche Macan
  2177: [{from:2015, to:2018}, {from:2019}],                             // BMW X4
  2185: [{from:2015, to:2019}],                                          // Lincoln MKC
  2197: [{from:2015, to:2021}, {from:2022}],                             // Subaru WRX
  2246: [{from:2015}],                                                   // LR Discovery Sport
  2266: [{from:1999, to:2003}, {from:2004, to:2008}],                    // Toyota Solara
  2272: [{from:2008, to:2013}, {from:2015, to:2018}, {from:2021}],       // BMW M3
  2273: [{from:2015, to:2020}, {from:2021}],                             // BMW M4
  2274: [{from:2000, to:2003}, {from:2006, to:2010}, {from:2013, to:2016}, {from:2018}], // BMW M5
  2281: [{from:2008, to:2014}, {from:2015, to:2021}, {from:2022}],       // Mercedes C AMG
  2322: [{from:2006, to:2009}, {from:2010, to:2014}, {from:2015, to:2021}, {from:2022}], // VW Golf GTI
  2412: [{from:2012, to:2017}],                                          // Buick Verano
  2491: [{from:2017}],                                                   // Jaguar F-Pace
  2507: [{from:2017, to:2019}, {from:2020}],                             // Mercedes GLS
  2517: [{from:2017}],                                                   // Cadillac XT5
  2551: [{from:2017, to:2023}],                                          // Chevrolet Bolt
  2669: [{from:2017, to:2020}, {from:2021}],                             // Genesis G80
  2775: [{from:2018}],                                                   // Mitsubishi Eclipse Cross
  2893: [{from:2019}],                                                   // Subaru Ascent
  2898: [{from:2006, to:2011}, {from:2012, to:2017}],                    // Hyundai Azera
};
// Возвращает диапазон лет поколения оцениваемого лота [genFrom..genTo]. Приоритет:
// 1) зашитые overrides, 2) справочник API, 3) синтетика (год за верхом → новый кузов).
async function resolveGenRange(modelId, yearQ, genIdQ){
  const cur = new Date().getFullYear() + 1;
  const ov = tableGens(modelId) || GEN_OVERRIDES[Number(String(modelId).replace(/[^0-9]/g, ""))];
  if(ov && ov.length && yearQ){
    const cont = ov.filter(g => yearQ >= g.from && yearQ <= (g.to || cur));
    if(cont.length){ const g = cont.reduce((a, b) => (b.from > a.from ? b : a)); return {genFrom:g.from, genTo:g.to || cur}; }
    const newest = ov.reduce((a, b) => (b.from > a.from ? b : a));
    if(yearQ > (newest.to || newest.from)) return {genFrom:newest.from, genTo:newest.to || cur};
    // Год в «дыре» между поколениями (A8 2018: D4 до 2017, D5 с 2019) → ближайшее по
    // годам, при равенстве — более раннее (переходный год обычно ещё старый кузов).
    const dist = g => (yearQ < g.from ? g.from - yearQ : yearQ - (g.to || cur));
    const near = ov.slice().sort((a, b) => dist(a) - dist(b) || a.from - b.from)[0];
    return {genFrom:near.from, genTo:near.to || cur};
  }
  try{
    const gens = await generationsFor(modelId);
    const withFrom = (gens || []).filter(x => x.from);
    if(withFrom.length){
      const newest = withFrom.reduce((a, b) => (b.from > a.from ? b : a));
      let g = genIdQ ? withFrom.find(x => String(x.id) === String(genIdQ)) : null;
      if(!g && yearQ){
        const c = withFrom.filter(x => yearQ >= x.from && yearQ <= (x.to || cur));
        if(c.length) g = c.reduce((a, b) => (b.from > a.from ? b : a));
      }
      if(g && g.from) return {genFrom:g.from, genTo:g.to || cur};
      if(yearQ && yearQ > (newest.to || newest.from)) return {genFrom:(newest.to || newest.from) + 1, genTo:cur};
    }
  }catch(e){ /* справочник недоступен — без поколения */ }
  return {genFrom:0, genTo:0};
}
// Кладём в лот диапазон лет ЕГО поколения (кузова) — для фильтра «похожих» того же
// поколения на клиенте. Работает для ВСЕХ моделей: overrides → справочник → синтетика.
// 12.11.2026 (Федор, Mercedes GLE Copart 72493526: у DreamBid «торги 12.11 20:00, ставка $18 200», у нас «дата не назначена»):
// фид для такого лота отдаёт линию и номер заезда (`line` = «D/4066»), но sale_date/bid/status — null (проверено по /search-lot и /search-vin: sale_date null,
// prices []) — это пробел в данных провайдера, наш разбор ни при чём. Все лоты одной линии филиала торгуются в ОДНУ сессию, поэтому дату берём у соседей по линии
// из нашей базы (`api_lots.lane` = «филиал|линия», ≥3 лота с одной ближайшей датой в окне −2…+48 ч). Только для показа (в базу НЕ пишем), с пометкой
// `auctionDateInferred` — на странице подпись «по расписанию линии». Когда фид отдаст настоящую дату, она сразу заменит эту.
const laneDateCache = new Map();
// У одной линии филиала за день бывает НЕСКОЛЬКО сессий (Dallas South, линия D, 12.11: 17:00 UTC — 24 лота, заезды 4031–4302, и 18:00 UTC — 3 лота, заезды 4025–4144),
// номера заездов сессий перекрываются, поэтому одну дату выбрать нельзя. Берём сессии (≥3 лота на дате), в диапазон заездов которых попадает номер нашего лота;
// одна — берём её; несколько — отдаём окно «от самой ранней до самой поздней» (клиент покажет «19:00–20:00»).
async function laneSaleDate(laneKey, runNo){
  if(!laneKey || !/^[0-9]+\|[A-Z0-9]+$/.test(laneKey)) return null;
  let sessions;
  const hit = laneDateCache.get(laneKey);
  if(hit && Date.now() - hit.at < 5 * 60e3) sessions = hit.v;
  else{
    sessions = [];
    try{
      const from = new Date(Date.now() - 2 * 3600e3).toISOString();
      const to = new Date(Date.now() + 48 * 3600e3).toISOString();
      const rows = await syncSbFetch(`/api_lots?lane=eq.${encodeURIComponent(laneKey)}&archived=eq.false&sale_date=gte.${encodeURIComponent(from)}&sale_date=lte.${encodeURIComponent(to)}&select=sale_date,run_no&limit=400`);
      const by = new Map();
      for(const r of (rows || [])){
        const t = Date.parse(r.sale_date || ""); if(!Number.isFinite(t)) continue;
        const g = by.get(t) || {t, n:0, min:Infinity, max:-Infinity};
        g.n++; const rn = Number(r.run_no) || 0; if(rn > 0){ g.min = Math.min(g.min, rn); g.max = Math.max(g.max, rn); }
        by.set(t, g);
      }
      sessions = [...by.values()].filter(g => g.n >= 3).sort((a, b) => a.t - b.t);
    }catch(e){ sessions = []; }
    laneDateCache.set(laneKey, {v:sessions, at:Date.now()});
    if(laneDateCache.size > 500) laneDateCache.delete(laneDateCache.keys().next().value);
  }
  if(!sessions.length) return null;
  const rn = Number(runNo) || 0;
  // Номер заезда известен — оставляем только сессии, в диапазон которых он попадает (с запасом 10); не попал ни в одну — не гадаем
  const fit = rn > 0 ? sessions.filter(g => g.min !== Infinity && rn >= g.min - 10 && rn <= g.max + 10) : sessions;
  if(!fit.length) return null;
  const at = new Date(fit[0].t).toISOString();
  const last = fit[fit.length - 1];
  return {at, to:last.t !== fit[0].t ? new Date(last.t).toISOString() : ""};
}
async function inferLaneDate(lot){
  if(!lot || lot.auctionDate || !lot.laneKey || Number(lot.statusId) === 6 || /sold/i.test(String(lot.lotStatus || ""))) return null;
  return laneSaleDate(lot.laneKey, lot.runNo);
}

async function attachGenRange(lot){
  try{
    if(lot && lot.modelId && lot.year){
      const yr = Number(lot.year) || 0;
      const cur = new Date().getFullYear() + 1;
      const gr = await resolveGenRange(lot.modelId, yr, lot.generationId || "");
      if(gr && gr.genFrom){ lot.genFrom = gr.genFrom; lot.genTo = gr.genTo; }
      // Модель в нашей таблице → крошка как у DreamBid: код кузова + годы.
      const tg = tableGens(lot.modelId);
      if(tg){
        const g = lot.genFrom ? tg.find(x => x.from === lot.genFrom) : null;
        if(g){ lot.generationId = g.id; lot.generationName = (g.name ? g.name + " · " : "") + g.from + "–" + (g.to || ""); }
        else { lot.generationId = null; lot.generationName = ""; }
        return lot;
      }
      // Поколение в крошках/фильтре — ПО ГОДУ, а не по generation_id фида: фид
      // относит 2018 BMW 330e к «VII (G2x)», хотя это F30; годы в справочнике API
      // перекрываются (F3x 2011–2020, G2x 2018–2022 — мировые, не US). Берём запись
      // справочника с максимальным from ≤ нашего genFrom (допуск 1 год), в имя
      // добавляем US-годы. Нет совпадения и фид начинается позже года лота → не
      // показываем ложное поколение вовсе.
      const gens = (await generationsFor(lot.modelId)).filter(g => g && g.from && g.name);
      let pick = null;
      if(lot.genFrom){
        // Ближайшее по началу поколение (±3 года), при равенстве — более раннее.
        // Правило «max from ≤ genFrom+1» давало Forte 2020 → «II» (III в справочнике
        // с 2021) и X1 2023 → «F48» (U11 нет вовсе). Нет записи в пределах ±3 →
        // крошку поколения не показываем: честнее, чем чужой код кузова.
        const c = gens.map(g => ({g, d:Math.abs(g.from - lot.genFrom)})).filter(x => x.d <= 3)
          .sort((a, b) => a.d - b.d || a.g.from - b.g.from);
        if(c.length) pick = c[0].g;
        else { lot.generationId = null; lot.generationName = ""; }
      }
      // Запасной подбор «по вхождению года» — только если у лота НЕТ нашего
      // диапазона (модель не в overrides и справочник не дал границ). Иначе после
      // открытого верха свежего поколения F48 «2015–∞» ловил X1 2023 (это U11).
      if(!pick && yr && !lot.genFrom){
        const c = gens.filter(g => yr >= g.from && yr <= (g.to || cur));
        if(c.length) pick = c.reduce((a, b) => (b.from > a.from ? b : a));
      }
      if(pick){
        const to = lot.genTo && lot.genTo < cur ? String(lot.genTo) : "";
        lot.generationId = pick.id;
        // Римский номер и код кузова, как в справочнике («VII (G20/G21)»). Плюс US-годы.
        const code = String(pick.name).trim();
        lot.generationName = lot.genFrom ? `${code} · ${lot.genFrom}–${to}` : code;
      }else if(lot.generationId){
        const feed = gens.find(g => String(g.id) === String(lot.generationId));
        if(feed && yr && feed.from > yr){ lot.generationId = null; lot.generationName = ""; }
      }
    }
  }catch(e){ /* без поколения — клиент откатится на год */ }
  return lot;
}

// payload в базе нормализован на момент синка — в старых записях finalBid мог быть «додуман» из
// непроданного раунда. Финал оставляем только у лотов со статусом продажи.
function sanitizeStoredLot(l){
  if(l && (l.spinFrames || l.imagesDl || l.interiorUrl)) l = slimPayload(l);
  // Служебный код «Ao» вместо повреждения (Федор 07.11.2026) — убираем и из уже сохранённых строк.
  if(l && /(^|\/\s*)ao(\s*\/|$)/i.test(String(l.damage || "")) || (l && (/^ao$/i.test(String(l.primaryDamage || "").trim()) || /^ao$/i.test(String(l.secondaryDamage || "").trim())))){
    const noAo = v => /^ao$/i.test(String(v || "").trim()) ? "" : v;
    l = {...l, primaryDamage:noAo(l.primaryDamage), secondaryDamage:noAo(l.secondaryDamage),
         damage:String(l.damage || "").split(/\s+\/\s+/).filter(x => x && !/^ao$/i.test(x.trim())).join(" / ")};
  }
  // Переиспользованный номер лота IAAI (30.11.2026, 40096913): в строке базы марка/модель и продажа — от старой машины (см. staleSale в normalizeLot).
  if(l && l.title && l.make && titleMakeMismatch(l.title, l.make)){
    let fx = null; try{ fx = deriveMakeModel(l.title, l.year); }catch(_){ fx = null; }
    if(fx && fx.make && !titleMakeMismatch(l.title, fx.make)){
      const rest = String(l.title).replace(new RegExp(`^\\s*${Number(l.year) || 0}\\s+`), "").slice(fx.make.length).trim();
      l = {...l, make:fx.make, model:fx.model || rest, makeId:fx.makeId, modelId:fx.modelId, generationId:null, engineId:null};
      const sdT = Date.parse(l.auctionDate || ""), fb = Number(l.finalBid) || 0, acv = Number(l.estimatedRetailValue) || 0;
      if((l.statusId === 6 || /^sold$/i.test(String(l.lotStatus || ""))) && Number.isFinite(sdT) && sdT < Date.now() - 14 * 864e5 && acv > 5000 && fb > 0 && fb < acv * 0.04){
        l = {...l, statusId:3, lotStatus:"sale", statusName:"sale", finalBid:0, currentBid:0, auctionDate:"", priceHistory:[], saleStale:new Date(sdT).toISOString()};
      }
    }
  }
  // строка помечена проданной, но финала нет → это непроданный раунд, лот жив
  if(l && l.statusId === 6 && !(Number(l.finalBid) > 0)) l = {...l, statusId:3, lotStatus:"sale", statusName:"sale"};
  const ts = l && l.auctionDate ? Date.parse(l.auctionDate) : NaN;
  if(l && Number.isFinite(ts) && ts > Date.now() && (l.statusId === 6 || l.statusId === 8 || /^sold$/i.test(String(l.lotStatus || "")))){
    l = {...l, currentBid:Math.max(Number(l.currentBid) || 0, Number(l.finalBid) || 0), finalBid:0, lotStatus:"sale", statusName:"On sale", statusId:3};
  }
  if(l && Number(l.finalBid) > 0){
    const st = String(l.statusName || l.lotStatus || "");
    const sold = l.statusId === 6 || l.statusId === 4 || (/sold|approval/i.test(st) && !/not_sold/i.test(st));
    if(!sold) return {...l, finalBid:0};
  }
  return l;
}
const undatedCountCache = new Map();

// Счётчик вкладки БЕЗ фильтров — один на вкладку+площадку, не зависит от сортировки (кэш 10 мин).
// Раньше total = оценка планировщика по конкретному запросу: у сортировок разные предикаты
// («year.not.is.null», хвост без даты…) → «Все» показывало 526k / 164k / 483k при смене сортировки.
const tabTotalCache = new Map();
// Последнее УДАЧНОЕ значение по ключу: при таймауте запроса к базе отдаём его, а не 0/половину (Федор 06.11.2026: «Текущие аукционы 0»).
const tabTotalLast = new Map();
// Снимок счётчиков, который раз в 10 мин без спешки считает cron (action=countrefresh, alert_meta k=count_v1).
// Сайт берёт числа из него и не гоняет по десятку запросов к базе на каждый визит: вечером под нагрузкой они не успевали за 4 с.
let countSnap = null, countSnapBusy = null;
async function readCountSnapRow(){
  try{
    const rows = await Promise.race([syncSbFetch(`/alert_meta?k=eq.count_v1&select=v,updated_at`), new Promise(res => setTimeout(() => res(null), 3000))]);
    const row = Array.isArray(rows) && rows[0];
    return row && row.v && row.v.keys ? {keys:row.v.keys, payload:row.v.payload || null, arch:row.v.arch || null, at:Date.parse(row.updated_at) || 0} : null;
  }catch(_){ return null; }
}
async function loadCountSnap(){
  if(countSnap && Date.now() - countSnap.readAt < 5 * 60e3) return countSnap;
  if(!countSnapBusy) countSnapBusy = readCountSnapRow().then(r => {
    countSnap = r ? {...r, readAt:Date.now()} : (countSnap ? {...countSnap, readAt:Date.now() - 4 * 60e3} : {keys:{}, at:0, readAt:Date.now() - 4 * 60e3});
    return countSnap;
  }).finally(() => { countSnapBusy = null; });
  return countSnapBusy;
}
const COUNT_SNAP_MAX_AGE = 3 * 3600e3;
// Точное число продаж архива за период из снимка (куски по дням считает cron `countrefresh`): оценка планировщика по фильтру «период»
// занижала в 6–8 раз (за неделю показывало 10 тыс. вместо ~100 тыс.). Только полностью посчитанные дневные куски (последние 90 дней);
// иначе null — работает прежний счёт. from — включительно (YYYY-MM-DD, UTC), to — исключая; auction: all|copart|iaai.
async function archRangeTotal(auction, from, to){
  try{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) return null;
    const snap = await loadCountSnap(); const days = snap && snap.arch && snap.arch.days;
    if(!days || Date.now() - snap.at > COUNT_SNAP_MAX_AGE) return null;
    const D = 864e5, f = Date.parse(from + "T00:00:00Z"), t = Date.parse(to + "T00:00:00Z");
    if(!(t > f) || (t - f) / D > 120) return null;
    const iso = ms => new Date(ms).toISOString().slice(0, 10);
    const today = Date.parse(iso(Date.now()) + "T00:00:00Z");
    let sum = 0;
    for(let x = f; x < t; x += D){
      if(x > today) break;   // будущие дни — продаж нет
      const v = days[iso(x) + "_" + iso(x + D)];
      if(!v || (auction !== "all" && v.c == null)) return null;
      sum += auction === "copart" ? v.c : auction === "iaai" ? Math.max(0, v.n - v.c) : v.n;
    }
    return sum;
  }catch(_){ return null; }
}
async function tabTotal(tab, auction, vtype, opts = {}){
  // auction приходит из публичного query: только copart|iaai, иначе «все» (иначе `&`/`=` дописывали произвольные параметры в запрос к PostgREST)
  auction = /^(copart|iaai)$/i.test(String(auction || "")) ? String(auction).toLowerCase() : "all";
  const ck = `${tab}|${auction || "all"}${vtype ? "|t" + vtype : ""}`;
  if(!opts.fresh){
    const c = tabTotalCache.get(ck);
    if(c && Date.now() - c.at < 10 * 60e3) return c.n;
    const snap = await loadCountSnap().catch(() => null);
    const sn = snap && Date.now() - snap.at < COUNT_SNAP_MAX_AGE ? Number(snap.keys[ck]) || 0 : 0;
    if(sn > 0){ tabTotalCache.set(ck, {n:sn, at:Date.now()}); return sn; }
  }
  let failed = false;
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if(!url || !key) return 0;
  const auc = (auction && auction !== "all" ? `&auction=eq.${pgEscape(auction).toLowerCase()}` : "") + (vtype ? `&vehicle_type_id=eq.${String(vtype).replace(/[^0-9]/g, "")}` : "");
  // Точный счёт (частичные индексы where archived=false держат его в ~1с даже на 500k), при
  // таймауте — оценка планировщика. Ошибки не глотаем молча: tabTotal.lastError для диагностики.
  const one = async (q, mode, ms) => {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
    try{
      const r = await fetch(`${url}/rest/v1/api_lots?select=id&${q.startsWith("archived=") ? "" : "archived=eq.false&"}${q}${auc}`,
        {headers:{apikey:key, authorization:`Bearer ${key}`, prefer:`count=${mode}`, range:"0-0", "range-unit":"items"}, signal:ctrl.signal});
      if(!(r.ok || r.status === 416)) throw new Error(`HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 80)}`);
      const n = Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0;
      tabTotal.debug = (tabTotal.debug || []).slice(-24).concat([{ck, q, mode, n, cr:r.headers.get("content-range"), st:r.status}]);
      return n;
    }catch(e){ tabTotal.debug = (tabTotal.debug || []).slice(-24).concat([{ck, q, mode, err:String(e.message || e).slice(0, 80)}]); throw e; }
    finally{ clearTimeout(t); }
  };
  // Только оценка планировщика (EXPLAIN): точный счёт по 600k строк на этой базе шёл 5с+ и держал ответ каталога
  // (00:50 23.09: «Все» отвечало 15с, из них ~10с — счётчики). После ANALYZE оценка совпадает с точной до долей процента.
  const cnt = async q => {
    try{ return await one(q, "planned", opts.ms || 4000); }
    catch(e){ failed = true; tabTotal.lastError = `${ck}: ${String(e.message || e).slice(0, 100)}`; return 0; }
  };
  const live = "or=(status_id.neq.6,status_id.is.null)";
  const grace = encodeURIComponent(new Date(Date.now() - LIVE_GRACE_MS).toISOString());
  let n = 0;
  if(tab === "soon"){
    const to = encodeURIComponent(new Date(chisinauMidnight(1)).toISOString());
    // 27.12.2026: узкий диапазон по дате — точный счёт по индексу sale_date быстрый; оценка планировщика давала «Сегодня 186» при реальных 0 (воскресенье)
    const qs = `sale_date=gte.${grace}&sale_date=lte.${to}&${live}`;
    n = await one(qs, "exact", 3500).catch(() => cnt(qs));
  }else if(tab === "buy_now"){
    const dayAgo = encodeURIComponent(new Date(Date.now() - 24 * 3600e3).toISOString());
    // Одна оценка планировщика без предиката по дате: с «sale_date is null» планировщик давал 0 (нет индекса под Buy Now,
    // SQL п.7 на утро), из-за чего бейдж показывал 7k вместо ~55k. Прошедшие сутки чуть завышают — терпимо.
    n = await cnt(`buy_now=gt.0&status_id=neq.6`);
  }else if(tab === "archived"){
    // Архив: точный счёт по частичному индексу (archived=true, status 6 → ~50k строк, <1с); оценка планировщика тут
    // врёт на порядки (28 вместо 52k). Не успели — лучше пусто, чем «28».
    n = await one(`archived=eq.true&status_id=eq.6&final_bid=gt.0&sale_date=lte.${encodeURIComponent(new Date().toISOString())}`, "exact", opts.exactMs || 6000).catch(() => { failed = true; return 0; });
  }else if(tab === "dated"){
    n = await cnt(`sale_date=gte.${grace}&${live}`);
  }else{
    // 27.09.2026: были ДВА cnt() один за другим — Supabase апгрейднули с Micro (пул больше не узкое
    // место, замер 14 параллельных запросов держит <1.2с), параллелим.
    const [datedN, undatedN] = await Promise.all([cnt(`sale_date=gte.${grace}&${live}`), cnt(`sale_date=is.null&${live}`)]);
    n = datedN + undatedN;
  }
  if(failed){
    // Хоть один запрос не успел — половинное число не показываем: последнее удачное (до 12 ч), иначе что есть.
    if(opts.noFallback) return null;
    const lg = tabTotalLast.get(ck);
    if(lg && Date.now() - lg.at < 12 * 3600e3) n = lg.n;
    tabTotalCache.set(ck, {n, at:Date.now() - 8 * 60e3});   // повторим через 2 мин
    return n;
  }
  if(n > 0) tabTotalLast.set(ck, {n, at:Date.now()});
  // n=0 тоже кэшируем, но на 2 мин — иначе каждый запрос каталога заново гонял счёты.
  tabTotalCache.set(ck, {n, at:n > 0 ? Date.now() : Date.now() - 8 * 60e3});
  return n;
}
// Фоновый пересчёт снимка счётчиков (cron /api/cron/count): по одному запросу, до 20 с каждый; не успевшее — из прошлого снимка (до 12 ч).
const COUNT_COMBOS = [["all","all"],["all","copart"],["all","iaai"],["soon","all"],["buy_now","all"],["dated","all"],
  ["all","all","1"],["all","all","2"],["all","all","5"],["all","all","7"],
  ["soon","copart"],["soon","iaai"],["buy_now","copart"],["buy_now","iaai"]];
// Архив целиком точным счётом не успевает даже за 20 с (сотни тысяч продаж). Считаем КУСКАМИ по датам торгов: последние 90 дней — по дням,
// раньше — по месяцам. Каждый кусок — быстрый точный счёт по индексу (archived, sale_date). Прошлые куски почти не меняются: последние 3 дня
// пересчитываем каждый прогон, остальные — раз в 7 дней. Итог показываем, когда посчитаны все куски (до этого — прошлый итог).
const ARCH_Q = "archived=eq.true&status_id=eq.6&final_bid=gt.0";
function sbCountExact(q, ms){
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if(!url || !key) return Promise.resolve(null);
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  return fetch(`${url}/rest/v1/api_lots?select=id&${q}`, {headers:{apikey:key, authorization:`Bearer ${key}`, prefer:"count=exact", range:"0-0", "range-unit":"items"}, signal:ctrl.signal})
    .then(r => r.ok || r.status === 416 ? Number((r.headers.get("content-range") || "*/").split("/").pop()) : null)
    .then(n => Number.isFinite(n) ? n : null).catch(() => null).finally(() => clearTimeout(t));
}
async function sbEarliestArchived(ms){
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try{
    const r = await fetch(`${url}/rest/v1/api_lots?select=sale_date&${ARCH_Q}&sale_date=not.is.null&order=sale_date.asc&limit=1`, {headers:{apikey:key, authorization:`Bearer ${key}`}, signal:ctrl.signal});
    const rows = r.ok ? await r.json() : null;
    const ms0 = Array.isArray(rows) && rows[0] ? Date.parse(rows[0].sale_date) : NaN;
    return Number.isFinite(ms0) ? ms0 : null;
  }catch(_){ return null; }
  finally{ clearTimeout(t); }
}
function archBuckets(earliest, now){
  const D = 864e5, d0 = new Date(now), today = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  const dailyFrom = today - 89 * D, out = [];
  // всё, что раньше 2020 года (в базе есть мусорные даты вроде 1900-х), — одним куском, дальше по месяцам
  const OLD = Date.UTC(2020, 0, 1);
  if(earliest < OLD) out.push([Date.UTC(1800, 0, 1), OLD]);
  const e = new Date(Math.min(Math.max(earliest, OLD), dailyFrom));
  let t = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), 1);
  while(t < dailyFrom){ const m = new Date(t); const nx = Math.min(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1), dailyFrom); out.push([t, nx]); t = nx; }
  for(let x = dailyFrom; x <= today; x += D) out.push([x, x + D]);
  return out;
}
async function refreshArchiveCount(prevArch, deadline){
  const now = Date.now(), arch = {days:{...((prevArch && prevArch.days) || {})}, earliest:prevArch && prevArch.earliest || null};
  if(deadline - Date.now() > 3000){ const e = await sbEarliestArchived(Math.min(8000, deadline - Date.now() - 500)); if(e) arch.earliest = e; }
  if(!arch.earliest) return {arch, total:null, done:0, all:0};
  const buckets = archBuckets(arch.earliest, now), keyOf = b => new Date(b[0]).toISOString().slice(0, 10) + "_" + new Date(b[1]).toISOString().slice(0, 10);
  const live = new Set(buckets.map(keyOf));
  for(const k of Object.keys(arch.days)) if(!live.has(k)) delete arch.days[k];   // сетка сместилась (дни ушли в месяцы)
  const recent = b => b[1] > now - 3 * 864e5;
  const need = buckets.filter(b => { const v = arch.days[keyOf(b)]; return recent(b) || !v || v.c == null || now - v.at > 7 * 864e5; })
    .sort((x, y) => (recent(y) - recent(x)) || (((arch.days[keyOf(x)] || {}).at || 0) - ((arch.days[keyOf(y)] || {}).at || 0)));
  // по 3 куска одновременно — иначе первый полный подсчёт растягивался на часы
  let qi = 0;
  const worker = async () => {
    while(qi < need.length){
      const b = need[qi++];
      const left = deadline - Date.now(); if(left < 2500) return;
      const hi = Math.min(b[1], now);
      const rng = `${ARCH_Q}&sale_date=gte.${encodeURIComponent(new Date(b[0]).toISOString())}&sale_date=lt.${encodeURIComponent(new Date(hi).toISOString())}`;
      const n = await sbCountExact(rng, Math.min(15000, left - 500));
      if(n != null){
        // 05.12.2026: отдельно Copart (IAAI = всего − Copart) — счётчики архива по площадке и по периодам из снимка, а не оценкой планировщика (занижала в 6–8 раз)
        const left2 = deadline - Date.now();
        const c = left2 > 2500 ? await sbCountExact(rng + "&auction=eq.copart", Math.min(15000, left2 - 500)) : null;
        const prev = arch.days[keyOf(b)];
        arch.days[keyOf(b)] = {n, c:c != null ? c : (prev && prev.c != null && prev.n === n ? prev.c : null), at:Date.now()};
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  let total = 0, done = 0, copart = 0, copartDone = 0;
  for(const b of buckets){ const v = arch.days[keyOf(b)]; if(v){ total += v.n; done++; if(v.c != null){ copart += v.c; copartDone++; } } }
  const full = done === buckets.length;
  return {arch, total:full ? total : null, copart:full && copartDone === buckets.length ? copart : null, done, all:buckets.length};
}
async function refreshCountSnapshot(budget = 50000){
  const prev = await readCountSnapRow();
  const t0 = Date.now(), deadline = t0 + budget, keys = {}, failed = [], kept = [];
  const combosDeadline = t0 + Math.round(budget * 0.55);   // остальное — архиву
  for(const [tab, auc, vt] of COUNT_COMBOS){
    const ck = `${tab}|${auc}${vt ? "|t" + vt : ""}`;
    const left = combosDeadline - Date.now();
    let n = null;
    if(left > 2500){
      const ms = Math.min(12000, left - 500);
      n = await tabTotal(tab, auc, vt, {fresh:true, noFallback:true, ms, exactMs:ms}).catch(() => null);
    }
    if(n > 0) keys[ck] = n;
    else{
      failed.push(ck);
      const pv = prev && Date.now() - prev.at < 12 * 3600e3 ? Number(prev.keys[ck]) || 0 : 0;
      if(pv > 0){ keys[ck] = pv; kept.push(ck); }
    }
  }
  const ar = await refreshArchiveCount(prev && prev.arch, deadline).catch(() => ({arch:prev && prev.arch || null, total:null, done:0, all:0}));
  if(ar.total > 0) keys["archived|all"] = ar.total;
  if(ar.total > 0 && ar.copart != null){ keys["archived|copart"] = ar.copart; keys["archived|iaai"] = Math.max(0, ar.total - ar.copart); }
  else if(prev && Number(prev.keys["archived|all"]) > 0 && Date.now() - prev.at < 24 * 3600e3) keys["archived|all"] = Number(prev.keys["archived|all"]);
  if(!keys["all|all"]) return {ok:false, error:"no_total", failed, archive:{done:ar.done, all:ar.all}};
  const types = {};
  for(const vt of ["1", "2", "5", "7"]) if(keys["all|all|t" + vt] > 0) types[vt] = keys["all|all|t" + vt];
  const payload = {ok:true, total:keys["all|all"], copart:keys["all|copart"] || 0, iaai:keys["all|iaai"] || 0, dated:keys["dated|all"] || 0,
    buyNow:keys["buy_now|all"] || 0, soon:keys["soon|all"] || 0, archived:keys["archived|all"] || 0, types, src:"snap", at:new Date().toISOString(),
    archProgress:ar.all ? `${ar.done}/${ar.all}` : "no-earliest"};
  payload._complete = payload.total > 0 && payload.soon > 0 && payload.buyNow > 0 && payload.archived > 0;
  await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
    body:JSON.stringify({k:"count_v1", v:{keys, payload, arch:ar.arch}, updated_at:new Date().toISOString()})});
  countSnap = {keys, payload, at:Date.now(), readAt:Date.now()};
  for(const k of Object.keys(keys)) tabTotalCache.set(k, {n:keys[k], at:Date.now()});
  cache.delete("catalog-count"); cache.delete("catalog-count:stale");
  return {ok:true, total:payload.total, archived:payload.archived, archive:{done:ar.done, all:ar.all}, failed, kept, ms:Date.now() - t0};
}
// Счёт для выборок с «широкими» фильтрами (топливо, год, цена, повреждения, статус продажи, даты…). Оценка планировщика по ним
// врёт в разы (timed и «без резерва» показывали одно и то же «2491»), а count=exact в одном запросе с выборкой держал ответ.
// Поэтому считаем ОТДЕЛЬНЫМ параллельным запросом: точно (3.5с), не успели — оценка планировщика; результат кэшируем на 5 минут.
const filteredCountCache = new Map();
// Живые (archived=false) лоты с датой торгов старше 48 ч → в архив (archived=true; статус и цены не трогаем: в «Архив» попадают только
// status_id=6 + final_bid>0, так что непроданные там не появятся, но из «живых» уходят). Timed (live_until в будущем) не трогаем.
// Идём сутками назад от (сейчас−48ч) по индексу (archived, sale_date); курсор — alert_meta k=stale_sweep; дошли до 150 суток — с начала.
async function archiveStaleLots(budgetMs){
  const t0 = Date.now(), info = {moved:0, day:0};
  const curRow = await syncSbFetch(`/alert_meta?k=eq.stale_sweep&select=v`).catch(() => []);
  let day = Math.max(0, Number(curRow && curRow[0] && curRow[0].v && curRow[0].v.day) || 0);
  const base = Date.now() - 48 * 3600e3, nowIso = new Date().toISOString();
  while(Date.now() - t0 < budgetMs){
    const d1 = new Date(base - day * 86400e3), d0 = new Date(d1.getTime() - 86400e3);
    const rows = await syncSbFetch(`/api_lots?archived=eq.false&sale_date=gte.${d0.toISOString()}&sale_date=lt.${d1.toISOString()}&or=(live_until.is.null,live_until.lt.${nowIso})&select=id&limit=500`);
    if(!rows || !rows.length){ day = day >= 150 ? 0 : day + 1; if(day === 0) break; continue; }
    const ids = rows.map(r => `"${String(r.id).replace(/[^a-z0-9_-]/gi, "")}"`).join(",");
    await syncSbFetch(`/api_lots?id=in.(${ids})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({archived:true})});
    info.moved += rows.length;
  }
  info.day = day;
  await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"stale_sweep", v:{day, moved:info.moved, at:new Date().toISOString()}, updated_at:new Date().toISOString()})}).catch(() => {});
  return info;
}

// 17.12.2026 (Федор: «что у нас с Канадой?!» — каталог писал «31 лот» при реальных 2556): точный count на широком фильтре (страна/штат/…)
// не успевал за 2.5с, и в ответ уходила ОЦЕНКА планировщика, которая на редких комбинациях занижена в разы (31, 570 вместо 2556).
// Теперь возвращаем {n, exact}: оценка — это «число неизвестно» (клиент покажет «…» и попросит точное, exactCount=1, где ждём до 8с).
async function countRowsX(url, key, params, exactMs = 2500){
  const ck = params.toString();
  const c = filteredCountCache.get(ck);
  if(c && Date.now() - c.at < 5 * 60e3) return {n:c.n, exact:true};
  const one = async (mode, ms) => {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
    try{
      const r = await fetch(`${url}/rest/v1/api_lots?${params}`, {headers:{apikey:key, authorization:`Bearer ${key}`, prefer:`count=${mode}`, range:"0-0", "range-unit":"items"}, signal:ctrl.signal});
      if(!(r.ok || r.status === 416)) throw new Error("HTTP " + r.status);
      return Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0;
    }finally{ clearTimeout(t); }
  };
  let n = 0, exact = true;
  try{ n = await one("exact", exactMs); }
  catch(e){ exact = false; try{ n = await one("planned", 2500); }catch(e2){ n = 0; } }
  if(n > 0){
    filteredCountCache.set(ck, {n, at:exact ? Date.now() : Date.now() - 4 * 60e3});   // оценку держим ~1 мин, точный — 5
    if(filteredCountCache.size > 300) filteredCountCache.delete(filteredCountCache.keys().next().value);
  }
  return {n, exact};
}
async function countRows(url, key, params){ return (await countRowsX(url, key, params)).n; }

// ---- Счёт «узкого» поиска (марка/модель/фильтры) — 15.12.2026 ----
// Точный count по марке на холодном кэше = 6–7 с. Поэтому: (1) готовое число из кэша (память + alert_meta `cnt:*`, 15 мин) — мгновенно;
// (2) нет в кэше — страница отдаётся без счёта, а «пробой» читает id до 1001-й строки: нашлась 1001-я → честное «1000+» (totalApprox),
// иначе всё число уже известно; (3) клиент фоном просит точное (exactCount=1), оно считается по-старому и кладётся в кэш.
// «Пробой» выключен (15.12.2026 вечером): база (Micro) упирается в чтение с диска — тяжёлые facet_counts по 18–20 с, circuit breaker уходил в «catalog temporarily unavailable»;
// лишний запрос на 1001 строку на холодном кэше только добавляет нагрузку. Без него на промахе кэша — «…», затем точное число из exactCount. Включить: COUNT_PROBE=1.
const COUNT_PROBE_ON = process.env.COUNT_PROBE === "1";
const exactCountMem = new Map();
const COUNT_TTL_MS = 15 * 60e3;
function countCacheKey(p, ands){
  const q = new URLSearchParams(p); q.delete("order"); q.delete("select"); q.set("and", ands.join(",")); q.sort();
  return "cnt:" + require("crypto").createHash("sha1").update(q.toString()).digest("hex").slice(0, 20);
}
async function readCountCache(k){
  const m = exactCountMem.get(k);
  if(m && Date.now() - m.at < COUNT_TTL_MS) return m.n;
  try{
    const since = new Date(Date.now() - COUNT_TTL_MS).toISOString();
    const rows = await Promise.race([
      syncSbFetch(`/alert_meta?k=eq.${encodeURIComponent(k)}&updated_at=gte.${encodeURIComponent(since)}&select=v&limit=1`),
      new Promise(r => setTimeout(() => r(null), 500))
    ]);
    const n = rows && rows[0] && Number(rows[0].v && rows[0].v.n);
    if(n > 0){ exactCountMem.set(k, {n, at:Date.now()}); return n; }
  }catch(_){}
  return null;
}
function writeCountCache(k, n){
  if(!(n > 0)) return;
  exactCountMem.set(k, {n, at:Date.now()});
  if(exactCountMem.size > 400) exactCountMem.delete(exactCountMem.keys().next().value);
  syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify([{k, v:{n}, updated_at:new Date().toISOString()}])}).catch(() => {});
  if(Math.random() < 0.02) syncSbFetch(`/alert_meta?k=like.${encodeURIComponent("cnt:*")}&updated_at=lt.${encodeURIComponent(new Date(Date.now() - 2 * 864e5).toISOString())}`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
}
// Общий (между инстансами) кэш JSON в alert_meta: счётчики фильтров (facet_counts) — самый тяжёлый запрос базы (67k вызовов по ~3.9 с, 15.12.2026).
async function readMetaCache(k, ttlMs){
  try{
    const since = new Date(Date.now() - ttlMs).toISOString();
    const rows = await Promise.race([
      syncSbFetch(`/alert_meta?k=eq.${encodeURIComponent(k)}&updated_at=gte.${encodeURIComponent(since)}&select=v&limit=1`),
      new Promise(r => setTimeout(() => r(null), 500))
    ]);
    return rows && rows[0] && rows[0].v || null;
  }catch(_){ return null; }
}
function writeMetaCache(k, v){
  syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify([{k, v, updated_at:new Date().toISOString()}])}).catch(() => {});
  if(Math.random() < 0.02) syncSbFetch(`/alert_meta?k=like.${encodeURIComponent("fct:*")}&updated_at=lt.${encodeURIComponent(new Date(Date.now() - 6 * 3600e3).toISOString())}`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
}
const facetInflight = new Map();
let facetActive = 0;
// «Пробой»: до 1001 id в том же порядке и с теми же условиями. {len} — сколько строк нашлось (1001 = «больше тысячи»); null — не успели.
async function probeCount(url, key, p, ands){
  const pc = new URLSearchParams(p); pc.set("select", "id"); pc.set("and", `(${ands.join(",")})`);
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 4000);
  try{
    const r = await fetch(`${url}/rest/v1/api_lots?${pc}`, {headers:{apikey:key, authorization:`Bearer ${key}`, prefer:"count=none", range:"0-1000", "range-unit":"items"}, signal:ctrl.signal});
    if(!(r.ok || r.status === 416)) return null;
    const rows = r.status === 416 ? [] : await r.json();
    return {len:Array.isArray(rows) ? rows.length : 0};
  }catch(_){ return null; }finally{ clearTimeout(t); }
}

// ---- Живые факты с аукционов для карточки в шапке /korea и /canada (06.11.2026, Федор: «продано вчера N машин,
// добавилось за сутки N гибридов, самая дорогая продажа вчера…»). Только наша база лотов Copart/IAAI (США+Канада),
// ничего не додумываем: не посчиталось — факта нет. «Вчера/сегодня» — по часовому поясу Кишинёва. Кэш 30 мин.
function chisinauOffMs(ts){
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {timeZone:"Europe/Chisinau", hourCycle:"h23", year:"numeric", month:"numeric", day:"numeric", hour:"numeric", minute:"numeric", second:"numeric"})
    .formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts;
}
function chisinauMidnight(dayShift){
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {timeZone:"Europe/Chisinau", year:"numeric", month:"2-digit", day:"2-digit"}).format(new Date()).split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d + dayShift);
  return guess - chisinauOffMs(guess);
}
let factsCache = null, factsBusy = null;
const FACT_KEYS = ["soldYesterday", "soldYesterdayCa", "topSale", "todayLots", "newLots24h", "newHybrids24h", "newEv24h", "teslaSoldYesterday", "freshSoldYesterday", "recentSales", "buyNowActive",
  "exoticActive", "resaleSoon", "topBuyNow"];
// Суперкары (make_id справочника аукционов): Ferrari 46, Lamborghini 72, Rolls-Royce 118, Bentley 13, McLaren 86, Aston Martin 8
const FACTS_EXOTIC = [46, 72, 118, 13, 86, 8];
const factsScore = v => ["soldYesterday", "topSale", "todayLots", "newLots24h", "newHybrids24h", "newEv24h"].filter(k => v && v[k]).length;
const factsTitle = t => { t = String(t || "").trim(); return t && !/^автомобиль$/i.test(t) ? t : ""; };
function factsDb(){
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if(!url || !key) return null;
  return async (q, ms, count) => {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), Math.max(1000, ms));
    try{
      const r = await fetch(`${url}/rest/v1/api_lots?${q}`, {headers:Object.assign({apikey:key, authorization:`Bearer ${key}`},
        count ? {prefer:"count=exact", range:"0-0", "range-unit":"items"} : {}), signal:ctrl.signal});
      if(!(r.ok || r.status === 416)) throw new Error("HTTP " + r.status);
      if(count) return Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0;
      return await r.json();
    }finally{ clearTimeout(t); }
  };
}
const factsIso = ms => encodeURIComponent(new Date(ms).toISOString());
const FACTS_NOT_CA = "or=(country.neq.ca,country.is.null)";
// Лента «только что продано»: последние продажи за 12 ч с нормальным названием и фото, без повторов. Один запрос — живой на каждый пересчёт.
// «Продано сейчас» (06.11.2026, Федор): только 2018+ и популярные у нас немцы и японцы (Buick и пр. не нужны).
// make_id: BMW 16, Mercedes-Benz 88, Audi 9, Volkswagen 147, Porsche 110, MINI 94, Toyota 140, Lexus 76, Honda 56, Mazda 85, Subaru 132, Nissan 99.
const FACTS_SALE_MAKES = [16, 88, 9, 147, 110, 94, 140, 76, 56, 85, 132, 99];
const FACTS_SALE_MIN_YEAR = 2018;
async function factsRecentSales(ms){
  const req = factsDb(); if(!req) return null;
  const q = `select=id,title,vin,year,final_bid,sale_date,pt:payload->>title,mk:payload->>make,md:payload->>model,img:payload->>image` +
    `&archived=eq.true&status_id=eq.6&final_bid=gt.500&final_bid=lt.2000000&year=gte.${FACTS_SALE_MIN_YEAR}&make_id=in.(${FACTS_SALE_MAKES.join(",")})&sale_date=lte.${factsIso(Date.now())}&sale_date=gte.${factsIso(Date.now() - 12 * 3600e3)}&${FACTS_NOT_CA}&order=sale_date.desc&limit=80`;
  const rows = await req(q, ms).catch(() => null);
  if(!Array.isArray(rows)) return null;
  const out = [], seen = new Set();
  for(const r of rows){
    const base = String(r.id || "").replace(/-s\d{8}$/, "");
    if(seen.has(base)) continue;
    const title = factsTitle(r.title) || factsTitle(r.pt) || [r.year, r.mk, r.md].filter(x => x && !/^автомобиль$/i.test(String(x))).join(" ");
    if(!title || !/\d{4}/.test(title) || !r.img || !/^https:\/\//.test(String(r.img))) continue;
    seen.add(base);
    const [auction, lot] = base.split("-");
    out.push({title, price:Number(r.final_bid) || 0, at:r.sale_date, img:String(r.img), auction, href:auction && lot ? "/auctions/" + lotSlug({auction, lot, title, vin:r.vin}) : ""});
    if(out.length >= 24) break;
  }
  return out.length ? out : null;
}
// Тяжёлые счётчики. slow (фоновая задача): по одному запросу, до 25 с каждый, общий бюджет; иначе две волны по 10 с.
async function computeAuctionFacts(opts = {}){
  const req = factsDb(); if(!req) return null;
  const slow = !!opts.slow, deadline = Date.now() + (opts.budget || 50000);
  const left = cap => Math.min(cap, deadline - Date.now());
  const y0 = chisinauMidnight(-1), t0 = chisinauMidnight(0), t1 = chisinauMidnight(1), d24 = Date.now() - 24 * 3600e3;
  const sold = `archived=eq.true&status_id=eq.6&final_bid=gt.0&sale_date=gte.${factsIso(y0)}&sale_date=lt.${factsIso(t0)}`;
  const per = slow ? 25000 : 10000;
  const cnt = q => left(per) < 1500 ? Promise.resolve(null) : req(`select=id&${q}`, left(per), true).catch(() => null);
  const fx = await fuelXReady().catch(() => false);
  const fresh = `archived=eq.false&first_seen=gte.${factsIso(d24)}`;
  const freshYear = new Date().getFullYear() - 2;
  const tasks = {
    soldYesterday:() => cnt(sold),
    top:() => left(per) < 1500 ? null : req(`select=id,title,vin,year,final_bid,pt:payload->>title,mk:payload->>make,md:payload->>model&${sold}&final_bid=lt.2000000&${FACTS_NOT_CA}&order=final_bid.desc&limit=1`, left(per)).catch(() => null),
    // 07.11.2026 (Федор: «1 172 при 4 тыс. в «Сегодня и завтра»»): раньше считали только календарный день по Кишинёву; теперь — то же число, что на вкладке «Сегодня и завтра» (торги ≤48 ч)
    todayLots:() => tabTotal("soon").catch(() => null),
    recentSales:() => left(per) < 1500 ? null : factsRecentSales(left(per)),
    newHybrids24h:() => fx ? cnt(`${fresh}&fuel_x=in.(3,5)&${FACTS_NOT_CA}`) : null,
    soldYesterdayCa:() => cnt(`${sold}&country=eq.ca`),
    newLots24h:() => cnt(fresh),
    newEv24h:() => fx ? cnt(`${fresh}&fuel_x=eq.2&${FACTS_NOT_CA}`) : null,
    teslaSoldYesterday:() => cnt(`${sold}&make_id=eq.187`),
    freshSoldYesterday:() => cnt(`${sold}&year=gte.${freshYear}`),
    buyNowActive:() => tabTotal("buy_now").catch(() => null),
    // 06.11.2026 (Федор: «про самые дорогие, эксклюзивные машины, про перекупов»)
    exoticActive:() => cnt(`archived=eq.false&make_id=in.(${FACTS_EXOTIC.join(",")})&or=(status_id.neq.6,status_id.is.null)&sale_date=gte.${factsIso(Date.now() - 2 * 3600e3)}`),
    resaleSoon:() => cnt(`archived=eq.false&resale=in.(1,2)&sale_date=gte.${factsIso(Date.now())}&sale_date=lt.${factsIso(Date.now() + 72 * 3600e3)}`),
    topBn:() => left(per) < 1500 ? null : req(`select=id,title,vin,year,buy_now,pt:payload->>title,mk:payload->>make,md:payload->>model&archived=eq.false&buy_now=gt.0&buy_now=lt.3000000&or=(status_id.neq.6,status_id.is.null)&sale_date=gte.${factsIso(Date.now())}&${FACTS_NOT_CA}&order=buy_now.desc&limit=1`, left(per)).catch(() => null)
  };
  const r = {}, names = Object.keys(tasks);
  if(slow){ for(const k of names) r[k] = await tasks[k](); }
  else for(const wave of [names.slice(0, 5), names.slice(5)]){
    const vals = await Promise.all(wave.map(k => tasks[k]()));
    wave.forEach((k, i) => { r[k] = vals[i]; });
  }
  let topSale = null;
  const tr = Array.isArray(r.top) && r.top[0];
  if(tr && Number(tr.final_bid) > 0){
    const [auction, lot] = String(tr.id || "").replace(/-s\d{8}$/, "").split("-");
    // в колонке title бывает заглушка «Автомобиль» — берём название из payload, иначе год+марка+модель,
    // а если в строке базы нет ничего — спрашиваем сам лот у аукциона (один запрос на пересчёт)
    let title = factsTitle(tr.title) || factsTitle(tr.pt) || [tr.year, tr.mk, tr.md].filter(x => x && !/^автомобиль$/i.test(String(x))).join(" ");
    if(!title && auction && lot){
      try{ const d = await fetchDetail(new URLSearchParams({auction, lot})); title = factsTitle(d && d.title) || [d && d.year, d && d.make, d && d.model].filter(Boolean).join(" "); }catch(_){}
    }
    topSale = {price:Number(tr.final_bid), title, href:auction && lot ? "/auctions/" + lotSlug({auction, lot, title, vin:tr.vin}) : ""};
  }
  let topBuyNow = null;
  const bn = Array.isArray(r.topBn) && r.topBn[0];
  if(bn && Number(bn.buy_now) > 0){
    const [auction, lot] = String(bn.id || "").replace(/-s\d{8}$/, "").split("-");
    const title = factsTitle(bn.title) || factsTitle(bn.pt) || [bn.year, bn.mk, bn.md].filter(x => x && !/^автомобиль$/i.test(String(x))).join(" ");
    if(title) topBuyNow = {price:Number(bn.buy_now), title, href:auction && lot ? "/auctions/" + lotSlug({auction, lot, title, vin:bn.vin}) : ""};
  }
  return {ok:true, at:new Date().toISOString(), exoticActive:r.exoticActive, resaleSoon:r.resaleSoon, topBuyNow, soldYesterday:r.soldYesterday, soldYesterdayCa:r.soldYesterdayCa, topSale, todayLots:r.todayLots,
    newLots24h:r.newLots24h, newHybrids24h:r.newHybrids24h, newEv24h:r.newEv24h, teslaSoldYesterday:r.teslaSoldYesterday, freshSoldYesterday:r.freshSoldYesterday,
    freshYear, buyNowActive:Number(r.buyNowActive) > 0 ? Number(r.buyNowActive) : null, recentSales:r.recentSales || null};
}
// Снимок фактов в alert_meta.facts_v1 — его считает фоновая задача action=factsrefresh (cron /api/cron/facts)
async function readFactsSnapshot(){
  try{
    const rows = await Promise.race([syncSbFetch(`/alert_meta?k=eq.facts_v1&select=v,updated_at`), new Promise(res => setTimeout(() => res(null), 4000))]);
    const row = Array.isArray(rows) && rows[0];
    return row && row.v && row.v.ok ? {v:row.v, at:Date.parse(row.updated_at) || 0} : null;
  }catch(_){ return null; }
}
// Пересчёт снимка: по одному запросу, недосчитанное берём из прошлого снимка (если ему < 6 ч)
async function refreshFactsSnapshot(){
  const prev = await readFactsSnapshot();
  const v = await computeAuctionFacts({slow:true, budget:50000});
  if(!v) return {ok:false, error:"no_db"};
  const filled = [];
  if(prev && Date.now() - prev.at < 6 * 3600e3) for(const k of FACT_KEYS) if(v[k] == null && prev.v[k] != null){ v[k] = prev.v[k]; filled.push(k); }
  await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
    body:JSON.stringify({k:"facts_v1", v, updated_at:new Date().toISOString()})});
  factsCache = null;
  return {ok:true, score:factsScore(v), filled, missing:FACT_KEYS.filter(k => v[k] == null)};
}
// Ответ сайту: снимок (быстро) + свежая лента продаж (один запрос). Снимка нет или он старше 3 ч — считаем по-старому, двумя волнами.
async function auctionFacts(){
  if(factsCache && Date.now() - factsCache.at < 5 * 60e3) return factsCache.v;
  if(!factsBusy) factsBusy = (async () => {
    const [snap, recent] = await Promise.all([readFactsSnapshot(), factsRecentSales(8000)]);
    let v = snap && Date.now() - snap.at < 3 * 3600e3 ? {...snap.v} : null;
    if(!v) v = await computeAuctionFacts().catch(() => null);
    if(!v) return factsCache ? factsCache.v : null;
    if(recent) v.recentSales = recent;
    v._n = factsScore(v);
    factsCache = {v, at:Date.now()};
    return v;
  })().finally(() => { factsBusy = null; });
  if(factsCache) return factsCache.v;   // старое значение — сразу, пересчёт в фоне
  return factsBusy;
}

// Редкие типы техники (мото 2, грузовые 4, квадро 5, спец. 7, гидроциклы Copart 11, водный транспорт IAAI 12; список через запятую тоже):
// запросы идут по индексу (vehicle_type_id, sale_date) в упрощённом виде — см. _vtRare в searchFromDb.
const RARE_VT = new Set(["2", "4", "5", "7", "11", "12"]);
function isRareVt(v){
  const parts = String(v || "").replace(/[^0-9,]/g, "").split(",").filter(Boolean);
  return parts.length > 0 && parts.every(x => RARE_VT.has(x));
}

// Гидроциклы (wc=jet, 08.12.2026): положительный фильтр по названию (title.imatch/ilike) уводил план запроса с индекса типа техники → таймаут 8 с.
// Лотов типа 7 всего несколько сотен, поэтому читаем их одним запросом по индексу (vehicle_type_id + sale_date), отбираем гидроциклы по названию
// в памяти (server/watercraft.js) и кэшируем на 20 мин.
let jetPool = {at:0, items:null};
async function jetSkisFromPool(query){
  const perPage = Math.max(1, Math.min(60, Number(query.get("per_page")) || 30)), page = Math.max(1, Number(query.get("page")) || 1);
  if(String(query.get("tab") || "all") === "archived") return {_db:true, items:[], total:0, page, perPage, _source:"db"};
  if(!jetPool.items || Date.now() - jetPool.at > 20 * 60e3){
    const from = new Date(Date.now() - LIVE_GRACE_MS).toISOString();
    const base = `/api_lots?archived=eq.false&sale_date=gte.${encodeURIComponent(from)}&select=id,sale_date,payload&order=sale_date.asc&limit=1000`;
    // 14.12.2026: Copart кладёт гидроциклы в тип 11 (кузов jet_sky), IAAI — в тип 12 (watercraft); они целиком гидроциклы. В типе 7 — отбор по названию
    const [rows7, rowsW] = await Promise.all([syncSbFetch(`${base}&vehicle_type_id=eq.7`), syncSbFetch(`${base}&vehicle_type_id=in.(11,12)`).catch(() => [])]);
    const wcm = require("../server/watercraft");
    const seen = new Set(), picked = [];
    for(const r of [...(rows7 || []).filter(r => r.payload && wcm.isJetSkiTitle(r.payload.title)), ...(rowsW || []).filter(r => r.payload)]){
      if(seen.has(r.id)) continue; seen.add(r.id); picked.push(r);
    }
    picked.sort((x, y) => String(x.sale_date || "").localeCompare(String(y.sale_date || "")));
    jetPool = {at:Date.now(), items:picked.map(r => { const l = sanitizeStoredLot(r.payload); l.title = powertrain.cleanTitle(l.title); return l; })};
  }
  const all = jetPool.items, start = (page - 1) * perPage;
  return {_db:true, items:all.slice(start, start + perPage), total:all.length, page, perPage, _source:"db"};
}
// 27.12.2026 (Федор: «Сервис временно недоступен» на каталоге BMW): при пиках нагрузки базы (IO, запрос > 8 с) каталог отдавал 503. Последний удачный
// ответ на тот же запрос (на инстансе, до часа) лучше пустой страницы: отдаём его с пометкой stale. Небольшой кэш — не больше 60 ответов.
const searchLastGood = new Map();
function rememberSearch(key, payload){
  searchLastGood.set(key, {payload, at:Date.now()});
  if(searchLastGood.size > 60) searchLastGood.delete(searchLastGood.keys().next().value);
}
// 27.12.2026: БД упирается в диск, а запрос, брошенный нами на 8-й секунде, в БД не отменяется и висит дальше (в pg_stat_activity — 10–12 одинаковых
// запросов по 10+ с). Повторы клиента (3 раза) и несколько посетителей с тем же фильтром умножали это. Поэтому:
//  • одинаковый запрос, уже выполняющийся на этом инстансе, не дублируем — ждём тот же промис (single-flight);
//  • одновременных поисков в БД на инстанс — не больше SEARCH_MAX_ACTIVE; лишние сразу получают «занято» (stale/503), а не копятся в очереди базы.
const searchInflight = new Map();
let searchActive = 0;
const SEARCH_MAX_ACTIVE = 16;
function searchFromDbShared(key, query){
  const ex = searchInflight.get(key);
  if(ex) return ex;
  if(searchActive >= SEARCH_MAX_ACTIVE) return Promise.reject(new Error("search queue full"));
  searchActive++;
  const pr = searchFromDb(query);
  searchInflight.set(key, pr);
  const done = () => { searchActive--; if(searchInflight.get(key) === pr) searchInflight.delete(key); };
  pr.then(done, done);
  return pr;
}
async function searchFromDb(query){
  const T = searchFromDb.t = {t0:Date.now()};
  if(!(await lotsDbReady())) return null;
  if(query.get("wc") === "jet") return await jetSkisFromPool(query);
  T.ready = Date.now() - T.t0;
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const p = new URLSearchParams();
  const fxOk = await fuelXReady();
  const trimOk = fxOk && await trimColReady();
  const dealOk = await dealColReady();
  p.set("select", "id,sale_date," + (fxOk ? "payload,fuel_x,fuel_src" + (trimOk ? ",vin_trim" : "") : "payload") + (dealOk ? ",deal_mask,deal_pct,deal_lo,deal_hi,deal_since" : ""));   // id/sale_date — для demoteRelistedCopies
  const ands = [];
  // Страховка от Encar/Кореи, попавшей в базу до доменного фильтра синка
  // 06.12.2026: у редких типов техники (мото/ATV/спец.) эта страховка (OR по country) меняла план запроса и роняла его по таймауту 8 с (замер: 9 с против 0,5 с без неё)
  if(!isRareVt(query.get("vehicleType"))) ands.push("or(country.neq.kr,country.is.null)");
  if(!isRareVt(query.get("vehicleType"))) ands.push(FAKE_LOT_ID_FILTER);   // фиктивные лоты Copart 99xxxxxxx (редкие типы — фильтр после выборки)

  // Внутреннее: «новые лоты» для уведомлений (first_seen проставляет БД при первой вставке лота)
  const firstSeenFrom = query.get("firstSeenFrom");
  if(firstSeenFrom && Number.isFinite(Date.parse(firstSeenFrom))) ands.push(`first_seen.gte.${new Date(firstSeenFrom).toISOString()}`);

  // «Выгодные лоты» (08.12.2026): deal=1 [+ dealType=buynow,bid,acv,reserve,light,arch]; внутреннее dealSinceFrom — «стал выгодным после» (уведомления).
  // Оценку считает крон dealindex (deal_at не старше 12 ч, торги впереди); без колонок — пустая выдача.
  const dealOn = query.get("deal") === "1" || !!query.get("dealType") || !!query.get("dealSinceFrom");
  if(dealOn){
    if(!dealOk){ ands.push("id.eq.__no_deals__"); }
    else{
      const types = String(query.get("dealType") || "").split(",").map(x => x.trim()).filter(Boolean);
      const bgd = require("../server/bargains");
      ands.push(`deal_mask.in.(${bgd.masksFor(types).join(",")})`, `deal_at.gte.${new Date(Date.now() - 12 * 3600e3).toISOString()}`);
      const dsf = query.get("dealSinceFrom");
      if(dsf && Number.isFinite(Date.parse(dsf))) ands.push(`deal_since.gte.${new Date(dsf).toISOString()}`);
    }
  }

  // Feduk SmartSelect: без перекупов (resale: 1 — многократно выставлялся, 2 — уже продавался). Непроверенные (null) показываем.
  if(query.get("smart") === "1") ands.push("or(resale.is.null,resale.eq.0)");

  const tab = query.get("tab") || "all";
  // Лоты идущих сейчас аукционов: показываем, пока до них не дошла очередь (live_until = старт + позиция в линии + 15 мин),
  // у остальных — окно 30 мин после старта. wide — только «драйвер» диапазона для индекса по sale_date.
  const liveOk = await liveColReady();
  const _now = new Date().toISOString(), _wide = new Date(Date.now() - 6 * 3600e3).toISOString(), _grace = new Date(Date.now() - LIVE_GRACE_MS).toISOString();
  // 06.12.2026 (аудит): для редких типов техники (мото 2, грузовые 4, квадро 5, спец. 7) условие с live_until (OR по двум колонкам) не позволяло
  // использовать индекс (vehicle_type_id, sale_date) — запрос падал по таймауту 8 с, и секции мото/ATV/спецтехники на /auctions не показывались.
  // Для них — простое окно «после старта −30 мин» (идущие онлайн-торги у редких типов не критичны), запрос идёт по индексу за ~0,2 с.
  // 08.12.2026: «Выгодные» (deal) — редкая узкая выборка по частичному индексу deal_mask>0, поэтому тоже без OR-условий (иначе планировщик уходит с индекса → таймаут)
  const _vtRare = dealOn || isRareVt(query.get("vehicleType"));
  const datedLive = () => liveOk && !_vtRare ? `and(sale_date.gte.${_wide},or(sale_date.gte.${_now},live_until.gte.${_now},and(live_until.is.null,sale_date.gte.${_grace})))` : `sale_date.gte.${_grace}`;
  const datedOrNull = () => liveOk && !_vtRare ? `or(sale_date.gte.${_now},live_until.gte.${_now},and(live_until.is.null,sale_date.gte.${_grace}),sale_date.is.null)` : `or(sale_date.gte.${_grace},sale_date.is.null)`;
  let datedOnly = false, datedOnlyFull = null;   // общий каталог: основная выборка — только назначенные торги (см. ниже)
  // Архив = только СОСТОЯВШИЕСЯ торги. Фид помечает sold/archived и лоты с будущей датой,
  // где final_bid — всего лишь пред-ставка: они вставали первыми («23 сент., финальная $975»).
  let pastTail = false;
  const pastOnly = () => { ands.push(`sale_date.lte.${new Date().toISOString()}`); pastTail = true; };
  if(tab === "sold"){ p.set("archived", "eq.true"); p.set("status_id", "eq.6"); pastOnly(); }
  else if(tab === "archived"){ p.set("archived", "eq.true"); p.set("status_id", "eq.6"); p.set("final_bid", "gt.0"); pastOnly(); }
  else if(tab === "buy_now"){
    // «Купить сейчас» — только реально доступные к выкупу: цена выкупа есть,
    // не продан (status ≠ 6), и аукцион ещё не прошёл (будущая дата или без
    // даты). Иначе наверх вкладки лезли вчерашние проданные лоты.
    p.set("archived", "eq.false");
    p.set("buy_now", "gt.0");
    p.set("status_id", "neq.6");
    const dayAgo = new Date(Date.now() - 24 * 3600e3).toISOString();
    // Как у «Все»: OR по sale_date не даёт индексу range-scan (вкладка отвечала 11–18с) → для сортировок
    // по дате берём датированные range-scan'ом, недатированные Buy Now — хвостом (dateTail).
    const dateSortedBN = /^(|soon|smart|date_asc|date_desc)$/.test(query.get("sort") || "");
    if(!dateSortedBN || query.get("make") || query.get("model") || query.get("name") || query.get("vin")){
      ands.push(`or(sale_date.gte.${dayAgo},sale_date.is.null)`);
    }else{
      ands.push(`sale_date.gte.${dayAgo}`);
      datedOnly = true; datedOnlyFull = [`sale_date.gte.${dayAgo}`, `or(sale_date.gte.${dayAgo},sale_date.is.null)`];
    }
  }
  else if(tab === "soon"){
    // «Сегодня»: календарный день по Кишинёву (до 00:00) + идущие сейчас (плюс идущие сейчас). Чистый range по
    // sale_date — быстро и без недатированных. Заменила вкладку «Открытые», которая после
    // возврата лотов без даты стала копией «Все».
    p.set("archived", "eq.false");
    const from = new Date(Date.now() - LIVE_GRACE_MS).toISOString();
    const to = new Date(chisinauMidnight(1)).toISOString();   // конец календарного дня по Кишинёву
    ands.push(datedLive());
    ands.push(`sale_date.lte.${to}`);
    ands.push("or(status_id.neq.6,status_id.is.null)");
  }
  else if(tab === "open"){
    p.set("archived", "eq.false");
    // Открытые: будущие торги (плюс идущие прямо сейчас — до 2 ч после старта) или
    // без даты. Раньше окно было «сутки назад» → первая страница по дате состояла
    // из ВЧЕРАШНИХ уже прошедших торгов (ставку не сделать, смотрелось как мусор).
    const grace = new Date(Date.now() - LIVE_GRACE_MS).toISOString();
    // Без марки/модели/поиска OR по sale_date не даёт Postgres идти по индексу диапазоном:
    // общий каталог упирался в 8с-таймаут и падал на live (10с первая загрузка). В общем
    // виде берём только назначенные торги — чистый range-scan по (sale_date,id); недатированные
    // там всё равно были бы на тысячных страницах. С маркой/моделью — полный набор с «Future».
    // …и только для сортировок ПО ДАТЕ: при «Год»/«Пробег»/«Buy Now» порядок задаёт другое поле,
    // range-scan по дате не нужен — сортируем весь каталог, включая лоты без даты.
    const dateSorted = /^(|soon|smart|date_asc|date_desc)$/.test(query.get("sort") || "");
    // 15.12.2026: марка/модель по id (без текстового поиска) идут тем же путём «датированные range-scan'ом + хвост без даты»: у Toyota 4.7k
    // устаревших строк (дата прошла, archived=false) индекс по (make_id, sale_date) читал с самых старых — 2.6 с против 0.16 с с нижней границей даты.
    if(!dateSorted || query.get("name") || query.get("vin")){
      ands.push(datedOrNull());
    }else{
      ands.push(datedLive());
      datedOnly = true; datedOnlyFull = [datedLive(), datedOrNull()];
    }
    ands.push("or(status_id.neq.6,status_id.is.null)");
  }else{
    // «Все» — живой каталог: назначенные торги (включая вчерашние, ждущие
    // результата) или Buy Now без даты. Сток без даты и без цены — 600k+
    // записей фида «на площадке» — не показываем (DreamBid тоже не считает).
    p.set("archived", "eq.false");
    // То же окно «сейчас − 2 ч»: вчерашние торги, ждущие результата, покупателю
    // бесполезны — после синка они и так уходят в архив.
    const grace = new Date(Date.now() - LIVE_GRACE_MS).toISOString();
    // 21.09.2026: лоты БЕЗ даты возвращены. Проверка выборки по live-фиду: ~70% из них —
    // живые «upcoming» (площадка ещё не назначила торги; у DreamBid это «Future», их 872
    // у BMW 3 Series против наших 11 с датой). Сортировка sale_date.asc NULLS LAST держит
    // назначенные торги наверху, недатированные идут следом. Проданные (status 6), которые
    // синк не успел унести в архив, отсекаем.
    // Без марки/модели/поиска OR по sale_date не даёт Postgres идти по индексу диапазоном:
    // общий каталог упирался в 8с-таймаут и падал на live (10с первая загрузка). В общем
    // виде берём только назначенные торги — чистый range-scan по (sale_date,id); недатированные
    // там всё равно были бы на тысячных страницах. С маркой/моделью — полный набор с «Future».
    // …и только для сортировок ПО ДАТЕ: при «Год»/«Пробег»/«Buy Now» порядок задаёт другое поле,
    // range-scan по дате не нужен — сортируем весь каталог, включая лоты без даты.
    const dateSorted = /^(|soon|smart|date_asc|date_desc)$/.test(query.get("sort") || "");
    // 15.12.2026: марка/модель по id (без текстового поиска) идут тем же путём «датированные range-scan'ом + хвост без даты»: у Toyota 4.7k
    // устаревших строк (дата прошла, archived=false) индекс по (make_id, sale_date) читал с самых старых — 2.6 с против 0.16 с с нижней границей даты.
    if(!dateSorted || query.get("name") || query.get("vin")){
      ands.push(datedOrNull());
    }else{
      ands.push(datedLive());
      datedOnly = true; datedOnlyFull = [datedLive(), datedOrNull()];
    }
    // редкие типы техники: ещё один OR уводил план с индекса (см. _vtRare выше) — status_id у лотов всегда задан
    if(!_vtRare) ands.push("or(status_id.neq.6,status_id.is.null)");   // у редких типов — после выборки (rareOk ниже): любой фильтр по status_id уводил запрос с индекса
  }

  const auction = query.get("auction");
  if(auction && auction !== "all") p.set("auction", `eq.${pgEscape(auction).toLowerCase()}`);

  const make = query.get("make");
  if(make && /^[\d,]+$/.test(make)) p.set("make_id", make.includes(",") ? `in.(${make})` : `eq.${make}`);
  const model = query.get("model");
  if(model && /^[\d,]+$/.test(model)) p.set("model_id", model.includes(",") ? `in.(${model.replace(/^,+|,+$/g, "")})` : `eq.${model}`);
  // Марки без выбранных моделей берём целиком: (model_id ∈ выбранные) ИЛИ (make_id ∈ марки без моделей)
  const makeAny = String(query.get("makeAny") || "").replace(/[^0-9,]/g, "").replace(/^,+|,+$/g, "");
  if(makeAny && p.get("model_id")){
    const mv = p.get("model_id");
    p.delete("model_id"); p.delete("make_id");
    ands.push(`or(model_id.${mv},make_id.in.(${makeAny}))`);
  }
  const generation = query.get("generation");
  const synGen = parseSynGen(generation);
  if(synGen){
    ands.push(`year.gte.${synGen.from}`);
    if(synGen.to) ands.push(`year.lte.${synGen.to}`);
  }else if(generation && /^\d+$/.test(generation)){
    // Фид часто не проставляет generation_id (null), а справочник поколений
    // отстаёт по годам (напр. BMW G2x значится 2018–2022, хотя выпускается и
    // в 2023+). Поэтому вместо строгого generation_id=eq.X включаем и лоты без
    // поколения, чей год попадает в диапазон этого поколения; для новейшего
    // поколения модели верхнюю границу открываем до текущего года — как DreamBid.
    let genApplied = false;
    if(model && /^\d+$/.test(model)){
      try{
        const gens = await generationsFor(model);
        const g = gens.find(x => String(x.id) === String(generation));
        if(g && g.from){
          const newest = gens.reduce((a, b) => ((b.from || 0) > (a.from || 0) ? b : a), gens[0] || {});
          const curYear = new Date().getFullYear() + 1;
          const to = String(newest.id) === String(generation) ? curYear : (g.to || curYear);
          ands.push(`or(generation_id.eq.${generation},and(generation_id.is.null,year.gte.${g.from},year.lte.${to}))`);
          genApplied = true;
        }
      }catch(e){ /* fallback ниже */ }
    }
    if(!genApplied) p.set("generation_id", `eq.${generation}`);
  }

  const numFilters = [
    ["yearFrom", "year", "gte"], ["yearTo", "year", "lte"],
    ["bidFrom", tab === "archived" ? "final_bid" : "current_bid", "gte"], ["bidTo", tab === "archived" ? "final_bid" : "current_bid", "lte"],   // архив: «цена» = цена продажи (04.12.2026)
    ["buyNowFrom", "buy_now", "gte"], ["buyNowTo", "buy_now", "lte"],
    ["mileageFrom", "odometer_mi", "gte"], ["mileageTo", "odometer_mi", "lte"]
  ];
  for(const [from, col, op] of numFilters){
    const v = query.get(from);
    if(v && /^\d+$/.test(v)) ands.push(`${col}.${op}.${v}`);
  }
  {
    const eng = parseEngineRange(query);
    if(eng.from != null || eng.to != null){
      const engParts = ["engine_l.gt.0"];
      if(eng.from != null) engParts.push(`engine_l.gte.${eng.from}`);
      if(eng.to != null) engParts.push(`engine_l.lte.${eng.to}`);
      // Электромобили без двигателя (объём 0) не должны пропадать, если человек сам выбрал топливо «Электро» вместе с ограничением объёма
      const wantsEv = String(query.get("fuel") || "").split(",").includes("2");
      if(wantsEv) ands.push(`or(and(${engParts.join(",")}),${fxOk ? "fuel_x.eq.2," : ""}fuel_id.eq.2)`);
      else engParts.forEach(x => ands.push(x));
    }
  }
  const kmFrom = query.get("mileageFromKm"), kmTo = query.get("mileageToKm");
  if(kmFrom && /^\d+$/.test(kmFrom)) ands.push(`odometer_mi.gte.${Math.round(Number(kmFrom) * 0.621371)}`);
  if(kmTo && /^\d+$/.test(kmTo)) ands.push(`odometer_mi.lte.${Math.round(Number(kmTo) * 0.621371)}`);

  const enumFilters = [["fuel","fuel_id"],["body","body_id"],["transmission","transmission_id"],["drive","drive_id"],["condition","condition_id"],["color","color_id"],["cylinders","cylinders"],["vehicleType","vehicle_type_id"]];
  for(const [from, col] of enumFilters){
    if(from === "fuel") continue;   // топливо — ниже: по реальному типу силовой установки (fuel_x), фид путает гибриды и plug-in
    const v = String(query.get(from) || "").replace(/[^0-9,]/g, "");
    const ids = v.split(",").filter(Boolean);
    if(ids.length === 1) p.set(col, `eq.${ids[0]}`);
    else if(ids.length > 1) p.set(col, `in.(${ids.join(",")})`);   // мультивыбор
  }
  // Тип продавца (07.11.2026): 1 страховая · 2 не страховая · 3 прокат — колонка api_lots.seller_kind (миграция 20261107_seller_kind.sql);
  // без колонки фильтр молча игнорируется (выдача как без него).
  {
    const sk = String(query.get("sellerKind") || "").replace(/[^0-9,]/g, "").split(",").filter(x => /^[1-3]$/.test(x));
    if(sk.length && await sellerKindReady()) p.set("seller_kind", sk.length === 1 ? `eq.${sk[0]}` : `in.(${sk.join(",")})`);
  }
  // Бюджет «под ключ» (клиент считает точно): здесь только необходимое условие — ставка или выкуп не выше бюджета минус минимум доставки/сборов
  const budgetQ = query.get("budget");
  if(budgetQ && /^\d{4,7}$/.test(budgetQ) ){
    const cap = Math.max(0, Number(budgetQ) - 1200);
    ands.push(`or(current_bid.is.null,current_bid.lte.${cap},and(buy_now.gt.0,buy_now.lte.${cap}))`);
  }
  // Топливо. fuel_x — реальный тип по VIN (NHTSA vPIC): 1 дизель · 2 электро · 3 гибрид · 4 бензин · 5 plug-in гибрид; пока лот не определён (null) — fuel_id фида.
  // Для ещё не определённых «plug-in» ищем по названию теми же правилами, что isPluginHybrid в calc-core.js. Старый параметр phev=1 = «+ plug-in».
  {
    let fids = [...new Set(String(query.get("fuel") || "").replace(/[^0-9,]/g, "").split(",").filter(x => /^[1-5]$/.test(x)))];
    if(query.get("phev") === "1" && !fids.includes("5")) fids.push("5");
    if(fids.length){
      const phevExpr = "or(title.imatch.plug.?in,title.ilike.*phev*,title.imatch.\\m4xe\\M,title.imatch.\\me[- ]?hybrid,title.ilike.*energi*,title.ilike.*recharge*,title.ilike.*iperformance*,title.ilike.*h+*,"
        + "and(title.ilike.*toyota*,title.imatch.\\mprime\\M),and(or(title.ilike.*bmw*,title.ilike.*mercedes*),title.imatch.\\d\\d\\d?x?e\\M),"
        + "and(title.ilike.*mitsubishi*,title.ilike.*outlander*),and(title.ilike.*mazda*,title.imatch.cx.?[79]0),and(title.ilike.*volvo*,year.gte.2016),"
        + "and(title.ilike.*lexus*,title.imatch.nx.?450,year.gte.2022),and(title.ilike.*lexus*,title.imatch.rx.?450,year.gte.2023))";
      const legacy = [];   // для строк без fuel_x (или пока колонки нет)
      const feedIds = fids.filter(x => x !== "5" && x !== "3");
      if(fids.includes("3") && fids.includes("5")) feedIds.push("3");
      else if(fids.includes("3")) legacy.push("and(fuel_id.eq.3," + "title.not.imatch.plug.?in,title.not.ilike.*phev*,title.not.imatch.\\m4xe\\M)");
      else if(fids.includes("5")) legacy.push(`and(fuel_id.eq.3,${phevExpr})`);
      if(feedIds.length) legacy.push(`fuel_id.in.(${feedIds.join(",")})`);
      const legacyExpr = legacy.length === 1 ? legacy[0] : `or(${legacy.join(",")})`;
      if(fxOk) ands.push(`or(fuel_x.in.(${fids.join(",")}),and(fuel_x.is.null,${legacyExpr}))`);
      else ands.push(legacyExpr.startsWith("or(") || legacyExpr.startsWith("and(") ? legacyExpr : `or(${legacyExpr})`);
    }
  }
  // Без лотов, запрещённых к экспорту: Гавайи, топляки и гибриды со Storm Damage (те же правила, что exportBan на клиенте)
  if(query.get("noBan") === "1"){
    // 30.09.2026 (аудит кода): клиентский exportBan() ловит Гавайи ЕЩЁ и по названию города в строке
    // локации (Honolulu/Kapolei/Kahului/Hilo/Wailuku/Lihue — тот же regex, что в auctions.js), а этот
    // серверный фильтр проверял ТОЛЬКО state_code. У части лотов state_code бывает пуст/неверен (та же
    // категория проблем, что чинил yardFix) — «Скрыть запрещённые к экспорту» мог показать лот, который
    // клиент на странице лота тут же помечает как запрещённый. location — только в payload (не флэт-колонка).
    ands.push("or(state_code.neq.hi,state_code.is.null)");
    for(const city of ["Hawaii", "Honolulu", "Kapolei", "Kahului", "Hilo", "Wailuku", "Lihue"]) ands.push(`payload->>location.not.ilike.*${city}*`);
    // 21.12.2026 (Федор): топляки не торгуем вообще (любая страна) + гибрид/мягкий гибрид/plug-in со Storm Damage — запрет вывоза из США.
    // Зеркалит exportBan() на клиенте: тип по fuel_x (vPIC; 3 гибрид · 5 plug-in · fuel_src 4 = mild), пока null — fuel_id фида.
    ands.push("or(damage.is.null,damage.not.ilike.*water*)", "or(damage.is.null,damage.not.ilike.*flood*)", "or(document.is.null,document.not.ilike.*flood*)");
    const notHybridExpr = fxOk
      ? "or(and(fuel_x.in.(1,2,4),or(fuel_src.is.null,fuel_src.neq.4)),and(fuel_x.is.null,or(fuel_id.is.null,fuel_id.neq.3)))"
      : "or(fuel_id.is.null,fuel_id.neq.3)";
    ands.push(`or(country.eq.ca,damage.is.null,damage.not.ilike.*storm*,${notHybridExpr})`);
  }
  // Статус лота (мультивыбор): 10 скоро торги · 3 в продаже · 4 на одобрении · 6 продан · 8 не продан
  const stIds = String(query.get("lotStatus") || "").replace(/[^0-9,]/g, "").split(",").filter(x => x && x !== "8");
  if(stIds.length){
    ["status_id"].forEach(k => p.delete(k));
    for(let i = ands.length - 1; i >= 0; i--) if(/status_id/.test(ands[i])) ands.splice(i, 1);
    p.set("status_id", stIds.length === 1 ? `eq.${stIds[0]}` : `in.(${stIds.join(",")})`);
    // «Продан/не продан» реальны только у ПРОШЕДШИХ торгов: фид метит sold и будущие лоты с пред-ставкой.
    const past = stIds.filter(x => x === "6" || x === "8"), live = stIds.filter(x => x !== "6" && x !== "8");
    if(past.length){
      for(let i = ands.length - 1; i >= 0; i--) if(/^sale_date\./.test(ands[i]) || /^or\(sale_date/.test(ands[i])) ands.splice(i, 1);
      p.delete("archived");
      const nowIso = new Date().toISOString();
      if(live.length){
        p.delete("status_id");
        ands.push(`or(and(status_id.in.(${past.join(",")}),sale_date.lte.${nowIso}),and(status_id.in.(${live.join(",")}),archived.eq.false))`);
      }else{
        ands.push(`sale_date.lte.${nowIso}`);
      }
    }
  }

  const dmgTerms = damageTerms(query.get("damage"));
  if(dmgTerms.length === 1) p.set("damage", `ilike.*${dmgTerms[0]}*`);
  else if(dmgTerms.length > 1) ands.push(`or(${dmgTerms.map(t => `damage.ilike.*${t}*`).join(",")})`);
  const doc = query.get("document");
  if(doc) p.set("document", `ilike.*${pgEscape(doc)}*`);
  const state = query.get("state");
  if(state){
    // провинции Канады — состояние в базе хранится по-разному (код / название / только в тексте локации), см. server/ca-provinces.js
    const pf = require("../server/ca-provinces").provinceFilter(state);
    if(pf){ ands.push(pf); if(!query.get("country")) p.set("country", "eq.ca"); }
    else p.set("state_code", `eq.${pgEscape(state).toLowerCase()}`);
  }
  const countries = [...new Set(String(query.get("country") || "").toLowerCase().split(",").map(x => x.replace(/[^a-z]/g, "")).filter(x => x === "us" || x === "ca"))];
  if(countries.length === 1) p.set("country", `eq.${countries[0]}`);

  // Трейлеры убраны с сайта: исключаем из любых выдач без явного выбора типа
  if(!query.get("vehicleType")) ands.push("or(vehicle_type_id.neq.3,vehicle_type_id.is.null)");
  // Лодки / гидроциклы: оба лежат в типе 7 (body=boat), делим по названию (server/watercraft.js)
  if(query.get("wc")) ands.push(...require("../server/watercraft").filterConds(String(query.get("wc"))));

  // Статусы продажи фильтруем по нормализованному payload.
  // JSON-путь внутри and=() PostgREST не принимает — только отдельным параметром.
  const saleSel = parseSaleList(query);
  if(saleSel.length === 1){
    if(saleSel[0] === "timed") p.set("payload->>timed", "eq.true");
    if(saleSel[0] === "no_reserve") p.set("payload->>saleStatusKey", "eq.no_reserve");
    if(saleSel[0] === "on_approval") p.set("status_id", "eq.4");
  }else if(saleSel.length > 1){
    // Несколько статусов = ИЛИ; JSON-путь работает в верхнеуровневом or=(…) (в and=(…) — нет)
    p.set("or", `(${saleSel.map(x => x === "timed" ? "payload->>timed.eq.true" : x === "no_reserve" ? "payload->>saleStatusKey.eq.no_reserve" : "status_id.eq.4").join(",")})`);
  }

  const q = query.get("q");
  const vin = query.get("vin");
  const name = query.get("name");
  if(q && /^\d{6,10}$/.test(q)) p.set("lot", `eq.${q}`);
  else if(q) ands.push(`or(vin.ilike.*${pgEscape(q)}*,title.ilike.*${pgEscape(q)}*)`);
  if(vin) p.set("vin", `ilike.*${pgEscape(vin).replace(/_/g, "")}*`);
  if(name){
    // Умный поиск: каждое слово должно начинаться с границы слова в названии (x5 находит «X5 xDrive», но не «Ex500»); порядок слов не важен
    const words = String(name).split(/\s+/).map(w => w.replace(/[(),*%\\"]/g, "")).filter(Boolean).slice(0, 6);
    words.forEach(w => ands.push(`title.imatch.\\m${w.replace(/[.+?^${}|[\]]/g, "\\$&")}`));
  }

  const dateFrom = query.get("auctionDateFrom");
  const dateTo = query.get("auctionDateTo");
  if(dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) ands.push(`sale_date.gte.${dateFrom}T00:00:00Z`);
  // dateTo приходит от клиента уже сдвинутым на +1 день (так нужно live-API) → верхняя граница ИСКЛЮЧАЮЩАЯ,
  // иначе в выдачу попадал лишний день, а клиентский фильтр его срезал (страница < 30, total завышен).
  if(dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) ands.push(`sale_date.lt.${dateTo}T00:00:00Z`);
  if(query.get("withoutSaleDate") === "1") p.set("sale_date", "is.null");

  if(ands.length) p.set("and", `(${ands.join(",")})`);

  // «Статус продажи» (Timed / без резерва / на утверждении) относится к ТОРГАМ — только лоты с назначенной датой. Недатированный
  // сток «на площадке» (295k лотов Copart pure_sale) под «Без резерва» — не аукцион и делал счёт неподъёмным (точный count 9с,
  // оценка планировщика 2321 при реальных ~295k); Timed всегда датирован. Заменяем «дата ИЛИ без даты» на просто «дата ≥ …».
  const hasSaleStatus = !!query.get("saleStatus");
  if(hasSaleStatus){
    for(let i = 0; i < ands.length; i++){
      const m = ands[i].match(/^or\(sale_date\.gte\.([^,]+),sale_date\.is\.null\)$/);
      if(m) ands[i] = `sale_date.gte.${m[1]}`;
    }
    datedOnlyFull = null;
  }
  const wantsPastTab = tab === "sold" || tab === "archived";
  // ⚠️ Никаких «.asc.nullslast»: для ASC в Postgres NULLS LAST и так по умолчанию, а с явным NULLS LAST PostgREST
  // получал план без индекса (замер 23.09.2026 01:08: 2.6с против 125мс на том же запросе). Это и было «каталог 8с → live».
  const sortMap = {
    soon:wantsPastTab ? "sale_date.desc" : "sale_date.asc",   // архив: только что сыгравшие — первыми
    smart:wantsPastTab ? "sale_date.desc" : undefined,
    // date_desc: на общем каталоге набор уже без NULL (datedOnly) — «DESC NULLS LAST» индекс не обслуживает,
    // сортировка 600k строк в памяти → 8с-таймаут → live-фолбэк (782k «лотов» с Кореей). Недатированные — хвостом.
    date_asc:"sale_date.asc", date_desc:datedOnly ? "sale_date.desc" : "sale_date.desc.nullslast",
    year_asc:"year.asc", year_desc:"year.desc",
    // desc БЕЗ nullslast: NULL-ы уже отсечены фильтром выше, а «DESC NULLS LAST» обычный btree-индекс
    // обслужить не может → сортировка 600k строк в памяти → таймаут → live-фолбэк на 10 секунд.
    mileage_asc:"odometer_mi.asc", mileage_desc:"odometer_mi.desc",
    price_asc:tab === "archived" ? "final_bid.asc" : "current_bid.asc", price_desc:tab === "archived" ? "final_bid.desc" : "current_bid.desc",   // архив — по цене продажи
    buy_now_asc:"buy_now.asc", buy_now_desc:"buy_now.desc",
    deal_best:"deal_pct.desc.nullslast"   // «Самые выгодные» (только с deal=1)
  };
  // В каталоге показываем ВСЁ, что даёт API (решение Федора, 22.09.2026): никаких отсечений по
  // «пробегу 0», «году 0», дешёвому Buy Now и т.п. — скрывать часть лотов можно только в
  // «Рекомендованных» (smart). Единственное техническое: у DESC-сортировок NULL-значения выносим
  // в «хвост» отдельным запросом (см. ниже) — «ORDER BY x DESC NULLS LAST» обычный индекс не
  // обслуживает, и сортировка 600k строк в памяти уходила в таймаут. Лоты при этом НЕ теряются.
  const sortQ = query.get("sort") || "";
  // Сортировка по значению идёт по РЕАЛЬНЫМ значениям всего каталога (Федор 23.09.2026: «сортировка из общего каталога»):
  // «годные» лоты — в основном запросе, лоты без значения/с мусором (год 0 у 17k лотов, пробег 1.6 млрд миль, нет цены выкупа) —
  // хвостом, после всех годных. Лоты не теряются (правило «каталог показывает всё»), но не стоят в начале сортировки:
  // раньше «Цена выкупа 1-9» открывалась лотами вообще без выкупа, «Год 1-9» — лотами с годом 0.
  const TAIL_SPEC = {
    year_desc:   {ok:"year.not.is.null", miss:"year.is.null"},
    year_asc:    {ok:"year.gte.1940", miss:"or(year.is.null,year.lt.1940)"},   // год 0/1/76/206/1900 — мусор фида (17k лотов)
    mileage_desc:{ok:"odometer_mi.lte.500000", miss:"or(odometer_mi.is.null,odometer_mi.gt.500000)"},   // >500k миль (~2k лотов) — мусор/заглушки (999999)
    buy_now_desc:{ok:"buy_now.not.is.null", miss:"buy_now.is.null"},
    buy_now_asc: {ok:"buy_now.gt.0", miss:"or(buy_now.is.null,buy_now.lte.0)"},
    price_desc:  {ok:"current_bid.not.is.null", miss:"current_bid.is.null"},
    price_asc:   {ok:"current_bid.gt.0", miss:"or(current_bid.is.null,current_bid.lte.0)"},
  };
  const tailSpec = (tab === "archived" && /^price_(asc|desc)$/.test(sortQ)) ? null : (TAIL_SPEC[sortQ] || null);   // в архиве final_bid>0 у всех — хвост не нужен
  const nullTailCol = tailSpec ? sortQ : "";
  if(tailSpec) ands.push(tailSpec.ok);
  // Архив по цене: в фиде есть мусорные «продажи» (повтор $777 725 — резерв/заглушка попали в финал) — при сортировке по цене отсекаем >$500k,
  // иначе они стоят первыми. Без сортировки по цене ничего не прячем (правило «показываем всё»).
  if(tab === "archived" && /^price_(asc|desc)$/.test(sortQ)) ands.push("final_bid.lt.500000", "final_bid.gte.25");   // $1 — тоже мусор фида
  // date_desc на общем каталоге: 11 лотов с «плейсхолдер»-датой 2030 года стояли первыми. Основной набор — до +120 дней,
  // хвост (вместе с недатированными) — всё, что дальше.
  const dateCap = (datedOnly && sortQ === "date_desc" && !query.get("auctionDateFrom") && !query.get("auctionDateTo")) ? new Date(Date.now() + 120 * 86400e3).toISOString() : "";
  if(dateCap) ands.push(`sale_date.lte.${dateCap}`);
  if(ands.length) p.set("and", `(${ands.join(",")})`);
  // 25.12.2026: «Дата аукциона 9-1» по большой модели (Honda Civic, 16k лотов) падала в 8-секундный таймаут: индекс (make_id, model_id, sale_date, id) читается
  // назад только с `id DESC`, а мы просили `id ASC` → полная сортировка выборки. Для датированного набора берём `id.desc` — тот же индекс, но без сортировки.
  const idTie = (sortQ === "date_desc" && datedOnly) ? "id.desc" : "id.asc";
  p.set("order", `${sortMap[query.get("sort") || "soon"] || sortMap.soon},${idTie}`);

  // Полный VIN (17 знаков): точное совпадение по индексу вместо ilike '%vin%' (seq-scan 600k строк → 8с → live-фолбэк с
  // пустым ответом), и БЕЗ ограничений вкладки — покупатель ищет машину, показываем все её заходы: живые и проданные, новые первыми
  // (Volvo XC60 YV4M12RC4T1297163: разобранной продана 25.08, собранной — 22.09 под другим номером лота).
  const vinFull = String(query.get("vin") || query.get("q") || "").trim().toUpperCase();
  if(/^[A-HJ-NPR-Z0-9]{17}$/.test(vinFull)){
    for(const k of [...p.keys()]) if(k !== "select") p.delete(k);
    p.set("vin", `eq.${vinFull}`);
    p.set("order", "sale_date.desc.nullslast,id.asc");
    datedOnly = false; pastTail = false;
  }
  const perPage = Math.min(100, Math.max(1, Number(query.get("per_page") || query.get("limit") || 50) || 50));
  const page = Math.max(1, Number(query.get("page") || 1) || 1);
  const offset = (page - 1) * perPage;
  const hasNarrowFilter = !!(dealOn || query.get("phev") === "1" || /(^|,)5(,|$)/.test(String(query.get("fuel") || "")) || query.get("make") || query.get("model") || query.get("generation") || query.get("vin") || query.get("q") || query.get("name"));
  // «Широкий» фильтр = любой параметр кроме служебных (вкладка/площадка/сортировка/страница) и без марки/модели/поиска.
  const NON_FILTER_KEYS = new Set(["tab", "auction", "sort", "page", "per_page", "limit", "lang", "_", "fresh", "action", "exactCount", "vehicleType", "debug"]);
  // 09.11.2026 (Федор: «квадрики — одна страница и всё»): тип техники кроме легковых (2 мото, 4 грузовые, 5 квадро, 7 спец.) —
  // маленькая выборка, а оценка планировщика (count=planned) по ней занижена в разы (73 против 367+) → страница 2 давала 416
  // и total из tabTotal-оценки. Такой тип считаем «широким фильтром»: точный счёт отдельным запросом (до 2.5с, иначе оценка),
  // выборка идёт с count=none.
  const vtNonCar = (() => { const v = String(query.get("vehicleType") || "").replace(/[^0-9]/g, ""); return !!v && v !== "1"; })();
  const hasBroadFilter = !hasNarrowFilter && ([...query.keys()].some(k => !NON_FILTER_KEYS.has(k)) || vtNonCar);
  let broadCountP = null, broadApprox = false;
  if(hasBroadFilter){
    // Счёт НЕ зависит от сортировки: убираем предикаты сортировки (годные значения, потолок даты) и возвращаем полный
    // предикат вкладки вместо «только датированные». Иначе total менялся при смене сортировки (167 → 277 у Timed).
    const cAnds = ands.filter(x => !(tailSpec && x === tailSpec.ok) && !(dateCap && x === `sale_date.lte.${dateCap}`))
      .map(x => (datedOnlyFull && x === datedOnlyFull[0]) ? datedOnlyFull[1] : x);
    const pc = new URLSearchParams(p); pc.delete("order"); pc.set("select", "id"); pc.set("and", `(${cAnds.join(",")})`);
    broadCountP = countRowsX(url, key, pc, query.get("exactCount") === "1" ? 9000 : 2500);
  }

  // Ленивый счёт (см. выше): только узкий поиск с выборкой «датированные + хвост без даты» и без сортировок с хвостом по другой колонке
  const exactWanted = query.get("exactCount") === "1";
  let lazyKey = null, lazyHit = null, lazyProbeP = null;
  if(hasNarrowFilter && datedOnly && !tailSpec && !dateCap){
    lazyKey = countCacheKey(p, ands);
    if(!exactWanted){
      lazyHit = await readCountCache(lazyKey);
      if(lazyHit == null && COUNT_PROBE_ON) lazyProbeP = probeCount(url, key, p, ands);
    }
  }
  const lazyMode = !!lazyKey && !exactWanted;
  let totalApprox = false, tailFailed = false;

  const controller = new AbortController();
  // 8с: с индексами обычный запрос ~0.1–1.5с; но редкий тяжёлый (дефолтная
  // выдача без фильтра) может дойти до 5с — лучше отдать полные данные из базы
  // (ответ кэшируется CDN на 15 мин, посетитель ждёт только первый раз), чем
  // уйти на неполный live-API и заодно трипнуть circuit breaker.
  const timer = setTimeout(() => controller.abort(), 8000);
  let response;
  T.q = p.toString().slice(0, 400); T.mainStart = Date.now() - T.t0;
  try{
    response = await fetch(`${url}/rest/v1/api_lots?${p}`, {
      headers:{
        apikey:key,
        authorization:`Bearer ${key}`,
        // Архив: точный счётчик — выборка ограничена проданными (~50k, частичный индекс), а estimated после
        // массовой чистки без ANALYZE врал в 50 раз («Архив 1k» при 49k продаж).
        // 23.09.2026 01:00: count=estimated у PostgREST = СНАЧАЛА точный count по всей выборке (600k строк → 5–15с!),
        // и только потом решение «взять оценку». Сам range-запрос без count — 165мс. Поэтому: без фильтров — только
        // оценка планировщика (planned, ~200мс), с маркой/моделью/поиском — точный count (выборка маленькая).
        prefer:lazyMode ? "count=none" : hasNarrowFilter ? "count=exact" : hasBroadFilter ? "count=none" : "count=planned",
        range:`${offset}-${offset + perPage - 1}`,
        "range-unit":"items"
      },
      signal:controller.signal
    });
  }finally{ clearTimeout(timer); T.main = Date.now() - T.t0; }
  // 416 = PostgREST «диапазон вне результата»: запрошена страница дальше конца
  // выборки (мало лотов по фильтру, клиент листает). Это НЕ сбой базы — отдаём
  // корректную пустую страницу с total из Content-Range. Раньше бросали ошибку →
  // «searchFromDb fallback: 416» в логах и лишний медленный live-запрос (60 раз
  // за 15 минут в алерте Vercel 14.09.2026).
  const total416 = response.status === 416 ? (Number((response.headers.get("content-range") || "*/0").split("/").pop()) || 0) : 0;
  // 25.12.2026: при сортировке с «хвостом» (цена/год/пробег: лоты без значения идут после годных) страница за пределами основной выборки — не пустая, а начало хвоста
  // (раньше Lincoln Nautilus по цене: 18 лотов со ставкой, 350 без — страницы 2+ приходили пустыми при total 368)
  if(response.status === 416 && !datedOnly && !tailSpec){
    return {_db:true, items:[], total:total416 || (broadCountP ? await broadCountP.catch(() => 0) : 0), page, perPage, _source:"db"};
  }
  if(!response.ok && response.status !== 416) throw new Error(`lots db search failed: ${response.status}`);
  let rows = response.status === 416 ? [] : await response.json();
  let total = response.status === 416 ? total416 : (Number((response.headers.get("content-range") || "*/0").split("/").pop()) || rows.length);
  let totalIsFull = false;
  if(lazyMode){
    const floor = offset + rows.length;
    if(lazyHit != null){ total = Math.max(lazyHit, floor); totalIsFull = true; }
    else{
      const pr = !lazyProbeP ? null : await Promise.race([lazyProbeP, new Promise(r => setTimeout(() => r(null), 1200))]);   // дольше не ждём: страница важнее числа
      if(pr && pr.len <= 1000){ total = Math.max(pr.len, floor); }                       // датированных мало — число точное, хвост без даты добавится ниже
      else if(pr){ total = Math.max(1000, floor); totalIsFull = true; totalApprox = true; }   // нашлась 1001-я строка: «1000+» — правда
      else{ total = floor + (rows.length >= perPage ? 1 : 0); totalApprox = rows.length >= perPage ? "pending" : false; totalIsFull = !!totalApprox; }   // «pending» — число неизвестно, клиент покажет «…» и запросит точное   // не успели: честно «не меньше N»
    }
  }
  if(broadCountP){
    const bc = await broadCountP.catch(() => ({n:0, exact:false}));
    const n = bc.n;
    if(!bc.exact) broadApprox = true;
    // 28.10.2026 (Федор, Канада+2018+Water/Flood: сайт показал «2 лота найдено», хотя сама же
    // страница вернула 50 реальных строк) — countRows() на «широких» фильтрах иногда ошибается
    // (планировщик Postgres недооценивает редкие комбинации колонок/ilike, тот же класс бага, что
    // уже ловили на Timed/no_reserve, см. выше). total НЕ МОЖЕТ быть меньше числа строк, которые уже
    // реально лежат у нас в руках на этой странице — клампим снизу (`offset + rows.length`),
    // независимо от того, что вернул countRows (0, заниженная оценка или вовсе ничего).
    const floor = offset + rows.length;
    total = Math.max(n, floor);
    totalIsFull = n >= floor;
    // Страница полная, а счёт не больше уже виденного — дальше точно что-то есть (иначе пейджер обрывался на текущей странице).
    if(rows.length >= perPage && total <= floor){ total = floor + 1; totalIsFull = false; }
  }
  // Общий каталог шёл только по датированным (быстрый range-scan). Недатированные «Future»
  // добавляем отдельным дешёвым запросом (sale_date IS NULL — тот же индекс): в счётчик всегда,
  // в выдачу — когда датированные закончились (глубокие страницы). Сбой хвоста не критичен.
  // Явный диапазон дат — недатированные лоты в выдачу не подмешиваем (раньше хвост «без даты» шёл и при фильтре по датам).
  const hasDateRange = !!(query.get("auctionDateFrom") || query.get("auctionDateTo"));
  const dateTail = !hasDateRange && !hasSaleStatus && ((datedOnly && (query.get("sort") || "soon").match(/^(soon|smart|date_asc|date_desc)$/)) || (pastTail && (query.get("sort") || "soon").match(/^(soon|smart|date_desc)$/)));
  if(dateTail || tailSpec){
    try{
      const p2 = new URLSearchParams(p);
      const ands2 = dateTail
        ? ands.filter(x => !x.startsWith("sale_date.gte.") && !x.startsWith("sale_date.lte.") && !(datedOnlyFull && (x === datedOnlyFull[0] || x === datedOnlyFull[1])))
        : ands.filter(x => x !== tailSpec.ok);
      ands2.push(dateTail ? (dateCap ? `or(sale_date.is.null,sale_date.gt.${dateCap})` : "sale_date.is.null") : tailSpec.miss);
      p2.set("and", `(${ands2.join(",")})`);
      p2.set("order", "id.asc");
      const need = Math.max(0, perPage - rows.length);
      // 25.12.2026 (Федор: «страницы 2, 3, 4 — одни и те же машины», Lincoln Nautilus): смещение хвоста = номер строки МИНУС число лотов ОСНОВНОЙ выборки
      // (датированных). Раньше брали `total`, но он бывает полным числом (с хвостом, из кэша счёта) или просто `offset + rows.length` (count=none) —
      // на страницах 3+ смещение выходило ≤ 0, и хвост каждый раз читался с начала: те же 30 лотов под разными номерами страниц.
      let datedCount = -1;
      if(rows.length > 0 && rows.length < perPage) datedCount = offset + rows.length;      // основная выборка кончилась на этой странице — число точное
      else if(rows.length === 0 && offset === 0) datedCount = 0;
      else if(rows.length === 0){                                                           // страница целиком за пределами основной выборки — считаем её отдельно
        try{
          const pcm = new URLSearchParams(p); pcm.delete("order"); pcm.set("select", "id");
          const cm = await countRowsX(url, key, pcm, 4000);
          if(cm.exact && cm.n >= 0) datedCount = cm.n;
        }catch(_){}
      }
      const off2 = datedCount >= 0 ? Math.max(0, offset - datedCount) : Math.max(0, offset - total);
      // Хвост нужен только на глубоких страницах; счётчик недатированных кэшируем на 6ч
      // (ключ = набор фильтров) — иначе второй запрос добавлял 1–4с к каждой странице.
      const tailKey = p2.toString();
      const tc = undatedCountCache.get(tailKey);
      if(need === 0 && tc && Date.now() - tc.at < 6 * 3600e3){ if(!totalIsFull) total += tc.n; throw null; }
      // Страница уже полная (need === 0): хвост нужен только ради счётчика — считаем в фоне, ответ не ждёт (кэш на 6ч).
      const runTail = async () => {
        const ctrl2 = new AbortController();
        const t2 = setTimeout(() => ctrl2.abort(), exactWanted ? 7000 : 3000);   // точный счёт для кнопки «Показать N» ждём дольше: иначе недатированные теряются и число занижено (173 → 20)
        let r2;
        try{
          r2 = await fetch(`${url}/rest/v1/api_lots?${p2}`, {
            headers:{apikey:key, authorization:`Bearer ${key}`, prefer:hasNarrowFilter ? "count=exact" : "count=planned",
              range:`${off2}-${off2 + Math.max(need, 1) - 1}`, "range-unit":"items"},
            signal:ctrl2.signal
          });
        }finally{ clearTimeout(t2); }
        if(!(r2 && (r2.ok || r2.status === 416))) tailFailed = true;
        if(r2 && (r2.ok || r2.status === 416)){
          const undated = Number((r2.headers.get("content-range") || "*/0").split("/").pop()) || 0;
          if(r2.ok && need > 0){ const extra = await r2.json(); rows = rows.concat(extra.slice(0, need)); }
          if(!totalIsFull) total = datedCount >= 0 ? datedCount + undated : total + undated;   // датированные известны точно — total не «плывёт» по страницам (368 → 388 → 418…)
          undatedCountCache.set(tailKey, {n:undated, at:Date.now()});
          if(undatedCountCache.size > 200) undatedCountCache.delete(undatedCountCache.keys().next().value);
        }
      };
      // С маркой/моделью/поиском счётчик хвоста входит в total страницы (у BMW 3 — сотни лотов без даты), поэтому там ждём.
      if(need === 0 && (!hasNarrowFilter || (lazyMode && totalIsFull))){ runTail().catch(() => {}); if(!totalIsFull && tc) total += tc.n; throw null; }
      await runTail();
    }catch(e){ if(e) tailFailed = true; /* без хвоста — отдаём датированные (null = взяли счётчик из кэша) */ }
  }
  T.tail = Date.now() - T.t0;
  if(broadApprox && !totalApprox) totalApprox = exactWanted ? true : "pending";   // широкий фильтр: точный счёт не успел — оценка планировщика не итог
  if(lazyMode && lazyHit == null && !totalApprox && tailFailed) totalApprox = "pending";
  else if(exactWanted && tailFailed && !totalApprox) totalApprox = true;   // точный счёт без хвоста «без даты» — это нижняя граница («N+»), а не итог   // число датированных точное, а счёт без даты не успел — не выдаём заниженное за настоящее
  // Вкладка без фильтров: единый счётчик, не зависящий от сортировки (см. tabTotal).
  // vehicleType — тоже «без фильтров»: список «Автомобили» берёт то же число, что витрина (533k), а не оценку своего запроса (511k).
  const FILTER_FREE = new Set(["tab", "auction", "sort", "page", "per_page", "limit", "lang", "_", "fresh", "action", "exactCount", "vehicleType"]);
  const vtQ = String(query.get("vehicleType") || "").replace(/[^0-9]/g, "");
  const unfiltered = [...query.keys()].every(k => FILTER_FREE.has(k)) && ["all", "soon", "buy_now", "archived"].includes(tab) && (!vtQ || (tab === "all" && vtQ === "1"));
  // tabTotal — только оценки планировщика (~200мс каждая), поэтому ждём: иначе первый ответ инстанса показывал
  // оценку основного запроса (564k), а следующий — tabTotal (599k), и число «прыгало» между инстансами.
  if(unfiltered){
    const t = await tabTotal(tab, query.get("auction"), vtQ || undefined).catch(() => 0);
    // buy_now: оценка «без даты» у планировщика иногда 0 (частичного индекса под Buy Now пока нет) — не занижаем.
    if(t > 0) total = tab === "buy_now" ? Math.max(t, total) : t;
  }
  // Архив: период (+площадка) без других фильтров — точное число из снимка вместо оценки планировщика (05.12.2026)
  if(tab === "archived" && (query.get("auctionDateFrom") || query.get("auctionDateTo")) && [...query.keys()].every(k => FILTER_FREE.has(k) || k === "auctionDateFrom" || k === "auctionDateTo" || k === "debug")){
    const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const fr = query.get("auctionDateFrom"), to2 = query.get("auctionDateTo") || tomorrow;
    const auc2 = /^(copart|iaai)$/i.test(String(query.get("auction") || "")) ? String(query.get("auction")).toLowerCase() : "all";
    const t = fr ? await archRangeTotal(auc2, fr, to2) : null;
    if(t != null && t > 0){ total = Math.max(t, offset + rows.length); totalIsFull = true; }
  }
  // Копии продаж перевыставленных под тем же номером лотов — понижаем и убираем из выдачи (архив, поиск по VIN).
  if(lazyKey && !tailFailed && (exactWanted || (lazyMode && lazyHit == null && !totalApprox))) writeCountCache(lazyKey, total);   // точное (старым путём или малая выборка) — в кэш
  try{ const before = rows.length; rows = await demoteRelistedCopies(rows); total = Math.max(0, total - (before - rows.length)); }catch(_){}
  return {
    _db:true,
    items:rows.filter(r => r.payload && !(_vtRare && (/^copart-99\d{7}$/.test(String(r.id || "")) || (tab !== "archived" && Number(r.payload.statusId) === 6)))).map(r => { const l = sanitizeStoredLot(r.payload); l.title = powertrain.cleanTitle(l.title); if(r.fuel_x){ l.fuelKind = r.fuel_x; l.fuelSrc = r.fuel_src || 0; } if(r.deal_mask){ l.deal = {mask:r.deal_mask, pct:r.deal_pct || 0, lo:r.deal_lo || 0, hi:r.deal_hi || 0}; } if(r.vin_trim !== undefined && r.vin_trim !== null){ l.title = powertrain.fullTitle(l.title, {trim:r.vin_trim, kind:l.fuelKind === 3 && l.fuelSrc !== 4 ? 3 : l.fuelKind}); } return l; }),
    total,
    ...(totalApprox ? {totalApprox} : {}),
    page,
    perPage,
    _source:"db"
  };
}

// ================= Сопоставимые продажи (action=comps) =================
// Оценка рынка и прогноз ставки по РЕАЛЬНЫМ проданным лотам той же модели с
// фильтром по топливу, году и пробегу (медиана устойчивее к выбросам, чем
// среднее). Тянет проданные лоты из api_lots и фильтрует тирами от узкого к
// широкому — берём первый тир с достаточным числом сопоставимых.
// 5 = plug-in гибрид — отдельно от обычного гибрида (3), как в fuel_x (см. «Тип силовой установки по VIN»).
// До 27.09.2026 phev маппился на 3 (тогда fuel_x ещё не было, а «сырой» fuel_id фида не различает plug-in) —
// из-за этого при поиске похожих продаж plug-in лот сравнивался с обычными гибридами, а не со своими.
const FUEL_TEXT_TO_ID = {
  gasoline:4, petrol:4, gas:4, "бензин":4, benzina:4,
  diesel:1, "дизель":1, motorina:1,
  hybrid:3, "гибрид":3, hibrid:3,
  phev:5, "plug-in":5, plugin:5,
  electric:2, ev:2, "электро":2, "электрический":2
};
function fuelTextToId(v){
  const raw = String(v || "").trim().toLowerCase();
  if(/^\d+$/.test(raw)) return Number(raw);
  return FUEL_TEXT_TO_ID[raw] || 0;
}
function median(arr){
  if(!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
function percentile(arr, pct){
  if(!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((pct / 100) * (s.length - 1))))];
}
// «Утиль» — машины, которые к нам не возят и которые занижают медиану: не
// восстановимые по титулу или уничтоженные типом повреждения. ВАЖНО: обычный
// Salvage/Rebuildable/Clear и даже Rollover/All Over — нормальные восстановимые
// авто (их и импортируют), их НЕ трогаем. Отсекаем только настоящий хлам.
const JUNK_TITLE = /non-?repairable|cert(ificate)?\s*of\s*destruction|junk|parts?\s*only|for\s*parts|dismantle|scrap|destroyed|bill\s*of\s*sale/i;
const JUNK_DAMAGE = /burn|flood|water|biohazard/i;
function isJunkLot(l){
  const t = (safeName(l && l.title) + " " + safeName(l && l.detailed_title)).toLowerCase();
  if(JUNK_TITLE.test(t)) return true;
  const d = (safeName(l && l.damage && l.damage.main) + " " + safeName(l && l.damage && l.damage.second)).toLowerCase();
  if(JUNK_DAMAGE.test(d)) return true;
  return false;
}
// «Тяжёлые» — структурно разбитые (перевёртыш, всё вокруг, рама, лонжерон): цену
// уводят вниз и это не «нормальная восстановимая» машина. Исключаем из оценки.
const HEAVY_DAMAGE = /all over|roll\s?over|undercarriage|frame|total loss|strip/i;
function isHeavyLot(l){
  const d = (safeName(l && l.damage && l.damage.main) + " " + safeName(l && l.damage && l.damage.second)).toLowerCase();
  return HEAVY_DAMAGE.test(d);
}
// Сырой пул проданных зависит ТОЛЬКО от марки+модели, а comps дёргается на
// каждом лоте (год/пробег/топливо разные → разные ключи ответа). Без этого
// кэша тяжёлая выгрузка архива (~1МБ/страница, ~5–10с) повторялась бы на каждом
// лоте одной модели и упиралась в 12с-abort → ok:false. Кэшируем пул на 30 мин.
const soldPoolCache = new Map();
const modelStatsCache = new Map();
const SOLD_POOL_TTL = 30 * 60e3;
// Полная история проданных из НАШЕЙ базы api_lots (архив растёт — на 30.09.2026 уже 250k+ проданных
// лотов, топливо и повреждения отдельными колонками) — правильный источник comps, как своя БД у
// DreamBid/BidCars. Отделяет гибрид от бензина (fuel_id), чего агрегат не умеет.
// ⚠️ 07.10.2026: раньше брали ОДНУ страницу 0-1499 по sale_date.desc — по мере роста архива это значит
// «только самые свежие ~1500 продаж модели», и у популярных моделей (Camry/Civic/RAV4) это окно ужималось
// до нескольких недель: старые поколения вымывались из пула не потому что перестали продаваться, а потому
// что их обогнали недавние продажи ДРУГИХ поколений той же модели. Теперь листаем страницами (та же сортировка,
// нужна для стабильности между запросами — см. комментарий ниже), пока не наберём SOLD_POOL_MAX строк или не
// кончится бюджет времени — пул кэшируется на 30 мин (soldPoolCache), поэтому разовая более тяжёлая выгрузка
// амортизируется на всех лотов модели в этом окне.
// 06.12.2026 (Федор: «Jetta играют каждый день, а в статистике 20 похожих»): PostgREST у Supabase отдаёт НЕ БОЛЬШЕ 1000 строк за запрос (max-rows),
// а страница была 1500 → первая же страница (1000 < 1500) считалась «последней», и пул модели обрезался до 1000 самых свежих продаж
// (у Jetta — только с 11 ноября, 400 из 1902 продаж кузова). Страница = 1000, как лимит сервера.
const SOLD_POOL_PAGE = 1000;
const SOLD_POOL_MAX = 6000;
const SOLD_POOL_BUDGET_MS = 20000;
async function fetchSoldCompsFromDb(makeId, modelId, opts = {}){
  if(!(await lotsDbReady())) return null;
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if(!url || !key) return null;
  const p = new URLSearchParams();
  // 06.12.2026: поля из payload (ACV, подушки, ключи) нужны ТОЛЬКО диагностике compstest — выдёргивание JSON на каждой строке
  // делало страницу в 1000 строк медленной (холодный расчёт для Camry/Accord 11–16 с или таймаут). В обычном пути их не берём.
  p.set("select", "vin,auction,lot,country,year,fuel_id,fuel_x,odometer_mi,final_bid,generation_id,condition_id,damage,title,document,sale_date" + (opts.withAcv ? ",acv:payload->>estimatedRetailValue,airbags:payload->>airbags,keys:payload->>keys" : ""));
  p.set("make_id", `eq.${String(makeId).replace(/[^0-9]/g, "")}`);
  p.set("model_id", `eq.${String(modelId).replace(/[^0-9]/g, "")}`);
  p.set("archived", "eq.true");
  p.set("status_id", "eq.6");
  p.set("final_bid", "gt.0");
  // Без явного порядка Postgres может отдавать разные строки на разных запросах (обход растущей таблицы
  // без ORDER BY не гарантирует стабильный список) — задний план: живая оценка это не портит (берёт ВЕСЬ
  // ответ), а вот ?action=compstest каждый раз тестировал разные 400 строк из пула, давая несравнимые прогоны.
  p.set("order", "sale_date.desc,id.asc");   // id — стабильный порядок между страницами (без него при одинаковой дате строки дублировались/терялись на стыке)
  // Диапазон лет (для статистики лота — только кузов лота): та же глубина в 6000 строк покрывает больший срок по нужным годам
  if(opts.yearFrom) p.set("and", `(year.gte.${Number(opts.yearFrom) || 0},year.lte.${Number(opts.yearTo) || 2100})`);
  const t0 = Date.now();
  const rows = [];
  // Страницы грузим параллельно (по 3), а не по одной: холодный расчёт массовой модели был 11–17 с (6 страниц подряд)
  const getPage = async off => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try{
      const response = await fetch(`${url}/rest/v1/api_lots?${p}`, {
        headers:{apikey:key, authorization:`Bearer ${key}`, range:`${off}-${off + SOLD_POOL_PAGE - 1}`, "range-unit":"items"},
        signal:controller.signal
      });
      if(!response || !response.ok) return null;
      const page = await response.json();
      return Array.isArray(page) ? page : null;
    }catch(e){ return null; }finally{ clearTimeout(timer); }
  };
  const PAR = 3;
  for(let off = 0; off < SOLD_POOL_MAX && Date.now() - t0 < SOLD_POOL_BUDGET_MS; off += SOLD_POOL_PAGE * PAR){
    const offs = Array.from({length:PAR}, (_, k) => off + k * SOLD_POOL_PAGE).filter(o => o < SOLD_POOL_MAX);
    const pages = await Promise.all(offs.map(getPage));
    let last = false;
    for(const pg of pages){
      if(!pg){ last = true; break; }                 // сбой страницы — дальше глубже не идём (частичный пул лучше, чем ничего)
      rows.push(...pg);
      if(pg.length < SOLD_POOL_PAGE){ last = true; break; }   // дошли до конца — следующих страниц нет
    }
    if(last) break;
  }
  if(!rows.length) return null;
  const soldBefore = Date.now() - 12 * 3600e3;
  const out = [];
  for(const r of rows){
    const fb = Number(r.final_bid) || 0;
    if(fb <= 0) continue;
    const saleTs = r.sale_date ? Date.parse(r.sale_date) : NaN;
    if(Number.isFinite(saleTs) && saleTs > soldBefore) continue; // не берём ещё не отторгованные
    const titleTxt = `${r.title || ""} ${r.document || ""}`.toLowerCase();
    const dmgTxt = String(r.damage || "").toLowerCase();
    if(JUNK_TITLE.test(titleTxt) || JUNK_DAMAGE.test(dmgTxt)) continue;   // утиль не берём
    out.push({final_bid:fb, year:Number(r.year) || 0, odometer_mi:Number(r.odometer_mi) || 0,
      fuel_id:Number(r.fuel_id) || 0, fuel_x:Number(r.fuel_x) || 0, gen_id:Number(r.generation_id) || 0,
      run:Number(r.condition_id) === 0, heavy:HEAVY_DAMAGE.test(dmgTxt), dmg:String(r.damage || ""), doc:String(r.document || ""), title:String(r.title || ""), auction:String(r.auction || ""),
      lot:String(r.lot || ""), ca:String(r.country || "").toLowerCase() === "ca", date:String(r.sale_date || ""), vin:String(r.vin || "").toUpperCase(),
      acv:Number(r.acv) || 0, airbags:String(r.airbags || ""), keys:String(r.keys || "")});
  }
  // 22.12.2026 (Федор, Cadillac XT6 2024: в «Похожих проданных» шесть раз одна и та же белая машина с разными ценами): фид много раз ставил «продан» (пред-ставка) одному и тому же лоту,
  // который неделями перевыставлялся (VIN 1GYKPCRS7RZ719288: 48 заходов «не продан», реальная продажа одна — в июне), а синк писал каждый такой заход копией-продажей `-sДАТА`.
  // Один и тот же номер лота не может быть продан в разные дни несколько раз — такие лоты в выборку цен не берём вовсе (настоящая продажа среди них неотличима от призраков),
  // а одну и ту же машину (VIN), оставшуюся несколько раз, считаем один раз — по самой поздней продаже.
  const lotDays = new Map();
  for(const r of out){ const k = r.auction + "|" + r.lot; if(!lotDays.has(k)) lotDays.set(k, new Set()); lotDays.get(k).add(String(r.date).slice(0, 10)); }
  const byVin = new Map();
  const clean = [];
  for(const r of out){
    if(lotDays.get(r.auction + "|" + r.lot).size >= 2) continue;
    if(/^[A-HJ-NPR-Z0-9]{17}$/.test(r.vin)){
      const prev = byVin.get(r.vin);
      if(prev){ if(String(r.date) > String(prev.date)){ clean[clean.indexOf(prev)] = r; byVin.set(r.vin, r); } continue; }
      byVin.set(r.vin, r);
    }
    clean.push(r);
  }
  return clean.length ? clean : null;
}
async function fetchSoldComps(makeId, modelId, opts = {}){
  // 31.12.2026: make_id=0/model_id=0 — «не распознано», в базе это ~750 тыс. проданных лотов РАЗНЫХ машин (и ещё ~118 тыс. с NULL). Пул из них
  // не имеет смысла как «похожие продажи», а читает до 6000 строк с диска постранично (offset до 5000 → ~1,5 с на страницу, ~21 тыс. строк на пул).
  if(!(Number(makeId) > 0) || !(Number(modelId) > 0)) return null;
  const ck = `${makeId}:${modelId}` + (opts.yearFrom ? `:${opts.yearFrom}-${opts.yearTo || ""}` : "");
  const cc = soldPoolCache.get(ck);
  if(cc){
    if(cc.promise) return cc.promise;   // уже в полёте (другой лот того же make+model в этом же батче) — ждём тот же промис
    if(Date.now() - cc.at < SOLD_POOL_TTL) return cc.rows;
  }
  // Кладём промис в кэш ДО await: конкурентные вызовы для одного make+model (compsbatch по 30 лотам
  // часто содержит несколько одной модели) не должны бить в базу N раз одновременно.
  const p = (async () => {
    let rowsOut = null;
    try{ rowsOut = await fetchSoldCompsFromDb(makeId, modelId, opts); }catch(e){ rowsOut = null; }
    // 27.11.2026 (Федор: «статистику делай из нашей базы проданных»): платный живой /cars?status=6 больше НЕ дёргаем —
    // оценка строится только из api_lots. Нет базы/нет продаж — пул пуст, клиент покажет ориентир по другим сигналам.
    // Пустой результат помним недолго (2 мин), чтобы не бить базу на каждый лот той же модели.
    soldPoolCache.set(ck, {rows:rowsOut, at:rowsOut ? Date.now() : Date.now() - SOLD_POOL_TTL + 2 * 60e3});
    // 27.10.2026 (QA-аудит): до 6000 строк (SOLD_POOL_MAX) с текстовыми полями на одну make+model —
    // без предела на число моделей в карте это самый тяжёлый по памяти кэш в файле.
    if(soldPoolCache.size > 500) soldPoolCache.delete(soldPoolCache.keys().next().value);
    return rowsOut;
  })();
  soldPoolCache.set(ck, {promise:p});
  return p;
}
async function fetchSoldCompsLive(makeId, modelId){
  // Фолбэк: тонкий живой срез /cars?status=6, когда база не готова. Страница 100
  // (не 200): 200 весит ~1.5МБ и балансирует на грани 12с-abort в fetchJson.
  const items = [];
  for(let page = 1; page <= 8; page++){
    const params = new URLSearchParams({
      manufacturer_id:String(makeId), model_id:String(modelId),
      status:"6", per_page:"100", page:String(page), simple_paginate:"1"
    });
    let chunk;
    try{ chunk = findItems(await fetchJson(`${AUCTIONS_API_BASE}/cars?${params}`)); }
    catch(e){ break; }
    if(!chunk || !chunk.length) break;
    items.push(...chunk);
    if(chunk.length < 100) break;
  }
  if(!items.length) return null;
  // Порог «торги реально завершились»: 12ч назад. Фид помечает status=6 и у
  // живых/будущих лотов, где final_bid == текущая пред-ставка (не молоток) —
  // такие лоты давали «живые машины за $1500». Берём только прошедшие продажи.
  const soldBefore = Date.now() - 12 * 3600e3;
  const out = [];
  for(const v of items){
    const year = safeNumber(v && v.year);
    const fuelId = fuelTextToId(safeName(v && v.fuel));
    const genId = Number((v && v.generation && v.generation.id) || 0) || 0;
    const lots = Array.isArray(v && v.lots) ? v.lots : [];
    for(const l of lots){
      const st = Number((l && l.status && (l.status.id != null ? l.status.id : l.status)) || 0);
      const fb = safeNumber(l && (l.final_bid || l.bid));
      const odo = safeNumber(l && l.odometer && l.odometer.mi);
      // Торги должны быть в прошлом (не сегодня-вживую и не будущая дата): иначе
      // final_bid — это текущая пред-ставка, а не финальная цена продажи.
      const saleTs = l && l.sale_date ? Date.parse(l.sale_date) : NaN;
      const settled = Number.isFinite(saleTs) && saleTs <= soldBefore;
      // Состояние «на ходу» — сильнейший фактор цены salvage. Определяем по id
      // условия (0 = run_and_drives), не по тексту: «not run» содержит «run».
      const condId = l && l.condition && (l.condition.id != null ? Number(l.condition.id) : null);
      const condName = safeName(l && l.condition).toLowerCase();
      const run = condId === 0 || (condId == null && /(runs? and drive|заводится и едет)/.test(condName));
      // Утиль (не восстановимый / сгоревший / утопленник / биохазард) не возят —
      // он занижает медиану, поэтому в оценку рынка не берём вовсе.
      if(st === 6 && fb > 0 && settled && !isJunkLot(l)) out.push({final_bid:fb, year, odometer_mi:odo, fuel_id:fuelId, gen_id:genId, run, heavy:isHeavyLot(l)});
    }
  }
  return out.length ? out : null;
}
// Крен «средней» вверх — к НОРМАЛЬНЫМ восстановимым экземплярам, а не к рухляди
// из нижнего хвоста salvage. Медиана всего salvage занижает (Fusion Hybrid: реально
// нормальный $4-6k, а медиана всех продаж ~$1.7k из-за дохлых батарей/тяжёлых).
// Поэтому ведущее число = взвешенный p65, диапазон = p45–p88. Это ДАННЫЕ (реальные
// перцентили проданных), просто смещённые к верхней части. Настраивается здесь.
const EST_CENTER_PCTL = 70;
const EST_LO_PCTL = 45;
const EST_HI_PCTL = 88;
// База для моделей ВНЕ таблицы — аналог «актуаластат»: средняя цена всех продаж кузова (и топлива)
// из нашей истории, с отсечением 5% хвостов. Меньше 8 продаж — не считаем.
// K для базы из НАШИХ данных = 1.0, а не 1.2: у Федора 1.2 поднимает «среднюю по всей истории» (с утилем)
// до уровня нормальной машины, а наш пул уже без утиля — проверка на продажах дала K≈1.03 (RAV4, Camry).
const DATA_GUIDE_K = 1.0;
const GUIDE_ACV_WEIGHT = 0.3;   // сколько доверяем ACV этого VIN поверх таблицы Федора (0..1); прошёл проверку ?action=compstest на RAV4/Camry/BMW 3
// 27.09.2026: прогон ?action=compstest по 54 моделям (Audi/BMW/Mercedes/Toyota/Lexus/Ford/Lincoln) нашёл марки, где
// таблица систематически расходится с реальностью в разы — Audi (actualToGuideRatio 0.41–0.61, таблица завышает
// в 1.6–2.4×), Ford Fusion (0.43), BMW/Mercedes (0.67–0.70 почти везде). ACV лота — независимый сигнал (не из
// таблицы), поэтому когда они с таблицей сильно расходятся, это верный знак, что таблице для ЭТОЙ марки/модели
// стоит доверять меньше. Вес растёт с расхождением (в разах, симметрично в обе стороны), но не выше 0.65 —
// таблица остаётся источником даже при сильном расхождении, а не подменяется ACV целиком.
// 29.09.2026 (Федор, BMW 530e IAAI 46145648): эскалация веса к ACV при сильном расхождении была
// рассчитана на марки, где ЗАВЫШАЕТ таблица (Audi, отчасти BMW/Mercedes/Ford Fusion — компенсировано
// на реальных продажах через ?action=compstest). Но у гибрид/plug-in ровно обратная, уже трижды
// подтверждённая в этой же сессии (Tesla Model Y, BMW X3 xDrive30e, этот BMW 530e) картина: ACV-доля
// систематически ЗАНИЖАЕТ, а таблица (вручную выверенная Федором по auctoastat) ближе к реальным
// продажам. Для fuelX 3 (гибрид) и 5 (plug-in) эскалация отключена — вес ACV остаётся базовым (0.3),
// не растёт с расхождением: таблица для этих топлив уже и так надёжнее ACV.
function guideAcvWeight(gbMid, acvMid, fuelX){
  if(Number(fuelX) === 3 || Number(fuelX) === 5) return GUIDE_ACV_WEIGHT;
  const a = Number(gbMid) || 0, b = Number(acvMid) || 0;
  if(!(a > 0) || !(b > 0)) return GUIDE_ACV_WEIGHT;
  const ratio = Math.max(a / b, b / a);   // 1 = совпадают, 2 = отличаются вдвое
  return Math.min(0.65, GUIDE_ACV_WEIGHT + Math.max(0, ratio - 1.3) * 0.3);
}
// База сужается по году как строки его таблицы (диапазоны 2–4 года): сначала год ±1, затем ±2, затем весь кузов.
// Реальный тип топлива строки пула comps: fuel_x (по VIN, наш пересчёт) — надёжнее сырого fuel_id фида,
// который путает гибрид/plug-in/mild-hybrid (см. «Тип силовой установки по VIN» выше). fuel_x есть не у всех
// строк (фоновая заливка ещё не прошла все ~900k лотов) — тогда используем fuel_id как раньше.
const effFuel = r => Number(r.fuel_x) || Number(r.fuel_id) || 0;
const FUEL_X_TEXT = {1:"diesel", 2:"electric", 3:"hybrid", 4:"gasoline", 5:"phev"};
// Тип топлива ЭТОГО лота для сравнения: клиент шлёт и текст (lot.fuel, сырой), и fuel_x (наш пересчёт по VIN) —
// fuel_x приоритетнее, если он есть.
function resolveFuelText(q){
  const fx = Number(q.get("fuel_x")) || 0;
  return fx && FUEL_X_TEXT[fx] ? FUEL_X_TEXT[fx] : (q.get("fuel") || "");
}
function dataGuideBase(rows, g, fuelId, year){
  if(!rows || !rows.length || !g || !g.genFrom) return null;
  let gen = rows.filter(r => r.final_bid > 0 && r.year >= g.genFrom && r.year <= g.genTo);
  if(fuelId){ const f = gen.filter(r => effFuel(r) === Number(fuelId)); if(f.length >= 8) gen = f; else if(gen.some(r => effFuel(r) && effFuel(r) !== Number(fuelId))) return null; }
  if(gen.length < 8) return null;
  let base = gen;
  const yr = Number(year) || 0;
  if(yr){ for(const d of [1, 2]){ const near = gen.filter(r => Math.abs(r.year - yr) <= d); if(near.length >= 8){ base = near; break; } } }
  const v = base.map(r => r.final_bid).sort((a, b) => a - b);
  const cut = Math.floor(v.length * 0.05), t = v.slice(cut, v.length - cut);
  return t.reduce((a, b) => a + b, 0) / t.length;
}

function computeComps(rows, meta){
  const yr = Number(meta.year) || 0, odo = Number(meta.odometer) || 0;
  const fuel = Number(meta.fuelId) || 0;
  const genFrom = Number(meta.genFrom) || 0, genTo = Number(meta.genTo) || 0;
  const hasGenRange = genFrom > 0 && genTo >= genFrom;
  const inGenRange = r => !hasGenRange || ((Number(r.year) || 0) >= genFrom && (Number(r.year) || 0) <= genTo);
  // 28.09.2026 (Федор, Tesla Model Y Copart 59336256: «вилка до $31700 — супер дорого») — коэффициент
  // состояния ЭТОГО лота (та же шкала, что у таблицы Федора/ACV, conditionCoef 0.5–1.155). Строки пула
  // из нашей БД (fetchSoldCompsFromDb) несут собственные dmg/doc/run — их тоже можно прогнать через
  // conditionCoef и довесить похожесть состояния наравне с годом/пробегом (см. wOf ниже). Живой фолбэк
  // (fetchSoldCompsLive) повреждений не отдаёт вовсе (r.dmg === undefined) — для таких строк довес не
  // применяется, вес остаётся прежним (только год/пробег), как было раньше.
  const targetCoef = Number(meta.coef) || 0;
  const rowCoef = r => {
    if(r.dmg === undefined) return null;
    const parts = String(r.dmg || "").split(/\s+\/\s+/);
    return priceGuide.conditionCoef({dmg:parts[0], dmg2:parts[1] || "", run:r.run, doc:r.doc});
  };

  // Оценка по ПОХОЖЕСТИ, а не одна медиана на всё поколение. Внутри одного кузова
  // цена сильно зависит от года и пробега: свежий малопробежный стоит вдвое больше
  // убитого пробежного. Поэтому берём проданные того же поколения (без утиля и без
  // структурно-тяжёлых), и взвешиваем каждый лот по близости к оцениваемому по году
  // и пробегу — близкие определяют цену, далёкие почти не влияют. Состояние
  // «заводится/нет» НЕ фильтруем: не на ходу ≠ плохая машина (может быть целой).
  const notWreck = r => Number(r.final_bid) > 0 && !r.heavy && inGenRange(r);
  let base = rows.filter(notWreck);
  let fuelMatched = false;
  if(fuel){
    const f = base.filter(r => effFuel(r) === fuel);
    if(f.length >= 3){ base = f; fuelMatched = true; }   // топливо: гибрид→гибрид (порог 3)
  }
  // Рестайлинг (06.12.2026): дорестайлинг сравниваем с дорестайлингом, рестайлинг — с рестайлингом (≥ 6 продаж на своей стороне).
  // Границы — server/facelifts.json (подтверждены Федором). Нет модели в таблице / мало продаж — пул не режем.
  let faceliftMatched = false;
  if(meta.modelId && yr){
    const fln = require("../server/facelifts").narrow(base, meta.modelId, yr, 6);
    if(fln.matched){ base = fln.rows; faceliftMatched = true; }
  }
  // Мало продаж своего поколения → не выдумываем, отдаём агрегату /statistics.
  // 29.09.2026 (BMW 530e IAAI 46145648, facelift 2021-2023): было <4 — у свежеразделённого
  // facelift-поколения всего 3 реальные PHEV-продажи (fuelMatched уже сузил base до них,
  // порог топлива тоже 3 строкой выше) — гейт отбрасывал их полностью. Снижен до <3, синхронно
  // с порогом блендинга с ACV в computeCompsForQ (тоже понижен 6→3 в этом же деплое).
  if(hasGenRange && base.length < 3) return null;
  if(base.length < 2) return null;
  // СТРОГО тот же год (как просил Фёдор): 2017 → берём 2017. Окно года расширяем
  // только если своих мало (<4): ±1, ±2, ±3, иначе — всё поколение как было.
  let yearMatched = false;
  if(yr){
    for(const w of [0, 1, 2, 3]){
      const yb = base.filter(r => Math.abs((Number(r.year) || 0) - yr) <= w);
      // Нужно ≥8 сопоставимых для устойчивой оценки; иначе окно года шире. Так
      // «тонкий» год (5 дешёвых лотов) не даёт заниженную цифру с потолком $1800.
      if(yb.length >= 8){ base = yb; yearMatched = w === 0; break; }
      if(w === 3 && yb.length >= 2){ base = yb; yearMatched = false; }
    }
  }
  // Машина топливо-чувствительная (гибрид/электро/дизель), но своих по топливу не
  // набралось И год не совпал → выборка мешает бензин и чужие годы (напр. свежий
  // 530e plug-in: 4 случайных G30). Лучше отдать агрегату /statistics — там есть
  // объём по двигателю, чем показать бред по 4 несопоставимым лотам.
  const fuelSensitive = fuel === 1 || fuel === 2 || fuel === 3;
  if(fuelSensitive && !fuelMatched && !yearMatched && base.length < 8) return null;

  // Сужение пула по СОСТОЯНИЮ (28.09.2026, тот же приём, что фильтр топлива/года выше) — если похожих
  // по состоянию (coef из шкалы conditionCoef, та же, что у таблицы Федора/ACV) набралось достаточно,
  // дальше сравниваем ТОЛЬКО с ними. Иначе, как показал Tesla Model Y Copart 59336256, почти целые
  // экземпляры того же года/пробега даже с уменьшенным весом (см. wOf ниже) всё равно попадали в верхний
  // перцентиль вилки для тяжело повреждённого лота — довеса веса одного мало, нужно реально сузить пул,
  // когда данных хватает. Порог 6 — своих по состоянию мало → пул остаётся широким (лучше цифра по всем
  // годным продажам кузова, чем 5 случайных с похожим повреждением). Окно 0.1→0.2→0.35 — как год выше.
  let coefMatched = false;
  if(targetCoef > 0){
    const withCoef = base.filter(r => rowCoef(r) != null);
    if(withCoef.length >= 6){
      for(const w of [0.1, 0.2, 0.35]){
        const near = withCoef.filter(r => Math.abs(rowCoef(r) - targetCoef) <= w);
        if(near.length >= 6){ base = near; coefMatched = true; break; }
      }
    }
  }

  // Вес похожести: 1 год ≈ 40к миль по влиянию; далёкие быстро затухают. + довес по состоянию
  // (28.09.2026): раньше состояние повреждений самого лота в отборе ПУЛА не участвовало вовсе — только
  // сдвигало, с какого перцентиля брать цифру (centerP ниже). Из-за этого почти целые экземпляры того же
  // года/пробега наравне с битыми тянули верхнюю границу вилки вверх для тяжело повреждённого лота (и
  // наоборот). 0.15 ≈ один «шаг» шкалы conditionCoef (0.8→0.9→1.0…) — совпадающее состояние вес не трогает,
  // соседний шаг снижает вдвое, дальний почти обнуляет. Не фильтр (машины другого состояния не выкидываем
  // совсем — вдруг похожих по году/пробегу мало), просто сильнее доверяем похожим по состоянию.
  const wOf = r => {
    const dy = yr ? Math.abs((Number(r.year) || 0) - yr) : 0;
    const dm = odo ? Math.abs((Number(r.odometer_mi) || 0) - odo) : 0;
    let w = 1 / (1 + (dy / 2) * (dy / 2) + (dm / 40000) * (dm / 40000));
    if(targetCoef > 0){
      const rc = rowCoef(r);
      if(rc != null){
        const dc = (rc - targetCoef) / 0.15;
        w *= 1 / (1 + dc * dc);
      }
    }
    return w;
  };
  // Взвешенный перцентиль С ИНТЕРПОЛЯЦИЕЙ между соседними лотами: при малой
  // выборке ступенчатый перцентиль прыгает (p82=$3025, p88=$5800), а нужное
  // значение в разрыве. Интерполяция даёт плавную цену внутри разрыва.
  const wPct = pct => {
    const s = base.map(r => ({v:Number(r.final_bid), w:wOf(r)})).sort((a, b) => a.v - b.v);
    const tot = s.reduce((a, b) => a + b.w, 0);
    if(tot <= 0) return 0;
    const target = pct / 100 * tot;
    let cum = 0;
    for(let i = 0; i < s.length; i++){
      const prev = cum; cum += s[i].w;
      if(cum >= target){
        if(i === 0 || s[i].w <= 0) return Math.round(s[i].v);
        const frac = Math.max(0, Math.min(1, (target - prev) / s[i].w));
        return Math.round(s[i - 1].v + (s[i].v - s[i - 1].v) * frac);
      }
    }
    return Math.round(s[s.length - 1].v);
  };
  let sw = 0, sv = 0;
  for(const r of base){ const w = wOf(r); sw += w; sv += w * Number(r.final_bid); }
  const prices = base.map(r => Number(r.final_bid));
  // Перцентиль ведущей цены — ПО СОСТОЯНИЮ оцениваемого лота: хороший экземпляр
  // (заводится, лёгкое повреждение) стоит у ВЕРХА диапазона своего года, убитый —
  // у низа. Хорошие цены в пуле как раз и есть хорошие экземпляры.
  const cq = meta.cq === "good" || meta.cq === "poor" ? meta.cq : "mid";
  const centerP = cq === "good" ? 90 : cq === "poor" ? 45 : 68;
  // Диапазон — ОТ средней и ВВЕРХ (нижний хвост не показываем): низ = центр.
  // Ширина (26.09.2026, Федор: у DreamBid разброс — несколько тысяч, не $1000–1500): было +8 percentile-пунктов
  // (узко), теперь +20 — тот же порядок ширины, что у guideBand/estimateFromAcv (~15% от середины на типичном пуле).
  const loP = centerP, hiP = Math.min(98, centerP + 20);
  // Примеры — ближайшие по году+пробегу (1 год ≈ 15к миль для сортировки).
  const samples = base.slice()
    .sort((a, b) => (Math.abs((a.odometer_mi || 0) - odo) + Math.abs((a.year || 0) - yr) * 15000)
                  - (Math.abs((b.odometer_mi || 0) - odo) + Math.abs((b.year || 0) - yr) * 15000))
    .slice(0, 6)
    .map(r => ({year:r.year || null, mi:Math.round(r.odometer_mi) || null, run:!!r.run, price:Math.round(r.final_bid)}));
  return {
    count:base.length,
    // Ведущее число и диапазон — по состоянию лота (см. centerP/loP/hiP).
    median:wPct(centerP), mean:sw ? Math.round(sv / sw) : 0,
    trueMedian:wPct(50),
    min:Math.min(...prices), max:Math.max(...prices),
    p25:wPct(loP), p75:wPct(hiP),
    match:{fuel:fuelMatched, year:yearMatched, mileage:!!odo, gen:hasGenRange, condition:coefMatched, facelift:faceliftMatched},
    samples
  };
}

// Самодиагностика «Ориентира ставки» (27.09.2026, Федор): ставка/резерв/прошлый раунд торгов
// оказались выше верха вилки — рынок ориентир опроверг. Сохраняем строку с диагностикой (локация,
// документы, пробег, ACV, источник оценки — всё, что уже есть в параметрах запроса), чтобы потом
// периодически смотреть, где формула систематически занижает, и точечно править коэффициенты.
// Fire-and-forget: таблица может быть ещё не создана (миграция не выполнена) — тогда просто молчим,
// ответ пользователю это никогда не блокирует и не портит.
const guideMissWindow = {at:0, n:0};
async function logGuideMiss(q, {src, band, observed, observedSrc}){
  try{
    // Публичный action=comps пишет сюда: только реальный формат номера лота, правдоподобное «опровержение» (≤4× верха вилки)
    // и не больше 60 записей за 10 мин на инстанс — иначе таблицу можно засорить и отравить missdiag/acvcalib.
    if(!/^(copart|iaai)-\d{5,12}$/i.test(String(q.get("lot_id") || ""))) return;
    if(!(band?.hi > 0) || !(observed > 0) || observed > band.hi * 4) return;
    const nowMs = Date.now();
    if(nowMs - guideMissWindow.at > 10 * 60e3){ guideMissWindow.at = nowMs; guideMissWindow.n = 0; }
    if(++guideMissWindow.n > 60) return;
    const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
    await supabase.upsert("guide_miss", {
      lot_id:String(q.get("lot_id") || "").slice(0, 80) || null,
      auction:String(q.get("auction") || "").slice(0, 10) || null,
      make:String(q.get("make_name") || "").slice(0, 60) || null,
      model:String(q.get("model_name") || "").slice(0, 60) || null,
      make_id:num(q.get("manufacturer_id") || q.get("make_id")),
      model_id:num(q.get("model_id")),
      year:num(q.get("year")),
      generation:String(q.get("gen") || "").slice(0, 80) || null,
      fuel:String(q.get("fuel_x") || q.get("fuel") || "").slice(0, 20) || null,
      odometer:num(q.get("odometer")),
      condition:String(q.get("cond") || "").slice(0, 60) || null,
      damage:String(q.get("dmg") || "").slice(0, 60) || null,
      damage2:String(q.get("dmg2") || "").slice(0, 60) || null,
      document:String(q.get("doc") || "").slice(0, 60) || null,
      state_code:String(q.get("state") || "").slice(0, 10) || null,
      location:String(q.get("loc") || "").slice(0, 100) || null,
      acv:num(q.get("acv")),
      src:String(src || "").slice(0, 20) || null,
      band_lo:num(band?.lo),
      band_hi:num(band?.hi),
      observed_value:num(observed),
      observed_source:String(observedSrc || "").slice(0, 20) || null,
      delta_pct:band?.hi > 0 ? Math.round((observed / band.hi - 1) * 1000) / 10 : null,
      seen_at:new Date().toISOString()
    }, "lot_id");
  }catch(e){ /* таблицы ещё нет или сбой записи — диагностика необязательна, не мешаем основному ответу */ }
}

// Ориентир ставки по одному лоту, из объекта-like-URLSearchParams (q.get(key)) — используется и
// одиночным action=comps, и пачкой action=compsbatch (см. ниже), чтобы не дублировать логику.

// 04.12.2026 (Федор: «вилку цены корректируй сам исходя из нашего архива проданных лотов — если у нас были лоты по 15–20 тыс.,
// ты не можешь автоматом ставить 40; бери прошлые продажи + нашу арифметику хорошей/плохой машины»). Последний шаг после ВСЕХ
// остальных (таблица Федора, ACV, «+run», пол, hvyrepair): реальные продажи нашей базы по этому кузову/топливу/году/пробегу
// (computeComps — уже с весами по близости и по состоянию лота: хороший экземпляр у верха своего диапазона, убитый у низа)
// перетягивают вилку к себе. Вес архива растёт с числом продаж; середина не может уйти от медианы архива дальше допуска
// (±40% при ≥6 продаж, ±50% при 3–5). Работает в обе стороны (архив дороже оценки — вилка тоже поднимается).
// 04.12.2026 (прогон ?action=compstest, leave-one-out, поле calib): первая версия (веса 0.9/0.85/0.65, допуск ±20%) оказалась ХУДШЕ базы —
// Camry 28→32%, Elantra 39→47%, Boxster 27→34% медианной ошибки (p80 52→80%): чистый архив шумный (смесь комплектаций/повреждений).
// «soft» (вес 0.35/0.3/0.2, допуск +-40%/50% — архив как страховка от выбросов, а не как главный источник) лучше базы:
// Camry 28→21, RAV4 28→18, Elantra 39→33, Boxster 27→24, Fusion без изменений (67→68).
const CAL_DEFAULT = {w:[0.35, 0.3, 0.2], tol:[0.4, 0.5]};   // [≥12, 6–11, 3–5 продаж], [допуск при ≥6, допуск при 3–5]
function calibrateToArchive(band, cc, opts){
  if(!band || !(band.mid > 0) || !cc || !(cc.count >= 3) || !(cc.median > 0)) return null;
  const P = opts || CAL_DEFAULT, n = cc.count;
  const wA = n >= 12 ? P.w[0] : n >= 6 ? P.w[1] : P.w[2];
  const tol = n >= 6 ? P.tol[0] : P.tol[1];
  const r100 = v => Math.round(v / 100) * 100;
  const aLo = Number(cc.p25) > 0 ? cc.p25 : cc.median, aHi = Number(cc.p75) > 0 ? cc.p75 : cc.median;
  let lo = band.lo * (1 - wA) + aLo * wA, mid = band.mid * (1 - wA) + cc.median * wA, hi = band.hi * (1 - wA) + aHi * wA;
  const m2 = Math.min(cc.median * (1 + tol), Math.max(cc.median * (1 - tol), mid));
  if(m2 !== mid){ const f = m2 / mid; lo *= f; hi *= f; mid = m2; }
  lo = Math.min(lo, mid); hi = Math.max(hi, mid * 1.05);
  const out = {lo:r100(lo), mid:r100(mid), hi:r100(hi)};
  out.changed = Math.abs(out.mid / band.mid - 1) >= 0.03;
  out.archiveMedian = Math.round(cc.median);
  return out;
}

const NETFLOOR_MAX_ACV = 0.5;   // потолок «пола» ACV−ремонт в долях ACV (см. комментарий у acvNet)
async function computeCompsForQ(q){
  const makeId = String(q.get("manufacturer_id") || q.get("make_id") || "").replace(/[^0-9]/g, "");
  const modelId = String(q.get("model_id") || "").replace(/[^0-9]/g, "");
  if(!makeId || !modelId) return null;
  try{
    const yearG = Number(String(q.get("year") || "").replace(/[^0-9]/g, "")) || 0;
    const runG = String(q.get("run") || "");
    const coef = priceGuide.conditionCoef({dmg:q.get("dmg"), dmg2:q.get("dmg2"), cond:q.get("cond"),
      run:runG === "1" ? true : runG === "0" ? false : null, doc:q.get("doc")});
    const hasCond = !!(q.get("dmg") || q.get("cond"));
    const cqGood = String(q.get("cq") || "") === "good";
    const totalDmg = priceGuide.isTotalDamage(q.get("dmg"), q.get("dmg2"));
    // fuel_x (пересчёт по VIN) приоритетнее сырого текста фида — тот путает гибрид/plug-in/mild-hybrid
    // (см. «Тип силовой установки по VIN»). Единая точка разбора — дальше используем везде.
    const fuelText = resolveFuelText(q);
    let row = hasCond ? priceGuide.matchGuide(await priceGuide.loadGuide(), {make:q.get("make_name"), model:q.get("model_name"),
      title:q.get("title"), gen:q.get("gen"), year:yearG, fuel:fuelText}) : null;
    // 17.11.2026 (Федор, BMW X5 2027 — новый кузов G65, а ориентир $44.7–48.4к считался по старому G05):
    // строка таблицы, чей диапазон лет начинается РАНЬШЕ начала поколения лота, описывает прошлый кузов —
    // для совсем нового кузова (начался в прошлом/этом году) её не применяем, оценка идёт по ACV лота.
    if(row && yearG){
      try{
        const g0 = await resolveGenRange(modelId, yearG, "");
        if(g0 && g0.genFrom >= new Date().getFullYear() - 1 && (Number(row.year_from) || 0) < g0.genFrom) row = null;
      }catch(_){ /* без справочника поколений — как раньше */ }
    }
    const miF = priceGuide.mileageFactor(String(q.get("odometer") || "").replace(/[^0-9]/g, ""));
    // ACV конкретного лота (уже учитывает год/пробег/комплектацию этого VIN) — калиброванная по нашей
    // базе доля от неё (см. server/price-guide.js, ?action=acvcalib). Считаем один раз — используется
    // и как поправка к таблице Федора (у неё нет комплектации), и как самостоятельная оценка вне таблицы.
    const acvNum = Number(q.get("acv")) || 0;
    // 08.12.2026: оценке ремонта из фида у тяжёлых ударов (торец + обе стороны и т.п.) верим только если она правдоподобна (trustedRepair).
    const repairTrusted = priceGuide.trustedRepair(q.get("repair"), acvNum, q.get("dmg"), q.get("dmg2"));
    const acvBand = acvNum > 500 ? priceGuide.estimateFromAcv(acvNum, coef, q.get("odometer"), {airbags:q.get("airbags"), keys:q.get("keys"), repairCost:repairTrusted || 0, fuel:fuelTextToId(fuelText), isTotalDmg:totalDmg}) : null;
    // 24.10.2026 (Ford Fusion Hybrid Copart 68212666 — см. nearTotalLossAdj в price-guide.js): посчитано
    // ОДИН раз здесь, применяется ПОСЛЕДНИМ шагом ниже (после «+run»/«пола» — см. там же, почему не раньше
    // и не вместо них: первая версия фикса гасила «+run» целиком и улетела в недооценку).
    const heavyRepairFuelX = fuelTextToId(fuelText);
    const heavyRepairFactor = (heavyRepairFuelX === 3 || heavyRepairFuelX === 5) && !totalDmg
      ? priceGuide.nearTotalLossAdj(repairTrusted || 0, acvNum) : 1;
    const heavyRepair = heavyRepairFactor !== 1;
    let band = null, src = "guide";
    if(row){
      const gb = priceGuide.guideBand(row.base_price * miF, row.k, coef);
      const rowFuelX = fuelTextToId(fuelText);
      // 29.09.2026 (Федор, BMW 530e IAAI 46145648): у гибрид/plug-in даже БАЗОВЫЙ вес ACV (0.3) утягивал
      // верно заполненную строку таблицы вниз — ACV-доля для этих топлив систематически занижена (три
      // независимых подтверждения в этой сессии: Tesla Model Y, BMW X3 xDrive30e, этот BMW 530e). Раз строка
      // в таблице ЕСТЬ — она и так учитывает трим/комплектацию через подбор по токенам, ACV ей тут не поправка,
      // а помеха. Для fuelX 3/5 таблица используется БЕЗ подмеса ACV вовсе.
      if(acvBand && rowFuelX !== 3 && rowFuelX !== 5){
        // Таблица Федора не знает комплектацию конкретного VIN — ACV её знает. Базовый вес ACV — 0.3, но растёт,
        // если таблица и ACV сильно расходятся (см. guideAcvWeight) — типичная ситуация для марок, где таблица
        // систематически завышает (Audi, отчасти BMW/Mercedes/Ford Fusion).
        const r100 = v => Math.round(v / 100) * 100, w = guideAcvWeight(gb.mid, acvBand.mid, rowFuelX);
        band = {lo:r100(gb.lo * (1 - w) + acvBand.lo * w), mid:r100(gb.mid * (1 - w) + acvBand.mid * w), hi:r100(gb.hi * (1 - w) + acvBand.hi * w)};
        src = "guide+acv";
        // Машина «на ходу» (cq=good): таблица Федора — это РЕАЛЬНАЯ средняя цена, её нельзя занижать
        // ACV-подмесом (ACV битых/с дорогим ремонтом систематически ниже). Для хороших лотов таблица —
        // пол: берём максимум таблицы и смеси по каждой границе (Федор 02.10.2026, BMW 530i).
        if(cqGood){ band = {lo:Math.max(band.lo, gb.lo), mid:Math.max(band.mid, gb.mid), hi:Math.max(band.hi, gb.hi)}; }
      }else{ band = gb; src = "guide"; }
    }
    if(!band && hasCond && yearG){
      // 30.12.2026 (Федор: «Ориентир ставки» на странице лота появляется и через пару секунд пропадает): когда база отвечала statement timeout,
      // пул продаж = null, computeComps(null) бросал TypeError → весь расчёт откатывался в «ориентира нет», хотя оценка по ACV (acvBand) не требует пула.
      // Первый (лёгкий) запрос страницы брался из CDN-кэша и показывал вилку, второй (полный, с ACV/поколением) считался заново и падал — вилка исчезала.
      const pool = (await fetchSoldComps(makeId, modelId)) || [];
      const g = await resolveGenRange(modelId, yearG, "");
      const cc = (g && g.genFrom) ? computeComps(pool, {modelId:Number(modelId) || 0, year:yearG, odometer:String(q.get("odometer") || "").replace(/[^0-9]/g, ""),
        fuelId:fuelTextToId(fuelText), genFrom:g.genFrom, genTo:g.genTo, cq:String(q.get("cq") || "mid"), coef}) : null;
      // 29.09.2026 (Федор, BMW 530e IAAI 46145648, facelift 2021+): порог был 6 — у свежеразделённого
      // поколения (см. gen-table.js) реальных проданных facelift-530e в базе всего 3 ($12.6к-$29.75к),
      // и гейт «<6 → выкинуть совсем» отбрасывал их целиком в пользу чистого ACV, хотя 3 живые продажи
      // точнее, чем усреднённая ACV-доля по всему каталогу. Понижен до 3 (минимум для fuelMatched внутри
      // computeComps), тонкий пул (3-5) весит меньше в смеси с ACV — не подменяет её, а поправляет.
      if(cc && cc.count >= 3 && cc.p25 > 0 && cc.p75 >= cc.p25){
        const r100 = v => Math.round(v / 100) * 100;
        let lo = cc.p25, mid = cc.median, hi = Math.max(cc.p75, cc.p25 * 1.05);
        if(acvBand){
          // Доверие похожим продажам растёт с их числом. 29.09.2026 (Федор, тот же BMW 530e): тонкий
          // пул (3-5 РЕАЛЬНЫХ продаж того же кузова+топлива) должен решать БОЛЬШЕ, чем формула ACV —
          // было 0.6 (ACV весит больше), стало 0.3 (похожие весят 70%): 3 настоящие сделки надёжнее
          // усреднённой по каталогу ACV-доли. До 12 — ACV весит меньше половины, от 20 — почти не влияет.
          const w = cc.count >= 20 ? 0.2 : cc.count >= 12 ? 0.25 : 0.3;   // 6-11 и 3-5 теперь на одном уровне доверия
          lo = lo * (1 - w) + acvBand.lo * w; mid = mid * (1 - w) + acvBand.mid * w; hi = hi * (1 - w) + acvBand.hi * w;
        }
        band = {lo:r100(lo), mid:r100(mid), hi:r100(hi)}; src = acvBand ? "data+acv" : "data";
      }else if(acvBand){
        band = acvBand; src = "acv";
      }else{
        const base = dataGuideBase(pool, g, fuelTextToId(fuelText), yearG);
        if(base){ band = priceGuide.guideBand(base, DATA_GUIDE_K, coef); src = "data"; }
      }
    }
    if(band){
      const cqG = String(q.get("cq") || "") === "good";
      const r100 = v => Math.round(v / 100) * 100;
      // (1) Машины «НА ХОДУ» (cq=good): главный ориентир — РЕАЛЬНЫЕ продажи ходовых экземпляров того
      // же кузова, а не таблица/ACV (они систематически занижают running-авто). Федор, BMW 530i 70326796:
      // таблица давала ~$8к, а реальные ходовые 530i уходят за $13–14к (живой 67k миль — $13.5к). Если есть
      // надёжный пул похожих продаж (≥4) и его медиана заметно выше нашей вилки (>+15%) — поднимаем ориентир
      // К РЕАЛЬНЫМ СДЕЛКАМ (вес 0.6 на реальные продажи). Только повышаем недооценённые; где таблица точна
      // или завышает — медиана ≈/ниже вилки, лифт не срабатывает.
      if(cqG && yearG && band.mid > 0){
        try{
          const pool = await fetchSoldComps(makeId, modelId);
          const g = await resolveGenRange(modelId, yearG, "");
          const cc = (g && g.genFrom) ? computeComps(pool, {modelId:Number(modelId) || 0, year:yearG, odometer:String(q.get("odometer") || "").replace(/[^0-9]/g, ""),
            fuelId:fuelTextToId(fuelText), genFrom:g.genFrom, genTo:g.genTo, cq:"good", coef}) : null;
          if(cc && cc.count >= 4 && cc.median > band.mid * 1.15){
            const w = 0.6, mid = band.mid * (1 - w) + cc.median * w;
            band = {lo:r100(Math.min(band.lo * (mid / band.mid), mid * 0.9)), mid:r100(mid), hi:r100(Math.max(Number(cc.p75) || 0, mid * 1.12))};
            src += "+run";
          }
        }catch(_){ /* реальных продаж нет — остаётся таблица/ACV + пол ниже */ }
      }
      // (2) Пол оценки: середина не ниже ЧИСТОЙ стоимости (ACV − оценка ремонта). Нужны И ACV, И оценка
      // ремонта (иначе «пол» = весь ACV, что завышает). Лифт ≤ ×1.8. Было только для «на ходу» (cqG).
      // 05.10.2026 (Федор, BMW M240i IAAI 45588401, Fresh Water, 3 979 миль, ACV $57 456 / ремонт $39 750):
      // пол расширен и на потоп/пожар (totalDmg) — именно там repairCost/ACV систематически высокий
      // (страховая иначе не признала бы тотал), а остаточная ценность «ACV минус ремонт» — тот же
      // принцип, по которому страховые/оценщики сами считают выкупную стоимость тотальных лотов.
      const repairQ = repairTrusted || 0;
      // 04.12.2026 (Федор, IAAI Porsche 718 Boxster 46549925: ACV $49 316, «оценка ремонта» $160, повреждение не указано →
      // пол ≈ ACV поднял вилку ×1.8 до $41,8–56,7к, а такие Boxster реально уходят за $18–21к): «ACV − ремонт» — это цена
      // ЦЕЛОЙ машины, а на страховом аукционе даже почти целые лоты продаются за 0.3–0.45 ACV (acvcalib, коэффициент
      // «почти целая» = 0.42, с пробегом до ≈0.48). Ремонт $160 у битой машины — просто неполные данные фида. Поэтому пол
      // не может быть выше NETFLOOR_MAX_ACV × ACV; для настоящих случаев (530i: 0.42, M240i потоп: 0.31) ничего не меняется.
      const acvNet = (acvNum > 500 && repairQ > 0) ? Math.min(acvNum - repairQ, acvNum * NETFLOOR_MAX_ACV) : 0;
      if((cqG || totalDmg) && acvNet > 0 && band.mid > 0 && band.mid < acvNet){
        const f = Math.min(acvNet / band.mid, 1.8);
        band = {lo:r100(band.lo * f), mid:r100(band.mid * f), hi:r100(band.hi * f)};
        src += "+netfloor";
      }
      // (3) «Почти тотал» у гибрид/plug-in (Федор, Ford Fusion Hybrid Copart 68212666: ACV $13 323,
      // ремонт $11 716 ≈88% — ЭТА ветка таблицы для гибридов вообще не видит ремонт). Первая версия
      // фикса (24.10.2026, утро) гасила «+run» целиком при heavyRepair — оказалось СЛИШКОМ резко: для
      // этой же модели таблица САМА ПО СЕБЕ занижена, «+run» для того и существует, а без него вилка
      // улетела ниже реальной продажи ($2 900–$3 800 при факте $4 750 — недооценка, именно то, от чего
      // предупреждал Федор). Поэтому скидка идёт ПОСЛЕДНИМ шагом, НА ТО, что уже даёт «+run»/«пол» —
      // мягкая поправка поверх честной оценки, а не вместо нужной её части.
      if(heavyRepair && band.mid > 0){
        band = {lo:r100(band.lo * heavyRepairFactor), mid:r100(band.mid * heavyRepairFactor), hi:r100(band.hi * heavyRepairFactor)};
        src += "+hvyrepair";
      }
      // (4) Калибровка по архиву проданных лотов (см. calibrateToArchive): последний шаг, после всех поправок выше.
      if(yearG && band.mid > 0){
        try{
          const poolA = await fetchSoldComps(makeId, modelId);
          const gA = await resolveGenRange(modelId, yearG, "");
          const ccA = (gA && gA.genFrom) ? computeComps(poolA, {modelId:Number(modelId) || 0, year:yearG, odometer:String(q.get("odometer") || "").replace(/[^0-9]/g, ""),
            fuelId:fuelTextToId(fuelText), genFrom:gA.genFrom, genTo:gA.genTo, cq:String(q.get("cq") || "mid"), coef}) : null;
          const cal = calibrateToArchive(band, ccA);
          if(cal){ band = {lo:cal.lo, mid:cal.mid, hi:cal.hi}; if(cal.changed) src += "+arch"; }
        }catch(_){ /* архив недоступен — остаётся оценка без калибровки */ }
      }
      // (5) 08.12.2026 (Федор, Camry 2026 IAAI 46171161: «свяжи прошлые торги по машине с ориентиром»): якорь по непроданным раундам
      // ЭТОЙ ЖЕ машины (ubid — макс. ставка, резерв — из лота или areserve сканера). Только понижает слишком высокую вилку.
      const reserveForAnchor = Number(q.get("reserve")) || Number(q.get("areserve")) || 0;
      const hAnch = priceGuide.historyAnchor(band, Number(q.get("ubid")) || 0, reserveForAnchor);
      if(hAnch){ band = {lo:hAnch.lo, mid:hAnch.mid, hi:hAnch.hi}; src += "+hist"; }
      // Ставка/резерв продавца/прошлый раунд торгов из истории лота уже выше верха вилки —
      // рынок ориентир опроверг (см. logGuideMiss выше). На странице лота цифру не прячем,
      // а помечаем «ставка выше ориентира» (Федор 27.09.2026) — заодно логируем для разбора.
      const bidQ = Number(q.get("bid")) || 0, reserveQ = Number(q.get("reserve")) || 0, histQ = Number(q.get("histbid")) || 0;
      let observed = 0, observedSrc = "";
      if(bidQ > observed){ observed = bidQ; observedSrc = "bid"; }
      if(reserveQ > observed){ observed = reserveQ; observedSrc = "reserve"; }
      if(histQ > observed){ observed = histQ; observedSrc = "history"; }
      const contradicted = observed > 0 && observed > band.hi;
      if(contradicted) logGuideMiss(q, {src, band, observed, observedSrc}).catch(() => {});
      return {guide:true, src, p25:band.lo, p75:band.hi, median:band.mid, trueMedian:band.mid, count:0, match:{gen:true, fuel:true}, contradicted};
    }
  }catch(e){ /* ориентир не получился — ниже прежняя оценка по похожим продажам */ }
  try{
    const rows = await fetchSoldComps(makeId, modelId);
    if(rows && rows.length){
      const runQ = String(q.get("run") || "");
      const run = runQ === "1" ? true : runQ === "0" ? false : null;
      const yearQ = Number(String(q.get("year") || "").replace(/[^0-9]/g, "")) || 0;
      let genIdQ = String(q.get("generation_id") || "").replace(/[^0-9]/g, "");
      if(parseSynGen(genIdQ)) genIdQ = "";
      const {genFrom, genTo} = await resolveGenRange(modelId, yearQ, genIdQ);
      const cqQ = String(q.get("cq") || "");
      // Тот же коэффициент состояния, что и в основной ветке выше (там он в другом блоке try — не виден
      // отсюда), для довеса пула по состоянию (см. wOf в computeComps). Эта ветка — последний резерв
      // (основной расчёт с таблицей/ACV не сработал), но пул похожих продаж строим так же аккуратно.
      const coefQ = priceGuide.conditionCoef({dmg:q.get("dmg"), dmg2:q.get("dmg2"), cond:q.get("cond"), run, doc:q.get("doc")});
      const stats = computeComps(rows, {modelId:Number(modelId) || 0, year:yearQ, odometer:q.get("odometer"), fuelId:fuelTextToId(resolveFuelText(q)), genId:genIdQ, genFrom, genTo, run, cq:cqQ, coef:coefQ});
      if(stats) return stats;
    }
  }catch(e){ /* база недоступна — выше уровень (compsbatch) откатится на /statistics */ }
  return null;
}

// Агрегат /statistics по make+model — дедуп + кэш 30 мин, как у fetchSoldComps (используется
// компасбатчем как последний фолбэк, когда для лота нет ни строки в таблице Федора, ни похожих продаж).
const statsRowsCache = new Map();
const STATS_ROWS_TTL = 30 * 60e3;
// Агрегат «по годам» из НАШЕЙ базы проданных (27.11.2026): те же поля, что отдавал /statistics провайдера
// ({year, lot_count, avg_final_bid, min_final_bid, max_final_bid}), но без запроса к провайдеру. Среднее —
// с отсечением 5% хвостов, min/max — p10/p90 (одиночные не-продажи и пики не тянут вилку).
function statsRowsFromPool(pool){
  if(!Array.isArray(pool) || !pool.length) return [];
  const byYear = new Map();
  for(const r of pool){
    if(!(r.year > 0) || !(r.final_bid > 0)) continue;
    if(!byYear.has(r.year)) byYear.set(r.year, []);
    byYear.get(r.year).push(r.final_bid);
  }
  const out = [];
  for(const [year, arr] of byYear){
    arr.sort((a, b) => a - b);
    const cut = arr.length >= 10 ? Math.floor(arr.length * 0.05) : 0;
    const t = arr.slice(cut, arr.length - cut);
    const avg = t.reduce((a, b) => a + b, 0) / t.length;
    const q = f => arr[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * f)))];
    out.push({year, engine:null, lot_count:arr.length, avg_final_bid:Math.round(avg), min_final_bid:q(0.1), max_final_bid:q(0.9)});
  }
  return out.sort((a, b) => b.year - a.year);
}
async function fetchStatsRows(makeId, modelId){
  try{ return statsRowsFromPool(await fetchSoldComps(makeId, modelId)); }
  catch(e){ return []; }
}
// Зеркало клиентского forecastFromRows (auctions.js) — взвешенное среднее /statistics по году±tol,
// сужение по двигателю, если есть.
function statsForecast(rows, yearQ, engineId, tol){
  let scope = yearQ ? rows.filter(x => Math.abs(Number(x.year) - yearQ) <= tol) : rows;
  if(!scope.length) return null;
  const byEngine = engineId ? scope.filter(x => x.engine && Number(x.engine.id) === Number(engineId)) : [];
  if(byEngine.length) scope = byEngine;
  let sumW = 0, cnt = 0;
  scope.forEach(x => { const c = Number(x.lot_count) || 0, avg = Number(x.avg_final_bid) || 0; if(avg > 0 && c > 0){ sumW += avg * c; cnt += c; } });
  if(cnt < 2) return null;
  const avg = sumW / cnt;
  return {lo:Math.round(avg * 0.8 / 50) * 50, hi:Math.round(avg * 1.15 / 50) * 50};
}

// ================= Синхронизация каталога в Supabase (action=synclots) =================
// Официальная схема интеграции auctionsapi.com: фаза "full" — первичный импорт
// /cars постранично (per_page=1000), фаза "incr" — /cars?minutes=NN + /archived-lots.
// Живёт внутри этой функции из-за лимита Vercel Hobby (12 serverless-функций);
// снаружи доступна как /api/sync-lots (rewrite). Защищена локом ~5 мин.

const SYNC_PER_PAGE = 1000;
const SYNC_PAGES_PER_RUN = 8;
const SYNC_LOCK_MINUTES = 3;
const SYNC_RUN_BUDGET_MS = 45000;
const UP_HOURS = 120;   // горизонт «ближайших торгов» для обхода (было 72 ч; 30.11.2026 — у IAAI Канады лоты на 3–5 дней вперёд не попадали в базу)

function syncSb(){
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if(!url || !key) throw new Error("Supabase env is not configured");
  return {url, key};
}

async function syncSbFetch(path, options = {}){
  const {url, key} = syncSb();
  const res = await fetch(`${url}/rest/v1${path}`, {
    ...options,
    headers:{apikey:key, authorization:`Bearer ${key}`, "content-type":"application/json", ...(options.headers || {})}
  });
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if(!res.ok){
    const error = new Error(payload?.message || `Supabase ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return payload;
}

async function syncGetState(){
  const rows = await syncSbFetch(`/api_sync_state?k=eq.main&select=v`);
  return (rows && rows[0] && rows[0].v) || {};
}

// Один писатель в api_lots одновременно: инкремент, syncclosed и syncsettle делят lock_at
// (параллельные upsert одних и тех же лотов ждали друг друга и упирались в statement timeout).
async function acquireSyncLock(){
  const st = await syncGetState().catch(() => null);
  if(!st) return false;
  const lockAt = st.lock_at ? new Date(st.lock_at).getTime() : 0;
  if(Date.now() - lockAt < SYNC_LOCK_MINUTES * 60e3) return false;
  st.lock_at = new Date().toISOString();
  await syncSetState(st);
  return true;
}
// 15.12.2026: пропущенный запуск крона (замок занят синком / БД недоступна / нагрузка API) раньше не оставлял следа —
// сторож видел только «давно не запускался». Теперь причина лежит в alert_meta k=cron_skip:<имя> (читает server/syncwatch.js).
function noteCronSkip(name, why){
  try{
    syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
      body:JSON.stringify({k:"cron_skip:" + name, v:{at:new Date().toISOString(), why:String(why).slice(0, 40)}, updated_at:new Date().toISOString()})}).catch(() => {});
  }catch(_){}
}
// info — короткий итог для диагностики (?action=dbstatus → sync.v.last_<name>).
async function releaseSyncLock(name, info){
  // 30.09.2026 (аудит кода): ошибка глоталась молча — а это именно момент, когда БД, скорее всего,
  // и была недоступна (самый интересный для диагностики случай), плюс без этого запись last_<name>
  // просто терялась без следа. Лог виден в Vercel Runtime Logs; лок сам снимется по истечении
  // SYNC_LOCK_MINUTES (self-heal), поэтому throw/retry тут не нужен — важна только видимость сбоя.
  try{ const st = await syncGetState(); st.lock_at = null; if(name) st["last_" + name] = {at:new Date().toISOString(), ...(info || {})}; await syncSetState(st); }catch(e){ console.error(`releaseSyncLock(${name}) failed:`, e && e.message || e); }
}

async function syncSetState(v){
  await syncSbFetch(`/api_sync_state?on_conflict=k`, {
    method:"POST",
    headers:{prefer:"resolution=merge-duplicates,return=minimal"},
    body:JSON.stringify({k:"main", v, updated_at:new Date().toISOString()})
  });
}

// Свой фетч с таймаутом 30с: страницы по 1000 лотов тяжелее обычных запросов.
function fakeBy(l){ const rd = l && l.domain; const id = rd && typeof rd === "object" ? Number(rd.id) : null; const nm = String((rd && rd.name) || rd || "").toLowerCase(); return (id === 12 || nm.includes("encar")) ? "enc" : (id != null && id !== 1 && id !== 3) ? "DROP" : "ok"; }
async function syncApiFetch(url, timeoutMs){
  if(!apiUp()) throw apiLimitedError();
  noteApiCall(url);
  const key = process.env.AUCTIONS_API_KEY;
  if(!key) throw new Error("AUCTIONS_API_KEY is not configured");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 30000);
  try{
    const res = await fetch(url, {headers:{"x-api-key":key, accept:"application/json"}, signal:controller.signal});
    if(res.status === 429) noteApiRateLimit(res.headers.get("retry-after"));
    const payload = await res.json().catch(() => null);
    if(res.status === 403) noteApiForbidden(payload?.error || payload?.message);
    if(!res.ok || payload?.error){
      const error = new Error(payload?.message || payload?.error || `AuctionsAPI ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return payload;
  }finally{ clearTimeout(timer); }
}

// item (сырой ответ API) → строка таблицы api_lots.
// payload — нормализованный лот в том же виде, что отдаёт action=search.
// Тяжёлые поля ТОЛЬКО для страницы лота (приходят живым detail): кадры 360° (до 55 URL), копии фото, панорама салона.
// В строку api_lots их писать нельзя — раздувают таблицу и каждый ответ поиска (egress Supabase).
const HEAVY_DETAIL_FIELDS = ["spinFrames", "imagesDl", "interiorUrl"];
function slimPayload(lot){
  if(!lot || typeof lot !== "object") return lot;
  const o = {...lot};
  for(const k of HEAVY_DETAIL_FIELDS) delete o[k];
  return o;
}
// Колонка api_lots.photos (jsonb, миграция 20261126_lot_photos.sql): ПОЛНЫЙ набор фото лота. В payload их не кладём (egress поиска),
// а отдаём страницей лота из базы — без платного /search-lot (лимит провайдера, 26.11.2026). Без колонки всё работает как раньше.
let photosColState = {ok:false, at:0};
async function photosColReady(){
  const ttl = photosColState.ok ? 600e3 : 60e3;
  if(Date.now() - photosColState.at < ttl) return photosColState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=photos&limit=1`); ok = true; }catch(_){ ok = false; }
  photosColState = {ok, at:Date.now()};
  return ok;
}
async function photosFromDb(id){
  try{
    if(!(await photosColReady())) return null;
    const rows = await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(id)}&select=photos&limit=1`);
    const ph = Array.isArray(rows) && rows[0] && rows[0].photos;
    return Array.isArray(ph) && ph.length > 4 ? ph : null;
  }catch(_){ return null; }
}
// Живой detail вернул полный набор — запоминаем в базе (один раз на лот), следующие открытия идут из базы.
function savePhotos(lot){
  try{
    const imgs = lot && Array.isArray(lot.images) ? lot.images.filter(u => /^https?:\/\//i.test(String(u || ""))).slice(0, 60) : [];
    if(!lot || !lot.id || imgs.length <= 4) return;
    photosColReady().then(ok => {
      if(!ok) return;
      syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(lot.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({photos:imgs})}).catch(() => {});
    }).catch(() => {});
  }catch(_){}
}
function syncRowFromItem(item, {archived = false, preferDomain = 0} = {}){
  orderLots(item, {domainId:preferDomain});
  tesla.fixTeslaItem(item);
  const lot = unwrapFeedValues((Array.isArray(item?.lots) && item.lots[0]) || (item?.lot && typeof item.lot === "object" ? item.lot : item) || {});
  unwrapFeedValues(item);
  // Только Copart (3) и IAAI (1): Encar/Корея (12) не наш рынок, и normalizeAuction
  // ошибочно записывал бы такие лоты как «copart».
  const rawDomain = lot?.domain || item?.domain;
  const domainId = rawDomain && typeof rawDomain === "object" ? Number(rawDomain.id) : null;
  const domainName = String((rawDomain && rawDomain.name) || rawDomain || "").toLowerCase();
  if(domainId === 12 || domainName.includes("encar")) return null;
  if(domainId != null && domainId !== 1 && domainId !== 3) return null;
  const auction = normalizeAuction(item?.auction || lot?.auction || item?.domain || lot?.domain || "copart");
  const normalized = normalizeLot(item, auction);
  if(!normalized.lot || isFakeLot(normalized)) return null;
  // Обложка + до 4 фото: карточке каталога хватает, детальная всегда live.
  const allPhotos = Array.isArray(normalized.images) ? normalized.images.filter(u => /^https?:\/\//i.test(String(u || ""))).slice(0, 60) : [];
  if(Array.isArray(normalized.images) && normalized.images.length > 4){
    normalized.images = normalized.images.slice(0, 4);
  }
  const num = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : null; };
  const enumId = v => (v && typeof v === "object" && v.id != null) ? Number(v.id) : (typeof v === "number" ? v : null);
  const saleDateRaw = (normalized.soldByBuyNow || normalized.timedEnd) ? normalized.auctionDate : (lot?.sale_date || lot?.auction_date || null);
  const saleDate = saleDateRaw && !Number.isNaN(new Date(saleDateRaw).getTime()) ? new Date(saleDateRaw).toISOString() : null;
  const statusId = normalized.statusId != null ? normalized.statusId : enumId(lot?.status);
  // Лот с будущей датой торгов и не проданный — НИКОГДА не архивный, даже если
  // фид или архивный синк говорят archived=true (фид иногда так помечает
  // переставленные/переоткрытые лоты). Иначе живые лоты пропадают из каталога.
  const isFutureSale = saleDate && Date.parse(saleDate) > Date.now();
  // Архив = ТОЛЬКО продан (6) и торги прошли. «Не продан» (8) и флаг archived из /archived-lots без продажи —
  // непроданный раунд: лот перевыставляют (RAV4 62012166: 17 раундов not_sold, «Купить сейчас», торги 23.09 —
  // а в архиве висел «продан $7 500»). Такие пишем как живые; finalBid у живых — 0.
  // 23.09.2026: фид отдаёт «sold» БЕЗ даты торгов и без финала (только текущая ставка) — это не продажа. Раньше такие
  // записи уходили в архив с final_bid=0 и ЗАТИРАЛИ настоящие продажи (за ночь потеряно ~25k записей архива).
  const isSold = statusId === 6 && !isFutureSale && !!saleDate;
  const isArchived = isSold;
  if(!isSold){ normalized.finalBid = 0; if(normalized.statusId === 6 || normalized.statusId === 8){ normalized.statusId = 3; normalized.lotStatus = "sale"; normalized.statusName = "sale"; } }
  return {
    id:normalized.id,
    auction,
    lot:String(normalized.lot),
    vin:normalized.vin || null,
    title:normalized.title || null,
    year:num(normalized.year),
    make_id:num(normalized.makeId),
    model_id:num(normalized.modelId),
    generation_id:enumId(item?.generation),
    vehicle_type_id:enumId(item?.vehicle_type),
    body_id:enumId(item?.body_type),
    color_id:enumId(item?.color),
    fuel_id:enumId(item?.fuel),
    transmission_id:enumId(item?.transmission),
    drive_id:enumId(item?.drive_wheel),
    condition_id:enumId(lot?.condition),
    cylinders:num(item?.cylinders),
    damage:normalized.damage || null,
    document:normalized.document || null,
    state_code:(yardFix(lot)?.code || lot?.location?.state?.code || "").toLowerCase() || null,
    country:lotCountry(lot, normalized, (yardFix(lot)?.code || lot?.location?.state?.code || "")),
    odometer_mi:num(normalized.odometer),
    current_bid:num(normalized.currentBid) || 0,
    buy_now:num(normalized.buyNow) || 0,
    final_bid:num(normalized.finalBid) || 0,
    sale_date:saleDate,
    status_id:statusId != null && Number.isFinite(Number(statusId)) ? Number(statusId) : null,
    archived:isArchived,
    lane:normalized.laneKey || null,
    run_no:normalized.runNo || null,
    photos:allPhotos.length > 4 ? allPhotos : null,   // удаляется в syncUpsertRows, если колонки ещё нет
    payload:slimPayload(normalized),
    synced_at:new Date().toISOString()
  };
}

// «Сыгралась → сразу в архив»: /archived-lots отдаёт закрытые торги с лагом и пропусками (RAV4 Prime
// 66820296: продан 22.09 16:00, в /archived-lots?minutes=90 через 2 часа так и не пришёл, хотя /search-lot
// и /search-vin уже отдают sold+$23 000). Поэтому любой проданный лот, который сервер увидел живым запросом
// (страница лота, VIN, VIN-история), тут же дописываем в базу как архивный. Огонь-и-забыть, ошибки глотаем.
async function upsertClosedLot(lot){
  try{
    if(!lot || !lot.lot || !lot.auction) return;
    const ts = Date.parse(lot.auctionDate || "");
    const sold = lot.statusId === 6 && Number.isFinite(ts) && ts < Date.now();
    if(!sold){
      // Живой лот (торги впереди), ИЛИ торги уже прошли, но лот НЕ продан (резерв не выбит —
      // statusId 8/«Минимальный резерв» и т.п.): в обоих случаях «оживляем» строку в базе, если
      // она архивная или несёт финалку. 27.09.2026 (Honda CR-V IAAI 45079580): раньше это ветвление
      // требовало ts > Date.now() — лот с прошедшей датой и НЕ проданный (резерв не выбит) не
      // подходил НИ под «sold», НИ под «revival» условия и повисал в архиве с чужой ставкой как
      // finalBid навсегда (сайт показывал «ПРОДАНО», хотя фид уже говорил «не продан»).
      if(Number.isFinite(ts)){
        const rid = lot.auction + "-" + lot.lot;
        // 07.10.2026 (резерв/продажа Timed иногда «пропадали»): IAAI часто перестаёт отдавать seller_reserve
        // ПОСЛЕ закрытия Timed-лота — следующий опрос того же лота теряет резерв → normalizeLot больше не
        // находит timedSold → sold=false здесь → эта ветка слепо «оживляла» УЖЕ подтверждённую продажу (статус
        // назад на «в продаже», final_bid обнулялся), хотя сама продажа никуда не делась, просто фид её на
        // этот раз не подтвердил повторно. Перед оживлением проверяем: если в базе уже лежит confirmed-продажа
        // ТОГО ЖЕ раунда (та же дата торгов, ±20ч) — не оживляем, оставляем как подтверждённую продажу. Настоящий
        // релист (лот реально выставлен заново на новую дату) по-прежнему оживляется как раньше.
        try{
          const existing = await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(rid)}&select=archived,status_id,final_bid,sale_date&limit=1`);
          const prev = Array.isArray(existing) && existing[0];
          if(prev && isSaleRow(prev)){
            const prevTs = Date.parse(prev.sale_date || "");
            if(Number.isFinite(prevTs) && Math.abs(prevTs - ts) < 20 * 3600e3) return;   // тот же раунд — продажа остаётся
          }
        }catch(_){}
        // make_id/model_id: без них строка, однажды «ожившая» с чужой маркой (лот IAAI 40081510 — номер
        // переиспользован под другую машину, см. titleMakeMismatch выше), оставалась в чужом фильтре каталога
        // НАВСЕГДА — эта PATCH-ветка их раньше не трогала вовсе (только payload/ставки/дату). 02.10.2026.
        const idOrNull = v => { const x = Number(v); return Number.isFinite(x) ? Math.round(x) : null; };
        preserveSoldCopies([rid], {[rid]:ts}).then(() => syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(rid)}`, {method:"PATCH", headers:{prefer:"return=minimal"},
          body:JSON.stringify({archived:false, status_id:lot.statusId || 3, final_bid:0, current_bid:Number(lot.currentBid) || 0, buy_now:Number(lot.buyNow) || 0,
            make_id:idOrNull(lot.makeId), model_id:idOrNull(lot.modelId),
            sale_date:new Date(ts).toISOString(), payload:slimPayload({...lot, finalBid:0}), synced_at:new Date().toISOString()})})).catch(() => {});
      }
      return;
    }
    const n = v => { const x = Number(v); return Number.isFinite(x) ? Math.round(x) : null; };
    const row = {
      id:`${lot.auction}-${lot.lot}`, auction:lot.auction, lot:String(lot.lot), vin:lot.vin || null, title:lot.title || null,
      year:n(lot.year), make_id:n(lot.makeId), model_id:n(lot.modelId), generation_id:parseSynGen(lot.generationId) ? null : n(lot.generationId),
      fuel_id:fuelTextToId(lot.fuel) || null, condition_id:/not/.test(String(lot.condition || "")) ? 1 : (lot.condition ? 0 : null),
      damage:lot.damage || null, document:lot.document || null, odometer_mi:n(lot.odometer),
      current_bid:n(lot.currentBid) || 0, buy_now:n(lot.buyNow) || 0, final_bid:n(lot.finalBid) || 0,
      sale_date:new Date(ts).toISOString(), status_id:lot.statusId, archived:true,
      payload:slimPayload({...lot, images:Array.isArray(lot.images) ? lot.images.slice(0, 4) : lot.images}), synced_at:new Date().toISOString()
    };
    syncUpsertRows([row]).catch(() => {});
  }catch(e){ /* не мешаем ответу */ }
}
// Ключевые поля строки: если в базе они те же — строку не переписываем (upsert = переписать 12 индексов + TOAST payload).
// Страна лота для колонки api_lots.country (30.11.2026, Федор: «Panamera из Канады есть на сайте, а фильтр Канада её не находит» — IAAI 12729930, Oshawa ON).
// Фид у части лотов (IAAI Канада) не отдаёт location.country.iso → в колонку писался null, и фильтр country=CA/US такие лоты терял.
// Теперь: iso фида → признак «канадский лот» (валюта CAD/км/город с провинцией) → провинция в state_code → иначе США (если штат есть).
const CA_REGION_CODES = new Set(["ontario", "quebec", "québec", "alberta", "british columbia", "manitoba", "saskatchewan", "nova scotia", "new brunswick", "newfoundland and labrador", "newfoundland", "prince edward island", "yukon", "northwest territories", "nunavut",
  "on", "qc", "ab", "bc", "mb", "sk", "ns", "nb", "nl", "pe", "yt", "nt", "nu"]);
function countryByState(stateCode){
  const st = String(stateCode || "").toLowerCase().trim();
  if(!st) return null;
  return CA_REGION_CODES.has(st) ? "ca" : "us";
}
function lotCountry(lot, normalized, stateCode){
  const iso = String(lot?.location?.country?.iso || "").toLowerCase();
  if(iso === "ca" || iso === "us") return iso;
  if(iso) return iso;
  if(normalized && normalized.odometerUnit === "km") return "ca";   // isCanadaLot в normalizeLot (валюта CAD / страна / провинция в названии)
  return countryByState(stateCode);
}
const ROW_KEY_FIELDS = ["sale_date", "current_bid", "buy_now", "final_bid", "status_id", "odometer_mi", "archived", "state_code", "country"];   // state_code — чтобы исправление штата двора (yardFix) доехало до старых строк
// Колонки lane/run_no появляются после миграции 20260924_run_line.sql; до неё синк их не пишет (иначе PostgREST отвергнет весь upsert).
let runColsState = {ok:false, at:0};
async function runColsReady(){
  const ttl = runColsState.ok ? 600e3 : 60e3;
  if(Date.now() - runColsState.at < ttl) return runColsState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=run_no&limit=1`); ok = true; }catch(_){ ok = false; }
  runColsState = {ok, at:Date.now()};
  return ok;
}
let liveColState = {ok:false, at:0};
let fuelXState = {ok:false, at:0};
// Колонки fuel_x/fuel_src (миграция 20260925_fuel_x.sql) — без них работаем по fuel_id фида, ничего не падает
async function fuelXReady(){
  const ttl = fuelXState.ok ? 600e3 : 60e3;
  if(Date.now() - fuelXState.at < ttl) return fuelXState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=fuel_x,fuel_src&limit=1`); ok = true; }catch(_){ ok = false; }
  fuelXState = {ok, at:Date.now()};
  return ok;
}
let sellerKindState = {ok:false, at:0};
async function sellerKindReady(){
  const ttl = sellerKindState.ok ? 600e3 : 60e3;
  if(Date.now() - sellerKindState.at < ttl) return sellerKindState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=seller_kind&limit=1`); ok = true; }catch(_){ ok = false; }
  sellerKindState = {ok, at:Date.now()};
  return ok;
}
// «Выгодные лоты» (08.12.2026): колонки api_lots.deal_* (миграция supabase/migrations/20261208_deals.sql). Без них фильтр deal=1 отдаёт пустую выдачу, остальное работает.
let dealColState = {ok:false, at:0};
async function dealColReady(){
  const ttl = dealColState.ok ? 600e3 : 60e3;
  if(Date.now() - dealColState.at < ttl) return dealColState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=deal_mask,deal_pct,deal_lo,deal_hi,deal_at,deal_since&limit=1`); ok = true; }catch(_){ ok = false; }
  dealColState = {ok, at:Date.now()};
  return ok;
}
async function liveColReady(){
  const ttl = liveColState.ok ? 600e3 : 60e3;
  if(Date.now() - liveColState.at < ttl) return liveColState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=live_until&limit=1`); ok = true; }catch(_){ ok = false; }
  liveColState = {ok, at:Date.now()};
  return ok;
}
function sameKeyFields(a, b, keyFields = ROW_KEY_FIELDS){
  // Timed и резерв продавца живут в payload: лот, перешедший на Timed-аукцион без смены даты/ставки, раньше считался
  // «неизменившимся» и его признак Timed в базе застревал (DreamBid: 4334 Timed, у нас были сотни).
  const pl = a.payload || {};
  if(("tm" in b) && (!!pl.timed) !== (b.tm === "true")) return false;
  if(("sr" in b) && (Number(pl.sellerReserve) || 0) !== (Number(b.sr) || 0)) return false;
  if(("ph0" in b) && Array.isArray(a.photos) && a.photos.length && !b.ph0) return false;   // у строки ещё нет полного набора фото — дописываем
  for(const f of keyFields){
    let x = a[f], y = b[f];
    if(f === "sale_date" || f === "live_until"){ x = x ? Date.parse(x) : null; y = y ? Date.parse(y) : null; }
    if((x ?? null) !== (y ?? null) && !(Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && Number(x) === Number(y))) return false;
  }
  return true;
}
// Правило Федора (23.09.2026): машина продалась → запись о продаже остаётся в архиве НАВСЕГДА, даже если лот
// перевыставили (Buy Now / новые торги) под тем же номером. Перед тем как перезаписать строку-продажу живой версией
// (или другой продажей с другой датой), копируем её под id `<auction>-<lot>-s<YYYYMMDD>` (archived=true).
const isSaleRow = r => r && r.archived === true && Number(r.final_bid) > 0 && Number(r.status_id) === 6;
// Правило Федора 24.09.2026 (Honda Insight) + 16.10.2026 (BMW X5 Copart 71697016, «Продано 37 000 CAD» в архиве при живом
// релисте того же номера на 21.10): ТОТ ЖЕ НОМЕР лота выставлен снова ПОЗЖЕ → предыдущий «sold»-раунд этого номера — НЕ продажа
// (резерв/покупатель сорвался). Копия такой «продажи» хранится, но как непроданный раунд (status 8, final 0, archived=true —
// вне архива и вне живых вкладок, из поиска по VIN вырезается). Исключение — покупка по Buy Now (`soldByBuyNow`): лот ушёл.
const RELIST_GRACE_MS = 3600e3;
const SOLD_COPY_RE = /-s\d{8}$/;
const demotedRowFields = (payload, stamp) => ({status_id:8, final_bid:0, archived:true,
  payload:{...(payload || {}), statusId:8, statusName:"not_sold", lotStatus:"not_sold", finalBid:0, relistDemoted:true, relistDemotedAt:stamp}});
const relistLiveCache = new Map();   // базовый id → {ts: дата торгов основной строки (NaN = нет/не релист), at}
// Самолечение на чтении (архив, поиск по VIN): копия продажи, чей основной лот выставлен снова позже, — понижается в базе
// и убирается из выдачи (живая строка того же лота и так в выдаче, история — «Выставлялась ранее» по VIN).
async function demoteRelistedCopies(rows){
  const cand = rows.filter(r => r && r.id && SOLD_COPY_RE.test(r.id) && r.payload);
  if(!cand.length) return rows;
  const drop = new Set(), need = [];
  for(const r of cand){
    const pl = r.payload;
    if(pl.relistDemoted){ drop.add(r.id); continue; }
    if(!(pl.statusId === 6 && Number(pl.finalBid) > 0) || pl.soldByBuyNow) continue;
    need.push(r);
  }
  const bases = [...new Set(need.map(r => r.id.replace(SOLD_COPY_RE, "")))].filter(b => { const c = relistLiveCache.get(b); return !(c && Date.now() - c.at < 600e3); });
  if(bases.length){
    try{
      const lr = await syncSbFetch(`/api_lots?id=in.(${bases.map(x => `"${String(x).replace(/[^a-z0-9_-]/gi, "")}"`).join(",")})&select=id,sale_date`);
      const now = Date.now();
      for(const b of bases) relistLiveCache.set(b, {ts:NaN, at:now});
      for(const x of lr || []) relistLiveCache.set(x.id, {ts:x.sale_date ? Date.parse(x.sale_date) : NaN, at:now});
      if(relistLiveCache.size > 5000) relistLiveCache.delete(relistLiveCache.keys().next().value);
    }catch(_){ return drop.size ? rows.filter(r => !drop.has(r.id)) : rows; }
  }
  const stamp = new Date().toISOString();
  for(const r of need){
    const liveTs = relistLiveCache.get(r.id.replace(SOLD_COPY_RE, ""))?.ts;
    const copyTs = Date.parse(r.sale_date || r.payload.auctionDate || "");
    if(Number.isFinite(liveTs) && Number.isFinite(copyTs) && liveTs > copyTs + RELIST_GRACE_MS){
      drop.add(r.id);
      syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(r.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify(demotedRowFields(r.payload, stamp))}).catch(() => {});
    }
  }
  return drop.size ? rows.filter(r => !drop.has(r.id)) : rows;
}
// laterTs: id → дата торгов ВХОДЯЩЕЙ строки (мс). Если она позже сохранённой продажи — это релист того же номера,
// копия сразу пишется понижённой (см. demotedRowFields), а не как продажа.
async function preserveSoldCopies(ids, laterTs = {}){
  preserveSoldCopies.demoted = 0;
  if(!ids.length) return 0;
  try{
    // 07.11.2026 (расход egress Supabase): раньше тут читалась ПОЛНАЯ строка (select=*, payload ≈ 3–5 КБ) для каждого id на каждый upsert,
    // хотя копию нужно делать только у архивных продаж. Сначала лёгкий запрос (5 колонок), полные строки — лишь у тех, кто продан.
    const idList = ids.map(x => `"${String(x).replace(/[^a-z0-9_-]/gi, "")}"`).join(",");
    const light = await syncSbFetch(`/api_lots?id=in.(${idList})&select=id,archived,status_id,final_bid,sale_date`);
    const saleIds = (Array.isArray(light) ? light : []).filter(isSaleRow).map(r => r.id);
    if(!saleIds.length) return 0;
    const full = await syncSbFetch(`/api_lots?id=in.(${saleIds.map(x => `"${String(x).replace(/[^a-z0-9_-]/gi, "")}"`).join(",")})&select=*`);
    const stamp = new Date().toISOString();
    const copies = (Array.isArray(full) ? full : []).filter(isSaleRow).map(r => {
      const copy = {...r, id:`${r.id}-s${String(r.sale_date || "").slice(0, 10).replace(/-/g, "")}`, archived:true};
      const lt = Number(laterTs[r.id]);
      if(Number.isFinite(lt) && lt > Date.parse(r.sale_date || "") + RELIST_GRACE_MS && !(r.payload && r.payload.soldByBuyNow)){
        preserveSoldCopies.demoted++;
        return {...copy, ...demotedRowFields(r.payload, stamp)};
      }
      return copy;
    });
    if(!copies.length) return 0;
    await syncSbFetch(`/api_lots?on_conflict=id`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify(copies)});
    return copies.length;
  }catch(e){ return 0; }
}
async function syncUpsertRows(rows, deadline, opts = {}){
  syncUpsertRows.written = 0; syncUpsertRows.unchanged = 0; syncUpsertRows.preserved = 0;
  if(!rows.length) return;
  const hasRun = await runColsReady();
  if(!hasRun) rows.forEach(r => { delete r.lane; delete r.run_no; });
  const hasPhotos = await photosColReady();
  if(!hasPhotos) rows.forEach(r => { delete r.photos; });
  const keyFields = hasRun ? [...ROW_KEY_FIELDS, "run_no", "lane"] : ROW_KEY_FIELDS;
  // Пред-чтение ключевых полей: (а) пропуск неизменившихся, (б) защита записей о продаже от перезаписи.
  try{
    const ids = rows.map(r => `"${String(r.id).replace(/[^a-z0-9_-]/gi, "")}"`).join(",");
    const ex = await syncSbFetch(`/api_lots?id=in.(${ids})&select=id,${keyFields.join(",")},mk0:make_id,tm:payload->>timed,sr:payload->>sellerReserve${hasPhotos ? ",ph0:photos->>0" : ""}`);
    if(Array.isArray(ex)){
      const map = new Map(ex.map(r => [r.id, r]));
      // Строку-продажу нельзя ухудшить: входящая без финала и без БУДУЩИХ торгов (sold без даты, not_sold-раунд
      // без новой даты) просто отбрасывается — продажа остаётся как есть.
      // 07.10.2026: защита ловила только final_bid=0, а не «меньше, чем уже было» — точечная коррекция цены
      // (поднятая до резерва/VIN-хаммера в attachVinHistory, см. «Финал проданного Timed») МОГЛА откатиться
      // назад следующим обычным проходом syncclosed/synclots, который видит сырое (ниже) значение из фида для
      // ТОГО ЖЕ раунда продажи (та же sale_date, ±1ч) — несколько наших фиксов цены тихо отменялись синком.
      // 23.10.2026 (Федор, Porsche Macan S IAAI 45871719: «на закрытии писал $10 000, к вечеру — $9 200,
      // БРЕД»): окно ±1ч («тот же раунд») было СЛИШКОМ узким для Timed — аукцион «доторговывается»
      // (soft-close: новая ставка у самого конца окна отодвигает sale_date на часы/дни вперёд, фид при
      // этом несколько раз помечает лот status:sold с РАЗНЫМИ sale_date в одной записи prices[]). Разница
      // дат у этого лота — больше суток (21.10 → 23.10), поэтому sameEvent был false → проверка «не
      // занижать» вообще не срабатывала → заниженная повторная запись ТОЙ ЖЕ продажи тихо переписала
      // уже подтверждённую сумму. Убрал временное окно из этого сравнения: подтверждённую продажу ЭТОГО
      // ЖЕ id (лот+аукцион, первичный ключ строки) больше не занижаем НИКОГДА, независимо от разницы дат.
      // Безопасно для настоящих релистов (другая машина/заход под тем же номером): там старая продажа
      // ещё ДО этого момента «оживляется» в 0 отдельной веткой (upsertClosedLot, !sold) или демоутится
      // через preserveSoldCopies ниже — к моменту, когда настоящий релист реально продаётся повторно,
      // final_bid в базе уже 0 и isSaleRow(e) здесь и так false, эта проверка не мешает.
      const degrading = r => {
        const e = map.get(r.id); if(!isSaleRow(e)) return false;
        if(r.sale_date && Date.parse(r.sale_date) > Date.now()) return false;   // будущие торги — релист, не деградация
        // 06.12.2026 (Федор: «если фид снова даёт активность по лоту — новая дата торгов или Buy Now»): живая строка (не продан, не архив) с ценой выкупа — тоже релист
        if(r.archived !== true && Number(r.status_id) !== 6 && Number(r.buy_now) > 0) return false;
        if(!(Number(r.final_bid) > 0)) return true;
        return Number(r.final_bid) < Number(e.final_bid);
      };
      // 09.12.2026 (Федор, BMW M8 IAAI 46191786: страница лота без названия/пробега/повреждений): входящая запись без марки не должна затирать
      // уже полную строку (в строке есть make_id) — теряются название, пробег, повреждения, документ.
      const poorer = r => { const e = map.get(r.id); return !!(e && e.mk0 && !r.make_id); };
      const before0 = rows.length; rows = rows.filter(r => !degrading(r) && !poorer(r)); syncUpsertRows.skippedDegrading = before0 - rows.length;
      const toPreserveRows = rows.filter(r => { const e = map.get(r.id); return isSaleRow(e) && (r.archived !== true || Math.abs((Date.parse(r.sale_date) || 0) - (Date.parse(e.sale_date) || 0)) > 3600e3); });
      if(toPreserveRows.length){
        const laterTs = {}; toPreserveRows.forEach(r => { laterTs[r.id] = Date.parse(r.sale_date || ""); });
        syncUpsertRows.preserved = await preserveSoldCopies(toPreserveRows.map(r => r.id), laterTs);
        syncUpsertRows.demoted = preserveSoldCopies.demoted;
      }
      if(!rows.length){ syncUpsertRows.written = before0; return; }
      if(!opts.force){
        const before = rows.length;
        rows = rows.filter(r => { const e = map.get(r.id); return !e || !sameKeyFields(r, e, keyFields); });
        syncUpsertRows.unchanged = before - rows.length;
        syncUpsertRows.written = syncUpsertRows.unchanged;   // «учтены», хоть и не переписаны — страница считается полной
        if(!rows.length) return;
      }
    }
  }catch(e){ /* не смогли сравнить — пишем всё */ }
  // Чанки по 250: батч на 1000 строк упирался в statement timeout,
  // и страница терялась целиком. Один повтор на чанк.
  // 100 (было 250): после ежедневного sweep база тяжелее — 250 снова ловили statement timeout.
  // Чанки пишем по 3 параллельно (23.09.2026): страница в ~900 изменённых строк шла 10 чанков подряд (~5с), обход ближайших торгов
  // успевал ~1 страницу в минуту. Строки разных чанков не пересекаются (уникальные id) — Medium-база держит 3 потока.
  const CHUNK = 100, PAR = 3;
  const writeChunk = async chunk => {
    syncUpsertRows.written += chunk.length;
    try{
      await syncSbFetch(`/api_lots?on_conflict=id`, {
        method:"POST",
        headers:{prefer:"resolution=merge-duplicates,return=minimal"},
        body:JSON.stringify(chunk)
      });
    }catch(e){
      // Таймаут на чанке: пробуем мелкими пачками по 25; если и они падают — пропускаем чанк
      // (лот догонит следующий прогон), но НЕ роняем весь синк.
      await new Promise(r => setTimeout(r, 500));
      for(let j = 0; j < chunk.length; j += 25){
        try{
          await syncSbFetch(`/api_lots?on_conflict=id`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify(chunk.slice(j, j + 25))});
        }catch(e2){ syncUpsertRows.skipped = (syncUpsertRows.skipped || 0) + Math.min(25, chunk.length - j); }
      }
    }
  };
  for(let i = 0; i < rows.length; i += CHUNK * PAR){
    // Дедлайн прогона: остаток страницы не пишем (инкремент догонит окном 3ч; обход sweep страницу повторит).
    if(deadline && Date.now() > deadline) break;
    const group = [];
    for(let k = 0; k < PAR; k++){ const c = rows.slice(i + k * CHUNK, i + (k + 1) * CHUNK); if(c.length) group.push(c); }
    await Promise.all(group.map(writeChunk));
  }
}

// Строка из /archived-lots нужна, только если это продажа ИЛИ у лота будущая дата торгов (перевыставлен).
function keepArchivedRow(r){
  return !!r.archived || (!!r.sale_date && Date.parse(r.sale_date) > Date.now());
}

// 30.11.2026: страницу можно запросить у фида заранее (syncPrefetch) — пока пишем предыдущую, следующие уже в пути. Круг «ближайших торгов»
// делал 2–3 страницы за тик (каждая ~10 с ожидания фида), полный круг шёл 5–8 ч, канадский хвост IAAI (стр. 49+) обновлялся реже всех.
function syncPagePath(pathBase, page, extraParams = {}){
  return `${AUCTIONS_API_BASE}${pathBase}?${new URLSearchParams({per_page:String(SYNC_PER_PAGE), page:String(page), simple_paginate:"1", prices_history:"1", ...extraParams})}`;
}
function syncPrefetch(pathBase, page, extraParams, timeoutMs){
  const pr = syncApiFetch(syncPagePath(pathBase, page, extraParams), timeoutMs);
  pr.catch(() => {});   // не «unhandled»: ошибку увидит тот, кто дождётся страницы
  return pr;
}
async function syncImportPage(pathBase, page, extraParams = {}, rowOpts = {}, deadline, upsertOpts = {}, prefetched = null){
  const p = new URLSearchParams({per_page:String(SYNC_PER_PAGE), page:String(page), simple_paginate:"1", prices_history:"1", ...extraParams});
  const tA = Date.now();
  // Ожидание фида — не дольше остатка бюджета прогона: зависший запрос (30с) вместе с записью выходил за лимит функции 60с,
  // прогон убивался, а курсор обхода не сохранялся → обход вставал на месте (23.09: «ближайшие торги» стояли на странице 22).
  const feedTimeout = deadline ? Math.max(4000, Math.min(30000, deadline - Date.now() - 3000)) : 30000;
  const payload = prefetched ? await prefetched : await syncApiFetch(`${AUCTIONS_API_BASE}${pathBase}?${p}`, feedTimeout);
  const items = findItems(payload) || [];
  let rows = items.map(it => syncRowFromItem(it, {...rowOpts, preferDomain:Number(extraParams.domain_id) || 0})).filter(Boolean);
  // 07.11.2026 (руководство по синку: запись /archived-lots = лота источника уже нет, независимо от статуса). Раньше НЕпроданные
  // архивные записи (upcoming/sale без даты, давние) писались ЖИВЫМИ и освежали synced_at — ночная чистка их не удаляла, они висели
  // в «Все» недатированными призраками. Теперь такие не пишем: если лот жив, он придёт из /cars; нет — чистка уберёт старую строку.
  if(rowOpts.archived){ const b4 = rows.length; rows = rows.filter(keepArchivedRow); syncImportPage.lastGhostsDropped = b4 - rows.length; }
  syncImportPage.lastFetchMs = Date.now() - tA;
  syncImportPage.lastFinal = rows.filter(r => r.archived && Number(r.final_bid) > 0).length;   // 30.11.2026: диагностика — сколько строк страницы уже с ценой продажи
  await syncUpsertRows(rows, deadline, upsertOpts);
  // 30.09.2026 (нашёл при срочной диагностике timedsync, курсор стоял на одной странице 12+ минут):
  // written не учитывал строки, СОЗНАТЕЛЬНО пропущенные degrading() в syncUpsertRows (защита уже
  // подтверждённой продажи от понижения свежими «сырыми» данными, 23.09.2026) — такой пропуск
  // окончательный, повтор страницы его не «допишет». written+skippedDegrading<rows.length считалось
  // «страница не дописана» НАВСЕГДА для страниц с хотя бы одним таким лотом — обход эту страницу
  // повторял на каждом вызове и не продвигался дальше. Затрагивало ВСЕ обходы, использующие
  // lastComplete: incr, changes, upcoming, sweep, queue (6+ мест) — не только timedsync.
  syncImportPage.lastComplete = (syncUpsertRows.written + (syncUpsertRows.skippedDegrading || 0)) >= rows.length;
  syncImportPage.lastUnchanged = syncUpsertRows.unchanged || 0;
  syncImportPage.lastWritten = syncUpsertRows.written;
  return items.length;
}

async function handleSyncLots(response){
  response.setHeader("cache-control", "no-store");
  // База в отключке (circuit breaker) — не держим соединение впустую
  if(!sbUp()){
    response.statusCode = 200;
    response.end(JSON.stringify({ok:false, skipped:"db down", continue:false}));
    return;
  }
  const started = Date.now();
  let state;
  try{
    state = await syncGetState();
  }catch(e){
    response.statusCode = 200;
    response.end(JSON.stringify({ok:false, error:"sync tables missing — run supabase/migrations/20260825_api_lots.sql", detail:e.message}));
    return;
  }
  const lockAt = state.lock_at ? new Date(state.lock_at).getTime() : 0;
  if(Date.now() - lockAt < SYNC_LOCK_MINUTES * 60e3){
    response.statusCode = 200;
    response.end(JSON.stringify({ok:true, locked:true, continue:false}));
    return;
  }
  state.lock_at = new Date().toISOString();
  await syncSetState(state);

  const result = {ok:true, phase:state.phase || "full", imported:0, archivedMarked:0};
  const SYNC_DOMAINS = ["3", "1"]; // Copart, затем IAAI (Encar не качаем)
  try{
    if(state.phase !== "incr"){
      // -------- Полный импорт по доменам: SYNC_PAGES_PER_RUN страниц за вызов --------
      if(!state.domain_mode){ state.domain_mode = true; state.domain_idx = 0; state.next_page = 1; }
      let di = Number(state.domain_idx) || 0;
      let page = Number(state.next_page) || 1;
      for(let i = 0; i < SYNC_PAGES_PER_RUN && di < SYNC_DOMAINS.length; i++){
        if(Date.now() - started > SYNC_RUN_BUDGET_MS) break;
        // 01.10.2026 (авария: «Task timed out after 60 seconds», алерт Vercel — фид подвис, цикл
        // проверял бюджет ТОЛЬКО перед стартом страницы, а сам запрос без deadline получал полные
        // дефолтные 30с у syncApiFetch — проверка на 44.9с + зависший запрос на 30с = ~75с, за хардлимит
        // функции 60с. Деадлайн заставляет syncImportPage урезать таймаут запроса под остаток бюджета.
        const got = await syncImportPage("/cars", page, {domain_id:SYNC_DOMAINS[di]}, {}, started + SYNC_RUN_BUDGET_MS);
        result.imported += got;
        page += 1;
        // Домен закрываем только на ПУСТОЙ странице: /cars часто отдаёт
        // 990-999 на обычных страницах, и порог <1000 обрывал импорт рано
        if(got === 0){ di += 1; page = 1; }
      }
      if(di >= SYNC_DOMAINS.length){
        state.phase = "incr";
        state.full_done_at = new Date().toISOString();
        state.last_incr_at = new Date().toISOString();
      }
      state.domain_idx = di;
      state.next_page = page;
      result.next_page = page;
      result.domain = SYNC_DOMAINS[di] || "done";
      result.phase = state.phase || "full";
      result.continue = state.phase !== "incr"; // GitHub Actions качает дальше, пока фаза full
    }else{
      // -------- Инкремент: ЛЁГКОЕ обновление (без зацикливания) --------
      // Окно 24ч (API отдаёт пусто на minutes>~1440). Берём первые страницы окна —
      // фид отдаёт свежие reschedule ПЕРВЫМИ (по updated_at), поэтому этого хватает
      // для актуальности дат каталога. НЕ зацикливаемся (continue=false) и держим
      // прогон коротким — агрессивный постраничный дренаж убегал на 100+ страниц,
      // таймаутил прогон и грузил базу, из-за чего мигал comps (главная фича).
      const INCR_WINDOW_MIN = 180;   // было 1440: фид отдаёт свежие первыми, 3 страниц×1000 за 3ч хватает; сутки догоняет ночной обход
      // Внутри pump-цикла sweep (GitHub Actions крутит вызовы, пока continue:true) инкремент НЕ повторяем —
      // раньше каждая итерация заново переписывала 6000 лотов, и база захлёбывалась.
      const lastIncr = state.last_incr_at ? new Date(state.last_incr_at).getTime() : 0;
      // Vercel cron дёргает /api/cron/sync каждые 5 мин (GitHub cron срабатывал 5–6 раз в СУТКИ вместо
      // ежечасно, см. 23.09.2026) — инкремент делаем не чаще раза в ~50 мин, остальные вызовы отдаём sweep или выходим.
      const skipIncr = Date.now() - lastIncr < 50 * 60e3;
      result.incrSkipped = skipIncr;
      // 22.09.2026: после чистки 300k строк база пишет в 4–5 раз медленнее (1000 upsert ≈ 39с), 22с не хватало
      // даже на первую страницу → synс падал по таймауту, каталог отстал на сутки. Бюджет 45с, страниц меньше —
      // фид отдаёт свежие изменения первыми, дальние страницы догоняет ночной обход.
      const INCR_BUDGET = 45000;
      result.steps = [];
      const stepT = () => Date.now() - started;
      result.stage = "incr start";
      if(!skipIncr) for(const domain of SYNC_DOMAINS){
        for(let page = 1; page <= 3; page++){
          if(Date.now() - started > INCR_BUDGET) break;
          const t0 = stepT();
          result.stage = `incr d${domain} p${page}`;
          let got = await syncImportPage("/cars", page, {minutes:String(INCR_WINDOW_MIN), domain_id:domain}, {}, started + INCR_BUDGET);
          let label = `incr d${domain} p${page}`;
          if(got === 0 && page === 1){
            // 23.09.2026: IAAI на окне 3ч отдал 0 лотов (Copart — 3000). Страховка: сутки, одна страница.
            got = await syncImportPage("/cars", 1, {minutes:"1440", domain_id:domain}, {}, started + INCR_BUDGET);
            label += " (24h fallback)";
          }
          result.imported += syncImportPage.lastWritten;
          result.steps.push(`${label}: ${syncImportPage.lastWritten}/${got} in ${stepT() - t0}ms (feed ${syncImportPage.lastFetchMs}ms, skipped ${syncUpsertRows.skipped || 0})`);
          if(got < SYNC_PER_PAGE || !syncImportPage.lastComplete) break;
        }
      }
      // Закрытые лоты: раньше брали ОДНУ страницу (1000) — а площадки закрывают десятки тысяч
      // лотов в сутки, остальное навсегда оставалось в базе «живым». Берём до 6 страниц.
      if(!skipIncr) for(let apg = 1; apg <= 6; apg++){
        if(Date.now() - started > INCR_BUDGET + 8000) break;
        result.stage = `archived p${apg}`;
        const got = await syncImportPage("/archived-lots", apg, {minutes:String(INCR_WINDOW_MIN)}, {archived:true}, started + INCR_BUDGET + 8000);
        result.archivedMarked += syncImportPage.lastWritten;
        if(got < SYNC_PER_PAGE || !syncImportPage.lastComplete) break;
      }
      if(!skipIncr) state.last_incr_at = new Date().toISOString();

      // -------- Обход ближайших торгов (каждый 5-мин тик без инкремента) --------
      // 23.09.2026: фид на 48ч отдаёт ~77k лотов, в базе было 45k — часовой инкремент (3 страницы изменений на площадку)
      // не успевает за новыми лотами, а полный обход идёт раз в сутки. Здесь по кругу листаем /cars?next_hours_auction=72
      // по площадкам с курсором в состоянии; неизменившиеся строки не переписываем (dropUnchangedRows).
      if(skipIncr){
        // Окно изменений фида (3ч) — по курсору, чтобы за час пройти его ЦЕЛИКОМ, а не первые 3 страницы:
        // фид меняет десятки тысяч лотов в час, и новые лоты попадали в базу только ночным обходом.
        // Днём (UTC 6–20) база нужна посетителям: короче окна записи; ночью — полные.
        // Днём урезание бюджета убрано (Medium-база держит запись): обход 160 страниц должен проходиться за ~20–30 минут.
        const CH_BUDGET_MS = 12000;
        const UP_BUDGET_MS = 42000;
        // Опережающая загрузка страниц «ближайших торгов»: стартуем ДО обхода окна изменений, чтобы ожидание фида (~10–19 с) шло параллельно.
        const upPre = new Map();   // "домен:страница" → обещание ответа фида
        const upParams = di => ({next_hours_auction:String(UP_HOURS), domain_id:SYNC_DOMAINS[di]});
        const upAhead = (di, from, n = 3, k0 = 1) => { for(let k = k0; k <= n; k++){ const key = `${di}:${from + k}`; if(!upPre.has(key) && Date.now() - started < UP_BUDGET_MS - 8000) upPre.set(key, syncPrefetch("/cars", from + k, upParams(di), Math.max(6000, Math.min(25000, started + UP_BUDGET_MS + 6000 - Date.now())))); } };
        { const u0 = state.upcoming || (state.upcoming = {di:0, page:1, cycles:0}); if(u0.di < SYNC_DOMAINS.length) upAhead(u0.di, u0.page, 2, 0); }
        const ch = state.changes || (state.changes = {di:0, page:1});
        result.chSteps = [];
        result.stage = "changes";
        while(Date.now() - started < CH_BUDGET_MS && ch.di < SYNC_DOMAINS.length){
          const t0 = stepT();
          const got = await syncImportPage("/cars", ch.page, {minutes:String(INCR_WINDOW_MIN), domain_id:SYNC_DOMAINS[ch.di]}, {}, started + CH_BUDGET_MS);
          result.imported += Math.max(0, syncImportPage.lastWritten - syncImportPage.lastUnchanged);
          result.chSteps.push(`ch d${SYNC_DOMAINS[ch.di]} p${ch.page}: ${got} (same ${syncImportPage.lastUnchanged}, kept ${syncUpsertRows.preserved || 0}) in ${stepT() - t0}ms`);
          if(got && !syncImportPage.lastComplete) break;
          if(got < SYNC_PER_PAGE || ch.page >= 40){ ch.di += 1; ch.page = 1; } else { ch.page += 1; }
          await syncSetState(state).catch(() => {});   // курсор — сразу: если прогон убьют по лимиту, прогресс не потеряется
        }
        if(ch.di >= SYNC_DOMAINS.length){ ch.di = 0; ch.page = 1; ch.done_at = new Date().toISOString(); }
        const up = state.upcoming || (state.upcoming = {di:0, page:1, cycles:0});
        result.upSteps = [];
        result.stage = "upcoming";
        while(Date.now() - started < UP_BUDGET_MS && up.di < SYNC_DOMAINS.length && Date.now() - started >= 0){
          const t0 = stepT();
          const pk = `${up.di}:${up.page}`;
          const pre = upPre.get(pk) || null; upPre.delete(pk);
          upAhead(up.di, up.page, 3);
          const got = await syncImportPage("/cars", up.page, upParams(up.di), {}, started + UP_BUDGET_MS, {}, pre);
          result.imported += Math.max(0, syncImportPage.lastWritten - syncImportPage.lastUnchanged);
          result.upSteps.push(`up d${SYNC_DOMAINS[up.di]} p${up.page}: ${got} (same ${syncImportPage.lastUnchanged}) in ${stepT() - t0}ms`);
          if(got && !syncImportPage.lastComplete) break;          // не дописали страницу — повторим её
          if(got < SYNC_PER_PAGE){ up.di += 1; up.page = 1; } else { up.page += 1; }
          await syncSetState(state).catch(() => {});
        }
        if(up.di >= SYNC_DOMAINS.length){ up.di = 0; up.page = 1; up.cycles += 1; up.done_at = new Date().toISOString(); }
      }
      // Сбрасываем возможный застрявший курсор дренажа прошлой версии.
      state.incr_anchor = null; state.incr_di = 0; state.incr_page = 1;
      result.continue = false;

      // -------- Еженедельная сверка с живым фидом (sweep) --------
      // Инкремент видит только изменения за сутки и часть закрытий → в базе копились лоты,
      // которых в фиде давно нет (21.09.2026: ~560k «живых» без даты против ~152k в фиде;
      // завышенный счётчик каталога и «проданные» в выдаче). Раз в 7 дней ночью (UTC 0–4)
      // заново проходим весь /cars по доменам (upsert обновляет synced_at), затем удаляем
      // неархивные лоты, которых обход не встретил. Удаляем, а не архивируем: исход торгов по
      // ним неизвестен, вкладку «Архив» и comps они бы только засоряли (страница лота всё равно
      // берётся из live). Страховка: чистим, только если обход дошёл до конца обоих доменов и
      // принёс ≥80k лотов — иначе считаем фид сбойным и ничего не трогаем.
      const SWEEP_EVERY_MS = 20 * 3600e3;   // ежедневно (Федор, 22.09.2026): окно UTC 0–4, интервал 20ч чтобы не пропустить ночь
      const sw = state.sweep || (state.sweep = {});
      const hourUtc = new Date().getUTCHours();
      const dbHealthy = sbUp() && !(state.last_run && state.last_run.ok === false);
      // 30.11.2026: перезапуск «застрявшего» обхода — только если он завис в purge; обход (crawl) идёт несколько ночей подряд и продолжается с места остановки
      // (раньше через 26 ч сбрасывался на 1-ю страницу и ни разу не добирался до конца: done_at стоял на 25.11).
      const sweepStale = sw.active && sw.stage !== "crawl" && sw.started_at && Date.now() - new Date(sw.started_at).getTime() > 26 * 3600e3;   // застрял в purge >26ч — обход нужен всё равно
      if(dbHealthy && (!sw.active || sweepStale) && !state.arch_backfilling && (!sw.done_at || sweepStale || Date.now() - new Date(sw.done_at).getTime() > SWEEP_EVERY_MS) && (hourUtc <= 4 || !sw.done_at || sweepStale)){
        state.sweep = {active:true, started_at:new Date().toISOString(), di:0, page:1, imported:0, stage:"crawl", deleted:sw.deleted || 0, done_at:sw.done_at || null, purge_cursor:sw.purge_cursor || null};
      }
      if(sw.aborted === "purge errors" && sw.started_at && Date.now() - new Date(sw.started_at).getTime() < 3 * 86400e3){
        // чистка прервалась по таймауту базы — продолжаем её меньшими пачками, обход заново не делаем
        Object.assign(sw, {active:true, stage:"purge", errors:0, aborted:null});
      }
      const sweep = state.sweep;
      // Полный обход (743 страницы принудительной записи) — ТОЛЬКО ночью UTC 0–5: днём он перегружал Micro-базу,
      // и каталог для посетителей отвечал по 10–16с (23.09 09:00).
      const nightNow = new Date().getUTCHours() <= 5;
      // 29.09.2026 (Федор: «большой расход запросов», нашёл — sweep висел «активным» больше суток на
      // одной странице): бюджет тут раньше мерился от started (начало ВСЕЙ функции) — к этой строке
      // changes (12с) + upcoming (42с) фазы уже могли выесть все 45с SYNC_RUN_BUDGET_MS ДО того, как
      // цикл ниже успевал сделать хоть одну попытку → sweep застревал без прогресса (и без лишних
      // запросов — цикл просто не запускался). Свой независимый бюджет — гарантированный шанс на
      // прогресс каждый ночной тик, а не выедание остатков чужого времени.
      // 29.09.2026 (второй проход, аудит): независимый sweepT0 без верхнего потолка от started мог в
      // сумме с CH(≤12с)+UP(≤42с) вылезти за vercel.json maxDuration:60000 — функцию убивает платформа
      // ПОСЛЕ upsert, ДО snapshot state.lock_at=null → лок зависает до истечения TTL (3 мин), блокируя
      // sync/closed/settle. FUNC_HARD_DEADLINE_MS — потолок ОТ started с запасом под ответ; sweep берёт
      // min(свои 20с, остаток до этого потолка) — в типичном тике (CH/UP «same», ~5–6с суммарно) sweep
      // всё равно получает почти полные 20с, а в редком медленном тике не даёт функции превысить лимит.
      const SWEEP_BUDGET_MS = 20000;
      const FUNC_HARD_DEADLINE_MS = 54000;
      if(sweep.active && sweep.stage === "crawl" && nightNow){
        const sweepT0 = Date.now();
        const sweepDeadline = Math.min(sweepT0 + SWEEP_BUDGET_MS, started + FUNC_HARD_DEADLINE_MS);
        const swPre = new Map();
        const swAhead = (di, from) => { for(let k = 1; k <= 2; k++){ const key = `${di}:${from + k}`; if(!swPre.has(key) && Date.now() < sweepDeadline - 6000) swPre.set(key, syncPrefetch("/cars", from + k, {domain_id:SYNC_DOMAINS[di]}, Math.max(6000, Math.min(25000, sweepDeadline + 4000 - Date.now())))); } };
        while(Date.now() < sweepDeadline && sweep.di < SYNC_DOMAINS.length){
          const swKey = `${sweep.di}:${sweep.page}`;
          const swPage = swPre.get(swKey) || null; swPre.delete(swKey);
          swAhead(sweep.di, sweep.page);
          const got = await syncImportPage("/cars", sweep.page, {domain_id:SYNC_DOMAINS[sweep.di]}, {}, sweepDeadline, {force:true}, swPage);
          if(got && !syncImportPage.lastComplete) break;   // не успели записать страницу — повторим её в следующем вызове
          sweep.imported += got;
          if(got === 0){ sweep.di += 1; sweep.page = 1; } else { sweep.page += 1; }
        }
        if(sweep.di >= SYNC_DOMAINS.length){
          if(sweep.imported >= 80000){ sweep.stage = "purge"; }
          else { sweep.active = false; sweep.aborted = "feed too small: " + sweep.imported; sweep.done_at = new Date().toISOString(); }
        }
        result.sweep = {stage:sweep.stage, di:sweep.di, page:sweep.page, imported:sweep.imported};
        if(sweep.active) result.continue = true;
      }
      // 23.09.2026 00:20: purge на 45с каждые 5 мин исчерпал IO-кредиты Micro-инстанса — простые range-запросы каталога
      // уходили за 8с. Чистка теперь короткая (≤12с за прогон) и только ночью UTC 0–5.
      const PURGE_BUDGET_MS = 12000;
      const purgeHour = new Date().getUTCHours() <= 5;
      if(sweep.active && sweep.stage === "purge" && dbHealthy && purgeHour && Date.now() - started < SYNC_RUN_BUDGET_MS - (skipIncr ? 5000 : 15000)){
        const purgeStart = Date.now();
        result.stage = "purge";
        // Час запаса: лот, обновлённый инкрементом прямо перед стартом обхода, не трогаем.
        const cutoff = new Date(new Date(sweep.started_at).getTime() - 3600e3).toISOString();
        let left = true;
        try{
        while(Date.now() - started < SYNC_RUN_BUDGET_MS && Date.now() - purgeStart < PURGE_BUDGET_MS){
          // Окно по synced_at (индекс): [cursor, cursor+6ч) — узкий диапазон, без сортировки всей таблицы.
          const cur = sweep.purge_cursor || "2020-01-01T00:00:00.000Z";
          const hi = new Date(Math.min(new Date(cur).getTime() + 6 * 3600e3, new Date(cutoff).getTime())).toISOString();
          const rows = await syncSbFetch(`/api_lots?archived=eq.false&synced_at=gte.${encodeURIComponent(cur)}&synced_at=lt.${encodeURIComponent(hi)}&select=id,auction,lot,sale_date,current_bid&limit=200`);
          if(!rows || !rows.length){ if(hi >= cutoff){ left = false; break; } sweep.purge_cursor = hi; continue; }
          // 07.11.2026 (бриф провайдера §10 шаг 4, Федор: «делаем»): лот, которого нет в полном обходе, мог уйти с торгов ПРОДАННЫМ,
          // а запись в /archived-lots потеряться — перед удалением перепроверяем через /search-lot те, у кого торги были за последние 7 дней
          // и была ставка (таких вероятнее всего продали). Продан → в архив (upsertClosedLot), жив → оживает, 404 → удаляем как раньше,
          // сбой запроса → строку не трогаем. Не больше 40 проверок на пачку и в рамках бюджета чистки — расход API ограничен.
          const keepIds = new Set();
          const nowMs = Date.now();
          const cand = rows.filter(r => Number(r.current_bid) > 0 && r.auction && r.lot && r.sale_date
            && Date.parse(r.sale_date) < nowMs - 3 * 3600e3 && Date.parse(r.sale_date) > nowMs - 7 * 86400e3 && /^\d{1,12}[A-Za-z]?$/.test(String(r.lot))).slice(0, 40);
          if(cand.length && apiUp() && Date.now() - purgeStart < PURGE_BUDGET_MS - 3000){
            let ci = 0;
            const recheck = async () => {
              while(ci < cand.length && Date.now() - purgeStart < PURGE_BUDGET_MS){
                const r = cand[ci++];
                try{
                  const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:String(r.lot)}));
                  await upsertClosedLot(lot);
                  sweep.rechecked = (sweep.rechecked || 0) + 1;
                  const lts = Date.parse(lot.auctionDate || "");
                  // оставляем только то, что upsertClosedLot реально переписал: продан (ушёл в архив) или торги снова впереди (ожил)
                  if(Number(lot.statusId) === 6 || (Number.isFinite(lts) && lts > Date.now())) keepIds.add(r.id);
                }catch(e){ /* 404/423 или сбой запроса — строку удаляем, как и раньше (иначе зависнем на одних и тех же 200 строках окна) */ }
              }
            };
            await Promise.all(Array.from({length:8}, recheck));
          }
          const delRows = rows.filter(r => !keepIds.has(r.id));
          for(let i = 0; i < delRows.length; i += 50){
            const ids = delRows.slice(i, i + 50).map(r => `"${String(r.id).replace(/[^a-z0-9_-]/gi, "")}"`).join(",");
            await syncSbFetch(`/api_lots?id=in.(${ids})&archived=eq.false`, {method:"DELETE", headers:{prefer:"return=minimal"}});
          }
          sweep.deleted += delRows.length;
          if(rows.length < 200){ sweep.purge_cursor = hi; if(hi >= cutoff){ left = false; break; } }
        }
        }catch(e){
          // Тяжёлый запрос упёрся в таймаут базы — не зацикливаемся: 5 сбоев подряд → отмена до следующей недели.
          sweep.errors = (sweep.errors || 0) + 1; sweep.last_error = String(e.message || e).slice(0, 120);
          if(sweep.errors >= 30){ sweep.active = false; sweep.aborted = "purge errors"; sweep.done_at = new Date().toISOString(); }
        }
        if(!left){ sweep.active = false; sweep.stage = "done"; sweep.done_at = new Date().toISOString(); }
        result.sweep = {stage:sweep.stage, deleted:sweep.deleted};
        if(sweep.active) result.continue = true;
      }

      // -------- Архивный бэкфилл: история продаж из /cars?status=6,8 --------
      // Наш архив копится только с запуска базы; основной фид отдаёт и уже
      // проданные лоты — докачиваем их постранично, помечая archived.
      if(!state.arch_done){
        let st = String(state.arch_status || "6");
        let apage = Number(state.arch_page) || 1;
        let archImported = 0;
        while(Date.now() - started < SYNC_RUN_BUDGET_MS && !state.arch_done){
          // 01.10.2026: тот же класс бага, что в full-import выше — без deadline запрос страницы
          // архива мог зависнуть на полные 30с сверх уже почти исчерпанного бюджета прогона.
          const got = await syncImportPage("/cars", apage, {status:st}, {archived:true}, started + SYNC_RUN_BUDGET_MS);
          archImported += got;
          if(got === 0){
            if(st === "6"){ st = "8"; apage = 1; }
            else { state.arch_done = true; }
          }else{
            apage += 1;
          }
        }
        state.arch_status = st;
        state.arch_page = apage;
        result.archBackfill = archImported;
        result.continue = result.continue || !state.arch_done; // GitHub Actions продолжит качать архив
      }
    }
    // Одноразовая чистка Encar/Кореи (ранние прогоны качали общий фид):
    // массовый DELETE упирается в statement timeout — удаляем PK-батчами
    // остатком бюджета этого прогона.
    if(!state.cleaned_kr){
      let cleaned = 0;
      while(Date.now() - started < SYNC_RUN_BUDGET_MS){
        const rows = await syncSbFetch(`/api_lots?country=eq.kr&select=id&limit=2000`);
        if(!rows || !rows.length){ state.cleaned_kr = true; break; }
        for(let i = 0; i < rows.length; i += 500){
          const ids = rows.slice(i, i + 500).map(r => r.id).join(",");
          await syncSbFetch(`/api_lots?id=in.(${ids})`, {method:"DELETE", headers:{prefer:"return=minimal"}});
        }
        cleaned += rows.length;
        if(rows.length < 2000){ state.cleaned_kr = true; break; }
      }
      result.cleanedKr = cleaned;
      if(!state.cleaned_kr) result.continue = true; // workflow продолжает, пока не дочистим
    }
  }catch(e){
    result.ok = false;
    result.error = e.message;
    result.failedAt = (result.stage || "before first import") + ((result.steps && result.steps.length) ? " · after: " + result.steps[result.steps.length - 1] : "");
    result.continue = false;
  }
  // Протухший api_cache: таблица не чистилась с июля → сотни тысяч строк, тяжёлые upsert'ы. Окна по expires_at
  // (индекс), ≤8с за прогон, курсор в состоянии; дошли до «сейчас − 1ч» → начинаем заново с давнего.
  try{
    const cut = Date.now() - 3600e3;
    let cur = state.cache_purge_cursor ? new Date(state.cache_purge_cursor).getTime() : Date.parse("2026-06-01T00:00:00Z");
    const t0 = Date.now(); let cleaned = 0;
    while(Date.now() - t0 < 3000 && cur < cut){
      const hi = Math.min(cur + 6 * 3600e3, cut);
      await syncSbFetch(`/api_cache?expires_at=gte.${new Date(cur).toISOString()}&expires_at=lt.${new Date(hi).toISOString()}`, {method:"DELETE", headers:{prefer:"return=minimal"}});
      cleaned++; cur = hi;
    }
    state.cache_purge_cursor = cur >= cut ? new Date(cut - 7 * 86400e3).toISOString() : new Date(cur).toISOString();
    result.cacheWindows = cleaned;
  }catch(e){ result.cacheCleanErr = String(e.message || e).slice(0, 80); }
  state.lock_at = null; // шаг завершён — следующий вызов может стартовать сразу
  state.last_run = {at:new Date().toISOString(), ...result};
  try{ await syncSetState(state); }catch(e){ /* прогресс потеряем на один шаг — не критично */ }
  response.statusCode = 200;
  response.end(JSON.stringify(result));
}

// Счётчики каталога (шапка, бейджи вкладок, типы витрины) — один набор оценок; вызывается из action=count и в фоне.
async function computeCatalogCount(){
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const grace = new Date(Date.now() - LIVE_GRACE_MS).toISOString();
  const cnt = async extra => {
    // 29.09.2026 (аудит): без AbortController — зависший запрос к Supabase держал бы весь action=count
    // (его дёргает КАЖДЫЙ визит каталога) до общего таймаута платформы. count=planned и так «мгновенно».
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 6000);
    let r;
    try{
      r = await fetch(`${url}/rest/v1/api_lots?select=id&archived=eq.false&sale_date=gte.${encodeURIComponent(grace)}${extra}`,
        {headers:{apikey:key, authorization:`Bearer ${key}`, prefer:"count=planned", range:"0-0", "range-unit":"items"}, signal:ctl.signal});
    }catch(e){ return 0; }
    finally{ clearTimeout(timer); }
    // count=planned: оценка планировщика по индексу (archived, sale_date) — мгновенно; exact на 786k строк рвался по таймауту → 0
    return r.ok || r.status === 416 ? Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0 : 0;
  };
  let all = 0, copart = 0, iaai = 0, dated = 0, buyNow = 0, soon = 0, archivedN = 0, types = null;
  if(sbUp() && await lotsDbReady().catch(() => false)){
    // Те же числа, что у вкладок (tabTotal). До 27.09.2026 шли ПОСЛЕДОВАТЕЛЬНО: параллельные 8 запросов
    // забивали пул соединений PostgREST на Micro (~10), остальные запросы каталога ждали и падали по
    // 8с-аборту. После апгрейда Supabase (замер: 14 параллельных запросов — все <1.2с, без единой ошибки)
    // считаем всё разом; общий лимит держит Promise.all — самый медленный внутренний таймаут tabTotal ~6с.
    const t = async (a, b, vt) => { try{ return await tabTotal(a, b, vt); }catch(e){ return 0; } };
    const TYPE_VTS = ["1", "2", "5", "7"];
    const [allR, soonR, archivedR, buyNowR, datedR, copartR, iaaiR, ...typeResults] = await Promise.all([
      t("all", "all"), t("soon", "all"), t("archived", "all"), t("buy_now", "all"),
      t("dated", "all"), t("all", "copart"), t("all", "iaai"),
      ...TYPE_VTS.map(vt => t("all", "all", vt))
    ]);
    all = allR; soon = soonR; archivedN = archivedR; buyNow = buyNowR; dated = datedR; copart = copartR; iaai = iaaiR;
    // Витрина по типам кузова — те же числа, что в заголовке (раньше витрина брала оценки своих 4 запросов: 524k «Автомобили» при 192k в шапке).
    types = {};
    TYPE_VTS.forEach((vt, i) => { if(typeResults[i] > 0) types[vt] = typeResults[i]; });
  }
  if(!(all > 0)){
    // база недоступна/пуста → живой фид (то, на чём и так работает каталог в этот момент)
    try{
      const tc = k => { const x = tabTotalCache.get(k); return x && x.n > 0 ? x.n : 0; };
      [all, copart, iaai] = [tc("all|all"), tc("all|copart"), tc("all|iaai")];   // последнее известное из базы
      if(!(all > 0)){
        const [c, i] = await Promise.all([
          fetchSearch(new URLSearchParams({tab:"all", auction:"copart", per_page:"1"})).catch(() => null),
          fetchSearch(new URLSearchParams({tab:"all", auction:"iaai", per_page:"1"})).catch(() => null)]);
        copart = (c && c.total) || 0; iaai = (i && i.total) || 0; all = copart + iaai;   // без «all»: там и Корея
      }
    }catch(e){}
  }
  const payload = {ok:true, total:all, copart, iaai, dated, buyNow, soon, archived:archivedN, types, src:sbUp() ? "db" : "live", at:new Date().toISOString(), lastError:tabTotal.lastError || null};
  payload._complete = all > 0 && soon > 0 && buyNow > 0 && archivedN > 0;
  return payload;
}


// ---- Feduk SmartSelect: фоновая пометка «перекупских» лотов (api_lots.resale: 0 чистый · 1 многократно выставлялся · 2 уже продавался) ----
// История по VIN — тот же attachVinHistory, что на странице лота (правила едины). За тик — сотни лотов, ближайшие торги первыми.
const resaleFailedVins = new Map();
// ---------- «Выгодные лоты» → Telegram менеджеру (06.12.2026, Федор) ----------
// Раз в 30 мин: берём ближайшие торги (1,5–30 ч) по популярным маркам из НАШЕЙ базы (провайдера не трогаем), считаем «Ориентир ставки»
// (computeCompsForQ — тот же, что на странице лота) и сравниваем со средней ценой похожих проданных (тот же год и пробег, любое состояние).
// Если ориентир ниже средней на ≥22% и ≥$1500 — шлём менеджеру сообщение со ссылкой. Логика отбора/порогов — server/bargains.js.
const BARGAIN_MAKES = FACTS_SALE_MAKES.concat([187]);   // + Tesla
const BARGAIN_PER_RUN = 3;                             // марок за прогон (круг ≈ 2,5 ч; расчёт ориентира ~1,4 с на лот)
async function runBargainScan(opts){
  opts = opts || {};
  const bg = require("../server/bargains"), cl = require("../server/clients"), sb = require("../server/supabase").rest;
  const started = Date.now(), budget = opts.budgetMs || 40000, debug = !!opts.debug;
  const out = {ok:true, makes:[], scanned:0, rejected:{}, evaluated:0, deals:[], sent:0};
  const stRow = await syncSbFetch(`/alert_meta?k=eq.bargains&select=v&limit=1`).catch(() => []);
  const st = (stRow && stRow[0] && stRow[0].v && typeof stRow[0].v === "object") ? stRow[0].v : {};
  const sent = (st.sent && typeof st.sent === "object") ? st.sent : {};
  const cursor = Math.max(0, Number(st.cursor) || 0);
  const makes = [];
  for(let i = 0; i < BARGAIN_PER_RUN; i++) makes.push(BARGAIN_MAKES[(cursor + i) % BARGAIN_MAKES.length]);
  out.makes = makes;
  const shim = obj => ({get:k => (obj[k] != null && obj[k] !== "" ? String(obj[k]) : null)});
  const now = Date.now(), seenIds = new Set(), found = [];
  for(const makeId of makes){
    if(Date.now() - started > budget * 0.45) break;
    let res = null;
    try{
      res = await searchFromDb(new URLSearchParams({tab:"soon", make:String(makeId), yearFrom:String(bg.CFG.minYear), condition:"0", smart:"1", noBan:"1", country:"us", vehicleType:"1", sort:"soon", per_page:"60", auction:"all"}));
    }catch(e){ out.dbErr = String(e && e.message || e).slice(0, 120); }
    for(const lot of (res && res.items) || []){
      if(!lot || seenIds.has(lot.id)) continue;
      seenIds.add(lot.id); out.scanned++;
      const why = bg.reject(lot, now);
      if(why){ out.rejected[why] = (out.rejected[why] || 0) + 1; continue; }
      found.push(lot);
    }
  }
  for(const lot of found){
    if(Date.now() - started > budget) break;
    if(!debug && sent[lot.id]) { out.rejected.already_sent = (out.rejected.already_sent || 0) + 1; continue; }
    try{
      let ubid = 0, hWhy = null;
      try{ if(isValidVin(String(lot.vin || ""))){ const st = await loadVinHist(String(lot.vin).toUpperCase(), 60 * 864e5); if(st && Array.isArray(st.entries)){ ubid = bg.ubidFromEntries(st.entries, lot.auctionDate, now); hWhy = bg.historyReject(st.entries, lot.auctionDate, now); } } }catch(_){}
      if(hWhy){ out.rejected[hWhy] = (out.rejected[hWhy] || 0) + 1; continue; }
      const q = shim(bg.compsQuery(lot, {ubid}));
      const band = await computeCompsForQ(q);
      if(!band || !(band.median > 0)){ out.rejected.no_band = (out.rejected.no_band || 0) + 1; continue; }
      out.evaluated++;
      let d = bg.evaluate(lot, band, null, now);
      if(!d){
        if(debug) out.deals.push({id:lot.id, title:String(lot.title || "").slice(0, 40), ok:false, ...bg.metrics(lot, band, now)});
        continue;
      }
      // средняя цена похожих проданных — только как справка в сообщении (считаем лишь для нашедшихся)
      try{
        const makeId = String(lot.makeId), modelId = String(lot.modelId), yearG = Number(lot.year) || 0;
        const pool = await fetchSoldComps(makeId, modelId);
        const g = await resolveGenRange(modelId, yearG, "");
        const typical = (pool && pool.length && g && g.genFrom) ? computeComps(pool, {modelId:Number(modelId) || 0, year:yearG, odometer:String(lot.odometer || ""), fuelId:fuelTextToId(resolveFuelText(q)), genFrom:g.genFrom, genTo:g.genTo, cq:"mid"}) : null;
        d = bg.evaluate(lot, band, typical, now) || d;
      }catch(_){}
      out.deals.push({id:lot.id, title:String(lot.title || "").slice(0, 40), ok:true, signals:d.sig.map(x => x.kind), score:d.score, ...bg.metrics(lot, band, now), _lot:lot, _d:d});
    }catch(e){ out.rejected.error = (out.rejected.error || 0) + 1; }
  }
  const good = out.deals.filter(x => x.ok).sort((a, b) => b._d.score - a._d.score);
  // Отправка: только днём (8–22 по Кишинёву), не больше 3 за прогон и 12 за сутки, повторы не шлём
  const hour = Number(new Date(now).toLocaleString("en-GB", {timeZone:"Europe/Chisinau", hour:"2-digit", hour12:false}));
  const ymd = new Date(now).toLocaleDateString("en-CA", {timeZone:"Europe/Chisinau"});
  const dayN = st.day === ymd ? Number(st.dayN) || 0 : 0;
  let sentNow = 0;
  if(!debug && opts.send !== false && hour >= 8 && hour < 22){
    for(const x of good){
      if(sentNow >= 3 || dayN + sentNow >= 12) break;
      const slug = require("../server/slug").lotSlug({auction:x._lot.auction, lot:x._lot.lot, title:x._lot.title, vin:x._lot.vin});
      const ok = await cl.notifyManager(sb, "bargain", bg.message(x._lot, x._d), [{text:"Открыть лот", url:cl.SITE + "/auctions/" + slug}]).catch(() => false);
      if(ok){ sentNow++; sent[x._lot.id] = now; }
    }
  }
  out.sent = sentNow;
  out.hourOk = hour >= 8 && hour < 22;
  // чистим: помним отправленное 5 суток
  for(const k of Object.keys(sent)) if(now - Number(sent[k]) > 5 * 864e5) delete sent[k];
  if(!debug){
    await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
      body:JSON.stringify({k:"bargains", v:{cursor:(cursor + BARGAIN_PER_RUN) % BARGAIN_MAKES.length, sent, day:ymd, dayN:dayN + sentNow, at:new Date(now).toISOString()}, updated_at:new Date(now).toISOString()})}).catch(() => {});
  }
  out.deals = out.deals.map(x => { const {_lot, _d, ...rest} = x; return rest; });
  out.ms = Date.now() - started;
  return out;
}

// ───────────────────────────────────────────────────────────────────────────
// Индекс «Выгодных лотов» (08.12.2026, Федор: «больше вариантов выгодных; фильтр на сайте и подписка в Telegram»).
// Крон dealindex: за тик одна страница ближайших торгов (≤48 ч, США, 2018+, на ходу, Clean Select, без запретов экспорта) + обновление уже
// найденных. Для кандидатов считаем «Ориентир ставки» (computeCompsForQ) и сигналы server/bargains.js → api_lots.deal_mask/deal_pct/deal_lo/deal_hi.
// Фильтр сайта и уведомления клиентов читают эти колонки (поиск не считает ничего на лету).
const DEAL_INDEX_LEAD_MS = 48 * 3600e3;
async function dealLotsByIds(ids){
  if(!ids.length) return [];
  const rows = await syncSbFetch(`/api_lots?id=in.(${ids.map(x => `"${String(x).replace(/[^a-z0-9_-]/gi, "")}"`).join(",")})&select=id,payload,fuel_x,fuel_src,deal_mask,deal_since`).catch(() => []);
  return (rows || []).filter(r => r && r.payload).map(r => { const l = sanitizeStoredLot(r.payload); l.title = powertrain.cleanTitle(l.title); if(r.fuel_x){ l.fuelKind = r.fuel_x; l.fuelSrc = r.fuel_src || 0; } l._dealPrev = {mask:r.deal_mask || 0, since:r.deal_since || null}; return l; });
}
// Оценка одного лота → {mask, pct, lo, hi} или {mask:0}
async function dealEvaluateLot(lot, now){
  const bg = require("../server/bargains");
  // 14.12.2026: обновление уже выгодных лотов не проходило профиль рынка (марка/двигатель/продавец…) — старые метки (Cadillac и т.п.) не гасли.
  { const why = bg.reject(lot, now, {maxLeadMs:DEAL_INDEX_LEAD_MS});
    const soonOk = why === "too_soon" && Date.parse(lot.auctionDate || "") - now > 10 * 60e3;
    if(why && !soonOk) return {mask:0, rejected:why}; }
  const shim = obj => ({get:k => (obj[k] != null && obj[k] !== "" ? String(obj[k]) : null)});
  // прошлые торги этой машины по VIN (из нашего vin_hist, без запроса к провайдеру) — якорь для ориентира
  let ubid = 0, hWhy = null;
  try{
    if(isValidVin(String(lot.vin || ""))){
      const st = await loadVinHist(String(lot.vin).toUpperCase(), 60 * 864e5);
      if(st && Array.isArray(st.entries)){ ubid = bg.ubidFromEntries(st.entries, lot.auctionDate, now); hWhy = bg.historyReject(st.entries, lot.auctionDate, now); }
    }
  }catch(_){}
  if(hWhy) return {mask:0, rejected:hWhy};   // перекуп: были продажи или 2+ захода
  const q = shim(bg.compsQuery(lot, {ubid}));
  const band = await computeCompsForQ(q);
  if(!band || !(band.median > 0)) return {mask:0, noBand:true};
  let d = bg.evaluate(lot, band, null, now);
  // «похожие проданные» нужны для сигнала arch — считаем только если цена вообще есть (иначе arch невозможен)
  if(Number(lot.buyNow) > 0 || Number(lot.currentBid) > 0 || Number(lot.sellerReserve) > 0){
    try{
      const makeId = String(lot.makeId), modelId = String(lot.modelId), yearG = Number(lot.year) || 0;
      const pool = await fetchSoldComps(makeId, modelId);
      const g = await resolveGenRange(modelId, yearG, "");
      const typical = (pool && pool.length && g && g.genFrom) ? computeComps(pool, {modelId:Number(modelId) || 0, year:yearG, odometer:String(lot.odometer || ""), fuelId:fuelTextToId(resolveFuelText(q)), genFrom:g.genFrom, genTo:g.genTo, cq:"mid"}) : null;
      d = bg.evaluate(lot, band, typical, now) || d;
    }catch(_){}
  }
  if(!d) return {mask:0, lo:band.p25, hi:band.p75};
  return {mask:d.mask, pct:d.pct, lo:Math.round(d.lo), hi:Math.round(d.hi)};
}
async function dealSave(lot, res, now){
  const nowIso = new Date(now).toISOString();
  const prev = lot._dealPrev || {mask:0, since:null};
  const body = {deal_mask:res.mask || 0, deal_pct:res.mask ? res.pct || 0 : 0, deal_lo:res.lo ? Math.round(res.lo) : null, deal_hi:res.hi ? Math.round(res.hi) : null, deal_at:nowIso,
    deal_since:res.mask ? (prev.mask ? prev.since : nowIso) : null};
  await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(lot.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify(body)}).catch(() => {});
}
async function mapPool(items, n, fn){
  let i = 0;
  await Promise.all(Array.from({length:Math.min(n, items.length)}, async () => { while(i < items.length){ const x = items[i++]; await fn(x); } }));
}
// Бэктест сигналов по архиву проданных (админ): для сигналов, которые можно проверить по цене продажи (acv, light, reserve),
// сравниваем реальный финал с вилкой ориентира. Ограничение: пул продаж включает и сам лот (небольшая утечка), ставки/Buy Now до торгов в архиве нет.
async function runDealBacktest(opts){
  const bg = require("../server/bargains");
  const started = Date.now(), n = Math.max(5, Math.min(40, Number(opts.n) || 24)), page = Math.max(1, Number(opts.page) || 1);
  const shim = obj => ({get:k => (obj[k] != null && obj[k] !== "" ? String(obj[k]) : null)});
  const res = await searchFromDb(new URLSearchParams({tab:"archived", yearFrom:"2018", condition:"0", country:"us", vehicleType:"1", sort:"soon", per_page:String(n), page:String(page)}));
  const items = ((res && res.items) || []).filter(l => Number(l.finalBid) >= 300 && Number(l.finalBid) < 200000 && !bg.reject({...l, auctionDate:new Date(Date.now() + 5 * 3600e3).toISOString()}, Date.now(), {maxLeadMs:48 * 3600e3}));
  const rows = [];
  await mapPool(items, 3, async lot => {
    if(Date.now() - started > 42000) return;
    try{
      const q = shim(bg.compsQuery(lot));
      const band = await computeCompsForQ(q);
      if(!band || !(band.median > 0)) return;
      const fake = {...lot, auctionDate:new Date(Date.now() + 5 * 3600e3).toISOString(), currentBid:0, buyNow:0};
      const d = bg.evaluate(fake, band, null, Date.now());
      rows.push({final:Number(lot.finalBid), lo:band.p25, hi:band.p75, mid:band.median, kinds:d ? d.sig.map(x => x.kind) : [], reserve:Number(lot.sellerReserve) || 0});
    }catch(_){}
  });
  const stat = list => {
    if(!list.length) return {n:0};
    const r = list.map(x => x.final / x.mid).sort((a, b) => a - b);
    return {n:list.length, medianFinalToMid:+r[Math.floor(r.length / 2)].toFixed(2), finalBelowMid:+(list.filter(x => x.final <= x.mid).length / list.length).toFixed(2), finalBelowLo:+(list.filter(x => x.final <= x.lo).length / list.length).toFixed(2)};
  };
  const out = {ok:true, sampled:rows.length, baseline:stat(rows), bySignal:{}, ms:Date.now() - started, note:"final/mid<1 — продано дешевле ориентира; сигналы buynow/bid/arch по архиву не проверяются"};
  for(const k of ["acv", "light", "reserve"]) out.bySignal[k] = stat(rows.filter(x => x.kinds.includes(k)));
  out.noSignal = stat(rows.filter(x => !x.kinds.length));
  return out;
}
async function runDealIndex(opts){
  opts = opts || {};
  const bg = require("../server/bargains");
  const started = Date.now(), budget = opts.budgetMs || 46000;
  const out = {ok:true, scanned:0, rejected:{}, candidates:0, evaluated:0, deals:0, refreshed:0, skipped:0, page:0, ms:0};
  if(!(await dealColReady())){ return {ok:false, error:"no_columns"}; }
  const stRow = await syncSbFetch(`/alert_meta?k=eq.deal_index&select=v&limit=1`).catch(() => []);
  const st = (stRow && stRow[0] && stRow[0].v && typeof stRow[0].v === "object") ? stRow[0].v : {};
  const now = Date.now();
  const left = () => budget - (Date.now() - started);
  // 1) уже найденные выгодные: ставки/резерв меняются — пересчитываем (ближайшие торги — чаще)
  try{
    const stale = new Date(now - 25 * 60e3).toISOString(), from = new Date(now + 10 * 60e3).toISOString(), to = new Date(now + DEAL_INDEX_LEAD_MS).toISOString();
    const rows = await syncSbFetch(`/api_lots?deal_mask=gt.0&deal_at=lt.${encodeURIComponent(stale)}&sale_date=gte.${encodeURIComponent(from)}&sale_date=lte.${encodeURIComponent(to)}&select=id&order=deal_at.asc&limit=14`).catch(() => []);
    const lots = await dealLotsByIds((rows || []).map(r => r.id));
    await mapPool(lots, 3, async lot => {
      if(left() < 14000) return;
      try{ const res = await dealEvaluateLot(lot, now); await dealSave(lot, res, now); out.refreshed++; }catch(_){}
    });
  }catch(e){ out.refreshErr = String(e && e.message || e).slice(0, 100); }
  // 2) следующая страница ближайших торгов
  let page = Math.max(1, Number(st.page) || 1), cycles = Number(st.cycles) || 0;
  out.page = page;
  let res = null;
  try{
    res = await searchFromDb(new URLSearchParams({tab:"soon", yearFrom:String(bg.CFG.minYear), condition:"0", smart:"1", noBan:"1", country:"us", vehicleType:"1", sort:"soon", per_page:"100", page:String(page)}));
  }catch(e){ out.dbErr = String(e && e.message || e).slice(0, 120); }
  const items = (res && res.items) || [];
  const cand = [];
  for(const lot of items){
    out.scanned++;
    const why = bg.reject(lot, now, {maxLeadMs:DEAL_INDEX_LEAD_MS});
    if(why === "too_soon" && Date.parse(lot.auctionDate || "") - now > 10 * 60e3){ /* 10–90 мин до торгов — всё ещё считаем */ }
    else if(why){ out.rejected[why] = (out.rejected[why] || 0) + 1; continue; }
    const acv = Number(lot.estimatedRetailValue) || 0, bn = Number(lot.buyNow) || 0, res0 = Number(lot.sellerReserve) || 0, bid = Number(lot.currentBid) || 0;
    // дешёвый предфильтр: считать ориентир (≈1–3 с на лот) только там, где выгода вообще возможна
    const hasPrice = bn > 0 || res0 > 0 || bid > 0, rich = acv >= 12000;
    if(!hasPrice && !rich){ out.rejected.nothing_to_compare = (out.rejected.nothing_to_compare || 0) + 1; continue; }
    cand.push({lot, pri:(bn > 0 ? 1e6 : 0) + (res0 > 0 ? 5e5 : 0) + (bid > 0 ? 2e5 : 0) + acv});
  }
  cand.sort((a, b) => b.pri - a.pri);
  out.candidates = cand.length;
  const toEval = cand.map(x => x.lot);
  const ids = toEval.map(l => l.id);
  const prevRows = ids.length ? await syncSbFetch(`/api_lots?id=in.(${ids.map(x => `"${String(x).replace(/[^a-z0-9_-]/gi, "")}"`).join(",")})&select=id,deal_mask,deal_since`).catch(() => []) : [];
  const prevMap = new Map((prevRows || []).map(r => [r.id, {mask:r.deal_mask || 0, since:r.deal_since || null}]));
  await mapPool(toEval, 3, async lot => {
    if(left() < 3000){ out.skipped++; return; }
    try{
      lot._dealPrev = prevMap.get(lot.id) || {mask:0, since:null};
      const r = await dealEvaluateLot(lot, now);
      out.evaluated++;
      if(r.mask) out.deals++;
      // нули пишем только если раньше был сигнал (иначе не плодим записи); оценённым «без выгоды» метку ставит deal_at
      if(r.mask || lot._dealPrev.mask) await dealSave(lot, r, now);
    }catch(_){ out.skipped++; }
  });
  // курсор: страница за страницей, после последней — заново
  const lastPage = !items.length || items.length < 100;
  if(lastPage){ page = 1; cycles++; } else page++;
  await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
    body:JSON.stringify({k:"deal_index", v:{page, cycles, at:new Date(now).toISOString(), last:{scanned:out.scanned, candidates:out.candidates, evaluated:out.evaluated, deals:out.deals, skipped:out.skipped}}, updated_at:new Date(now).toISOString()})}).catch(() => {});
  out.nextPage = page; out.cycles = cycles;
  out.ms = Date.now() - started;
  return out;
}

async function takeMetaLock(k, ms){
  await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=ignore-duplicates,return=minimal"}, body:JSON.stringify({k, v:{}, updated_at:new Date(0).toISOString()})}).catch(() => {});
  const now = Date.now();
  const rows = await syncSbFetch(`/alert_meta?k=eq.${encodeURIComponent(k)}&updated_at=lt.${encodeURIComponent(new Date(now - ms).toISOString())}`, {
    method:"PATCH", headers:{prefer:"return=representation"}, body:JSON.stringify({updated_at:new Date(now).toISOString()})
  }).catch(() => null);
  return Array.isArray(rows) && rows.length === 1;
}
// Страховая/прокат/лизинговые автопарки — тот же список, что sellerIsInsurance/isRentalName/isFleetName в auctions.js
const INS_SELLER_RE = /insurance|state farm|allstate|progressive|geico|nationwide|farmers|usaa|liberty mutual|statefarm|mapfre|corporate services|financial services|\b(sixt|turo|avis|hertz|enterprise|budget rent|national car|alamo|dollar rent|thrifty|zipcar|getaround|u-?haul|ryder|penske|firefly|payless|fox rent)/i;
const sellerIsIns = s => (/insurance/i.test(String(s.sellerType || "")) && !/non.?insurance/i.test(String(s.sellerType || ""))) || INS_SELLER_RE.test(String(s.seller || ""));
// Метка перекупа для Clean Select (правила Федора, едины с карточкой): 2 — уже продавался; 1 — подозрительный: у НЕ страховой менялся номер лота или 3+ выставлений
// (страховая выставляет тот же лот 2–4 раза — норма; у неё 1 только при 8+ выставлениях или 3+ номерах лота). Продавец неизвестен коду (нет полей) — старые мягкие пороги.
function resaleLevel(stub, lotNo, saleIso){
  const curDay = String(saleIso || "").slice(0, 10);
  const past = (stub.priceHistory || []).filter(e => !e.current && !(curDay && String(e.date).slice(0, 10) === curDay) && !(Date.parse(e.date) > Date.now()));
  const soldBefore = past.some(e => e.status === "sold");
  const lots = new Set(past.map(e => e.lot).filter(Boolean)); lots.add(String(lotNo));
  if(soldBefore) return 2;
  // Перекуп — только когда МЕНЯЕТСЯ номер лота (машина реально уходила на новые торги под другим
  // номером). Просто повтор ТОГО ЖЕ номера много раз (прокат, непроданный лот) — это не перекуп,
  // убрали триггер по количеству повторов (Федор 29.09.2026).
  const sellerKnown = stub.seller !== undefined || stub.sellerType !== undefined;
  if(sellerKnown && !sellerIsIns(stub)) return lots.size >= 2 ? 1 : 0;
  return lots.size >= 3 ? 1 : 0;
}
// Окно «идут торги» для текущих вкладок: лот с датой старта старше 30 мин уже почти наверняка продан (лоты аукциона идут по одному), а проверить каждый нельзя.
const LIVE_GRACE_MS = 30 * 60e3;
function parseEngineRange(query){
  const one = k => {
    const v = Number(String(query.get(k) || "").replace(",", "."));
    return Number.isFinite(v) && v > 0 && v < 20 ? Math.round(v * 10) / 10 : null;
  };
  return {from:one("engineFrom"), to:one("engineTo")};
}
function engineLitersOf(text){
  const m = /^\s*(\d{1,2}\.\d)\s*l/i.exec(String(text || ""));
  return m ? Number(m[1]) : 0;
}

// Заливка api_lots.engine_l из payload.engine («2.0l i-4 …» → 2.0). Порция — SQL-функция fill_engine_l (skip locked).
// ---- Перепроверка лотов «Купить сейчас» (25.09.2026): покупка по Buy Now не меняет основную запись лота в фиде (BMW 530e 45914882 висел «купить за $9 100» после продажи),
// поэтому лоты выкупа опрашиваем по кругу. Курсор (sale_date, id) — в alert_meta.bn_cursor; за тик ≈250 лотов, ближайшие торги первыми.
// Готова ли колонка bn_checked_at (миграция 20260930): включает режим кулдауна.
let bnColState = {ok:false, at:0};
async function bnColReady(){
  const ttl = bnColState.ok ? 600e3 : 60e3;
  if(Date.now() - bnColState.at < ttl) return bnColState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=bn_checked_at&limit=1`); ok = true; }catch(_){ ok = false; }
  bnColState = {ok, at:Date.now()};
  return ok;
}
// 30.09.2026 (Федор: «байнау смотри сам, чтобы не пропускать интересные лоты») — единый 6-часовой
// кулдаун одинаково редко освежал и лот, который сыграет через 21 день, и лот, который сыграет через
// час: самые «горящие» (где Buy Now кто-то мог перехватить прямо сейчас) рисковали устареть на многие
// часы. Три пояса срочности вместо одного — близкие к торгам лоты освежаются в разы чаще, дальние
// остаются на прежнем 6-часовом ритме (там торопиться некуда).
// 27.11.2026 (лимит провайдера исчерпан): Buy Now у провайдера обновляется раз в ~15 мин, покупка закрывает лот и приходит в /archived-lots —
// опрос по одному лоту чаще бессмысленен. Кулдауны ×3, лимит за тик 250 → 80.
const BN_COOLDOWN_URGENT_MS = 30 * 60e3;    // ≤4ч до торгов
const BN_COOLDOWN_SOON_MS = 3 * 3600e3;     // 4ч–3дня и пост-аукционные
const BN_COOLDOWN_MS = 12 * 3600e3;         // 3–21 день
async function runBuyNowCheck(budgetMs = 44000){
  const t0 = Date.now();
  const out = {ok:true, checked:0, sold:0, fail:0};
  if(!sbUp()) return {ok:true, skipped:"db down"};

  // ── Режим кулдауна (аудит расхода API 30.09.2026): помечаем проверенные лоты
  // bn_checked_at и не перепроверяем их ~6ч. После первого прохода пула крон тратит
  // запросы только на новые/подгоревшие лоты — расход падает в разы. ──
  if(await bnColReady()){
    const now = Date.now();
    // 02.10.2026 (Федор, Mercedes GLS IAAI 45986218: «забрал байнау, ты этого не видишь»): окно начиналось
    // с now−2ч — лоты, купленные по Buy Now ПОСЛЕ дня торгов (на следующий день и т.п.), в опрос не попадали
    // вовсе. Пост-аукционный выкуп — ровно когда реально покупают не-проданный лот. Расширяю окно на 3 дня
    // назад; «после-торговым» buy-now даю отдельный кулдаун 2ч (не 20-мин «urgent», чтобы не разгонять расход).
    const winFrom = encodeURIComponent(new Date(now - 3 * 86400e3).toISOString());
    const winTo = encodeURIComponent(new Date(now + 21 * 86400e3).toISOString());
    const nowIso = encodeURIComponent(new Date(now).toISOString());
    const urgentEdge = encodeURIComponent(new Date(now + 4 * 3600e3).toISOString());
    const soonEdge = encodeURIComponent(new Date(now + 3 * 86400e3).toISOString());
    const cutUrgent = encodeURIComponent(new Date(now - BN_COOLDOWN_URGENT_MS).toISOString());
    const cutSoon = encodeURIComponent(new Date(now - BN_COOLDOWN_SOON_MS).toISOString());
    const cutFar = encodeURIComponent(new Date(now - BN_COOLDOWN_MS).toISOString());
    const dueExpr = `or=(bn_checked_at.is.null,` +
      `and(sale_date.lte.${nowIso},bn_checked_at.lt.${cutSoon}),` +                                  // пост-аукционный buy-now (дата прошла) — 2ч
      `and(sale_date.gt.${nowIso},sale_date.lte.${urgentEdge},bn_checked_at.lt.${cutUrgent}),` +      // ≤4ч до торгов — 20 мин
      `and(sale_date.gt.${urgentEdge},sale_date.lte.${soonEdge},bn_checked_at.lt.${cutSoon}),` +
      `and(sale_date.gt.${soonEdge},bn_checked_at.lt.${cutFar}))`;
    const url = `/api_lots?select=id,auction,lot,sale_date&archived=eq.false&buy_now=gt.0&status_id=neq.6&sale_date=gte.${winFrom}&sale_date=lte.${winTo}&${dueExpr}&order=sale_date.asc&limit=160`;
    const rows = await syncSbFetch(url).catch(() => null);
    if(!Array.isArray(rows)) return {ok:false, error:"read failed"};
    out.mode = "cooldown"; out.due = rows.length;
    let idx = 0; const checkedIds = [];
    const worker = async () => {
      while(idx < rows.length && Date.now() - t0 < budgetMs){
        const r = rows[idx++];
        checkedIds.push(r.id);
        try{
          const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:String(r.lot)}));
          out.checked++;
          // 22.12.2026 (BMW X7 Copart 70602346 висел «купить за $21 500» месяцами): основная запись лота у фида устаревает, а выкуп виден только в истории по VIN —
          // для лотов с прошедшей датой и Buy Now сверяем историю по VIN (attachVinHistory сама отметит продажу по Buy Now → statusId 6).
          if(Number(lot.statusId) !== 6 && Number(lot.buyNow) > 0 && Date.parse(lot.auctionDate || "") < Date.now()) await attachVinHistory(lot).catch(() => {});
          const ts = Date.parse(lot.auctionDate || "");
          if(Number(lot.statusId) === 6 && Number.isFinite(ts) && ts < Date.now()){
            // 07.10.2026 (Федор: «машина может быть продана пару дней назад, у тебя это висит
            // актуальным»): раньше требовали finalBid>0 из фида — а при покупке по Buy Now фид
            // часто флипает statusId в 6 БЕЗ цены (current_bid/VIN-история ещё не догнали, см.
            // normalizeLot/bnSale), и строка так и оставалась «в продаже» в каталоге навсегда —
            // upsertClosedLot ни разу не вызывался. upsertClosedLot САМ не требует finalBid>0
            // (архивирует по statusId+дате), этот крон был единственным местом с лишним гейтом.
            // Этот запрос — только buy_now>0 лоты, значит реальная цена продажи известна точно:
            // Buy Now — фиксированная цена, покупатель платит ровно её.
            if(!(Number(lot.finalBid) > 0) && Number(lot.buyNow) > 0) lot.finalBid = lot.buyNow;
            upsertClosedLot(lot); out.sold++;
          }
        }catch(e){ out.fail++; }
      }
    };
    await Promise.all(Array.from({length:8}, worker));
    // Отмечаем все опрошенные (одним PATCH) — чтобы не перепроверять до истечения кулдауна.
    if(checkedIds.length){
      const now = new Date().toISOString();
      const ids = checkedIds.map(id => `"${String(id).replace(/"/g, "")}"`).join(",");
      await syncSbFetch(`/api_lots?id=in.(${ids})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({bn_checked_at:now})}).catch(() => {});
    }

    // 02.10.2026 (Федор: «надо проверять такие байнау лоты чаще, чтобы мы видели актуальную информацию»):
    // лоты «на утверждении» (status_id=4) БЕЗ Buy Now в выборку выше не попадали вовсе — её фильтр
    // buy_now=gt.0 их отсекал, а другие кроны их тоже не трогают (syncsettle — только ±3ч от торгов,
    // синк — только недавно изменившиеся). Именно они могли неделями висеть со вчерашним статусом
    // в базе и на сайте, хотя IAAI/Copart часто вешают Buy Now на такой лот на следующее утро (Honda
    // Clarity IAAI 46183031 — тот же кейс, что чинили час назад для подписок на алерты; здесь — то же
    // самое для ВСЕХ таких лотов, не только тех, на кого подписались в Telegram). Отдельный бюджетный
    // проход в том же кроне (не плодим новый): тот же bn_checked_at-кулдаун (~6ч) — хватает, чтобы
    // поймать «на утро» в течение дня, не разгоняя расход API. Окно — 14 дней назад (дальше лот почти
    // наверняка уже не оживёт, добьёт ночной sweep). upsertClosedLot сама решает: продан → в архив,
    // появился Buy Now/статус сменился → «оживляет» строку, ничего не изменилось → не трогает.
    const remain = budgetMs - (Date.now() - t0);
    if(remain > 4000){
      const apFrom = encodeURIComponent(new Date(Date.now() - 14 * 86400e3).toISOString());
      // 07.10.2026: тут была ссылка на несуществующую переменную `cutoff` (ReferenceError) — весь этот
      // блок («на утверждении» без Buy Now) падал на КАЖДОМ запуске крона с момента добавления 02.10.2026,
      // ни разу реально не выполнившись (ошибка глушилась общим catch в диспетчере action=buynowcheck,
      // поэтому молча). Это и есть прямая причина жалобы «байнау остаётся на проданной машине» — фича,
      // которую добавили именно под неё, не работала вовсе. `cutSoon` (2ч) — тот же кулдаун, что у
      // пост-аукционных Buy Now в ветке выше (сюда тоже торопиться на 20-мин «urgent» незачем).
      const apUrl = `/api_lots?select=id,auction,lot,sale_date&archived=eq.false&status_id=eq.4&buy_now=eq.0&sale_date=gte.${apFrom}&sale_date=lte.${encodeURIComponent(new Date().toISOString())}&or=(bn_checked_at.is.null,bn_checked_at.lt.${cutSoon})&order=sale_date.desc&limit=120`;
      const apRows = await syncSbFetch(apUrl).catch(() => null);
      if(Array.isArray(apRows) && apRows.length){
        out.approvalDue = apRows.length;
        const t1 = Date.now(); let aIdx = 0; const apChecked = [];
        const apWorker = async () => {
          while(aIdx < apRows.length && Date.now() - t1 < remain - 1500){
            const r = apRows[aIdx++]; apChecked.push(r.id);
            try{
              const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:String(r.lot)}));
              out.checked++;
              upsertClosedLot(lot);
              if(Number(lot.buyNow) > 0) out.gotBuyNow = (out.gotBuyNow || 0) + 1;
            }catch(e){ out.fail++; }
          }
        };
        await Promise.all(Array.from({length:6}, apWorker));
        if(apChecked.length){
          const now2 = new Date().toISOString();
          const ids2 = apChecked.map(id => `"${String(id).replace(/"/g, "")}"`).join(",");
          await syncSbFetch(`/api_lots?id=in.(${ids2})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({bn_checked_at:now2})}).catch(() => {});
        }
      }
    }

    // 07.11.2026 (Федор: «лоты Buy Now без даты — проверкой раз в несколько часов»): лоты выкупа БЕЗ даты торгов
    // (sale_date is null) в выборки выше не попадали (там sale_date ≥ now−3д) — покупку по ним мы видели только
    // когда кто-то открыл карточку. Отдельный проход с тем же кулдауном bn_checked_at, но ~6ч (BN_COOLDOWN_MS) —
    // «в несколько часов» — и небольшим лимитом на тик, чтобы не разгонять расход API.
    const remain3 = budgetMs - (Date.now() - t0);
    if(remain3 > 4000){
      const cutUnd = encodeURIComponent(new Date(Date.now() - BN_COOLDOWN_MS).toISOString());
      const unUrl = `/api_lots?select=id,auction,lot&archived=eq.false&buy_now=gt.0&status_id=neq.6&sale_date=is.null&or=(bn_checked_at.is.null,bn_checked_at.lt.${cutUnd})&order=synced_at.desc&limit=120`;
      const unRows = await syncSbFetch(unUrl).catch(() => null);
      if(Array.isArray(unRows) && unRows.length){
        out.undatedDue = unRows.length;
        const t2 = Date.now(); let uIdx = 0; const unChecked = [];
        const unWorker = async () => {
          while(uIdx < unRows.length && Date.now() - t2 < remain3 - 1500){
            const r = unRows[uIdx++]; unChecked.push(r.id);
            try{
              const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:String(r.lot)}));
              out.checked++;
              const ts = Date.parse(lot.auctionDate || "");
              if(Number(lot.statusId) === 6 && Number.isFinite(ts) && ts < Date.now()){
                if(!(Number(lot.finalBid) > 0) && Number(lot.buyNow) > 0) lot.finalBid = lot.buyNow;
                out.sold++;
              }
              upsertClosedLot(lot);   // сама решает: продан → архив; появилась дата/цена → обновит строку; без изменений — не трогает
            }catch(e){ out.fail++; }
          }
        };
        await Promise.all(Array.from({length:6}, unWorker));
        if(unChecked.length){
          const ids3 = unChecked.map(id => `"${String(id).replace(/"/g, "")}"`).join(",");
          await syncSbFetch(`/api_lots?id=in.(${ids3})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({bn_checked_at:new Date().toISOString()})}).catch(() => {});
        }
      }
    }

    // 27.11.2026 (Федор, IAAI 46423375 и ещё 9 лотов со скриншота каталога: «эти тоже проданы»): список фида отдаёт Timed-лоты, которые
    // уже ПРОДАНЫ (22–26.11, ставка ≥ резерва), с «будущей» датой следующего слота (27.11 17:00, 01–04.12 14:30…) — сами лоты (/search-lot)
    // показывают продажу. В выборке 100 Timed-лотов с датой ≥03.12 87 оказались такими. Эвристикой «ставка ≥ резерва = продан» это не
    // отличить от идущего раунда (там ставка тоже может быть ≥ резерва до конца торгов), поэтому проверяем сам лот: Timed IAAI, торги в
    // будущем, ставка ≥ 97% резерва (две продажи прошли с 2450 при резерве 2500) → /search-lot → upsertClosedLot (продан → архив, дата → новая).
    const remain4 = budgetMs - (Date.now() - t0);
    if(remain4 > 4000){
      const cutT = encodeURIComponent(new Date(Date.now() - BN_COOLDOWN_MS).toISOString());
      const tUrl = `/api_lots?select=id,auction,lot,sale_date,current_bid,sr:payload->>sellerReserve&archived=eq.false&status_id=neq.6&auction=eq.iaai&payload->>timed=eq.true&current_bid=gt.0&sale_date=gt.${nowIso}&sale_date=lte.${encodeURIComponent(new Date(now + 10 * 86400e3).toISOString())}&or=(bn_checked_at.is.null,bn_checked_at.lt.${cutT})&order=sale_date.asc&limit=300`;
      const tRowsAll = await syncSbFetch(tUrl).catch(() => null);
      const tRows = Array.isArray(tRowsAll) ? tRowsAll.filter(r => Number(r.sr) > 0 && Number(r.current_bid) >= Number(r.sr) * 0.97).slice(0, 100) : [];
      if(tRows.length){
        out.timedMetDue = tRows.length;
        const t3 = Date.now(); let tIdx = 0; const tChecked = [];
        const tWorker = async () => {
          while(tIdx < tRows.length && Date.now() - t3 < remain4 - 1500){
            const r = tRows[tIdx++]; tChecked.push(r.id);
            try{
              const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:String(r.lot)}));
              out.checked++;
              if(Number(lot.statusId) === 6) out.timedSold = (out.timedSold || 0) + 1;
              upsertClosedLot(lot);
            }catch(e){ out.fail++; }
          }
        };
        await Promise.all(Array.from({length:6}, tWorker));
        if(tChecked.length){
          const ids4 = tChecked.map(id => `"${String(id).replace(/"/g, "")}"`).join(",");
          await syncSbFetch(`/api_lots?id=in.(${ids4})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({bn_checked_at:new Date().toISOString()})}).catch(() => {});
        }
      }
    }

    out.ms = Date.now() - t0;
    return out;
  }

  // ── Фолбэк без колонки: прежний курсорный обход (перепроверяет по кругу). ──
  const meta = await syncSbFetch(`/alert_meta?k=eq.bn_cursor&select=v`).catch(() => null);
  let cur = (Array.isArray(meta) && meta[0] && meta[0].v) || {};
  // 30.09.2026 (Федор: «расход API 40k→108k за 3 часа при простое сайта») — нашёл: этот прогон ходил
  // по ВСЕМ лотам с buy_now без верхней границы даты (пул — десятки тысяч, action=count даёт buyNow
  // total 43k+) и БЕЗ отметки «уже проверен» — курсор просто крутится по кругу вечно, каждый полный
  // круг заново тратит по 1 запросу AuctionsAPI (fetchDetail=/search-lot) НА КАЖДЫЙ лот, включая те,
  // что выставлены на продажу через месяцы и никак не горят. При 900 лотов/тик и тике раз в 3 мин —
  // потолок ~18 000 запросов/час только с этого крона, постоянно, независимо от трафика сайта.
  // Сужаю окно до +21 дня (актуальный «Buy Now скоро» горизонт, дальние лоты не нуждаются в проверке
  // раз в минуты — их подхватят syncsettle/syncclosed по факту прошедшей даты) и режу лимит 900→250 —
  // это одновременно и чаще освежает действительно горящий пул (круг короче), и режет потолок до ~5000/ч.
  const q = (extra, lim) => `/api_lots?select=id,auction,lot,sale_date&archived=eq.false&buy_now=gt.0&status_id=neq.6&sale_date=gte.${encodeURIComponent(new Date(Date.now() - 3 * 86400e3).toISOString())}&sale_date=lte.${encodeURIComponent(new Date(Date.now() + 21 * 86400e3).toISOString())}${extra}&order=sale_date.asc,id.asc&limit=${lim}`;
  const after = cur.sd ? `&or=(sale_date.gt.${encodeURIComponent(cur.sd)},and(sale_date.eq.${encodeURIComponent(cur.sd)},id.gt.${encodeURIComponent(cur.id || "")}))` : "";
  let rows = await syncSbFetch(q(after, 250)).catch(() => null);
  if(!Array.isArray(rows)) return {ok:false, error:"read failed"};
  out.wrapped = !rows.length;
  if(!rows.length){ rows = await syncSbFetch(q("", 250)).catch(() => []); cur = {}; }
  let idx = 0, last = null;
  const worker = async () => {
    while(idx < rows.length && Date.now() - t0 < budgetMs){
      const r = rows[idx++]; last = r;
      try{
        const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:String(r.lot)}));
        out.checked++;
        const ts = Date.parse(lot.auctionDate || "");
        // 07.10.2026: тот же фикс, что и в cooldown-ветке выше (finalBid>0 не требуем, Buy Now
        // цена фиксированная и известна точно) — этот фолбэк-обход (без колонки bn_checked_at)
        // имел тот же лишний гейт.
        if(Number(lot.statusId) === 6 && Number.isFinite(ts) && ts < Date.now()){
          if(!(Number(lot.finalBid) > 0) && Number(lot.buyNow) > 0) lot.finalBid = lot.buyNow;
          upsertClosedLot(lot); out.sold++;
        }
      }catch(e){ out.fail++; }
    }
  };
  await Promise.all(Array.from({length:8}, worker));
  if(idx > 0 && rows[idx - 1]){
    const l = rows[Math.min(idx, rows.length) - 1];
    await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"bn_cursor", v:{sd:l.sale_date, id:l.id}, updated_at:new Date().toISOString()})}).catch(() => {});
    out.cursor = l.sale_date;
  }
  out.ms = Date.now() - t0;
  return out;
}

let trimColState = {ok:false, at:0};
async function trimColReady(){
  const ttl = trimColState.ok ? 600e3 : 60e3;
  if(Date.now() - trimColState.at < ttl) return trimColState.ok;
  let ok = false;
  try{ await syncSbFetch(`/api_lots?select=vin_trim&limit=1`); ok = true; }catch(_){ ok = false; }
  trimColState = {ok, at:Date.now()};
  return ok;
}
// ---- Тип силовой установки по VIN (NHTSA vPIC) → api_lots.fuel_x (см. server/powertrain.js) ----
const ptMemo = new Map();   // VIN → {x, src, at}: страница лота и повторные листинги не ходят в vPIC каждый раз
async function runPowertrainFill(budgetMs = 42000){
  const t0 = Date.now();
  const out = {ok:true, done:0, vpic:0, rules:0, mild:0, failBatches:0, rounds:0};
  if(!sbUp()) return {ok:true, skipped:"db down"};
  if(!(await fuelXReady())) return {ok:true, skipped:"нет колонок fuel_x (миграция 20260925_fuel_x.sql)"};
  const useTrim = await trimColReady();   // есть колонка vin_trim → очередь по ней и пакетная запись через set_pt (иначе как раньше: только fuel_x)
  // Одноразово (25.09.2026): «гибриды», определённые ЗАПАСНЫМИ правилами (fuel_src=2), считались по старой логике (EPA «Hybrid» = мягкие гибриды Audi/Mercedes…) — ставим в очередь заново
  if(useTrim){
    try{
      const done = await syncSbFetch(`/alert_meta?k=eq.pt_rules_v2&select=k`);
      if(Array.isArray(done) && !done.length){
        await syncSbFetch(`/api_lots?archived=eq.false&fuel_src=eq.2&fuel_x=in.(3,5)`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({vin_trim:null})});
        await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=ignore-duplicates,return=minimal"}, body:JSON.stringify({k:"pt_rules_v2", v:{}, updated_at:new Date().toISOString()})});
        out.requeued = true;
      }
    }catch(_){}
  }
  // Одноразово: «мягкие» от vPIC (src 4) пересматриваем — у Toyota/Hyundai/Honda/Ford с «Hybrid» в названии это полные гибриды
  if(useTrim){
    try{
      const done = await syncSbFetch(`/alert_meta?k=eq.pt_mild_v3&select=k`);
      if(Array.isArray(done) && !done.length){
        await syncSbFetch(`/api_lots?archived=eq.false&fuel_src=eq.4`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({vin_trim:null})});
        await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=ignore-duplicates,return=minimal"}, body:JSON.stringify({k:"pt_mild_v3", v:{}, updated_at:new Date().toISOString()})});
        out.requeuedMild = true;
      }
    }catch(_){}
  }
  const since = new Date(Date.now() - 3600e3).toISOString();   // ближайшие торги первыми (ушедшие вчера не нужны)
  // Один прогон очереди (общий для живых и архивных лотов — см. ниже). filterQ — доп. условие PostgREST (archived+сортировка).
  async function pumpQueue(filterQ, deadline){
    while(Date.now() - t0 < deadline && out.rounds < 30){
      out.rounds++;
      const rows = await syncSbFetch(`/api_lots?select=id,vin,title,year,fuel_id,make:payload->>make,model:payload->>model&${useTrim ? "vin_trim=is.null" : "fuel_x=is.null"}&${filterQ}&limit=200`).catch(() => null);
      if(!Array.isArray(rows) || !rows.length) return true;   // очередь пуста — переходим к следующей фазе
      const vins = [...new Set(rows.map(r => String(r.vin || "").toUpperCase()).filter(powertrain.validVin))];
      const chunks = []; for(let i = 0; i < vins.length; i += 50) chunks.push(vins.slice(i, i + 50));
      const maps = await Promise.all(chunks.map(c => powertrain.vpicBatch(c)));
      const byVin = new Map(); let failed = false;
      maps.forEach(m => { if(!m) failed = true; else m.forEach((v, k) => byVin.set(k, v)); });
      if(failed) out.failBatches++;
      const groups = new Map(); const batch = {};
      for(const r of rows){
        const vin = String(r.vin || "").toUpperCase();
        const valid = powertrain.validVin(vin);
        // vPIC не ответил по этой пачке — строку не помечаем (повторим на следующем тике), иначе цикл ушёл бы в правила навсегда
        if(valid && failed && !byVin.has(vin)) continue;
        const d = powertrain.decide({make:r.make, model:r.model, year:r.year, title:r.title, fuelId:r.fuel_id}, valid ? byVin.get(vin) : null);
        if(d.src === 1) out.vpic++; else if(d.src === 4){ out.vpic++; out.mild++; } else out.rules++;
        if(useTrim){ batch[r.id] = {x:d.x, s:d.src, t:valid ? powertrain.trimFromVpic(byVin.get(vin)) : ""}; continue; }
        const k = d.x + "|" + d.src;
        if(!groups.has(k)) groups.set(k, []);
        groups.get(k).push(r.id);
      }
      if(useTrim){
        const ids = Object.keys(batch);
        if(!ids.length) return true;
        try{ await syncSbFetch("/rpc/set_pt", {method:"POST", body:JSON.stringify({p:batch})}); out.done += ids.length; }catch(e){ out.patchErr = (out.patchErr || 0) + 1; out.err = String(e.message || e).slice(0, 100); return false; }
        if(failed) return false;
        continue;
      }
      if(!groups.size) return true;
      for(const [k, ids] of groups){
        const [x, src] = k.split("|").map(Number);
        for(let i = 0; i < ids.length; i += 50){
          const chunk = ids.slice(i, i + 50).map(encodeURIComponent).join(",");
          await syncSbFetch(`/api_lots?id=in.(${chunk})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({fuel_x:x, fuel_src:src})}).catch(() => { out.patchErr = (out.patchErr || 0) + 1; });
        }
        out.done += ids.length;
      }
      if(failed) return false;
    }
    return false;   // вышли по бюджету/лимиту раундов, очередь не пуста
  }
  // Фаза 1 (как раньше) — живые/ближайшие лоты, их видят покупатели прямо сейчас: до 65% бюджета.
  await pumpQueue(`archived=eq.false&year=gte.2005&sale_date=gte.${encodeURIComponent(since)}&order=sale_date.asc`, (budgetMs - 9000) * 0.65);
  // Фаза 2 (27.09.2026): АРХИВНЫЕ (уже проданные) лоты — раньше вообще не попадали в эту очередь, поэтому «Ориентир ставки»
  // почти не мог опереться на fuel_x при поиске похожих продаж (пул comps берётся именно из архива). Свежие продажи первыми —
  // они полезнее для текущих оценок. Остаток бюджета после фазы 1.
  out.rounds = 0;
  await pumpQueue("archived=eq.true&status_id=eq.6&year=gte.2005&order=sale_date.desc", budgetMs - 9000);
  out.ms = Date.now() - t0;
  return out;
}
// Страница лота: тип силовой установки по VIN (кэш в памяти на 12 ч); сбой vPIC → правила. Поля: lot.fuelKind (1–5), lot.fuelSrc, lot.powertrainLevel
async function attachPowertrain(lot){
  try{
    const vin = String(lot.vin || "").toUpperCase();
    let d = null;
    if(powertrain.validVin(vin)){
      const hit = ptMemo.get(vin);
      if(hit && Date.now() - hit.at < 12 * 3600e3) d = hit.d;
      else{
        const m = await powertrain.vpicBatch([vin], 6000);
        const raw = m && m.get(vin);
        d = powertrain.kindFromVpic(raw);
        if(d){ d.trim = powertrain.trimFromVpic(raw); d.disp = Number(raw && raw.DisplacementL) || 0; d.vModel = String((raw && raw.Model) || "").trim(); }
        if(d){ ptMemo.set(vin, {d, at:Date.now()}); if(ptMemo.size > 2000) ptMemo.clear(); }
      }
    }
    if(!d) d = powertrain.kindFromRules({make:lot.make, model:lot.model, year:lot.year, title:lot.title, fuelId:{diesel:1, electric:2, hybrid:3, gasoline:4}[String(lot.fuel || "").toLowerCase()] || (/hybrid/i.test(String(lot.fuel)) ? 3 : 4)});
    lot.fuelKind = d.x; lot.fuelSrc = d.src; if(d.level) lot.powertrainLevel = d.level;
    if(d.disp > 0) lot.vinEngineL = Math.round(d.disp * 10) / 10;   // объём двигателя по VIN (л)
    // Модель по VIN важнее фида: у Copart бывает «Model X» на VIN Model 3 (5YJ3…). Только Tesla — там модель однозначно задаёт 4-й знак VIN;
    // у остальных марок названия vPIC и фида не совпадают по написанию (330i / 3 Series), подмена дала бы ошибки.
    if(d.vModel && /tesla/i.test(String(lot.make || "")) && /^(Model [3SXY]|Cybertruck)$/i.test(d.vModel) && d.vModel.toLowerCase() !== String(lot.model || "").toLowerCase()){
      const old = String(lot.model || "");
      lot.modelFeed = old; lot.model = d.vModel;
      if(lot.title && old) lot.title = lot.title.replace(new RegExp(old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), d.vModel);
      lot.body = /^Model [3S]$/i.test(d.vModel) ? "sedan" : "suv";
    }
    if(lot.title){ lot.titleFeed = lot.title; lot.title = powertrain.fullTitle(lot.title, {trim:d.trim || "", kind:d.x}); }
    // заодно исправляем строку в базе (если колонки есть)
    if(lot.id && Number(lot.statusId) !== 6 && await fuelXReady()){
      syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(lot.id)}&archived=eq.false`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({fuel_x:d.x, fuel_src:d.src})}).catch(() => {});
    }
  }catch(_){ /* необязательное поле */ }
}

// Фиктивные лоты Copart (25.09.2026): 9-значные номера 99xxxxxxx — 6745 «лотов» без фото, без штата, без продавца, с числом вместо повреждения
// (damage «61016245»); на copart.com их нет. Настоящие номера Copart — 8 цифр. Не пускаем в базу/поиск и один раз вычищаем то, что уже попало.
const isFakeLot = lot => {
  if(!lot) return false;
  const a = String(lot.auction || "").toLowerCase(), n = String(lot.lot || "");
  return a === "copart" && n.length === 9 && n.startsWith("99");
};
const FAKE_LOT_ID_FILTER = "id.not.like.copart-99_______";
async function purgeFakeLots(deadline){
  if(!sbUp()) return {skipped:"db down"};
  const meta = await syncSbFetch(`/alert_meta?k=eq.fake_purge_v1&select=v`).catch(() => null);
  if(Array.isArray(meta) && meta[0] && meta[0].v && meta[0].v.done) return {done:true};
  let deleted = 0;
  while(Date.now() < deadline){
    const rows = await syncSbFetch(`/api_lots?select=id&id=like.copart-99_______&limit=300`).catch(() => null);
    if(!Array.isArray(rows)) return {deleted, error:"read failed"};
    if(!rows.length){
      await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"fake_purge_v1", v:{done:true, at:new Date().toISOString()}, updated_at:new Date().toISOString()})}).catch(() => {});
      return {deleted, done:true};
    }
    for(let i = 0; i < rows.length && Date.now() < deadline; i += 50){
      const chunk = rows.slice(i, i + 50).map(r => encodeURIComponent(r.id)).join(",");
      await syncSbFetch(`/api_lots?id=in.(${chunk})`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
      deleted += Math.min(50, rows.length - i);
    }
  }
  return {deleted};
}

// Разовая дочистка: строки с country=null получают страну по провинции/штату (см. lotCountry). Порциями из enginefill (cron */3).
// v3 (30.11.2026): у части лотов IAAI Канада state_code пуст, провинция только в тексте локации («oshawa, ontario») — читаем и его.
// Курсор (sale_date, id): строки, страну которых определить нельзя, остаются как есть и не зацикливают выборку.
async function fixNullCountries(deadline){
  if(!sbUp()) return {skipped:"db down"};
  const meta = await syncSbFetch(`/alert_meta?k=eq.country_fix_v3&select=v`).catch(() => null);
  const mv = Array.isArray(meta) && meta[0] && meta[0].v ? meta[0].v : {};
  if(mv.done) return {done:true};
  if(mv.retryAt && Date.parse(mv.retryAt) > Date.now()) return {wait:true};
  const save = v => syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"country_fix_v3", v, updated_at:new Date().toISOString()})}).catch(() => {});
  let cd = mv.cd || new Date(Date.now() - 2 * 3600e3).toISOString(), cid = mv.cid || "", fixed = Number(mv.fixed) || 0;
  while(Date.now() < deadline){
    const after = cid ? `&or=(sale_date.gt.${encodeURIComponent(cd)},and(sale_date.eq.${encodeURIComponent(cd)},id.gt.${encodeURIComponent(cid)}))` : `&sale_date=gte.${encodeURIComponent(cd)}`;
    const rows = await syncSbFetch(`/api_lots?select=id,state_code,sale_date,loc:payload->>location&country=is.null&archived=eq.false${after}&order=sale_date.asc,id.asc&limit=300`).catch(() => null);
    if(!Array.isArray(rows)){ await save({cd, cid, fixed, retryAt:new Date(Date.now() + 10 * 60e3).toISOString()}); return {fixed, error:"read failed"}; }
    if(!rows.length){ await save({done:true, at:new Date().toISOString(), fixed}); return {fixed, done:true}; }
    const ca = [], us = [];
    for(const r of rows){
      cd = r.sale_date; cid = r.id;
      let c = countryByState(r.state_code);
      if(!c){
        const tail = String(r.loc || "").split(",").pop().toLowerCase().trim();
        if(tail && CA_REGION_CODES.has(tail)) c = "ca";
      }
      if(c) (c === "ca" ? ca : us).push(encodeURIComponent(r.id));
    }
    for(const [code, ids] of [["ca", ca], ["us", us]]){
      for(let i = 0; i < ids.length && Date.now() < deadline + 5000; i += 50){
        await syncSbFetch(`/api_lots?id=in.(${ids.slice(i, i + 50).join(",")})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({country:code})}).catch(() => {});
      }
    }
    fixed += ca.length + us.length;
    await save({cd, cid, fixed});
  }
  return {fixed};
}

// Дочистка марок: строки без make_id получают марку/модель по названию (см. deriveMakeModel). Курсор по id, порциями из enginefill.
// Приоритетный проход: канадские лоты (их мало, ~600) без make_id — каждый тик, независимо от общего курсора (30.11.2026:
// общий курсор идёт по дате и упирался в тысячи грузовиков/погрузчиков без марки, до IAAI Канады не доходил).
async function fixCanadaMakes(deadline){
  const from = encodeURIComponent(new Date(Date.now() - 2 * 3600e3).toISOString());
  const rows = await syncSbFetch(`/api_lots?select=id,title,year&country=eq.ca&make_id=is.null&archived=eq.false&sale_date=gte.${from}&order=sale_date.asc&limit=400`).catch(() => null);
  if(!Array.isArray(rows)) return {error:"read failed"};
  const groups = new Map();
  for(const r of rows){
    let d = null; try{ d = deriveMakeModel(r.title, r.year); }catch(_){}
    if(!d) continue;
    const k = `${d.makeId}:${d.modelId || ""}`;
    if(!groups.has(k)) groups.set(k, {patch:{make_id:d.makeId, model_id:d.modelId}, ids:[]});
    groups.get(k).ids.push(encodeURIComponent(r.id));
  }
  let fixed = 0;
  for(const g of groups.values()){
    for(let i = 0; i < g.ids.length && Date.now() < deadline; i += 50){
      await syncSbFetch(`/api_lots?id=in.(${g.ids.slice(i, i + 50).join(",")})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify(g.patch)}).catch(() => {});
      fixed += Math.min(50, g.ids.length - i);
    }
  }
  return {seen:rows.length, fixed};
}

async function fixMissingMakes(deadline){
  if(!sbUp()) return {skipped:"db down"};
  let ca = null; try{ ca = await fixCanadaMakes(Date.now() + 6000); }catch(e){ ca = {error:String(e.message || e).slice(0, 80)}; }
  const rest = await fixMissingMakesCursor(deadline);
  return {...rest, ca};
}
async function fixMissingMakesCursor(deadline){
  const meta = await syncSbFetch(`/alert_meta?k=eq.make_fix_v2&select=v`).catch(() => null);
  const mv = Array.isArray(meta) && meta[0] && meta[0].v ? meta[0].v : {};
  if(mv.done) return {done:true};
  if(mv.retryAt && Date.parse(mv.retryAt) > Date.now()) return {wait:true};
  const save = v => syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"make_fix_v2", v, updated_at:new Date().toISOString()})}).catch(() => {});
  // Курсор (sale_date, id): строки, чью марку определить нельзя (мото и т.п.), остаются без make_id — без курсора цикл бы на них стоял.
  let cd = mv.cd || new Date(Date.now() - 2 * 3600e3).toISOString(), cid = mv.cid || "", fixed = Number(mv.fixed) || 0, scanned = 0;
  while(Date.now() < deadline){
    const after = cid ? `&or=(sale_date.gt.${encodeURIComponent(cd)},and(sale_date.eq.${encodeURIComponent(cd)},id.gt.${encodeURIComponent(cid)}))` : `&sale_date=gte.${encodeURIComponent(cd)}`;
    const rows = await syncSbFetch(`/api_lots?select=id,title,year,sale_date&make_id=is.null&archived=eq.false${after}&order=sale_date.asc,id.asc&limit=300`).catch(() => null);
    if(!Array.isArray(rows)){ await save({cd, cid, fixed, retryAt:new Date(Date.now() + 10 * 60e3).toISOString()}); return {fixed, error:"read failed"}; }
    if(!rows.length){ await save({done:true, at:new Date().toISOString(), fixed}); return {fixed, done:true}; }
    const groups = new Map();
    for(const r of rows){
      cd = r.sale_date; cid = r.id; scanned++;
      let d = null; try{ d = deriveMakeModel(r.title, r.year); }catch(_){}
      if(!d) continue;
      const k = `${d.makeId}:${d.modelId || ""}`;
      if(!groups.has(k)) groups.set(k, {patch:{make_id:d.makeId, model_id:d.modelId}, ids:[]});
      groups.get(k).ids.push(encodeURIComponent(r.id));
    }
    for(const g of groups.values()){
      for(let i = 0; i < g.ids.length && Date.now() < deadline + 5000; i += 50){
        await syncSbFetch(`/api_lots?id=in.(${g.ids.slice(i, i + 50).join(",")})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify(g.patch)}).catch(() => {});
        fixed += Math.min(50, g.ids.length - i);
      }
    }
    await save({cd, cid, fixed});
  }
  return {fixed, scanned};
}

async function runEngineFill(){
  const t0 = Date.now();
  const out = {ok:true, filled:0, rounds:0};
  try{
    while(Date.now() - t0 < 40000 && out.rounds < 16){
      const n = await syncSbFetch("/rpc/fill_engine_l", {method:"POST", body:JSON.stringify({n:2500})});
      out.rounds++;
      out.filled += Number(n) || 0;
      if(!(Number(n) >= 2500)) break;
    }
  }catch(e){ out.ok = false; out.error = String(e.message || e).slice(0, 160); }
  try{ out.fake = await purgeFakeLots(Date.now() + 15000); }catch(e){ out.fake = {error:String(e.message || e).slice(0, 100)}; }
  try{ out.country = await fixNullCountries(Date.now() + 12000); }catch(e){ out.country = {error:String(e.message || e).slice(0, 100)}; }
  try{ out.makes = await fixMissingMakes(Date.now() + 12000); }catch(e){ out.makes = {error:String(e.message || e).slice(0, 100)}; }
  // Тип продавца (фильтр каталога): заливка seller_kind порциями; нет функции/колонки (миграция не выполнена) — молча пропускаем.
  try{
    out.sellerKind = 0;
    for(let k = 0; k < 6 && Date.now() - t0 < 42000; k++){
      const n = await syncSbFetch("/rpc/fill_seller_kind", {method:"POST", body:JSON.stringify({n:2500})});
      out.sellerKind += Number(n) || 0;
      if(!(Number(n) >= 2500)) break;
    }
  }catch(e){ out.sellerKindErr = String(e.message || e).slice(0, 80); }
  // Тот же тик пересчитывает live_until идущих аукционов (SQL-функция refresh_live_until: позиция лота в линии + 15 мин)
  // 07.11.2026: тяжёлая оконная функция падала по таймауту (34 ошибки/сутки, до 29 с каждая) при вызове раз в 3 мин — теперь раз в ~15 мин.
  if(new Date().getUTCMinutes() % 15 < 3)
  try{ out.live = Number(await syncSbFetch("/rpc/refresh_live_until", {method:"POST", body:JSON.stringify({factor:1.3, margin:10})})) || 0; }
  catch(e){
    try{ out.live = Number(await syncSbFetch("/rpc/refresh_live_until", {method:"POST", body:"{}"})) || 0; out.liveOld = true; }   // версия без параметров (×1.5 + 15)
    catch(e2){ out.liveErr = String(e2.message || e2).slice(0, 100); }
  }
  out.ms = Date.now() - t0;
  return out;
}

// ── Прицельный обход IAAI под публикацию Timed (30.09.2026, Федор: «Timed публикуется раз в
// сутки ночью по нашему времени, хочу видеть все разом 3 раза в день — 8-9, 12-13, после 18»).
// Обычный курсор upcoming идёт по кругу ЧАСАМИ (делит бюджет с changes на каждом 2-мин тике) —
// пока он сам дойдёт до IAAI, свежая суточная пачка Timed уже устареет наполовину. Этот крон
// гоняет ТУ ЖЕ syncImportPage (обычная, не forced-запись — sameKeyFields уже сравнивает
// payload.timed после сегодняшнего фикса детектора, лишнего не переписывает) прицельно и часто,
// но ТОЛЬКО в узкие окна вокруг публикации (расписание — vercel.json, domain_id IAAI=1). Курсор —
// свой (alert_meta.timed_cursor), не трогает общий lock_at основного синка, значит не мешает ему.
const TIMED_SYNC_WINDOW_HOURS = 96;   // с запасом покрывает суточный цикл публикации Timed
async function runTimedSync(budgetMs = 45000){
  const t0 = Date.now();
  const out = {ok:true, pages:0, imported:0};
  if(!sbUp()) return {ok:true, skipped:"db down"};
  if(!(await takeMetaLock("timed_sync", 90000))) return {ok:true, lockedOut:true};
  const today = new Date().toISOString().slice(0, 10);
  const meta = await syncSbFetch(`/alert_meta?k=eq.timed_cursor&select=v`).catch(() => null);
  let cur = (Array.isArray(meta) && meta[0] && meta[0].v) || {};
  // 16.12.2026 (Федор: «у IAAI 10 513 Timed, у нас 8 692»): раньше проход шёл ОДИН раз в сутки (done на весь день), и всё, что IAAI
  // добавлял в Timed после утра, появлялось только на следующий день. Теперь отдельный проход в КАЖДОЕ окно расписания (05/09/15/16 UTC).
  const hourKey = new Date().getUTCHours();
  if(cur.date !== today || cur.hour !== hourKey) cur = {date:today, hour:hourKey, page:1};   // новый день или новое окно — обход заново
  if(cur.done){ out.alreadyDone = true; return out; }       // обход этого окна уже завершён — следующий тик в то же окно не тратит квоту зря
  let page = cur.page || 1;
  const deadline = t0 + budgetMs;
  const saveCursor = async v => { try{ await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"timed_cursor", v, updated_at:new Date().toISOString()})}); }catch(_){} };
  while(Date.now() < deadline){
    const got = await syncImportPage("/cars", page, {next_hours_auction:String(TIMED_SYNC_WINDOW_HOURS), domain_id:"1"}, {}, deadline);
    out.pages++;
    out.imported += Math.max(0, syncImportPage.lastWritten - syncImportPage.lastUnchanged);
    // Баг «курсор стоит на одной странице навсегда» пофикшен в первоисточнике — syncImportPage.lastComplete
    // теперь сам учитывает degrading-пропуски (см. комментарий там же).
    if(got && !syncImportPage.lastComplete) break;   // реально не успели дописать страницу — продолжим с неё же в следующем тике окна
    if(got < SYNC_PER_PAGE){
      out.doneToday = true;
      await saveCursor({date:today, hour:hourKey, page:1, done:true});
      return out;
    }
    page++;
  }
  await saveCursor({date:today, hour:hourKey, page});
  out.cursorPage = page;
  out.ms = Date.now() - t0;
  return out;
}

// Фоновая починка ошибочных меток «перекуп» по ВСЕЙ базе (Федор 16.10.2026: «устрани это и на других
// лотах»). Сценарий ошибки: vin_hist снят, когда раунд был последним у лота (фид метит его «sold» с
// пред-ставкой), потом лот перевыставили под тем же номером → старая метка resale 1/2 висит в api_lots.
// Идём курсором по живым лотам с resale in (1,2), берём их кэш vin_hist, понижаем «sold»-записи того же
// лота, у которого ЖИВАЯ строка с датой торгов позже записи, пересчитываем уровень и ТОЛЬКО ПОНИЖАЕМ
// (без продавца в stub резаль-правило могло бы и повысить — не рискуем). Без единого запроса к фиду:
// только Supabase. Зовётся из крона resalecheck с малым бюджетом; по кругу (курсор в alert_meta).
async function runResaleFix(budgetMs){
  const t0 = Date.now();
  const out = {ok:true, scanned:0, fixed:0, pages:0};
  let cursor = "";
  try{ const m = await syncSbFetch(`/alert_meta?k=eq.resale_fix_cursor&select=v`); cursor = String(m?.[0]?.v?.id || ""); }catch(_){}
  const saveCursor = id => syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"resale_fix_cursor", v:{id}, updated_at:new Date().toISOString()})}).catch(() => {});
  while(Date.now() - t0 < budgetMs){
    let rows;
    try{
      rows = await syncSbFetch(`/api_lots?archived=eq.false&status_id=neq.6&resale=in.(1,2)&vin=not.is.null${cursor ? `&id=gt.${encodeURIComponent(cursor)}` : ""}&select=id,vin,lot,resale&order=id.asc&limit=200`);
    }catch(e){ out.error = String(e.message || e).slice(0, 120); break; }
    if(!Array.isArray(rows) || !rows.length){ cursor = ""; await saveCursor(""); break; }   // круг завершён — следующий тик начнёт заново
    out.pages++; out.scanned += rows.length;
    const vins = [...new Set(rows.map(r => String(r.vin || "").toUpperCase()).filter(isValidVin))];
    const hist = {};
    try{ const hs = await syncSbFetch(`/vin_hist?vin=in.(${vins.join(",")})&select=vin,entries`); for(const h of hs || []) if(Array.isArray(h.entries)) hist[h.vin] = h.entries; }catch(_){}
    const ids = new Set();
    for(const v of Object.keys(hist)) for(const x of hist[v]) if(x.status === "sold" && x.lot && x.auction) ids.add(`${x.auction}-${x.lot}`);
    const live = {};
    if(ids.size){ try{ const lr = await syncSbFetch(`/api_lots?id=in.(${[...ids].join(",")})&archived=eq.false&status_id=neq.6&select=id,sale_date`); for(const r of lr || []) if(r.sale_date) live[r.id] = Date.parse(r.sale_date); }catch(_){} }
    const byLevel = {0:[], 1:[]};
    for(const r of rows){
      const es = hist[String(r.vin || "").toUpperCase()]; if(!es) continue;
      let hit = false;
      const fixed = es.map(x => {
        if(x.status === "sold"){ const t = live[`${x.auction}-${x.lot}`], d = Date.parse(x.date); if(Number.isFinite(t) && Number.isFinite(d) && t > d + 3600e3){ hit = true; return {...x, status:"not_sold"}; } }
        return x;
      });
      if(!hit) continue;
      const lvl = resaleLevel({priceHistory:fixed}, "", "");
      if(lvl < Number(r.resale)) byLevel[lvl].push(r.id);
    }
    const stamp = new Date().toISOString();
    for(const lvl of [0, 1]) if(byLevel[lvl].length){
      try{ await syncSbFetch(`/api_lots?id=in.(${byLevel[lvl].join(",")})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({resale:lvl, resale_at:stamp})}); out.fixed += byLevel[lvl].length; }catch(_){}
    }
    cursor = rows[rows.length - 1].id; await saveCursor(cursor);
    if(rows.length < 200){ cursor = ""; await saveCursor(""); break; }
  }
  out.ms = Date.now() - t0;
  return out;
}
const RESALE_RULES_AT = "2026-09-30T18:00:00Z";   // метки, поставленные раньше, считались по старым правилам — пересчитываем
async function runResaleCheck(budgetMs){
  const t0 = Date.now();
  const out = {ok:true, checked:0, clean:0, relisted:0, resold:0, skipped:0, fail:0};
  if(!(await takeMetaLock("resale", 50000))) return {ok:true, lockedOut:true};
  // Одноразово (24.09.2026): метки перекупа считались по старым правилам («sold» раунд того же лота, выставленного снова) — пересчитываем.
  try{
    const done = await syncSbFetch(`/alert_meta?k=eq.resale_reset_v2&select=k`);
    if(Array.isArray(done) && !done.length){
      await syncSbFetch(`/api_lots?archived=eq.false&resale=in.(1,2)&sale_date=gte.${new Date().toISOString()}&sale_date=lte.${new Date(Date.now() + 72 * 3600e3).toISOString()}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({resale_at:null})});
      await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=ignore-duplicates,return=minimal"}, body:JSON.stringify({k:"resale_reset_v2", v:{}, updated_at:new Date().toISOString()})});
    }
  }catch(_){}
  const since = encodeURIComponent(new Date(Date.now() - 2 * 3600e3).toISOString());
  // 26.11.2026 (экономия лимита провайдера): метку ставим только лотам с торгами в ближайшие 36 ч — дальние получат её позже
  // (или сразу при открытии лота: detail/vinhist пишут resale сами).
  const until = encodeURIComponent(new Date(Date.now() + 36 * 3600e3).toISOString());
  let rows;
  try{
    // 06.12.2026 (Федор: «проверяй перекупов»): замер показал, что Clean Select не скрыл НИ ОДНОГО из 11 лотов с прошлой продажей — очередь (100 лотов за тик, всё подряд по дате)
    // не успевала за ~7–14 тыс. лотов окна, а ~85% из них страховые, где перекупов почти нет. Теперь в фоне проверяем в первую очередь дилеров/частников и неизвестных
    // (`seller_kind` 2 и 0; страховые и прокат — при открытии лота/карточки или по правилу 8+ заходов), окно 72 ч (замер: за пределами 36 ч Clean Select пропускал ~10% перекупов), 150 лотов за тик.
    const skFilter = (await sellerKindReady().catch(() => false)) ? "&seller_kind=in.(0,2)" : "";
    const until48 = encodeURIComponent(new Date(Date.now() + 72 * 3600e3).toISOString());
    rows = await syncSbFetch(`/api_lots?archived=eq.false&or=(resale_at.is.null,resale_at.lt.${RESALE_RULES_AT})&vin=not.is.null&year=gte.2017${skFilter}&sale_date=gte.${since}&sale_date=lte.${skFilter ? until48 : until}&select=id,vin,lot,sale_date,buy_now,erv:payload-%3E%3EestimatedRetailValue,seller:payload-%3E%3Eseller,sellerType:payload-%3E%3EsellerType&order=sale_date.asc&limit=${skFilter ? 300 : 200}`);
  }catch(e){ return {ok:false, error:String(e.message || e).slice(0, 160)}; }
  const buckets = {0:[], 1:[], 2:[]};
  const storedMap = {};
  try{
    const vinsAll = [...new Set(rows.map(r => String(r.vin || "").toUpperCase()).filter(isValidVin))];
    const sinceIso = encodeURIComponent(new Date(Date.now() - 24 * 3600e3).toISOString());
    for(let i = 0; i < vinsAll.length; i += 100){
      const part = await syncSbFetch(`/vin_hist?vin=in.(${vinsAll.slice(i, i + 100).join(",")})&checked_at=gt.${sinceIso}&select=vin,entries`);
      for(const x of part || []) storedMap[x.vin] = x.entries;
    }
  }catch(_){}
  let idx = 0, stop = false;
  const worker = async () => {
    while(!stop && Date.now() - t0 < budgetMs){
      const r = rows[idx++]; if(!r) return;
      const vin = String(r.vin || "").toUpperCase();
      if(!isValidVin(vin)){ buckets[0].push(r.id); continue; }
      if((resaleFailedVins.get(vin) || 0) > Date.now()){ out.skipped++; continue; }
      const stub = {vin, lot:String(r.lot || ""), auctionDate:r.sale_date || "", estimatedRetailValue:Number(r.erv) || 0, buyNow:Number(r.buy_now) || 0, priceHistory:[], seller:r.seller || "", sellerType:r.sellertype || r.sellerType || ""};
      if(Array.isArray(storedMap[vin])){ stub.priceHistory = storedMap[vin]; stub._vinOk = true; out.fromStore = (out.fromStore || 0) + 1; }
      else await attachVinHistory(stub);
      if(!stub._vinOk){ out.fail++; resaleFailedVins.set(vin, Date.now() + 10 * 60e3); if(resaleFailedVins.size > 5000) resaleFailedVins.clear(); if(out.fail >= 4) stop = true; continue; }
      buckets[resaleLevel(stub, r.lot, r.sale_date)].push(r.id);
    }
  };
  await Promise.all(Array.from({length:6}, worker));
  const stamp = new Date().toISOString();
  // 29.09.2026 (аудит): PATCH раньше был безусловным по id — а «мгновенная» запись resale из
  // detail/vinhist (живой просмотр лота во время этого прогона, до ~42с) пишет ТОЛЬКО когда
  // resale_at ещё null (compare-and-set), поэтому могла успеть проскочить МЕЖДУ чтением батча
  // (строка 4286) и этим PATCH — и тут же стиралась нашим более старым результатом. Гонка чинится
  // условием «трогаем только то, что не переписали ПОСЛЕ старта этого прогона» (t0): свежая
  // мгновенная запись (resale_at ≥ t0) остаётся, старое/пустое (resale_at < t0 или null) — как раньше.
  const t0Iso = encodeURIComponent(new Date(t0).toISOString());
  for(const level of [0, 1, 2]){
    const ids = buckets[level];
    for(let i = 0; i < ids.length; i += 60){
      const chunk = ids.slice(i, i + 60);
      await syncSbFetch(`/api_lots?id=in.(${chunk.map(encodeURIComponent).join(",")})&or=(resale_at.is.null,resale_at.lt.${t0Iso})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({resale:level, resale_at:stamp})}).catch(() => { out.fail++; });
    }
    out.checked += ids.length;
  }
  out.clean = buckets[0].length; out.relisted = buckets[1].length; out.resold = buckets[2].length;
  out.queue = rows.length; out.ms = Date.now() - t0;
  return out;
}

const handlerInner = async function handler(request, response){
  const query = getQuery(request);
  require("../server/watercraft").normalizeQuery(query);   // vehicleType=70/71 (лодки/гидроциклы) → тип 7 + wc
  const action = query.get("action") || "search";

  // 19.12.2026 (Федор: «блок на вин страницах» для посетителей не из Молдовы): страна по заголовку Vercel — без БД, cookie и записи IP.
  // Страница /vin/<VIN> лежит в CDN-кэше, поэтому страну отдаём отдельным лёгким запросом (no-store), а не вшиваем в HTML.
  if(action === "geo"){
    const c = String(request.headers["x-vercel-ip-country"] || "").trim().toUpperCase();
    response.setHeader("Cache-Control", "no-store");
    // город (x-vercel-ip-city, в URL-кодировке) — для плашки «Приднестровье» (geo.js); только буквы/пробел/дефис
    let city = ""; try{ city = decodeURIComponent(String(request.headers["x-vercel-ip-city"] || "")).replace(/[^\p{L} \-']/gu, "").slice(0, 40); }catch(_){}
    sendJson(response, 200, {ok:true, country:/^[A-Z]{2}$/.test(c) ? c : "", city});
    return;
  }

  // ── Гейт диагностик (аудит 30.09.2026): read-only служебные экшены раскрывали
  // внутренние данные и ПРОИЗВОДНЫЕ закрытой таблицы Федора (actualToGuideRatio/impliedK,
  // строки guide_miss), а также давали произвольный read-запрос к БД (explain) и жгли
  // квоту фида. Теперь только для админа (клиент их не вызывает — проверено). ──
  const ADMIN_ONLY_ACTIONS = new Set([
    // read-only диагностики
    "explain", "compstest", "dealbacktest", "missdiag", "acvcalib", "ptaudit", "ptstatus", "vinhealth", "feedcount", "salescoverage", "archprobe", "rawfields", "rawgens", "dbstatus",
    // ручные maintenance-экшены С ЗАПИСЬЮ (не в кронах и не в GitHub Actions) — только админ
    "teslafix", "syncghosts", "salesbackfill",
    // учёт расхода запросов к auctionsapi
    "apiusage", "apibadge",
    // состояние SQL-миграций (какие таблицы/колонки уже есть)
    "migstatus",
    // итоги недели с аукциона: предпросмотр (GET) и публикация в канал (POST)
    "auctionweek"
  ]);
  if(ADMIN_ONLY_ACTIONS.has(action)){
    const {isAuthenticated} = require("../server/auth");
    if(action === "migstatus" || action === "auctionweek"){ if(!await require("../server/managers").gate(request, response, "system")) return; }
    else if(!isAuthenticated(request)){ sendJson(response, 401, {ok:false, error:"Нет доступа"}); return; }
  }

  // Лёгкий счётчик для плашки админа (admin-badge.js, шапка админки): сколько запросов к auctionsapi за квотные сутки. Без запросов к БД —
  // значение держит предохранитель (`apiLoad`, пересчёт раз в 45 с по общим корзинам всех экземпляров).
  if(action === "apibadge"){
    const now = Date.now(), d = new Date(now);
    let reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), QUOTA_RESET_H, 7);
    if(reset <= now) reset += 86400e3;
    sendJson(response, 200, {ok:true, used:apiLoad.day, limit:500000, level:apiLoad.level, perHour:apiLoad.rate, resetAt:new Date(reset).toISOString(),
      blockedUntil:apiDownUntil > now ? new Date(apiDownUntil).toISOString() : null, thresholds:[DAY_L1, DAY_L2, DAY_L3]}, {"cache-control":"private, no-store"});
    return;
  }
  // Расход запросов к auctionsapi по эндпоинтам (per-instance, с холодного старта).
  if(action === "apiusage" && query.get("hours")){
    // Общий расход по всем экземплярам за N часов (из alert_meta apiuse:*), по часам и эндпоинтам.
    const hours = Math.min(72, Math.max(1, Number(query.get("hours")) || 24));
    try{
      const since = usageHourKey(Date.now() - hours * 3600e3);
      const rows = await syncSbFetch(`/alert_meta?k=like.${encodeURIComponent("apiuse:*")}&select=k,v&limit=5000`);
      const perHour = Object.create(null), byEp = Object.create(null), byAct = Object.create(null), byCombo = Object.create(null); let total = 0;
      for(const r of rows || []){
        const h = String(r.k).split(":")[1];
        if(!h || h < since) continue;
        for(const [key, n] of Object.entries(r.v || {})){
          const [ep, act] = String(key).split("@");
          perHour[h] = (perHour[h] || 0) + n; byEp[ep] = (byEp[ep] || 0) + n; total += n;
          const ak = act || "(старый счётчик)"; byAct[ak] = (byAct[ak] || 0) + n;
          const ck = ak + " → " + ep; byCombo[ck] = (byCombo[ck] || 0) + n;
        }
      }
      const hoursArr = Object.keys(perHour).sort().map(h => ({hour:h, calls:perHour[h]}));
      const eps = Object.entries(byEp).sort((a, b) => b[1] - a[1]).map(([endpoint, calls]) => ({endpoint, calls, perDayEq: Math.round(calls / hours * 24)}));
      const acts = Object.entries(byAct).sort((a, b) => b[1] - a[1]).map(([action, calls]) => ({action, calls, perHour:Math.round(calls / hours)}));
      const combos = Object.entries(byCombo).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, calls]) => ({k, calls}));
      const l429 = await syncSbFetch(`/alert_meta?k=eq.api_429&select=v&limit=1`).then(r => r && r[0] && r[0].v).catch(() => null);
      const whoRows = await syncSbFetch(`/alert_meta?k=like.${encodeURIComponent("apiwho:*")}&updated_at=gte.${encodeURIComponent(new Date(Date.now() - 20 * 60e3).toISOString())}&select=v&limit=50`).catch(() => []);
      const whoSum = Object.create(null); for(const r of whoRows || []) for(const [k, n] of (r.v && r.v.top) || []) whoSum[k] = (whoSum[k] || 0) + n;
      const who = Object.entries(whoSum).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, calls]) => ({who:k, calls}));
      const lsamp = await syncSbFetch(`/alert_meta?k=eq.live_search&select=v&limit=1`).then(r => r && r[0] && r[0].v).catch(() => null);
      sendJson(response, 200, {ok:true, hours, total, perDayEq:Math.round(total / hours * 24), limitPerDay:500000, last429:l429 || null, liveSearch:lsamp || null, who, load:{level:apiLoad.level, perHour:apiLoad.rate, last24h:apiLoad.day, levels:{day:[DAY_L1, DAY_L2, DAY_L3], hour:[LOAD_L1, LOAD_L2]}}, byAction:acts, top:combos, byEndpoint:eps, perHour:hoursArr,
        note:"сумма по всем экземплярам; счётчик включён с момента деплоя, часы до него пусты; hot-lots.js/lot.js не входят"}, {"cache-control":"no-store"});
    }catch(e){ sendJson(response, 200, {ok:false, error:String(e.message || e)}, {"cache-control":"no-store"}); }
    return;
  }
  // 15.12.2026 (аудит: «нет списка, какие SQL-миграции выполнены»): admin-вкладка «Система» → какие таблицы/колонки уже есть в базе. Проба = select колонки limit 1.
  if(action === "migstatus"){
    const P = [
      ["api_lots", "id", "20260825_api_lots", "Лоты (основная таблица)"], ["api_cache", "cache_key", "20260720_api_cache", "Кэш ответов"],
      ["api_lots", "fuel_x", "20260925_fuel_x", "Тип силовой установки по VIN"], ["api_lots", "vin_trim", "20260925_vin_trim", "Комплектация по VIN"],
      ["api_lots", "resale", "20260924_resale", "Метка перекупа (Clean Select)"], ["api_lots", "engine_l", "20260924_engine_l", "Объём двигателя"],
      ["api_lots", "live_until", "20260924_live_until", "Идущие торги (live_until)"], ["api_lots", "lane", "20260924_run_line", "Линия/номер в очереди"],
      ["api_lots", "seller_kind", "20261107_seller_kind", "Тип продавца"], ["api_lots", "bn_checked_at", "20260930_bn_checked_at", "Кулдаун проверки Buy Now"],
      ["api_lots", "photos", "20261126_lot_photos", "Полный набор фото лота"], ["api_lots", "deal_mask", "20261208_deals", "Выгодные лоты"],
      ["api_lots", "first_seen", "20260924_alerts", "first_seen (новые лоты)"],
      ["vin_hist", "vin", "20260924_vin_hist", "История по VIN"], ["price_guide", "id", "20260922_price_guide", "Таблица оценки (конфиденциальна)"],
      ["guide_miss", "lot_id", "20260927_guide_miss", "Самодиагностика ориентира"], ["alert_links", "token", "20260924_alerts", "Telegram: привязки"],
      ["alert_subs", "id", "20260924_alerts", "Telegram: подписки"], ["alert_meta", "k", "20260924_alerts", "Служебное хранилище"],
      ["hero_counts", "id", "20261214_hero_counts", "Числа в списках hero"], ["ca_results", "car_id", "20261209_ca_results", "Итоги торгов Канады"],
      ["cab_items", "chat_id", "20261124_cabinet", "Кабинет: избранное/заметки/машины"], ["cab_deals", "id", "20261125_cab_deals", "Кабинет: сделки"],
      ["cab_deals", "calc", "20261125_cab_deals_calc", "Сделки: расчёт доставки/таможни"], ["cab_deals", "chat_id", "20261126_cab_deals_chat", "Сделки: привязка к клиенту"],
      ["cab_events", "chat_id", "20261126_cab_clients", "Журнал действий клиентов"], ["cab_picks", "chat_id", "20261126_cab_clients", "Подборки клиентам"],
      ["cab_msgs", "chat_id", "20261127_cab_msgs", "Переписка с клиентом"],
      ["leads", "channel", "20261204_attribution", "Заявки: канал трафика"], ["site_hits", "ch", "20261204_attribution", "Визиты: канал"],
      ["vehicles", "price_includes", "20260921_vehicles_offer_fields", "Авто в пути: поля предложения"]
    ];
    const out = [];
    for(const [table, col, file, label] of P){
      let ok = false, err = "";
      try{ await Promise.race([syncSbFetch(`/${table}?select=${col}&limit=1`), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 6000))]); ok = true; }
      catch(e){ err = String(e.message || e).slice(0, 100); }
      out.push({table, col, file, label, ok, err: ok ? "" : err});
    }
    sendJson(response, 200, {ok:true, items:out, missing:out.filter(x => !x.ok).length}, {"cache-control":"no-store"});
    return;
  }
  if(action === "apiusage"){
    const mins = Math.max(1, (Date.now() - apiUsage.since) / 60000);
    const eps = Object.entries(apiUsage.byEndpoint).sort((a, b) => b[1] - a[1])
      .map(([ep, n]) => ({endpoint: ep, calls: n, perHour: Math.round(n / mins * 60)}));
    sendJson(response, 200, {
      ok: true, note: "per-instance, in-memory (сбрасывается на холодном старте); hot-lots.js/lot.js — отдельные функции, сюда не входят",
      sinceMinutes: Math.round(mins), total: apiUsage.total, perHour: Math.round(apiUsage.total / mins * 60),
      rateLimited: apiUsage.rateLimited, forbidden: apiUsage.forbidden, lastForbidden: apiUsage.lastForbidden, byEndpoint: eps
    }, {"cache-control": "no-store"});
    return;
  }

  // Крон/синк-экшены (Vercel Cron и GitHub Actions шлют Authorization: Bearer CRON_SECRET):
  // разрешаем валидному секрету ИЛИ админу. Если CRON_SECRET не задан в env — НЕ блокируем
  // (обратная совместимость: исключаем риск залочить синк при отсутствии переменной).
  const CRON_ACTIONS = new Set(["synclots", "syncclosed", "syncsold", "syncsettle", "alerttick", "resalecheck", "enginefill", "warm", "ptfill", "buynowcheck", "timedsync", "factsrefresh", "countrefresh", "dealscan", "dealindex"]);
  if(CRON_ACTIONS.has(action)){
    const secret = process.env.CRON_SECRET;
    if(!secret && process.env.VERCEL_ENV === "production" && !require("../server/auth").isAuthenticated(request)){
      // в production без CRON_SECRET крон-экшены не открываем всем (раньше «не задан → пропускаем»)
      console.error("[cron] CRON_SECRET не задан — действие " + action + " закрыто");
      return sendJson(response, 401, {ok:false, error:"unauthorized"});
    }
    if(secret){
      const auth = String(request.headers["authorization"] || "");
      const m = auth.match(/^Bearer\s+(.+)$/i);
      let ok = false;
      if(m){
        try{ const a = Buffer.from(m[1]), b = Buffer.from(secret); ok = a.length === b.length && require("crypto").timingSafeEqual(a, b); }catch(_){ ok = false; }
      }
      if(!ok){
        const {isAuthenticated} = require("../server/auth");
        if(!isAuthenticated(request)){ sendJson(response, 401, {ok:false, error:"Нет доступа"}); return; }
      }
    }
  }

  if(action === "lead") return handleLead(request, response);
  // 13.12.2026: скрыть / вернуть / полностью удалить данные по VIN (админка → «Скрыть VIN»). GET — список, POST {vin, mode:"hide"|"show"|"purge", note}.
  if(action === "vinhide"){
    if(!await require("../server/managers").gate(request, response, "vinhide")) return;
    const VH = require("../server/vin-hidden");
    const noStore = {"cache-control":"no-store"};
    try{
      await VH.load(syncSbFetch, true);
      if(request.method === "GET"){
        sendJson(response, 200, {ok:true, vins:Object.entries(VH.currentMap()).map(([vin, m]) => ({vin, ...m})).sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")))}, noStore);
        return;
      }
      if(request.method !== "POST"){ methodNotAllowed(response, ["GET", "POST"]); return; }
      const body = await readBody(request);
      const vin = VH.clean(body.vin);
      const mode = String(body.mode || "hide");
      if(mode === "purge" && !require("../server/auth").isAuthenticated(request)){ sendJson(response, 403, {ok:false, error:"Удалить окончательно может только администратор"}, noStore); return; }
      if(!VH.isVin(vin)){ sendJson(response, 400, {ok:false, error:"Некорректный VIN (17 символов, без I, O, Q)"}, noStore); return; }
      const map = {...VH.currentMap()};
      const out = {ok:true, vin, mode};
      if(mode === "show"){ delete map[vin]; }
      else if(mode === "hide" || mode === "purge"){
        map[vin] = {at:new Date().toISOString(), note:String(body.note || "").slice(0, 200), purged:mode === "purge"};
        if(mode === "purge"){
          // Окончательно: строки лотов (в т.ч. архив) и накопленная история. Активные лоты синк может завести снова — их скрывает список.
          const lots = await syncSbFetch(`/api_lots?vin=eq.${vin}&select=id&limit=500`).catch(() => []);
          out.lots = Array.isArray(lots) ? lots.length : 0;
          await syncSbFetch(`/api_lots?vin=eq.${vin}`, {method:"DELETE", headers:{prefer:"return=minimal"}});
          await syncSbFetch(`/vin_hist?vin=eq.${vin}`, {method:"DELETE", headers:{prefer:"return=minimal"}}).catch(() => {});
        }
      }else{ sendJson(response, 400, {ok:false, error:"mode: hide | show | purge"}, noStore); return; }
      await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"},
        body:JSON.stringify([{k:VH.KEY, v:{vins:map}, updated_at:new Date().toISOString()}])});
      VH.remember(map);
      out.total = Object.keys(map).length;
      sendJson(response, 200, out, noStore);
    }catch(error){
      sendJson(response, 500, {ok:false, error:String(error && error.message || error).slice(0, 200)}, noStore);
    }
    return;
  }
  // Публикация лота в канал — POST, поэтому диспетчеризуем ДО общего GET-гейта ниже.
  if(action === "tgpost"){
    const {requireAdmin} = require("../server/auth");
    if(!requireAdmin(request, response)) return;
    if(request.method !== "POST"){ methodNotAllowed(response, ["POST"]); return; }
    try{
      const body = await readBody(request);
      const result = await postLotToChannel({caption:body.caption, photos:body.photos});
      sendJson(response, 200, {ok:true, ...result});
    }catch(error){
      sendJson(response, error.status || 500, {ok:false, error:String(error.message || error).slice(0, 300)});
    }
    return;
  }
  // 15.12.2026 (Федор: «давай статистику с аукциона»): итоги недели — предпросмотр текста и публикация в канал (только админ, POST = публикация).
  if(action === "auctionweek"){
    try{
      const aw = require("../server/auction-week");
      const days = Math.min(Math.max(Number(query.get("days")) || 7, 1), 31);
      const r = await aw.build(syncSbFetch, days, {channel:true});
      if(request.method !== "POST"){ sendJson(response, 200, {ok:true, text:r.text, stats:r.stats, canPost:!!(tgPostToken() && tgPostChannel())}, {"cache-control":"no-store"}); return; }
      if(!r.text){ sendJson(response, 400, {ok:false, error:"За период нет проданных лотов — публиковать нечего."}); return; }
      const posted = await postLotToChannel({caption:r.text, photos:[]});
      sendJson(response, 200, {ok:true, ...posted}, {"cache-control":"no-store"});
    }catch(error){
      sendJson(response, error.status || 500, {ok:false, error:String(error.message || error).slice(0, 300)}, {"cache-control":"no-store"});
    }
    return;
  }
  if(action === "vinhealth"){
    // Здоровье истории по VIN: сбои/запасной источник (в пределах инстанса) и покрытие проверкой Clean Select.
    const url = (process.env.SUPABASE_URL || "").replace(/\/$/, ""), key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
    const cnt = async path => {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 6000);
      try{
        const r = await fetch(`${url}/rest/v1${path}`, {headers:{apikey:key, authorization:`Bearer ${key}`, prefer:"count=planned", range:"0-0", "range-unit":"items"}, signal:ctl.signal});
        return Number(String(r.headers.get("content-range") || "").split("/").pop()) || 0;
      }catch(_){ return null; }
      finally{ clearTimeout(timer); }
    };
    const out = {ok:true, instance:{...vinFailStat, minutes:Math.round((Date.now() - vinFailStat.since) / 60000)}};
    out.vinStored = await cnt("/vin_hist?select=vin");
    out.upcomingChecked = await cnt(`/api_lots?select=id&archived=eq.false&resale_at=not.is.null&sale_date=gte.${encodeURIComponent(new Date().toISOString())}`);
    out.upcomingTotal = await cnt(`/api_lots?select=id&archived=eq.false&vin=not.is.null&sale_date=gte.${encodeURIComponent(new Date().toISOString())}`);
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  // ВРЕМЕННО: поля сырого лота фида (без картинок) — ищем номер лота в зале / очередь торгов.
  if(action === "rawfields"){
    try{
      const auction = normalizeAuction(query.get("auction")), lot = String(query.get("lot") || "").replace(/[^\w-]/g, "");
      const payload = await fetchJson(`${AUCTIONS_API_BASE}/search-lot/${encodeURIComponent(lot)}/${auctionsApiDomain(auction)}?prices_history=1`);
      const out = {};
      // 27.10.2026 (Федор: «проверь, отдаёт ли фид 360-обзор лота, как у DreamBid») — по умолчанию
      // поля image/photo/thumb/url/link/video вырезались (диагностика строилась под другую задачу —
      // смотреть НЕмедийные поля). &media=1 показывает их тоже (полные значения, не обрезанные до 60
      // символов — ссылки длиннее), чтобы увидеть, есть ли вообще в ответе что-то про 360/spin/tour/
      // virtual, прежде чем что-то строить вслепую.
      const showMedia = query.get("media") === "1";
      const walk = (o, path, depth) => {
        if(depth > 6 || o == null) return;
        if(Array.isArray(o)){ if(o.length) walk(o[0], path + "[0]", depth + 1); return; }
        if(typeof o === "object"){ for(const [k, v] of Object.entries(o)) walk(v, path ? path + "." + k : k, depth + 1); return; }
        const isMedia = /image|photo|thumb|url|link|video|spin|tour|360|virtual/i.test(path);
        if(isMedia && !showMedia) return;
        out[path] = String(o).slice(0, isMedia ? 300 : 60);
      };
      walk(payload, "", 0);
      sendJson(response, 200, {ok:true, fields:out}, {"cache-control":"no-store"});
    }catch(e){ sendJson(response, 200, {ok:false, error:String(e.message || e).slice(0, 160)}); }
    return;
  }
  // Очередь онлайн-торгов Copart: линия и номер лота в зале (lots[0].line = "B/2113") → сколько лотов впереди и ориентировочное время.
  // Фид не отдаёт «текущий лот» в эфире: считаем по времени (≈1 мин на лот с начала торгов линии), нижняя граница — уже проданные в базе.
  if(action === "queue"){
    const lotNo = String(query.get("lot") || "").replace(/[^\d]/g, "");
    const qAuction = String(query.get("auction") || "copart").toLowerCase() === "iaai" ? "iaai" : "copart";
    const ck = `queue:${qAuction}:${lotNo}`, hit = getCached(ck);
    if(hit){ sendJson(response, 200, hit, {"cache-control":"public, s-maxage=15, stale-while-revalidate=15"}); return; }
    try{
      if(!lotNo || !(await runColsReady())){ sendJson(response, 200, {ok:true, available:false}, {"cache-control":"public, s-maxage=30"}); return; }
      const me = (await syncSbFetch(`/api_lots?id=eq.${qAuction}-${lotNo}&select=lane,run_no,sale_date,status_id,archived`))?.[0];
      if(!me || !me.lane || !me.run_no || !me.sale_date){ const r = {ok:true, available:false}; setCached(ck, r, 60e3); sendJson(response, 200, r, {"cache-control":"public, s-maxage=30"}); return; }
      // Просто (решение Федора 25.09.2026): линия + номер + время старта; «≈ N минут до лота» считает страница (1 лот ≈ 1 минута). Позиция = место лота в линии по run_no.
      const base = `/api_lots?auction=eq.${qAuction}&id=not.like.*-s2*&sale_date=eq.${encodeURIComponent(me.sale_date)}&lane=eq.${encodeURIComponent(me.lane)}`;
      const laneRows = (await syncSbFetch(`${base}&run_no=not.is.null&order=run_no.asc&limit=600&select=lot,run_no`)) || [];
      const myIdx = laneRows.findIndex(x => Number(x.run_no) === Number(me.run_no) && String(x.lot) === lotNo);
      if(myIdx < 0){ const r = {ok:true, available:false}; setCached(ck, r, 30e3); sendJson(response, 200, r, {"cache-control":"public, s-maxage=15"}); return; }
      const r = {ok:true, available:true, lane:String(me.lane).split("|").pop(), runNo:me.run_no, position:myIdx + 1, total:laneRows.length, startsAt:me.sale_date};
      setCached(ck, r, 15e3);
      sendJson(response, 200, r, {"cache-control":"public, s-maxage=15, stale-while-revalidate=15"});
    }catch(e){ sendJson(response, 200, {ok:false, error:String(e.message || e).slice(0, 120)}); }
    return;
  }
  // Прогрев CDN: те же адреса, что запрашивает страница «Аукционы» при открытии. Кэш 180с + stale-while-revalidate 600с →
  // при прогреве раз в 3 минуты посетитель всегда получает готовый ответ (иначе при малом трафике попадал на «холодный» 2–6с).
  if(action === "warm"){
    const base = "https://apexauto.md", t0 = Date.now(), out = [];
    const S = "/api/auctions?action=search&";
    // Каждый раз: то, что грузит страница без фильтров. Остальное — по кругу (1/3 за тик, полный круг ≈ 9 мин < 13 мин жизни кэша: 180 с + swr 600 с).
    const always = ["/api/auctions?action=manufacturers", "/api/content?rates=1", "/api/auctions?action=count", "/api/auctions?action=search&saleStatus=timed&per_page=1&tab=all&auction=all", "/api/content",
      ...["1", "2", "5", "70", "71"].map(t => `${S}per_page=30&vehicleType=${t}&sort=smart&auction=all&tab=all`)];
    const tabs = []; for(const tab of ["all", "soon", "buy_now", "archived"]) for(const a of ["all", "copart", "iaai"]) tabs.push(`${S}auction=${a}&tab=${tab}&sort=smart&page=1&per_page=30`);
    const types = ["1", "2", "5", "70", "71"].map(t => `${S}vehicleType=${t}&auction=all&tab=all&sort=smart&page=1&per_page=30`);
    let makes = [];
    // 29.09.2026 (аудит): fetch внутри warm был без AbortController — цикл проверяет бюджет только
    // МЕЖДУ запросами, а зависший fetch внутри итерации мог съесть весь тик до убийства платформой.
    try{
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10000);
      const mr = await fetch(base + "/api/auctions?action=manufacturers", {headers:{"user-agent":"apex-cache-warm"}, signal:ctl.signal}).then(r => r.json()).finally(() => clearTimeout(timer));
      makes = (mr.items || []).slice().sort((a, b) => (b.qty || 0) - (a.qty || 0)).slice(0, 12).map(m => `${S}make=${m.id}&auction=all&tab=all&sort=soon&page=1&per_page=30`);
    }catch(_){}
    // Фасеты (счётчики марок по фильтрам): холодный расчёт 4–8 с — греем самые частые наборы, в том же порядке ключей, что шлёт клиент.
    const facetUrls = ["saleStatus=timed&auction=all&tab=all", "auction=all&tab=soon", "auction=copart&tab=soon", "auction=iaai&tab=soon", "auction=all&tab=buy_now", "auction=all&tab=archived"].map(q => `/api/auctions?action=facets&${q}`);
    // 28.12.2026: быстрые чипы каталога («Без перекупов», «Электро и гибриды», «Страховые», «Заводятся и едут», «Без запретов экспорта») — запросы без марки,
    // холодные 3–10 с (и 503 при нагрузке БД). Греем теми же параметрами, что шлёт UI (сняты с реального клика: sort=soon, per_page=30).
    const chipUrls = ["smart=1", "fuel=3,5,2", "sellerKind=1", "condition=0", "noBan=1"].map(q => `${S}${q}&auction=all&tab=all&sort=soon&page=1&per_page=30`);
    const rest = [...tabs, ...types, ...makes, ...chipUrls, ...facetUrls];
    const phase = Math.floor(Date.now() / 180e3) % 3;
    const paths = [...always, ...rest.filter((_, i) => i % 3 === phase)];
    let idx = 0;
    const worker = async () => {
      while(idx < paths.length && Date.now() - t0 < 45000){
        const path = paths[idx++], st = Date.now();
        const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10000);
        try{ const r = await fetch(base + path, {headers:{"user-agent":"apex-cache-warm"}, signal:ctl.signal}); await r.arrayBuffer(); out.push(`${path.slice(12, 90)} ${r.status} ${r.headers.get("x-vercel-cache") || "-"} ${Date.now() - st}ms`); }
        catch(e){ out.push(`${path.slice(12, 60)} err`); }
        finally{ clearTimeout(timer); }
      }
    };
    // 14.12.2026: страницы моделей /models/<slug> — холодный расчёт 5–19 с (Googlebot ловил 503) → по 2 модели за тик по кругу (206 моделей ≈ 5 ч < 6 ч кэша)
    const modelWorker = async () => {
      try{
        const list = require("../server/model-index").MODELS.filter(m => m.n >= 60);
        if(!list.length) return;
        const tick = Math.floor(Date.now() / 180e3);
        for(let k = 0; k < 3; k++){
          const m = list[(tick * 3 + k) % list.length], path = `/models/${m.slug}`, st = Date.now();
          const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 40000);
          try{ const r = await fetch(base + path, {headers:{"user-agent":"apex-cache-warm"}, signal:ctl.signal}); await r.arrayBuffer(); out.push(`${path} ${r.status} ${Date.now() - st}ms`); }
          catch(e){ out.push(`${path} err`); }
          finally{ clearTimeout(timer); }
        }
      }catch(_){}
    };
    // 14.12.2026 (аудит): страницы «каталог по марке/модели» из sitemap (/auctions?make=&model=, 50 шт.) на холодном заходе 4–6 с — греем по 4 за тик
    // (круг ≈ 38 мин < swr 1 ч страницы), Googlebot видит ответ из кэша.
    const catPageWorker = async () => {
      try{
        const {MODELS, TOP_MODEL_IDS} = require("../server/model-index");
        const top = new Set((TOP_MODEL_IDS || []).map(Number));
        const list = MODELS.filter(m => top.has(Number(m.modelId)) && m.makeId);
        if(!list.length) return;
        const tick = Math.floor(Date.now() / 180e3);
        for(let k = 0; k < 4; k++){
          const m = list[(tick * 4 + k) % list.length], path = `/auctions?make=${m.makeId}&model=${m.modelId}`, st = Date.now();
          const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20000);
          try{ const r = await fetch(base + path, {headers:{"user-agent":"apex-cache-warm"}, signal:ctl.signal}); await r.arrayBuffer(); out.push(`${path} ${r.status} ${Date.now() - st}ms`); }
          catch(e){ out.push(`${path} err`); }
          finally{ clearTimeout(timer); }
        }
      }catch(_){}
    };
    await Promise.all([worker(), worker(), worker(), modelWorker(), catPageWorker()]);
    sendJson(response, 200, {ok:true, n:out.length, of:paths.length, phase, out, ms:Date.now() - t0}, {"cache-control":"no-store"});
    return;
  }
  // Счётчики марок/моделей по текущим фильтрам каталога (SQL-функция facet_counts; PostgREST группировку не умеет).
  // Числа лотов по маркам/моделям для hero главной: суточный снимок НАШЕЙ базы (таблица hero_counts, пишет pg_cron-функция refresh_hero_counts,
  // миграция 20261214_hero_counts.sql). Провайдера не трогает. Нет таблицы/снимка — {ok:false}, клиент показывает списки без чисел.
  if(action === "heromakes"){
    try{
      const rows = await Promise.race([syncSbFetch("/hero_counts?id=eq.1&select=v,updated_at"), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);
      const row = Array.isArray(rows) && rows[0];
      if(!row || !row.v || !row.v.makes){ sendJson(response, 200, {ok:false, error:"no_snapshot"}, {"cache-control":"public, s-maxage=300"}); return; }
      sendJson(response, 200, {ok:true, makes:row.v.makes, models:row.v.models || {}, at:row.updated_at}, {"cache-control":"public, s-maxage=3600, stale-while-revalidate=21600"});
    }catch(e){ sendJson(response, 200, {ok:false, error:String(e.message || e).slice(0, 100)}, {"cache-control":"no-store"}); }
    return;
  }
  if(action === "facets"){
    const ints = k => String(query.get(k) || "").split(",").map(x => x.trim()).filter(x => /^\d+$/.test(x)).map(Number).slice(0, 30);
    const num = k => { const v = query.get(k); return v != null && /^\d+$/.test(v) ? Number(v) : null; };
    const tab = String(query.get("tab") || "all");
    const km = k => { const v = num(k); return v == null ? null : Math.round(v * 0.621371); };
    const eng = parseEngineRange(query);
    const p = {
      tab:["all", "soon", "buy_now", "archived"].includes(tab) ? tab : "all",
      auction:/^(copart|iaai)$/.test(String(query.get("auction") || "")) ? query.get("auction") : "",
      sale:parseSaleList(query), vtype:ints("vehicleType"), fuel:ints("fuel"), body:ints("body"), drive:ints("drive"), trans:ints("transmission"), cyl:ints("cylinders"), cond:ints("condition"),
      country:[...new Set(String(query.get("country") || "").toLowerCase().split(",").filter(x => x === "us" || x === "ca"))],
      state:String(query.get("state") || "").replace(/[^A-Za-z]/g, "").slice(0, 3),
      year_from:num("yearFrom"), year_to:num("yearTo"), bid_from:num("bidFrom"), bid_to:num("bidTo"), buynow_from:num("buyNowFrom"), buynow_to:num("buyNowTo"),
      odo_from:num("mileageFrom") ?? km("mileageFromKm"), odo_to:num("mileageTo") ?? km("mileageToKm"),
      eng_from:eng.from, eng_to:eng.to, smart:query.get("smart") === "1" ? "1" : ""
    };
    const ck = "facets:" + JSON.stringify(p), hit = getCached(ck);
    const FCACHE = {"cache-control":"public, s-maxage=300, stale-while-revalidate=900"};
    if(hit){ sendJson(response, 200, hit, FCACHE); return; }
    try{
      // 15.12.2026: facet_counts — главный потребитель диска базы. Общий кэш 20 мин между инстансами (alert_meta fct:*), один расчёт на одинаковые
      // одновременные запросы, не больше 3 параллельных расчётов на инстанс (иначе «счётчиков пока нет» — список марок без чисел), отмена через 10 с.
      const sk = "fct:" + require("crypto").createHash("sha1").update(ck).digest("hex").slice(0, 20);
      const shared = await readMetaCache(sk, 20 * 60e3);
      if(shared && shared.makes){ setCached(ck, shared, 300e3); sendJson(response, 200, shared, FCACHE); return; }
      let pr = facetInflight.get(ck);
      if(!pr){
        if(facetActive >= 3){ sendJson(response, 200, {ok:false, error:"busy"}, {"cache-control":"no-store"}); return; }
        facetActive++;
        pr = (async () => {
          const {url, key} = syncSb();
          const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 10000);
          try{
            const r = await fetch(`${url}/rest/v1/rpc/facet_counts`, {method:"POST", headers:{apikey:key, authorization:`Bearer ${key}`, "content-type":"application/json"}, body:JSON.stringify({p}), signal:ctrl.signal});
            if(!r.ok) throw new Error("facets " + r.status);
            const rows = (await r.json()) || [];
            const makes = {}, models = {}; let total = 0;
            for(const x of rows){ const n = Number(x.n) || 0; total += n; if(x.mk != null) makes[x.mk] = (makes[x.mk] || 0) + n; if(x.md != null) models[x.md] = n; }
            return {ok:true, makes, models, total};
          }finally{ clearTimeout(tm); facetActive--; facetInflight.delete(ck); }
        })();
        facetInflight.set(ck, pr);
      }
      const out = await pr;
      setCached(ck, out, 300e3);
      writeMetaCache(sk, out);
      sendJson(response, 200, out, FCACHE);
    }catch(e){ sendJson(response, 200, {ok:false, error:String(e.message || e).slice(0, 120)}, {"cache-control":"no-store"}); }
    return;
  }
  if((action === "buynowcheck" || action === "resalecheck" || action === "timedsync") && apiLoadLevel() >= 1){
    sendJson(response, 200, {ok:true, skipped:"load", level:apiLoadLevel(), perHour:apiLoad.rate}, {"cache-control":"no-store"});
    return;
  }
  if(action === "buynowcheck"){
    sendJson(response, 200, await runBuyNowCheck().catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action === "ptfill"){
    sendJson(response, 200, await runPowertrainFill().catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  // Диагностика: сколько лотов уже определено по VIN и где фид расходится с vPIC (read-only)
  // Сверка «фид ↔ расшифровка VIN ↔ итог» по уже разобранным лотам (read-only): матрица расхождений и список моделей, где они возникают
  if(action === "ptaudit"){
    if(!(await fuelXReady())){ sendJson(response, 200, {ok:false, error:"нет колонок fuel_x"}, {"cache-control":"no-store"}); return; }
    const grp = rows => { const m = {}; for(const r of rows){ const k = `${r.make || "?"} ${r.model || ""}`.trim(); if(!m[k]) m[k] = {n:0, ex:r.title}; m[k].n++; } return Object.entries(m).sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([k, v]) => `${k} ×${v.n} (${v.ex})`); };
    const sel = "select=id,title,fuel_id,fuel_x,fuel_src,make:payload->>make,model:payload->>model&archived=eq.false&fuel_x=not.is.null";
    const out = {ok:true};
    try{
      // матрица по выборке ~6000 разобранных лотов
      const matrix = {}; let seen = 0;
      for(let off = 0; off < 6000; off += 1000){
        const rows = await syncSbFetch(`/api_lots?select=fuel_id,fuel_x,fuel_src&archived=eq.false&fuel_x=not.is.null&order=sale_date.asc&limit=1000&offset=${off * 5}`).catch(() => []);
        for(const r of rows){ const k = `src${r.fuel_src} feed${r.fuel_id} → ${r.fuel_x}`; matrix[k] = (matrix[k] || 0) + 1; seen++; }
        if(rows.length < 1000) break;
      }
      out.sampled = seen; out.matrix = Object.fromEntries(Object.entries(matrix).sort((a, b) => b[1] - a[1]));
      const lim = "&order=sale_date.asc&limit=400";
      out.feedGasVpicHybrid = grp(await syncSbFetch(`/api_lots?${sel}&fuel_id=eq.4&fuel_x=in.(3,5)&fuel_src=in.(1,4)${lim}`).catch(() => []));
      out.feedHybridVpicGas = grp(await syncSbFetch(`/api_lots?${sel}&fuel_id=eq.3&fuel_x=eq.4&fuel_src=in.(1,4)${lim}`).catch(() => []));
      out.feedHybridVpicPlugin = grp(await syncSbFetch(`/api_lots?${sel}&fuel_id=eq.3&fuel_x=eq.5&fuel_src=eq.1${lim}`).catch(() => []));
      out.feedPlugVpicHybrid = grp(await syncSbFetch(`/api_lots?${sel}&fuel_id=eq.3&fuel_x=eq.3&fuel_src=eq.1&title=ilike.*phev*${lim}`).catch(() => []));
      out.rulesOnlyHybrid = grp(await syncSbFetch(`/api_lots?${sel}&fuel_src=eq.2&fuel_x=in.(3,5)${lim}`).catch(() => []));
      out.rulesOnlyMild = grp(await syncSbFetch(`/api_lots?${sel}&fuel_src=eq.4&fuel_id=eq.3${lim}`).catch(() => []));
    }catch(e){ out.error = String(e.message || e).slice(0, 160); }
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  // Разовое исправление модели Tesla в базе (фид путал Model 3/X/Y): идём по id курсором, правим model_id, кузов, название и payload.
  // Вызывать повторно с &cursor=<nextCursor>, пока done=true. Дальше синк пишет уже верные значения (fixTeslaItem).
  // Индекс кодов кузова для умного поиска: «g05», «c7», «b8», «w205» → марка + модель + поколение (диапазон лет).
  // Отдаём весь (≈1300 записей) — клиент разбирает запрос без походов на сервер. Кэш CDN длинный: таблица меняется только деплоем.
  if(action === "genindex"){
    const GEN_MODELS = require("../server/gen-models");
    const list = [];
    for(const mid of Object.keys(GEN_TABLE)){
      const meta = GEN_MODELS[mid]; if(!meta) continue;
      for(const g of tableGens(mid)){
        const codes = [];
        String(GEN_TABLE[mid].find(e => e[0] === g.from)?.[2] || "").split(/[,/;()]/).forEach(t => {
          const c = t.trim().toLowerCase().replace(/\s+/g, "");
          if(/^[a-z]{1,3}\d{1,4}[a-z]{0,2}$/.test(c) || /^\d[a-z]$/.test(c) || /^\d{2}[a-z]?$/.test(c) && false) codes.push(c);
        });
        if(codes.length) list.push({m:Number(mid), k:meta[0], kn:meta[1], mn:meta[2], g:g.id, n:g.name, f:g.from, t:g.to || 0, c:[...new Set(codes)]});
      }
    }
    sendJson(response, 200, {ok:true, items:list}, {"cache-control":"public, s-maxage=86400, stale-while-revalidate=604800"});
    return;
  }
  // Временная диагностика: сырой справочник поколений фида по model_id (для сверки римских номеров с нашей таблицей)
  if(action === "rawgens"){
    const ids = String(query.get("ids") || query.get("model_id") || "").split(",").map(x => x.replace(/[^0-9]/g, "")).filter(Boolean).slice(0, 40);
    const out = {ok:true, gens:{}};
    await Promise.all(ids.map(async id => {
      try{ const list = await fetchJson(`${AUCTIONS_API_BASE}/generations/${id}`); out.gens[id] = (Array.isArray(list?.data) ? list.data : []).map(g => [g.id, g.name, g.from_year || g.year_from || null, g.to_year || g.year_to || null]); }
      catch(e){ out.gens[id] = null; }
    }));
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  if(action === "teslafix"){
    const cursor = String(query.get("cursor") || "").replace(/[^\w.-]/g, "");
    const out = {ok:true, scanned:0, fixed:0, done:false, nextCursor:cursor};
    const t0 = Date.now();
    // 28.09.2026 (Федор, IAAI 40084037 — в базе марка была «Subaru», не только модель): раньше сканировали
    // только make_id=eq.187 — не находило лоты, где фид перепутал ещё и МАРКУ. WMI-префикс VIN («5YJ», «7SA»…)
    // однозначно определяет Tesla независимо от того, что сейчас записано в make_id — теперь ищем по нему.
    const WMI_OR = "vin.like.5YJ*,vin.like.7SA*,vin.like.LRW*,vin.like.XP7*,vin.like.7G2*,vin.like.SFZ*";
    try{
      while(Date.now() - t0 < 30000){
        const rows = await syncSbFetch(`/api_lots?select=id,vin,make_id,model_id,body_id,title,payload&or=(${WMI_OR})${out.nextCursor ? `&id=gt.${encodeURIComponent(out.nextCursor)}` : ""}&order=id.asc&limit=400`);
        if(!Array.isArray(rows) || !rows.length){ out.done = true; break; }
        const todo = [];
        for(const r of rows){
          out.scanned++; out.nextCursor = r.id;
          const m = tesla.teslaModelFromVin(r.vin);
          const makeOk = Number(r.make_id) === tesla.TESLA_MAKE_ID;
          const modelOk = m && Number(r.model_id) === m.id && /model|cyber/i.test(String((r.payload && r.payload.model) || "")) && String(r.payload.model).toLowerCase() === m.name.toLowerCase();
          if(!m || (makeOk && modelOk)) continue;
          const pl = {...(r.payload || {})};
          const old = String(pl.model || "");
          pl.make = "Tesla"; pl.makeId = tesla.TESLA_MAKE_ID; pl.model = m.name; pl.modelId = m.id;
          if(pl.title) pl.title = old ? String(pl.title).replace(new RegExp(old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), m.name) : pl.title;
          if(m.body) pl.body = m.body.name;
          const patch = {make_id:tesla.TESLA_MAKE_ID, model_id:m.id, payload:pl};
          if(r.title) patch.title = old ? String(r.title).replace(new RegExp(old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), m.name) : r.title;
          if(m.body) patch.body_id = m.body.id;
          todo.push({id:r.id, patch});
        }
        for(let i = 0; i < todo.length; i += 6){
          await Promise.all(todo.slice(i, i + 6).map(x => syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(x.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify(x.patch)}).then(() => { out.fixed++; }).catch(() => {})));
        }
        if(rows.length < 400){ out.done = true; break; }
      }
    }catch(e){ out.error = String(e.message || e).slice(0, 160); }
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  if(action === "ptstatus"){
    if(!(await fuelXReady())){ sendJson(response, 200, {ok:true, ready:false, note:"нет колонок fuel_x — выполните миграцию 20260925_fuel_x.sql"}, {"cache-control":"no-store"}); return; }
    const cnt = async q => {
      const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 6000);
      try{ const r = await fetch(`${(process.env.SUPABASE_URL || "").replace(/\/$/, "")}/rest/v1/api_lots?select=id&archived=eq.false&sale_date=gte.${encodeURIComponent(new Date().toISOString())}${q}`, {headers:{apikey:process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY, authorization:`Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY}`, prefer:"count=exact", range:"0-0", "range-unit":"items"}, signal:ctl.signal}); return Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0; }catch(e){ return -1; }
      finally{ clearTimeout(timer); }
    };
    const out = {ok:true, ready:true, upcoming:{}};
    out.upcoming.pending = await cnt("&fuel_x=is.null");
    for(const [n, x] of [["diesel", 1], ["electric", 2], ["hybrid", 3], ["gasoline", 4], ["plugin", 5]]) out.upcoming[n] = await cnt(`&fuel_x=eq.${x}`);
    out.upcoming.mildHybrid = await cnt("&fuel_src=eq.4");
    out.upcoming.byRules = await cnt("&fuel_src=eq.2");
    out.upcoming.feedHybridButNotHybrid = await cnt("&fuel_id=eq.3&fuel_x=not.in.(3,5)&fuel_x=not.is.null");
    out.upcoming.feedGasButHybrid = await cnt("&fuel_id=eq.4&fuel_x=in.(3,5)");
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  if(action === "countrefresh"){
    if(query.get("force") !== "1" && !(await takeMetaLock("count_lock", 8 * 60e3).catch(() => false))){ sendJson(response, 200, {ok:true, skipped:true}, {"cache-control":"no-store"}); return; }
    sendJson(response, 200, await refreshCountSnapshot().catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action === "factsrefresh"){
    // Не чаще раза в 25 мин, даже если cron/ручной вызов придут чаще
    if(query.get("force") !== "1" && !(await takeMetaLock("facts_lock", 25 * 60e3).catch(() => false))){ sendJson(response, 200, {ok:true, skipped:true}, {"cache-control":"no-store"}); return; }
    sendJson(response, 200, await refreshFactsSnapshot().catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action === "dealscan"){
    // Выгодные лоты → Telegram менеджеру. debug=1 (только админ/cron): ничего не шлёт и не запоминает, показывает отобранное и причины отказов.
    if(query.get("force") !== "1" && query.get("debug") !== "1" && !(await takeMetaLock("bargains_lock", 20 * 60e3).catch(() => false))){ sendJson(response, 200, {ok:true, skipped:true}, {"cache-control":"no-store"}); return; }
    sendJson(response, 200, await runBargainScan({debug:query.get("debug") === "1", send:query.get("send") !== "0"}).catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action === "dealbacktest"){
    sendJson(response, 200, await runDealBacktest({n:query.get("n"), page:query.get("page")}).catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action === "dealindex"){
    // Индекс «Выгодных» (крон каждые 3 мин): оценка ближайших торгов → api_lots.deal_*. Параллельные тики не нужны — лок на 100 с.
    if(query.get("force") !== "1" && !(await takeMetaLock("deal_index_lock", 100e3).catch(() => false))){ sendJson(response, 200, {ok:true, skipped:true}, {"cache-control":"no-store"}); return; }
    sendJson(response, 200, await runDealIndex({}).catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action === "enginefill"){
    sendJson(response, 200, await runEngineFill(), {"cache-control":"no-store"});
    return;
  }
  if(action === "resalecheck"){
    const rc = await runResaleCheck(32000).catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)}));
    // Фоновая починка ошибочных меток по всей базе — тот же тик, остаток бюджета (DB-only, без фида).
    rc.fix = await runResaleFix(10000).catch(e => ({ok:false, error:String(e.message || e).slice(0, 120)}));
    sendJson(response, 200, rc, {"cache-control":"no-store"});
    return;
  }
  if(action === "timedsync"){
    sendJson(response, 200, await runTimedSync().catch(e => ({ok:false, error:String(e.message || e).slice(0, 160)})), {"cache-control":"no-store"});
    return;
  }
  if(action.startsWith("alert")){
    const alerts = require("../server/alerts").create({
      sb:syncSbFetch, searchFromDb, sendJson, readBody,
      catSearch:async p => require("./catalog").doSearch(p), catRates:() => require("./catalog").getRates(), catCar:id => require("./catalog").fetchCar(id, "ca"),
      liveLot:async id => {
        const [auction, lotNo] = String(id).split("-");
        const lot = await fetchDetail(new URLSearchParams({auction, lot:lotNo}));
        const sold = Number(lot.statusId) === 6 && Date.parse(lot.auctionDate || "") < Date.now();
        // 02.10.2026 (Федор: «машина появилась байнау, а ты этого так и не увидел»): раньше писали в
        // базу только подтверждённую продажу — лот «на утверждении», на который IAAI на следующее утро
        // повесил Buy Now, в api_lots оставался со вчерашним статусом/ценой даже после того, как
        // alertTick успешно увидел это вживую (liveLot отдавал свежие данные ТОЛЬКО подписчику в
        // Telegram). upsertClosedLot уже умеет и «оживлять» непроданный/перевыставленный лот
        // (ветка !sold внутри неё, PATCH status_id/current_bid/buy_now/sale_date) — её просто не звали
        // для этого случая. Теперь зовём всегда: подписка на лот становится попутным обновлением сайта.
        upsertClosedLot(lot);
        return {auctionDate:lot.auctionDate || "", statusId:Number(lot.statusId) || 0, currentBid:Number(lot.currentBid) || 0, buyNow:Number(lot.buyNow) || 0, finalBid:Number(lot.finalBid) || Number(lot.currentBid) || 0, sold};
      },
      isAdmin:req => { try{ return require("../server/auth").isAuthenticated(req); }catch(_){ return false; } }
    });
    if(await alerts.handle(action, request, response, query).catch(e => { sendJson(response, 500, {ok:false, error:String(e.message || e).slice(0, 160)}); return true; })) return;
  }
  if(action.startsWith("cab")){
    const cab = require("../server/cabinet").create({sb:syncSbFetch, sendJson, readBody});
    if(await cab.handle(action, request, response, query).catch(e => { sendJson(response, 500, {ok:false, error:String(e.message || e).slice(0, 160)}); return true; })) return;
  }
  if(action === "synclots") return handleSyncLots(response);
  // Быстрый синк ЗАКРЫТЫХ торгов (каждые 10 мин из GitHub Actions): только /archived-lots за последние 90 минут.
  // Даёт правило «сыгралась → сразу в архив»: лаг ≤10 мин вместо часа. Полный инкремент остаётся часовым.
  // Аудит истории продаж (read-only): что фид считает продажами за последние N минут (/archived-lots, то же правило «архив», что при записи в базу)
  // и сколько из них у нас уже лежит в архиве. Ответ: покрытие в %, примеры недостающих. Работает по одному запросу к базе за раз.
  if(action === "salescoverage"){
    const mins = Math.min(1440, Math.max(30, Number(query.get("minutes")) || 720));
    const out = {ok:true, minutes:mins, feed:0, inDb:0, archived:0, notArchived:0, missing:0, noFinal:0, coveragePct:null, samples:{missing:[], notArchived:[]}, stale:{}};
    const t0 = Date.now(); const ids = new Map();
    try{
      for(let pg = 1; pg <= 45 && Date.now() - t0 < 28000; pg++){
        const p = new URLSearchParams({per_page:"1000", page:String(pg), simple_paginate:"1", minutes:String(mins)});
        const payload = await syncApiFetch(`${AUCTIONS_API_BASE}/archived-lots?${p}`);
        const items = findItems(payload) || [];
        out.pages = (out.pages || 0) + 1; out.items = (out.items || 0) + items.length;
        if(!out.rawSamples) out.rawSamples = items.slice(0, 4).map(it => { const l = (it.lots || [])[0] || it; return {lot:l.lot, status:l.status && (l.status.name || l.status), bid:l.bid, final:l.final_bid, finalAt:l.final_bid_updated_at, sale:l.sale_date, upd:l.updated_at, prices:(l.prices || []).slice(0, 2).map(x => ({b:x.bid, f:x.final_bid, st:x.status && (x.status.name || x.status), d:x.sale_date || x.final_bid_updated_at}))}; });
        for(const it of items){
          const l0 = (it.lots || [])[0] || it;
          const row = syncRowFromItem(it, {archived:true});
          if(!out.rowSamples) out.rowSamples = [];
          if(out.rowSamples.length < 3 && row) out.rowSamples.push({id:row.id, sale:row.sale_date, final:row.final_bid, st:row.status_id, arch:row.archived, rawSaleType:typeof l0.sale_date, rawFinalType:typeof l0.final_bid, rawStatus:JSON.stringify(l0.status).slice(0, 60), payloadDate:row.payload && row.payload.auctionDate, payloadFinal:row.payload && row.payload.finalBid, payloadSt:row.payload && row.payload.statusName});
          const k = row ? `${row.archived ? "arch" : "live"}|${Number(row.final_bid) > 0 ? "fin" : "nofin"}|st${row.status_id}` : "null";
          (out.kinds = out.kinds || {})[k] = (out.kinds[k] || 0) + 1;
          if(row && row.archived && Number(row.final_bid) > 0) ids.set(row.id, {final:row.final_bid, date:row.sale_date});
        }
        if(items.length < 1000) break;
      }
      out.feed = ids.size;
      // в базе сверяем равномерную выборку до 1800 лотов (полная сверка десятков тысяч не помещается в лимит функции)
      let list = [...ids.keys()]; if(list.length > 1800){ const step = list.length / 1800; list = Array.from({length:1800}, (_, i) => list[Math.floor(i * step)]); out.sampled = 1800; }
      for(let i = 0; i < list.length && Date.now() - t0 < 50000; i += 120){
        const chunk = list.slice(i, i + 120);
        const rows = await syncSbFetch(`/api_lots?id=in.(${chunk.map(x => encodeURIComponent(x)).join(",")})&select=id,archived,status_id,final_bid`);
        const seen = new Map((Array.isArray(rows) ? rows : []).map(r => [r.id, r]));
        for(const id of chunk){
          const r = seen.get(id);
          if(!r){ out.missing++; if(out.samples.missing.length < 8) out.samples.missing.push(id); continue; }
          out.inDb++;
          if(r.archived && r.status_id === 6 && Number(r.final_bid) > 0) out.archived++;
          else if(r.archived){ out.noFinal++; }
          else{ out.notArchived++; if(out.samples.notArchived.length < 8) out.samples.notArchived.push(id); }
        }
      }
      out.coveragePct = out.inDb + out.missing ? Math.round(out.archived / (out.inDb + out.missing) * 1000) / 10 : null;
      // «Застрявшие» живые строки: торги прошли 6–72 часа назад, а строка не архив и не продана
      const url = (process.env.SUPABASE_URL || "").replace(/\/$/, ""), skey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
      const cnt = async q => {
        const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 6000);
        try{ const r = await fetch(`${url}/rest/v1/api_lots?select=id&${q}`, {headers:{apikey:skey, authorization:`Bearer ${skey}`, prefer:"count=exact", range:"0-0", "range-unit":"items"}, signal:ctl.signal}); return r.ok || r.status === 206 ? Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0 : `HTTP ${r.status}`; }catch(e){ return "err"; }
        finally{ clearTimeout(timer); }
      };
      const a = new Date(Date.now() - 72 * 3600e3).toISOString(), b = new Date(Date.now() - 6 * 3600e3).toISOString();
      out.stale.past6to72h = await cnt(`archived=eq.false&sale_date=gte.${a}&sale_date=lt.${b}&or=(status_id.neq.6,status_id.is.null)`);
      out.stale.past6to72hBuyNow = await cnt(`archived=eq.false&sale_date=gte.${a}&sale_date=lt.${b}&buy_now=gt.0`);
    }catch(e){ out.error = String(e.message || e).slice(0, 160); }
    out.ms = Date.now() - t0;
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  // Диагностика фида закрытых лотов (read-only, только админ): есть ли лот в /archived-lots за N минут.
  if(action === "closedprobe"){
    const {isAuthenticated} = require("../server/auth");
    if(!isAuthenticated(request)){ sendJson(response, 401, {ok:false}); return; }
    const lotQ = String(query.get("lot") || "").replace(/[^0-9]/g, "");
    const mins = String(query.get("minutes") || "180").replace(/[^0-9]/g, "");
    const out = {ok:true, minutes:mins, pages:[]};
    for(let pg = 1; pg <= 5; pg++){
      const p = new URLSearchParams({per_page:"1000", page:String(pg), simple_paginate:"1", minutes:mins});
      const payload = await syncApiFetch(`${AUCTIONS_API_BASE}/archived-lots?${p}`);
      const items = findItems(payload) || [];
      const hit = items.find(it => String(((it.lots||[])[0]||it.lot||it).lot || "") === lotQ);
      out.pages.push({page:pg, n:items.length, hit:hit ? {status:((hit.lots||[])[0]||{}).status, final:((hit.lots||[])[0]||{}).final_bid, sale_date:((hit.lots||[])[0]||{}).sale_date, updated:((hit.lots||[])[0]||{}).final_bid_updated_at || ((hit.lots||[])[0]||{}).updated_at} : null});
      if(hit || items.length < 1000) break;
    }
    sendJson(response, 200, out, {"cache-control":"no-store"});
    return;
  }
  // Сыгравшие, которых /archived-lots не отдал: лоты с прошедшей датой торгов (последние 3ч), в базе ещё не архив →
  // точечный /search-lot по каждому, проданные тут же в архив. Каждые 10 мин из GitHub Actions вместе с syncclosed.
  // Восстановление затёртых продаж (23.09.2026): archived=true, status 6, final_bid=0 → по VIN (/search-vin) находим
  // запись продажи и возвращаем финал/дату/историю. Не нашли → помечаем payload.repairTried, чтобы не крутить повторно.
  async function repairLostSales(budgetMs){
    if(apiLoadLevel() >= 1) return {fixed:0, tried:0, skipped:"load"};
    const t0 = Date.now(); let fixed = 0, tried = 0;
    const rows = await syncSbFetch(`/api_lots?archived=eq.true&status_id=eq.6&final_bid=eq.0&vin=not.is.null&payload-%3E%3ErepairTried=is.null&sale_date=gte.${encodeURIComponent(new Date(Date.now() - 96 * 3600e3).toISOString())}&select=id,vin,auction,lot,payload&order=synced_at.desc&limit=120`).catch(() => null);
    if(!Array.isArray(rows) || !rows.length) return {fixed, tried, empty:true};
    for(let i = 0; i < rows.length; i += 8){
      if(Date.now() - t0 > budgetMs) break;
      await Promise.all(rows.slice(i, i + 8).map(async r => {
        tried++;
        try{
          const stub = {vin:r.vin, lot:String(r.lot || ""), auction:r.auction, auctionDate:"", finalBid:0, priceHistory:[], statusId:6};
          await attachVinHistory(stub);
          const sale = (stub.priceHistory || []).filter(h => /sold|approval/i.test(String(h.status || "")) && !/not_sold/i.test(String(h.status || "")) && Number(h.bid) > 0 && h.date)
            .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
          const base = r.payload && typeof r.payload === "object" ? r.payload : {};
          if(sale){
            const sd = new Date(Date.parse(sale.date)).toISOString();
            await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(r.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"},
              body:JSON.stringify({final_bid:Math.round(Number(sale.bid)), sale_date:sd, status_id:6, archived:true,
                payload:{...base, finalBid:Math.round(Number(sale.bid)), auctionDate:sd, statusId:6, statusName:"sold", priceHistory:stub.priceHistory || [], repairedAt:new Date().toISOString()}})});
            fixed++;
          }else{
            await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(r.id)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({payload:{...base, repairTried:true}})});
          }
        }catch(e){}
      }));
    }
    return {fixed, tried, ms:Date.now() - t0};
  }
  if(action === "syncsettle"){
    response.setHeader("cache-control", "no-store");
    if(!sbUp()){ response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"db down"})); return; }
    if(!(await acquireSyncLock())){ response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"sync running"})); return; }
    const started = Date.now(); let checked = 0, closed = 0, settleInfo = null;
    try{
      const to = new Date(Date.now() - 15 * 60e3).toISOString(), from = new Date(Date.now() - 3 * 3600e3).toISOString();
      if(apiLoadLevel() >= 2){ response.statusCode = 200; response.end(JSON.stringify({ok:true, skipped:"load"})); settleInfo = {skipped:"load"}; return; }
      let rows = await syncSbFetch(`/api_lots?archived=eq.false&sale_date=gte.${encodeURIComponent(from)}&sale_date=lte.${encodeURIComponent(to)}&select=auction,lot,sale_date&order=sale_date.desc&limit=800`);
      // 27.11.2026 (лимит провайдера исчерпан): раньше одни и те же ~400 лотов опрашивались КАЖДЫЙ тик (каждые 10 мин) все 3 часа окна —
      // до 18 раз на лот (≈57k /search-lot в сутки + /search-vin на проданных). Теперь каждый лот проверяется максимум 3 раза:
      // первый — сразу после торгов, второй — не раньше чем через 40 мин, третий — через 60 мин. Учёт — alert_meta settle_seen {id:[n,t]}.
      const seenRow = await syncSbFetch(`/alert_meta?k=eq.settle_seen&select=v`).catch(() => []);
      const seen = (seenRow && seenRow[0] && seenRow[0].v && typeof seenRow[0].v === "object") ? seenRow[0].v : {};
      const nowMs = Date.now();
      rows = (rows || []).filter(r => {
        const e = seen[r.auction + "-" + r.lot];
        if(!e) return true;
        const n = Number(e[0]) || 0, t = Number(e[1]) || 0;
        if(n >= 3) return false;
        return nowMs - t >= (n === 1 ? 40 : 60) * 60e3;
      }).slice(0, 250);
      const settleIds = rows.map(r => r.auction + "-" + r.lot);
      for(let i = 0; i < (rows || []).length; i += 8){
        if(Date.now() - started > 40000) break;
        await Promise.all(rows.slice(i, i + 8).map(async r => {
          try{
            const lot = await fetchDetail(new URLSearchParams({auction:r.auction, lot:r.lot}));
            checked++;
            // Реальный молоток — из VIN-истории (для Timed он лежит в истории, а не в current_bid).
            // Обогащаем проданные лоты перед архивацией, чтобы в базу/архив шла настоящая цена продажи,
            // а не устаревшая ставка (Lexus RX 46048508: current_bid $34 750 → молоток $36 250).
            if(lot.statusId === 6 || (Number(lot.buyNow) > 0 && Date.parse(lot.auctionDate || "") < Date.now())) await attachVinHistory(lot).catch(() => {});   // 22.12.2026: выкуп по Buy Now виден только в истории по VIN
            const ts = Date.parse(lot.auctionDate || "");
            if(lot.statusId === 6 && ts < Date.now()){ upsertClosedLot(lot); closed++; }
            else if(Number.isFinite(ts) && ts > Date.now()){
              // перенесли на другую дату — обновляем дату и снимаем архив/финал, если ошибочно стояли
              await syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(r.auction + "-" + r.lot)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({sale_date:new Date(ts).toISOString(), archived:false, status_id:lot.statusId, final_bid:0, current_bid:Number(lot.currentBid) || 0, buy_now:Number(lot.buyNow) || 0, payload:{...lot, finalBid:0}})});
            }
          }catch(e){}
        }));
      }
      // помечаем опрошенные лоты (n+1) и чистим записи старше 5 ч
      try{
        for(const id of settleIds){ const e = seen[id]; seen[id] = [e ? (Number(e[0]) || 0) + 1 : 1, nowMs]; }
        for(const k of Object.keys(seen)) if(nowMs - (Number(seen[k][1]) || 0) > 5 * 3600e3) delete seen[k];
        await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"settle_seen", v:seen, updated_at:new Date().toISOString()})});
      }catch(_){}
      // 17.12.2026 (Федор: «лоты с прошедшей датой нельзя показывать, на аукционе их нет; прошлые должны уходить в архив»):
      // в базе копились «живые» лоты с давно прошедшей датой (IAAI Канады ≈10k: фид не присылает им исход, а перевыставленным не обновляет дату).
      // Каталог их и так не показывает (фильтр по дате), но они раздувают частичные индексы «живых» и висят на странице лота как будущие торги.
      const staleInfo = await archiveStaleLots(8000).catch(e => ({error:String(e.message || e).slice(0, 80)}));
      const repair = await repairLostSales(Math.max(5000, 42000 - (Date.now() - started))).catch(e => ({error:String(e.message || e).slice(0, 80)}));
      response.statusCode = 200; response.end(JSON.stringify({ok:true, candidates:(rows || []).length, checked, closed, stale:staleInfo, repair, ms:Date.now() - started}));
      settleInfo = {candidates:(rows || []).length, checked, closed, stale:staleInfo, repair, ms:Date.now() - started};
    }catch(e){ response.statusCode = 200; response.end(JSON.stringify({ok:false, error:String(e.message || e).slice(0, 200)})); settleInfo = {error:String(e.message || e).slice(0, 120)}; }
    finally{ await releaseSyncLock("settle", settleInfo); }
    return;
  }
  // Одноразово/по запросу: «призраки» — в архиве без цены продажи (непроданные раунды, записанные как sold) → оживить.
  if(action === "syncghosts"){
    response.setHeader("cache-control", "no-store");
    let fixed = 0, started = Date.now();
    try{
      // По индексу (archived, sale_date): сутки за прогон, назад от сегодня; day=N — смещение.
      const dayOff = Math.max(0, Number(query.get("day") || 0));
      const d0 = new Date(Date.now() - dayOff * 86400e3); d0.setUTCHours(0, 0, 0, 0);
      const d1 = new Date(d0.getTime() + 86400e3);
      while(Date.now() - started < 40000){
        const rows = await syncSbFetch(`/api_lots?archived=eq.true&sale_date=gte.${d0.toISOString()}&sale_date=lt.${d1.toISOString()}&final_bid=eq.0&select=id&limit=500`);
        if(!rows || !rows.length) break;
        for(let i = 0; i < rows.length; i += 100){
          const ids = rows.slice(i, i + 100).map(r => `"${String(r.id).replace(/[^a-z0-9_-]/gi, "")}"`).join(",");
          await syncSbFetch(`/api_lots?id=in.(${ids})`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({archived:false, status_id:3})});
        }
        fixed += rows.length; if(rows.length < 500) break;
      }
      response.statusCode = 200; response.end(JSON.stringify({ok:true, revived:fixed, ms:Date.now() - started}));
    }catch(e){ response.statusCode = 200; response.end(JSON.stringify({ok:false, error:String(e.message || e).slice(0, 200), revived:fixed})); }
    return;
  }
  // 30.11.2026 (Федор: «где наш архив? у DreamBid каждый день машины, у нас нет», BMW X3 2022–23: IAAI есть, Copart нет вообще).
  // Причина: /archived-lots у проданных Copart БЕЗ цены → syncclosed писал их archived=true, final_bid=0 (в «Архив» не попадают: нужен final_bid>0),
  // а чинил их только repairLostSales — 60 лотов за тик через /search-vin и только пока нагрузка API = 0. Copart в архиве ≈ 0,1–1 тыс. в сутки вместо тысяч.
  // Теперь проданные подтягиваем из /cars?status=6 (там у лота есть final_bid) — постранично по кругу, курсор в alert_meta k=sold_sweep.
  // Стоимость ≈ 16 запросов на круг (Copart ≈12k + IAAI ≈4k проданных, по 1000 на страницу) — копейки против лимита.
  if(action === "syncsold"){
    response.setHeader("cache-control", "no-store");
    if(!sbUp()){ noteCronSkip("sold", "db down"); response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"db down"})); return; }
    if(apiLoadLevel() >= 3){ noteCronSkip("sold", "load L3"); response.statusCode = 200; response.end(JSON.stringify({ok:true, skipped:"load"})); return; }
    if(!(await acquireSyncLock())){ noteCronSkip("sold", "sync running"); response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"sync running"})); return; }
    const started = Date.now(); let soldInfo = null;
    try{
      const curRow = await syncSbFetch(`/alert_meta?k=eq.sold_sweep&select=v`).catch(() => []);
      const cur = (curRow && curRow[0] && curRow[0].v && typeof curRow[0].v === "object") ? curRow[0].v : {};
      let domain = cur.domain === "1" ? "1" : "3", page = Math.max(1, Number(cur.page) || 1);
      const info = {pages:0, items:0, written:0, withFinal:0, domain, from:page, cycles:Number(cur.cycles) || 0};
      for(let k = 0; k < 5 && Date.now() - started < 36000; k++){
        const got = await syncImportPage("/cars", page, {status:"6", domain_id:domain}, {archived:true}, started + 44000);
        info.pages++; info.items += got; info.written += syncImportPage.lastWritten || 0; info.withFinal += syncImportPage.lastFinal || 0;
        if(!syncImportPage.lastComplete && Date.now() - started >= 34000) break;   // не успели записать страницу — повторим её
        if(got < SYNC_PER_PAGE){                                                    // конец набора домена: Copart → IAAI → снова Copart
          if(domain === "3"){ domain = "1"; page = 1; } else { domain = "3"; page = 1; info.cycles++; }
        }else page++;
      }
      await syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:"sold_sweep", v:{domain, page, cycles:info.cycles, at:new Date().toISOString(), last:{items:info.items, written:info.written, withFinal:info.withFinal}}, updated_at:new Date().toISOString()})}).catch(() => {});
      info.ms = Date.now() - started; info.next = {domain, page};
      response.statusCode = 200; response.end(JSON.stringify({ok:true, ...info}));
      soldInfo = {pages:info.pages, items:info.items, written:info.written, withFinal:info.withFinal, domain:info.domain, ms:info.ms};
    }catch(e){ response.statusCode = 200; response.end(JSON.stringify({ok:false, error:String(e.message || e).slice(0, 200)})); soldInfo = {error:String(e.message || e).slice(0, 120)}; }
    finally{ await releaseSyncLock("closed", soldInfo); }
    return;
  }
  if(action === "syncclosed"){
    response.setHeader("cache-control", "no-store");
    if(!sbUp()){ response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"db down"})); return; }
    if(!(await acquireSyncLock())){ noteCronSkip("closed", "sync running"); response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"sync running"})); return; }
    const started = Date.now(); let n = 0, closedInfo = null;
    try{
      // Окно 30 мин при запуске каждые 10 мин (было 90: каждый закрытый лот переписывался ~9 раз подряд).
      // Пик торгов США — до 5 тыс. закрытых лотов в час: окно 60 мин с запасом на 8 страниц (по 1000); неизменившиеся строки при перекрытии окон пропускаются.
      for(let apg = 1; apg <= 8; apg++){
        if(Date.now() - started > 36000) break;
        const got = await syncImportPage("/archived-lots", apg, {minutes:"60"}, {archived:true}, started + 44000);
        n += syncImportPage.lastWritten; if(got < SYNC_PER_PAGE || !syncImportPage.lastComplete) break;
      }
      response.statusCode = 200; response.end(JSON.stringify({ok:true, archivedMarked:n, skipped:syncUpsertRows.skipped || 0, ms:Date.now() - started}));
      closedInfo = {archivedMarked:n, skipped:syncUpsertRows.skipped || 0, ms:Date.now() - started};
    }catch(e){ response.statusCode = 200; response.end(JSON.stringify({ok:false, error:String(e.message || e).slice(0, 200)})); closedInfo = {error:String(e.message || e).slice(0, 120)}; }
    finally{ await releaseSyncLock("closed", closedInfo); }
    return;
  }
  // Диагностика /archived-lots: какие параметры окна поддерживает фид (read-only). ?p=minutes:2880,days:3 …
  if(action === "archprobe"){
    const okKeys = new Set(["minutes", "hours", "days", "date_from", "date_to", "from", "to", "since", "from_date", "to_date", "sale_date_from", "sale_date_to", "updated_from", "updated_after", "domain_id", "status", "sale_date_in_days", "created_from", "created_after", "final_bid_updated_at"]);
    const pp = {}; for(const kv of String(query.get("p") || "").split(",")){ const i = kv.indexOf(":"); const k = kv.slice(0, i), v = kv.slice(i + 1); if(okKeys.has(k) && /^[\w:.+-]{1,40}$/.test(v || "")) pp[k] = v; }
    const p = new URLSearchParams({per_page:"3", page:"1", simple_paginate:"0", ...pp});
    const data = await fetchJson(`${AUCTIONS_API_BASE}/archived-lots?${p}`).catch(e => ({error:String(e.message || e).slice(0, 120)}));
    const its = findItems(data) || [];
    const dts = its.map(it => { const l = (it.lots || [])[0] || it; const sd = l.sale_date && typeof l.sale_date === "object" ? l.sale_date.value : l.sale_date; return sd; });
    sendJson(response, 200, {ok:true, params:pp, total:Number(data?.total ?? data?.meta?.total ?? data?.data?.total) || null, n:its.length, saleDates:dts, error:data && data.error || null}, {"cache-control":"no-store"});
    return;
  }
  // Ручной добор истории продаж (26.09.2026): mode=recent — /archived-lots за minutes (до 1440) страницами; mode=sold — /cars?status=6 по домену
  // (domain=3 Copart / 1 IAAI, page=N, pages=K) — весь удерживаемый фидом набор проданных. Идемпотентно (неизменившиеся строки не переписываются).
  // Вызывать повторно, пока next не null; занимает общий лок синка (если занят — skipped, повторить).
  if(action === "salesbackfill"){
    response.setHeader("cache-control", "no-store");
    if(!sbUp()){ response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"db down"})); return; }
    if(!(await acquireSyncLock())){ response.statusCode = 200; response.end(JSON.stringify({ok:false, skipped:"sync running"})); return; }
    const started = Date.now(); const mode = query.get("mode") === "sold" ? "sold" : "recent";
    const minutes = String(Math.min(4320, Math.max(30, Number(query.get("minutes")) || 1440)));
    const domain = query.get("domain") === "1" ? "1" : "3";
    let page = Math.max(1, Number(query.get("page")) || 1); const maxPages = Math.min(8, Math.max(1, Number(query.get("pages")) || 4));
    const info = {ok:true, mode, page:page, pages:0, items:0, written:0, next:null, ms:0};
    try{
      for(let k = 0; k < maxPages && Date.now() - started < 38000; k++, page++){
        const got = mode === "sold"
          ? await syncImportPage("/cars", page, {status:"6", domain_id:domain}, {archived:true}, started + 44000)
          : await syncImportPage("/archived-lots", page, {minutes}, {archived:true}, started + 44000);
        info.pages++; info.items += got; info.written += syncImportPage.lastWritten || 0;
        if(got < SYNC_PER_PAGE){ info.next = null; break; }
        // одну-две строки страницы защита «не ухудшать продажу» может не записать — это не обрыв; обрыв = вышли по времени
        if(!syncImportPage.lastComplete && Date.now() - started >= 36000){ info.next = page; break; }
        info.next = page + 1;
      }
    }catch(e){ info.ok = false; info.error = String(e.message || e).slice(0, 200); info.next = page; }
    info.ms = Date.now() - started;
    response.statusCode = 200; response.end(JSON.stringify(info));
    await releaseSyncLock("closed", {backfill:mode, written:info.written, ms:info.ms});
    return;
  }
  // 23.09.2026: карточки каталога раньше тянули «Ориентир ставки» ПО ОДНОМУ запросу на лот (до 19
  // запросов на страницу, каждый 300–700мс, потому что не батчились как vinhist/livebids) — почти 6с
  // до появления оценок на последних карточках. compsbatch — один POST на всю видимую страницу; на
  // сервере одинаковые make+model внутри батча делят один fetchSoldComps (дедуп через in-flight промис).
  if(action === "compsbatch"){
    if(request.method !== "POST"){ methodNotAllowed(response, ["POST"]); return; }
    let body;
    try{ body = await readBody(request); }catch(e){ sendJson(response, 400, {ok:false, error:"bad body"}); return; }
    const items = Array.isArray(body?.items) ? body.items.slice(0, 40) : [];
    const out = {};
    // 01.01.2027 (аудит скорости каталога): compsbatch отвечал 7–8 с — каждая холодная инстанция Vercel заново читала
    // пул продаж из базы (самый тяжёлый запрос к api_lots). Оценка лота меняется медленно, поэтому результат кэшируем
    // по «отпечатку» полей лота (id в него не входит — одинаковые машины делят запись): память инстанса 30 мин +
    // общий api_cache 2 ч (одним пакетным чтением по первичному ключу). Правки таблицы Федора доезжают за ≤2 ч.
    const crypto = require("crypto");
    const keyOf = it => {
      const o = {}; Object.keys(it).sort().forEach(k => { if(k !== "id") o[k] = it[k]; });
      return "cmpb1:" + crypto.createHash("sha1").update(JSON.stringify(o)).digest("hex").slice(0, 24);
    };
    const keyById = new Map();
    const dbHit = new Map();
    const need = [];
    for(const it of items){
      const id = String(it?.id || "").slice(0, 80);
      if(!id || typeof it !== "object") continue;
      const k = keyOf(it);
      keyById.set(id, k);
      const mem = getCached(k);
      if(mem !== null && mem !== undefined){ dbHit.set(k, mem); continue; }
      need.push(k);
    }
    if(need.length){
      const uniq = [...new Set(need)];
      try{
        const rows = await Promise.race([
          sbGuard(supabase.list("api_cache", {cache_key:`in.(${uniq.join(",")})`, expires_at:`gt.${new Date().toISOString()}`, select:"cache_key,data", limit:uniq.length})),
          new Promise(resolve => setTimeout(() => resolve(null), 1500))
        ]);
        for(const r of (rows || [])){ if(r && r.data){ dbHit.set(r.cache_key, r.data); setCached(r.cache_key, r.data, 30 * 60e3); } }
      }catch(_){ /* общий кэш недоступен — считаем сами */ }
    }
    const toStore = new Map();
    await Promise.all(items.map(async it => {
      const id = String(it?.id || "").slice(0, 80);
      if(!id || typeof it !== "object") return;
      const ckey = keyById.get(id);
      if(dbHit.has(ckey)){ const h = dbHit.get(ckey); if(h && h.c) out[id] = h.c; return; }
      const q = {get:k => (it[k] != null ? String(it[k]) : null)};
      try{
        const comps = await computeCompsForQ(q);
        if(comps){
          out[id] = comps;
          // В общий кэш — только оценки, опирающиеся на таблицу Федора / реальные продажи; «голая» ACV-оценка (пул не прочитался
          // из-за таймаута базы) в общий кэш не идёт, чтобы деградированный ответ не жил 2 часа у всех.
          if(comps.guide || Number(comps.count) > 0) toStore.set(ckey, {c:comps});
          return;
        }
        // Ни строки в таблице Федора, ни похожих продаж — фолбэк на агрегат /statistics
        // (то же самое, что клиент раньше добирал вторым запросом через statsRowsFor).
        const makeId = String(it.manufacturer_id || it.make_id || "").replace(/[^0-9]/g, "");
        const modelId = String(it.model_id || "").replace(/[^0-9]/g, "");
        if(makeId && modelId){
          const rows = await fetchStatsRows(makeId, modelId);
          const yearQ = Number(String(it.year || "").replace(/[^0-9]/g, "")) || 0;
          const engineId = it.engine_id != null ? Number(it.engine_id) : 0;
          const f = statsForecast(rows, yearQ, engineId, 0) || statsForecast(rows, yearQ, engineId, 1);
          if(f){
            out[id] = {guide:false, src:"stats", p25:f.lo, p75:f.hi, median:Math.round((f.lo + f.hi) / 2), trueMedian:Math.round((f.lo + f.hi) / 2), count:0, match:{}};
            toStore.set(ckey, {c:out[id]});
          }
        }
      }catch(e){ /* этот лот без оценки — остальные батча не страдают */ }
    }));
    // Сохраняем посчитанное: память инстанса сразу, общий кэш — одним пакетным upsert (best-effort, не задерживает ответ дольше 1.5 с).
    if(toStore.size){
      const exp = new Date(Date.now() + 2 * 3600e3).toISOString();
      const rowsToSave = [];
      for(const [k, v] of toStore){ setCached(k, v, 30 * 60e3); rowsToSave.push({cache_key:k, data:v, expires_at:exp}); }
      try{
        await Promise.race([
          sbGuard(supabase.upsert("api_cache", rowsToSave, "cache_key")),
          new Promise(resolve => setTimeout(resolve, 1500))
        ]);
      }catch(_){}
    }
    sendJson(response, 200, {ok:true, items:out}, {"cache-control":"no-store"});
    return;
  }

  if(request.method !== "GET"){
    methodNotAllowed(response, ["GET","POST"]);
    return;
  }

  // Кеш детали протух по смыслу: дата торгов уже прошла, а лот не завершён —
  // аукционы часто переносят даты, показывать старую дату нельзя, перезапрашиваем.
  const detailCacheStale = payload => {
    if(action !== "detail" || !payload || !payload.lot) return false;
    const lot = payload.lot;
    const t = Date.parse(lot.auctionDate || "");
    const done = lot.statusId === 6 || lot.statusId === 8 || /sold|not_sold/i.test(lot.statusName || "");
    return Number.isFinite(t) && t < Date.now() && !done;
  };

  // Live-поллинг ставки: fresh=<ts> обходит чтение кешей (CDN обходится самим
  // уникальным ts в URL), но результат пишется в канонический ключ кеша.
  let freshMode = !!query.get("fresh");
  if(freshMode) query.delete("fresh");
  // 26.11.2026 (лимит провайдера): fresh обходил ВСЕ кэши — любой (бот, превью, чужой скрипт) мог гонять запросы в провайдера без предела.
  // Теперь «свежий» ответ для одного лота живёт FRESH_MIN_MS и на уровне нагрузки ≥2 fresh не обходит кэш вовсе.
  const FRESH_MIN_MS = 5 * 60e3;   // 27.11.2026: провайдер обновляет Buy Now раз в ~15 мин, данные лота — раз в ~2 ч (docs) — чаще опрашивать нет смысла
  if(freshMode && apiLoadLevel() >= 2) freshMode = false;

  // Edge-заголовок для медленных оценок — чтобы CDN кэшировал и hit из памяти/БД.
  const edgeHdr = action === "comps" ? COMPS_EDGE_CACHE : action === "statistics" ? STATS_EDGE_CACHE : undefined;
  // Соль версии ранжирования/окна выборки для поиска: ответ кэшируется (память +
  // Supabase, до 6 ч) уже отсортированным, и без соли изменения sortItems /
  // lotQualityScore / окна выборки доходят до людей с опозданием. Поднимать при
  // изменении этой логики.
  const SEARCH_CACHE_VER = "46";   // 04.12.2026: архив — цена/сортировка по final_bid; 38: 28.10.2026: клампим total снизу числом реально вернувшихся строк (broadCountP-занижение)
  const GEN_CACHE_SALT = (action === "generations" || action === "detail" || action === "vin") ? "|g65" : "";   // g65: Buy Now по истории VIN → лот продан; g64: Timed закрыт со ставкой ≥ резерва при будущей дате основного аукциона → продан на Timed; g63: тип торгов on_approval → подпись «На утверждении»; g62: bidUpdatedAt у лота; g61: Timed — финал не поднимается до резерва в пределах допуска $50–200; g60: прошлая продажа без цены — цена из закрывающего раунда, история по VIN у лота из базы; g59: timed_sale_date — эффективная дата Timed/основного; g58: переиспользованный номер лота IAAI — марка из title, чужая продажа убрана; g57: Timed/Buy Now не кэшируем на 3 ч; g56: мусорный резерв (>3×ACV) игнорируем, Buy Now без пола Timed; g55: BMW X5 G65 с 2027; g54: список поколений вне таблицы — свежие первыми, верх открыт; GLC X253/X254. бамп при смене таблицы поколений и формы detail (g53: сессии линии учитывают номер заезда; g52: дата по линии для лотов без sale_date; g51: поиск не в api_cache; g50: тяжёлые поля 360/копии фото не пишем в payload; g49: тег/копии фото/«Ao» в detail; g48: tags, imagesDl, скрыт «Ao»; g47: локальная проверка номера лота; g46: медиа youtube/360-кадры/интерьер, buyerCountry, флаги продавца; g45: покупка по Buy Now до аукциона по полям фида; g44: выбор текущего лота из lots[] по номеру/площадке/created_at; g43: проданный лот с final_bid=null → финал из bid; g42: штат IAAI по координатам, note; g41: pre_accident_price -1 больше не «$1»; g40: IAAI Канада — .km без .mi трактуем как мили, 4 новых подтверждённых лота)
  const key = cacheKey(action, query) + (action === "search" ? `|sv${SEARCH_CACHE_VER}` : "") + (action === "showcase" ? "|scv2" : "") + GEN_CACHE_SALT;
  if(freshMode && Date.now() - (freshStamp.get(key) || 0) < FRESH_MIN_MS) freshMode = false;
  const cached = getCached(key);
  if(cached && !freshMode && !detailCacheStale(cached)){
    sendJson(response, 200, {...cached, cached:true}, edgeHdr);
    return;
  }

  // Supabase persistent cache — shared across all serverless instances.
  // Checked only for actions that consume the auctionsapi.com quota.
  // 23.09.2026: search ИСКЛЮЧИЛИ — живой ответ каталога (100 лотов с payload) весил мегабайты, его чтение
  // из api_cache шло >2.5с и выбивало circuit breaker на 3 мин для всех запросов (каталог уходил в live по кругу).
  // 27.09.2026: Supabase апгрейднули с Micro — замер (?action=cachetest) записи/чтения синтетического блоба:
  // 2.5 МБ пишется ~0.9-1с, читается ~0.3с, 4 параллельных операции разного размера — тоже без просадки.
  // Вернули search — теперь холодные (другой инстанс/после рестарта) заходы с одинаковыми фильтрами не бьют
  // по auctionsapi.com/DB заново в окне TTL (180с), только по CDN-кэшу (s-maxage=180) промахнуться сложнее.
  // 07.11.2026 (расход egress/IO Supabase): "search" убран из DB-кэша — каждый показ каталога читал из api_cache ~90 КБ JSON, а промах писал
  // их обратно (сотни тысяч upsert/сутки, рост таблицы, нагрузка на диск). Достаточно памяти инстанса + CDN (s-maxage 180–900 + swr).
  const dbCacheActions = new Set(["detail","vin","manufacturers","models","generations","usadict","statistics","showcase"]);
  // Словарь повреждений теперь статический (не тратит квоту API) — Supabase-кэш
  // для него лишний round-trip, пропускаем (memory + edge-кэш достаточно). P3-16.
  const isStaticDamages = action === "usadict" && String(query.get("dict") || "").toLowerCase() === "damages";
  if(freshMode && action === "detail"){
    try{
      const rows = await sbGuard(supabase.list("api_cache", {cache_key:`eq.${key}`, select:"data,expires_at", limit:1}));
      const row = rows && rows[0];
      if(row && row.data){
        const age = DB_TTL.detail * 1000 - (Date.parse(row.expires_at) - Date.now());
        if(age >= 0 && age < FRESH_MIN_MS && !detailCacheStale(row.data)){ setCached(key, row.data); sendJson(response, 200, {...row.data, cached:true}, edgeHdr); return; }
      }
    }catch(_){}
  }
  if(freshMode) freshStamp.set(key, Date.now());
  if(dbCacheActions.has(action) && !freshMode && !isStaticDamages){
    const dbHit = await getDbCache(key);
    if(dbHit && !detailCacheStale(dbHit)){
      setCached(key, dbHit);
      sendJson(response, 200, {...dbHit, cached:true}, edgeHdr);
      return;
    }
  }

  // Предел обращений в провайдера с одного IP на одном инстансе (кэш-промахи): чужой скрипт/бот больше не может
  // выжигать лимит. Свои вызовы (страницы лота, превью) идут с секретным заголовком, админ — без лимита.
  if(LIVE_ACTIONS.has(action)){
    const sec = process.env.CRON_SECRET;
    const internal = !!sec && request.headers["x-internal"] === sec;
    let admin = false;
    if(!internal){ try{ admin = require("../server/auth").isAuthenticated(request); }catch(_){} }
    if(!internal && !admin && !liveRateOk(getClientIp(request))){
      response.setHeader("retry-after", "30");
      sendJson(response, 429, {ok:false, rateLimited:true, error:"Слишком много запросов, попробуйте через минуту"}, {"cache-control":"no-store"});
      return;
    }
  }

  try{
    if(action === "debug"){
      const {requireAdmin} = require("../server/auth");
      if(!requireAdmin(request, response)) return;
      await handleDebug(query, response);
      return;
    }

    if(action === "manufacturers"){
      const list = await fetchJson(`${AUCTIONS_API_BASE}/manufacturers`);
      const items = (Array.isArray(list?.data) ? list.data : [])
        .filter(m => m && m.cars && Number(m.cars_qty) > 0)
        .map(m => ({id:m.id, name:m.name, image:m.image || "", qty:m.cars_qty}))
        .sort((a, b) => a.name.localeCompare(b.name));
      const payload = {ok:true, items};
      setCached(key, payload);
      sendJson(response, 200, payload);
      return;
    }

    if(action === "models"){
      const mid = String(query.get("manufacturer_id") || "").replace(/[^0-9]/g, "");
      if(!mid){ sendJson(response, 200, {ok:true, items:[]}); return; }
      const list = await fetchJson(`${AUCTIONS_API_BASE}/models/${mid}`);
      const items = (Array.isArray(list?.data) ? list.data : [])
        .filter(m => m && Number(m.cars_qty) > 0)
        .map(m => ({id:m.id, name:m.name, qty:m.cars_qty}))
        .sort((a, b) => a.name.localeCompare(b.name));
      const payload = {ok:true, items};
      setCached(key, payload);
      sendJson(response, 200, payload);
      return;
    }

    if(action === "generations"){
      const mid = String(query.get("model_id") || "").replace(/[^0-9]/g, "");
      if(!mid){ sendJson(response, 200, {ok:true, items:[]}); return; }
      const tgList = tableGens(mid);
      if(tgList){
        // Как у DreamBid: свежие кузова первыми, имя = код кузова (нет кода — годы).
        const items = tgList.slice().sort((a, b) => b.from - a.from)
          .map(g => ({id:g.id, name:g.name || (g.from + "–" + (g.to || "")), fromYear:g.from, toYear:g.to || null}));
        const payload = {ok:true, items};
        setCached(key, payload);
        sendJson(response, 200, payload);
        return;
      }
      const list = await fetchJson(`${AUCTIONS_API_BASE}/generations/${mid}`);
      const items = (Array.isArray(list?.data) ? list.data : [])
        .filter(m => m && m.name)
        .map(m => ({id:m.id, name:m.name, qty:m.cars_qty, fromYear:m.from_year || m.year_from || m.start_year || null, toYear:m.to_year || m.year_to || m.end_year || null}));
      // 15.11.2026: свежие первыми (раньше — по алфавиту: «I(GMT400)», «II», «III»… вперемешку) и верх у самого
      // свежего поколения открыт — справочник обрывается на 2022 (Ram 1500 V «2018–2022», Kia K5 III «2021–2022»,
      // HR-V «2022–2026»); в фильтре лотов верх и так открывался, в подписи — нет.
      const datedGens = items.filter(g => g.fromYear);
      if(datedGens.length){
        const newestGen = datedGens.reduce((a, b) => (b.fromYear > a.fromYear ? b : a));
        if(newestGen.toYear == null || newestGen.toYear >= 2021) newestGen.toYear = null;
      }
      items.sort((a, b) => (b.fromYear || 0) - (a.fromYear || 0) || String(a.name).localeCompare(String(b.name)));
      const payload = {ok:true, items};
      setCached(key, payload);
      sendJson(response, 200, payload);
      return;
    }

    if(action === "usadict"){
      const dict = String(query.get("dict") || "").toLowerCase();
      const country = String(query.get("country") || "us").toLowerCase() === "ca" ? "ca" : "us";
      const domainId = String(query.get("domain_id") || "3").replace(/[^0-9]/g, "") || "3";
      const stateId = String(query.get("state_id") || "").replace(/[^0-9]/g, "");
      const paths = {
        damages:"/usa/damages",
        states:`/usa/states?country=${country}`,
        // colors: у auctionsapi нет /usa/colors (404) — отдаём пустой список ниже
        titles:"/usa/titles",
        branches:`/usa/branches?domain_id=${domainId}`,
        cities:stateId ? `/usa/cities/${stateId}` : ""
      };
      const path = paths[dict];
      if(!path){ sendJson(response, 200, {ok:true, items:[]}); return; }
      // Словарь повреждений практически не меняется и большой (~2400 значений):
      // live-выгрузка всех страниц занимала ~4с при первом открытии фильтра (P3-16).
      // Отдаём статический снимок из репозитория мгновенно; live — фолбэк, если
      // файл почему-то не прочитался. Остальные словари остаются live.
      let rows;
      if(dict === "damages"){
        try{ rows = require("../server/usa-damages.json"); }catch(e){ rows = []; }
        if(!Array.isArray(rows) || !rows.length) rows = await fetchAllPages(path);
      }else{
        rows = await fetchAllPages(path);
      }
      const items = rows.map(d => ({
        id:d.id != null ? d.id : null,
        name:safeName(d.name || d.title || d.damage || d),
        code:d.state_code || d.code || d.abbr || ""
      })).filter(d => d.name);
      let outItems = items;
      if(dict === "states") outItems = require("../server/ca-provinces").normalizeStates(items);
      if(dict === "damages"){
        // Справочник фида: ~2300 служебных кодов продавцов («Dp1142») + однобуквенные обрывки — в фильтре им не место.
        // «Front End Damage» покрывается подстрокой «Front End» (фильтр ilike *x*), поэтому дубли с суффиксом « Damage» убираем.
        const seen = new Set();
        outItems = [];
        for(const it of items){
          let n = String(it.name).trim();
          if(/^[A-Za-z]{1,3}\d{2,}$/.test(n) || n.length < 4) continue;
          n = n.replace(/\s+Damage$/i, "").trim();
          if(n.length < 4) continue;
          const k = n.toLowerCase();
          if(seen.has(k)) continue;
          seen.add(k);
          outItems.push({...it, name:n});
        }
        // Всё, что покрыто группой, заменяем пунктом группы; в конце остаются только «одиночные» значения.
        const covered = n => DAMAGE_GROUPS.some(g => g.terms.some(t => n.toLowerCase().includes(t)));
        outItems = [...DAMAGE_GROUPS.map(g => ({id:null, name:g.label, code:""})), ...outItems.filter(it => !covered(it.name))];
      }
      const payload = {ok:true, items:outItems};
      setCached(key, payload);
      sendJson(response, 200, payload);
      return;
    }

    if(action === "archived"){
      const perPage = Math.min(1000, Math.max(1, Number(query.get("per_page") || query.get("limit") || 100) || 100));
      const minutes = Math.min(4320, Math.max(1, Number(query.get("minutes") || 4320) || 4320));
      const p = new URLSearchParams({per_page:String(perPage), minutes:String(minutes)});
      const payload = await fetchJson(`${AUCTIONS_API_BASE}/archived-lots?${p}`);
      const items = findItems(payload).map(it => normalizeLot(it, normalizeAuction(it?.domain || it?.auction || query.get("auction"))));
      const result = {ok:true, items, total:items.length, archived:true};
      setCached(key, result);
      sendJson(response, 200, result);
      return;
    }

    if(action === "detail"){
      // DB-first (27.11.2026): SSR страницы лота и превью (db=1) берут лот из базы без обращения к провайдеру; при нагрузке ≥1 так же
      // обслуживаем любые запросы без кэша, если лот есть в базе — провайдера не трогаем.
      if(query.get("light") !== "1" && (query.get("db") === "1" || apiLoadLevel() >= 1)){
        const dbLot = await lotFromDbRow(normalizeAuction(query.get("auction")), query.get("lot"));
        // скудную строку отдаём только при самой жёсткой экономии (уровень 3), иначе идём за свежими данными
        if(dbLot && !(dbLot._skimpy && apiLoadLevel() < 3)){ sendJson(response, 200, {ok:true, lot:dbLot, fromDb:true, stale:true}, {"cache-control":"public, s-maxage=300, stale-while-revalidate=600"}); return; }
        if(query.get("db") === "1" && apiLoadLevel() >= 1 && !dbLot){ sendJson(response, 503, {ok:false, error:"temporarily unavailable"}, {"cache-control":"no-store"}); return; }
      }
      // light=1 (27.11.2026): листание фото в карточке каталога — нужен только полный набор снимков: один запрос /search-lot,
      // без истории по VIN (/search-vin) и расшифровки; ответ кэшируется.
      if(query.get("light") === "1"){
        // Сначала полный набор из НАШЕЙ базы (колонка photos) — без запроса к провайдеру; живой /search-lot — только если там нет.
        const dbId = `${normalizeAuction(query.get("auction"))}-${String(query.get("lot") || "").replace(/[^\w-]/g, "")}`;
        const dbPh = await photosFromDb(dbId);
        if(dbPh){
          sendJson(response, 200, {ok:true, light:true, fromDb:true, lot:{id:dbId, auction:normalizeAuction(query.get("auction")), lot:String(query.get("lot") || ""), images:dbPh, photoCount:dbPh.length}}, {"cache-control":"public, s-maxage=3600, stale-while-revalidate=86400"});
          return;
        }
        const l = await fetchDetail(query);
        savePhotos(l);
        const payload = {ok:true, light:true, lot:{id:l.id, auction:l.auction, lot:l.lot, images:l.images || [], photoCount:l.photoCount || (l.images || []).length}};
        setCached(key, payload);
        sendJson(response, 200, payload, {"cache-control":"public, s-maxage=1800, stale-while-revalidate=3600"});
        return;
      }
      const lot = await fetchDetail(query);
      await Promise.all([attachVinHistory(lot), attachPowertrain(lot)]);
      await attachGenRange(lot);
      savePhotos(lot);
      upsertClosedLot(lot);
      { const inferred = await inferLaneDate(lot); if(inferred){ lot.auctionDate = inferred.at; lot.auctionDateInferred = true; if(inferred.to) lot.auctionDateInferredTo = inferred.to; } }   // после upsert: выведенную дату в базу не пишем
      const payload = {ok:true,lot, ...(query.get("debug") ? {_histKeys:normalizeLot.lastRawHistKeys || null, _vinKeys:attachVinHistory.rawKeys || null, _vinRaw:attachVinHistory.lastRaw || null} : {})};
      // История по VIN не загрузилась (таймаут фида) — НЕ кэшируем: иначе «Единственная продажа» висит до получаса.
      if(lot.vinChecked !== false){
        setCached(key, payload);
        // 26.11.2026 (экономия лимита): торги дальше 8 ч — данные у источника меняются ~раз в 2 ч, живой опрос каждые 30 мин не нужен → 3 ч.
        const farMs = Date.parse(lot.auctionDate || "") - Date.now();
        // 27.11.2026 (IAAI 46423375, Timed): лот закрылся досрочно 26.11, а у нас жил как «торги 01.12» — 3 ч кэша держали устаревшее «идут торги».
        // Timed закрывается по резерву/ставке в любой момент, Buy Now покупают тоже в любой — для них длинный кэш не годится (30 мин, как у ближних).
        const earlyClose = Boolean(lot.timed) || Number(lot.buyNow) > 0;
        setDbCache(key, payload, "detail", farMs > 8 * 3600e3 && !earlyClose ? 3 * 3600 : 0);
        // Clean Select: страницу лота открыли — метку перекупа получаем сразу, не ждём очереди фоновой проверки
        if(lot.vinChecked && lot.id && Number(lot.statusId) !== 6 && Date.parse(lot.auctionDate || "") > Date.now()){
          syncSbFetch(`/api_lots?id=eq.${encodeURIComponent(lot.id)}&archived=eq.false&resale_at=is.null`, {method:"PATCH", headers:{prefer:"return=minimal"},
            body:JSON.stringify({resale:resaleLevel(lot, lot.lot, lot.auctionDate), resale_at:new Date().toISOString()})}).catch(() => {});
        }
      }
      sendJson(response, 200, payload);
      return;
    }

    // Проверка доступа к постингу в канал (только админ): настроен ли бот/канал и может ли бот писать.
    if(action === "tgdiag"){
      const {isAuthenticated} = require("../server/auth");
      if(!isAuthenticated(request)){ sendJson(response, 401, {ok:false}); return; }
      const token = tgPostToken();
      const chatId = tgPostChannel();
      const out = {ok:true, configured:Boolean(token && chatId), channel:chatId ? String(chatId).replace(/^@/, "") : null};
      if(token && chatId){
        try{ const me = await tgApi(token, "getMe", {}); out.bot = me && me.username; }catch(e){ out.botError = String(e.message || e).slice(0, 120); }
        try{ const chat = await tgApi(token, "getChat", {chat_id:chatId}); out.channelTitle = chat && (chat.title || chat.username); }catch(e){ out.channelError = String(e.message || e).slice(0, 160); }
        out.canPost = Boolean(out.bot && out.channelTitle && !out.channelError);
      }
      sendJson(response, 200, out);
      return;
    }

    // История по VIN пачкой для карточек каталога (правило Федора: VIN — первичен, номер лота — второстепенен).
    // До 30 VIN за запрос, параллельно по 6, результат кэшируется 6ч (история меняется редко).
    // Живые ставка/резерв/статус продажи пачкой для карточек (≤30 id, параллельно по 6, кэш 2 мин).
    // Диагностика (read-only, кэш 10 мин): сколько лотов у ФИДА по площадкам — с датой торгов в 60 дней и всего.
    // Нужна, чтобы сверять счётчик каталога с источником, а не с DreamBid.
    // Диагностика планов (read-only): план запроса вкладки «Сегодня и завтра» через PostgREST (если db-plan включён),
    // плюс тайминги: чтение по PK, range-запрос без count, тот же с count=planned.
    if(action === "explain"){
      const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
      const skey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
      const H = {apikey:skey, authorization:`Bearer ${skey}`};
      const grace = encodeURIComponent(new Date(Date.now() - LIVE_GRACE_MS).toISOString());
      const to = encodeURIComponent(new Date(Date.now() + 48 * 3600e3).toISOString());
      const q = `/api_lots?select=id&archived=eq.false&and=(sale_date.gte.${grace},sale_date.lte.${to},or(status_id.neq.6,status_id.is.null))&order=sale_date.asc,id.asc&limit=1`;
      const timed = async (path, extra) => {
        const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 9000); const t0 = Date.now();
        try{ const r = await fetch(`${url}/rest/v1${path}`, {headers:{...H, ...(extra || {})}, signal:ctrl.signal}); const txt = await r.text(); return {ms:Date.now() - t0, status:r.status, body:txt.slice(0, 1500), cr:r.headers.get("content-range")}; }
        catch(e){ return {ms:Date.now() - t0, err:String(e.message || e).slice(0, 80)}; }
        finally{ clearTimeout(t); }
      };
      const out = {ok:true};
      // Произвольный (read-only) запрос к api_lots для сравнения вариантов: только безопасные символы, только GET.
      const qq = String(query.get("q") || "");
      if(qq && /^[\w%().,:=&+*-]+$/.test(qq) && qq.length < 900){
        out.custom = await timed(`/api_lots?${qq}`, query.get("exact") ? {prefer:"count=exact", range:"0-0", "range-unit":"items"} : query.get("planned") ? {prefer:"count=planned", range:"0-0", "range-unit":"items"} : {});
        sendJson(response, 200, out, {"cache-control":"no-store"});
        return;
      }
      out.pk = await timed(`/api_lots?select=id,sale_date&id=eq.iaai-44682632`);
      out.range = await timed(q);
      out.rangePlanned = await timed(q, {prefer:"count=planned", range:"0-0", "range-unit":"items"});
      out.plan = await timed(q, {accept:"application/vnd.pgrst.plan+text; options=analyze"});
      out.planAll = await timed(`/api_lots?select=id&archived=eq.false&and=(sale_date.gte.${grace},or(status_id.neq.6,status_id.is.null),or(country.neq.kr,country.is.null))&order=sale_date.asc,id.asc&limit=1`, {accept:"application/vnd.pgrst.plan+text; options=analyze"});
      sendJson(response, 200, out, {"cache-control":"no-store"});
      return;
    }
    if(action === "feedcount"){
      const ck = "feedcount"; const c = getCached(ck);
      if(c){ sendJson(response, 200, c, {"cache-control":"no-store"}); return; }
      const one = async extra => {
        const p = new URLSearchParams({per_page:"1", page:"1", simple_paginate:"0", prices_history:"0", ...extra});
        const payload = await fetchJson(`${AUCTIONS_API_BASE}/cars?${p}`).catch(e => ({error:String(e.message || e).slice(0, 80)}));
        const meta = payload && (payload.meta || payload.pagination || payload);
        return payload && payload.error ? payload.error : Number(payload.total ?? (meta && meta.total) ?? (payload.data && payload.data.total)) || 0;
      };
      const out = {ok:true, at:new Date().toISOString()};
      // Диагностика: свой набор параметров /cars (только безопасные ключи) — «сколько у фида таких лотов».
      // Сколько лотов у фида в Timed: листаем окно ближайших торгов постранично и считаем is_timed_auction (фильтра по нему в /cars нет).
      if(query.get("timedscan")){
        const dom = query.get("timedscan") === "iaai" ? "1" : "3";
        const hours = String(query.get("hours") || "72").replace(/[^0-9]/g, "") || "72";
        const from = Math.max(1, Number(query.get("from") || 1) || 1), n = Math.min(6, Math.max(1, Number(query.get("n") || 4) || 4));
        const rep = {domain:dom, hours, pages:[], timed:0, seen:0, byType:{}};
        for(let pg = from; pg < from + n; pg++){
          const p = new URLSearchParams({per_page:query.get("pp") === "sync" ? String(SYNC_PER_PAGE) : "1000", page:String(pg), simple_paginate:"1", prices_history:query.get("ph") === "1" ? "1" : "0", next_hours_auction:hours, domain_id:dom});
          const data = await fetchJson(`${AUCTIONS_API_BASE}/cars?${p}`).catch(e => ({error:String(e.message || e).slice(0, 80)}));
          const its = findItems(data) || [];
          let t = 0;
          for(const it of its){ const l = (it.lots || [])[0] || it; const isT = l.is_timed_auction === true || it.is_timed_auction === true; if(isT) t++;
            // 30.11.2026: сколько лотов фида — канадские (валюта CAD / страна ca) и есть ли искомый лот (find=<номер>)
            const iso = String((l.location && l.location.country && l.location.country.iso) || "").toLowerCase();
            if(iso === "ca" || String(l.currency || "").toUpperCase() === "CAD"){ rep.ca = (rep.ca || 0) + 1; }
            if(iso) rep.iso = rep.iso || {}, rep.iso[iso] = (rep.iso[iso] || 0) + 1;
            { const rd = l.domain || it.domain; const did = rd && typeof rd === "object" ? rd.id : rd; const k = `${iso || "?"}:${did}:${fakeBy(l)}`; rep.dom = rep.dom || {}; rep.dom[k] = (rep.dom[k] || 0) + 1; }
            const fnd = String(query.get("find") || ""); if(fnd && String(l.lot || "").toLowerCase() === fnd.toLowerCase()) rep.found = {pg, lot:l.lot, sale_date:l.sale_date, currency:l.currency, iso}; const ty = (l.auction_type && l.auction_type.name) || String(l.auction_type || "?"); rep.byType[ty] = (rep.byType[ty] || 0) + 1; }
          rep.pages.push({pg, n:its.length, timed:t}); rep.timed += t; rep.seen += its.length;
          if(its.length < (query.get("pp") === "sync" ? SYNC_PER_PAGE : 1000)) break;
        }
        sendJson(response, 200, {ok:true, ...rep}, {"cache-control":"no-store"});
        return;
      }
      if(query.get("probe")){
        const okKeys = new Set(["domain_id", "is_timed_auction", "timed", "next_hours_auction", "sale_date_in_days", "buy_now", "status", "exclude_expired_auctions", "auction_type", "with_reserve", "reserve"]);
        const pp = {}; for(const kv of String(query.get("probe")).split(",")){ const [k, v] = kv.split(":"); if(okKeys.has(k) && /^[\w-]{1,20}$/.test(v || "")) pp[k] = v; }
        const p = new URLSearchParams({per_page:"2", page:"1", simple_paginate:"0", prices_history:"0", ...pp});
        const data = await fetchJson(`${AUCTIONS_API_BASE}/cars?${p}`).catch(e => ({error:String(e.message || e).slice(0, 100)}));
        const its = findItems(data) || [];
        out.probe = {params:pp, total:Number(data?.total ?? data?.meta?.total ?? data?.data?.total) || 0, keys:its[0] ? Object.keys(((its[0].lots||[])[0]) || its[0]).slice(0, 60) : [], sample:its.slice(0, 2).map(it => { const l = (it.lots||[])[0] || it; return {lot:l.lot, is_timed:l.is_timed_auction, type:l.auction_type, reserve:l.seller_reserve, sale_date:l.sale_date}; }), error:data?.error || null};
        sendJson(response, 200, out, {"cache-control":"no-store"});
        return;
      }
      const days = String(query.get("days") || "1,7,30,60").split(",").map(x => x.replace(/[^0-9]/g, "")).filter(Boolean).slice(0, 6);
      for(const [name, d] of [["copart", "3"], ["iaai", "1"]]){
        const o = {total:await one({domain_id:d}), sold:await one({domain_id:d, status:"6"}), buy_now:await one({domain_id:d, buy_now:"1"}),
          next48h:await one({domain_id:d, next_hours_auction:"48"})};
        for(const n of days){
          o[`days${n}`] = await one({domain_id:d, sale_date_in_days:n, exclude_expired_auctions:"0"});
          o[`days${n}_noexp`] = await one({domain_id:d, sale_date_in_days:n, exclude_expired_auctions:"1"});
        }
        out[name] = o;
      }
      setCached(ck, out, 600);
      sendJson(response, 200, out, {"cache-control":"no-store"});
      return;
    }
    if(action === "facts"){
      const f = await auctionFacts().catch(() => null);
      if(!f){ sendJson(response, 200, {ok:false}, {"cache-control":"public, s-maxage=60"}); return; }
      const {_n, ...pub} = f;
      sendJson(response, 200, pub, {"cache-control":_n >= 3 ? "public, s-maxage=300, stale-while-revalidate=1800" : "public, s-maxage=120"});
      return;
    }
    if(action === "count"){
      const ck = "catalog-count"; const c = getCached(ck);
      if(c && !query.get("debug")){ sendJson(response, 200, c, {"cache-control":"public, s-maxage=600, stale-while-revalidate=3600"}); return; }
      // Готовый снимок фоновой задачи (06.11.2026): не считаем на каждом визите
      if(!query.get("debug")){
        const snap = await loadCountSnap().catch(() => null);
        if(snap && snap.payload && snap.payload.total > 0 && Date.now() - snap.at < COUNT_SNAP_MAX_AGE){
          const p = {...snap.payload, snapAt:new Date(snap.at).toISOString()};
          setCached(ck, p, 5 * 60e3);
          sendJson(response, 200, p, {"cache-control":"public, s-maxage=300, stale-while-revalidate=1800"});
          return;
        }
      }
      // Протухшее значение (до 30 мин) отдаём сразу, пересчёт — в фоне: холодный count занимал до 9с.
      const stale = cache.get(ck + ":stale");
      if(stale && Date.now() - stale.at < 30 * 60e3 && !cache.get(ck + ":busy")){
        cache.set(ck + ":busy", {value:1, expires:Date.now() + 60e3});
        computeCatalogCount().then(p => { if(p){ setCached(ck, p, p._complete ? 10 * 60e3 : 60e3); cache.set(ck + ":stale", {value:p, at:Date.now(), expires:Date.now() + 3600e3}); } }).catch(() => {}).finally(() => cache.delete(ck + ":busy"));
        sendJson(response, 200, {...stale.value, stale:true}, {"cache-control":"public, s-maxage=120, stale-while-revalidate=600"});
        return;
      }
      const payload = await computeCatalogCount();
      if(query.get("debug")) payload.debug = tabTotal.debug || [];
      const complete = !!payload._complete;
      // Неполный набор (база не успела) — кэшируем коротко, чтобы бейджи не зависли пустыми на 10 мин.
      setCached(ck, payload, complete ? 10 * 60e3 : 60e3);
      cache.set(ck + ":stale", {value:payload, at:Date.now(), expires:Date.now() + 3600e3});
      sendJson(response, 200, payload, {"cache-control":complete ? "public, s-maxage=600, stale-while-revalidate=3600" : "public, s-maxage=60, stale-while-revalidate=300"});
      return;
    }
    if(action === "livebids"){
      const ids = [...new Set(String(query.get("ids") || "").split(",").map(x => x.trim()).filter(x => /^(copart|iaai)-[0-9]+$/.test(x)))].slice(0, 30);
      // nd — карточки, у которых в СПИСКЕ нет даты торгов (клиент знает): только для них (и для проданных) пишем лот в базу.
      // 07.11.2026: безусловная запись каждого из 30 лотов на каждый показ страницы каталога давала сотни тысяч запросов к Supabase в сутки.
      const ndSet = new Set(String(query.get("nd") || "").split(",").map(x => x.trim()).filter(Boolean));
      const out = {};
      const one = async id => {
        const ck = "livebid:" + id; const c = getCached(ck); if(c){ out[id] = c; return; }
        try{
          const [auction, lotNo] = id.split("-");
          const lot = await fetchDetail(new URLSearchParams({auction, lot:lotNo}));
          const r = {currentBid:Number(lot.currentBid) || 0, buyNow:Number(lot.buyNow) || 0, sellerReserve:Number(lot.sellerReserve) || 0,
            saleStatus:lot.saleStatus || "", timed:!!lot.timed, statusId:lot.statusId, auctionDate:lot.auctionDate || ""};
          // Лот по данным самого лота (не списка) уже продан — карточка в каталоге показывала «сегодня на торгах» (IAAI 44995177):
          // отдаём клиенту флаг и заодно лечим строку в базе (архив), чтобы ошибка не жила дальше.
          if(Number(lot.statusId) === 6 && Date.parse(lot.auctionDate || "") < Date.now()){ r.sold = true; r.finalBid = Number(lot.finalBid) || Number(lot.currentBid) || 0; }
          // 04.11.2026 (Федор: «есть машины без даты аукциона, а они по факту уже имеют дату») — лот без
          // даты в базе может получить её у аукциона в любой момент; upcoming-синк (next_hours_auction) его
          // физически не видит, пока даты нет, а общий sweep раз в сутки. Карточку в каталоге как раз здесь
          // уже сверяем с живым фидом (fetchDetail выше) — пишем дату (и остальное) в базу сразу, не только
          // при «продан», как раньше. Та же функция, что самолечит detail&fresh=1 — сама решает, что писать.
          if(r.sold || ndSet.has(id)) upsertClosedLot(lot).catch(() => {});
          if(!r.auctionDate){ const inferred = await inferLaneDate(lot); if(inferred){ r.auctionDate = inferred.at; r.dateInferred = true; if(inferred.to) r.dateInferredTo = inferred.to; } }   // 12.11.2026: фид без даты, но с линией — дата по соседям линии
          setCached(ck, r, 10 * 60e3); out[id] = r;
        }catch(e){ out[id] = null; }
      };
      // 6 → 10: паучок был лишним ограничением (upstream — платный тариф без задокументированного
      // лимита в секунду), 30 лотов теперь ~3 волны вместо 5 (23.09.2026, замер: 2с → ~1.2с).
      for(let i = 0; i < ids.length; i += 10) await Promise.all(ids.slice(i, i + 10).map(one));
      sendJson(response, 200, {ok:true, items:out}, {"cache-control":"public, s-maxage=120, stale-while-revalidate=60"});
      return;
    }
    if(action === "vinhist"){
      const vins = [...new Set(String(query.get("vins") || "").toUpperCase().split(",").map(v => v.replace(/[^A-Z0-9]/g, "")).filter(isValidVin))].slice(0, 30);
      const out = {};
      // Сначала наше хранилище (vin_hist, свежее ≤24ч): мгновенно и без запросов к фиду; фид — только для того, чего в базе нет.
      const storedMap = {};
      try{
        const since = encodeURIComponent(new Date(Date.now() - 24 * 3600e3).toISOString());
        const rows = await syncSbFetch(`/vin_hist?vin=in.(${vins.join(",")})&checked_at=gt.${since}&select=vin,entries`);
        for(const r of rows || []) storedMap[r.vin] = r.entries;
      }catch(_){}
      const one = async vin => {
        const ck = "vinhist5:" + vin;
        const c = getCached(ck);
        if(c){ out[vin] = c; return; }
        try{
          let h, fromStore = false;
          if(Array.isArray(storedMap[vin])){ h = storedMap[vin]; fromStore = true; }
          else{
            const stub = {vin, lot:"", auctionDate:"", estimatedRetailValue:0, buyNow:0, priceHistory:[]};
            await attachVinHistory(stub);
            if(stub.vinChecked === false){ out[vin] = null; return; }   // сбой фида и нет запаса — клиент повторит, не «ранее не продавалась»
            h = stub.priceHistory || [];
          }
          const sold = h.filter(x => x.status === "sold");
          // Отдаём записи с номером лота и датой: клиент сам исключает ТЕКУЩИЙ лот (для архивной
          // карточки её собственная продажа — не «ранее», а эта самая продажа).
          const r = {count:h.length, sold:sold.length, lastSale:sold[0] ? {date:sold[0].date.slice(0, 10), bid:sold[0].bid} : null,
            entries:[...sold, ...h.filter(x => x.status !== "sold")].slice(0, 40).map(x => ({date:String(x.date).slice(0, 10), bid:x.bid, status:x.status, lot:x.lot || "", auction:x.auction || "", ...(x.noPrice ? {noPrice:true} : {})}))};
          setCached(ck, r, 2 * 3600e3);
          out[vin] = fromStore ? r : {...r, fresh:true};
        }catch(e){ out[vin] = null; }
      };
      for(let i = 0; i < vins.length; i += 10) await Promise.all(vins.slice(i, i + 10).map(one));
      // Пост-проверка ПРИ ЧТЕНИИ (Федор 16.10.2026, BMW X5 Copart 71697016, дилер/банк): кэш vin_hist /
      // память vinhist5 мог быть снят ДО того, как лот перевыставили под ТЕМ ЖЕ номером (раунд 14 окт в
      // фиде помечен «sold» с пред-ставкой → новые торги 21 окт). Правило «тот же номер лота выставлен
      // позже → прошлый раунд не продажа» (Honda Insight, 24.09) раньше применялось только при записи —
      // карточка 24 ч показывала «Продан ранее · Перекуп», а страница лота (свежий запрос) — «не продана».
      // Теперь сверяем «sold»-записи с ЖИВЫМИ строками api_lots: тот же лот не продан и его дата торгов
      // позже записи → запись понижаем до not_sold, пересчитываем sold/lastSale и чиним метку resale.
      try{
        const ids = new Set();
        for(const v of Object.keys(out)){ const e = out[v]; if(!e) continue; for(const x of e.entries || []) if(x.status === "sold" && x.lot && x.auction) ids.add(`${x.auction}-${x.lot}`); }
        if(ids.size){
          const rows = await syncSbFetch(`/api_lots?id=in.(${[...ids].join(",")})&archived=eq.false&status_id=neq.6&select=id,sale_date`);
          const live = {}; for(const r of rows || []) if(r.sale_date) live[r.id] = Date.parse(r.sale_date);
          const changed = [];
          for(const v of Object.keys(out)){
            const e = out[v]; if(!e) continue; let hit = false;
            for(const x of e.entries || []){
              if(x.status !== "sold") continue;
              const t = live[`${x.auction}-${x.lot}`], d = Date.parse(x.date);
              if(Number.isFinite(t) && Number.isFinite(d) && t > d + 3600e3){ x.status = "not_sold"; hit = true; }
            }
            if(hit){
              const sold = e.entries.filter(x => x.status === "sold");
              e.sold = sold.length; e.lastSale = sold[0] ? {date:sold[0].date, bid:sold[0].bid} : null;
              e.entries = [...sold, ...e.entries.filter(x => x.status !== "sold")];
              changed.push(v);
            }
          }
          // Самолечение Clean Select: кэшированная метка стала неверной — перезаписываем уровень у живых строк VIN (и 0 тоже).
          for(const v of changed){
            const lvl = resaleLevel({priceHistory:out[v].entries.map(x => ({...x}))}, "", "");
            syncSbFetch(`/api_lots?vin=eq.${v}&archived=eq.false`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({resale:lvl, resale_at:new Date().toISOString()})}).catch(() => {});
            setCached("vinhist5:" + v, {...out[v], fresh:undefined}, 2 * 3600e3);
          }
        }
      }catch(_){}
      // Clean Select: карточки, которые смотрят люди, размечаем сразу (только живые лоты без метки; уровень 0 не пишем — его выставит фоновая проверка)
      try{
        const byLevel = {1:[], 2:[]};
        for(const v of Object.keys(out)){
          const e = out[v]; if(!e || !e.fresh) continue;
          const lvl = resaleLevel({priceHistory:e.entries.map(x => ({...x, date:x.date}))}, "", "");
          if(lvl > 0) byLevel[lvl].push(v);
        }
        const stamp = new Date().toISOString();
        for(const lvl of [1, 2]) if(byLevel[lvl].length) syncSbFetch(`/api_lots?vin=in.(${byLevel[lvl].join(",")})&archived=eq.false&resale_at=is.null`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({resale:lvl, resale_at:stamp})}).catch(() => {});
      }catch(_){}
      for(const v of Object.keys(out)) if(out[v] && out[v].fresh) delete out[v].fresh;
      sendJson(response, 200, {ok:true, items:out}, {"cache-control":"public, s-maxage=3600, stale-while-revalidate=21600"});
      return;
    }

    if(action === "vin"){
      const lot = await fetchVin(query);
      await attachGenRange(lot);
      upsertClosedLot(lot);
      await attachPowertrain(lot);   // тип топлива и объём по VIN — для расчёта в калькуляторе на главной
      const payload = {ok:true,lot};
      setCached(key, payload);
      setDbCache(key, payload, "vin");
      sendJson(response, 200, payload);
      return;
    }

    // 04.12.2026 (Федор: «внизу лота — статистика по истории цен: медиана, самый дорогой, средняя, сколько похожих продано»):
    // сводка продаж ПОХОЖИХ машин (тот же кузов/поколение, то же топливо) из пула проданных нашей базы (fetchSoldComps — утиль и
    // ещё не сыгравшие уже отброшены). Провайдера не трогает. Цены — молоток без сборов; у канадских лотов в CAD.
    if(action === "lotstats"){
      const makeId = String(query.get("make_id") || "").replace(/[^0-9]/g, "");
      const modelId = String(query.get("model_id") || "").replace(/[^0-9]/g, "");
      const year = Number(query.get("year")) || 0;
      const odo = Number(query.get("odometer")) || 0;
      const country = query.get("country") === "ca" ? "ca" : "us";
      if(!makeId || !modelId){ sendJson(response, 400, {ok:false, error:"bad ids"}, {"cache-control":"no-store"}); return; }
      try{
        let gen = {};
        try{ gen = (await resolveGenRange(Number(modelId), year, Number(query.get("generation_id")) || 0)) || {}; }catch(_){}
        // Пул — только годы кузова лота (6000 строк тогда покрывают больший срок продаж, а запрос легче)
        const pool = await fetchSoldComps(makeId, modelId, gen.genFrom ? {yearFrom:Number(gen.genFrom), yearTo:Number(gen.genTo) || 2100} : {});
        if(!pool || !pool.length){ sendJson(response, 200, {ok:true, stats:null}, {"cache-control":"public, s-maxage=300"}); return; }
        const stats = require("../server/model-stats").lotStats(pool, {
          year, odo, country, modelId:Number(modelId) || 0, genFrom:Number(gen.genFrom) || 0, genTo:Number(gen.genTo) || 0,
          fuelId:fuelTextToId(resolveFuelText(query)), effFuel,
          // состояние лота — как у «Ориентира ставки» (conditionCoef): сравниваем с проданными в похожем состоянии
          coef:priceGuide.conditionCoef({dmg:query.get("dmg"), dmg2:query.get("dmg2"), cond:query.get("cond"),
            run:query.get("run") === "1" ? true : query.get("run") === "0" ? false : null, doc:query.get("doc")}),
          rowCoef:r => { if(r.dmg === undefined) return null; const parts = String(r.dmg || "").split(/\s+\/\s+/); return priceGuide.conditionCoef({dmg:parts[0], dmg2:parts[1] || "", run:r.run, doc:r.doc}); }
        });
        // 15.12.2026 (Федор: «лучше миниатюры авто с ценой и переход»): фото похожих продаж — одним лёгким запросом (только payload->>image), best-effort.
        try{
          const ids = [...new Set((stats.recent || []).map(h => `${String(h.auction || "").toLowerCase()}-${String(h.lot || "")}`).filter(x => /^(copart|iaai)-[a-z0-9]{3,14}$/.test(x)))];
          if(ids.length){
            const imgRows = await Promise.race([syncSbFetch(`/api_lots?id=in.(${ids.join(",")})&select=id,image:payload->>image`), new Promise(res => setTimeout(() => res(null), 4000))]);
            const byId = new Map((Array.isArray(imgRows) ? imgRows : []).map(r => [r.id, r.image || ""]));
            for(const h of stats.recent || []) h.image = byId.get(`${String(h.auction || "").toLowerCase()}-${String(h.lot || "")}`) || "";
          }
        }catch(_){}
        sendJson(response, 200, {ok:true, stats}, {"cache-control":"public, s-maxage=1800, stale-while-revalidate=3600"});
      }catch(e){
        sendJson(response, 503, {ok:false, error:"db unavailable"}, {"cache-control":"no-store", "retry-after":"30"});
      }
      return;
    }
    // 26.11.2026 (SEO): сводка продаж модели для страницы /models/<slug> — ТОЛЬКО из нашей базы (api_lots), без провайдера.
    // Берём проданные лоты США (без CAD), 2010+, без утиля (JUNK_*), цену молотка — не сборы. Кэш в памяти 6 ч, CDN 6 ч.
    // 06.12.2026: {model_id: slug} страниц /models/<slug>, которые индексируются (≥60 продаж в архиве) — клиент ссылается на них из архива и страницы лота
    if(action === "modelindex"){
      const {MODELS} = require("../server/model-index");
      const models = {};
      for(const m of MODELS) if(m.n == null || m.n >= 60) models[m.modelId] = m.slug;
      sendJson(response, 200, {ok:true, models}, {"cache-control":"public, s-maxage=86400, stale-while-revalidate=604800"});
      return;
    }
    if(action === "modelstats"){
      const makeId = String(query.get("make_id") || "").replace(/[^0-9]/g, "");
      const modelId = String(query.get("model_id") || "").replace(/[^0-9]/g, "");
      if(!makeId || !modelId){ sendJson(response, 400, {ok:false, error:"bad ids"}, {"cache-control":"no-store"}); return; }
      const ck = `${makeId}:${modelId}`;
      const hit = modelStatsCache.get(ck);
      if(hit && Date.now() - hit.at < 6 * 3600e3){
        sendJson(response, 200, hit.payload, {"cache-control":"public, s-maxage=21600, stale-while-revalidate=86400"});
        return;
      }
      // 14.12.2026 (аудит: /models/<slug> на холодном экземпляре 3–15 с и 503): устойчивый снимок в alert_meta `mstat:<make>:<model>` (≤36 ч) —
      // его пишет первый же успешный расчёт (и прогрев в cron warm), следующий холодный экземпляр читает готовое за ~50 мс, а не считает 10 с.
      // `fresh=1` (только прогрев/админ) — пересчитать и перезаписать снимок.
      const wantFresh = query.get("fresh") === "1";
      if(!wantFresh){
        try{
          const sr = await Promise.race([syncSbFetch(`/alert_meta?k=eq.${encodeURIComponent("mstat:" + ck)}&select=v,updated_at&limit=1`), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 2500))]);
          const row = Array.isArray(sr) && sr[0];
          if(row && row.v && row.v.payload && Date.now() - Date.parse(row.updated_at || 0) < 36 * 3600e3){
            modelStatsCache.set(ck, {at:Date.now(), payload:row.v.payload});
            sendJson(response, 200, row.v.payload, {"cache-control":"public, s-maxage=21600, stale-while-revalidate=86400"});
            return;
          }
        }catch(_){}
      }
      try{
        // По 1000 строк (лимит сервера), до 3 страниц = 3000 самых свежих продаж; id в сортировке — стабильный порядок между страницами
        // 14.12.2026: страницы читаем ПАРАЛЛЕЛЬНО (последовательно было ~7 с, холодная страница модели отдавала 503 — Googlebot видел ошибки).
        // У массовых моделей (Escape, Accord) и параллельный запрос упирается в statement_timeout БД → поэтапный запасной вариант: 3 страницы → 1 страница → 400 свежих продаж.
        const q = (limit, offset) => `/api_lots?make_id=eq.${makeId}&model_id=eq.${modelId}&archived=eq.true&status_id=eq.6&final_bid=gt.0&country=eq.us&year=gte.2010&select=final_bid,year,odometer_mi,damage,title,document,auction,sale_date,lot,vin&order=sale_date.desc,id.asc&limit=${limit}&offset=${offset}`;
        const plans = [[[1000, 0], [1000, 1000], [1000, 2000]], [[1000, 0]], [[400, 0]]];
        let rows = [], lastErr = null, got = false;
        for(const plan of plans){
          try{
            const parts = await Promise.race([Promise.all(plan.map(([l, o]) => syncSbFetch(q(l, o)))), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), plan.length > 1 ? 9000 : 8000))]);
            rows = [];
            for(const part of parts){ if(!Array.isArray(part) || !part.length) break; rows = rows.concat(part); if(part.length < plan[0][0]) break; }
            got = true; break;
          }catch(e){ lastErr = e; }
        }
        if(!got) throw lastErr || new Error("db unavailable");
        const soldBefore = Date.now() - 12 * 3600e3;
        const clean = (Array.isArray(rows) ? rows : []).filter(r => {
          const ts = r.sale_date ? Date.parse(r.sale_date) : NaN;
          if(Number.isFinite(ts) && ts > soldBefore) return false;
          if(JUNK_TITLE.test(`${r.title || ""} ${r.document || ""}`)) return false;
          if(JUNK_DAMAGE.test(String(r.damage || ""))) return false;
          return true;
        });
        const stats = require("../server/model-stats").summarize(clean);
        const payload = {ok:true, makeId:Number(makeId), modelId:Number(modelId), stats};
        modelStatsCache.set(ck, {at:Date.now(), payload});
        if(modelStatsCache.size > 120) modelStatsCache.delete(modelStatsCache.keys().next().value);
        syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify([{k:"mstat:" + ck, v:{payload}, updated_at:new Date().toISOString()}])}).catch(() => {});
        sendJson(response, 200, payload, {"cache-control":"public, s-maxage=21600, stale-while-revalidate=86400"});
      }catch(e){
        sendJson(response, 503, {ok:false, error:"db unavailable"}, {"cache-control":"no-store", "retry-after":"30"});
      }
      return;
    }
    // 05.10.2026 (Федор: «хочу попадать в поиске по VIN, как BidCars») — постоянная страница /vin/<VIN>.
    // Источник: fetchVin (факты о машине) + attachVinHistory (ПОЛНАЯ история по ВСЕМ заходам, не только
    // текущему раунду — её не делает action=vin, чтобы не дублировать fetch и не грузить калькулятор
    // лишним на каждый вставленный VIN). attachVinHistory попутно пишет найденное в vin_hist — поэтому
    // при повторном сбое фида для ТОГО ЖЕ VIN у нас уже есть что показать.
    // Если сам фид не знает VIN (старый лот, давно не на торгах) — отдаём то, что уже накоплено в
    // vin_hist (без свежих фактов о машине, только история раундов): так страница не исчезает с возрастом
    // лота, в отличие от /auctions/<slug>, которая умирает вместе с лотом.
    if(action === "vinarchive"){
      const vinRaw = String(query.get("vin") || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if(!isValidVin(vinRaw)){ sendJson(response, 400, {ok:false, error:"bad vin"}, {"cache-control":"no-store"}); return; }
      // 26.11.2026 (SEO по VIN, Федор: «хочу попадать в Google по VIN»): страница /vin/<VIN> теперь строится ТОЛЬКО из нашей базы
      // (api_lots + vin_hist) — без запросов к провайдеру. Раньше каждый заход (в т.ч. краулера по тысячам VIN) стоил 2–3 платных вызова.
      try{
        const rows = await syncSbFetch(`/api_lots?vin=eq.${encodeURIComponent(vinRaw)}&select=id,auction,lot,sale_date,status_id,archived,current_bid,buy_now,final_bid,odometer_mi,damage,document,state_code,country,title,year&order=sale_date.desc.nullslast&limit=30`);
        let hist = null;
        try{
          const hr = await syncSbFetch(`/vin_hist?vin=eq.${encodeURIComponent(vinRaw)}&select=entries,latest,sold_n,rounds_n,checked_at&limit=1`);
          hist = hr && hr[0] || null;
        }catch(_){}
        const list = Array.isArray(rows) ? rows : [];
        if(!list.length && !(hist && Array.isArray(hist.entries) && hist.entries.length)){
          sendJson(response, 404, {ok:false, notFound:true}, {"cache-control":"public, s-maxage=600, max-age=60"});
          return;
        }
        // Главный заход: ещё не сыгравший/идущий; иначе самый свежий
        const now = Date.now();
        const main = list.find(r => !r.archived && (!r.sale_date || Date.parse(r.sale_date) > now - 3 * 3600e3)) || list[0] || null;
        let lot = null;
        if(main){
          lot = await lotFromDbRow(main.auction, main.lot).catch(() => null);
          if(lot){ await attachPowertrain(lot).catch(() => {}); await attachGenRange(lot).catch(() => {}); }
        }
        // История заходов: из vin_hist (там перекуп-правила уже применены), иначе из строк базы
        let history = hist && Array.isArray(hist.entries) ? hist.entries : [];
        if(!history.length){
          history = list.map(r => {
            const sold = Number(r.status_id) === 6 && Number(r.final_bid) > 0 && r.archived;
            return {date:r.sale_date || "", lot:r.lot, auction:r.auction, status:sold ? "sold" : "not_sold", bid:sold ? Number(r.final_bid) : (Number(r.current_bid) || 0),
              current:!r.archived && (!r.sale_date || Date.parse(r.sale_date) > now - 3 * 3600e3)};
          });
        }
        const lots = list.map(r => ({auction:r.auction, lot:r.lot, date:r.sale_date, statusId:r.status_id, archived:!!r.archived, currentBid:Number(r.current_bid) || 0,
          finalBid:Number(r.final_bid) || 0, odometerMi:Number(r.odometer_mi) || 0, damage:r.damage || "", document:r.document || "", state:r.state_code || "", country:r.country || ""}));
        sendJson(response, 200, {ok:true, vin:vinRaw, lot, lots, history, latest:hist && hist.latest || null, soldN:hist && hist.sold_n, roundsN:hist && hist.rounds_n, checkedAt:hist && hist.checked_at, source:"db"},
          {"cache-control":"public, s-maxage=1800, stale-while-revalidate=86400"});
      }catch(e){
        sendJson(response, 503, {ok:false, error:"db unavailable"}, {"cache-control":"no-store", "retry-after":"30"});
      }
      return;
    }

    if(action === "dbstatus"){
      // Диагностика БД: доступность, фаза синка, счётчики (read-only).
      const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
      const skey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
      const out = {ok:true, hasEnv:!!(url && skey), sbUp:sbUp(), lotsDbReady:await lotsDbReady().catch(() => false), readyLast:lotsDbReady.last || null, sync:null, total:null, sold:null, error:null};
      if(url && skey){
        const H = {apikey:skey, authorization:`Bearer ${skey}`};
        // Короткий abort — иначе висящие запросы к БД упирались в лимит функции.
        const withTimeout = async (path, extra, ms) => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), ms || 3000);
          const started = Date.now();
          try{ const r = await fetch(`${url}/rest/v1${path}`, {headers:{...H, ...(extra || {})}, signal:ctrl.signal}); return {r, ms:Date.now() - started}; }
          catch(e){ return {err:(e && e.name === "AbortError") ? `timeout>${ms || 3000}ms` : String(e.message || e).slice(0, 40)}; }
          finally{ clearTimeout(t); }
        };
        const count = async q => {
          const {r, err} = await withTimeout(`/api_lots?${q}&select=id`, {prefer:"count=estimated", range:"0-0", "range-unit":"items"}, 3500);
          if(err) return err;
          return r.ok ? Number((r.headers.get("content-range") || "*/0").split("/").pop()) || 0 : `HTTP ${r.status}`;
        };
        const {r, err, ms} = await withTimeout(`/api_sync_state?k=eq.main&select=v,updated_at`, {}, 3500);
        out.sync = err || (r.ok ? ((await r.json())[0] || null) : `HTTP ${r.status}`);
        out.syncMs = err ? null : ms;
        out.total = await count("");
        out.sold = await count("status_id=eq.6");
        const cr = await withTimeout(`/api_cache?select=cache_key&cache_key=eq.__probe__`, {}, 3500);
        out.cacheMs = cr.err || cr.ms;
        const cc = await withTimeout(`/api_cache?select=cache_key`, {prefer:"count=planned", range:"0-0", "range-unit":"items"}, 3500);
        out.cacheRows = cc.err || (cc.r && (cc.r.ok || cc.r.status === 416) ? Number((cc.r.headers.get("content-range") || "*/0").split("/").pop()) || 0 : `HTTP ${cc.r && cc.r.status}`);
      }
      sendJson(response, 200, out);
      return;
    }

    // Диагностика точности оценки (read-only): leave-one-out по истории продаж модели.
    // Каждую проданную машину «оцениваем» по остальным и сравниваем с реальным молотком.
    // Калибровка коэффициента «финалка / оценочная стоимость (ACV из фида)» по НАШЕЙ базе (не таблице Федора) —
    // сколько реально платят за лот относительно его собственной оценки, по состоянию (conditionCoef) и отдельно
    // по подушкам/ключам/пробегу. Даёт объективные множители вместо интуиции. Read-only, диагностика.
    if(action === "acvcalib"){
      const limit = Math.min(6000, Math.max(500, Number(query.get("limit")) || 3000));
      const makeFilter = String(query.get("make_id") || "").replace(/[^0-9]/g, "");
      // 28.09.2026 (Федор, BMW X3 xDrive30e 65917076: занижен ориентир) — раньше ACV_RATIO_BY_COEF
      // калибровалась по ВСЕМУ каталогу разом (в основном бензин), без разбивки по топливу. &fuel=phev|hybrid|…
      // проверяет, отличается ли реальная доля ACV у гибридов/plug-in — они держат цену лучше бензина.
      const fuelFilter = fuelTextToId(String(query.get("fuel") || ""));
      const out = {ok:true, sampled:0, withAcv:0, coefBuckets:{}, airbags:{}, keys:{}, mileage:{}, fuel:{}};
      try{
        const rows = [];
        for(let off = 0; off < limit && rows.length === off; off += 1000){
          const page = await syncSbFetch(`/api_lots?select=final_bid,odometer_mi,payload,fuel_x,fuel_id&archived=eq.true&status_id=eq.6&final_bid=gt.0&make_id=${makeFilter ? "eq." + makeFilter : "not.is.null"}&order=synced_at.desc`,
            {headers:{range:`${off}-${off + 999}`, "range-unit":"items"}});
          if(!Array.isArray(page) || !page.length) break;
          rows.push(...page);
          if(page.length < 1000) break;
        }
        out.sampled = rows.length;
        const byCoef = new Map(), byAirbag = new Map(), byKeys = new Map(), byMi = new Map(), byFuel = new Map();
        const miBucket = mi => !mi ? "0" : mi <= 30000 ? "0-30k" : mi <= 60000 ? "30-60k" : mi <= 100000 ? "60-100k" : mi <= 150000 ? "100-150k" : "150k+";
        const FUEL_NAME = {1:"diesel", 2:"electric", 3:"hybrid", 4:"gasoline", 5:"phev"};
        for(const r of (rows || [])){
          const p = r.payload || {}; const acv = Number(p.estimatedRetailValue) || 0; const fb = Number(r.final_bid) || 0;
          if(!(acv > 500) || !(fb > 0)) continue;
          const fx = effFuel(r);
          if(fuelFilter && fx !== fuelFilter) continue;
          const ratio = fb / acv;
          if(ratio > 3 || ratio < 0.01) continue;
          out.withAcv++;
          const coef = priceGuide.conditionCoef({dmg:p.primaryDamage, dmg2:p.secondaryDamage, cond:p.condition, doc:p.document});
          const k = coef.toFixed(2);
          (byCoef.get(k) || byCoef.set(k, []).get(k)).push(ratio);
          const ab = /deploy/i.test(String(p.airbags || "")) ? "deployed" : /intact/i.test(String(p.airbags || "")) ? "intact" : "unknown";
          (byAirbag.get(ab) || byAirbag.set(ab, []).get(ab)).push(ratio);
          const ky = /^(yes|да|present|available)/i.test(String(p.keys || "")) ? "yes" : /^(no|нет|not)/i.test(String(p.keys || "")) ? "no" : "unknown";
          (byKeys.get(ky) || byKeys.set(ky, []).get(ky)).push(ratio);
          const mb = miBucket(Number(r.odometer_mi) || 0);
          (byMi.get(mb) || byMi.set(mb, []).get(mb)).push(ratio);
          const fn = FUEL_NAME[fx] || "unknown";
          (byFuel.get(fn) || byFuel.set(fn, []).get(fn)).push(ratio);
        }
        const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
        const stat = a => ({n:a.length, medianRatio:Math.round(med(a) * 1000) / 1000});
        for(const [k, a] of byCoef) out.coefBuckets[k] = stat(a);
        for(const [k, a] of byAirbag) out.airbags[k] = stat(a);
        for(const [k, a] of byKeys) out.keys[k] = stat(a);
        for(const [k, a] of byMi) out.mileage[k] = stat(a);
        for(const [k, a] of byFuel) out.fuel[k] = stat(a);
      }catch(e){ out.error = String(e.message || e).slice(0, 160); }
      sendJson(response, 200, out, {"cache-control":"no-store"});
      return;
    }
    if(action === "compstest"){
      const makeId = String(query.get("manufacturer_id") || "").replace(/[^0-9]/g, "");
      const modelId = String(query.get("model_id") || "").replace(/[^0-9]/g, "");
      const rows = (makeId && modelId) ? await fetchSoldCompsFromDb(makeId, modelId, {withAcv:true}) : null;
      if(!rows){ sendJson(response, 200, {ok:false, reason:"no db rows"}); return; }
      const genCache = new Map();
      // Проверка ТАБЛИЦЫ Федора на тех же продажах (только агрегаты — цифры таблицы наружу не уходят).
      const guideRows = await priceGuide.loadGuide();
      const mkName = String(query.get("make_name") || ""), mdName = String(query.get("model_name") || "");
      const FUEL_TXT = {1:"Diesel", 2:"Electric", 3:"Hybrid", 4:"Gasoline", 5:"Plug-in"};   // индекс fuel_x (см. effFuel), не старый fuel_id!
      // Фильтр по топливу для целевой проверки гибридов/электро/plug-in (27.09.2026): ?fuel=hybrid|phev|electric|gasoline|diesel,
      // сравнивается с effFuel(r) — VIN-пересчёт (fuel_x) приоритетнее сырого fuel_id фида.
      const fuelFilterId = fuelTextToId(String(query.get("fuel") || ""));
      const tErrs = [], tRatio = [], tIn20 = [], tByYear = {}, tLow = [], tHigh = [];
      const tbErrs = [], tbIn20 = []; let tbNoAcv = 0;   // таблица + ACV этого лота (GUIDE_ACV_WEIGHT)
      const errs = [], inBand = [], widths = [], gErrs = [], gIn = [], gRatio = [], gIn10 = [], gIn15 = [], gIn20 = []; let nulls = 0;
      // ACV-оценка (?action=acvcalib калибровка) и «как в проде» смесь comps+ACV — те же метрики, что у formula/comps.
      const aErrs = [], aIn = [], aIn20 = [], bErrs = [], bIn = []; let aNoAcv = 0;
      // 04.12.2026: какой вариант калибровки по архиву (calibrateToArchive) точнее — сравнение на тех же leave-one-out продажах.
      // База = «таблица+ACV» (как в проде), если нет строки таблицы — ACV-оценка; вариант применяется к ней.
      const CAL_VARIANTS = {cur:CAL_DEFAULT, old:{w:[0.9, 0.85, 0.65], tol:[0.2, 0.35]}, mid:{w:[0.5, 0.45, 0.3], tol:[0.3, 0.45]}, soft:{w:[0.35, 0.3, 0.2], tol:[0.4, 0.5]}, guard:{w:[0, 0, 0], tol:[0.4, 0.5]}};
      const calErr = {base:[]}; for(const k of Object.keys(CAL_VARIANTS)) calErr[k] = [];
      const sample = rows.filter(r => !r.heavy && r.year >= 2012 && (!fuelFilterId || effFuel(r) === fuelFilterId)).slice(0, 400);
      for(const r of sample){
        if(!genCache.has(r.year)) genCache.set(r.year, await resolveGenRange(modelId, r.year, ""));
        const g = genCache.get(r.year);
        const rest = rows.filter(x => x !== r);
        // Коэффициент состояния ИСКЛЮЧЁННОГО лота — один раз, дальше переиспользуем (та же величина,
        // что уходит в computeComps как meta.coef для довеса пула по состоянию, см. 28.09.2026 выше).
        const rParts = String(r.dmg || "").split(/\s+\/\s+/);
        const rCoef = priceGuide.conditionCoef({dmg:rParts[0], dmg2:rParts[1] || "", run:r.run, doc:r.doc});
        const st = computeComps(rest, {modelId:Number(modelId) || 0, year:r.year, odometer:r.odometer_mi, fuelId:effFuel(r), genId:"", genFrom:g.genFrom, genTo:g.genTo, run:r.run, cq:r.run ? "good" : "poor", coef:rCoef});
        if(!st || !st.median){ nulls++; continue; }
        errs.push(Math.abs(st.median - r.final_bid) / r.final_bid);
        if(mkName && guideRows.length){
          const row = priceGuide.matchGuide(guideRows, {make:mkName, model:mdName, title:r.title, gen:((tableGens(modelId) || []).find(x => x.from === g.genFrom) || {}).name || "", year:r.year, fuel:FUEL_TXT[effFuel(r)] || ""});
          if(row){
            const cf = rCoef;
            // Таблица Федора рассчитана на пробег до 100 тыс. миль — считаем отдельно «как в таблице» и «пробежные».
            const lowMi = r.odometer_mi > 0 && r.odometer_mi < 100000;
            (lowMi ? tLow : tHigh).push(r.final_bid / priceGuide.guideBand(row.base_price * priceGuide.mileageFactor(r.odometer_mi), row.k, cf).mid);
            const tb = priceGuide.guideBand(row.base_price, row.k, cf);
            const rel = Math.abs(r.final_bid - tb.mid) / r.final_bid;
            tErrs.push(rel); tRatio.push(r.final_bid / tb.mid);
            (tByYear[r.auction || "?"] = tByYear[r.auction || "?"] || []).push(r.final_bid / tb.mid); tIn20.push(Math.abs(r.final_bid - tb.mid) / tb.mid <= .2 ? 1 : 0);
            if(r.acv > 500){
              const ab = priceGuide.estimateFromAcv(r.acv, cf, r.odometer_mi, {airbags:r.airbags, keys:r.keys, fuel:effFuel(r)});
              if(ab){
                const w = guideAcvWeight(tb.mid, ab.mid, effFuel(r));
                const bMid = tb.mid * (1 - w) + ab.mid * w;
                tbErrs.push(Math.abs(bMid - r.final_bid) / r.final_bid);
                tbIn20.push(Math.abs(r.final_bid - bMid) / bMid <= .2 ? 1 : 0);
              }
            }else tbNoAcv++;
          }
        }
        // --- симуляция калибровки: база (таблица+ACV или только ACV) → calibrateToArchive с разными параметрами ---
        {
          let baseMid = null;
          if(r.acv > 500){
            const ab0 = priceGuide.estimateFromAcv(r.acv, rCoef, r.odometer_mi, {airbags:r.airbags, keys:r.keys, fuel:effFuel(r)});
            if(ab0){
              baseMid = ab0.mid;
              if(mkName && guideRows.length){
                const row0 = priceGuide.matchGuide(guideRows, {make:mkName, model:mdName, title:r.title, gen:((tableGens(modelId) || []).find(x => x.from === g.genFrom) || {}).name || "", year:r.year, fuel:FUEL_TXT[effFuel(r)] || ""});
                if(row0){ const tb0 = priceGuide.guideBand(row0.base_price * priceGuide.mileageFactor(r.odometer_mi), row0.k, rCoef); const w0 = guideAcvWeight(tb0.mid, ab0.mid, effFuel(r)); baseMid = tb0.mid * (1 - w0) + ab0.mid * w0; }
              }
            }
          }
          if(baseMid > 0){
            const e = v => Math.abs(v - r.final_bid) / r.final_bid;
            calErr.base.push(e(baseMid));
            const band0 = {lo:baseMid * 0.9, mid:baseMid, hi:baseMid * 1.15};
            for(const [k, P] of Object.entries(CAL_VARIANTS)){ const c0 = calibrateToArchive(band0, st, P); calErr[k].push(e(c0 ? c0.mid : baseMid)); }
          }
        }
        const gb = dataGuideBase(rest, g, effFuel(r), r.year);
        if(gb){
          const cf = rCoef;
          const b = priceGuide.guideBand(gb, DATA_GUIDE_K, cf);
          gErrs.push(Math.abs(b.mid - r.final_bid) / r.final_bid);
          gIn.push(r.final_bid >= b.lo && r.final_bid <= b.hi ? 1 : 0);
          const rel = Math.abs(r.final_bid - b.mid) / b.mid; gIn10.push(rel <= .10 ? 1 : 0); gIn15.push(rel <= .15 ? 1 : 0); gIn20.push(rel <= .20 ? 1 : 0);
          gRatio.push(r.final_bid / (gb * cf));
        }
        if(r.acv > 500){
          const cf = rCoef;
          const ab = priceGuide.estimateFromAcv(r.acv, cf, r.odometer_mi, {airbags:r.airbags, keys:r.keys, fuel:effFuel(r)});
          if(ab){
            aErrs.push(Math.abs(ab.mid - r.final_bid) / r.final_bid);
            aIn.push(r.final_bid >= ab.lo && r.final_bid <= ab.hi ? 1 : 0);
            aIn20.push(Math.abs(r.final_bid - ab.mid) / ab.mid <= .2 ? 1 : 0);
            // как в проде: comps побеждает при ≥20 похожих, ниже — доля ACV растёт
            const w = st.count >= 20 ? 0.25 : st.count >= 12 ? 0.4 : 0.45;
            const bMid = st.median * (1 - w) + ab.mid * w, bLo = st.p25 * (1 - w) + ab.lo * w, bHi = st.p75 * (1 - w) + ab.hi * w;
            bErrs.push(Math.abs(bMid - r.final_bid) / r.final_bid);
            bIn.push(r.final_bid >= bLo && r.final_bid <= bHi ? 1 : 0);
          }
        }else aNoAcv++;
        inBand.push(r.final_bid >= st.p25 && r.final_bid <= st.p75 ? 1 : 0);
        widths.push((st.p75 - st.p25) / Math.max(1, st.median));
      }
      const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
      const pct = (a, f) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) * f)] : null; };
      sendJson(response, 200, {ok:true, pool:rows.length, tested:errs.length, noEstimate:nulls,
        medianAbsErrPct:errs.length ? Math.round(med(errs) * 100) : null,
        p80AbsErrPct:errs.length ? Math.round(pct(errs, .8) * 100) : null,
        within25pct:errs.length ? Math.round(errs.filter(e => e <= .25).length / errs.length * 100) : null,
        actualInsideBandPct:inBand.length ? Math.round(inBand.reduce((x, y) => x + y, 0) / inBand.length * 100) : null,
        medianBandWidthPct:widths.length ? Math.round(med(widths) * 100) : null,
        tableBlend:{tested:tbErrs.length, noAcv:tbNoAcv, weight:GUIDE_ACV_WEIGHT,
          medianAbsErrPct:tbErrs.length ? Math.round(med(tbErrs) * 100) : null,
          within25pct:tbErrs.length ? Math.round(tbErrs.filter(e => e <= .25).length / tbErrs.length * 100) : null,
          inside20:tbIn20.length ? Math.round(tbIn20.reduce((x, y) => x + y, 0) / tbIn20.length * 100) : null},
        table:{tested:tErrs.length, medianAbsErrPct:tErrs.length ? Math.round(med(tErrs) * 100) : null,
          within25pct:tErrs.length ? Math.round(tErrs.filter(e => e <= .25).length / tErrs.length * 100) : null,
          inside20:tIn20.length ? Math.round(tIn20.reduce((x, y) => x + y, 0) / tIn20.length * 100) : null,
          actualToGuideRatio:tRatio.length ? Math.round(med(tRatio) * 100) / 100 : null,
          under100k:{n:tLow.length, ratio:tLow.length ? Math.round(med(tLow) * 100) / 100 : null, within25pct:tLow.length ? Math.round(tLow.filter(x => Math.abs(x - 1) <= .25).length / tLow.length * 100) : null},
          over100k:{n:tHigh.length, ratio:tHigh.length ? Math.round(med(tHigh) * 100) / 100 : null},
          ratioByAuction:Object.fromEntries(Object.entries(tByYear).map(([k, v]) => [k, {n:v.length, ratio:Math.round(med(v) * 100) / 100}]))},
        acv:{tested:aErrs.length, noAcv:aNoAcv, medianAbsErrPct:aErrs.length ? Math.round(med(aErrs) * 100) : null,
          within25pct:aErrs.length ? Math.round(aErrs.filter(e => e <= .25).length / aErrs.length * 100) : null,
          insideBandPct:aIn.length ? Math.round(aIn.reduce((x, y) => x + y, 0) / aIn.length * 100) : null,
          inside20:aIn20.length ? Math.round(aIn20.reduce((x, y) => x + y, 0) / aIn20.length * 100) : null},
        blend:{tested:bErrs.length, medianAbsErrPct:bErrs.length ? Math.round(med(bErrs) * 100) : null,
          within25pct:bErrs.length ? Math.round(bErrs.filter(e => e <= .25).length / bErrs.length * 100) : null,
          insideBandPct:bIn.length ? Math.round(bIn.reduce((x, y) => x + y, 0) / bIn.length * 100) : null},
        calib:Object.fromEntries(Object.entries(calErr).map(([k, a]) => [k, {n:a.length, medianAbsErrPct:a.length ? Math.round(med(a) * 100) : null, within25pct:a.length ? Math.round(a.filter(x => x <= .25).length / a.length * 100) : null, p80AbsErrPct:a.length ? Math.round(pct(a, .8) * 100) : null}])),
        formula:{tested:gErrs.length, medianAbsErrPct:gErrs.length ? Math.round(med(gErrs) * 100) : null,
          within25pct:gErrs.length ? Math.round(gErrs.filter(e => e <= .25).length / gErrs.length * 100) : null,
          insideBandPct:gIn.length ? Math.round(gIn.reduce((x, y) => x + y, 0) / gIn.length * 100) : null,
          impliedK:gRatio.length ? Math.round(med(gRatio) * 100) / 100 : null,
          inside10:gIn10.length ? Math.round(gIn10.reduce((x, y) => x + y, 0) / gIn10.length * 100) : null,
          inside15:gIn15.length ? Math.round(gIn15.reduce((x, y) => x + y, 0) / gIn15.length * 100) : null,
          inside20:gIn20.length ? Math.round(gIn20.reduce((x, y) => x + y, 0) / gIn20.length * 100) : null}}, {"cache-control":"no-store"});
      return;
    }

    // Отчёт по самодиагностике «Ориентира ставки» (27.09.2026, таблица guide_miss из logGuideMiss выше):
    // где реальная ставка/резерв/прошлый раунд систематически выше вилки — по маркам/моделям и по штату,
    // чтобы точечно смотреть, что править в server/price-guide.js. Числа — только уже публичные band_lo/hi,
    // ничего из закрытой таблицы Федора. ?limit (по умолчанию 200, до 1000), ?make_id, ?model_id, ?state, ?order=delta.
    if(action === "missdiag"){
      try{
        const params = {order:"seen_at.desc", limit:String(Math.min(1000, Math.max(1, Number(query.get("limit")) || 200)))};
        const makeIdF = String(query.get("make_id") || "").replace(/[^0-9]/g, "");
        const modelIdF = String(query.get("model_id") || "").replace(/[^0-9]/g, "");
        if(makeIdF) params.make_id = `eq.${makeIdF}`;
        if(modelIdF) params.model_id = `eq.${modelIdF}`;
        if(query.get("state")) params.state_code = `eq.${String(query.get("state")).toUpperCase().slice(0, 10)}`;
        if(String(query.get("order") || "") === "delta") params.order = "delta_pct.desc.nullslast";
        const rows = await supabase.list("guide_miss", params);
        const byModel = {}, byState = {};
        for(const r of rows){
          const mk = `${r.make || "?"} ${r.model || "?"}`;
          if(!byModel[mk]) byModel[mk] = {make:r.make, model:r.model, make_id:r.make_id, model_id:r.model_id, count:0, deltas:[]};
          byModel[mk].count++;
          if(Number.isFinite(r.delta_pct)) byModel[mk].deltas.push(r.delta_pct);
          const sc = r.state_code || "?";
          if(!byState[sc]) byState[sc] = {state:sc, count:0};
          byState[sc].count++;
        }
        const avg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
        const byModelList = Object.values(byModel).map(g => ({make:g.make, model:g.model, make_id:g.make_id, model_id:g.model_id, count:g.count, avgDeltaPct:avg(g.deltas)}))
          .sort((a, b) => b.count - a.count);
        const byStateList = Object.values(byState).sort((a, b) => b.count - a.count);
        sendJson(response, 200, {ok:true, total:rows.length, byModel:byModelList, byState:byStateList, rows}, {"cache-control":"no-store"});
      }catch(e){ sendJson(response, 200, {ok:false, error:String(e.message || e).slice(0, 200)}); }
      return;
    }

    if(action === "comps"){
      // Оценка по реальным проданным лотам с учётом топлива, года и пробега (общая логика — computeCompsForQ,
      // делится с action=compsbatch ниже).
      const comps = await computeCompsForQ(query);
      const payload = comps ? {ok:true, comps} : {ok:false};
      setCached(key, payload);
      sendJson(response, 200, payload, COMPS_EDGE_CACHE);
      return;
    }

    if(action === "statistics"){
      // 27.11.2026: агрегат считается из нашей базы проданных (api_lots), провайдер не трогаем.
      const mk = String(query.get("manufacturer_id") || "").replace(/[^0-9]/g, "");
      const md = String(query.get("model_id") || "").replace(/[^0-9]/g, "");
      if(!mk || !md){ sendJson(response, 200, {ok:true, stats:[]}, STATS_EDGE_CACHE); return; }
      let rows = await fetchStatsRows(mk, md);
      const yr = Number(String(query.get("year") || "").replace(/[^0-9]/g, "")) || 0;
      if(yr) rows = rows.filter(x => x.year === yr);
      const payload = {ok:true, stats:rows, src:"db"};
      setCached(key, payload);
      sendJson(response, 200, payload, STATS_EDGE_CACHE);
      return;
    }

    if(action === "showcase"){
      // Витрина лотов на главной: ГИБРИД/PHEV/ЭЛЕКТРО/BMW, 2020+, только «на ходу»
      // (run_and_drives), ВПЕРВЫЕ на аукционе (в истории нет прошлых продаж) и без
      // «котлет» (без тяжёлых/утильных повреждений). Проверка «впервые» требует
      // истории лота (её нет в списке/БД — только в detail), поэтому добираем
      // detail по кандидатам. Дорого на каждый показ → считаем РАЗ в 30 минут и
      // отдаём с edge-кэшем: одна пересборка на всех посетителей.
      const SHOWCASE_EDGE = {"cache-control":"public, s-maxage=900, stale-while-revalidate=86400"};
      const shim = obj => ({ get: k => (obj[k] != null ? String(obj[k]) : null) });
      // «Без котлет» — витрина: ТОЛЬКО косметика. Каждая зона повреждения должна
      // быть «Minor Dent/Scratches», «None» или «Damage History» (без видимых
      // повреждений). Normal Wear, Hail, Mechanical, любые зоны кузова (морда/зад/
      // бок), структурное, огонь/вода — исключаем.
      const COSMETIC = /^(minor dent\/scratches|minor dents?\/scratches|minor dent|scratches|none|damage history)$/i;
      const cosmeticOnly = it => {
        const zones = (String(it.damage || "") + " / " + String(it.secondaryDamage || ""))
          .split("/").map(x => x.trim()).filter(Boolean);
        return zones.length > 0 && zones.every(z => COSMETIC.test(z));
      };
      const NOT_CAR = /bike|motorcycle|moped|scooter|atv|quad|snowmobile|watercraft|jet ?ski|trailer/i;
      // 24.12.2026: лоты с прошедшей датой торгов («15 окт», «25 нояб» в «активных») на витрину не берём — это зависшие записи, не свежие лоты
      const notStale = it => { const t = Date.parse(it && it.auctionDate || ""); return !Number.isFinite(t) || t >= Date.now() - 30 * 60e3; };
      const cheapOk = it => it && it.image && Number(it.year) >= 2020 && notStale(it)
        && String(it.condition || "").toLowerCase() === "run_and_drives"
        && cosmeticOnly(it)
        && repairOk(it)
        && !NOT_CAR.test(String(it.body || "") + " " + String(it.vehicleType || ""));
      // Ранжируем по МИНИМАЛЬНОМУ РЕМОНТУ: отношение оценки ремонта к оценочной
      // стоимости авто (repairCost / estimatedRetailValue) — чем меньше, тем выше.
      // Без оценки ремонта — в конец. Затем новее и с меньшим пробегом.
      // estimatedRetailValue в фиде часто «1» (заглушка) — считаем оценку валидной
      // только при > $1000. Ремонт > 25% от оценки — не «минимум ремонта», исключаем.
      const REPAIR_MAX = 0.25;
      const repairRatio = it => {
        const rc = Number(it.repairCost) || 0, v = Number(it.estimatedRetailValue) || 0;
        return rc > 0 && v > 1000 ? rc / v : null;   // null = оценки нет
      };
      const repairOk = it => { const r = repairRatio(it); return r == null || r <= REPAIR_MAX; };
      const score = it => { const r = repairRatio(it); return (r == null ? 9 : r) * 1e6 - Number(it.year) * 1e3 + Math.min(Number(it.odometer) || 0, 300000) / 100; };
      const dbg = query.get("debug") ? {} : null;
      try{
        // Топливо — числовыми id (как в каталоге): 3 = гибрид, 2 = электро, 4 = бензин.
        // Отдельного PHEV-id нет (feed кладёт plug-in в гибрид/электро). BMW — по
        // марке (любое топливо). Сырые слова API не фильтрует → берём id.
        // 28.09.2026 (Федор: «должно быть несколько лотов, меняются при обновлении») — раньше
        // без бензина и с жёстким отсечением перекупа (см. ниже) на витрине часто оставалась 1 машина.
        const bases = [{fuel:"3"}, {fuel:"2"}, {fuel:"4"}, {make:"16"}];
        const rawLists = await Promise.all(bases.map(b =>
          // 24.12.2026: кандидатов берём из БД с «Clean Select» (smart=1 — без помеченных перекупов resale 1/2): на живом фиде 21 из 22 кандидатов оказывались перекупами и витрина пустела.
          // При сбое БД — прежний путь через живой фид.
          searchFromDb(new URLSearchParams({ ...b, tab:"soon", yearFrom:"2020", condition:"0", smart:"1", noBan:"1", country:"us", vehicleType:"1", sort:"soon", per_page:"150", auction:"all" }))
            .then(r => { if(r && Array.isArray(r.items) && r.items.length) { if(dbg) dbg.src = (dbg.src || "") + "db "; return r; } if(dbg) dbg.src = (dbg.src || "") + "feed "; return fetchSearch(shim({ ...b, yearFrom:"2020", per_page:"150", auction:"all" })); })
            .catch(() => { if(dbg) dbg.src = (dbg.src || "") + "feed(err) "; return fetchSearch(shim({ ...b, yearFrom:"2020", per_page:"150", auction:"all" })); }).then(r => { if(dbg) (dbg.shape = dbg.shape || []).push(r && r.items ? (Array.isArray(r.items) ? "arr" + r.items.length : typeof r.items) : Object.keys(r || {}).join(",")); return Array.isArray(r && r.items) ? r.items : []; }).catch(e => { if(dbg) (dbg.shape = dbg.shape || []).push("ERR " + String(e && e.message || e).slice(0, 80)); return []; })
        ));
        if(dbg) dbg.raw = rawLists.map(l => l.length);
        const lists = rawLists.map(l => l.filter(cheapOk).sort((a, b) => score(a) - score(b)));
        if(dbg) dbg.afterCheapOk = lists.map(l => l.length);
        // Round-robin: перемешиваем гибрид/PHEV/электро/BMW, чтобы витрина не
        // забивалась одной маркой; дедуп по id.
        const seen = new Set(), cand = [];
        for(let i = 0; i < 150; i++){
          for(const l of lists){ const it = l[i]; if(it && !seen.has(it.id)){ seen.add(it.id); cand.push(it); } }
        }
        if(dbg) dbg.candTotal = cand.length;
        // «Впервые на аукционе»: сегмент почти весь перевыставлен, поэтому строго
        // «ни разу не был» — редкость. Ставим truly-first-time (нет прошлых торгов)
        // вперёд, затем «ни разу не проданными» (был выставлен, не купили).
        // Историю тянем волнами (detail) с бюджетом 48 на всех (раз в 30 мин).
        // ⚠️ 28.09.2026 (Федор): раньше уже ПРОДАВАВШИЕСЯ ранее (перекуп) жёстко выбрасывались —
        // на проверке 27.09 это отсекало 17 из 18 кандидатов, прошедших фильтр по состоянию,
        // и витрина часто схлопывалась до 1 машины. Теперь перекуп — ТРЕТИЙ, запасной уровень
        // (используется, только если свежих не хватает до 24), а не жёсткое исключение.
        const classify = ph => {
          let sold = false, past = false;
          for(const h of (ph || [])){
            const st = String(h && h.status || "").toLowerCase();
            if(st === "not_sold"){ past = true; }
            else if(/sold/.test(st)){ sold = true; past = true; }
          }
          return { sold, first: !past };
        };
        const firstTier = [], secondTier = [], thirdTier = [];
        let detailChecked = 0, detailFailed = 0, soldOut = 0;
        // Собираем ПУЛ до 24: клиент показывает случайные 8 на каждом заходе —
        // витрина меняется, а не висит одним набором. Бюджет detail — 72 на всех.
        for(let i = 0; i < cand.length && i < 72 && (firstTier.length + secondTier.length + thirdTier.length) < 24; i += 12){
          const wave = await Promise.all(cand.slice(i, i + 12).map(it =>
            fetchDetail(shim({ auction: it.auction, lot: it.lot }))
              .then(d => attachVinHistory(d))                 // история ПО VIN, не по номеру лота
              .then(d => ({ it, c: classify(d.priceHistory), resale: resaleLevel(d, it.lot, it.auctionDate || d.auctionDate) }))
              .catch(() => null)
          ));
          for(const r of wave){
            detailChecked++;
            if(!r){ detailFailed++; continue; }
            // 24.12.2026 (Федор: «я просил, чтобы тут не были перекупские машины»): перекуп (уже продавалась / менялся номер лота у не-страховой) — НЕ показываем вообще,
            // запасной пул из них убран (28.09 он был добавлен против схлопывания витрины, но показывал именно перекупов).
            if(r.c.sold || r.resale > 0){ soldOut++; continue; }
            (r.c.first ? firstTier : secondTier).push(r.it);
          }
        }
        if(dbg){ dbg.detailChecked = detailChecked; dbg.detailFailed = detailFailed; dbg.soldOut = soldOut; dbg.firstTier = firstTier.length; dbg.secondTier = secondTier.length; dbg.thirdTier = thirdTier.length; }
        // Итоговый пул: свежие (firstTier+secondTier) впереди, перекуп — только чтобы добрать до 24,
        // если свежих не хватает. Внутри каждой группы — по минимальному ремонту/году/пробегу.
        const bySc = arr => arr.sort((a, b) => score(a) - score(b));
        const items = bySc(firstTier.concat(secondTier)).slice(0, 24);
        const payload = dbg ? {ok:true, items, dbg} : {ok:true, items};
        setCached(key, payload, 15 * 60 * 1000);
        // 26.11.2026 (экономия лимита: витрина стоила ~740 вызовов/ч — каждый холодный экземпляр пересобирал её сам): общий кэш в базе на час
        if(!dbg && items.length) setDbCache(key, payload, "showcase").catch(() => {});
        sendJson(response, 200, payload, dbg ? {"cache-control":"no-store"} : SHOWCASE_EDGE);
      }catch(e){
        sendJson(response, 200, {ok:true, items:[], dbgErr: dbg ? String(e && e.message || e).slice(0,200) : undefined}, {"cache-control":"no-store"});
      }
      return;
    }

    if(action === "search"){
      // Топливо словом (старые/ручные ссылки: fuel=hybrid) → числовой id, как
      // шлёт UI. Иначе строка не проходит DB-фильтр (только числа) и запрос
      // валится на live-фоллбэк с ошибкой.
      normalizeFuelParam(query);
      // Локальная база (DreamBid-модель) — честная сортировка/фильтры по всему
      // каталогу; live-запрос к API остаётся фоллбеком, пока база не готова.
      // forceLive=1 (только админ): пропускает searchFromDb и идёт прямо в fetchSearch (live-фолбэк) —
      // диагностика 02.10.2026, чтобы живьём проверять фиксы buildSearchParams без необходимости
      // реально ронять базу. Публично не доступен — лишний живой запрос к auctionsapi.com дороже обычного.
      const forceLive = query.get("forceLive") === "1" && (() => { try{ return require("../server/auth").isAuthenticated(request); }catch(_){ return false; } })();
      let result = null;
      let dbErr = null;
      if(!forceLive){
        try{ result = await searchFromDbShared(key, query); }catch(e){ dbErr = String(e && e.message || e).slice(0, 200); result = null; }
      }
      if(!result){
        // «Выгодные» есть только в нашей базе (оценку считает крон) — платный живой поиск тут не поможет
        if(query.get("deal") === "1" || query.get("dealType") || query.get("dealSinceFrom")){
          sendJson(response, 503, {ok:false, error:"catalog busy, retry", _dbErr:dbErr || undefined}, {"cache-control":"no-store", "retry-after":"5"});
          return;
        }
        // 27.11.2026 (лимит auctionsapi: `search → cars` 49,5 тыс. запросов за 3 ч): когда база не ответила (таймаут/сбой), каждый запрос каталога
        // шёл в провайдера. Теперь живой запасной вариант — только при низкой нагрузке на лимит и не чаще 20 раз в минуту на инстанс;
        // иначе честный 503 (клиент покажет «повторить»), а не сотни платных запросов.
        // 26.11.2026: таймаут/ошибка ОДНОГО запроса к базе (dbErr при живой базе) — не повод платить за /cars: база просто занята (догоняющий синк),
        // повтор клиента через пару секунд обычно проходит. В платный фолбэк идём, только когда базы действительно нет (sbUp() false / lotsDbReady false → dbErr пуст).
        if(dbErr && sbUp()){
          const lg = searchLastGood.get(key);
          if(lg && Date.now() - lg.at < 3600e3){
            sendJson(response, 200, {...lg.payload, stale:true}, {"cache-control":"public, s-maxage=15, max-age=0"});
            return;
          }
          sendJson(response, 503, {ok:false, error:"catalog busy, retry", _dbErr:dbErr}, {"cache-control":"no-store", "retry-after":"3"});
          return;
        }
        const nowMin = Math.floor(Date.now() / 60000);
        if(searchLiveGate.min !== nowMin){ searchLiveGate.min = nowMin; searchLiveGate.n = 0; }
        if(apiLoadLevel() >= 1 || ++searchLiveGate.n > 8){
          const lg2 = searchLastGood.get(key);
          if(lg2 && Date.now() - lg2.at < 3600e3){ sendJson(response, 200, {...lg2.payload, stale:true}, {"cache-control":"public, s-maxage=15, max-age=0"}); return; }
          sendJson(response, 503, {ok:false, error:"catalog temporarily unavailable", _dbErr:dbErr || undefined}, {"cache-control":"no-store", "retry-after":"20"});
          return;
        }
        // Диагностика (26.11.2026): какие запросы каталога падают в платный /cars — последние образцы в alert_meta `live_search`, видны в apiusage.
        try{
          liveSearchSamples.push({at:new Date().toISOString(), q:String(request.url || "").replace(/^.*\?/, "").slice(0, 300), why:dbErr || (sbUp() ? "db returned null" : "db down")});
          if(liveSearchSamples.length > 25) liveSearchSamples.shift();
          if(Date.now() - liveSearchSaved > 30e3){
            liveSearchSaved = Date.now();
            syncSbFetch(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify([{k:"live_search", v:{samples:liveSearchSamples.slice(-25)}, updated_at:new Date().toISOString()}])}).catch(() => {});
          }
        }catch(_){}
        result = await fetchSearch(query);
        // Live-фолбэк без фильтров: total фида — ВСЕ домены (с Кореей, 782k) и «прыгает» относительно базы.
        // Берём последний известный счётчик вкладки из базы (кэш tabTotal), если он есть.
        const FILTER_FREE = new Set(["tab", "auction", "sort", "page", "per_page", "limit", "lang", "_", "fresh", "action"]);
        const tab0 = query.get("tab") || "all";
        if([...query.keys()].every(k => FILTER_FREE.has(k)) && ["all", "soon", "buy_now"].includes(tab0)){
          const tc = tabTotalCache.get(`${tab0}|${query.get("auction") || "all"}`);
          if(tc && tc.n > 0) result = {...result, total:tc.n};
          else if((query.get("auction") || "all") === "all"){
            // Базы нет и счётчика из неё нет: фид по площадкам отдельно (без Кореи), кэш 10 мин на инстанс.
            const lk = `live|${tab0}`; const lc = tabTotalCache.get(lk);
            let n = lc && Date.now() - lc.at < 10 * 60e3 ? lc.n : 0;
            if(!n){
              const [c, i] = await Promise.all(["copart", "iaai"].map(a => fetchSearch(new URLSearchParams({tab:tab0, auction:a, per_page:"1"})).catch(() => null)));
              n = ((c && c.total) || 0) + ((i && i.total) || 0);
              if(n > 0) tabTotalCache.set(lk, {n, at:Date.now()});
            }
            if(n > 0) result = {...result, total:n};
          }
        }
      }
      if(dbErr) console.error("searchFromDb fallback:", dbErr);
      const pastTab = (query.get("tab") === "sold" || query.get("tab") === "archived");
      const payload = {ok:true,...result,items:sortItems(result.items, query.get("sort") || "soon", {pastTab}), ...(dbErr ? {_dbErr:dbErr} : {}), ...(!result._source && !sbUp() ? {_dbDown:true} : {}), ...(query.get("debug") ? {_t:searchFromDb.t} : {})};
      // Fallback results cached briefly; real results cached 6h in Supabase.
      setCached(key, payload, result._fallback ? 90 * 1000 : 3 * 60 * 1000);
      if(!result._fallback && !dbErr && result._source === "db" && payload.items && payload.items.length) rememberSearch(key, payload);
      // 27.09.2026: api_cache для search вернули (см. комментарий у dbCacheActions) — но только для
      // настоящих DB-ответов (не live-фолбэк и не при dbErr), чтобы не законсервировать деградацию.
      sendJson(response, 200, payload);
      return;
    }

    sendJson(response, 404, {ok:false,error:"Unknown auctions action"});
  }catch(error){
    // Upstream failed (rate limit or outage): serve stale Supabase cache if we have it —
    // slightly old lots beat an empty catalog.
    // 26.11.2026 (Федор: VIN 2T36DRBV9TW028813 «вчера был, сегодня не находит»): лот лежит в НАШЕЙ базе, а живой /search-vin
    // упал (лимит провайдера/сбой/фид уже не знает VIN) — раньше страница писала «лот не найден». Теперь берём запись из базы.
    if(action === "vin"){
      try{
        const v = String(query.get("vin") || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
        if(isValidVin(v)){
          const r = await searchFromDb(new URLSearchParams({vin:v, tab:"all", per_page:"1"}));
          const lot = r && r.items && r.items[0];
          if(lot){
            await attachGenRange(lot).catch(() => {});
            sendJson(response, 200, {ok:true, lot, fromDb:true, stale:true}, {"cache-control":"public, s-maxage=30, max-age=0"});
            return;
          }
        }
      }catch(e){}
    }
    if(action === "search" || action === "detail" || action === "vin"){
      const stale = await getDbCacheStale(key);
      if(stale && stale.ok){
        setCached(key, stale, 120 * 1000);
        sendJson(response, 200, {...stale, stale:true});
        return;
      }
    }
    // 429 rate-limit: return 200 so Vercel CDN caches the response and stops hammering auctionsapi.com.
    // Other errors return their status so CDN doesn't cache them.
    if(error.status === 429){
      sendJson(response, 200, {ok:false, rateLimited:true, items:[], total:0,
        error:"Превышен лимит запросов к AuctionsAPI. Данные обновятся через несколько минут."});
      return;
    }
    sendJson(response, error.status || 502, {
      ok:false,
      error:error.status === 500
        ? "Не удалось загрузить реальные лоты AuctionsAPI. Проверьте AUCTIONS_API_KEY или попробуйте позже."
        : "Не удалось загрузить реальные лоты AuctionsAPI. Попробуйте позже.",
    });
  }
};
// Счётчик расхода: короткие вызовы (крон) замораживаются сразу после ответа — несброшенные корзины терялись
// (26.11.2026 счётчик показывал 39k при 112k у провайдера). Сбрасываем В КОНЦЕ каждого вызова, пока функция жива.
module.exports = async function handler(request, response){
  let act = "search";
  try{ act = new URL(request.url || "/", "http://x").searchParams.get("action") || "search"; }catch(_){}
  let who = "";
  try{ who = String(request.headers["x-forwarded-for"] || "").split(",")[0].trim().slice(0, 45) + " | " + String(request.headers["user-agent"] || "—").slice(0, 70); }catch(_){}
  return callCtx.run({action:act, cls:clientClass(request), who}, async () => {
    try{
      await Promise.race([apiLoadRefresh(), new Promise(r => setTimeout(r, 1200))]);
      if(act !== "vinhide"){
        const hid = await Promise.race([require("../server/vin-hidden").load(syncSbFetch), new Promise(r => setTimeout(() => r(null), 800))]);
        if(hid && hid.size) require("../server/vin-hidden").guardResponse(response, hid);
      }
      return await handlerInner(request, response);
    }
    finally{ whoFlush(); await usageFlush(true).catch(() => {}); }
  });
};
// Для юнит-тестов (test/comps.test.js, test/attach-vin-history.test.js) — сам модуль экспортирует только
// handler (Vercel зовёт его как функцию), computeComps/attachVinHistory довешены свойствами отдельно,
// вызов handler(req,res) это не задевает.
module.exports.computeComps = computeComps;
module.exports.calibrateToArchive = calibrateToArchive;
module.exports.attachVinHistory = attachVinHistory;
module.exports.shiftYmd = shiftYmd;
module.exports.buildSearchParams = buildSearchParams;
module.exports.titleMakeMismatch = titleMakeMismatch;
module.exports.normalizeLot = normalizeLot;
module.exports.demoteRelistedCopies = demoteRelistedCopies;
module.exports.preserveSoldCopies = preserveSoldCopies;
module.exports.syncRowFromItem = syncRowFromItem;
module.exports.keepArchivedRow = keepArchivedRow;
module.exports.orderLots = orderLots;
module.exports.sanitizeStoredLot = sanitizeStoredLot;
module.exports.laneSaleDate = laneSaleDate;
module.exports.inferLaneDate = inferLaneDate;
module.exports.archRangeTotal = archRangeTotal;
module.exports.__setCountSnap = s => { countSnap = s; };
