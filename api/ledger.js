// Админ-API «Машины и оплаты». Админ — всё. Менеджер — только машины, которые добавил сам (owner_id);
// без себестоимости. Он добавляет машины и платежи и ПРАВИТ свои машины (каждая правка пишется в history);
// удалять, восстанавливать, списывать долги и импортировать может лишь админ.
// GET/POST ?managers=1 — список менеджеров и управление ими (только админ)
// GET — строки (?trash=1 — корзина); POST — новая строка; POST {action:"import", rows, overwrite}
// POST ?id= {action:"pay", payment} | {action:"unpay", pid} | {action:"restore"}
// POST {action:"bulk", ids, op:"stage"|"trash"|"settle", stage}
// POST {action:"merge", from:[имена], to} — объединить клиентов (админ); прежнее написание остаётся в client_orig
// PATCH ?id= — правка; DELETE ?id= — в корзину; DELETE ?id=&forever=1 — из корзины насовсем
const {sendJson, methodNotAllowed, readBody, getQuery} = require("../server/http");
const managers = require("../server/managers");
const supabase = require("../server/supabase");
const ledger = require("../server/ledger");
const {allCars} = require("../server/ledger-db");
const pay = require("../admin/ledger-pay");

const TABLE = "car_ledger";
const STAGES = ["Новая","Оплачена","В пути","Прибыла","Закрыта"];
// менеджеру себестоимость не отдаём и не принимаем от него
const forRole = (role, row) => role === "admin" || !row ? row : Object.fromEntries(Object.entries(row).filter(([k]) => !k.startsWith("cost_")));
const DENIED = "Это может только администратор";
// чужие машины для менеджера не существуют: фильтр добавляется к каждому чтению
const scope = who => who.role === "admin" ? {} : {owner_id: `eq.${who.id}`};
const owned = async (id, who) => id ? (await supabase.list(TABLE, {select: "*", id: `eq.${id}`, ...scope(who), limit: 1}))[0] || null : null;
const NOT_FOUND = "Строка не найдена";
const READ_ONLY = "Удалить или списать может только администратор";
// эти поля при добавлении машины менеджер не задаёт: иначе долг можно было бы спрятать «закрытой» стадией или скидкой
const ADMIN_FIELDS = ["stage","grp","car_paid_at","closed_at","paid_at","discount","price_old","eta_port","manager"];

async function importRows(body){
  const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 500).map(ledger.importRow).filter(Boolean);
  if(!rows.length) return 0;
  // без overwrite уже импортированные строки не трогаем — правки из админки не теряются
  const resolution = body.overwrite ? "merge-duplicates" : "ignore-duplicates";
  const saved = await supabase.rest(`/${TABLE}?on_conflict=monday_id&select=id`, {
    method: "POST", headers: {prefer: `resolution=${resolution},return=representation`}, body: JSON.stringify(rows)
  });
  return (saved || []).length;
}

