// Аналитика заявок (04.12.2026): каналы трафика, воронка «заявка → сделка → оплата», спрос по поискам и недельная сводка менеджеру.
// Всё считается из того, что уже есть: site_hits (визиты/события с каналом ch), leads/customers (CRM) и cab_deals (сделки).
// sb(path, options) — REST-обёртка Supabase, возвращает JSON (как в server/clients.js и api/track.js).
"use strict";
const cl = require("./clients");

const enc = encodeURIComponent;
const n0 = v => Number(v) || 0;
const fmt = v => Math.round(n0(v)).toLocaleString("ru-RU");

// Человеческое название канала («google/organic» → «Google · поиск»)
function chLabel(ch){
  const c = String(ch || "").toLowerCase();
  if(!c || c === "(unknown)") return "до включения учёта";
  if(c === "(direct)/(none)") return "Прямой заход";
  const [src, med] = c.split("/");
  const NAMES = {google:"Google", bing:"Bing", yandex:"Яндекс", duckduckgo:"DuckDuckGo", instagram:"Instagram", facebook:"Facebook", telegram:"Telegram", youtube:"YouTube", tiktok:"TikTok", whatsapp:"WhatsApp", viber:"Viber", vk:"VK", twitter:"X / Twitter", linkedin:"LinkedIn", email:"E-mail", newsletter:"Рассылка"};
  const name = NAMES[src] || src;
  const MED = {organic:"поиск", cpc:"реклама", ppc:"реклама", social:"соцсеть", referral:"ссылка с сайта", channel:"канал", bot:"бот", email:"письмо", "(not_set)":""};
  const m = Object.prototype.hasOwnProperty.call(MED, med) ? MED[med] : med;
  return m ? `${name} · ${m}` : name;
}

// ---------- каналы и спрос (SQL-функция site_attr_stats) ----------
async function attrStats(sb, days){
  const d = Math.max(1, Math.min(90, Number(days) || 7));
  return await sb("/rpc/site_attr_stats", {method:"POST", body:JSON.stringify({days:d})});
}

// ---------- воронка: заявки по каналам → люди → сделки → деньги ----------
async function fetchLeads(sb, from, to){
  const rng = `&created_at=gte.${enc(from)}` + (to ? `&created_at=lt.${enc(to)}` : "");
  try{ return (await sb(`/leads?select=id,customer_id,source,status,created_at,channel,first_touch,landing,campaign${rng}&order=created_at.asc&limit=2000`)) || []; }
  catch(_){ return (await sb(`/leads?select=id,customer_id,source,status,created_at${rng}&order=created_at.asc&limit=2000`)) || []; }   // колонок канала ещё нет
}
async function fetchCustomers(sb, ids){
  const out = [];
  for(let i = 0; i < ids.length; i += 100){
    const part = ids.slice(i, i + 100);
    const rows = await sb(`/customers?id=in.(${part.join(",")})&select=id,phone,name`).catch(() => []);
    out.push(...(rows || []));
  }
  return out;
}
async function fetchDeals(sb){
  try{ return (await sb(`/cab_deals?select=id,phone_key,chat_id,title,total_usd,paid_usd,stage,created_at&order=created_at.desc&limit=3000`)) || []; }
  catch(_){ return []; }
}
// Чистая функция (для тестов): leads — по возрастанию даты; customers — [{id, phone}]; deals — строки cab_deals.
function buildFunnel(leads, customers, deals, fromMs){
  const phoneOf = new Map((customers || []).map(c => [c.id, cl.phoneKey(c.phone)]));
  const people = new Map();                       // человек = телефон (последние 8 цифр) или отдельная заявка без телефона
  for(const l of leads || []){
    const key = phoneOf.get(l.customer_id) || ("l" + l.id);
    let p = people.get(key);
    if(!p){ p = {key, ch:l.channel || "(unknown)", first:Date.parse(l.created_at) || 0, leads:0, phone:!!phoneOf.get(l.customer_id)}; people.set(key, p); }
    p.leads++;
  }
  const rows = new Map();
  const row = ch => { let r = rows.get(ch); if(!r){ r = {ch, leads:0, people:0, deals:0, total:0, paid:0}; rows.set(ch, r); } return r; };
  const matched = new Set();
  for(const p of people.values()){
    const r = row(p.ch);
    r.leads += p.leads; r.people++;
    if(!p.phone) continue;
    for(const dl of deals || []){
      if(dl.phone_key !== p.key || matched.has(dl.id)) continue;
      if((Date.parse(dl.created_at) || 0) < p.first - 12 * 3600e3) continue;     // сделка заведена раньше заявки — клиент уже был
      matched.add(dl.id);
      r.deals++; r.total += n0(dl.total_usd); r.paid += n0(dl.paid_usd);
    }
  }
  const other = {deals:0, total:0, paid:0};       // сделки периода без заявки с сайта (пришли напрямую в Telegram/по знакомству)
  for(const dl of deals || []){
    if(matched.has(dl.id) || (Date.parse(dl.created_at) || 0) < fromMs) continue;
    other.deals++; other.total += n0(dl.total_usd); other.paid += n0(dl.paid_usd);
  }
  const list = [...rows.values()].sort((a, b) => b.leads - a.leads);
  const sum = list.reduce((t, r) => ({leads:t.leads + r.leads, people:t.people + r.people, deals:t.deals + r.deals, total:t.total + r.total, paid:t.paid + r.paid}), {leads:0, people:0, deals:0, total:0, paid:0});
  return {byChannel:list, totals:sum, other};
}
async function leadFunnel(sb, {from, to}){
  const leads = await fetchLeads(sb, from, to);
  const ids = [...new Set(leads.map(l => l.customer_id).filter(Boolean))];
  const [customers, deals] = await Promise.all([fetchCustomers(sb, ids), fetchDeals(sb)]);
  return buildFunnel(leads, customers, deals, Date.parse(from) || 0);
}

