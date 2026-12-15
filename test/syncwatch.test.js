const test = require("node:test"), assert = require("node:assert");
const w = require("../server/syncwatch");

const NOW = Date.parse("2026-12-15T10:00:00Z");   // 12:00 по Кишинёву
const ago = min => new Date(NOW - min * 60e3).toISOString();
const healthy = () => ({main: {last_run: {at: ago(3), ok: true}, last_closed: {at: ago(5)}, last_settle: {at: ago(8)}}, sold: {at: ago(6)}, a429: null});

test("syncwatch: всё свежее — проблем нет", () => {
  assert.deepStrictEqual(w.evaluate(healthy(), NOW), {});
});

test("syncwatch: синк стоит дольше нормы — проблема sync, стадия попадает в текст", () => {
  const s = healthy(); s.main.last_run = {at: ago(80), ok: false, stage: "purge"};
  const p = w.evaluate(s, NOW);
  assert.deepStrictEqual(Object.keys(p), ["sync"]);
  assert.match(p.sync, /80 мин/); assert.match(p.sync, /purge/);
});

test("syncwatch: settle/sold допускают больший простой, метки нет — не шумим", () => {
  const s = healthy(); s.main.last_settle = {at: ago(60)}; s.sold = null; delete s.main.last_settle;
  assert.deepStrictEqual(w.evaluate(s, NOW), {});
  s.main.last_settle = {at: ago(100)};
  assert.deepStrictEqual(Object.keys(w.evaluate(s, NOW)), ["settle"]);
});

test("syncwatch: лимит провайдера активен — только пока пауза впереди", () => {
  const s = healthy(); s.a429 = {at: ago(10), retryAfter: "3000", breakerUntil: new Date(NOW + 40 * 60e3).toISOString()};
  assert.ok(w.evaluate(s, NOW).limit);
  s.a429.breakerUntil = new Date(NOW - 60e3).toISOString();
  assert.strictEqual(w.evaluate(s, NOW).limit, undefined);
});

test("syncwatch: новая проблема → одно сообщение, повтор в тот же час молчит, через 6 ч — напоминание, потом «починилось»", () => {
  const p = {sync: "x"};
  let d = w.decide(p, null, NOW);
  assert.strictEqual(d.send, "new");
  d = w.decide(p, {open: d.open}, NOW + 3 * 60e3);
  assert.strictEqual(d.send, null);
  const st = {open: {sync: {since: NOW, sent: NOW}}};
  assert.strictEqual(w.decide(p, st, NOW + w.REMIND_MS + 60e3).send, "remind");
  // ночью (03:00 по Кишинёву) напоминаний нет
  const night = Date.parse("2026-12-16T01:00:00Z");
  assert.strictEqual(w.decide(p, {open: {sync: {since: NOW, sent: NOW}}}, night).send, null);
  const rec = w.decide({}, {open: {sync: {since: NOW, sent: NOW}}}, NOW + 50 * 60e3);
  assert.strictEqual(rec.send, "recovered");
  assert.deepStrictEqual(rec.open, {});
  assert.match(w.message("recovered", {}, rec.since, NOW + 50 * 60e3), /50 мин/);
});

test("syncwatch: добавилась вторая проблема — новое сообщение со списком обеих", () => {
  const st = {open: {sync: {since: NOW, sent: NOW}}};
  const d = w.decide({sync: "a", limit: "b"}, st, NOW + 10 * 60e3);
  assert.strictEqual(d.send, "new");
  const m = w.message("new", {sync: "a", limit: "b"}, null, NOW);
  assert.match(m, /лимит провайдера/); assert.match(m, /синк лотов/);
});

test("syncwatch.run: пишет менеджеру и запоминает состояние; нет данных базы — молчит", async () => {
  const writes = [];
  const sb = async (path, opts) => {
    if(opts && opts.method === "POST") { writes.push(path); return null; }
    if(/api_sync_state/.test(path)) return [{v: {last_run: {at: ago(90)}, last_closed: {at: ago(5)}}}];
    return [];
  };
  const cl = require("../server/clients");
  const orig = cl.notifyManager; let sent = 0;
  cl.notifyManager = async () => { sent++; return true; };
  try{
    const out = {};
    const r = await w.run(sb, out, NOW);
    assert.deepStrictEqual(Object.keys(r.problems), ["sync"]);
    assert.strictEqual(sent, 1); assert.ok(writes.some(x => /alert_meta/.test(x)));
    const out2 = {};
    assert.strictEqual(await w.run(async () => [], out2, NOW), null);
    assert.strictEqual(out2.watch, "no_state"); assert.strictEqual(sent, 1);
  }finally{ cl.notifyManager = orig; }
});

test("syncwatch: причина пропуска попадает в текст проблемы", () => {
  const s = healthy(); s.sold = {at: ago(200)}; s.skips = {sold: {at: ago(7), why: "sync running"}};
  const p = w.evaluate(s, NOW);
  assert.match(p.sold, /пропущена: sync running/);
  s.skips.sold.at = ago(300);   // старая запись — не показываем
  assert.doesNotMatch(w.evaluate(s, NOW).sold, /пропущена/);
});