async function payments(id, body, response, who){
  const role = who.role;
  if(role !== "admin" && (body.action === "unpay" || body.payment?.settled)){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
  const cur = await owned(id, who);
  if(!cur){ sendJson(response, 404, {ok: false, error: NOT_FOUND}); return; }
  let list = Array.isArray(cur.payments) ? cur.payments : [];
  if(body.action === "unpay") list = list.filter(p => String(p.id) !== String(body.pid));
  else{
    const made = pay.makePayment(body.payment, cur.delivery_payer, Date.now());
    if(made.error){ sendJson(response, 400, {ok: false, error: made.error}); return; }
    if(role === "manager") made.payment.by = who.name;   // видно, кто внёс
    list = [...list, made.payment].slice(-200);
  }
  const stage = pay.stageAfterPayments(cur, list);
  const patch = stage ? ledger.applyStage({stage}, cur.stage, new Date()) : {};
  if(stage === "Новая") patch.car_paid_at = null;
  sendJson(response, 200, {ok: true, stage, item: forRole(role, await supabase.update(TABLE, id, {...patch, payments: list, updated_at: new Date().toISOString()}))});
}

async function withCars(list){
  if(!list.length) return list;
  const cars = await allCars();
  return list.map(m => ({...m, cars: cars.filter(r => r.owner_id === m.id).length}));
}

// Уже знакомого клиента записываем так же, как раньше (менеджер — только среди своих машин)
async function sameClient(fields, who){
  if(!fields.client) return;
  const name = pay.knownName(await allCars({filter: scope(who)}), fields.client);
  if(name !== fields.client){ fields.client_orig = fields.client; fields.client = name; }
}

async function merge(body, response){
  const to = String(body.to || "").trim().slice(0, 300);
  const keys = new Set((Array.isArray(body.from) ? body.from : []).map(pay.nameKey).filter(Boolean));
  if(!to || !keys.size){ sendJson(response, 400, {ok: false, error: "Укажите, кого с кем объединить"}); return; }
  const rows = [...await allCars(), ...await allCars({trash: true})].filter(r => r.client && r.client !== to && keys.has(pay.nameKey(r.client)));
  for(let i = 0; i < rows.length; i += 10) await Promise.all(rows.slice(i, i + 10).map(r =>
    supabase.update(TABLE, r.id, {client: to, client_orig: r.client_orig || r.client, updated_at: new Date().toISOString()})));
  sendJson(response, 200, {ok: true, changed: rows.length});
}

// Одно действие над отмеченными машинами
async function bulk(body, response, who){
  const role = who.role;
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger))].slice(0, 500);
  if(!ids.length){ sendJson(response, 400, {ok: false, error: "Ничего не выбрано"}); return; }
  if(body.op === "settle" && role !== "admin"){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
  if(body.op === "stage" && !STAGES.includes(body.stage)){ sendJson(response, 400, {ok: false, error: "Выберите стадию"}); return; }
  const rows = await supabase.list(TABLE, {select: "*", id: `in.(${ids.join(",")})`, deleted_at: "is.null", ...scope(who), limit: 500});
  const now = new Date().toISOString();
  const patchMany = (list, patch) => list.length ? supabase.rest(`/${TABLE}?id=in.(${list.map(r => r.id).join(",")})`,
    {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({...patch, updated_at: now})}) : null;
  let changed = rows.length;
  if(body.op === "trash") await patchMany(rows, {deleted_at: now});
  else if(body.op === "stage"){
    // дату оплаты машины массово не проставляем: это разбор старых записей, а не сегодняшние платежи
    const list = rows.filter(r => r.stage !== body.stage);
    const {car_paid_at, ...patch} = ledger.applyStage({stage: body.stage}, null, new Date());
    await patchMany(list, patch);
    changed = list.length;
  }else if(body.op === "settle"){
    const at = ledger.today();
    const jobs = rows.map(r => ({r, add: ["lot","ship"].filter(part => pay.due(r, part) > 0)
      .map((part, i) => ({id: Date.now() * 10 + i, at, part, settled: true, note: "закрыто разом"}))})).filter(j => j.add.length);
    for(let i = 0; i < jobs.length; i += 10) await Promise.all(jobs.slice(i, i + 10).map(({r, add}) => {
      const list = [...(Array.isArray(r.payments) ? r.payments : []), ...add];
      const stage = pay.stageAfterPayments(r, list);
      return supabase.update(TABLE, r.id, {...(stage ? ledger.applyStage({stage}, r.stage, new Date()) : {}), payments: list, updated_at: now});
    }));
    changed = jobs.length;
  }else{ sendJson(response, 400, {ok: false, error: "Неизвестное действие"}); return; }
  sendJson(response, 200, {ok: true, changed});
}

