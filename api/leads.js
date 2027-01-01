// ВНИМАНИЕ (P2-9): это АДМИН-CRUD по лидам — все методы (включая POST) закрыты
// requireAdmin через createCrudHandler (см. server/crud.js). Публичное создание
// лида с сайта идёт НЕ сюда, а через handleLead в api/auctions.js (?action=lead):
// там валидация, honeypot, rate-limit и запись customer+lead+Telegram.
// Не вешать сюда публичные формы — получат 401.
const {createCrudHandler, createItemHandler} = require("../server/crud");
const {getQuery} = require("../server/http");
const supabase = require("../server/supabase");

const options = {
  table:"leads",
  page:"leads",
  select:"*,customers(name,phone,telegram),vehicles(make,model,year,lot,vin)",
  fallbackList: async params => supabase.list("leads", {...params, select:"*"}),
  order:"created_at.desc",
  searchFields:["title","message","status","source"],
  filters:["status","customer_id","vehicle_id"],
  allowedFields:[
    "customer_id",
    "vehicle_id",
    "title",
    "message",
    "status",
    "source",
    "budget",
    "next_contact_at"
  ]
};

const collectionHandler = createCrudHandler(options);
const itemHandler = createItemHandler(options);

module.exports = function handler(request, response){
  const id = getQuery(request).get("id");
  return id ? itemHandler(request, response) : collectionHandler(request, response);
};
