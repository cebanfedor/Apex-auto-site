// Закрытый кабинет клиентов (Manheim) — 28.12.2026, Федор: «защититься от ботов и конкурентов, водяной знак,
// кабинет с логином-паролем, чтобы я видел клиентов». Тут: пароли, сессии, лимиты, анти-парсинг, водяной знак.
// Таблицы: portal_users / portal_sessions / portal_events (supabase/migrations/20261228_portal.sql).
const crypto = require("node:crypto");

const COOKIE = "apex_portal";
const SESSION_DAYS = 14;
const MAX_SESSIONS = 2;              // один аккаунт — не больше двух устройств одновременно (против «одного логина на всех»)
const CAPS = {lot: 300, list: 800, img: 2500};   // суточные лимиты на пользователя (24 ч скользящим окном)
const BOT_UA = /bot|crawl|spider|scrap|curl|wget|python|httpclient|axios|node-fetch|go-http|java\/|okhttp|headless|phantom|selenium|puppeteer|playwright|libwww|postman/i;

function secret(){
  const s = process.env.PORTAL_SECRET || process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD;
  if(!s) throw new Error("PORTAL_SECRET (or ADMIN_PASSWORD) env var is required");
  return s;
}
const hmac = (label, v) => crypto.createHmac("sha256", secret()).update(label + "|" + v).digest("base64url");
const sha = v => crypto.createHash("sha256").update(String(v)).digest("hex");

