// Менеджеры «Машин и оплат»: у каждого свой логин и пароль (заводит админ), видит только добавленные им машины.
// Остальные разделы открыты менеджеру только те, что владелец отметил в «Настройках» (crm_managers.pages, проверка — gate);
// удалять там менеджер не может.
const crypto = require("node:crypto");
const auth = require("./auth");
const supabase = require("./supabase");
const {sendJson} = require("./http");

const TABLE = "crm_managers";
const COOKIE = "apex_manager_session";
// разделы админки, которые можно открыть менеджеру («Машины и оплаты» и «Настройки» есть всегда)
const PAGES = ["dashboard","vehicles","customers","cabclients","portal","deals","leads","analytics","guide","vinhide","system","content"];
const pagesOf = list => PAGES.filter(p => Array.isArray(list) && list.includes(p));
const TTL = 60 * 60 * 12;
const MIN = 8;
// Владелец: пока в «Настройках» ничего не меняли — пустой логин, «admin» или ADMIN_LOGIN и пароль ADMIN_PASSWORD.
// После смены действует только строка crm_owner (забыл пароль — `delete from crm_owner;`, вернётся ADMIN_PASSWORD).
const OWNER = "crm_owner";
const ownerLogins = () => ["", "admin", String(process.env.ADMIN_LOGIN || "").trim().toLowerCase()];
// ошибку чтения не глотаем: иначе при сбое базы снова заработал бы старый пароль из ADMIN_PASSWORD
const ownerRow = async () => process.env.SUPABASE_URL ? (await supabase.list(OWNER, {select: "*", id: "eq.1", limit: 1}))[0] || null : null;
const norm = login => String(login || "").trim().toLowerCase();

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
  return m && same(parts[4], sign(m, parts.slice(0, 4).join("."))) ? {id: m.id, name: m.name, pages: pagesOf(m.pages)} : null;
}
// Кто пришёл: админ, конкретный менеджер или никто
async function session(request){
  if(auth.isAuthenticated(request)) return {role: "admin"};
  const m = await current(request).catch(() => null);
  return m ? {role: "manager", ...m} : null;
}
// Сторож разделов: админу можно всё; менеджеру — если открыт раздел page (или read, но только чтение). Удалять менеджеру нельзя.
async function gate(request, response, page, read){
  if(auth.isAuthenticated(request)) return true;
  const m = await current(request).catch(() => null);
  if(!m){ sendJson(response, 401, {ok: false, error: "Unauthorized"}); return false; }
  const has = list => [].concat(list || []).some(p => m.pages.includes(p));
  if(request.method === "DELETE"){ sendJson(response, 403, {ok: false, error: "Удалять может только администратор"}); return false; }
  if(has(page) || (request.method === "GET" && has(read))) return true;
  sendJson(response, 403, {ok: false, error: "Нет доступа к этому разделу"});
  return false;
}
async function find(login, password){
  if(!norm(login) || String(password || "").length < MIN) return null;
  const m = (await all()).find(x => x.login === norm(login));
  return m && same(hash(password, m.salt), m.pass_hash) ? m : null;
}
// Вход: {role: "admin"} | {role: "manager", manager} | null
async function signIn(login, password){
  const own = await ownerRow();
  const isOwner = own ? [own.login, ...(own.login === "admin" ? [""] : [])].includes(norm(login)) && same(hash(password, own.salt), own.pass_hash)
    : ownerLogins().includes(norm(login)) && auth.verifyPassword(password);
  if(isOwner) return {role: "admin"};
  const manager = await find(login, password).catch(() => null);
  return manager ? {role: "manager", manager} : null;
}

const passwordError = password => String(password || "").length < MIN ? `Пароль — не короче ${MIN} знаков` : null;
async function loginError(login, selfId){
  if(!/^[a-z0-9._-]{3,30}$/.test(login)) return "Логин — от 3 знаков: латинские буквы, цифры, точка, дефис";
  const own = await ownerRow();
  if(ownerLogins().includes(login) || own?.login === login || (await all()).some(m => m.login === login && m.id !== selfId)) return "Этот логин уже занят";
  return null;
}
const secretFields = password => { const salt = crypto.randomBytes(16).toString("base64url"); return {salt, pass_hash: hash(password, salt)}; };

// Управление из админки: {action: "add"|"update"|"password"|"remove", id, name, login, password}
async function manage(body){
  const id = Number(body.id) || 0;
  if(body.action === "add"){
    const name = String(body.name || "").trim().slice(0, 60);
    if(!name) return {error: "Впишите имя менеджера"};
    const login = norm(body.login);
    const error = await loginError(login) || passwordError(body.password);
    if(error) return {error};
    await supabase.create(TABLE, {name, login, pages: pagesOf(body.pages), ...secretFields(body.password)});
  }else if(body.action === "update" && id){
    const name = String(body.name || "").trim().slice(0, 60), login = norm(body.login);
    if(!name) return {error: "Впишите имя менеджера"};
    const error = await loginError(login, id);
    if(error) return {error};
    await supabase.update(TABLE, id, {name, login, ...(body.pages ? {pages: pagesOf(body.pages)} : {})});
    return {renamed: {id, name}};
  }else if(body.action === "password" && id){
    const error = passwordError(body.password);
    if(error) return {error};
    await supabase.update(TABLE, id, secretFields(body.password));
  }else if(body.action === "remove" && id) await supabase.remove(TABLE, id);
  else return {error: "Неизвестное действие"};
  return {};
}
const list = async () => (await all()).map(m => ({id: m.id, name: m.name, login: m.login, pages: pagesOf(m.pages)}));

// ── Свои данные («Настройки») ──
async function account(who){
  if(who.role === "manager"){ const m = (await all()).find(x => x.id === who.id); return {role: "manager", name: m.name, login: m.login}; }
  const own = await ownerRow();
  return {role: "admin", login: own?.login || norm(process.env.ADMIN_LOGIN) || "admin"};
}
// {current, login?, password?}: без действующего пароля ничего не меняется
async function changeAccount(who, body){
  const me = await account(who), password = String(body.password || "");
  const login = who.role === "admin" ? norm(body.login || me.login) : me.login;
  const signed = await signIn(me.login, body.current);
  if(!signed || signed.role !== who.role) return {error: "Неверный текущий пароль"};
  if(password && passwordError(password)) return {error: passwordError(password)};
  if(who.role === "manager"){
    if(!password) return {error: "Впишите новый пароль"};
    await supabase.update(TABLE, who.id, secretFields(password));
    return {manager: (await all()).find(x => x.id === who.id)};   // вход заново: старая cookie больше не подходит
  }
  if(login !== me.login){
    const error = login === "admin" ? null : await loginError(login);
    if(error) return {error};
  }
  if(!password && login === me.login) return {error: "Нечего менять"};
  const row = {login, ...secretFields(password || String(body.current)), updated_at: new Date().toISOString()};
  await supabase.upsert(OWNER, {id: 1, ...row}, "id");
  return {};
}

module.exports = {PAGES, gate, session, signIn, createCookie, clearCookie, manage, list, account, changeAccount};
