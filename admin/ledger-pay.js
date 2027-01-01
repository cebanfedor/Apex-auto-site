/* «Машины и оплаты»: платежи клиента и остаток долга. Чистая логика — браузер (window.LedgerPay), сервер и тесты.
   Правила Федора (01.01.2027): «сам» — платит в банке в долларах, остаток за дорогу может отдать наличными $;
   «фирма» — все платежи только в леях через банк. Растаможку клиент платит сам, здесь её не учитываем. */
(function(root, factory){
  const api = factory();
  if(typeof module === "object" && module.exports) module.exports = api;
  if(root) root.LedgerPay = api;
})(typeof window !== "undefined" ? window : null, function(){
  "use strict";
  const PARTS = {lot: "Лот", ship: "Дорога"};
  const METHODS = {bank: "Банк", cash: "Наличные"};
  const n = v => Number(v) || 0;
  const filled = v => v !== null && v !== undefined && v !== "";
  const round = v => Math.round(v * 100) / 100;

  // «Цена клиенту» — формула Monday: море + суша + страховка + комиссия − скидка, иначе старое поле
  function clientPrice(r){
    const s = n(r.sea) + n(r.land) + n(r.insurance) + n(r.commission);
    return s ? s - n(r.discount) : (filled(r.price_old) ? n(r.price_old) : null);
  }

  // По лоту клиент платит инвойс аукциона: цена лота + «доплата» (банковский перевод на аукцион)
  const lotTotal = r => filled(r.lot_price) ? n(r.lot_price) + n(r.extra_pay) : null;

  // Доплата по умолчанию: Канада 300, США 100; клиенту, у которого в прошлой машине из США было меньше (80), — столько же.
  // rows — строки таблицы, свежие первыми
  // один человек при разном регистре, диакритике и порядке слов: «Ion Lazar» = «Lazăr Ion»
  const nameKey = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");
  function transferFee(canada, client, rows){
    if(canada) return 300;
    const key = nameKey(client);
    const last = key && (rows || []).find(r => nameKey(r.client) === key && r.ship_from !== "CAD" && n(r.extra_pay) > 0);
    return last && n(last.extra_pay) < 100 ? n(last.extra_pay) : 100;
  }

  // Чем можно платить при таком плательщике
  function allowed(payer, part){
    if(payer === "фирма") return {cur: ["MDL"], method: ["bank"]};
    if(payer === "сам") return {cur: ["USD"], method: part === "ship" ? ["cash", "bank"] : ["bank"]};
    return {cur: ["USD", "MDL"], method: ["bank", "cash"]};
  }

  // Проверка и приведение платежа; возвращает {payment} или {error}
  function makePayment(raw, payer, id){
    const part = raw && raw.part;
    if(!PARTS[part]) return {error: "Укажите, за что платёж"};
    const at = /^\d{4}-\d{2}-\d{2}$/.test(raw.at || "") ? raw.at : null;
    if(!at) return {error: "Укажите дату"};
    const note = String(raw.note || "").trim().slice(0, 200);
    if(raw.settled === true) return {payment: {id, at, part, settled: true, note}};
    const amount = Number(String(raw.amount ?? "").replace(/\s/g, "").replace(",", "."));
    if(!(amount > 0)) return {error: "Сумма должна быть больше нуля"};
    const ok = allowed(payer, part);
    if(!ok.cur.includes(raw.cur) || !ok.method.includes(raw.method))
      return {error: payer === "фирма" ? "Фирма платит только в леях через банк" : "«Сам» платит в долларах: за лот через банк, за дорогу банком или наличными"};
    const rate = raw.cur === "MDL" ? Number(String(raw.rate ?? "").replace(",", ".")) : 1;
    if(!(rate > 0)) return {error: "Укажите курс доллара"};
    return {payment: {id, at, part, amount: round(amount), cur: raw.cur, rate, method: raw.method, usd: round(amount / rate), note}};
  }

  const partOf = (r, part) => (Array.isArray(r.payments) ? r.payments : []).filter(p => p.part === part);
  const paidUsd = (r, part) => round(partOf(r, part).reduce((a, p) => a + n(p.usd), 0));

  // Закрытые в Monday до запуска учёта на сайте (01.01.2027): платежи по ним не записывались, долгом не считаем.
  // Машины, заведённые на сайте или закрытые уже здесь, должны, пока не оплачены.
  const LAUNCH = "2027-01-01";
  const history = r => !!r.monday_id && (r.grp === "archive" || r.stage === "Закрыта") && !(String(r.closed_at || "") >= LAUNCH);

  // Остаток в $: null — считать нечего, 0 — долга нет, меньше нуля — переплата
  function due(r, part){
    const list = partOf(r, part);
    if(list.some(p => p.settled)) return 0;
    const total = part === "lot" ? lotTotal(r) : clientPrice(r);
    if(!list.length){
      // без записанных платежей: лот должен только «Новая» (после «Оплачена» он уже оплачен);
      // дорога — у всех, кроме старого архива из Monday
      if(part === "lot" && r.stage !== "Новая") return 0;
      if(part === "ship" && history(r)) return 0;
    }
    if(total === null) return null;
    const rest = round(total - paidUsd(r, part));
    return Math.abs(rest) < 1 ? 0 : rest;
  }
  const debt = r => Math.max(0, n(due(r, "lot"))) + Math.max(0, n(due(r, "ship")));

  // Стадия после изменения платежей: лот оплачен полностью → «Оплачена»; платёж удалили и лот снова не оплачен → обратно «Новая»
  const lotCovered = (r, list) => list.some(p => p.part === "lot") && (list.some(p => p.part === "lot" && p.settled) ||
    (lotTotal(r) !== null && paidUsd({payments: list}, "lot") > lotTotal(r) - 1));
  function stageAfterPayments(r, list){
    const was = lotCovered(r, Array.isArray(r.payments) ? r.payments : []), now = lotCovered(r, list);
    if(!was && now && (r.stage === "Новая" || (!r.stage && r.grp === "new"))) return "Оплачена";
    if(was && !now && r.stage === "Оплачена") return "Новая";
    return null;
  }

  // Насколько горит долг: "red" — лот не оплачен или машина уже у порта/прибыла/закрыта; "orange" — дорога, время есть
  function urgency(r, part, today){
    if(!(due(r, part) > 0)) return "";
    if(part === "lot" || r.stage === "Прибыла" || r.stage === "Закрыта" || r.grp === "archive") return "red";
    const left = r.eta_port ? (Date.parse(String(r.eta_port).slice(0, 10)) - Date.parse(today)) / 864e5 : NaN;
    return left <= 10 ? "red" : "orange";
  }

  // Что менеджер не правит даже в своих машинах (деньги «мимо платежей» и служебные даты)
  const MANAGER_LOCKED = ["discount","price_old","paid_at","car_paid_at","closed_at","manager","grp"];
  // Из «Новой» стадию ведёт только платёж: иначе «Оплачена» вручную прятала бы долг за лот
  const STAGE_LOCKED = "Стадия сменится на «Оплачена» сама после платежа за лот. Другую стадию из «Новой» ставит администратор";

  // Как уже записан этот клиент: по имени или по прежнему написанию (после объединения)
  function knownName(rows, typed){
    const key = nameKey(typed);
    if(!key) return typed;
    const hit = rows.find(r => nameKey(r.client) === key) || rows.find(r => r.client && nameKey(r.client_orig) === key);
    return hit ? hit.client : typed;
  }

  return {knownName, MANAGER_LOCKED, STAGE_LOCKED, PARTS, METHODS, nameKey, clientPrice, stageAfterPayments, urgency, lotTotal, transferFee, allowed, makePayment, paidUsd, due, debt};
});
