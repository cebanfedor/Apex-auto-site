// API закрытого кабинета клиентов (Manheim). Клиентские действия: register / login / logout / me / list / lot / img.
// Админские (cookie админки): admin_users / admin_user / admin_set / admin_reset / admin_delete.
const {sendJson, methodNotAllowed, readBody, getQuery} = require("../server/http");
const {isAuthenticated} = require("../server/auth");
const supabase = require("../server/supabase");
const P = require("../server/portal");
const manheim = require("../server/manheim");
const cl = require("../server/clients");
const mail = require("../server/mail");
const A = require("../server/portal-account");
const crypto = require("node:crypto");

const sb = supabase.rest;
const q = encodeURIComponent;
const NOSTORE = {"cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow"};
const J = (res, status, body) => sendJson(res, status, body, NOSTORE);
const missing = e => /portal_|relation|PGRST20|42P01|schema cache/i.test(String((e && e.message) || e));
const iso = ms => new Date(ms).toISOString();

async function logEvent(userId, kind, ref, ip){
  try{ await sb("/portal_events", {method: "POST", headers: {prefer: "return=minimal"}, body: JSON.stringify({user_id: userId, kind, ref: ref ? String(ref).slice(0, 200) : null, ip: ip || null})}); }catch(_){}
}

async function getSession(request){
  const tok = P.cookieOf(request);
  if(!tok || tok.length < 20) return null;
  const rows = await sb(`/portal_sessions?token_hash=eq.${P.sha(tok)}&select=user_id,expires_at,ua_hash,portal_users(id,email,name,phone,status,email_verified_at,lang,chat_id,alert_token,cab_id)&limit=1`);
  const r = rows && rows[0];
  if(!r || !r.portal_users) return null;
  if(Date.parse(r.expires_at) < Date.now()) return null;
  if(r.ua_hash && r.ua_hash !== P.sha(P.uaOf(request))) return null;   // токен украли и подставили в другой браузер — не пускаем
  return {user: r.portal_users, tokenHash: P.sha(tok)};
}

async function startSession(request, response, userId){
  const raw = require("node:crypto").randomBytes(32).toString("base64url");
  await sb("/portal_sessions", {method: "POST", headers: {prefer: "return=minimal"}, body: JSON.stringify({
    token_hash: P.sha(raw), user_id: userId, ua_hash: P.sha(P.uaOf(request)), ip: P.ipOf(request), expires_at: iso(Date.now() + P.SESSION_DAYS * 86400e3)
  })});
  // не больше MAX_SESSIONS устройств: старые выходят
  const all = await sb(`/portal_sessions?user_id=eq.${userId}&select=token_hash,created_at&order=created_at.desc&limit=20`);
  const drop = (all || []).slice(P.MAX_SESSIONS).map(x => x.token_hash);
  if(drop.length) await sb(`/portal_sessions?token_hash=in.(${drop.map(q).join(",")})`, {method: "DELETE", headers: {prefer: "return=minimal"}}).catch(() => {});
  response.setHeader("set-cookie", P.sessionCookie(raw));
}

const pubUser = u => ({id: u.id, name: u.name || "", email: u.email, phone: u.phone || "", status: u.status, code: P.codeOf(u.id), verified: !!u.email_verified_at, tg: !!u.chat_id});

