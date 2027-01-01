// «Машины и оплаты» — учёт машин и платежей (перенос досок Monday). Чистая логика, без сети.
// Таблица car_ledger — supabase/migrations/20270101_car_ledger.sql.
const TEXT = {auction: 20, title: 160, lot: 40, vin: 40, ship_from: 20, port: 20, country: 20, delivery_payer: 30, client: 120, phone: 60,
  telegram: 80, carrier: 30, comment: 2000, stage: 30, manager: 120, cost_comment: 2000};
const NUMS = ["bid", "auction_fee", "lot_price", "extra_pay", "sea", "land", "insurance", "commission", "discount", "price_old",
  "cost_usa", "cost_eur", "cost_extra", "cost_sea_client", "cost_land_client"];
const DATES = ["bought_at", "paid_at", "car_paid_at", "closed_at"];
const GROUPS = ["new", "active", "archive"];

// «2 700», «$1,200», «12,5» → число; пусто или мусор → null
function num(v){
  if(v === null || v === undefined || v === "") return null;
  if(typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[^0-9.,\-]/g, "");
  s = /,\d{1,2}$/.test(s) && !s.includes(".") ? s.replace(",", ".") : s.replace(/,/g, "");
  const n = s ? Number(s) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

// ГГГГ-ММ-ДД или ДД.ММ.ГГГГ → ГГГГ-ММ-ДД; иначе null
function date(v){
  const s = String(v || "").trim();
  const ru = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  const iso = ru ? `${ru[3]}-${ru[2].padStart(2, "0")}-${ru[1].padStart(2, "0")}` : s.slice(0, 10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(iso + "T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

// Только переданные поля (для правки одной ячейки)
function clean(body){
  const out = {};
  const has = k => Object.prototype.hasOwnProperty.call(body || {}, k);
  for(const [k, max] of Object.entries(TEXT)) if(has(k)) out[k] = String(body[k] ?? "").trim().slice(0, max) || null;
  for(const k of NUMS) if(has(k)) out[k] = num(body[k]);
  for(const k of DATES) if(has(k)) out[k] = date(body[k]);
  if(has("eta_port")) out.eta_port = date(body.eta_port);   // не в DATES: импорт из Monday её не затирает
  if(has("grp") && GROUPS.includes(body.grp)) out.grp = body.grp;
  if(has("title") && !out.title) delete out.title;   // название пустым не бывает
  return out;
}

const today = (now = new Date()) => new Intl.DateTimeFormat("en-CA", {timeZone: "Europe/Chisinau"}).format(now);

// Автоматизации Monday: смена стадии ставит дату и переносит строку в нужную группу
const STAGE_GROUP = {"Новая": "new", "Оплачена": "active", "В пути": "active", "Прибыла": "active", "Закрыта": "archive"};
function applyStage(patch, prevStage, now){
  if(!patch.stage || patch.stage === prevStage) return patch;
  const out = {...patch};
  if(STAGE_GROUP[patch.stage] && !patch.grp) out.grp = STAGE_GROUP[patch.stage];
  if(patch.stage === "Оплачена" && patch.car_paid_at === undefined) out.car_paid_at = today(now);
  if(patch.stage === "Закрыта" && patch.closed_at === undefined) out.closed_at = today(now);
  return out;
}

// Строка из файла импорта: полный набор полей; null, если нет названия или id из Monday
function importRow(raw){
  const row = clean(raw || {});
  const mid = String((raw && raw.monday_id) || "").replace(/\D/g, "").slice(0, 20);
  if(!row.title || !mid) return null;
  // PostgREST требует одинаковый набор ключей у всех строк пачки
  const full = {monday_id: mid, grp: row.grp || "archive"};
  for(const k of [...Object.keys(TEXT), ...NUMS, ...DATES]) full[k] = row[k] ?? null;
  return full;
}

module.exports = {clean, importRow, applyStage, num, date, today, GROUPS, NUMS, DATES, TEXT};
