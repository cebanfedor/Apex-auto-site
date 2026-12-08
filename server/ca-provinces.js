// Провинции Канады для фильтра «Штат / провинция» (08.12.2026, Федор: «фильтр по штатам будто не работает»).
// В базе у канадских лотов state_code хранится по-разному: «on»/«qc» (коды), «alberta»/«manitoba»/«ontario» (полные названия),
// а у части (BC, NS, SK, NT…) пусто — провинция только в тексте локации. Справочник фида отдаёт у провинций то пустой код, то название.
// Поэтому фильтр по провинции собирается из всех вариантов, а справочник на сайте получает нормальные двухбуквенные коды.
"use strict";
const PROVINCES = [
  {code:"on", name:"ontario"}, {code:"qc", name:"quebec", alt:["québec"]}, {code:"ab", name:"alberta"}, {code:"bc", name:"british columbia"},
  {code:"mb", name:"manitoba"}, {code:"sk", name:"saskatchewan"}, {code:"ns", name:"nova scotia"}, {code:"nb", name:"new brunswick"},
  {code:"nl", name:"newfoundland and labrador", alt:["newfoundland"]}, {code:"pe", name:"prince edward island"},
  {code:"nt", name:"northwest territories"}, {code:"yt", name:"yukon"}, {code:"nu", name:"nunavut"}
];
const BY_CODE = new Map(PROVINCES.map(p => [p.code, p]));
const BY_NAME = new Map();
for(const p of PROVINCES){ BY_NAME.set(p.name, p); for(const a of p.alt || []) BY_NAME.set(a, p); }

function provinceOf(v){
  const s = String(v || "").trim().toLowerCase();
  return BY_CODE.get(s) || BY_NAME.get(s) || null;
}
// Условие PostgREST (внутри and=(…)) для выбранной провинции или null, если это не провинция.
function provinceFilter(state){
  const p = provinceOf(state);
  if(!p) return null;
  const names = [p.name, ...(p.alt || [])];
  const vals = [p.code, ...names].map(x => `"${x}"`).join(",");
  const byText = names.map(n => `and(or(state_code.is.null,state_code.eq.),country.eq.ca,payload->>location.ilike.*${n}*)`);
  return `or(state_code.in.(${vals}),${byText.join(",")})`;
}
// Справочник штатов для сайта: убираем дубли (у каждого штата 3 записи с разными id), провинциям даём двухбуквенный код.
function normalizeStates(items){
  const seen = new Set(), out = [];
  for(const it of items || []){
    const key = String(it.name || "").trim().toLowerCase();
    if(!key || seen.has(key)) continue;
    seen.add(key);
    const prov = BY_NAME.get(key);
    const code = prov ? prov.code : String(it.code || "").toLowerCase();
    out.push({...it, name:key, code});
  }
  return out;
}
module.exports = {PROVINCES, provinceOf, provinceFilter, normalizeStates};
