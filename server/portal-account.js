// Единый аккаунт (29.12.2026, Федор: «один личный кабинет, избранные… чтобы люди не логинились по 2–3 раза»).
// Аккаунт = строка portal_users. К ней привязано: почта+пароль, (необязательно) Telegram chat_id, «ключ устройства»
// alert_token (тот же токен, что хранит кабинет в localStorage → вся существующая синхронизация работает без изменений)
// и cab_id — ключ данных кабинета в cab_items (chat_id, а если Telegram нет — служебное отрицательное число).
// Вход по почте = получить этот токен на новом устройстве; вход по Telegram-токену = получить cookie-сессию для Manheim.
const crypto = require("node:crypto");
const supabase = require("./supabase");

const sb = supabase.rest;
const q = encodeURIComponent;
const iso = ms => new Date(ms).toISOString();
const okToken = t => typeof t === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(t);
const WRITE_MIN = {prefer: "return=minimal"};

const synthId = () => -(1e10 + crypto.randomInt(0, 2 ** 40));   // отрицательный ключ cab_items для аккаунтов без Telegram

// токен устройства → {chat (или null), lang}; null, если токена нет
async function tokenInfo(token){
  if(!okToken(token)) return null;
  const rows = await sb(`/alert_links?token=eq.${q(token)}&select=chat_id,lang&limit=1`).catch(() => null);
  return rows && rows[0] ? {chat: rows[0].chat_id ? Number(rows[0].chat_id) : null, lang: rows[0].lang || "ru"} : null;
}
async function newToken(chat, lang){
  const token = crypto.randomBytes(24).toString("base64url");
  await sb("/alert_links", {method: "POST", headers: WRITE_MIN, body: JSON.stringify({token, chat_id: chat || null, lang: lang || "ru", bound_at: chat ? iso(Date.now()) : null})});
  return token;
}
const byChat = async chat => { const r = chat ? await sb(`/portal_users?chat_id=eq.${chat}&select=*&limit=1`).catch(() => []) : []; return r && r[0] || null; };
const byToken = async token => { const r = okToken(token) ? await sb(`/portal_users?alert_token=eq.${q(token)}&select=*&limit=1`).catch(() => []) : []; return r && r[0] || null; };

// Ключ данных кабинета по токену устройства для аккаунтов без Telegram (cabinet.chatOf)
async function cabIdByToken(token){
  const u = await byToken(token);
  return u && u.cab_id != null ? Number(u.cab_id) : null;
}

// Перенос избранного/заметок/машин/просмотров между ключами (когда к аккаунту без Telegram подключили Telegram)
async function migrateCab(from, to){
  if(from == null || to == null || Number(from) === Number(to)) return;
  const rows = await sb(`/cab_items?chat_id=eq.${from}&select=kind,key,data,updated_at&limit=2000`).catch(() => []);
  if(rows && rows.length){
    await sb(`/cab_items?on_conflict=chat_id,kind,key`, {method: "POST", headers: {prefer: "resolution=ignore-duplicates,return=minimal"}, body: JSON.stringify(rows.map(r => ({...r, chat_id: to})))}).catch(() => {});
    await sb(`/cab_items?chat_id=eq.${from}`, {method: "DELETE", headers: WRITE_MIN}).catch(() => {});
  }
}

// Привязать Telegram к уже существующему аккаунту (login с Telegram-токеном устройства / Start в боте на «почтовом» токене).
// Возвращает true, если привязали. Нельзя, если этот Telegram уже принадлежит другому аккаунту.
async function linkChat(user, chat){
  if(!user || !chat || user.chat_id) return false;
  if(await byChat(chat)) return false;
  const old = user.cab_id != null ? Number(user.cab_id) : null;
  await sb(`/portal_users?id=eq.${user.id}&chat_id=is.null`, {method: "PATCH", headers: WRITE_MIN, body: JSON.stringify({chat_id: chat, cab_id: chat})});
  if(user.alert_token) await sb(`/alert_links?token=eq.${q(user.alert_token)}&chat_id=is.null`, {method: "PATCH", headers: WRITE_MIN, body: JSON.stringify({chat_id: chat, bound_at: iso(Date.now())})}).catch(() => {});
  if(old != null && old < 0) await migrateCab(old, chat);
  return true;
}

// Нажали Start в боте по токену устройства (server/alerts.js) — если токен принадлежит «почтовому» аккаунту, присоединяем Telegram
async function onTelegramBound(token, chat){
  try{
    const u = await byToken(token);
    if(u && !u.chat_id) await linkChat(u, Number(chat));
  }catch(_){}
}

// Новому аккаунту — личность: Telegram устройства (если токен привязан), иначе токен устройства без Telegram, иначе новый.
// → {ok:true, token, chat} | {ok:false, error:"has_account", email}
async function giveIdentity(userId, deviceToken, lang){
  const info = await tokenInfo(deviceToken);
  let token = null, chat = null, cab = null;
  if(info && info.chat){
    const other = await byChat(info.chat);
    if(other) return {ok: false, error: "has_account", email: other.email};
    token = deviceToken; chat = info.chat; cab = chat;
  }else if(info && !(await byToken(deviceToken))){
    token = deviceToken; cab = synthId();                 // токен устройства без Telegram → аккаунт «только почта» на этом же токене
  }
  if(!token){ token = await newToken(null, lang); cab = synthId(); }
  await sb(`/portal_users?id=eq.${userId}`, {method: "PATCH", headers: WRITE_MIN, body: JSON.stringify({chat_id: chat, alert_token: token, cab_id: cab})});
  return {ok: true, token, chat};
}

// У старых аккаунтов (зарегистрированных на /manheim до объединения) личности ещё нет — создаём при первом входе
async function ensureIdentity(user){
  if(user.alert_token) return user.alert_token;
  try{
    const r = await giveIdentity(user.id, "", user.lang || "ru");
    return r.ok ? r.token : "";
  }catch(_){ return ""; }
}

// Вошли по почте с устройства, где уже лежит другой токен: подписки на уведомления переносим на токен аккаунта,
// а если у устройства Telegram привязан к тому же аккаунту (или аккаунт был без Telegram) — присоединяем.
async function adoptDeviceToken(user, deviceToken){
  try{
    if(!okToken(deviceToken) || !user.alert_token || deviceToken === user.alert_token) return;
    const info = await tokenInfo(deviceToken);
    if(!info) return;
    if(info.chat && !user.chat_id){ await linkChat(user, info.chat); user = {...user, chat_id: info.chat}; }
    if(!info.chat || (user.chat_id && Number(user.chat_id) === info.chat)){
      await sb(`/alert_subs?token=eq.${q(deviceToken)}`, {method: "PATCH", headers: WRITE_MIN, body: JSON.stringify({token: user.alert_token})}).catch(() => {});
    }
  }catch(_){}
}

const maskEmail = e => { const [a, d] = String(e || "").split("@"); return a ? a.slice(0, 2) + "•••@" + (d || "") : ""; };

module.exports = {okToken, tokenInfo, newToken, byChat, byToken, cabIdByToken, migrateCab, linkChat, onTelegramBound, giveIdentity, ensureIdentity, adoptDeviceToken, maskEmail, synthId};