// ---------- недельная сводка ----------
const delta = (cur, prev) => {
  cur = n0(cur); prev = n0(prev);
  if(!prev) return cur ? " (новое)" : "";
  const p = Math.round((cur - prev) / prev * 100);
  return p === 0 ? " (как раньше)" : ` (${p > 0 ? "↑" : "↓"}${Math.abs(p)}%)`;
};
async function countLeads(sb, from, to){
  try{ return (await fetchLeads(sb, from, to)).length; }catch(_){ return 0; }
}
async function buildDigest(sb, days){
  const d = days || 7;
  const now = Date.now();
  const from = new Date(now - d * 864e5).toISOString(), prevFrom = new Date(now - 2 * d * 864e5).toISOString();
  const safe = p => p.catch(() => null);
  const [st1, st2, attr, fun, leadsPrev] = await Promise.all([
    safe(sb("/rpc/site_stats", {method:"POST", body:JSON.stringify({days:d})})),
    safe(sb("/rpc/site_stats", {method:"POST", body:JSON.stringify({days:2 * d})})),
    safe(attrStats(sb, d)),
    safe(leadFunnel(sb, {from})),
    safe(countLeads(sb, prevFrom, from))
  ]);
  const day = ms => new Date(ms).toLocaleDateString("ru-RU", {timeZone:"Europe/Chisinau", day:"numeric", month:"short"});
  const L = [`📊 <b>Итоги недели</b> · ${day(now - d * 864e5)} – ${day(now)}`];
  if(st1 && st1.period){
    const v = n0(st1.period.visitors), prevV = st2 && st2.period ? Math.max(0, n0(st2.period.visitors) - v) : 0;
    L.push(`👥 Визитов: <b>${fmt(v)}</b>${delta(v, prevV)} · просмотров ${fmt(st1.period.views)}`);
  }
  const ev = (st1 && st1.events) || [];
  const evSum = pre => ev.filter(e => e.ev === pre || String(e.ev).startsWith(pre + ":")).reduce((t, e) => t + n0(e.n), 0);
  const leadsN = fun && fun.totals ? fun.totals.leads : evSum("lead_sent");
  L.push(`📨 Заявок: <b>${fmt(leadsN)}</b>${leadsPrev != null ? delta(leadsN, leadsPrev) : ""} · кликов на Telegram/WhatsApp/звонок: ${fmt(evSum("contact_click"))} · расчётов: ${fmt(evSum("calc_result"))}`);
  const chans = (attr && attr.channels || []).filter(c => c.ch !== "(unknown)").slice(0, 5);
  if(chans.length){
    L.push("", "🧭 <b>Откуда приходят</b>");
    for(const c of chans) L.push(`• ${cl.esc(chLabel(c.ch))} — ${fmt(c.visitors)} виз.` + (n0(c.leads) ? `, заявок ${fmt(c.leads)}` : ""));
  }
  if(fun && fun.totals){
    const t = fun.totals;
    L.push("", "💼 <b>Заявка → сделка → деньги</b>");
    L.push(`• людей оставили заявку: ${fmt(t.people)} · дошли до сделки: ${fmt(t.deals)}` + (t.deals ? ` · сумма сделок $${fmt(t.total)}, оплачено $${fmt(t.paid)}` : ""));
    const best = fun.byChannel.filter(r => r.deals > 0).sort((a, b) => b.paid - a.paid)[0];
    if(best) L.push(`• лучший канал по деньгам: ${cl.esc(chLabel(best.ch))} ($${fmt(best.paid)} оплачено)`);
    if(fun.other.deals) L.push(`• сделок без заявки с сайта: ${fmt(fun.other.deals)} (на $${fmt(fun.other.total)})`);
  }
  const zero = (attr && attr.zero || []).slice(0, 5);
  if(zero.length){
    L.push("", "🔎 <b>Искали, но не нашли</b>");
    for(const z of zero) L.push(`• ${cl.esc(z.q)} — ${fmt(z.n)}×`);
  }
  const top = (attr && attr.searches || []).slice(0, 5);
  if(top.length){
    L.push("", "🔥 <b>Чаще всего ищут</b>");
    for(const z of top) L.push(`• ${cl.esc(z.q)} — ${fmt(z.n)}×`);
  }
  return {text:L.join("\n")};
}

