// Закрытый кабинет клиентов (Manheim) — 28.12.2026, Федор: «защититься от ботов и конкурентов, водяной знак,
// кабинет с логином-паролем, чтобы я видел клиентов». Тут: пароли, сессии, лимиты, анти-парсинг, водяной знак.
// Таблицы: portal_users / portal_sessions / portal_events (supabase/migrations/20261228_portal.sql).
const crypto = require("node:crypto");

const COOKIE = "apex_portal";
const TERMS_VERSION = "2026-12-28.2";   // версия условий (/manheim/terms); при изменении текста — поднять дату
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
const okPassword = (pw, email) => pw.length >= 8 && pw.length <= 100 && /[A-Za-zА-Яа-я]/.test(pw) && /\d/.test(pw) && pw.toLowerCase() !== String(email || "").toLowerCase();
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
  if(!okPassword(pw, o.email)) err.password = "password";
  o.password = pw;
  const yes = v => v === true || v === "true" || v === "on" || v === 1;
  if(!yes(b.consent)) err.consent = "consent";
  if(!yes(b.terms)) err.terms = "terms";
  o.lang = ["ru", "ro", "en"].includes(String(b.lang || "")) ? String(b.lang) : "ru";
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

// ---------- водяной знак: логотипы Feduk.USA и Apex Auto (server/wm-assets.js, scripts/build-wm.js) ----------
// Дизайн: (1) по всему кадру — диагональная сетка из чередующихся логотипов, полупрозрачная: не вырезать и не заретушировать;
// (2) в правом нижнем углу — «пластина» с обоими логотипами и кодом клиента; (3) ещё два мелких скрытых кода клиента в других местах —
// если пластину обрежут, утечку всё равно можно проследить.
const codeOf = userId => sha("code|" + userId).slice(0, 6).toUpperCase();
let LOGOS = null;
function logos(){
  if(!LOGOS){ const a = require("./wm-assets.js"); LOGOS = {feduk: Buffer.from(a.feduk, "base64"), apex: Buffer.from(a.apex, "base64")}; }
  return LOGOS;
}
const FED_AR = 520 / 219, APX_AR = 420 / 303;
async function logoAt(kind, h){
  const sharp = require("sharp");
  const ar = kind === "feduk" ? FED_AR : APX_AR;
  return {buf: await sharp(logos()[kind]).resize({height: Math.round(h)}).png().toBuffer(), w: Math.round(h * ar), h: Math.round(h)};
}
async function tileLayer(w, h){
  const sharp = require("sharp");
  const unit = Math.min(w, h);
  const [fe, ap] = await Promise.all([logoAt("feduk", unit * 0.072), logoAt("apex", unit * 0.1)]);
  const D = Math.ceil(Math.hypot(w, h)) + Math.round(unit * 0.3);
  const dx = unit * 0.42, dy = unit * 0.27, items = [];
  for(let r = 0, y = 0; y < D; y += dy, r++){
    for(let c = 0, x = (r % 2 ? dx / 2 : 0); x < D; x += dx, c++){
      const L = (r + c) % 2 ? fe : ap;
      items.push({input: L.buf, left: Math.round(x), top: Math.round(y)});
    }
  }
  const canvas = await sharp({create: {width: D, height: D, channels: 4, background: {r: 0, g: 0, b: 0, alpha: 0}}}).composite(items).png().toBuffer();
  const rot = await sharp(canvas).rotate(-22, {background: {r: 0, g: 0, b: 0, alpha: 0}}).toBuffer({resolveWithObject: true});
  const left = Math.max(0, Math.round((rot.info.width - w) / 2)), top = Math.max(0, Math.round((rot.info.height - h) / 2));
  const crop = await sharp(rot.data).extract({left, top, width: Math.min(w, rot.info.width - left), height: Math.min(h, rot.info.height - top)}).toBuffer();
  return sharp(crop).ensureAlpha().linear([1, 1, 1, 0.46], [0, 0, 0, 0]).png().toBuffer();
}
async function badgeLayers(w, h, code){
  const unit = Math.min(w, h), m = Math.round(unit * 0.025), pad = Math.round(unit * 0.018);
  const rowH = unit * 0.075;
  const [fe, ap] = await Promise.all([logoAt("feduk", rowH * 0.78), logoAt("apex", rowH)]);
  const gap = Math.round(unit * 0.03), fs = Math.max(10, Math.round(unit * 0.021));
  const pw = pad * 2 + fe.w + gap * 2 + 2 + ap.w, ph = pad * 2 + rowH + fs * 1.5;
  const px = Math.round(w - pw - m), py = Math.round(h - ph - m);
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect x="${px}" y="${py}" width="${Math.round(pw)}" height="${Math.round(ph)}" rx="${Math.round(unit * 0.014)}" fill="#fff" fill-opacity="0.95"/>
<rect x="${Math.round(px + pad + fe.w + gap)}" y="${Math.round(py + pad)}" width="2" height="${Math.round(rowH)}" fill="#c8ccd2"/>
<text x="${Math.round(px + pw / 2)}" y="${Math.round(py + ph - pad * 0.55)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${fs}" letter-spacing="1.5" fill="#4b5563">apexauto.md · ${code}</text>
<g font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${Math.max(9, Math.round(unit * 0.017))}" fill="#fff" fill-opacity="0.5" stroke="#000" stroke-opacity="0.35" stroke-width="0.6">
<text x="${Math.round(unit * 0.03)}" y="${Math.round(unit * 0.045)}">${code}</text><text x="${Math.round(w * 0.5)}" y="${Math.round(h * 0.93)}">${code}</text></g></svg>`);
  return [
    {input: svg, top: 0, left: 0},
    {input: fe.buf, left: Math.round(px + pad), top: Math.round(py + pad + (rowH - fe.h) / 2)},
    {input: ap.buf, left: Math.round(px + pad + fe.w + gap * 2 + 2), top: Math.round(py + pad)}
  ];
}
async function watermark(buf, userId){
  const sharp = require("sharp");
  const {data, info} = await sharp(buf, {failOn: "none"}).rotate().resize({width: 1280, height: 1280, fit: "inside", withoutEnlargement: true}).toBuffer({resolveWithObject: true});
  const code = codeOf(userId);
  const [tiles, badge] = await Promise.all([tileLayer(info.width, info.height), badgeLayers(info.width, info.height, code)]);
  return sharp(data).composite([{input: tiles, top: 0, left: 0}, ...badge]).webp({quality: 76}).toBuffer();
}
// для тестов: SVG-часть содержит код клиента
async function watermarkInfo(w, h, code){ return (await badgeLayers(w, h, code))[0].input.toString(); }

module.exports = {EMAIL_RE, okPassword, TERMS_VERSION, COOKIE, SESSION_DAYS, MAX_SESSIONS, CAPS, hashPassword, verifyPassword, DUMMY_HASH, validateRegistration, normPhone, sessionCookie, clearCookie, cookieOf, ipOf, uaOf, isBot, rate, sha, hmac, seal, unseal, sealImage, openImage, watermarkInfo, watermark, codeOf};
