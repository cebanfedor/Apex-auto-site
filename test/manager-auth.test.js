const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ADMIN_PASSWORD = "owner-password"; process.env.SUPABASE_URL = "http://sb"; process.env.SUPABASE_SERVICE_ROLE_KEY = "x";
const supabase = require("../server/supabase");
let rows = [], seq = 0;
supabase.list = async (_, q) => rows.filter(r => !q.id || q.id === `eq.${r.id}`);
supabase.create = async (_, r) => { rows.push({id: ++seq, ...r}); return rows.at(-1); };
supabase.update = async (_, id, p) => Object.assign(rows.find(r => r.id === id), p);
supabase.remove = async (_, id) => { rows = rows.filter(r => r.id !== id); };
const auth = require("../server/auth"), managers = require("../server/managers");
const req = cookie => ({headers: {cookie}});

test("менеджер — не админ; сессия гаснет после смены пароля и удаления", async () => {
  assert.deepEqual(await managers.manage({action: "add", name: "Ион", password: "first-password"}), {});
  const m = await managers.byPassword("first-password"), token = managers.createCookie(m).split(";")[0];
  assert.deepEqual(await managers.session(req(token)), {role: "manager", id: 1, name: "Ион"});
  assert.equal(auth.isAuthenticated(req(token)), false);
  assert.equal(auth.isAuthenticated(req(token.replace("apex_manager_session", auth.COOKIE_NAME))), false);
  await managers.manage({action: "password", id: 1, password: "second-password"});
  assert.equal(await managers.session(req(token)), null);
  const again = managers.createCookie(await managers.byPassword("second-password")).split(";")[0];
  await managers.manage({action: "remove", id: 1});
  assert.equal(await managers.session(req(again)), null);
});

test("пароли: короткий, админский и чужой не принимаются", async () => {
  await managers.manage({action: "add", name: "А", password: "same-password"});
  for(const password of ["1234", "owner-password", "same-password"])
    assert.ok((await managers.manage({action: "add", name: "Б", password})).error, password);
});