// Раз в неделю: понедельник 9–11 по Кишинёву. Ключ недели — в alert_meta (digest_week), чтобы не слать дважды.
function isoWeek(ms){
  const dt = new Date(new Date(ms).toLocaleDateString("en-CA", {timeZone:"Europe/Chisinau"}) + "T00:00:00Z");
  const dow = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - dow + 3);
  const y = dt.getUTCFullYear(), jan4 = new Date(Date.UTC(y, 0, 4));
  const wk = 1 + Math.round(((dt - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${y}-W${String(wk).padStart(2, "0")}`;
}
async function processWeeklyDigest(sb, out){
  out.weekly = 0;
  const now = Date.now();
  const dow = new Date(now).toLocaleDateString("en-US", {timeZone:"Europe/Chisinau", weekday:"short"});
  const hour = Number(new Date(now).toLocaleString("en-GB", {timeZone:"Europe/Chisinau", hour:"2-digit", hour12:false}));
  if(dow !== "Mon" || hour < 9 || hour > 11) return;
  const week = isoWeek(now);
  if((await cl.mgrPrefs(sb)).weekly === false) return;
  const m = await sb(`/alert_meta?k=eq.digest_week&select=v&limit=1`).catch(() => null);
  const st = (m && m[0] && m[0].v) || {};
  const same = st.week === week;
  const siteDone = same && st.sent, aucDone = same && (st.aucSent || n0(st.aucTries) >= 2);
  if((siteDone || (same && n0(st.tries) >= 3)) && aucDone) return;     // всё отправлено (или исчерпаны попытки) за эту неделю
  let tries = same ? n0(st.tries) : 0, aucTries = same ? n0(st.aucTries) : 0, sent = !!siteDone, aucSent = same && !!st.aucSent;
  if(!sent && tries < 3){
    tries++;
    await cl.metaSet(sb, "digest_week", {week, tries, aucTries, sent, aucSent}).catch(() => {});
    const d = await buildDigest(sb, 7);
    sent = await cl.notifyManager(sb, "weekly", d.text, [{text:"Открыть аналитику", url:cl.SITE + "/admin/#analytics"}]).catch(() => false);
    if(sent) out.weekly = 1;
  }
  // 15.12.2026: вторым сообщением — итоги недели с аукциона (текст для канала; публикация — кнопкой в админке)
  if(!aucSent && aucTries < 2){
    aucTries++;
    await cl.metaSet(sb, "digest_week", {week, tries, aucTries, sent, aucSent}).catch(() => {});
    try{
      const a = await require("./auction-week").build(sb, 7);
      if(a.text) aucSent = await cl.notifyManager(sb, "weekly", a.text, [{text:"Проверить и опубликовать в канал", url:cl.SITE + "/admin/#analytics"}]).catch(() => false);
      if(aucSent) out.weeklyAuction = 1;
    }catch(e){ out.weeklyAuctionErr = String(e.message || e).slice(0, 120); }
  }
  await cl.metaSet(sb, "digest_week", {week, tries, aucTries, sent, aucSent}).catch(() => {});
}

module.exports = {chLabel, attrStats, leadFunnel, buildFunnel, buildDigest, processWeeklyDigest, isoWeek};
