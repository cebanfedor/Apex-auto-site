const crypto = require("node:crypto");

const COOKIE_NAME = "apex_admin_session";
const SESSION_TTL_SECONDS = 60 * 60 * 12;

function getSecret(){
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD;
  if(!secret) throw new Error("ADMIN_SESSION_SECRET or ADMIN_PASSWORD env var is required");
  return secret;
}

function sign(value){
  return crypto.createHmac("sha256", getSecret()).update(value).digest("base64url");
}

function timingSafeEqualText(a, b){
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  if(left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function parseCookies(header = ""){
  return String(header || "").split(";").reduce((acc, part) => {
    const index = part.indexOf("=");
    if(index === -1) return acc;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if(key){ try{ acc[key] = decodeURIComponent(value); }catch(_){ acc[key] = value; } } // битый %-код в cookie не должен ронять запрос 500
    return acc;
  }, {});
}

function createSessionCookie(){
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + SESSION_TTL_SECONDS;
  const nonce = crypto.randomBytes(16).toString("base64url");
  const payload = `${issuedAt}.${expiresAt}.${nonce}`;
  const token = `${payload}.${sign(payload)}`;
  const secure = process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${SESSION_TTL_SECONDS}`;
}

function clearSessionCookie(){
  const secure = process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`;
}

function isAuthenticated(request){
  const cookies = parseCookies(request.headers?.cookie || "");
  const token = cookies[COOKIE_NAME];
  if(!token) return false;
  const parts = token.split(".");
  if(parts.length !== 4) return false;
  const payload = parts.slice(0, 3).join(".");
  const signature = parts[3];
  if(!timingSafeEqualText(signature, sign(payload))) return false;
  const expiresAt = Number(parts[1]);
  return Number.isFinite(expiresAt) && expiresAt > Math.floor(Date.now() / 1000);
}

function requireAdmin(request, response){
  if(isAuthenticated(request)) return true;
  response.status(401).json({ok:false,error:"Unauthorized"});
  return false;
}

function verifyPassword(password){
  const configured = process.env.ADMIN_PASSWORD;
  if(!configured) return false;
  // HMAC обеих сторон → всегда одинаковая длина буферов, поэтому timingSafeEqual
  // не отваливается на разной длине и не утекает длину пароля по таймингу (P3-3).
  const key = getSecret();
  const a = crypto.createHmac("sha256", key).update(String(password || "")).digest();
  const b = crypto.createHmac("sha256", key).update(String(configured)).digest();
  return crypto.timingSafeEqual(a, b);
}

// ── Менеджер: отдельный пароль и отдельная cookie, доступ только к «Машинам и оплатам».
// isAuthenticated/requireAdmin менеджера НЕ пропускают — все остальные разделы закрыты по умолчанию.
const MANAGER_COOKIE = "apex_manager_session";
const managerPassword = () => {
  const p = String(process.env.MANAGER_PASSWORD || "");
  return p.length >= 8 && p !== process.env.ADMIN_PASSWORD ? p : "";
};
// пароль входит в подпись: сменили пароль — все менеджерские сессии закрылись
const managerSign = payload => sign(`manager:${managerPassword()}:${payload}`);
const cookieTail = () => "Path=/; HttpOnly; SameSite=Lax" + (process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "");

function createManagerCookie(){
  const now = Math.floor(Date.now() / 1000);
  const payload = `${now}.${now + SESSION_TTL_SECONDS}.${crypto.randomBytes(16).toString("base64url")}`;
  return `${MANAGER_COOKIE}=${encodeURIComponent(`${payload}.${managerSign(payload)}`)}; ${cookieTail()}; Max-Age=${SESSION_TTL_SECONDS}`;
}
const clearManagerCookie = () => `${MANAGER_COOKIE}=; ${cookieTail()}; Max-Age=0`;
function isManager(request){
  if(!managerPassword()) return false;
  const parts = String(parseCookies(request.headers?.cookie || "")[MANAGER_COOKIE] || "").split(".");
  if(parts.length !== 4) return false;
  return timingSafeEqualText(parts[3], managerSign(parts.slice(0, 3).join("."))) && Number(parts[1]) > Date.now() / 1000;
}
const roleOf = request => isAuthenticated(request) ? "admin" : isManager(request) ? "manager" : null;
function verifyManagerPassword(password){
  const p = managerPassword();
  if(!p) return false;
  const h = v => crypto.createHmac("sha256", getSecret()).update(String(v || "")).digest();
  return crypto.timingSafeEqual(h(password), h(p));
}

module.exports = {
  createManagerCookie,
  clearManagerCookie,
  isManager,
  roleOf,
  verifyManagerPassword,
  COOKIE_NAME,
  createSessionCookie,
  clearSessionCookie,
  isAuthenticated,
  requireAdmin,
  verifyPassword
};
