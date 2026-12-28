// Уведомления в Telegram: новые лоты по сохранённому поиску и напоминания о торгах конкретного лота.
// Клиент получает секретный токен (localStorage) → «Start» у бота (deep-link) → cron/опрос getUpdates привязывает chat_id.
// Таблицы: alert_links / alert_subs / alert_meta (supabase/migrations/20260924_alerts.sql). Доступ только сервисным ключом.
const crypto = require("crypto");
const {lotSlug} = require("./slug");

const SITE = "https://apexauto.md";
// 08.10.2026 (Федор: «я работаю с машинами, мне нужно много подписок» — упёрся в лимит 30) — поднят до 100.
const MAX_SUBS_PER_TOKEN = 100;
const SEARCH_MIN_GAP_MS = 30 * 60e3;   // не чаще одного сообщения по поиску раз в 30 мин (накапливаем)
const SEARCH_CHECK_GAP_MS = 5 * 60e3;
const LOT_REMIND_MS = 60 * 60e3;
const DAY_NOTIFY_HOUR = 10;              // «в день торгов» — в 10:00 по Кишинёву
// 02.10.2026 (Федор: «машина появилась байнау, а ты этого пока так и не увидел» — IAAI/Copart часто
// выставляют Buy Now на лот без резерва на следующее утро, не сразу после торгов). Раньше подписка
// «умирала» ровно через 12ч после торгов без продажи (stage=3, active=false) и живой опрос лота
// (liveLot) делался только в окне −3ч…+36ч от даты торгов — «утренний» Buy Now (12–24ч+ после торгов)
// система уже не видела никогда. Теперь после «не продан» подписка не выключается, а продолжает
// следить NOTSOLD_WATCH_MS — достаточно, чтобы поймать перевыставление на следующий день.
const NOTSOLD_WATCH_MS = 4 * 24 * 3600e3;
// 04.12.2026 (Федор: «Канада, целые машины — сохранять фильтры и уведомления в Telegram, как на аукционах»):
// подписка на поиск каталога целых авто хранится так же (alert_subs kind=search), а источник — параметр src=ca|kr
// внутри qs. Список «уже виденных» машин лежит в alert_subs.state.seen — новыми считаем те, кого там нет.
const CAT_SRC = {ca:{path:"/canada"}, kr:{path:"/korea"}};
const CAT_CHECK_GAP_MS = 20 * 60e3;
const CAT_SEEN_KEEP = 300;
const CAT_DROP_KEYS = ["page", "per_page", "lang", "firstSeenFrom", "sort", "src"];

const TXT = {
  ru: {
    subSearch: n => `🔔 Подписка включена: «${n}»`,
    subLot: "🔔 Слежу за лотом:",
    subLots: n => `🔔 Слежу за лотами (${n}):`,
    dateSet: d => `📅 Назначена дата аукциона: ${d}`,
    timedOn: d => `⏳ Лот появился на Timed-торгах${d ? " · закрытие " + d : ""}`,
    dayOf: (d, h) => `📆 Сегодня торги: ${d}${h ? " (через ~" + h + " ч)" : ""}`,
    buyNow: p => `💰 Появился Buy Now: $${p}`,
    welcome: "✅ Уведомления Apex Auto подключены.",
    subsHead: "Ваши подписки:",
    none: "Пока подписок нет — добавьте их на сайте (кнопка «Уведомлять»).",
    stopped: "Уведомления отключены. Включить снова можно на сайте.",
    startBare: "Откройте сайт apexauto.md/auctions, выберите фильтры и нажмите «Уведомлять о новых» — подключение произойдёт автоматически.",
    newHead: (n, name) => `🆕 Новые лоты по поиску «${name}»: ${n}`,
    dealHead: (n, name) => `💎 Выгодные лоты${name ? " · " + name : ""}: ${n}`,
    dealNote: "Ориентир — наша оценка, не гарантия: проверьте фото, повреждения и историю.",
    dealWhy: {buynow:"Buy Now ниже ориентира", bid:"ставка сильно ниже ориентира", acv:"большой запас до оценки целой машины", reserve:"резерв продавца ниже ориентира", light:"лёгкий ремонт при низкой цене", arch:"дешевле похожих проданных"},
    dealRef: "Ориентир",
    newCars: (n, name) => `🆕 Новые авто по поиску «${name}»: ${n}`,
    more: n => `…и ещё ${n}`,
    openAll: "Открыть все",
    openLot: "Открыть лот",
    soon: (t, mins) => `⏰ Через ${mins} мин торги${t ? " (Timed — закрытие)" : ""}`,
    playing: t => t ? "🔨 Timed-торги закрываются прямо сейчас" : "🔨 Торги по лоту идут сейчас",
    sold: b => `🏁 Лот продан за $${b}`,
    notSold: "🏁 Торги прошли, лот не продан (возможно, перенесён или выставлен снова)",
    moved: d => `📅 Торги перенесены на ${d}`,
    caDay: (d, h, b) => `📆 Сегодня торги: ${d}${h ? " (через ~" + h + " ч)" : ""}${b ? "\n" + b : ""}`,
    caSoon: (m, b) => `⏰ Через ~${m} мин торги${b ? "\n" + b : ""}`,
    caResult: b => `🏁 Торги прошли. Последняя ставка: ${b}\nЭто последняя ставка перед окончанием, а не подтверждённая цена продажи.`,
    caNoBids: "🏁 Торги прошли — ставок сверх стартовой не было (возможно, лот не продан).",
    caBid: "Ставка",
    bid: "Ставка",
    date: "Торги",
    openCab: "Личный кабинет",
    phoneAsk: "📱 Чтобы видеть ваши сделки (этапы, фото, документы), подтвердите номер телефона — нажмите кнопку ниже. Telegram передаёт только ваш собственный номер.",
    phoneBtn: "📱 Поделиться номером",
    phoneOk: "✅ Номер подтверждён. Ваши сделки появятся в личном кабинете, а об этапах доставки я буду писать сюда.",
    phoneOther: "Отправьте, пожалуйста, СВОЙ номер кнопкой «Поделиться номером».",
    cabText: "Ваш личный кабинет: избранное, заметки, машины в пути и уведомления в одном месте.",
    onbName: "👋 Как к вам обращаться? Напишите имя — так менеджер сразу будет знать, с кем говорит. Или нажмите кнопку ниже.",
    onbPhone: n => `Приятно познакомиться, ${n}! 🙌\nОставьте номер телефона — одной кнопкой, чтобы менеджер мог быстро связаться по вашей машине. Можно пропустить.`,
    onbSkip: "Пропустить",
    onbDone: "✅ Готово, всё сохранено. Теперь добавляйте лоты в избранное и подписывайтесь на уведомления — я напишу, когда что-то изменится."
  },
  ro: {
    subSearch: n => `🔔 Abonament activ: «${n}»`,
    subLot: "🔔 Urmăresc lotul:",
    subLots: n => `🔔 Urmăresc loturile (${n}):`,
    dateSet: d => `📅 A fost stabilită data licitației: ${d}`,
    timedOn: d => `⏳ Lotul a apărut la licitația Timed${d ? " · închidere " + d : ""}`,
    dayOf: (d, h) => `📆 Astăzi licitația: ${d}${h ? " (peste ~" + h + " h)" : ""}`,
    buyNow: p => `💰 A apărut Buy Now: $${p}`,
    welcome: "✅ Notificările Apex Auto sunt conectate.",
    subsHead: "Abonamentele tale:",
    none: "Nu ai abonamente — adaugă-le pe site (butonul „Notifică”).",
    stopped: "Notificările au fost oprite. Le poți reactiva pe site.",
    startBare: "Deschide apexauto.md/auctions, alege filtrele și apasă „Notifică-mă de noutăți” — conectarea se face automat.",
    newHead: (n, name) => `🆕 Loturi noi pentru căutarea „${name}”: ${n}`,
    dealHead: (n, name) => `💎 Loturi avantajoase${name ? " · " + name : ""}: ${n}`,
    dealNote: "Estimarea este orientativă, nu o garanție: verificați pozele, daunele și istoricul.",
    dealWhy: {buynow:"Buy Now sub estimare", bid:"oferta este mult sub estimare", acv:"marjă mare față de valoarea mașinii întregi", reserve:"rezerva vânzătorului sub estimare", light:"reparație ușoară la preț mic", arch:"mai ieftin decât cele similare vândute"},
    dealRef: "Estimare",
    newCars: (n, name) => `🆕 Mașini noi pentru căutarea „${name}”: ${n}`,
    more: n => `…și încă ${n}`,
    openAll: "Deschide toate",
    openLot: "Deschide lotul",
    soon: (t, mins) => `⏰ Peste ${mins} min licitația${t ? " (Timed — închidere)" : ""}`,
    playing: t => t ? "🔨 Licitația Timed se închide chiar acum" : "🔨 Licitația pentru lot are loc acum",
    sold: b => `🏁 Lot vândut cu $${b}`,
    notSold: "🏁 Licitația s-a încheiat, lotul nu s-a vândut (posibil reprogramat sau scos din nou)",
    moved: d => `📅 Licitația a fost mutată pe ${d}`,
    caDay: (d, h, b) => `📆 Astăzi licitație: ${d}${h ? " (peste ~" + h + " h)" : ""}${b ? "\n" + b : ""}`,
    caSoon: (m, b) => `⏰ Licitația se încheie peste ~${m} min${b ? "\n" + b : ""}`,
    caResult: b => `🏁 Licitația s-a încheiat. Ultima ofertă: ${b}\nAceasta este ultima ofertă înainte de final, nu un preț de vânzare confirmat.`,
    caNoBids: "🏁 Licitația s-a încheiat — nu au fost oferte peste cea de start (posibil nevândut).",
    caBid: "Oferta",
    bid: "Ofertă",
    date: "Licitație",
    openCab: "Contul personal",
    phoneAsk: "📱 Ca să vezi tranzacțiile tale (etape, poze, documente), confirmă numărul de telefon — apasă butonul de mai jos. Telegram trimite doar propriul tău număr.",
    phoneBtn: "📱 Trimite numărul",
    phoneOk: "✅ Numărul a fost confirmat. Tranzacțiile apar în contul personal, iar despre etapele livrării îți scriu aici.",
    phoneOther: "Trimite, te rog, PROPRIUL număr cu butonul „Trimite numărul”.",
    cabText: "Contul tău personal: favorite, notițe, mașini în drum și notificări — într-un singur loc.",
    onbName: "👋 Cum să te strigăm? Scrie numele — așa managerul știe imediat cu cine vorbește. Sau apasă butonul de mai jos.",
    onbPhone: n => `Încântați de cunoștință, ${n}! 🙌\nLasă numărul de telefon — dintr-un buton, ca managerul să te poată contacta rapid despre mașina ta. Poți sări peste.`,
    onbSkip: "Sari peste",
    onbDone: "✅ Gata, totul e salvat. Acum adaugă loturi la favorite și abonează-te la notificări — îți scriu când se schimbă ceva."
  },
  en: {
    subSearch: n => `🔔 Subscription on: «${n}»`,
    subLot: "🔔 Watching the lot:",
    subLots: n => `🔔 Watching lots (${n}):`,
    dateSet: d => `📅 Auction date set: ${d}`,
    timedOn: d => `⏳ The lot is now on a Timed auction${d ? " · closes " + d : ""}`,
    dayOf: (d, h) => `📆 Auction today: ${d}${h ? " (in ~" + h + " h)" : ""}`,
    buyNow: p => `💰 Buy Now appeared: $${p}`,
    welcome: "✅ Apex Auto notifications are connected.",
    subsHead: "Your subscriptions:",
    none: "No subscriptions yet — add them on the site (the “Notify” button).",
    stopped: "Notifications are off. You can turn them on again on the site.",
    startBare: "Open apexauto.md/auctions, pick filters and press “Notify me about new lots” — connecting is automatic.",
    newHead: (n, name) => `🆕 New lots for your search “${name}”: ${n}`,
    dealHead: (n, name) => `💎 Good-deal lots${name ? " · " + name : ""}: ${n}`,
    dealNote: "The estimate is ours, not a guarantee: check the photos, damage and history.",
    dealWhy: {buynow:"Buy Now below the estimate", bid:"bid far below the estimate", acv:"large margin vs. the intact-car value", reserve:"seller reserve below the estimate", light:"light repair at a low price", arch:"cheaper than similar sold cars"},
    dealRef: "Estimate",
    newCars: (n, name) => `🆕 New cars for your search “${name}”: ${n}`,
    more: n => `…and ${n} more`,
    openAll: "Open all",
    openLot: "Open lot",
    soon: (t, mins) => `⏰ Auction in ${mins} min${t ? " (Timed — closing)" : ""}`,
    playing: t => t ? "🔨 Timed auction is closing right now" : "🔨 The lot is on the block now",
    sold: b => `🏁 Lot sold for $${b}`,
    notSold: "🏁 Auction ended, the lot did not sell (it may be rescheduled or relisted)",
    moved: d => `📅 Auction moved to ${d}`,
    caDay: (d, h, b) => `📆 Auction today: ${d}${h ? " (in ~" + h + " h)" : ""}${b ? "\n" + b : ""}`,
    caSoon: (m, b) => `⏰ Auction in ~${m} min${b ? "\n" + b : ""}`,
    caResult: b => `🏁 Auction ended. Last bid: ${b}\nThis is the last bid before the end, not a confirmed sale price.`,
    caNoBids: "🏁 Auction ended — no bids above the starting bid (possibly unsold).",
    caBid: "Bid",
    bid: "Bid",
    date: "Auction",
    openCab: "My account",
    phoneAsk: "📱 To see your orders (stages, photos, documents), confirm your phone number with the button below. Telegram only shares your own number.",
    phoneBtn: "📱 Share my number",
    phoneOk: "✅ Number confirmed. Your orders now appear in your account and I will message you here about delivery stages.",
    phoneOther: "Please send YOUR OWN number with the “Share my number” button.",
    cabText: "Your personal account: favourites, notes, cars in transit and alerts in one place.",
    onbName: "👋 How should we call you? Type your name so the manager knows who they are talking to — or tap the button below.",
    onbPhone: n => `Nice to meet you, ${n}! 🙌\nShare your phone number with one tap so the manager can reach you quickly about your car. You can skip this.`,
    onbSkip: "Skip",
    onbDone: "✅ Done, everything is saved. Now add lots to favourites and subscribe to alerts — I'll message you when something changes."
  }
};
const tx = lang => TXT[lang] || TXT.ru;

