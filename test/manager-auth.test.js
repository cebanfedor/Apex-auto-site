const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ADMIN_PASSWORD = "owner-password"; process.env.SUPABASE_URL = "http://sb"; process.env.SUPABASE_SERVICE_ROLE_KEY = "x";
const supabase = require("../server/supabase");
let rows = [], seq = 0;
let owner = null;
supabase.upsert = async (_, r) => { owner = r; return r; };
supabase.list = async (t, q) => t === "crm_owner" ? (owner ? [owner] : []) : rows.filter(r => !q.id || q.id === `eq.${r.id}`);
supabase.create = async (_, r) => { rows.push({id: ++seq, ...r}); return rows.at(-1); };
supabase.update = async (_, id, p) => Object.assign(rows.find(r => r.id === id), p);
supabase.remove = async (_, id) => { rows = rows.filter(r => r.id !== id); };
const auth = require("../server/auth"), managers = require("../server/managers");
const req = cookie => ({headers: {cookie}});

test("менеджер — не админ; сессия гаснет после смены пароля и удаления", async () => {
  assert.deepEqual(await managers.manage({action: "add", name: "Ион", login: "Ion", password: "first-password"}), {});
  assert.equal(await managers.signIn("ion", "wrong-password"), null);
  assert.equal(await managers.signIn("", "first-password"), null);
  const m = (await managers.signIn(" ION ", "first-password")).manager, token = managers.createCookie(m).split(";")[0];
  assert.deepEqual(await managers.session(req(token)), {role: "manager", id: 1, name: "Ион", pages: []});
  assert.equal(auth.isAuthenticated(req(token)), false);
  assert.equal(auth.isAuthenticated(req(token.replace("apex_manager_session", auth.COOKIE_NAME))), false);
  await managers.manage({action: "password", id: 1, password: "second-password"});
  assert.equal(await managers.session(req(token)), null);
  const again = managers.createCookie((await managers.signIn("ion", "second-password")).manager).split(";")[0];
  await managers.manage({action: "remove", id: 1});
  assert.equal(await managers.session(req(again)), null);
});

test("владелец входит без логина или «admin»; занятый логин и короткий пароль не принимаются", async () => {
  for(const login of ["", "admin", "Admin"]) assert.deepEqual(await managers.signIn(login, "owner-password"), {role: "admin"});
  assert.equal(await managers.signIn("ion", "owner-password"), null);
  await managers.manage({action: "add", name: "А", login: "anna", password: "same-password"});
  for(const [login, password] of [["anna", "good-password"], ["admin", "good-password"], ["я", "good-password"], ["boris", "1234"]])
    assert.ok((await managers.manage({action: "add", name: "Б", login, password})).error, login);
});

test("Настройки: владелец меняет логин и пароль — старые из env перестают работать; менеджер меняет только пароль", async () => {
  const boss = {role: "admin"};
  assert.ok((await managers.changeAccount(boss, {current: "wrong", password: "new-owner-pass"})).error);
  assert.deepEqual(await managers.changeAccount(boss, {current: "owner-password", login: "Fedor", password: "new-owner-pass"}), {});
  assert.equal(await managers.signIn("admin", "owner-password"), null);
  assert.equal(await managers.signIn("", "new-owner-pass"), null);
  assert.deepEqual(await managers.signIn("fedor", "new-owner-pass"), {role: "admin"});
  assert.ok((await managers.manage({action: "add", name: "Х", login: "fedor", password: "password-123"})).error);

  await managers.manage({action: "add", name: "Вася", login: "vasya", password: "password-123"});
  const id = rows.at(-1).id, me = {role: "manager", id};
  assert.ok((await managers.changeAccount(me, {current: "nope-nope", password: "password-456"})).error);
  const done = await managers.changeAccount(me, {current: "password-123", password: "password-456", login: "hacker"});
  assert.equal(done.manager.login, "vasya");
  assert.deepEqual((await managers.manage({action: "update", id, name: "Василий", login: "vasile"})).renamed, {id, name: "Василий"});
  assert.equal((await managers.signIn("vasile", "password-456")).role, "manager");
});

test("доступ к разделам: только отмеченные, чтение соседних — без правки, удалять нельзя", async () => {
  await managers.manage({action: "add", name: "Г", login: "gate", password: "password-123", pages: ["leads", "нет-такой"]});
  const m = rows.at(-1);
  assert.deepEqual(m.pages, ["leads"]);
  const cookie = managers.createCookie(m).split(";")[0];
  const ask = async (method, page, read) => { let code = 200; const res = {status(c){ code = c; return res; }, setHeader(){}, json(){}};
    return (await managers.gate({method, headers: {cookie}}, res, page, read)) ? 200 : code; };
  assert.equal(await ask("GET", "leads"), 200);
  assert.equal(await ask("PATCH", "leads"), 200);
  assert.equal(await ask("DELETE", "leads"), 403);
  assert.equal(await ask("GET", "deals"), 403);
  assert.equal(await ask("GET", "customers", "leads"), 200);
  assert.equal(await ask("POST", "customers", "leads"), 403);
  await managers.manage({action: "update", id: m.id, name: "Г", login: "gate", pages: []});
  assert.equal(await ask("GET", "leads"), 403);
});