module.exports = async function handler(request, response){
  const id = String(getQuery(request).get("id") || "").replace(/\D/g, "");
  try{
    const who = await managers.session(request);
    if(!who){ sendJson(response, 401, {ok: false, error: "Unauthorized"}); return; }
    const role = who.role;
    if(getQuery(request).get("managers")){
      if(role !== "admin"){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
      if(request.method === "POST"){
        const {error, renamed} = await managers.manage(await readBody(request));
        if(error){ sendJson(response, 400, {ok: false, error}); return; }
        // имя в столбце «Менеджер» у его машин меняется вместе с ним
        if(renamed) await supabase.rest(`/${TABLE}?owner_id=eq.${renamed.id}`, {method: "PATCH", headers: {prefer: "return=minimal"}, body: JSON.stringify({manager: renamed.name})});
      }
      sendJson(response, 200, {ok: true, items: await withCars(await managers.list())});
      return;
    }
    if(request.method === "GET"){
      if(role === "manager" && getQuery(request).get("trash") === "1"){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
      const items = await allCars({trash: getQuery(request).get("trash") === "1", filter: scope(who)});
      sendJson(response, 200, {ok: true, role, items: items.map(r => forRole(role, r))});
      return;
    }
    if(request.method === "POST"){
      const body = await readBody(request);
      if(body.action === "import"){
        if(role !== "admin"){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
        sendJson(response, 200, {ok: true, saved: await importRows(body)});
        return;
      }
      if(body.action === "pay" || body.action === "unpay"){
        await payments(id, body, response, who);
        return;
      }
      // менеджеру из действий доступно только добавление платежа и машины
      if(role === "manager" && (body.action === "bulk" || body.action === "restore")){ sendJson(response, 403, {ok: false, error: READ_ONLY}); return; }
      if(body.action === "bulk"){ await bulk(body, response, who); return; }
      if(body.action === "merge"){
        if(role !== "admin"){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
        await merge(body, response); return;
      }
      if(body.action === "restore"){
        const item = await owned(id, who) ? await supabase.update(TABLE, id, {deleted_at: null, updated_at: new Date().toISOString()}) : null;
        if(!item){ sendJson(response, 404, {ok: false, error: "Строка не найдена"}); return; }
        sendJson(response, 200, {ok: true, item: forRole(role, item)});
        return;
      }
      const fields = forRole(role, ledger.clean(body));
      if(role === "manager") for(const k of ADMIN_FIELDS) delete fields[k];
      const row = ledger.applyStage({...fields, stage: role === "manager" ? "Новая" : body.stage || "Новая"}, null);
      await sameClient(row, who);
      // машина менеджера помечается им — админ видит её вместе со всеми
      if(role === "manager"){ row.owner_id = who.id; row.manager = who.name; }
      if(!row.title){ sendJson(response, 400, {ok: false, error: "Укажите название машины"}); return; }
      sendJson(response, 200, {ok: true, item: forRole(role, await supabase.create(TABLE, row))});
      return;
    }
    if(request.method === "PATCH" || request.method === "DELETE"){
      if(!id){ sendJson(response, 400, {ok: false, error: "Missing id"}); return; }
      if(role === "manager" && request.method === "DELETE"){ sendJson(response, 403, {ok: false, error: READ_ONLY}); return; }
      const cur = await owned(id, who);
      if(!cur){ sendJson(response, 404, {ok: false, error: NOT_FOUND}); return; }
      if(request.method === "DELETE"){
        if(getQuery(request).get("forever") === "1"){
          if(role !== "admin"){ sendJson(response, 403, {ok: false, error: DENIED}); return; }
          // насовсем — только то, что уже в корзине
          await supabase.rest(`/${TABLE}?id=eq.${id}&deleted_at=not.is.null`, {method: "DELETE", headers: {prefer: "return=minimal"}});
        }else await supabase.update(TABLE, id, {deleted_at: new Date().toISOString()});
        sendJson(response, 200, {ok: true});
        return;
      }
      let patch = forRole(role, ledger.clean(await readBody(request)));
      let changes = [];
      if(role === "manager"){
        for(const k of pay.MANAGER_LOCKED) delete patch[k];
        if(patch.stage !== undefined && patch.stage !== cur.stage && cur.stage === "Новая"){ sendJson(response, 400, {ok: false, error: pay.STAGE_LOCKED}); return; }
        if(patch.title === null || patch.title === "") delete patch.title;
        const at = new Date().toISOString();
        changes = Object.keys(patch).filter(k => String(patch[k] ?? "") !== String(cur[k] ?? ""))
          .map(k => ({at, by: who.name, field: k, old: cur[k] ?? null, new: patch[k] ?? null}));
      }
      // другой человек — подставляем принятое написание; правку написания того же имени не трогаем
      if(patch.client && pay.nameKey(patch.client) !== pay.nameKey(cur.client)) await sameClient(patch, who);
      if(patch.stage) patch = ledger.applyStage(patch, cur.stage);
      if(changes.length) patch.history = [...(Array.isArray(cur.history) ? cur.history : []), ...changes].slice(-300);
      const item = await supabase.update(TABLE, id, {...patch, updated_at: new Date().toISOString()});
      if(!item){ sendJson(response, 404, {ok: false, error: "Строка не найдена"}); return; }
      sendJson(response, 200, {ok: true, item: forRole(role, item)});
      return;
    }
    methodNotAllowed(response, ["GET", "POST", "PATCH", "DELETE"]);
  }catch(error){
    const noTable = /car_ledger/.test(error.message || "") && /schema cache|does not exist/i.test(error.message || "");
    sendJson(response, error.status || 500, {ok: false, error: noTable ? "Таблица ещё не создана — выполните SQL в Supabase" : error.message});
  }
};
