// Закрытый кабинет Manheim (28.12.2026): пароли, проверка заявки, шифрованные ссылки на фото, водяной знак, защита API.
process.env.PORTAL_SECRET = "test-secret";
const test = require("node:test");
const assert = require("node:assert");
const P = require("../server/portal.js");
const handler = require("../api/portal.js");

test("регистрация: нормальные данные проходят, телефон приводится к +373", () => {
  const r = P.validateRegistration({email: "Ivan@Mail.MD", name: "Иван Петров", phone: "068 832 032", birth: "1990-05-01", password: "abcdefg1", consent: true, terms: true, lang: "ro"}, new Date("2026-12-28"));
  assert.ok(r.ok);
  assert.strictEqual(r.value.lang, "ro");
  assert.strictEqual(r.value.email, "ivan@mail.md");
  assert.strictEqual(r.value.phone, "+37368832032");
});
test("регистрация: нет согласия, младше 18, слабый пароль, кривая почта — отказ по полям", () => {
  const r = P.validateRegistration({email: "bad", name: "", phone: "1", birth: "2015-01-01", password: "12345678", consent: false}, new Date("2026-12-28"));
  assert.ok(!r.ok);
  for(const k of ["email", "name", "phone", "birth", "password", "consent", "terms"]) assert.ok(r.errors[k], k);
  assert.ok(P.validateRegistration({email: "a@b.md", name: "Аб", phone: "+37360000000", birth: "2008-12-29", password: "abcdefg1", consent: true, terms: true}, new Date("2026-12-28")).errors.birth, "17 лет и 364 дня");
  assert.ok(!P.validateRegistration({email: "a@b.md", name: "Аб", phone: "+37360000000", birth: "2008-12-28", password: "abcdefg1", consent: true, terms: true}, new Date("2026-12-28")).errors.birth, "ровно 18");
});
test("пароль: scrypt-хэш проверяется, чужой пароль не подходит", () => {
  const h = P.hashPassword("abc12345");
  assert.ok(h.startsWith("scrypt$"));
  assert.ok(P.verifyPassword("abc12345", h));
  assert.ok(!P.verifyPassword("abc12346", h));
});
test("ссылка на фото зашифрована, привязана к клиенту и протухает", () => {
  const url = "https://cdn.example.com/lot/1.jpg";
  const t = P.sealImage(url, "user-1");
  assert.ok(!t.includes("example"), "адрес источника не виден");
  assert.strictEqual(P.openImage(t, "user-1"), url);
  assert.strictEqual(P.openImage(t, "user-2"), null, "чужой клиент не откроет");
  assert.strictEqual(P.openImage(P.sealImage(url, "user-1", -5), "user-1"), null, "срок вышел");
  assert.strictEqual(P.openImage(t.slice(0, -4) + "AAAA", "user-1"), null, "подделка");
  assert.strictEqual(P.openImage(P.sealImage("http://insecure/x.jpg", "user-1"), "user-1"), null, "только https");
});
test("водяной знак: фото уменьшается до 1280, выходит webp, код клиента зависит от id", async () => {
  const sharp = require("sharp");
  const src = await sharp({create: {width: 3000, height: 2000, channels: 3, background: "#7a8896"}}).jpeg().toBuffer();
  const out = await P.watermark(src, "user-1");
  const m = await sharp(out).metadata();
  assert.strictEqual(m.format, "webp");
  assert.ok(m.width <= 1280 && m.height <= 1280);
  const plain = await sharp(src).resize({width: 1280, height: 1280, fit: "inside"}).webp({quality: 74}).toBuffer();
  assert.notDeepStrictEqual(out, plain, "знак наложен");
  assert.notStrictEqual(P.codeOf("user-1"), P.codeOf("user-2"));
  assert.match(await P.watermarkInfo(800, 600, "ABC123"), /ABC123/);
});
test("лимиты запросов: после порога отказ", () => {
  const k = "t:" + Math.random();
  for(let i = 0; i < 3; i++) assert.ok(P.rate(k, 3, 1000));
  assert.ok(!P.rate(k, 3, 1000));
});
test("боты по User-Agent распознаются", () => {
  const req = ua => ({headers: {"user-agent": ua}});
  assert.ok(P.isBot(req("python-requests/2.31")));
  assert.ok(P.isBot(req("")));
  assert.ok(!P.isBot(req("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1")));
});
function call(query, opts = {}){
  return new Promise(resolve => {
    const res = {h: {}, status(c){ this.c = c; return this; }, setHeader(k, v){ this.h[k.toLowerCase()] = v; }, json(b){ resolve({c: this.c, b, h: this.h}); }, end(){ resolve({c: this.c, h: this.h}); }};
    handler({method: opts.method || "GET", url: "/api/portal?" + query, headers: opts.headers || {}, body: opts.body}, res);
  });
}
test("API: без входа данные, фото и админка закрыты; неверная заявка отклоняется до базы", async () => {
  for(const q of ["action=list", "action=lot&pid=x", "action=img&t=x"]){
    const r = await call(q);
    assert.strictEqual(r.c, 401, q);
    assert.match(r.h["cache-control"], /no-store/);
    assert.match(r.h["x-robots-tag"], /noindex/);
  }
  assert.strictEqual((await call("action=admin_users")).c, 401);
  assert.strictEqual((await call("action=admin_set", {method: "POST", body: {id: "x"}})).c, 401);
  const bad = await call("action=register", {method: "POST", headers: {"x-forwarded-for": "9.9.9.9"}, body: {email: "x", password: "1"}});
  assert.strictEqual(bad.c, 400);
  assert.strictEqual(bad.b.error, "invalid");
  const bot = await call("action=register", {method: "POST", headers: {"x-forwarded-for": "9.9.9.8"}, body: {website: "http://spam"}});
  assert.strictEqual(bot.c, 200, "ловушка: бот получает «успех», в базу не пишем");
});