async function issueToken(userId, kind, ttlMs){
  const raw = crypto.randomBytes(32).toString("base64url");
  await sb("/portal_tokens", {method: "POST", headers: {prefer: "return=minimal"}, body: JSON.stringify({token_hash: P.sha(raw), user_id: userId, kind, expires_at: iso(Date.now() + ttlMs)})});
  return raw;
}
async function takeToken(raw, kind){
  if(!raw || String(raw).length < 20) return null;
  const rows = await sb(`/portal_tokens?token_hash=eq.${P.sha(raw)}&kind=eq.${kind}&select=user_id,expires_at,used_at&limit=1`);
  const r = rows && rows[0];
  if(!r || r.used_at || Date.parse(r.expires_at) < Date.now()) return null;
  await sb(`/portal_tokens?token_hash=eq.${P.sha(raw)}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({used_at: iso(Date.now())})});
  return r.user_id;
}
const MAIL_ON = () => mail.configured();

// ---------- публичные лоты: ссылки на фото шифруются, VIN маскируется ----------
function publicLot(l, userId){
  const imgs = (Array.isArray(l.images) ? l.images : []).filter(u => /^https:\/\//i.test(u)).slice(0, 40)
    .map(u => `/api/portal?action=img&t=${P.sealImage(u, userId)}`);
  return {
    pid: P.seal({id: l.id}, userId, 3 * 3600), title: l.title || [l.year, l.make, l.model, l.trim].filter(Boolean).join(" "),
    year: l.year || null, make: l.make || "", model: l.model || "", odometer: l.odometer || null, odometerUnit: l.odometerUnit || "mi",
    color: l.color || "", grade: l.grade || "", location: l.location || "", saleDate: l.saleDate || null, price: l.price || null, priceKind: l.priceKind || "",
    condition: l.condition || "", damages: l.damages || [], vin: manheim.maskVin(l.vin), images: imgs
  };
}

async function capOk(userId, kind, ip){
  const n = await supabase.count("portal_events", {user_id: `eq.${userId}`, kind: `eq.${kind}`, at: `gte.${iso(Date.now() - 86400e3)}`});
  if(n >= P.CAPS[kind]){
    await logEvent(userId, "flag", `cap:${kind}:${n}`, ip);
    if(P.rate("flagmsg:" + userId, 1, 6 * 3600e3)){
      cl.notifyManager(sb, "msg", `⚠️ <b>Кабинет Manheim</b>: клиент превысил суточный лимит просмотров (${kind}: ${n}). Похоже на выкачивание данных. Проверьте в админке → «Кабинет Manheim».`).catch(() => {});
    }
    return false;
  }
  return true;
}

module.exports = async function handler(request, response){
  const query = getQuery(request);
  const action = query.get("action") || "";
  const ip = P.ipOf(request);
  try{
    // ----- админские действия -----
    if(action.startsWith("admin_")){
      if(!await require("../server/managers").gate(request, response, "portal")) return;
      if((action === "admin_delete" || action === "admin_reset") && !isAuthenticated(request)) return J(response, 403, {ok: false, error: "Это может только администратор"});
      if(action === "admin_users"){
        const users = await sb(`/portal_users?status=neq.none&select=id,email,name,phone,birth_date,status,notes,reg_ip,created_at,approved_at,last_login_at,login_count,email_verified_at,terms_version,terms_accepted_at,chat_id&order=created_at.desc&limit=1000`);
        const noReq = await supabase.count("portal_users", {status: "eq.none"}).catch(() => 0);
        const ev = await sb(`/portal_events?at=gte.${iso(Date.now() - 7 * 86400e3)}&select=user_id,kind&limit=30000`).catch(() => []);
        const agg = {};
        for(const e of ev || []){ const a = agg[e.user_id] || (agg[e.user_id] = {lot: 0, list: 0, flag: 0}); if(a[e.kind] !== undefined) a[e.kind]++; }
        return J(response, 200, {ok: true, configured: manheim.configured(), mail: mail.configured(), accounts: noReq, users: (users || []).map(u => ({...u, tg: !!u.chat_id, code: P.codeOf(u.id), week: agg[u.id] || {lot: 0, list: 0, flag: 0}}))});
      }
      const body = request.method === "POST" ? await readBody(request) : {};
      const id = String(body.id || query.get("id") || "");
      if(!/^[0-9a-f-]{36}$/i.test(id)) return J(response, 400, {ok: false, error: "bad id"});
      if(action === "admin_user"){
        const [u, events, sess] = await Promise.all([
          sb(`/portal_users?id=eq.${id}&select=*&limit=1`),
          sb(`/portal_events?user_id=eq.${id}&select=kind,ref,ip,at&order=at.desc&limit=150`),
          sb(`/portal_sessions?user_id=eq.${id}&select=ip,created_at,expires_at`)
        ]);
        if(!u || !u[0]) return J(response, 404, {ok: false, error: "not found"});
        const {pass_hash, ...user} = u[0];
        return J(response, 200, {ok: true, user: {...user, code: P.codeOf(id)}, events: events || [], sessions: sess || []});
      }
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(action === "admin_set"){
        const patch = {};
        if(["pending", "approved", "blocked"].includes(body.status)){ patch.status = body.status; if(body.status === "approved") patch.approved_at = iso(Date.now()); }
        if(typeof body.notes === "string") patch.notes = body.notes.slice(0, 2000);
        if(body.verified === true) patch.email_verified_at = iso(Date.now());
        if(!Object.keys(patch).length) return J(response, 400, {ok: false, error: "nothing to change"});
        await sb(`/portal_users?id=eq.${id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify(patch)});
        if(patch.status === "blocked" || patch.status === "pending") await sb(`/portal_sessions?user_id=eq.${id}`, {method: "DELETE", headers: {prefer: "return=minimal"}}).catch(() => {});
        return J(response, 200, {ok: true});
      }
      if(action === "admin_mail"){
        const [u] = await sb(`/portal_users?id=eq.${id}&select=email,lang&limit=1`);
        if(!u) return J(response, 404, {ok: false, error: "not found"});
        const sent = await mail.sendVerify(u.email, u.lang || "ru", await issueToken(id, "verify", 48 * 3600e3));
        return J(response, 200, {ok: true, sent: !!sent, to: u.email, error: sent ? "" : mail.lastError()});
      }
      if(action === "admin_reset"){
        const pw = require("node:crypto").randomBytes(9).toString("base64url").replace(/[-_]/g, "x").slice(0, 10) + "7";
        await sb(`/portal_users?id=eq.${id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({pass_hash: P.hashPassword(pw), fail_count: 0, locked_until: null})});
        await sb(`/portal_sessions?user_id=eq.${id}`, {method: "DELETE", headers: {prefer: "return=minimal"}}).catch(() => {});
        return J(response, 200, {ok: true, password: pw});
      }
      if(action === "admin_delete"){
        await sb(`/portal_users?id=eq.${id}`, {method: "DELETE", headers: {prefer: "return=minimal"}});
        return J(response, 200, {ok: true});
      }
      return J(response, 400, {ok: false, error: "unknown action"});
    }

    // ----- регистрация -----
    if(action === "register"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("reg:" + ip, 5, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      if(body.website) return J(response, 200, {ok: true});          // ловушка для ботов: настоящее поле скрыто
      const v = P.validateRegistration(body);
      if(!v.ok) return J(response, 400, {ok: false, error: "invalid", fields: v.errors});
      const dupe = await sb(`/portal_users?email=eq.${q(v.value.email)}&select=id,status,email_verified_at&limit=1`);
      if(dupe && dupe[0]){
        // «занятая» почта без заявки и без подтверждения — захват чужого адреса: освобождаем (владелец почты подтвердит её письмом)
        if(MAIL_ON() && dupe[0].status === "none" && !dupe[0].email_verified_at) await sb(`/portal_users?id=eq.${dupe[0].id}`, {method: "DELETE", headers: {prefer: "return=minimal"}});
        else return J(response, 409, {ok: false, error: "exists"});
      }
      const recent = await supabase.count("portal_users", {reg_ip: `eq.${ip}`, created_at: `gte.${iso(Date.now() - 86400e3)}`}).catch(() => 0);
      if(ip && recent >= 5) return J(response, 429, {ok: false, error: "too_many"});
      const u = await supabase.create("portal_users", {email: v.value.email, name: v.value.name, phone: v.value.phone, birth_date: v.value.birth, pass_hash: P.hashPassword(v.value.password), reg_ip: ip, reg_ua: P.uaOf(request), lang: v.value.lang, terms_version: P.TERMS_VERSION, terms_accepted_at: iso(Date.now()), terms_ip: ip});
      const idn = await A.giveIdentity(u.id, body.token, v.value.lang).catch(() => ({ok: true, token: ""}));
      if(!idn.ok){ await sb(`/portal_users?id=eq.${u.id}`, {method: "DELETE", headers: {prefer: "return=minimal"}}); return J(response, 409, {ok: false, error: "has_account", email: A.maskEmail(idn.email)}); }
      if(MAIL_ON()){ try{ await mail.sendVerify(v.value.email, v.value.lang, await issueToken(u.id, "verify", 48 * 3600e3)); }catch(_){} }
      await startSession(request, response, u.id);
      cl.notifyManager(sb, "msg", `📝 <b>Новая заявка в кабинет Manheim</b>\n${cl.esc(v.value.name)} · ${cl.esc(v.value.phone)}\n${cl.esc(v.value.email)}\nРодился: ${v.value.birth}\n\nОдобрить или заблокировать — в админке → «Кабинет Manheim».`, [{text: "Открыть админку", url: "https://apexauto.md/admin"}]).catch(() => {});
      return J(response, 200, {ok: true, user: pubUser({...u, status: "pending", chat_id: idn.chat}), token: idn.token || ""});
    }

    // ----- вход -----
    if(action === "login"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("login:" + ip, 12, 10 * 60e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      const rows = email ? await sb(`/portal_users?email=eq.${q(email)}&select=*&limit=1`) : [];
      const u = rows && rows[0];
      if(u && u.locked_until && Date.parse(u.locked_until) > Date.now()) return J(response, 429, {ok: false, error: "locked"});
      const ok = P.verifyPassword(String(body.password || ""), u ? u.pass_hash : P.DUMMY_HASH);
      if(!u || !ok){
        if(u){
          const f = (u.fail_count || 0) + 1;
          await sb(`/portal_users?id=eq.${u.id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify(f >= 5 ? {fail_count: 0, locked_until: iso(Date.now() + 15 * 60e3)} : {fail_count: f})}).catch(() => {});
        }
        return J(response, 401, {ok: false, error: "bad_credentials"});
      }
      if(u.status === "blocked") return J(response, 403, {ok: false, error: "blocked"});
      await sb(`/portal_users?id=eq.${u.id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({fail_count: 0, locked_until: null, last_login_at: iso(Date.now()), login_count: (u.login_count || 0) + 1})}).catch(() => {});
      await startSession(request, response, u.id);
      logEvent(u.id, "login", null, ip);
      const tok = await A.ensureIdentity(u);
      if(tok){ await A.adoptDeviceToken({...u, alert_token: tok}, String(body.token || "")); }
      const fresh = (await sb(`/portal_users?id=eq.${u.id}&select=*&limit=1`).catch(() => null) || [])[0] || u;
      return J(response, 200, {ok: true, user: pubUser(fresh), token: fresh.alert_token || tok || ""});
    }

    // ----- подтверждение почты по ссылке из письма -----
    if(action === "verify"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("vfy:" + ip, 20, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      const uid = await takeToken(body.token, "verify");
      if(!uid) return J(response, 400, {ok: false, error: "bad_token"});
      await sb(`/portal_users?id=eq.${uid}&email_verified_at=is.null`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({email_verified_at: iso(Date.now())})});
      return J(response, 200, {ok: true});
    }
    // ----- «забыли пароль»: всегда отвечаем одинаково, чтобы нельзя было узнать, есть ли такая почта -----
    if(action === "forgot"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("fg:" + ip, 6, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      const email = String(body.email || "").trim().toLowerCase();
      if(MAIL_ON() && email && P.rate("fgm:" + email, 3, 3600e3)){
        const rows = await sb(`/portal_users?email=eq.${q(email)}&select=id,lang&limit=1`);
        const u = rows && rows[0];
        if(u && u.id){ try{ await mail.sendReset(email, ["ro", "en"].includes(String(body.lang)) ? String(body.lang) : (u.lang || "ru"), await issueToken(u.id, "reset", 3600e3)); }catch(_){} }
      }
      return J(response, 200, {ok: true, mail: MAIL_ON()});
    }
    if(action === "reset"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("rst:" + ip, 10, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      const pw = String(body.password || "");
      if(!P.okPassword(pw, "")) return J(response, 400, {ok: false, error: "invalid", fields: {password: "password"}});
      const uid = await takeToken(body.token, "reset");
      if(!uid) return J(response, 400, {ok: false, error: "bad_token"});
      await sb(`/portal_users?id=eq.${uid}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({pass_hash: P.hashPassword(pw), fail_count: 0, locked_until: null, email_verified_at: iso(Date.now())})});   // дошла ссылка из письма — почта подтверждена
      await sb(`/portal_sessions?user_id=eq.${uid}`, {method: "DELETE", headers: {prefer: "return=minimal"}}).catch(() => {});
      return J(response, 200, {ok: true});
    }

    // ----- вход по Telegram-токену устройства (кабинет → Manheim без второго логина) -----
    if(action === "tg_enter"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("tge:" + ip, 40, 10 * 60e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      const info = await A.tokenInfo(String(body.token || ""));
      if(!info || !info.chat) return J(response, 200, {ok: true, tg: false, account: false});
      const u = await A.byChat(info.chat);
      if(!u){
        const M = await sb(`/alert_meta?k=in.(${["tgname", "profile", "phone"].map(x => q(x + ":" + info.chat)).join(",")})&select=k,v`).catch(() => []);
        const m = {}; for(const r of M || []) m[String(r.k).split(":")[0]] = r.v || {};
        return J(response, 200, {ok: true, tg: true, account: false, name: (m.profile && m.profile.name) || (m.tgname && m.tgname.n) || "", phone: m.phone && m.phone.n ? "+" + m.phone.n : ((m.profile && m.profile.phone) || "")});
      }
      if(u.status === "blocked") return J(response, 403, {ok: false, error: "blocked"});
      await startSession(request, response, u.id);
      sb(`/portal_users?id=eq.${u.id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({last_login_at: iso(Date.now()), login_count: (u.login_count || 0) + 1})}).catch(() => {});
      logEvent(u.id, "login", "telegram", ip);
      return J(response, 200, {ok: true, tg: true, account: true, user: pubUser(u), token: u.alert_token || String(body.token)});
    }
    // ----- «добавить вход по почте» из кабинета (Telegram или просто устройство) -----
    if(action === "link_email"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(!P.rate("lnk:" + ip, 8, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      if(body.website) return J(response, 200, {ok: true});
      const email = String(body.email || "").trim().toLowerCase(), pw = String(body.password || ""), err = {};
      if(!P.EMAIL_RE.test(email) || email.length > 120) err.email = "email";
      if(!P.okPassword(pw, email)) err.password = "password";
      if(!(body.consent === true || body.consent === "true")) err.consent = "consent";
      if(Object.keys(err).length) return J(response, 400, {ok: false, error: "invalid", fields: err});
      const lang = ["ru", "ro", "en"].includes(String(body.lang)) ? String(body.lang) : "ru";
      const dupe = await sb(`/portal_users?email=eq.${q(email)}&select=id,status,email_verified_at&limit=1`);
      if(dupe && dupe[0]){
        if(MAIL_ON() && dupe[0].status === "none" && !dupe[0].email_verified_at) await sb(`/portal_users?id=eq.${dupe[0].id}`, {method: "DELETE", headers: {prefer: "return=minimal"}});
        else return J(response, 409, {ok: false, error: "exists"});
      }
      const info = await A.tokenInfo(String(body.token || ""));
      const mine = info && info.chat ? await A.byChat(info.chat) : null;
      if(mine) return J(response, 409, {ok: false, error: "has_account", email: A.maskEmail(mine.email)});
      const u = await supabase.create("portal_users", {email, name: String(body.name || "").slice(0, 80), phone: "", birth_date: null, pass_hash: P.hashPassword(pw), status: "none", reg_ip: ip, reg_ua: P.uaOf(request), lang});
      const idn = await A.giveIdentity(u.id, String(body.token || ""), lang).catch(() => ({ok: false}));
      if(!idn.ok){ await sb(`/portal_users?id=eq.${u.id}`, {method: "DELETE", headers: {prefer: "return=minimal"}}).catch(() => {}); return J(response, 409, {ok: false, error: "has_account"}); }
      if(MAIL_ON()){ try{ await mail.sendVerify(email, lang, await issueToken(u.id, "verify", 48 * 3600e3)); }catch(_){} }
      await startSession(request, response, u.id);
      return J(response, 200, {ok: true, user: pubUser({...u, chat_id: idn.chat}), token: idn.token});
    }

    // ----- всё остальное — только по сессии -----
    const sess = await getSession(request);
    if(action === "logout"){
      if(sess) await sb(`/portal_sessions?token_hash=eq.${sess.tokenHash}`, {method: "DELETE", headers: {prefer: "return=minimal"}}).catch(() => {});
      response.setHeader("set-cookie", P.clearCookie());
      return J(response, 200, {ok: true});
    }
    if(action === "me"){
      if(!sess) return J(response, 200, {ok: true, user: null});
      const tok = await A.ensureIdentity(sess.user);
      return J(response, 200, {ok: true, user: pubUser(sess.user), manheim: manheim.configured(), mailOn: MAIL_ON(), token: sess.user.alert_token || tok || ""});
    }
    if(!sess) return J(response, 401, {ok: false, error: "auth"});
    const user = sess.user;
    if(action === "resend"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(user.email_verified_at || !MAIL_ON()) return J(response, 200, {ok: true});
      if(!P.rate("rsd:" + user.id, 3, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      await mail.sendVerify(user.email, user.lang || "ru", await issueToken(user.id, "verify", 48 * 3600e3));
      return J(response, 200, {ok: true});
    }
    if(action === "request_access"){
      if(request.method !== "POST") return methodNotAllowed(response, ["POST"]);
      if(user.status !== "none") return J(response, 200, {ok: true, user: pubUser(user)});
      if(!P.rate("rqa:" + user.id, 6, 3600e3)) return J(response, 429, {ok: false, error: "too_many"});
      const body = await readBody(request);
      const v = P.validateRegistration({...body, email: user.email, password: "Aa1" + "x".repeat(8)});
      const f = {...v.errors}; delete f.email; delete f.password;
      if(Object.keys(f).length) return J(response, 400, {ok: false, error: "invalid", fields: f});
      await sb(`/portal_users?id=eq.${user.id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({name: v.value.name, phone: v.value.phone, birth_date: v.value.birth, status: "pending", terms_version: P.TERMS_VERSION, terms_accepted_at: iso(Date.now()), terms_ip: ip})});
      cl.notifyManager(sb, "msg", `📝 <b>Заявка на доступ к Manheim</b> (клиент уже в личном кабинете)\n${cl.esc(v.value.name)} · ${cl.esc(v.value.phone)}\n${cl.esc(user.email)}${user.chat_id ? "\n✈️ Telegram подключён" : ""}\nРодился: ${v.value.birth}\n\nОдобрить или заблокировать — в админке → «Кабинет Manheim».`, [{text: "Открыть админку", url: "https://apexauto.md/admin"}]).catch(() => {});
      return J(response, 200, {ok: true, user: pubUser({...user, ...{name: v.value.name, phone: v.value.phone}, status: "pending"})});
    }
    if(!user.email) return J(response, 403, {ok: false, error: "none"});   // Manheim — только при подключённой почте (Telegram сам по себе доступа не даёт)
    if(user.status !== "approved") return J(response, 403, {ok: false, error: user.status === "blocked" ? "blocked" : user.status === "none" ? "none" : "pending"});
    if(MAIL_ON() && !user.email_verified_at) return J(response, 403, {ok: false, error: "verify"});

    if(action === "img"){
      if(!P.rate("img:" + user.id, 150, 60e3)) return J(response, 429, {ok: false, error: "slow_down"});
      if(!P.rate("imgday:" + user.id, P.CAPS.img, 86400e3)) return J(response, 429, {ok: false, error: "cap"});
      const fetchSite = String(request.headers["sec-fetch-site"] || "");
      if(fetchSite && fetchSite !== "same-origin") return J(response, 403, {ok: false, error: "hotlink"});
      if(P.isBot(request)) return J(response, 403, {ok: false, error: "bot"});
      const src = P.openImage(query.get("t"), user.id);
      if(!src) return J(response, 404, {ok: false, error: "gone"});
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
      let buf;
      try{
        const r = await fetch(src, {signal: ctl.signal, redirect: "follow"});
        if(!r.ok || !/^image\//i.test(r.headers.get("content-type") || "")) return J(response, 502, {ok: false, error: "source"});
        buf = Buffer.from(await r.arrayBuffer());
        if(buf.length > 15 * 1024 * 1024) return J(response, 502, {ok: false, error: "source"});
      }finally{ clearTimeout(timer); }
      const out = await P.watermark(buf, user.id);
      response.status(200);
      response.setHeader("content-type", "image/webp");
      response.setHeader("cache-control", "private, max-age=1800");
      response.setHeader("x-robots-tag", "noindex, nofollow");
      response.setHeader("content-disposition", 'inline; filename="apex-auto.webp"');
      response.end(out);
      return;
    }

    if(action === "list" || action === "lot"){
      if(P.isBot(request)){ logEvent(user.id, "flag", "bot-ua", ip); return J(response, 403, {ok: false, error: "bot"}); }
      if(!P.rate("api:" + user.id, 60, 60e3)) return J(response, 429, {ok: false, error: "slow_down"});
      if(!manheim.configured()) return J(response, 200, {ok: true, connected: false, items: [], total: 0});
      const kind = action === "list" ? "list" : "lot";
      if(!(await capOk(user.id, kind, ip))) return J(response, 429, {ok: false, error: "cap"});
      try{
        if(action === "list"){
          const params = Object.fromEntries([...query.entries()].filter(([k]) => k !== "action"));
          const r = await manheim.fetchSearch(params);
          logEvent(user.id, "list", JSON.stringify(params).slice(0, 180), ip);
          return J(response, 200, {ok: true, connected: true, total: r.total || (r.items || []).length, items: (r.items || []).map(l => publicLot(l, user.id))});
        }
        const ref = P.unseal(query.get("pid"), user.id);
        if(!ref || !ref.id) return J(response, 404, {ok: false, error: "gone"});
        const l = await manheim.fetchDetail(ref.id);
        logEvent(user.id, "lot", `${l.year || ""} ${l.make || ""} ${l.model || ""}`.trim() + ` #${String(l.id).slice(-6)}`, ip);
        return J(response, 200, {ok: true, lot: publicLot(l, user.id)});
      }catch(e){
        if(e && e.code === "not_configured") return J(response, 200, {ok: true, connected: false, items: [], total: 0});
        throw e;
      }
    }
    return J(response, 400, {ok: false, error: "unknown action"});
  }catch(e){
    if(missing(e)) return J(response, 503, {ok: false, error: "not_ready"});
    console.error("portal", action, e && e.message);
    return J(response, 500, {ok: false, error: "server"});
  }
};
