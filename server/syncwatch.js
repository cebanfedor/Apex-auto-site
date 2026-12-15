// Сторож синка каталога (15.12.2026). Раз в тик alerts (каждые 3 мин) смотрит метки последних запусков кронов
// (api_sync_state k=main → last_run / last_closed / last_settle, alert_meta sold_sweep) и лимит провайдера
// (alert_meta api_429). Если что-то давно не отрабатывало — ОДНО сообщение менеджеру в Telegram (kind "watch"),
// напоминание не чаще раза в 6 ч (только 8–22 по Кишинёву), при восстановлении — «✅ снова работает».
// Читает только базу, провайдера не трогает. Чистая часть (evaluate/decide) — под тесты.
const cl = require("./clients");

// Допустимая «тишина» по каждому крону (мин). Кроны: sync */5 днём (ночью */2), closed и sold */10, settle */10.
// settle и sold под нагрузкой API пропускаются предохранителем — отсюда запас побольше.
const LIMITS = {sync: 45, closed: 45, settle: 90, sold: 90};
const LABEL = {
  sync: "синк лотов (каталог не обновляется)",
  closed: "закрытые торги → архив",
  settle: "сверка сыгравших лотов",
  sold: "цены проданных Copart",
  limit: "лимит запросов провайдера (auctionsapi)"
};
const REMIND_MS = 6 * 3600e3;

function chisinauHour(now){ return Number(new Date((now || Date.now()) + 2 * 3600e3).toISOString().slice(11, 13)); }
function hhmm(ts){ return new Date(ts + 2 * 3600e3).toISOString().slice(11, 16); }
function ageMin(at, now){ const t = Date.parse(at || ""); return Number.isFinite(t) ? Math.round((now - t) / 60e3) : null; }

// snap: {main: v api_sync_state, sold: v sold_sweep, a429: v api_429}. Возвращает {key: подробность}.
function skipNote(snap, key, now){
  const k = snap && snap.skips && snap.skips[key];
  if(!k || !k.at) return "";
  const a = ageMin(k.at, now);
  return a != null && a <= 60 ? ` · последняя попытка ${a} мин назад пропущена: ${String(k.why || "?").slice(0, 30)}` : "";
}

function evaluate(snap, now){
  const out = {}, main = (snap && snap.main) || {};
  const marks = {sync: main.last_run && main.last_run.at, closed: main.last_closed && main.last_closed.at, settle: main.last_settle && main.last_settle.at, sold: snap && snap.sold && snap.sold.at};
  for(const k of Object.keys(LIMITS)){
    const a = ageMin(marks[k], now);
    if(a == null){ if(k === "sync" || k === "closed") out[k] = "меток запуска нет"; continue; }   // у settle/sold метки может ещё не быть — не шумим
    if(a > LIMITS[k]) out[k] = `последний запуск ${a >= 120 ? Math.round(a / 60) + " ч" : a + " мин"} назад` + skipNote(snap, k, now) + (k === "sync" && main.last_run && main.last_run.ok === false ? ` (стадия: ${String(main.last_run.stage || main.last_run.failedAt || "?").slice(0, 40)})` : "");
  }
  const b = snap && snap.a429;
  if(b){
    const until = Date.parse(b.breakerUntil || ""), at = Date.parse(b.at || "");
    if(Number.isFinite(until) && until > now && Number.isFinite(at) && now - at < 3 * 3600e3) out.limit = `ответ 429, пауза до ${hhmm(until)} (Кишинёв)${b.retryAfter ? `, Retry-After ${String(b.retryAfter).slice(0, 12)}` : ""}`;
  }
  return out;
}