test("без принятия условий доступа регистрация невозможна", () => {
  const r = P.validateRegistration({email: "a@b.md", name: "Аб", phone: "+37360000000", birth: "1990-01-01", password: "abcdefg1", consent: true}, new Date("2026-12-28"));
  assert.ok(r.errors.terms);
});
test("письма: три языка, ссылка ведёт на /manheim, пароль не попадает в письмо", () => {
  const mail = require("../server/mail.js");
  for(const lang of ["ru", "ro", "en"]) for(const kind of ["verify", "reset"]){
    const m = mail.render(kind, lang, "https://apexauto.md/manheim?" + kind + "=T");
    assert.ok(m.subject && m.html.includes("apexauto.md/manheim?" + kind + "=T") && m.text.includes("T"));
  }
  assert.notStrictEqual(mail.render("verify", "ro", "u").subject, mail.render("verify", "en", "u").subject);
  assert.strictEqual(mail.configured(), false);
});
test("сброс пароля и подтверждение почты: плохие данные отклоняются до обращения к базе, «забыли пароль» отвечает одинаково", async () => {
  const f = await call("action=forgot", {method: "POST", headers: {"x-forwarded-for": "7.7.7.7"}, body: {email: "nobody@example.com"}});
  assert.strictEqual(f.c, 200); assert.strictEqual(f.b.ok, true);
  assert.strictEqual((await call("action=reset", {method: "POST", headers: {"x-forwarded-for": "7.7.7.6"}, body: {token: "x".repeat(40), password: "123"}})).c, 400);
  assert.strictEqual((await call("action=verify", {method: "POST", headers: {"x-forwarded-for": "7.7.7.5"}, body: {token: "short"}})).b.error, "bad_token");
});
test("страницы /manheim: для гостей индексируются и без данных; условия — на трёх языках", () => {
  const fs = require("node:fs"), path = require("node:path");
  const r = n => fs.readFileSync(path.join(__dirname, "..", n), "utf8");
  const m = r("manheim.html");
  assert.doesNotMatch(m, /noindex/);
  assert.match(m, /rel="canonical" href="https:\/\/apexauto.md\/manheim"/);
  assert.match(m, /<h1[^>]*>Авто с аукциона Manheim<\/h1>/);
  assert.match(m, /открыт только для зарегистрированных/);
  assert.doesNotMatch(m, /ptLotV1|"pid"/, "в HTML гостя нет ни одного лота");
  const t = r("portal-terms.html");
  for(const l of ["ru", "ro", "en"]) assert.match(t, new RegExp('<article data-l="' + l + '"'));
  assert.match(t, /Feduk\.USA/);
});

test("единый аккаунт: служебные ключи, маска почты, закрытые действия без токена/сессии", async () => {
  const A = require("../server/portal-account.js");
  assert.ok(A.synthId() < 0 && A.synthId() !== A.synthId());
  assert.strictEqual(A.maskEmail("fedor@gmail.com"), "fe•••@gmail.com");
  assert.ok(A.okToken("a".repeat(24)) && !A.okToken("short") && !A.okToken("a b".repeat(10)));
  const tg = await call("action=tg_enter", {method: "POST", headers: {"x-forwarded-for": "9.9.9.1"}, body: {token: "bad"}});
  assert.strictEqual(tg.b.account, false); assert.strictEqual(tg.b.tg, false);
  const ln = await call("action=link_email", {method: "POST", headers: {"x-forwarded-for": "9.9.9.2"}, body: {email: "no", password: "1", consent: false}});
  assert.strictEqual(ln.c, 400); assert.ok(ln.b.fields.email && ln.b.fields.password && ln.b.fields.consent);
  assert.strictEqual((await call("action=request_access", {method: "POST", headers: {"x-forwarded-for": "9.9.9.3"}, body: {}})).c, 401);
});
