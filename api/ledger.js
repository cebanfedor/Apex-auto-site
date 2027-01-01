// Админ-API «Машины и оплаты». Только для админа.
// POST ?id= {action:"pay", payment} | {action:"unpay", pid} — платежи клиента.
// GET — все строки; POST — новая строка; POST {action:"import", rows, overwrite}; PATCH ?id= — правка; DELETE ?id=
const {sendJson, methodNotAllowed, readBody, getQuery} = require("../server/http");
const {requireAdmin} = require("../server/auth");
const supabase = require("../server/supabase");
const ledger = require("../server/ledger");
const pay = require("../admin/ledger-pay");

const TABLE = "car_ledger";
const PAGE = 1000;

async function all(){
  const out = [];
  for(let offset = 0; offset < 20000; offset += PAGE){
    const rows = await supabase.list(TABLE, {select: "*", order: "bought_at.desc.nullslast,id.desc", limit: PAGE, offset});
    out.push(...(rows || []));
    if(!rows || rows.length < PAGE) break;
  }
  return out;
}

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

async function payments(id, body, response){
  const cur = id ? (await supabase.list(TABLE, {select: "payments,delivery_payer", id: `eq.${id}`, limit: 1}))[0] : null;
  if(!cur){ sendJson(response, 404, {ok: false, error: "Строка не найдена"}); return; }
  let list = Array.isArray(cur.payments) ? cur.payments : [];
  if(body.action === "unpay") list = list.filter(p => String(p.id) !== String(body.pid));
  else{
    const made = pay.makePayment(body.payment, cur.delivery_payer, Date.now());
    if(made.error){ sendJson(response, 400, {ok: false, error: made.error}); return; }
    list = [...list, made.payment].slice(-200);
  }
  sendJson(response, 200, {ok: true, item: await supabase.update(TABLE, id, {payments: list, updated_at: new Date().toISOString()})});
}

module.exports = async function handler(request, response){
  if(!requireAdmin(request, response)) return;
  const id = String(getQuery(request).get("id") || "").replace(/\D/g, "");
  try{
    if(request.method === "GET"){
      sendJson(response, 200, {ok: true, items: await all()});
      return;
    }
    if(request.method === "POST"){
      const body = await readBody(request);
      if(body.action === "import"){
        sendJson(response, 200, {ok: true, saved: await importRows(body)});
        return;
      }
      if(body.action === "pay" || body.action === "unpay"){
        await payments(id, body, response);
        return;
      }
      const row = ledger.applyStage({...ledger.clean(body), stage: body.stage || "Новая"}, null);
      if(!row.title){ sendJson(response, 400, {ok: false, error: "Укажите название машины"}); return; }
      sendJson(response, 200, {ok: true, item: await supabase.create(TABLE, row)});
      return;
    }
    if(request.method === "PATCH" || request.method === "DELETE"){
      if(!id){ sendJson(response, 400, {ok: false, error: "Missing id"}); return; }
      if(request.method === "DELETE"){
        await supabase.remove(TABLE, id);
        sendJson(response, 200, {ok: true});
        return;
      }
      let patch = ledger.clean(await readBody(request));
      if(patch.stage){
        const cur = await supabase.list(TABLE, {select: "stage", id: `eq.${id}`, limit: 1});
        patch = ledger.applyStage(patch, cur && cur[0] && cur[0].stage);
      }
      const item = await supabase.update(TABLE, id, {...patch, updated_at: new Date().toISOString()});
      if(!item){ sendJson(response, 404, {ok: false, error: "Строка не найдена"}); return; }
      sendJson(response, 200, {ok: true, item});
      return;
    }
    methodNotAllowed(response, ["GET", "POST", "PATCH", "DELETE"]);
  }catch(error){
    const noTable = /car_ledger/.test(error.message || "") && /schema cache|does not exist/i.test(error.message || "");
    sendJson(response, error.status || 500, {ok: false, error: noTable ? "Таблица ещё не создана — выполните SQL в Supabase" : error.message});
  }
};
