// Адаптер Manheim. API-ключа пока нет (Manheim выдаст его после того, как мы закроем доступ и поставим защиту).
// Когда придёт ключ и документация — заполнить fetchSearch / fetchDetail, остальное (вход, водяной знак,
// лимиты, маскировка VIN, журнал просмотров) уже работает и не зависит от источника.
//
// Контракт нормализованного лота (то, что должны вернуть fetchSearch.items[] и fetchDetail):
//   {id, title, year, make, model, trim, vin, odometer, odometerUnit, color, grade, location, saleDate,
//    price, priceKind, condition, damages, images:[https-url,…]}
const configured = () => !!(process.env.MANHEIM_API_KEY || process.env.MANHEIM_CLIENT_ID);

async function fetchSearch(/* query */){
  // TODO: подключить после получения ключа и документации Manheim.
  const e = new Error("manheim_not_connected"); e.code = "not_configured"; throw e;
}
async function fetchDetail(/* id */){
  const e = new Error("manheim_not_connected"); e.code = "not_configured"; throw e;
}

// VIN в кабинете маскируем: клиент не должен по нему найти машину у другого посредника и обойти Apex.
function maskVin(v){
  const s = String(v || "").toUpperCase();
  return s.length === 17 ? s.slice(0, 3) + "•••••••••" + s.slice(-4) : "";
}

module.exports = {configured, fetchSearch, fetchDetail, maskVin};
