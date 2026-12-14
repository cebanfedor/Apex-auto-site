// Автоподборка «по моим интересам» (15.12.2026). ТОЛЬКО для клиентов, которые сами включили переключатель в кабинете (alert_meta `autopick:<chat>` {on:true,last}).
// Раз в день (10–13 по Кишинёву) берёт то, что клиент смотрел/добавил в избранное (cab_events view + cab_items fav), строит профиль интересов (clients.interestProfile),
// ищет по нашей базе ближайшие торги (≤5 дней) и кладёт до 3 лотов в cab_picks (раздел «Подборки» кабинета) + сообщение в Telegram и web push.
// Не шлёт ничего, если подходящих лотов нет; уже предлагавшиеся/просмотренные лоты пропускает.
const cl = require("./clients");
const SITE = "https://apexauto.md";
const NOTE = {ru: "Подобрали по тому, что вы смотрели.", ro: "Selecție după ce ați vizualizat.", en: "Picked from what you viewed."};
const BTN = {ru: "Открыть подборку", ro: "Deschide selecția", en: "Open the selection"};

function chisinauDay(now){ return new Date((now || Date.now()) + 2 * 3600e3).toISOString().slice(0, 10); }   // UTC+2 без перехода — для суточного ключа достаточно
function chisinauHour(now){ return Number(new Date((now || Date.now()) + 2 * 3600e3).toISOString().slice(11, 13)); }

async function candidates(sb, chat, fetchJson){
  const [events, items, picks] = await Promise.all([
    sb(`/cab_events?chat_id=eq.${chat}&kind=eq.view&select=key,data&order=at.desc&limit=150`).catch(() => []),
    sb(`/cab_items?chat_id=eq.${chat}&kind=eq.fav&select=key,data&limit=150`).catch(() => []),
    sb(`/cab_picks?chat_id=eq.${chat}&select=lot_id&limit=300`).catch(() => [])
  ]);
  const have = new Set(), weighted = [];
  for(const e of events || []){ have.add(e.key); weighted.push({data: e.data, w: 1}); }
  for(const f of items || []){ have.add(f.key); weighted.push({data: f.data, w: 3}); }
  for(const p of picks || []) have.add(p.lot_id);
  if(weighted.length < 2) return [];
  const prof = cl.interestProfile(weighted).slice(0, 2);
  const out = [], seen = new Set(), now = Date.now(), until = now + 5 * 86400e3;
  for(const p of prof){
    const qs = new URLSearchParams({action: "search", name: `${p.make} ${p.model}`.trim(), tab: "soon", sort: "soon", per_page: "20", auction: "all", smart: "1", yearFrom: String(Math.max(2017, p.yearFrom || 2017))});
    if(p.yearTo) qs.set("yearTo", String(p.yearTo));
    const j = await fetchJson(`${SITE}/api/auctions?${qs}`);
    for(const lot of (j && j.items) || []){
      if(!lot || !lot.id || have.has(lot.id) || seen.has(lot.id)) continue;
      const ts = Date.parse(lot.auctionDate || "");
      if(!Number.isFinite(ts) || ts < now + 3600e3 || ts > until) continue;
      if(Number(lot.finalBid) > 0 || Number(lot.statusId) === 6) continue;
      seen.add(lot.id); out.push(cl.lotSnapshot(lot));
      if(out.length >= 3) return out.filter(Boolean);
    }
  }
  return out.filter(Boolean);
}

async function run(sb, deps, budgetMs){
  const t0 = Date.now(), out = {checked: 0, sent: 0};
  if(chisinauHour() < 10 || chisinauHour() > 13) return out;
  const today = chisinauDay();
  const rows = await sb(`/alert_meta?k=like.${encodeURIComponent("autopick:*")}&select=k,v&limit=200`).catch(() => []);
  const due = (rows || []).filter(r => r.v && r.v.on && r.v.last !== today).slice(0, 8);
  const fetchJson = async url => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 12000);
    try{ const r = await fetch(url, {signal: ctl.signal, headers: process.env.CRON_SECRET ? {"x-internal": process.env.CRON_SECRET} : {}}); return r.ok ? await r.json() : null; }
    catch(_){ return null; }
    finally{ clearTimeout(timer); }
  };
  for(const r of due){
    if(Date.now() - t0 > (budgetMs || 25000)) break;
    const chat = String(r.k).split(":")[1];
    if(!/^-?\d+$/.test(chat)) continue;
    out.checked++;
    try{
      const links = await sb(`/alert_links?chat_id=eq.${chat}&select=lang&limit=1`).catch(() => []);
      if(!links || !links.length){ continue; }                                   // клиент отвязался — не трогаем
      const lang = links[0].lang || "ru";
      const lots = await candidates(sb, chat, fetchJson);
      await cl.metaSet(sb, "autopick:" + chat, {on: true, last: today});         // «сегодня уже смотрели» — даже если лотов не нашлось
      if(!lots.length) continue;
      const rowsIns = lots.map(snap => ({chat_id: chat, lot_id: snap.id, data: snap, note: NOTE[lang] || NOTE.ru, created_at: new Date().toISOString(), seen_at: null, reaction: null, reaction_note: null, reaction_at: null, active: true}));
      await sb(`/cab_picks?on_conflict=chat_id,lot_id`, {method: "POST", headers: {prefer: "resolution=merge-duplicates,return=minimal"}, body: JSON.stringify(rowsIns)});
      const text = cl.pickMessage(lang, rowsIns, NOTE[lang] || NOTE.ru);
      const tg = await cl.tgSend(chat, text, [{text: BTN[lang] || BTN.ru, url: SITE + "/cabinet#picks"}]);
      const pushN = deps && deps.push ? await deps.push.sendToChat(chat, text, "/cabinet#picks").catch(() => 0) : 0;
      if(tg || pushN > 0) out.sent++;
    }catch(_){}
  }
  return out;
}

module.exports = {run, candidates, chisinauDay, chisinauHour};