// ---- Этапы доставки «моих машин» (кабинет): сообщения бота ----
const CAR_STAGE = {
  "Car won":                    ["куплен на аукционе", "cumpărat la licitație", "bought at auction"],
  "Left auction":               ["выехал с аукциона", "a plecat de la licitație", "left the auction"],
  "Delivered to loading place": ["прибыл на склад / в порт", "a ajuns la depozit / în port", "arrived at the warehouse / port"],
  "Loading":                    ["погружен в контейнер", "încărcat în container", "loaded into the container"],
  "Arrival":                    ["прибыл в порт Клайпеда", "a ajuns în portul Klaipeda", "arrived at Klaipeda port"],
  "Chisinau":                   ["доставлен в Кишинёв", "livrat la Chișinău", "delivered to Chișinău"]
};
const CAR_TXT = {
  ru: {head: "🚢 Ваша машина", stage: "Этап", eta: "Ожидаем в Кишинёве", generic: "статус обновлён", done: "🎉 Машина доставлена в Кишинёв!", btn: "Мои машины"},
  ro: {head: "🚢 Mașina ta", stage: "Etapa", eta: "Ajunge la Chișinău", generic: "statusul a fost actualizat", done: "🎉 Mașina a ajuns la Chișinău!", btn: "Mașinile mele"},
  en: {head: "🚢 Your car", stage: "Stage", eta: "Expected in Chișinău", generic: "status updated", done: "🎉 Your car has arrived in Chișinău!", btn: "My cars"}
};
const LI = {ru: 0, ro: 1, en: 2};

// Текущий этап по ответу /api/w8-tracking — та же логика, что в tracking-app.js / cabinet.js (trackModel)
function trackState(d){
  if(!d || d.error) return null;
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const stages = (d.stages || []).map(x => Object.assign({}, x));
  const portDate = d.container && d.container.portArrival ? new Date(d.container.portArrival + "T00:00:00Z") : null;
  if(portDate && today >= portDate){ const kl = stages.find(x => x.title === "Arrival"); if(kl) kl.status = "completed"; }
  const chis = d.etaChisinau || null;
  if(d.source !== "dealer" && (d.source !== "avtoshipping" || d.etaChisinau)){
    let st = "todo";
    if(chis){ const ed = new Date(chis + "T00:00:00Z"); if(today >= ed) st = "completed"; else if(portDate && today >= portDate) st = "current"; }
    stages.push({title: "Chisinau", date: chis, status: st});
  }
  const cur = stages.find(x => x.status === "current") || stages.slice().reverse().find(x => x.status === "completed");
  if(!cur) return {key: "", title: "", delivered: false, eta: chis || (d.container && d.container.portArrival) || "", name: d.vehicle || ""};
  return {
    key: `${cur.title}:${cur.status}`,
    title: cur.title,
    delivered: cur.title === "Chisinau" && cur.status === "completed",
    eta: d.source === "dealer" ? (d.expectedDate || "") : (chis || (d.container && d.container.portArrival) || ""),
    name: d.vehicle || ""
  };
}
function carMessage(st, vin, lang){
  const T = CAR_TXT[lang] || CAR_TXT.ru, i = LI[lang] || 0;
  const label = CAR_STAGE[st.title] ? CAR_STAGE[st.title][i] : T.generic;
  const head = `${T.head}${st.name ? " — <b>" + esc(st.name) + "</b>" : ""}\nVIN <code>${esc(vin)}</code>`;
  if(st.delivered) return `${T.done}\n${head}`;
  const eta = st.eta && !Number.isNaN(Date.parse(st.eta)) ? `\n${T.eta}: <b>${esc(fmtDate(st.eta, lang).replace(/,.*$/, ""))}</b>` : "";
  return `${head}\n${T.stage}: <b>${esc(label)}</b>${eta}`;
}

const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = n => Number(n || 0).toLocaleString("en-US").replace(/,/g, " ");