// st: {open:{key:{since,sent}}} → что делать. Чистая функция.
function decide(problems, st, now){
  const open = Object.assign({}, (st && st.open) || {});
  const keys = Object.keys(problems);
  const hadOpen = Object.keys(open).length > 0;
  const fresh = keys.filter(k => !open[k]);
  const next = {};
  for(const k of keys) next[k] = open[k] || {since: now, sent: 0};
  if(!keys.length) return {send: hadOpen ? "recovered" : null, open: {}, since: hadOpen ? Math.min(...Object.values(open).map(o => o.since || now)) : null};
  const remind = !fresh.length && keys.some(k => now - (open[k].sent || 0) > REMIND_MS) && chisinauHour(now) >= 8 && chisinauHour(now) < 22;
  const send = fresh.length ? "new" : (remind ? "remind" : null);
  if(send) for(const k of keys) next[k].sent = now;
  return {send, open: next, since: null};
}

function message(kind, problems, since, now){
  if(kind === "recovered"){
    const mins = since ? Math.round((now - since) / 60e3) : null;
    return `✅ <b>Синк снова работает</b>${mins ? `\nПроблема длилась ≈ ${mins >= 120 ? Math.round(mins / 60) + " ч" : mins + " мин"}.` : ""}`;
  }
  const lines = Object.keys(problems).map(k => `• ${cl.esc(LABEL[k] || k)}: ${cl.esc(problems[k])}`);
  const head = kind === "remind" ? "⚠️ <b>Проблема с синком всё ещё есть</b>" : "🚨 <b>Каталог: что-то остановилось</b>";
  const hint = problems.limit ? "\nСкорее всего причина — лимит провайдера: остальное встанет вслед за ним и поднимется само после сброса." : "\nПосмотреть: /admin → вкладка «Система» и ?action=dbstatus.";
  return `${head}\n${lines.join("\n")}${hint}`;
}

async function snapshot(sb){
  const [main, soldRow, a429Row] = await Promise.all([
    sb(`/api_sync_state?k=eq.main&select=v&limit=1`).then(r => r && r[0] && r[0].v).catch(() => null),
    sb(`/alert_meta?k=eq.sold_sweep&select=v&limit=1`).then(r => r && r[0] && r[0].v).catch(() => null),
    sb(`/alert_meta?k=eq.api_429&select=v&limit=1`).then(r => r && r[0] && r[0].v).catch(() => null)
  ]);
  const skipRows = await sb(`/alert_meta?k=in.(cron_skip:sold,cron_skip:closed)&select=k,v`).catch(() => []);
  const skips = {};
  for(const r of skipRows || []) skips[String(r.k).split(":")[1]] = r.v;
  return {main, sold: soldRow, a429: a429Row, skips};
}

// Один проход: прочитать метки → решить → (при необходимости) написать менеджеру и запомнить состояние.
async function run(sb, out, now){
  now = now || Date.now();
  const snap = await snapshot(sb);
  if(!snap.main){ if(out) out.watch = "no_state"; return null; }   // база не ответила — судить нечем, лучше промолчать
  const problems = evaluate(snap, now);
  const stRow = await sb(`/alert_meta?k=eq.syncwatch&select=v&limit=1`).then(r => r && r[0] && r[0].v).catch(() => null);
  const d = decide(problems, stRow, now);
  let sent = false;
  if(d.send){
    sent = await cl.notifyManager(sb, "watch", message(d.send, problems, d.since, now)).catch(() => false);
  }
  // Состояние обновляем, если что-то изменилось; не доставили — не помечаем «отправлено», повторим в следующем тике.
  const changed = JSON.stringify(d.open) !== JSON.stringify((stRow && stRow.open) || {});
  if(d.send && !sent){ if(out) out.watch = {problems: Object.keys(problems), sent: false}; return {problems, sent}; }
  if(changed || d.send) await cl.metaSet(sb, "syncwatch", {open: d.open, at: new Date(now).toISOString()}).catch(() => {});
  if(out) out.watch = {problems: Object.keys(problems), sent};
  return {problems, sent};
}

module.exports = {evaluate, decide, message, run, LIMITS, REMIND_MS};
