/* «Машины и оплаты»: поиск по всем полям, фильтры и сортировка столбцов. Чистая логика (window.LedgerView и тесты). */
(function(root, factory){
  const api = factory();
  if(typeof module === "object" && module.exports) module.exports = api;
  if(root) root.LedgerView = api;
})(typeof window !== "undefined" ? window : null, function(){
  "use strict";
  const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ё/g, "е").trim();
  const empty = v => v === null || v === undefined || v === "";
  const dates = v => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ""); return m ? `${m[3]}.${m[2]}.${m[1].slice(2)} ${m[3]}.${m[2]}.${m[1]}` : ""; };
  const isoOf = s => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(s.trim()); return m ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
  const number = s => Number(String(s).replace(/\s/g, "").replace(",", "."));

  // Все слова запроса должны где-то встретиться (в любом поле, в любом порядке)
  function search(row, query, dateKeys){
    const words = norm(query).split(/\s+/).filter(Boolean);
    if(!words.length) return true;
    const hay = norm(Object.entries(row).filter(([k]) => !["payments","history","id","owner_id","monday_id","eta_checked_at","created_at","updated_at","deleted_at"].includes(k))
      .map(([k, v]) => dateKeys.includes(k) ? dates(v) : v ?? "").join(" · "));
    const digits = String(row.phone || "").replace(/\D/g, "");
    return words.every(w => hay.includes(w) || (/^\+?\d{5,}$/.test(w) && digits.includes(w.replace("+", ""))));
  }

  // type: opt | text | long | date | num | calc | due; "=" — пусто, "*" — заполнено
  function match(value, type, filter){
    const f = String(filter || "").trim();
    if(!f) return true;
    if(f === "=") return empty(value);
    if(f === "*") return !empty(value);
    if(type === "due") return f === "debt" ? value > 0 : !(value > 0);
    if(type === "opt") return value === f;
    const cmp = /^([<>])\s*(.+)$/.exec(f);
    if(type === "date"){
      if(cmp){ const d = isoOf(cmp[2]); return !d || (!empty(value) && (cmp[1] === ">" ? String(value).slice(0, 10) > d : String(value).slice(0, 10) < d)); }
      return dates(value).includes(f);
    }
    if(type === "num" || type === "calc"){
      if(cmp){ const x = number(cmp[2]); return isNaN(x) || (!empty(value) && (cmp[1] === ">" ? Number(value) > x : Number(value) < x)); }
      const range = /^(\d[\d\s]*)\s*[-–]\s*(\d[\d\s]*)$/.exec(f);
      if(range) return !empty(value) && Number(value) >= number(range[1]) && Number(value) <= number(range[2]);
      return String(value ?? "").includes(f.replace(/\s/g, ""));
    }
    return norm(value).includes(norm(f));
  }

  // Пустые всегда внизу, в любом направлении
  function sort(rows, get, type, dir){
    const num = type === "num" || type === "calc" || type === "due";
    return rows.map((r, i) => [r, get(r), i]).sort((a, b) => {
      const x = a[1], y = b[1];
      if(empty(x) || empty(y)) return empty(x) - empty(y) || a[2] - b[2];
      const d = num ? x - y : String(x).localeCompare(String(y), "ru", {numeric: true, sensitivity: "base"});
      return d * dir || a[2] - b[2];
    }).map(x => x[0]);
  }
  return {norm, search, match, sort};
});
