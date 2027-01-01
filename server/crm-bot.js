// Отдельный Telegram-бот учёта машин (только для владельца): долги, прибытие в Клайпеду, неоплаченные лоты.
// Здесь — чистая логика и тексты; сеть и база — api/crm-bot.js.
const crypto = require("crypto");
const pay = require("../admin/ledger-pay");

const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = v => "$" + Math.round(Number(v) || 0).toLocaleString("ru-RU").replace(/\u00a0/g, " ");
const dateRu = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? `${m[3]}.${m[2]}` : "—"; };
const daysBetween = (from, to) => Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 864e5);

const secret = (token, kind) => crypto.createHmac("sha256", String(token)).update("crm:" + kind).digest("hex").slice(0, 32);
const MENU = [["💰 Долги", "🚢 Прибывают"], ["🔴 Не оплачены", "📋 Сводка"]];
const HELP = "Кнопки внизу — долги, прибытия, неоплаченные лоты и сводка.\nИли напишите VIN, номер лота, имя клиента или телефон.";

const open = r => r.grp !== "archive" && r.stage !== "Закрыта";
const debtors = rows => rows.filter(r => pay.debt(r) > 0);
const unpaid = rows => rows.filter(r => r.stage === "Новая" && r.grp !== "archive");
// Прибывают: дата в Клайпеде от −7 до +ahead дней
const arriving = (rows, today, ahead = 21) => rows.filter(r => open(r) && r.eta_port && daysBetween(today, r.eta_port) >= -7 && daysBetween(today, r.eta_port) <= ahead)
  .sort((a, b) => a.eta_port.localeCompare(b.eta_port));

function line(r){
  const lot = Math.max(0, pay.due(r, "lot") || 0), ship = Math.max(0, pay.due(r, "ship") || 0);
  const owes = [lot ? "лот " + money(lot) : "", ship ? "дорога " + money(ship) : ""].filter(Boolean).join(", ");
  return `• <b>${esc(r.title)}</b>\n  ${esc(r.client || "клиент не указан")}${owes ? " — " + owes : " — долга нет"}`;
}
function list(head, rows, render, max = 15){
  if(!rows.length) return `${head}\nПусто.`;
  return `${head}\n\n${rows.slice(0, max).map(render).join("\n")}${rows.length > max ? `\n\n…и ещё ${rows.length - max}` : ""}`;
}
function debtsText(rows){
  const d = debtors(rows);
  return list(`💰 <b>Должники: ${d.length} · ${money(d.reduce((a, r) => a + pay.debt(r), 0))}</b>`, d, line);
}
const arrivingText = (rows, today) => list("🚢 <b>Прибывают в Клайпеду</b>", arriving(rows, today), r => `${dateRu(r.eta_port)} ${line(r)}`);
const unpaidText = (rows, today) => list("🔴 <b>Лоты не оплачены</b>", unpaid(rows), r => `${line(r)}\n  куплен ${dateRu(r.bought_at)}${r.bought_at ? ` · ${Math.max(0, daysBetween(r.bought_at, today))} дн.` : ""}`);
function summaryText(rows, today){
  const d = debtors(rows), u = unpaid(rows), a = arriving(rows, today, 10);
  return [`📋 <b>Сводка на ${dateRu(today)}</b>`, `Должников: ${d.length}, всего ${money(d.reduce((s, r) => s + pay.debt(r), 0))}`,
    `Лотов не оплачено: ${u.length}`, `Прибывают в ближайшие 10 дней: ${a.length}`, u.length ? "\n" + unpaidText(rows, today) : "", a.length ? "\n" + arrivingText(a, today) : ""].filter(Boolean).join("\n");
}
function search(rows, text){
  const s = text.trim().toLowerCase();
  if(s.length < 3) return HELP;
  const found = rows.filter(r => [r.title, r.vin, r.lot, r.client, r.phone, r.telegram].some(x => String(x || "").toLowerCase().includes(s)));
  return list(`🔎 Найдено: ${found.length}`, found, r => `${line(r)}\n  ${esc(r.stage || "без стадии")} · VIN <code>${esc(r.vin || "—")}</code>${r.eta_port ? " · Клайпеда " + dateRu(r.eta_port) : ""}`, 6);
}
function reply(text, rows, today){
  const t = String(text || "").trim();
  if(/^\/start|^\/help/.test(t)) return HELP;
  if(/долг|^\/debts/i.test(t)) return debtsText(rows);
  if(/прибыва|^\/arrivals/i.test(t)) return arrivingText(rows, today);
  if(/не оплачен|^\/unpaid/i.test(t)) return unpaidText(rows, today);
  if(/сводка|^\/summary/i.test(t)) return summaryText(rows, today);
  return search(rows, t);
}

// Пора ли слать «идёт в Клайпеду, выставляй платёж»: за 10 дней, один раз (повторно — если дата уехала на неделю и больше)
function needsArrivalAlert(r, today){
  if(!open(r) || !r.eta_port || !(pay.due(r, "ship") > 0)) return false;
  const left = daysBetween(today, r.eta_port);
  if(left < -3 || left > 10) return false;
  return !r.arr_notified || Math.abs(daysBetween(r.arr_notified, r.eta_port)) >= 7;
}
// Два сообщения: вам и готовый текст для пересылки клиенту
function arrivalTexts(r, usdMdl){
  const due = pay.due(r, "ship"), firm = r.delivery_payer === "фирма";
  const sum = firm && usdMdl > 0 ? `${Math.round(due * usdMdl).toLocaleString("ru-RU").replace(/\u00a0/g, " ")} лей (${money(due)} по курсу ${usdMdl.toFixed(2)})` : money(due);
  return [
    `🚢 <b>Скоро в Клайпеде: ${dateRu(r.eta_port)}</b>\n${line(r)}\n  VIN <code>${esc(r.vin || "—")}</code>${r.phone ? "\n  " + esc(r.phone) : ""}${r.telegram ? " " + esc(r.telegram) : ""}\nПора отправить клиенту платёжку. Текст ниже — можно переслать.`,
    esc(`Здравствуйте! Ваш автомобиль ${r.title}${r.vin ? ` (VIN ${r.vin})` : ""} ожидается в порту Клайпеда ${dateRu(r.eta_port)}.\nК оплате за доставку: ${sum}.${firm ? "\nОплата в леях через банк." : ""}\nApex Auto`)
  ];
}

// Дата прибытия в порт из ответа трекера (/api/w8-tracking)
function etaFrom(d){
  if(!d || d.error) return null;
  const v = (d.container && d.container.portArrival) || (d.source === "dealer" ? d.expectedDate : "");
  return /^\d{4}-\d{2}-\d{2}/.test(v || "") ? v.slice(0, 10) : null;
}

module.exports = {MENU, HELP, secret, reply, summaryText, needsArrivalAlert, arrivalTexts, etaFrom, arriving, open, esc};
