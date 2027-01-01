// Telegram-бот учёта машин. Токен — env CRM_BOT_TOKEN (отдельный бот из @BotFather).
// POST — вебхук Telegram (проверяется секретом); GET ?cron=1 — проверка прибытий и утренняя сводка;
// GET/POST ?admin=1 — статус и подключение из админки. Доступ к боту только по ссылке из админки.
const {sendJson, methodNotAllowed, readBody, getQuery} = require("../server/http");
const {requireAdmin, isAuthenticated} = require("../server/auth");
const {selfOrigin} = require("../server/origin");
const supabase = require("../server/supabase");
const {allCars} = require("../server/ledger-db");
const {today} = require("../server/ledger");
const pay = require("../admin/ledger-pay");
const bot = require("../server/crm-bot");

const SITE = "https://apexauto.md";
const token = () => String(process.env.CRM_BOT_TOKEN || "").trim();

async function tg(method, body){
  const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(8000)});
  return r.json();
}
const send = (chat, text) => tg("sendMessage", {chat_id: chat, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true,
  reply_markup: {keyboard: bot.MENU.map(row => row.map(t => ({text: t}))), resize_keyboard: true, is_persistent: true}});

const metaGet = async k => ((await supabase.rest(`/alert_meta?k=eq.${encodeURIComponent(k)}&select=v&limit=1`)) || [])[0]?.v || null;
const metaSet = (k, v) => supabase.rest(`/alert_meta?on_conflict=k`, {method: "POST", headers: {prefer: "resolution=merge-duplicates,return=minimal"}, body: JSON.stringify({k, v, updated_at: new Date().toISOString()})});
const chatIds = async () => (await metaGet("crm:chats"))?.ids || [];
const patchCar = (id, body) => supabase.update("car_ledger", id, body);
const getJson = async url => { try{ const r = await fetch(url, {signal: AbortSignal.timeout(9000)}); return r.ok ? await r.json() : null; }catch(_){ return null; } };

async function webhook(request, response){
  if(request.headers["x-telegram-bot-api-secret-token"] !== bot.secret(token(), "hook")){ sendJson(response, 401, {ok: false}); return; }
  const msg = (await readBody(request))?.message;
  if(msg?.chat?.type === "private" && msg.text){
    const chat = msg.chat.id, ids = await chatIds();
    if(msg.text.trim() === "/start " + bot.secret(token(), "bind")){
      if(!ids.includes(chat)) await metaSet("crm:chats", {ids: [...ids, chat].slice(-5)});
      await send(chat, "✅ Готово. Сюда будут приходить уведомления по машинам и оплатам.\n\n" + bot.HELP);
    }else if(!ids.includes(chat)){
      await tg("sendMessage", {chat_id: chat, text: "Это закрытый бот."});
    }else{
      await send(chat, bot.reply(msg.text, await allCars(), today()));
    }
  }
  sendJson(response, 200, {ok: true});
}

// По несколько машин за запуск: дата прибытия из трекера, потом уведомления
async function cron(response){
  const out = {checked: 0, alerts: 0, summary: false};
  const chats = token() ? await chatIds() : [];
  if(!chats.length){ sendJson(response, 200, {ok: true, skipped: "бот не подключён"}); return; }
  const rows = await allCars(), day = today(), now = Date.now();
  const queue = rows.filter(r => bot.open(r) && String(r.vin || "").length === 17 && pay.due(r, "ship") > 0 && !(now - Date.parse(r.eta_checked_at) < 12 * 3600e3))
    .sort((a, b) => String(a.eta_checked_at || "").localeCompare(String(b.eta_checked_at || ""))).slice(0, 6);
  for(const r of queue){
    const eta = bot.etaFrom(await getJson(`${SITE}/api/w8-tracking?vin=${encodeURIComponent(r.vin)}`));
    const patch = {eta_checked_at: new Date().toISOString(), ...(eta ? {eta_port: eta} : {})};
    await patchCar(r.id, patch);
    Object.assign(r, patch);
    out.checked++;
  }
  const due = rows.filter(r => bot.needsArrivalAlert(r, day)).slice(0, 8);
  const usdMdl = due.length ? Number((await getJson(`${SITE}/api/content?rates=1`))?.usdMdl) || 0 : 0;
  for(const r of due){
    let sent = false;
    for(const chat of chats) for(const text of bot.arrivalTexts(r, usdMdl)) sent = (await send(chat, text)).ok || sent;
    if(sent){ await patchCar(r.id, {arr_notified: r.eta_port}); out.alerts++; }
  }
  // сводка раз в день, с 9 до 12 по Кишинёву
  const hour = Number(new Intl.DateTimeFormat("en-GB", {timeZone: "Europe/Chisinau", hour: "2-digit", hourCycle: "h23"}).format(new Date()));
  if(hour >= 9 && hour < 12 && (await metaGet("crm:day"))?.day !== day){
    for(const chat of chats) out.summary = (await send(chat, bot.summaryText(rows, day))).ok || out.summary;
    if(out.summary) await metaSet("crm:day", {day});
  }
  sendJson(response, 200, {ok: true, ...out});
}

async function admin(request, response){
  if(!requireAdmin(request, response)) return;
  if(!token()){ sendJson(response, 200, {ok: true, configured: false}); return; }
  if(request.method === "POST"){
    const body = await readBody(request);
    if(body.action === "unbind") await metaSet("crm:chats", {ids: []});
    const set = await tg("setWebhook", {url: selfOrigin(request) + "/api/crm-bot", secret_token: bot.secret(token(), "hook"), allowed_updates: ["message"]});
    if(!set.ok){ sendJson(response, 502, {ok: false, error: "Telegram: " + (set.description || "не удалось подключить")}); return; }
  }
  const me = await tg("getMe");
  if(!me.ok){ sendJson(response, 502, {ok: false, error: "Токен бота не принят Telegram"}); return; }
  sendJson(response, 200, {ok: true, configured: true, username: me.result.username, chats: (await chatIds()).length,
    link: `https://t.me/${me.result.username}?start=${bot.secret(token(), "bind")}`});
}

module.exports = async function handler(request, response){
  const query = getQuery(request);
  try{
    if(query.get("admin")){ await admin(request, response); return; }
    if(query.get("cron")){
      const secret = process.env.CRON_SECRET;
      if(request.headers.authorization !== `Bearer ${secret}` && !isAuthenticated(request) && (secret || process.env.VERCEL_ENV === "production")){ sendJson(response, 401, {ok: false}); return; }
      await cron(response); return;
    }
    if(request.method !== "POST"){ methodNotAllowed(response, ["POST"]); return; }
    if(!token()){ sendJson(response, 503, {ok: false}); return; }
    await webhook(request, response);
  }catch(error){
    console.error("[crm-bot]", error.message);
    sendJson(response, 500, {ok: false, error: "Ошибка бота"});
  }
};
