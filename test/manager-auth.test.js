const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ADMIN_PASSWORD = "owner-password"; process.env.MANAGER_PASSWORD = "manager-password";
const auth = require("../server/auth");
const req = cookie => ({headers: {cookie}});

test("менеджер не проходит как админ, даже подставив свою cookie под админское имя", () => {
  const token = auth.createManagerCookie().split(";")[0];
  assert.equal(auth.roleOf(req(token)), "manager");
  assert.equal(auth.isAuthenticated(req(token)), false);
  assert.equal(auth.isAuthenticated(req(token.replace("apex_manager_session", auth.COOKIE_NAME))), false);
  assert.equal(auth.roleOf(req(auth.createSessionCookie().split(";")[0])), "admin");
});

test("смена пароля менеджера закрывает сессии; пароль, равный админскому или короткий, не работает", () => {
  const token = auth.createManagerCookie().split(";")[0];
  process.env.MANAGER_PASSWORD = "another-password";
  assert.equal(auth.roleOf(req(token)), null);
  for(const bad of ["owner-password", "1234", ""]){ process.env.MANAGER_PASSWORD = bad; assert.equal(auth.verifyManagerPassword(bad), false); }
});
