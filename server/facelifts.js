// Рестайлинг (06.12.2026, Федор: «рестайлинг всегда дороже дорестайлинга — считать цены правильно»).
// server/facelifts.json = {model_id: {years:[MY начала рестайлинга], conf:"H"|"M", note, sales}} — границы подтверждены Федором 06.12.2026.
// Сторона = сколько границ уже наступило к модельному году. Год до границы — дорестайлинг, с границы — рестайлинг.
// Поколения (server/gen-table.js) режутся отдельно: сравнение идёт внутри поколения, а затем — внутри одной стороны рестайлинга.
let DATA = {};
try{ DATA = require("./facelifts.json"); }catch(_){}

const years = modelId => { const e = DATA[String(modelId)]; return e && Array.isArray(e.years) ? e.years : null; };

// Сторона рестайлинга для года (число границ ≤ года); null — у модели границ нет
function side(modelId, year){
  const ys = years(modelId), y = Number(year) || 0;
  if(!ys || !y) return null;
  return ys.filter(b => b <= y).length;
}

// Для подписи на странице лота: внутри поколения лота есть граница рестайлинга → «pre» (до) / «post» (после); иначе пусто.
function label(modelId, year, genFrom = 0, genTo = 0){
  const ys = years(modelId), y = Number(year) || 0;
  if(!ys || !y) return "";
  const inGen = ys.filter(b => (!genFrom || b > genFrom) && (!genTo || b <= genTo));
  if(!inGen.length) return "";
  return y >= Math.min(...inGen) ? "post" : "pre";
}

// Оставить только строки той же стороны рестайлинга; если таких меньше min — вернуть исходный список
function narrow(rows, modelId, year, min = 6){
  const s = side(modelId, year);
  if(s == null) return {rows, matched:false};
  const same = rows.filter(r => side(modelId, r.year) === s);
  return same.length >= min ? {rows:same, matched:true} : {rows, matched:false};
}

module.exports = {side, label, narrow, years, DATA};
