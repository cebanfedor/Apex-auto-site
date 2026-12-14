// Лодки и гидроциклы (08.12.2026, Федор: «сделать разделы лодки и гидроциклы, по API и по названиям разложить»).
// Фид кладёт и то и другое в тип техники 7 с кузовом «boat» (проверено: 336 лотов, у гидроциклов Sea-Doo тоже body=boat), отдельного признака нет —
// гидроциклы отделяем по названию. Для сайта вводятся псевдотипы: vehicleType=70 «Лодки», 71 «Гидроциклы» (на сервере сводятся к типу 7 + параметр wc).
"use strict";
// Подстроки названия (ilike *x*): марка/модель гидроцикла. Яхты/катера Yamaha, Honda и т.п. сюда не попадают — только явные признаки.
const JET_TERMS = ["sea*doo", "seadoo", "bombardi", "wave*runner", "waverunner", "jet*ski", "jetski", "pwc", "aqua*trax", "aquatrax", "super*jet",
  "kawasaki", "polaris", "yamaha vx", "yamaha fx", "yamaha gp", "yamaha ex", "yamaha sjx", "yamaha xl", "yamaha fz", "yamaha wr", "yamaha jet", "yamaha su"];
const JET_RE = /sea.?doo|seadoo|bombardi|wave.?runner|jet.?ski|\bpwc\b|aqua.?trax|super.?jet|kawasaki|polaris|yamaha (vx|fx|gp|ex|sjx|xl|fz|wr|jet|su)/i;
function isJetSkiTitle(t){ return JET_RE.test(String(t || "")); }

// Сводит vehicleType=70/71 к типу 7 + wc=boat|jet (изменяет URLSearchParams). Смешанный выбор с другими типами — без разделения.
function normalizeQuery(query){
  const raw = String(query.get("vehicleType") || "");
  if(!/(^|,)(70|71)(,|$)/.test(raw)) return;
  const parts = raw.split(",").map(x => x.trim()).filter(Boolean);
  const has70 = parts.includes("70"), has71 = parts.includes("71");
  const others = parts.filter(x => x !== "70" && x !== "71");
  // «Водный транспорт» целиком (лодки + гидроциклы): тип 7 и гидроциклы Copart (11) / IAAI (12) — без разделения по названию
  if(!others.length && has70 && has71){ query.set("vehicleType", "7,11,12"); query.delete("wc"); return; }
  query.set("vehicleType", [...new Set([...others, "7"])].join(","));
  if(!others.length && has70 !== has71) query.set("wc", has70 ? "boat" : "jet");
  else query.delete("wc");
}
// Условия PostgREST (в and=(…)) для wc=boat|jet; пусто — без разделения.
// Одно регулярное выражение (без скобок и запятых — они ломают разбор and=(…)) вместо ~24 условий ilike через OR: цепочка OR уводила план запроса с индекса (таймаут 8 с).
const JET_PG = "sea.?doo|seadoo|bombardi|wave.?runner|jet.?ski|pwc|aqua.?trax|super.?jet|kawasaki|polaris|yamaha vx|yamaha fx|yamaha gp|yamaha ex|yamaha sjx|yamaha xl|yamaha fz|yamaha wr|yamaha jet|yamaha su";
function filterConds(wc){
  if(wc === "jet") return [`title.imatch.${JET_PG}`];
  if(wc === "boat") return [`title.not.imatch.${JET_PG}`];
  return [];
}
module.exports = {JET_TERMS, JET_PG, isJetSkiTitle, normalizeQuery, filterConds};
