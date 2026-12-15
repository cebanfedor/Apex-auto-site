// «Итоги недели с аукциона» (15.12.2026, Федор: «давай статистику с аукциона, интересно»).
// Цифры считает SQL-функция auction_week_stats (supabase/migrations/20261215_auction_week.sql) по архиву проданных лотов.
// Текст один и тот же для Федора (Telegram, понедельник) и для публикации в канал (кнопка в админке) — в нём только публичные данные.
const cl = require("./clients");
const n0 = v => Number(v) || 0;
const fmt = v => Math.round(n0(v)).toLocaleString("ru-RU").replace(/ /g, " ");
const usd = v => "$" + fmt(v);

async function fetchStats(sb, days){
  const d = Math.min(Math.max(Math.round(days) || 7, 1), 31);
  try{
    return await sb("/rpc/auction_week_stats", {method:"POST", body:JSON.stringify({days:d})});
  }catch(e){
    const m = String(e.message || e);
    if(/auction_week_stats|PGRST202|404/i.test(m)) throw new Error("Функция auction_week_stats ещё не создана в базе — выполните SQL из supabase/migrations/20261215_auction_week.sql");
    throw e;
  }
}

// Сравнение с прошлой неделей показываем, только если оно правдоподобно: архив за прошлую неделю бывает неполным
// (15.12.2026: «+255%» из-за дыры в данных) — лучше промолчать, чем опубликовать выдуманный рост.
function pct(a, b){
  if(!b) return "";
  const p = Math.round((a - b) / b * 100);
  return (p === 0 || Math.abs(p) > 60) ? "" : ` (${p > 0 ? "▲" : "▼"}${Math.abs(p)}% к прошлой неделе)`;
}
const AUC = {copart:"Copart", iaai:"IAAI"};
function carName(t){ return cl.esc(String(t || "").replace(/\s+/g, " ").trim()); }

let DN = null;
function countryName(cc){
  try{ DN = DN || new Intl.DisplayNames(["ru"], {type:"region"}); return DN.of(cc) || cc; }catch(_){ return cc; }
}
function flag(cc){ return /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map(c => 0x1F1A5 + c.charCodeAt(0))) : ""; }
// «Куда уходят проданные авто» — по лотам, где аукцион раскрыл страну покупателя; показываем долю известных, чтобы не выдавать выборку за всю неделю.
function buyersBlock(s){
  const b = s && s.buyers;
  if(!b || n0(b.known) < 50) return [];
  const known = n0(b.known), cov = Math.round(known / Math.max(n0(b.copart_sold), 1) * 100);
  const us = (b.top || []).find(x => x.cc === "US"), abroad = (b.top || []).filter(x => x.cc !== "US");
  const abroadN = known - n0(us && us.n);
  const L = [`🌍 <b>Куда уходят проданные авто</b> (по лотам Copart, где указана страна покупателя — ${cov}% продаж)`];
  L.push(`Покупатель из США: ${Math.round(n0(us && us.n) / known * 100)}% · из-за рубежа: ${Math.round(abroadN / known * 100)}%`);
  const top = abroad.slice(0, 6);
  if(top.length) L.push(top.map(x => `${flag(x.cc)} ${cl.esc(countryName(x.cc))} — ${Math.round(n0(x.n) / known * 100)}%`).join(" · "));
  return L;
}

function buildText(s, opts){
  const o = opts || {};
  if(!s || !n0(s.sold)) return "";
  const days = n0(s.days) || 7;
  const day = ms => new Date(ms).toLocaleDateString("ru-RU", {timeZone:"Europe/Chisinau", day:"numeric", month:"long"});
  const now = Date.now();
  const L = [`🏁 <b>Итоги недели на аукционах США и Канады</b> · ${day(now - days * 864e5)} – ${day(now)}`];
  L.push(`Продано легковых (2015+): <b>${fmt(s.sold)}</b>${pct(n0(s.sold), n0(s.sold_prev))}`);
  L.push(`Медианная цена продажи: <b>${usd(s.median)}</b>${s.median_prev ? pct(n0(s.median), n0(s.median_prev)) : ""}`);
  const br = s.brackets || {}, tot = n0(s.sold);
  const share = v => Math.round(n0(v) / tot * 100) + "%";
  L.push("", "💵 <b>За сколько уходят</b>",
    `до $5 000 — ${share(br.lt5)} · $5–10 тыс. — ${share(br.b5_10)} · $10–20 тыс. — ${share(br.b10_20)} · от $20 тыс. — ${share(br.ge20)}`);
  const tm = (s.top_models || []).filter(m => m.make && m.model).slice(0, 6);
  if(tm.length){
    L.push("", "🔥 <b>Самые ходовые модели</b>");
    tm.forEach((m, i) => L.push(`${i + 1}. ${cl.esc(m.make)} ${cl.esc(m.model)} — ${fmt(m.n)} шт., медиана ${usd(m.med)}`));
  }
  const tp = (s.top_priced || []).slice(0, 3);
  if(tp.length){
    L.push("", "💎 <b>Самые дорогие продажи недели</b>");
    for(const t of tp) L.push(`• ${carName(t.title)} — <b>${usd(t.final_bid)}</b> (${AUC[t.auction] || cl.esc(t.auction)})`);
  }
  const d = s.damage || {};
  const dmg = [["front","удар спереди"],["rear","удар сзади"],["side","боковой удар"],["water","вода / затопление"],["fire","огонь"],["hail","град"],["minor","мелкие повреждения"]]
    .map(([k, label]) => [label, n0(d[k])]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if(dmg.length) L.push("", "🔧 <b>Что чаще всего с авто</b> (у лота бывает несколько повреждений)", dmg.map(([label, n]) => `${label} — ${share(n)}`).join(" · "));
  const by = buyersBlock(s);
  if(by.length) L.push("", ...by);
  const f = s.fuel || {};
  if(n0(f.electric) || n0(f.hybrid)) L.push(`⚡ Электро — ${share(f.electric)}, гибриды — ${share(f.hybrid)}`);
  if(o.channel) L.push("", `Любой из этих лотов (и тысячи других) можно привезти под ключ в Молдову — расчёт и история по VIN: ${cl.SITE}/auctions`);
  else L.push("", "<i>Это текст для канала — в админке (Аналитика) его можно проверить и опубликовать одной кнопкой.</i>");
  return L.join("\n");
}

// Страна покупателя: фид отдаёт её не по каждому лоту (Copart ~16–30%, IAAI — нет). Считать её на лету нельзя — функция читает payload и работает ~55 с
// (дольше лимита Vercel), поэтому её раз в сутки считает pg_cron (refresh_auction_week_buyers) и кладёт снимок за 7 дней в alert_meta; здесь только читаем.
// Нет снимка или он старше 3 суток — блок пропускаем, остальные итоги это не ломает.
async function fetchBuyers(sb, days){
  if(Math.round(days) !== 7) return null;
  try{
    const r = await sb("/alert_meta?k=eq.auction_week_buyers&select=v,updated_at&limit=1");
    const row = r && r[0];
    if(!row || !row.v || Date.now() - Date.parse(row.updated_at) > 3 * 864e5) return null;
    return row.v;
  }catch(_){ return null; }
}
async function build(sb, days, opts){
  const [s, b] = await Promise.all([fetchStats(sb, days), fetchBuyers(sb, days)]);
  if(s && b) s.buyers = b;
  return {stats:s, text:buildText(s, opts)};
}

module.exports = {fetchStats, buildText, build};