// ---------- пароли (scrypt) ----------
function hashPassword(pw){
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString("base64url")}$${dk.toString("base64url")}`;
}
function verifyPassword(pw, stored){
  const [kind, s, h] = String(stored || "").split("$");
  if(kind !== "scrypt" || !s || !h) return false;
  const dk = crypto.scryptSync(String(pw), Buffer.from(s, "base64url"), 64);
  const want = Buffer.from(h, "base64url");
  return want.length === dk.length && crypto.timingSafeEqual(dk, want);
}
const DUMMY_HASH = hashPassword("dummy-password-for-timing");

// ---------- проверка данных регистрации ----------
const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
function normPhone(raw){
  let d = String(raw || "").replace(/\D/g, "");
  if(d.startsWith("00")) d = d.slice(2);
  if(d.length === 9 && d.startsWith("0")) d = "373" + d.slice(1);
  if(d.length === 8) d = "373" + d;
  return d.length >= 10 && d.length <= 15 ? "+" + d : "";
}
function validateRegistration(b, now = new Date()){
  const o = {}, err = {};
  o.email = String(b.email || "").trim().toLowerCase();
  if(!EMAIL_RE.test(o.email) || o.email.length > 120) err.email = "email";
  o.name = String(b.name || "").replace(/\s+/g, " ").trim();
  if(o.name.length < 2 || o.name.length > 80 || /[<>@]/.test(o.name)) err.name = "name";
  o.phone = normPhone(b.phone);
  if(!o.phone) err.phone = "phone";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.birth || ""));
  let okBirth = false;
  if(m){
    const y = +m[1], mo = +m[2], da = +m[3], d = new Date(Date.UTC(y, mo - 1, da));
    if(d.getUTCFullYear() === y && d.getUTCMonth() === mo - 1 && d.getUTCDate() === da){
      let age = now.getUTCFullYear() - y;
      if(now.getUTCMonth() + 1 < mo || (now.getUTCMonth() + 1 === mo && now.getUTCDate() < da)) age--;
      okBirth = age >= 18 && age <= 100;
    }
  }
  if(okBirth) o.birth = m[0]; else err.birth = "birth";
  const pw = String(b.password || "");
  if(pw.length < 8 || pw.length > 100 || !/[A-Za-zА-Яа-я]/.test(pw) || !/\d/.test(pw) || pw.toLowerCase() === o.email) err.password = "password";
  o.password = pw;
  if(b.consent !== true && b.consent !== "true" && b.consent !== "on" && b.consent !== 1) err.consent = "consent";
  return {ok: !Object.keys(err).length, value: o, errors: err};
}

// ---------- cookie / токены ----------
const secureFlag = () => (process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "");
const sessionCookie = token => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${secureFlag()}; Max-Age=${SESSION_DAYS * 86400}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict${secureFlag()}; Max-Age=0`;
function cookieOf(request){
  const h = String((request.headers && request.headers.cookie) || "");
  for(const part of h.split(";")){
    const i = part.indexOf("=");
    if(i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return "";
}
const ipOf = request => String((request.headers && (request.headers["x-forwarded-for"] || request.headers["x-real-ip"])) || "").split(",")[0].trim().slice(0, 60);
const uaOf = request => String((request.headers && request.headers["user-agent"]) || "").slice(0, 300);
const isBot = request => { const ua = uaOf(request); return !ua || ua.length < 12 || BOT_UA.test(ua); };

// ---------- лимиты запросов в памяти (на инстанс) ----------
const hits = new Map();
function rate(key, limit, windowMs){
  const now = Date.now();
  let a = hits.get(key);
  if(!a){ a = []; hits.set(key, a); }
  while(a.length && a[0] < now - windowMs) a.shift();
  if(a.length >= limit) return false;
  a.push(now);
  if(hits.size > 5000){ for(const [k, v] of hits) if(!v.length || v[v.length - 1] < now - 3600e3) hits.delete(k); }
  return true;
}

// ---------- зашифрованные ссылки на картинки: клиент никогда не видит адрес источника ----------
function encKey(){ return crypto.createHash("sha256").update("img|" + secret()).digest(); }
function seal(obj, userId, ttlSec = 3600){
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", encKey(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify({d: obj, w: userId, e: Math.floor(Date.now() / 1000) + ttlSec}), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
}
function unseal(token, userId){
  try{
    const buf = Buffer.from(String(token || ""), "base64url");
    if(buf.length < 30) return null;
    const d = crypto.createDecipheriv("aes-256-gcm", encKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const j = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
    if(!j || j.w !== userId || j.e < Date.now() / 1000) return null;
    return j.d;
  }catch(_){ return null; }
}
const sealImage = (url, userId, ttl) => seal({u: url}, userId, ttl);
function openImage(token, userId){
  const d = unseal(token, userId);
  return d && typeof d.u === "string" && /^https:\/\//i.test(d.u) ? d.u : null;
}

// ---------- водяной знак ----------
const codeOf = userId => sha("code|" + userId).slice(0, 6).toUpperCase();   // короткий код клиента — вшит в каждое фото (утечку можно проследить)
function watermarkSvg(w, h, code){
  const fs = Math.max(16, Math.round(Math.min(w, h) / 17));
  const stepX = Math.round(fs * 11), stepY = Math.round(fs * 5.2);
  const label = "APEX AUTO";
  let tiles = "";
  for(let y = -stepY, row = 0; y < h + stepY; y += stepY, row++){
    for(let x = -stepX + (row % 2 ? stepX / 2 : 0); x < w + stepX; x += stepX){
      tiles += `<text x="${Math.round(x)}" y="${Math.round(y)}">${label}</text>`;
    }
  }
  const sm = Math.max(11, Math.round(fs * 0.55));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<g transform="rotate(-24 ${w / 2} ${h / 2})" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${fs}" letter-spacing="3" fill="#ffffff" fill-opacity="0.34" stroke="#000000" stroke-opacity="0.22" stroke-width="1">${tiles}</g>
<g font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${sm}">
<rect x="${w - sm * 14}" y="${h - sm * 2.1}" width="${sm * 13.6}" height="${sm * 1.7}" rx="4" fill="#000" fill-opacity="0.55"/>
<text x="${w - sm * 13.4}" y="${h - sm * 0.85}" fill="#fff" fill-opacity="0.92">apexauto.md · ${code}</text></g></svg>`);
}
async function watermark(buf, userId){
  const sharp = require("sharp");
  const base = sharp(buf, {failOn: "none"}).rotate().resize({width: 1280, height: 1280, fit: "inside", withoutEnlargement: true});
  const {data, info} = await base.toBuffer({resolveWithObject: true});
  return sharp(data).composite([{input: watermarkSvg(info.width, info.height, codeOf(userId)), top: 0, left: 0}]).webp({quality: 74}).toBuffer();
}

module.exports = {COOKIE, SESSION_DAYS, MAX_SESSIONS, CAPS, hashPassword, verifyPassword, DUMMY_HASH, validateRegistration, normPhone, sessionCookie, clearCookie, cookieOf, ipOf, uaOf, isBot, rate, sha, hmac, seal, unseal, sealImage, openImage, watermarkSvg, watermark, codeOf};
