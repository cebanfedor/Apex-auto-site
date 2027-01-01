// Чтение всей таблицы car_ledger (PostgREST отдаёт не больше 1000 строк за раз)
const supabase = require("./supabase");
const PAGE = 1000;
async function allCars({trash = false, filter = {}} = {}){
  const out = [];
  for(let offset = 0; offset < 20000; offset += PAGE){
    const rows = await supabase.list("car_ledger", {select: "*", order: "bought_at.desc.nullslast,id.desc", deleted_at: trash ? "not.is.null" : "is.null", ...filter, limit: PAGE, offset});
    out.push(...(rows || []));
    if(!rows || rows.length < PAGE) break;
  }
  return out;
}
module.exports = {allCars};
