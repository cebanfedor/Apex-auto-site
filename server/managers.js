// Менеджеры «Машин и оплат»: у каждого свой пароль (заводит админ), видит только добавленные им машины.
// requireAdmin их не пропускает — все остальные разделы админки для них закрыты.
const crypto = require("node:crypto");
const auth = require("./auth");
const supabase = require("./supabase");

const TABLE = "crm_managers";
const COOKIE = "apex_manager_session";
const TTL = 60 * 60 * 12;
const MIN = 8;

const secret = () => process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD;
const hash = (password, salt) => crypto.scryptSync(String(password), salt, 32).toString("base64url");
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// хеш пароля входит в подпись: сменили пароль или удалили менеджера — его сессии закрылись
const sign = (m, payload) => crypto.createHmac("sha256", secret()).update(`manager:${m.pass_hash}:${payload}`).digest("base64url");
const tail = () => "Path=/; HttpOnly; SameSite=Lax" + (process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "");

const all = () => supabase.list(TABLE, {select: "*", order: "id.asc", limit: 100});
const clearCookie = () => `${COOKIE}=; ${tail()}; Max-Age=0`;
function createCookie(m){
  const now = Math.floor(Date.now() / 1000);
  const payload = `${m.id}.${now}.${now + TTL}.${crypto.randomBytes(12).toString("base64url")}`;
  return `${COOKIE}=${payload}.${sign(m, payload)}; ${tail()}; Max-Age=${TTL}`;
}
async function current(request){
  const found = String(request.headers?.cookie || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  const parts = found ? found[1].split(".") : [];
  if(parts.length !== 5 || !/^\d+$/.test(parts[0]) || !(Number(parts[2]) > Date.now() / 1000)) return null;
  const m = (await supabase.list(TABLE, {select: "*", id: `eq.${parts[0]}`, limit: 1}))[0];
  return m && same(parts[4], sign(m, parts.slice(0, 4).join("."))) ? {id: m.id, name: m.name} : null;
}
// Кто пришёл: админ, конкретный менеджер или никто
async function session(request){
  if(auth.isAuthenticated(request)) return {role: "admin"};
  const m = await current(request).catch(() => null);
  return m ? {role: "manager", id: m.id, name: m.name} : null;
}
async function byPassword(password){
  if(!password || String(password).length < MIN) return null;
  return (await all()).find(m => same(hash(password, m.salt), m.pass_hash)) || null;
}

// Пароль не должен совпадать с админским и чужим: вход идёт по одному паролю
async function passwordError(password, ownId){
  if(String(password || "").length < MIN) return `Пароль — не короче ${MIN} знаков`;
  const taken = await byPassword(password);
  if(auth.verifyPassword(password) || (taken && taken.id !== ownId)) return "Этот пароль уже занят, придумайте другой";
  return null;
}
const secretFields = password => { const salt = crypto.randomBytes(16).toString("base64url"); return {salt, pass_hash: hash(password, salt)}; };

// Управление из админки: {action: "add"|"password"|"remove", id, name, password}
async function manage(body){
  const id = Number(body.id) || 0;
  if(body.action === "add"){
    const name = String(body.name || "").trim().slice(0, 60);
    if(!name) return {error: "Впишите имя менеджера"};
    const error = await passwordError(body.password);
    if(error) return {error};
    await supabase.create(TABLE, {name, ...secretFields(body.password)});
  }else if(body.action === "password" && id){
    const error = await passwordError(body.password, id);
    if(error) return {error};
    await supabase.update(TABLE, id, secretFields(body.password));
  }else if(body.action === "remove" && id) await supabase.remove(TABLE, id);
  else return {error: "Неизвестное действие"};
  return {};
}
const list = async () => (await all()).map(m => ({id: m.id, name: m.name}));

module.exports = {session, byPassword, createCookie, clearCookie, manage, list};