function fmtDate(iso, lang){
  const d = new Date(iso);
  if(Number.isNaN(d.getTime())) return "—";
  try{
    return d.toLocaleString(lang === "en" ? "en-GB" : lang === "ro" ? "ro-RO" : "ru-RU", {timeZone:"Europe/Chisinau", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"});
  }catch(_){ return d.toISOString().slice(0, 16).replace("T", " "); }
}

function lotBlock(title, id, vin, lotNo){
  const meta = [vin ? `VIN <code>${esc(vin)}</code>` : "", lotNo ? `Lot ${esc(lotNo)}` : ""].filter(Boolean).join(" · ");
  return `<b>${esc(title)}</b>\n${meta ? meta + "\n" : ""}${lotUrl(id, title, vin)}`;
}
function lotUrl(id, title, vin){
  if(/^ca-/.test(String(id))) return `${SITE}/canada/${encodeURIComponent(String(id).slice(3))}`;   // целые авто Канады (каталог): id машины провайдера; SSR-страница сама поправит адрес
  const m = String(id).match(/^(copart|iaai)-(.+)$/i);
  if(m && (title || vin)) return `${SITE}/auctions/${encodeURIComponent(lotSlug({auction:m[1], lot:m[2], title, vin}))}`;
  return `${SITE}/auctions/${encodeURIComponent(id)}`;
}
function ymd(iso){ const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10).replace(/-/g, ""); }

function create(deps){
  const {sb, searchFromDb, sendJson, readBody, isAdmin, liveLot, catSearch, catRates, catCar} = deps;
  let botName = null, botNameAt = 0;

  const tgToken = () => process.env.ALERTS_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || "";
  async function tg(method, body, ms = 8000){
    const token = tgToken();
    if(!token) return {ok:false, description:"no token"};
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try{
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body || {}), signal:ctl.signal
      });
      return await res.json();
    }catch(e){
      return {ok:false, description:String(e.message || e)};
    }finally{ clearTimeout(timer); }
  }
  async function botUsername(){
    if(botName && Date.now() - botNameAt < 6 * 3600e3) return botName;
    const r = await tg("getMe");
    if(r && r.ok && r.result && r.result.username){ botName = r.result.username; botNameAt = Date.now(); }
    return botName;
  }
  // Web push (26.11.2026): события дублируются на устройства клиента, подключившие уведомления в кабинете.
  const push = require("./push").create(sb);
  async function send(chatId, text, buttons, opts){
    const body = {chat_id:chatId, text, parse_mode:"HTML", disable_web_page_preview:true};
    if(buttons && buttons.length) body.reply_markup = {inline_keyboard:[buttons]};
    const wantPush = opts && opts.push;
    // push и Telegram — параллельно; сбой push не влияет на ответ бота
    const pushP = wantPush ? Promise.race([push.sendToChat(chatId, text, buttons && buttons[0] && buttons[0].url).catch(() => 0), new Promise(r => setTimeout(() => r(0), 7000))]) : Promise.resolve(0);
    const r = await tg("sendMessage", body);
    const pushed = await pushP;
    // Пользователь заблокировал бота → отключаем его подписки, чтобы не долбить впустую (если push дошёл — клиент ещё с нами)
    if(r && r.ok === false && /blocked|deactivated|chat not found/i.test(String(r.description || "")) && !pushed) return {ok:false, dead:true};
    return {ok:!!(r && r.ok) || pushed > 0};
  }

  const q = s => encodeURIComponent(s);
  const ip = req => String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  const ipHash = req => crypto.createHash("sha256").update("alerts|" + ip(req)).digest("hex").slice(0, 24);
  const okToken = t => typeof t === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(t);

  // ---------- мета-лок (getUpdates нельзя вызывать параллельно) ----------
  async function metaGet(k){
    const rows = await sb(`/alert_meta?k=eq.${q(k)}&select=v,updated_at&limit=1`).catch(() => null);
    return rows && rows[0] ? rows[0] : null;
  }
  async function metaSet(k, v){
    await sb(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k, v, updated_at:new Date().toISOString()})});
  }
  async function takeLock(k, ms){
    await sb(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=ignore-duplicates,return=minimal"}, body:JSON.stringify({k, v:{}, updated_at:new Date(0).toISOString()})}).catch(() => {});
    const now = Date.now();
    const rows = await sb(`/alert_meta?k=eq.${q(k)}&updated_at=lt.${q(new Date(now - ms).toISOString())}`, {
      method:"PATCH", headers:{prefer:"return=representation"}, body:JSON.stringify({updated_at:new Date(now).toISOString()})
    }).catch(() => null);
    return Array.isArray(rows) && rows.length === 1;
  }

  // ---------- привязка: обработка сообщений боту ----------
  async function subsSummary(token, lang){
    const T = tx(lang);
    const subs = await sb(`/alert_subs?token=eq.${q(token)}&active=eq.true&select=kind,name,lot_title,lot_id,state&order=created_at.desc&limit=15`).catch(() => []);
    if(!subs.length) return T.none;
    return `${T.subsHead}\n` + subs.map(s => s.kind === "lot"
      ? `• 🔨 ${esc(s.name || s.lot_title || "")}${s.state && s.state.v ? ` · <code>${esc(s.state.v)}</code>` : ""}\n${lotUrl(s.lot_id)}`
      : `• 🆕 ${esc(s.name || "")}`).join("\n");
  }
  // ---------- переписка: сообщение клиента боту → cab_msgs + уведомление менеджеру ----------
  const ACK = {
    ru: "Получили ваше сообщение ✅ Ответим в ближайшее время — прямо здесь, в этом чате.",
    ro: "Am primit mesajul tău ✅ Îți răspundem în curând — chiar aici, în acest chat.",
    en: "We got your message ✅ We'll reply shortly — right here in this chat."
  };
  async function inboundMsg(chatId, text, m){
    const links = await sb(`/alert_links?chat_id=eq.${chatId}&select=lang&limit=1`).catch(() => []);
    if(!links || !links[0]) return;                                  // пишет не клиент сайта — не наш разговор
    const cl = require("./clients");
    const mgr = await cl.adminChat(sb).catch(() => null);
    if(mgr && String(mgr) === String(chatId)) return;                // сам менеджер пишет боту — это не переписка с клиентом
    const lang = links[0].lang || "ru";
    try{ await cl.msgAdd(sb, chatId, "in", text); }catch(_){ return; }   // таблицы cab_msgs ещё нет — молчим, не ломаем бота
    const who = await cl.clientLabel(sb, chatId);
    const fn = m && m.from && String(m.from.first_name || "").trim();
    if(fn) await metaSet("tgname:" + chatId, {n:fn}).catch(() => {});
    await cl.notifyManager(sb, "msg", `💬 <b>${who.text}</b> пишет:\n${esc(String(text).slice(0, 500))}`, [{text:"Ответить в админке", url:SITE + "/admin/#client=" + chatId}]).catch(() => {});
    // автоответ — не чаще раза в 6 часов на клиента
    const ack = await metaGet("ack:" + chatId);
    if(!ack || Date.now() - (Date.parse(ack.updated_at) || 0) > 6 * 3600e3){
      await metaSet("ack:" + chatId, {t:Date.now()}).catch(() => {});
      await send(chatId, ACK[lang] || ACK.ru);
    }
  }
  // ---------- знакомство: имя и телефон прямо в боте (26.11.2026) ----------
  // Клиент, пришедший из Telegram, раньше оставался «Клиентом без имени» — профиль заполнялся только в настройках кабинета.
  // Состояние `onb:<chat>` = {step:"name"|"phone"}; ответы — обычные кнопки-клавиатура (callback_query бот не слушает).
  const ONB_TTL = 3 * 24 * 3600e3;
  async function onbGet(chatId){
    const r = await metaGet("onb:" + chatId);
    if(!r || !r.v || !r.v.step) return null;
    if(Date.now() - (Date.parse(r.updated_at) || 0) > ONB_TTL) return null;
    return r.v;
  }
  const onbClear = chatId => metaSet("onb:" + chatId, {}).catch(() => {});
  async function profileMerge(chatId, patch){
    const cl = require("./clients");
    const cur = await metaGet("profile:" + chatId);
    const base = (cur && cur.v) || {};
    const next = cl.cleanProfile({name:base.name, city:base.city, phone:base.phone, ...patch});
    await metaSet("profile:" + chatId, next);
    return next;
  }
  async function onbAskName(chatId, lang, firstName){
    const cur = await metaGet("profile:" + chatId);
    if(cur && cur.v && cur.v.name) return false;                       // имя уже есть — не пристаём
    await metaSet("onb:" + chatId, {step:"name"});
    const kb = firstName ? [[{text:firstName}]] : [];
    await tg("sendMessage", {chat_id:chatId, text:tx(lang).onbName, reply_markup: kb.length ? {keyboard:kb, resize_keyboard:true, one_time_keyboard:true} : {remove_keyboard:true}});
    return true;
  }
  async function onbAskPhone(chatId, lang, name){
    await metaSet("onb:" + chatId, {step:"phone"});
    await tg("sendMessage", {chat_id:chatId, text:tx(lang).onbPhone(esc(name)), parse_mode:"HTML", reply_markup:{keyboard:[[{text:tx(lang).phoneBtn, request_contact:true}], [{text:tx(lang).onbSkip}]], resize_keyboard:true, one_time_keyboard:true}});
  }
  // true — сообщение съедено знакомством и в переписку с менеджером не идёт
  async function onbHandleText(chatId, text){
    const st = await onbGet(chatId);
    if(!st) return false;
    const links = await sb(`/alert_links?chat_id=eq.${chatId}&select=lang&limit=1`).catch(() => []);
    if(!links[0]) return false;
    const lang = links[0].lang || "ru";
    if(st.step === "name"){
      const name = String(text).replace(/\s+/g, " ").trim();
      if(!name || name.length > 60 || /[\n<>@]|https?:|\d{5,}/.test(name)){ await onbClear(chatId); return false; }   // это не имя, а обычное сообщение
      const prof = await profileMerge(chatId, {name});
      if(prof.phone){ await onbClear(chatId); await tg("sendMessage", {chat_id:chatId, text:tx(lang).onbDone, reply_markup:{remove_keyboard:true}}); return true; }   // номер уже есть
      await onbAskPhone(chatId, lang, prof.name || name);
      return true;
    }
    if(st.step === "phone"){
      const digits = String(text).replace(/\D/g, "");
      if(text === tx(lang).onbSkip || /^(пропустить|skip|sari peste)$/i.test(text)){
        await onbClear(chatId);
        await tg("sendMessage", {chat_id:chatId, text:tx(lang).onbDone, reply_markup:{remove_keyboard:true}});
        return true;
      }
      if(digits.length >= 7 && digits.length <= 15 && /^[+\d()\-\s]+$/.test(text)){
        await profileMerge(chatId, {phone:text.trim()});
        await onbClear(chatId);
        await tg("sendMessage", {chat_id:chatId, text:tx(lang).onbDone, reply_markup:{remove_keyboard:true}});
        return true;
      }
      await onbClear(chatId); return false;
    }
    return false;
  }
  async function pollUpdates(){
    if(!tgToken()) return {ok:false, reason:"no_token"};
    if(!(await takeLock("tg_poll", 4000))) return {ok:true, skipped:true};
    const meta = await metaGet("tg_offset");
    const offset = meta && meta.v && Number.isFinite(meta.v.o) ? meta.v.o : 0;
    const r = await tg("getUpdates", {offset, timeout:0, limit:50, allowed_updates:["message"]}, 9000);
    if(!r || !r.ok) return {ok:false, reason:String((r && r.description) || "getUpdates failed")};
    let last = null, bound = 0;
    for(const u of r.result || []){
      last = u.update_id;
      const m = u.message;
      // Номер телефона для «Моих сделок»: принимаем только СВОЙ контакт (Telegram сверяет user_id)
      if(m && m.chat && m.chat.type === "private" && m.contact){
        const cl = await sb(`/alert_links?chat_id=eq.${m.chat.id}&select=lang&limit=1`).catch(() => []);
        const clang = (cl[0] && cl[0].lang) || "ru";
        const own = m.from && m.contact.user_id && Number(m.contact.user_id) === Number(m.from.id);
        const digits = String(m.contact.phone_number || "").replace(/\D/g, "");
        if(own && digits.length >= 7){
          const key = digits.slice(-8);
          await metaSet("phone:" + m.chat.id, {k:key, n:digits.slice(-15)}).catch(() => {});
          await metaSet("phonekey:" + key, {chat:m.chat.id}).catch(() => {});
          // Подтверждённый номер дублируем в профиль (если там пусто) — менеджер видит его в карточке клиента
          const prof0 = await metaGet("profile:" + m.chat.id);
          if(!(prof0 && prof0.v && prof0.v.phone)) await profileMerge(m.chat.id, {phone:"+" + digits.slice(-15)}).catch(() => {});
          await onbClear(m.chat.id);
          await tg("sendMessage", {chat_id:m.chat.id, text:tx(clang).phoneOk, reply_markup:{remove_keyboard:true, inline_keyboard:undefined}});
          await send(m.chat.id, tx(clang).cabText, [{text:tx(clang).openCab, url:SITE + "/cabinet#deals"}]);
          await onbAskName(m.chat.id, clang, m.from && String(m.from.first_name || "").trim().slice(0, 40)).catch(() => {});   // имени ещё нет — спросим
        }else{
          await send(m.chat.id, tx(clang).phoneOther);
        }
        continue;
      }
      // Вложение без текста (фото, файл, голосовое) — в переписку попадёт пометкой: само вложение открывается в Telegram
      if(m && m.chat && m.chat.type === "private" && typeof m.text !== "string" && (m.photo || m.document || m.voice || m.video || m.video_note || m.audio || m.sticker || m.location)){
        const kind = m.photo ? "🖼 фото" : m.document ? "📎 файл" : m.voice ? "🎤 голосовое" : (m.video || m.video_note) ? "🎬 видео" : m.audio ? "🎵 аудио" : m.location ? "📍 геопозиция" : "🙂 стикер";
        await inboundMsg(m.chat.id, `${kind}${m.caption ? ": " + m.caption : " (откройте в Telegram)"}`, m).catch(() => {});
        continue;
      }
      if(!m || !m.chat || m.chat.type !== "private" || typeof m.text !== "string") continue;
      const chatId = m.chat.id;
      const text = m.text.trim();
      const start = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?/i);
      if(start){
        let token = start[1];
        let wantPhone = false;
        if(token && /^ph_/.test(token)){ wantPhone = true; token = token.slice(3); }
        if(token && okToken(token)){
          const links = await sb(`/alert_links?token=eq.${q(token)}&select=token,lang,chat_id&limit=1`).catch(() => []);
          const link = links[0];
          if(link){
            // Токен привязывается один раз; повторный /start с тем же токеном — просто подтверждение
            if(!link.chat_id) await sb(`/alert_links?token=eq.${q(token)}&chat_id=is.null`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({chat_id:chatId, bound_at:new Date().toISOString()})}).catch(() => {});
            if(!link.chat_id) await require("./portal-account").onTelegramBound(token, chatId);   // единый аккаунт: «почтовый» токен получил Telegram
            if(!link.chat_id || Number(link.chat_id) === Number(chatId)){
              bound++;
              const lang = link.lang || "ru";
              // Имя из Telegram — для приветствия в личном кабинете (в alert_meta, миграция не нужна)
              const fn = m.from && String(m.from.first_name || "").trim().slice(0, 40);
              if(fn) await metaSet("tgname:" + chatId, {n:fn}).catch(() => {});
              if(wantPhone){
                await tg("sendMessage", {chat_id:chatId, text:tx(lang).phoneAsk, reply_markup:{keyboard:[[{text:tx(lang).phoneBtn, request_contact:true}]], resize_keyboard:true, one_time_keyboard:true}});
              }else{
                await send(chatId, `${tx(lang).welcome}\n\n${await subsSummary(token, lang)}`, [{text:tx(lang).openCab, url:SITE + "/cabinet"}]);
                await onbAskName(chatId, lang, fn).catch(() => {});
              }
              continue;
            }
          }
        }
        await send(chatId, tx("ru").startBare);
      }else if(/^\/stop\b/i.test(text)){
        const links = await sb(`/alert_links?chat_id=eq.${chatId}&select=token,lang`).catch(() => []);
        for(const l of links) await sb(`/alert_subs?token=eq.${q(l.token)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({active:false})}).catch(() => {});
        await send(chatId, tx((links[0] && links[0].lang) || "ru").stopped);
      }else if(/^\/cabinet\b/i.test(text)){
        const links = await sb(`/alert_links?chat_id=eq.${chatId}&select=lang&limit=1`).catch(() => []);
        const lang = (links[0] && links[0].lang) || "ru";
        await send(chatId, tx(lang).cabText, [{text:tx(lang).openCab, url:SITE + "/cabinet"}]);
      }else if(/^\/list\b/i.test(text)){
        const links = await sb(`/alert_links?chat_id=eq.${chatId}&select=token,lang&limit=1`).catch(() => []);
        await send(chatId, links[0] ? await subsSummary(links[0].token, links[0].lang || "ru") : tx("ru").none);
      }else if(text && text[0] !== "/"){
        if(await onbHandleText(chatId, text).catch(() => false)) continue;   // ответ на «как к вам обращаться» — не в переписку
        await inboundMsg(chatId, text, m).catch(() => {});   // обычный текст клиента → переписка в админке
      }
    }
    if(last != null) await metaSet("tg_offset", {o:last + 1});
    return {ok:true, updates:(r.result || []).length, bound};
  }

  // ---------- обработка подписок ----------
  async function linksFor(tokens){
    if(!tokens.length) return {};
    const rows = await sb(`/alert_links?token=in.(${tokens.map(q).join(",")})&chat_id=not.is.null&select=token,chat_id,lang,prefs`).catch(() => []);
    const out = {};
    for(const r of rows) out[r.token] = r;
    return out;
  }
  const patchSub = (id, body) => sb(`/alert_subs?id=eq.${id}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify(body)}).catch(() => {});

  function lotLine(l, lang){
    const T = tx(lang);
    const title = l.title || [l.year, l.make, l.model].filter(Boolean).join(" ") || l.id;
    const bid = Number(l.currentBid) > 0 ? ` · ${T.bid} $${money(l.currentBid)}` : "";
    const when = l.auctionDate ? ` · ${fmtDate(l.auctionDate, lang)}` : "";
    return `• <a href="${lotUrl(l.id)}">${esc(title)}</a>${l.vin ? ` · <code>${esc(l.vin)}</code>` : ""}${bid}${when}`;
  }

  // «Выгодные лоты» (08.12.2026): строка лота с причиной выгоды (по битам api_lots.deal_mask)
  function dealLine(l, lang){
    const T = tx(lang), bg = require("./bargains");
    const base = lotLine(l, lang);
    const d = l.deal;
    if(!d || !d.mask) return base;
    const why = ["buynow", "bid", "reserve", "arch", "acv", "light"].filter(k => d.mask & bg.BIT[k]).map(k => (T.dealWhy || {})[k]).filter(Boolean);
    const ref = d.lo > 0 && d.hi > 0 ? ` · ${T.dealRef} $${money(d.lo)}–$${money(d.hi)}` : "";
    return `${base}${ref}${why.length ? `\n   ↳ ${esc(why.slice(0, 2).join("; "))}` : ""}`;
  }
  const PREF_DEFAULT = {date:true, timed:true, day:true, hour:true, buynow:true, play:true, cars:true, digest:true};
  const localYmd = ms => new Date(ms).toLocaleDateString("en-CA", {timeZone:"Europe/Chisinau"});
  const localHour = ms => Number(new Date(ms).toLocaleString("en-GB", {timeZone:"Europe/Chisinau", hour:"2-digit", hour12:false}));

  async function processLots(now, out){
    const subs = (await sb(`/alert_subs?kind=eq.lot&active=eq.true&select=*&order=sale_date.asc.nullslast&limit=300`).catch(() => [])).filter(x => !/^ca-/.test(x.lot_id || ""));
    if(!subs.length) return;
    const links = await linksFor([...new Set(subs.map(s => s.token))]);
    const live = subs.filter(s => links[s.token]);
    if(!live.length) return;
    const ids = [...new Set(live.map(s => s.lot_id))];
    const rows = await sb(`/api_lots?id=in.(${ids.map(q).join(",")})&select=id,sale_date,status_id,final_bid,current_bid,buy_now,archived,vin,lot,payload`).catch(() => []);
    const byId = {}; for(const r of rows) byId[r.id] = r;
    // Продажа могла уйти в архивную копию, если лот выставили заново (id вида <lot>-sYYYYMMDD)
    const copyIds = live.filter(s => s.sale_date && Date.parse(s.sale_date) < now).map(s => `${s.lot_id}-s${ymd(s.sale_date)}`);
    const copies = {};
    if(copyIds.length){
      const cr = await sb(`/api_lots?id=in.(${copyIds.map(q).join(",")})&select=id,final_bid,status_id,archived`).catch(() => []);
      for(const r of cr) copies[r.id] = r;
    }
    // Данные списка в базе могут отставать (лот продан на Timed, а в списке ещё «сегодня торги»): для ближайших лотов подписчиков
    // спрашиваем сам лот — его дата и статус точнее. Лоты в стадии 2 (торги прошли, исход ещё не «продан»/
    // «не продан» навсегда) опрашиваем дольше — до NOTSOLD_WATCH_MS, а не только −3ч, иначе Buy Now,
    // появившийся на следующее утро, никто не увидит (02.10.2026).
    const liveMap = {};
    // 27.11.2026 (лимит провайдера исчерпан): опрос лотов подписчиков самим фидом — раз в 15 мин (каждый 5-й тик крона), а не каждые 3 мин:
    // Buy Now у провайдера обновляется раз в ~15 мин, чаще смотреть нечего. Между опросами работаем по данным базы.
    if(liveLot && Math.floor(Date.now() / 180000) % 5 === 0){
      const soonIds = [...new Set(live.filter(x => {
        const st = Number(x.stage) || 0;
        if(st >= 3) return false;
        if(!x.sale_date) return true;
        const dt = Date.parse(x.sale_date);
        if(dt < now + 36 * 3600e3 && dt > now - 3 * 3600e3) return true;
        return st === 2 && now - dt < NOTSOLD_WATCH_MS;
      }).map(x => x.lot_id))].slice(0, 60);
      for(let i = 0; i < soonIds.length; i += 8) await Promise.all(soonIds.slice(i, i + 8).map(async id => { try{ liveMap[id] = await liveLot(id); }catch(_){} }));
    }
    for(const s of live){
      const link = links[s.token], lang = link.lang || "ru", T = tx(lang);
      const prefs = {...PREF_DEFAULT, ...(link.prefs || {})};
      let row = byId[s.lot_id];
      const lv = liveMap[s.lot_id];
      if(lv){
        row = {...(row || {payload:{}})};
        if(lv.auctionDate) row.sale_date = lv.auctionDate;
        row.status_id = lv.statusId; row.current_bid = lv.currentBid; row.buy_now = lv.buyNow;
        if(lv.sold){ row.final_bid = lv.finalBid; row.archived = true; }
      }
      const pl = (row && row.payload) || {};
      const title = s.lot_title || pl.title || s.lot_id;
      const btn = [{text:T.openLot, url:lotUrl(s.lot_id)}];
      const head = `${lotBlock(title, s.lot_id, (row && row.vin) || (s.state && s.state.v) || "", (row && row.lot) || (s.state && s.state.n) || "")}\n\n`;
      const st = {...(s.state || {})};                       // d: дата была, t: Timed был, b: Buy Now был, day/hour: ключи уже отправленных
      const patch = {};
      let dead = false;
      const say = async (text, extra) => {
        const r = await send(link.chat_id, `${head}${text}`, btn, {push:true});
        if(r.dead) dead = true;
        patch.last_sent = new Date().toISOString();
        if(extra) Object.assign(patch, extra);
        return r;
      };

      if(!row){
        // Лот исчез из базы: без даты ждём неделю, с датой — сутки после торгов
        const age = now - Date.parse(s.created_at || 0);
        const done = s.sale_date ? now - Date.parse(s.sale_date) > 24 * 3600e3 : age > 7 * 24 * 3600e3;
        if(done) await patchSub(s.id, {active:false});
        continue;
      }

      const curTimed = !!pl.timed && /^iaai/.test(s.lot_id);
      const curBuy = Number(row.buy_now) > 0 ? Number(row.buy_now) : 0;
      let saleIso = row.sale_date || null;
      let saleMs = saleIso ? Date.parse(saleIso) : NaN;
      const storedMs = s.sale_date ? Date.parse(s.sale_date) : NaN;

      // 1) появилась дата аукциона (раньше её не было)
      if(!st.d && Number.isFinite(saleMs) && saleMs > now - 3600e3){
        if(prefs.date) await say(T.dateSet(fmtDate(saleIso, lang)));
        st.d = true; patch.sale_date = saleIso; patch.stage = 0; st.hour = null; st.day = null; out.dateSet++;
      }else if(Number.isFinite(saleMs) && Number.isFinite(storedMs) && saleMs > now && Math.abs(saleMs - storedMs) > 6 * 3600e3){
        // Лот перенесли на другую дату (в будущем) — сбрасываем и notSold: иначе если прошлый
        // раунд закрылся без продажи, уведомление о ВТОРОМ несостоявшемся раунде молчит навсегда
        // (27.10.2026, QA-аудит; тот же жизненный цикл «релист под тем же номером», что в CLAUDE.md).
        if(prefs.play) await say(T.moved(fmtDate(saleIso, lang)));
        patch.sale_date = saleIso; patch.stage = 0; st.hour = null; st.day = null; st.notSold = false; out.moved++;
      }else if(Number.isFinite(saleMs) && !Number.isFinite(storedMs)){
        patch.sale_date = saleIso;
      }
      if(Number.isFinite(saleMs)) st.d = true;

      // 2) IAAI: лот появился на Timed-торгах
      if(curTimed && !st.t){
        if(prefs.timed) await say(T.timedOn(Number.isFinite(saleMs) ? fmtDate(saleIso, lang) : ""));
        out.timedOn++;
      }
      st.t = curTimed;

      // 5) появился Buy Now
      if(curBuy && !st.b){
        if(prefs.buynow) await say(T.buyNow(money(curBuy)));
        out.buyNow++;
      }
      st.b = curBuy;

      if(Number.isFinite(saleMs)){
        const copy = copies[`${s.lot_id}-s${ymd(s.sale_date)}`];
        const soldFrom = (row.archived && Number(row.status_id) === 6 && Number(row.final_bid) > 0 && saleMs <= now) ? row
          : (copy && Number(copy.status_id) === 6 && Number(copy.final_bid) > 0) ? copy : null;
        const stage = Number(patch.stage != null ? patch.stage : s.stage) || 0;
        if(soldFrom){
          if(prefs.play) await say(T.sold(money(soldFrom.final_bid)));
          patch.stage = 3; patch.active = false; out.sold++;
        }else if(now >= saleMs){
          if(stage < 2 && now - saleMs < 4 * 3600e3){
            if(prefs.play) await say(T.playing(curTimed));
            patch.stage = 2; out.playing++;
          }else if(now - saleMs > 12 * 3600e3){
            // «Не продан» шлём один раз (флаг в state, не в stage — stage остаётся 2, иначе лот
            // выпадает из soonIds и мы больше не узнаем о Buy Now/перевыставлении). Подписку глушим
            // насовсем только после NOTSOLD_WATCH_MS без изменений — раньше это происходило сразу
            // через 12ч, и «утренний» Buy Now никто уже не видел.
            if(!st.notSold && prefs.play){ await say(T.notSold); out.notSold++; }
            st.notSold = true;
            patch.stage = 2;
            if(now - saleMs > NOTSOLD_WATCH_MS){ patch.stage = 3; patch.active = false; }
          }
        }else{
          // 30.11.2026: ключ «уже отправлено» — по времени в мс, а не по строке даты: база отдаёт «…+00:00», живой запрос лота — «…000000Z»,
          // строки разные → напоминание «через N мин» уходило заново при каждой смене источника (BMW M4 12718152: 4 сообщения за 20 минут).
          const hourKey = String(saleMs);
          // 3) день аукциона: в 10:00 по Кишинёву (или при подписке позже в тот же день) — если до торгов больше часа
          if(st.day !== localYmd(saleMs) && localYmd(saleMs) === localYmd(now) && (localHour(now) >= DAY_NOTIFY_HOUR) && saleMs - now > LOT_REMIND_MS){
            if(prefs.day) await say(T.dayOf(fmtDate(saleIso, lang), Math.round((saleMs - now) / 3600e3)));
            st.day = localYmd(saleMs); out.dayOf++;
          }
          // 4) за час
          if(saleMs - now <= LOT_REMIND_MS && st.hour !== hourKey && !(st.hour && Date.parse(st.hour) === saleMs)){
            if(prefs.hour){
              const mins = Math.max(1, Math.round((saleMs - now) / 60000));
              const bid = Number(row.current_bid) > 0 ? `\n${T.bid}: $${money(row.current_bid)}` : "";
              await say(`${T.soon(curTimed, mins)}\n${T.date}: ${fmtDate(saleIso, lang)}${bid}`);
            }
            st.hour = hourKey; patch.stage = Math.max(1, Number(s.stage) || 0); out.soon++;
          }
        }
      }else if(s.created_at && now - Date.parse(s.created_at) > 60 * 24 * 3600e3){
        patch.active = false;                                // без даты за 60 дней так и не появилась
      }

      patch.state = st;
      if(dead){ await sb(`/alert_subs?token=eq.${q(s.token)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({active:false})}).catch(() => {}); continue; }
      await patchSub(s.id, patch);
    }
  }

  // ---- Поиски в каталогах целых авто (Канада / Корея) ----
  function catUsd(car, rates, src){
    try{
      const ogc = require("./og-catcar");
      const p = ogc.priceOf(ogc.defaultListing(car), src);
      if(!p) return 0;
      const c = String(p.cur || "").toLowerCase();
      if(c === "usd") return p.amount;
      if(c === "cad" && rates && rates.usdCad) return p.amount / rates.usdCad;
      if(c === "krw" && rates && rates.usdKrw) return p.amount / rates.usdKrw;
      if(c === "eur" && rates && rates.usdEur) return p.amount / rates.usdEur;
    }catch(_){}
    return 0;
  }
  function catLine(car, src, rates, lang){
    const {catSlug} = require("./slug");
    const title = [car.year, car.brand && car.brand.name, car.model && car.model.name].filter(Boolean).join(" ") || String(car.id);
    const ls = require("./og-catcar").defaultListing(car);
    const usd = catUsd(car, rates, src);
    const km = ls && Number(ls.odometer) > 0 ? ` · ${money(ls.odometer)} ${lang === "en" ? "km" : "км"}` : "";
    const price = usd > 0 ? ` · ≈ $${money(Math.round(usd / 10) * 10)}` : "";
    let extra = "";
    if(src === "ca" && ls){
      const at = Date.parse(ls.auction_at || "");
      if(Number.isFinite(at)) extra += `\n   🕒 ${lang === "en" ? "auction" : lang === "ro" ? "licitație" : "торги"}: ${fmtDate(new Date(at).toISOString(), lang)}`;
      const mk = Number(ls.source_data && ls.source_data.market_price_average);
      if(mk > 0 && rates && rates.usdCad) extra += `${extra ? " · " : "\n   "}${lang === "en" ? "market" : lang === "ro" ? "piață" : "рынок"} ≈ $${money(Math.round(mk / rates.usdCad / 10) * 10)}`;
    }
    return `• <a href="${SITE}${CAT_SRC[src].path}/${encodeURIComponent(catSlug(car))}">${esc(title)}</a>${price}${km}${extra}`;
  }
  function catParams(qs, src, page){
    const p = new URLSearchParams(qs || "");
    for(const k of CAT_DROP_KEYS) p.delete(k);
    p.set("src", src); p.set("sort", "newest"); p.set("per_page", "50"); p.set("page", String(page || 1)); p.set("lang", "en");
    return p;
  }
  // «Новая» машина для уведомления: объявление создано не раньше подписки (у провайдера бывают массовые перезаливки с одной датой
  // created_at — без этой проверки при тасовке порядка они приходили бы как «новые»), а у Канады торги ещё не прошли.
  function catIsNew(car, src, now, sinceMs){
    const ls = require("./og-catcar").defaultListing(car) || {};
    const cr = Date.parse(ls.created_at || "");
    if(Number.isFinite(cr) && Number.isFinite(sinceMs) && cr < sinceMs) return false;
    if(src === "ca"){ const at = Date.parse(ls.auction_at || ""); if(Number.isFinite(at) && at < now) return false; }
    return true;
  }
  // Источник подписки-поиска: "ca" / "kr" для каталогов целых авто, "" для обычного поиска аукционов.
  function catSubOf(qs){
    const src = String(new URLSearchParams(qs || "").get("src") || "").toLowerCase();
    return CAT_SRC[src] ? src : "";
  }
  async function processCatSearch(s, link, now, out){
    const src = catSubOf(s.qs);
    if(!src || !catSearch) return;
    if(s.last_check && now - Date.parse(s.last_check) < CAT_CHECK_GAP_MS) return;
    const startedAt = new Date().toISOString();
    let res = null;
    try{ res = await catSearch(catParams(s.qs, src)); }catch(_){ res = null; }
    if(!res || !Array.isArray(res.items)){ out.searchErr++; return; }
    const seen = new Set(Array.isArray(s.state && s.state.seen) ? s.state.seen : []);
    const baseline = !(s.state && Array.isArray(s.state.seen));       // первый проход без снимка — просто запоминаем, не шлём
    const sinceMs = Date.parse(s.created_at || "") - 10 * 60e3;
    const isFresh = c => c.id && !seen.has(String(c.id)) && catIsNew(c, src, now, sinceMs);
    // Все 50 свежих на первой странице — новых больше, чем влезает: добираем ещё 2 страницы (ограничение, чтобы не нагружать провайдера)
    let items = res.items.slice();
    for(let pg = 2; pg <= 3 && !baseline && items.length >= 50 * (pg - 1) && items.slice(-50).every(isFresh); pg++){
      let more = null; try{ more = await catSearch(catParams(s.qs, src, pg)); }catch(_){ more = null; }
      if(!more || !Array.isArray(more.items) || !more.items.length) break;
      items = items.concat(more.items);
    }
    const ids = items.map(c => String(c.id)).filter(Boolean);
    const fresh = baseline ? [] : items.filter(isFresh);
    const nextSeen = [...ids, ...seen].filter((v, i, a) => a.indexOf(v) === i).slice(0, CAT_SEEN_KEEP);
    if(!fresh.length){ await patchSub(s.id, {last_check:startedAt, state:{seen:nextSeen}}); return; }
    const lang = link.lang || "ru", T = tx(lang);
    let rates = null; try{ rates = catRates ? await catRates() : null; }catch(_){}
    const back = new URLSearchParams(s.qs || ""); CAT_DROP_KEYS.forEach(k => back.delete(k));
    const openUrl = `${SITE}${CAT_SRC[src].path}${back.toString() ? "?" + back.toString() : ""}`;
    const shown = fresh.slice(0, 5);
    const text = `${T.newCars(fresh.length >= 150 ? "150+" : fresh.length, esc(s.name || ""))}\n\n${shown.map(c => catLine(c, src, rates, lang)).join("\n")}${fresh.length > shown.length ? `\n${T.more(fresh.length - shown.length)}` : ""}`;
    const r = await send(link.chat_id, text, [{text:T.openAll, url:openUrl}], {push:true});
    if(!r.ok && !r.dead){ out.searchErr++; return; }                  // временный сбой Telegram — курсор и «виденные» не двигаем
    await patchSub(s.id, r.dead ? {active:false} : {last_check:startedAt, last_sent:startedAt, sent_count:(Number(s.sent_count) || 0) + 1, state:{seen:nextSeen}});
    out.newMsgs++;
  }

  // ---- Целые авто Канады (каталог OpenLane): «Следить за лотом» — напоминания про день торгов, час, 15 минут, перенос и итог ----
  const CA_GAP_NEAR_MS = 12 * 60e3, CA_GAP_FAR_MS = 6 * 3600e3;
  async function processCaLots(now, out, budgetMs){
    if(!catCar) return;
    const t0 = Date.now();
    const subs = await sb(`/alert_subs?kind=eq.lot&lot_id=like.ca-*&active=eq.true&select=*&order=sale_date.asc.nullslast&limit=200`).catch(() => []);
    if(!subs.length) return;
    const links = await linksFor([...new Set(subs.map(x => x.token))]);
    let rates = null;
    for(const s of subs){
      if(Date.now() - t0 > budgetMs) break;
      const link = links[s.token]; if(!link) continue;
      const st = {...(s.state || {})};
      if(st.res) continue;
      const saleMs0 = s.sale_date ? Date.parse(s.sale_date) : NaN;
      const near = !Number.isFinite(saleMs0) || (saleMs0 < now + 36 * 3600e3);
      const gap = near ? CA_GAP_NEAR_MS : CA_GAP_FAR_MS;
      if(st.t && now - st.t < gap) continue;
      let car = null; try{ car = await catCar(String(s.lot_id).slice(3)); }catch(_){ car = null; }
      st.t = now;
      if(!car){                                                    // провайдер не отдал машину: после нескольких промахов подписку закрываем
        st.miss = (st.miss || 0) + 1;
        await patchSub(s.id, st.miss >= 6 ? {active:false, state:st} : {state:st});
        continue;
      }
      st.miss = 0;
      const ls = require("./og-catcar").defaultListing(car) || {};
      const sd = ls.source_data || {}, oa = sd.openlane_auction || {};
      const lang = link.lang || "ru", T = tx(lang), prefs = {...PREF_DEFAULT, ...(link.prefs || {})};
      const saleMs = Date.parse(ls.auction_at || oa.ends_at || "");
      const saleIso = Number.isFinite(saleMs) ? new Date(saleMs).toISOString() : null;
      const title = [car.year, car.brand && car.brand.name, car.model && car.model.name].filter(Boolean).join(" ") || s.lot_title || s.lot_id;
      const start = Number(sd.starting_bid || oa.start_price || 0), bid = Number(ls.current_bid) || 0, hasBid = bid > 0 && bid > start;
      if(!rates){ try{ rates = catRates ? await catRates() : null; }catch(_){ rates = null; } }
      const bidText = n => `${money(n)} CAD${rates && rates.usdCad ? ` ≈ $${money(Math.round(n / rates.usdCad / 10) * 10)}` : ""}`;
      const bidLine = hasBid ? `${T.caBid}: ${bidText(bid)}` : (start >= 500 ? `${T.caBid}: ${bidText(start)}` : "");
      const url = `${SITE}/canada/${encodeURIComponent(require("./slug").catSlug(car))}`;
      const head = `<b>${esc(title)}</b>${car.vin ? `\nVIN <code>${esc(String(car.vin).toUpperCase())}</code>` : ""}\n${url}\n\n`;
      const btn = [{text:T.openLot, url}];
      const patch = {};
      let dead = false;
      const say = async text => { const r = await send(link.chat_id, head + text, btn, {push:true}); if(r.dead) dead = true; patch.last_sent = new Date().toISOString(); };
      if(saleIso){
        if(!Number.isFinite(saleMs0)){ if(prefs.date) await say(T.dateSet(fmtDate(saleIso, lang))); }
        else if(Math.abs(saleMs - saleMs0) > 2 * 3600e3 && saleMs0 > now - 3600e3){
          if(prefs.play) await say(T.moved(fmtDate(saleIso, lang)));
          st.day = st.hour = st.m15 = undefined;
        }
        patch.sale_date = saleIso;
        const key = String(saleMs), left = saleMs - now;
        if(left > LOT_REMIND_MS && st.day !== localYmd(saleMs) && localYmd(saleMs) === localYmd(now) && localHour(now) >= DAY_NOTIFY_HOUR){
          if(prefs.day) await say(T.caDay(fmtDate(saleIso, lang), Math.round(left / 3600e3), bidLine));
          st.day = localYmd(saleMs);
        }
        if(left > 0 && left <= LOT_REMIND_MS && st.hour !== key){
          if(prefs.hour) await say(T.caSoon(Math.max(1, Math.round(left / 60000)), bidLine));
          st.hour = key;
        }
        if(left > 0 && left <= 15 * 60e3 && st.m15 !== key){
          if(prefs.hour) await say(T.caSoon(Math.max(1, Math.round(left / 60000)), bidLine));
          st.m15 = key;
        }
        if(left < -10 * 60e3){                                         // торги закончились: итог (последняя ставка) и закрываем подписку
          if(prefs.play) await say(hasBid ? T.caResult(bidText(bid)) : T.caNoBids);
          st.res = true; patch.stage = 3; patch.active = false; out.sold = (out.sold || 0) + 1;
        }
      }
      patch.state = st;
      if(dead){ await patchSub(s.id, {active:false}); continue; }
      await patchSub(s.id, patch);
    }
  }

  async function processSearches(now, out, budgetMs){
    const t0 = Date.now();
    const olderCheck = new Date(now - SEARCH_CHECK_GAP_MS).toISOString();
    const subs = await sb(`/alert_subs?kind=eq.search&active=eq.true&last_check=lt.${q(olderCheck)}&select=*&order=last_check.asc&limit=8`).catch(() => []);
    if(!subs.length) return;
    const links = await linksFor([...new Set(subs.map(s => s.token))]);
    for(const s of subs){
      if(Date.now() - t0 > budgetMs) break;
      const link = links[s.token];
      if(!link) continue;                                 // Telegram ещё не подключён — пока не проверяем
      if(catSubOf(s.qs)){ await processCatSearch(s, link, now, out); continue; }
      if(s.last_sent && now - Date.parse(s.last_sent) < SEARCH_MIN_GAP_MS) continue;
      const lang = link.lang || "ru", T = tx(lang);
      const p = new URLSearchParams(s.qs || "");
      for(const k of ["page", "per_page", "lang", "firstSeenFrom", "dealSinceFrom"]) p.delete(k);
      const since = new Date(Date.parse(s.last_check) - 3000).toISOString();
      const startedAt = new Date().toISOString();
      // подписка на «Выгодные» (deal=1): шлём лоты, которые СТАЛИ выгодными после прошлой проверки, а не просто новые
      const isDeal = p.get("deal") === "1" || !!p.get("dealType");
      if(isDeal){ p.set("dealSinceFrom", since); p.set("sort", "deal_best"); if(!p.get("tab")) p.set("tab", "soon"); }
      else p.set("firstSeenFrom", since);
      p.set("per_page", "6"); p.set("page", "1");
      if(!isDeal && (!p.get("sort") || p.get("sort") === "smart")) p.set("sort", "soon");
      let res = null;
      try{ res = await searchFromDb(p); }catch(_){ res = null; }
      if(!res || !Array.isArray(res.items)){ out.searchErr++; continue; }   // база недоступна — курсор не двигаем
      const total = Number(res.total) || res.items.length;
      if(!res.items.length){ await patchSub(s.id, {last_check:startedAt}); continue; }
      const shown = res.items.slice(0, 5);
      const back = new URLSearchParams(s.qs || ""); ["page", "per_page", "firstSeenFrom", "dealSinceFrom", "lang"].forEach(k => back.delete(k));
      const openUrl = `${SITE}/auctions${back.toString() ? "?" + back.toString() : ""}`;
      const text = isDeal
        ? `${T.dealHead(total, esc(s.name || ""))}\n\n${shown.map(l => dealLine(l, lang)).join("\n")}${total > shown.length ? `\n${T.more(total - shown.length)}` : ""}\n\n${T.dealNote}`
        : `${T.newHead(total, esc(s.name || ""))}\n\n${shown.map(l => lotLine(l, lang)).join("\n")}${total > shown.length ? `\n${T.more(total - shown.length)}` : ""}`;
      const r = await send(link.chat_id, text, [{text:T.openAll, url:openUrl}], {push:true});
      // 27.10.2026 (QA-аудит): временный сбой Telegram (не блокировка) раньше всё равно двигал
      // last_check вперёд — новые лоты, попавшие в это окно, больше никогда не попадали бы в выдачу.
      if(!r.ok && !r.dead){ out.searchErr++; continue; }
      await patchSub(s.id, r.dead ? {active:false} : {last_check:startedAt, last_sent:startedAt, sent_count:(Number(s.sent_count) || 0) + 1});
      out.newMsgs++;
    }
  }


  // ---------- «Мои машины» из кабинета: пишем клиенту в Telegram, когда машина сменила этап ----------
  const CAR_RECHECK_MS = 3 * 3600e3;
  async function fetchTrack(vin){
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
    try{
      const r = await fetch(`${SITE}/api/w8-tracking?vin=${encodeURIComponent(vin)}`, {signal: ctl.signal, headers: {accept: "application/json"}});
      if(!r.ok) return null;
      return await r.json();
    }catch(_){ return null; }
    finally{ clearTimeout(timer); }
  }
  async function processCars(budgetMs, out){
    out.cars = 0; out.carMsgs = 0;
    const deadline = Date.now() + budgetMs;
    const cutoff = new Date(Date.now() - CAR_RECHECK_MS).toISOString();
    // updated_at двигаем при каждой проверке → очередь идёт по кругу, самые давние — первыми
    const rows = await sb(`/cab_items?kind=eq.car&updated_at=lt.${q(cutoff)}&select=chat_id,key,data&order=updated_at.asc&limit=12`).catch(() => null);
    if(!rows || !rows.length) return;
    for(let i = 0; i < rows.length && Date.now() < deadline - 3000; i += 4){
      await Promise.all(rows.slice(i, i + 4).map(async row => {
        const d = await fetchTrack(row.key);
        const st = trackState(d);
        const data = Object.assign({}, row.data || {});
        data.checkedAt = Date.now();
        if(st && st.key){
          const prev = data.stage || "";
          if(prev && prev !== st.key){
            const lk = await sb(`/alert_links?chat_id=eq.${row.chat_id}&select=lang,prefs&limit=1`).catch(() => []);
            const link = lk[0] || {};
            if(((link.prefs || {}).cars) !== false){
              const lang = link.lang || "ru";
              const res = await send(row.chat_id, carMessage(st, row.key, lang), [{text: (CAR_TXT[lang] || CAR_TXT.ru).btn, url: SITE + "/cabinet#cars"}], {push:true});
              if(res.ok) out.carMsgs++;
            }
          }
          data.stage = st.key;
          if(st.name && !data.label) data.label = st.name.slice(0, 80);
          if(st.eta) data.eta = st.eta;
        }
        out.cars++;
        await sb(`/cab_items?chat_id=eq.${row.chat_id}&kind=eq.car&key=eq.${q(row.key)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({data, updated_at:new Date().toISOString()})}).catch(() => {});
      }));
    }
  }


  // Утренняя сводка по избранному: раз в сутки (с 9:00 по Кишинёву), только если есть что сказать —
  // торги в ближайшие 48 ч или уже сыгравшие. Данные берём из сохранённых в кабинете карточек (cab_items fav).
  const DIGEST_TXT = {
    ru:{h:"☀️ Утренняя сводка по избранному", today:"Сегодня", tomorrow:"Завтра", past:"Уже прошли торги", open:"Открыть кабинет"},
    ro:{h:"☀️ Rezumat de dimineață despre favorite", today:"Astăzi", tomorrow:"Mâine", past:"Licitații încheiate", open:"Deschide contul"},
    en:{h:"☀️ Morning digest of your favourites", today:"Today", tomorrow:"Tomorrow", past:"Auctions already held", open:"Open account"}
  };
  async function processDigest(budgetMs, out){
    out.digest = 0;
    const now = Date.now(), h = localHour(now);
    if(h < 9 || h > 12) return;
    const day = localYmd(now), deadline = now + budgetMs;
    const links = await sb(`/alert_links?chat_id=not.is.null&select=token,chat_id,lang,prefs&limit=500`).catch(() => null);
    if(!links) return;
    for(const link of links){
      if(Date.now() > deadline - 3000) break;
      if(((link.prefs || {}).digest) === false) continue;
      const mk = `digest:${link.chat_id}`;
      const m = await sb(`/alert_meta?k=eq.${q(mk)}&select=v&limit=1`).catch(() => null);
      if(m && m[0] && m[0].v && m[0].v.day === day) continue;
      const favs = await sb(`/cab_items?chat_id=eq.${link.chat_id}&kind=eq.fav&select=key,data&limit=300`).catch(() => null);
      if(!favs) continue;
      const groups = {today:[], tomorrow:[], past:[]};
      for(const f of favs){
        const l = f.data || {};
        const ms = Date.parse(l.auctionDate || "");
        if(!Number.isFinite(ms)) continue;
        const dd = localYmd(ms);
        if(dd === day) groups[ms < now ? "past" : "today"].push(l);
        else if(dd === localYmd(now + 86400000)) groups.tomorrow.push(l);
        else if(ms < now && now - ms < 36 * 3600e3) groups.past.push(l);
      }
      // отметка «отправлено» ставится всегда — иначе пустая сводка пересчитывалась бы каждые 3 минуты
      await sb(`/alert_meta?on_conflict=k`, {method:"POST", headers:{prefer:"resolution=merge-duplicates,return=minimal"}, body:JSON.stringify({k:mk, v:{day}, updated_at:new Date().toISOString()})}).catch(() => {});
      if(!groups.today.length && !groups.tomorrow.length && !groups.past.length) continue;
      const lang = link.lang || "ru", D = DIGEST_TXT[lang] || DIGEST_TXT.ru;
      const part = (title, arr) => arr.length ? `\n<b>${title}</b>\n` + arr.slice(0, 8).map(l => lotLine(l, lang)).join("\n") : "";
      const text = `<b>${D.h}</b>` + part(D.today, groups.today) + part(D.tomorrow, groups.tomorrow) + part(D.past, groups.past);
      await send(link.chat_id, text, [{text:D.open, url:SITE + "/cabinet#fav"}], {push:true}).catch(() => {});
      out.digest++;
    }
  }

  // «Лот дня» (27.11.2026): раз в сутки в 10–12 по Кишинёву берём лучший лот витрины (минимум ремонта,
  // см. action=showcase) и шлём менеджеру ЧЕРНОВИК со ссылкой — страница лота с ?post=1 сразу открывает окно
  // публикации в канал. Сам в канал НИЧЕГО не публикуем: решает Федор. Уже предлагавшиеся лоты не повторяем.
  async function processLotOfDay(budgetMs, out){
    out.lotday = 0;
    const now = Date.now(), h = localHour(now);
    if(h < 10 || h > 12) return;
    const day = localYmd(now);
    const m = await sb(`/alert_meta?k=eq.lotday&select=v&limit=1`).catch(() => null);
    const st = (m && m[0] && m[0].v) || {};
    if(st.day === day) return;
    const cl = require("./clients");
    const r = await Promise.race([
      fetch(cl.SITE + "/api/auctions?action=showcase").then(x => x.ok ? x.json() : null),
      new Promise(res => setTimeout(() => res(null), Math.max(2000, budgetMs)))
    ]).catch(() => null);
    const items = (r && r.items) || [];
    const seen = Array.isArray(st.seen) ? st.seen : [];
    const pick = items.find(it => it && it.id && seen.indexOf(String(it.id)) < 0);
    if(!pick){ await cl.metaSet(sb, "lotday", {day, seen}).catch(() => {}); return; }
    const slug = require("./slug").lotSlug({auction: pick.auction, lot: pick.lot, title: pick.title, vin: pick.vin});
    const url = cl.SITE + "/auctions/" + slug + "?post=1";
    const bid = Number(pick.currentBid || 0);
    const text = "📣 <b>Лот дня — черновик для канала</b>\n" + cl.esc(String(pick.title || pick.id)) +
      (pick.year ? " · " + pick.year : "") + (bid ? " · ставка $" + bid.toLocaleString("en-US") : "") +
      "\nОткройте страницу лота, проверьте текст и нажмите «Опубликовать». Без вашего клика ничего не уйдёт в канал.";
    const ok = await cl.notifyManager(sb, "lotday", text, [{text: "Открыть и опубликовать", url}]).catch(() => false);
    if(ok){ out.lotday = 1; await cl.metaSet(sb, "lotday", {day, seen: seen.concat(String(pick.id)).slice(-60)}).catch(() => {}); }
  }
  async function tick(){
    const out = {ok:true, soon:0, playing:0, sold:0, notSold:0, moved:0, dateSet:0, timedOn:0, dayOf:0, buyNow:0, newMsgs:0, searchErr:0};
    if(!tgToken()){ out.ok = false; out.reason = "no_token"; return out; }
    if(!(await takeLock("tick", 45000))) return {ok:true, skipped:true};
    const started = Date.now();
    out.poll = await pollUpdates().catch(e => ({ok:false, reason:String(e.message || e)}));
    // 14.12.2026: Mini App убран — один раз возвращаем кнопке меню бота обычный вид (раньше «Кабинет» открывал Mini App) и убираем /cabinet из списка команд
    try{
      const done = await metaGet("tg_menu_reset_v1");
      if(!done){
        const r1 = await tg("setChatMenuButton", {menu_button:{type:"default"}});
        const r2 = await tg("setMyCommands", {commands:[{command:"list", description:"Мои уведомления"}, {command:"stop", description:"Выключить уведомления"}]});
        if(r1 && r1.ok) await metaSet("tg_menu_reset_v1", {at:new Date().toISOString(), cmds:!!(r2 && r2.ok)});
      }
    }catch(_){}
    await processLots(Date.now(), out).catch(e => { out.lotErr = String(e.message || e).slice(0, 120); });
    await processCaLots(Date.now(), out, 12000).catch(e => { out.caLotErr = String(e.message || e).slice(0, 120); });
    await processSearches(Date.now(), out, Math.max(5000, 40000 - (Date.now() - started))).catch(e => { out.searchFail = String(e.message || e).slice(0, 120); });
    // 15.12.2026: автоподборка по интересам — только для включивших её в кабинете, 10–13 по Кишинёву, не больше 8 клиентов за тик
    try{ out.autopick = await require("./autopicks").run(sb, {push}, 9000); }catch(e){ out.autopickErr = String(e.message || e).slice(0, 120); }
    const left = 50000 - (Date.now() - started);
    if(left > 7000) await processCars(Math.min(left - 2000, 16000), out).catch(e => { out.carErr = String(e.message || e).slice(0, 120); });
    const left2 = 52000 - (Date.now() - started);
    if(left2 > 6000) await processDigest(Math.min(left2 - 2000, 10000), out).catch(e => { out.digestErr = String(e.message || e).slice(0, 120); });
    const left3 = 54000 - (Date.now() - started);
    if(left3 > 6000) await require("./deals").syncDeals({supabase: require("./supabase"), fetchTrack, budgetMs: Math.min(left3 - 2000, 12000)}, out).catch(e => { out.dealErr = String(e.message || e).slice(0, 120); });
    const left4 = 56000 - (Date.now() - started);
    if(left4 > 4000) await require("./deals").processReviews({supabase: require("./supabase"), budgetMs: Math.min(left4 - 1500, 6000)}, out).catch(e => { out.reviewErr = String(e.message || e).slice(0, 120); });
    const left5 = 57000 - (Date.now() - started);
    if(left5 > 4000) await processLotOfDay(Math.min(left5 - 1500, 5000), out).catch(e => { out.lotdayErr = String(e.message || e).slice(0, 120); });
    const left6 = 58000 - (Date.now() - started);
    if(left6 > 5000) await require("./site-stats").processWeeklyDigest(sb, out).catch(e => { out.weeklyErr = String(e.message || e).slice(0, 120); });
    // 15.12.2026: сторож синка — метки кронов и лимит провайдера, при поломке одно сообщение менеджеру
    try{ await require("./syncwatch").run(sb, out); }catch(e){ out.watchErr = String(e.message || e).slice(0, 120); }
    out.ms = Date.now() - started;
    return out;
  }

  // ---------- публичные действия ----------
  async function handle(action, request, response, query){
    const NO = {"cache-control":"no-store"};
    if(!tgToken() && action !== "alertdiag"){ sendJson(response, 200, {ok:false, error:"not_configured"}, NO); return true; }

    if(action === "alerttick"){ sendJson(response, 200, await tick(), NO); return true; }

    if(action === "alertdiag"){
      if(!isAdmin(request)){ sendJson(response, 401, {ok:false}); return true; }
      const info = tgToken() ? await tg("getWebhookInfo") : null;
      const counts = {};
      for(const [k, path] of [["links", "/alert_links?select=token"], ["bound", "/alert_links?chat_id=not.is.null&select=token"], ["subsActive", "/alert_subs?active=eq.true&select=id"], ["lotSubs", "/alert_subs?active=eq.true&kind=eq.lot&select=id"]]){
        counts[k] = await sb(path + "&limit=1000").then(r => r.length).catch(e => `err: ${String(e.message || e).slice(0, 60)}`);
      }
      sendJson(response, 200, {ok:true, configured:!!tgToken(), bot:tgToken() ? await botUsername() : null, webhook:info && info.result ? (info.result.url || "") : null, counts}, NO);
      return true;
    }

    // ---------- уведомление АДМИНА о новых заявках (не про поиски/лоты выше, Федор 07.10.2026) ----------
    // Тот же механизм token→alert_links→chat_id, что у обычной подписки посетителя (alertlink/pollUpdates
    // их уже умеют привязывать) — просто запоминаем, какой именно токен «главный» (admin_lead_token в
    // alert_meta), чтобы handleLead() в api/auctions.js знал, кому слать. Один и тот же бот (ALERTS_BOT_TOKEN),
    // новый секрет в Vercel не нужен.
    if(action === "alertadminbind"){
      if(!isAdmin(request)){ sendJson(response, 401, {ok:false}); return true; }
      const token = crypto.randomBytes(24).toString("base64url");
      await sb(`/alert_links`, {method:"POST", headers:{prefer:"return=minimal"}, body:JSON.stringify({token, lang:"ru"})});
      await metaSet("admin_lead_token", {token});
      const name = await botUsername();
      if(!name){ sendJson(response, 200, {ok:false, error:"bot_unavailable"}, NO); return true; }
      sendJson(response, 200, {ok:true, url:`https://t.me/${name}?start=${token}`}, NO);
      return true;
    }
    if(action === "alertadminstatus"){
      if(!isAdmin(request)){ sendJson(response, 401, {ok:false}); return true; }
      const meta = await metaGet("admin_lead_token");
      const token = meta && meta.v && meta.v.token;
      if(!token){ sendJson(response, 200, {ok:true, bound:false}, NO); return true; }
      let links = await sb(`/alert_links?token=eq.${q(token)}&select=chat_id&limit=1`).catch(() => []);
      if(!(links[0] && links[0].chat_id)){
        await pollUpdates().catch(() => {});
        links = await sb(`/alert_links?token=eq.${q(token)}&select=chat_id&limit=1`).catch(() => links);
      }
      sendJson(response, 200, {ok:true, bound:!!(links[0] && links[0].chat_id)}, NO);
      return true;
    }

    if(action === "alertlink"){
      if(request.method !== "POST"){ sendJson(response, 405, {ok:false}); return true; }
      const body = await readBody(request).catch(() => ({}));
      const lang = ["ru", "ro", "en"].includes(body.lang) ? body.lang : "ru";
      const h = ipHash(request);
      const since = new Date(Date.now() - 3600e3).toISOString();
      const recent = await sb(`/alert_links?ip_hash=eq.${h}&created_at=gt.${q(since)}&select=token&limit=20`).catch(() => []);
      if(recent.length >= 10){ sendJson(response, 429, {ok:false, error:"rate_limited"}, NO); return true; }
      const token = crypto.randomBytes(24).toString("base64url");
      await sb(`/alert_links`, {method:"POST", headers:{prefer:"return=minimal"}, body:JSON.stringify({token, lang, ip_hash:h})});
      const name = await botUsername();
      if(!name){ sendJson(response, 200, {ok:false, error:"bot_unavailable"}, NO); return true; }
      sendJson(response, 200, {ok:true, token, url:`https://t.me/${name}?start=${token}`}, NO);
      return true;
    }

    if(action === "alertstatus"){
      const token = query.get("token");
      if(!okToken(token)){ sendJson(response, 400, {ok:false}, NO); return true; }
      let links = await sb(`/alert_links?token=eq.${q(token)}&select=chat_id,lang,prefs&limit=1`).catch(() => null);
      if(!links || !links[0]){ sendJson(response, 200, {ok:true, exists:false}, NO); return true; }
      if(!links[0].chat_id){
        await pollUpdates().catch(() => {});      // Start нажат секунду назад — не ждём cron
        links = await sb(`/alert_links?token=eq.${q(token)}&select=chat_id,lang,prefs&limit=1`).catch(() => links);
      }
      const subs = await sb(`/alert_subs?token=eq.${q(token)}&active=eq.true&select=id,kind,name,qs,lot_id,lot_title,sale_date,stage&order=created_at.desc&limit=60`).catch(() => []);
      const name = await botUsername();
      const acct = links[0] && links[0].chat_id ? null : await require("./portal-account").byToken(token).catch(() => null);   // вход по почте без Telegram
      sendJson(response, 200, {ok:true, exists:true, account:!!acct, bound:!!(links[0] && links[0].chat_id), prefs:{...PREF_DEFAULT, ...((links[0] && links[0].prefs) || {})}, url:name ? `https://t.me/${name}?start=${token}` : "", subs}, NO);
      return true;
    }

    if(action === "alertpushkey"){
      try{ sendJson(response, 200, {ok:true, key: await push.publicKey()}, NO); }
      catch(e){ sendJson(response, 200, {ok:false, error:"push_unavailable"}, NO); }
      return true;
    }
    if(action === "alertpushstatus"){
      const token = query.get("token");
      if(!okToken(token)){ sendJson(response, 400, {ok:false}, NO); return true; }
      const st = await push.status(token).catch(() => ({devices:0}));
      const links = await sb(`/alert_links?token=eq.${q(token)}&select=chat_id&limit=1`).catch(() => null);
      sendJson(response, 200, {ok:true, devices:st.devices, bound:!!(links && links[0] && links[0].chat_id)}, NO);
      return true;
    }
    if(action === "alertpushsub" || action === "alertpushunsub" || action === "alertpushtest"){
      if(request.method !== "POST"){ sendJson(response, 405, {ok:false}); return true; }
      const body = await readBody(request).catch(() => ({}));
      if(!okToken(body.token)){ sendJson(response, 400, {ok:false}, NO); return true; }
      // защита от засорения: подписки заводим только на существующий токен
      const links = await sb(`/alert_links?token=eq.${q(body.token)}&select=chat_id&limit=1`).catch(() => null);
      if(!links || !links[0]){ sendJson(response, 200, {ok:false, error:"no_token"}, NO); return true; }
      if(action === "alertpushsub"){
        const ok = await push.saveSub(body.token, body.sub).catch(() => false);
        sendJson(response, ok ? 200 : 400, {ok}, NO); return true;
      }
      if(action === "alertpushunsub"){
        await push.delSub(body.token, body.endpoint).catch(() => {});
        sendJson(response, 200, {ok:true}, NO); return true;
      }
      const n = await push.sendToToken(body.token, JSON.stringify({title:"Apex Auto", body:"Уведомления включены — сюда будут приходить торги и статусы доставки.", url:"/cabinet", tag:"apex-test"})).catch(() => 0);
      sendJson(response, 200, {ok:true, sent:n}, NO);
      return true;
    }

    if(action === "alertprefs"){
      if(request.method !== "POST"){ sendJson(response, 405, {ok:false}); return true; }
      const body = await readBody(request).catch(() => ({}));
      if(!okToken(body.token)){ sendJson(response, 400, {ok:false}, NO); return true; }
      const prefs = {};
      for(const k of Object.keys(PREF_DEFAULT)) prefs[k] = body.prefs && body.prefs[k] === false ? false : true;
      await sb(`/alert_links?token=eq.${q(body.token)}`, {method:"PATCH", headers:{prefer:"return=minimal"}, body:JSON.stringify({prefs})});
      sendJson(response, 200, {ok:true, prefs}, NO);
      return true;
    }

    if(action === "alertsub" || action === "alertdel" || action === "alertdellot"){
      if(request.method !== "POST"){ sendJson(response, 405, {ok:false}); return true; }
      const body = await readBody(request).catch(() => ({}));
      if(!okToken(body.token)){ sendJson(response, 400, {ok:false, error:"bad_token"}, NO); return true; }
      const links = await sb(`/alert_links?token=eq.${q(body.token)}&select=token,chat_id&limit=1`).catch(() => []);
      if(!links[0]){ sendJson(response, 200, {ok:false, error:"unknown_token"}, NO); return true; }
      if(action === "alertdel"){
        const id = Number(body.id);
        if(!Number.isFinite(id)){ sendJson(response, 400, {ok:false}, NO); return true; }
        await sb(`/alert_subs?id=eq.${id}&token=eq.${q(body.token)}`, {method:"DELETE", headers:{prefer:"return=minimal"}});
        sendJson(response, 200, {ok:true}, NO);
        return true;
      }
      // 04.11.2026 (Федор: «подписываемся через ТГ на лоты, а отписаться больше не можем») — колокольчик на
      // карточке/странице лота знает только lot_id (локально, из localStorage), а не id строки alert_subs
      // (его показывает только панель «Сохранённые поиски» после отдельного запроса alertstatus) — поэтому
      // отписка по id (как в той панели) с колокольчика невозможна без лишнего round-trip. Отдельный экшен
      // удаляет подписку прямо по lot_id — токен+lot_id это тоже однозначный ключ (UNIQUE нет, но строк на
      // пару — не проблема, DELETE уберёт все совпавшие, включая случайные дубли от гонки двух кликов).
      if(action === "alertdellot"){
        const lotId = String(body.lot_id || "");
        if(!/^((copart|iaai)-[A-Za-z0-9_-]{3,30}|ca-[A-Za-z0-9_-]{8,40})$/.test(lotId)){ sendJson(response, 400, {ok:false}, NO); return true; }
        await sb(`/alert_subs?token=eq.${q(body.token)}&kind=eq.lot&lot_id=eq.${q(lotId)}`, {method:"DELETE", headers:{prefer:"return=minimal"}});
        sendJson(response, 200, {ok:true}, NO);
        return true;
      }
      const existing = await sb(`/alert_subs?token=eq.${q(body.token)}&active=eq.true&select=id,kind,qs,lot_id&limit=100`).catch(() => []);
      const room = MAX_SUBS_PER_TOKEN - existing.length;
      const rows = [];
      if(body.kind === "search"){
        const p = new URLSearchParams(String(body.qs || "").slice(0, 1500));
        for(const k of ["page", "per_page", "lang", "firstSeenFrom", "dealSinceFrom"]) p.delete(k);
        if(["archived", "favorites"].includes(p.get("tab"))){ sendJson(response, 200, {ok:false, error:"tab_not_supported"}, NO); return true; }
        const catSrc = catSubOf(p.toString());
        if(catSrc) p.delete("sort");                      // каталог целых авто: всегда ищем по «новые», сортировка страницы не важна
        const qs = p.toString();
        if(existing.some(e => e.kind === "search" && e.qs === qs)){ sendJson(response, 200, {ok:true, dup:true, bound:!!links[0].chat_id}, NO); return true; }
        const row = {token:body.token, kind:"search", qs, name:String(body.name || "Поиск").slice(0, 120), last_check:new Date().toISOString()};
        if(catSrc && catSearch){                           // снимок текущей выдачи: уведомляем только о машинах, которые появятся ПОСЛЕ подписки
          try{ const snap = await catSearch(catParams(qs, catSrc)); if(snap && Array.isArray(snap.items)) row.state = {seen:snap.items.map(c => String(c.id)).filter(Boolean).slice(0, CAT_SEEN_KEEP)}; }catch(_){}
        }
        rows.push(row);
      }else if(body.kind === "lot"){
        for(const l of (Array.isArray(body.lots) ? body.lots : []).slice(0, 40)){
          const id = String(l && l.id || "");
          if(!/^((copart|iaai)-[A-Za-z0-9_-]{3,30}|ca-[A-Za-z0-9_-]{8,40})$/.test(id)) continue;
          if(existing.some(e => e.kind === "lot" && e.lot_id === id)) continue;
          const sd = l.saleDate && Number.isFinite(Date.parse(l.saleDate)) ? new Date(l.saleDate).toISOString() : null;
          rows.push({token:body.token, kind:"lot", vin_hint:/^[A-HJ-NPR-Z0-9]{17}$/i.test(String(l.vin || "")) ? String(l.vin).toUpperCase() : "", lot_id:id, lot_title:String(l.title || id).slice(0, 140), name:String(l.title || id).slice(0, 140), sale_date:sd, stage:0});
        }
      }
      if(rows.length && body.kind === "lot"){
        // Снимок текущего состояния лота: события («дата назначена», «Timed», «Buy Now») сработают только на ИЗМЕНЕНИЕ
        const snap = await sb(`/api_lots?id=in.(${rows.map(r => q(r.lot_id)).join(",")})&select=id,sale_date,buy_now,vin,lot,payload`).catch(() => []);
        const byId = {}; for(const r of snap) byId[r.id] = r;
        for(const r of rows){
          const row = byId[r.lot_id];
          if(row && row.sale_date) r.sale_date = new Date(row.sale_date).toISOString();
          r.state = {v:(row && row.vin) || r.vin_hint || "", n:(row && row.lot) || String(r.lot_id).replace(/^[a-z]+-/, ""), d:!!(row && row.sale_date) || !!r.sale_date, t:!!(row && row.payload && row.payload.timed) && /^iaai/.test(r.lot_id), b:row && Number(row.buy_now) > 0 ? Number(row.buy_now) : 0};
        }
      }
      if(!rows.length){ sendJson(response, 200, {ok:true, added:0, bound:!!links[0].chat_id}, NO); return true; }
      if(room < rows.length){ sendJson(response, 200, {ok:false, error:"limit", max:MAX_SUBS_PER_TOKEN}, NO); return true; }
      const insertRows = rows.map(({vin_hint, ...rest}) => rest);
      await sb(`/alert_subs`, {method:"POST", headers:{prefer:"return=minimal"}, body:JSON.stringify(insertRows)});
      // Уже подключён к Telegram — подтверждаем сразу, чтобы клиент видел, что всё работает
      if(links[0].chat_id){
        const lk = await sb(`/alert_links?token=eq.${q(body.token)}&select=lang&limit=1`).catch(() => []);
        const T = tx((lk[0] && lk[0].lang) || "ru");
        const lotsTxt = rows.slice(0, 10).map(r => rows.length === 1 ? lotBlock(r.lot_title, r.lot_id, r.state && r.state.v, r.state && r.state.n) : `• <a href="${lotUrl(r.lot_id)}">${esc(r.lot_title)}</a>${r.state && r.state.v ? ` · <code>${esc(r.state.v)}</code>` : ""}`).join("\n");
        const msg = body.kind === "search" ? T.subSearch(esc(rows[0].name)) : `${rows.length === 1 ? T.subLot : T.subLots(rows.length)}\n${lotsTxt}`;
        await send(links[0].chat_id, msg);
      }
      sendJson(response, 200, {ok:true, added:rows.length, bound:!!links[0].chat_id}, NO);
      return true;
    }
    return false;
  }

  return {handle, tick, pollUpdates, processSearches, processCaLots};
}

module.exports = {create, trackState, carMessage};
