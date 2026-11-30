// syncsold (30.11.2026): проданные из /cars?status=6 пишутся в архив С ценой продажи — иначе Copart-продажи не попадают в «Архив» (нужен final_bid>0).
process.env.SUPABASE_URL = "https://test.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
process.env.AUCTIONS_API_KEY = "k";
const {test} = require("node:test");
const assert = require("node:assert");
const handler = require("../api/auctions.js");

test("syncsold: проданный Copart-лот с final_bid уходит в базу как archived + final_bid; курсор сохраняется", async () => {
  const past = new Date(Date.now() - 6 * 3600e3).toISOString();
  const feedLot = {vin:"5UX53DP01N9K64839", manufacturer:{id:140, name:"BMW"}, model:{id:2, name:"X3"}, year:2022, title:"2022 BMW X3 xDrive30i",
    lots:[{lot:"46255402", domain:{id:3, name:"copart_com"}, status:{id:6, name:"sold"}, sale_date:past, bid:18300, final_bid:18300, location:{city:"Phoenix", country:{iso:"us"}}}]};
  const sb = [];
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if(u.includes("/rest/v1/")){
      const path = u.replace(/^.*\/rest\/v1/, "");
      sb.push({path, method:opts.method || "GET", body:opts.body ? JSON.parse(opts.body) : null});
      return {ok:true, status:200, text:async () => "[]", json:async () => []};
    }
    // фид: одна страница, меньше per_page → конец набора домена
    const body = JSON.stringify({data:[feedLot]});
    return {ok:true, status:200, headers:{get:() => null}, text:async () => body, json:async () => JSON.parse(body)};
  };
  let out = ""; const res = {statusCode:0, setHeader(){}, end(b){ out = b; }, getHeader(){}, writeHead(){}};
  const req = {method:"GET", url:"/api/auctions?action=syncsold&source=cron", headers:{host:"x"}};
  await (handler.default || handler)(req, res);
  const j = JSON.parse(out);
  assert.strictEqual(j.ok, true, out);
  assert.ok(j.items >= 1 && j.pages >= 1, "страницы фида прочитаны");
  assert.ok(j.withFinal >= 1, "строка должна быть архивной и с финалом");
  const up = sb.find(c => c.method === "POST" && /api_lots/.test(c.path));
  assert.ok(up, "upsert в api_lots");
  const row = [].concat(up.body)[0];
  assert.strictEqual(row.final_bid, 18300); assert.strictEqual(row.archived, true);
  assert.ok(sb.some(c => /alert_meta/.test(c.path) && c.body && c.body.k === "sold_sweep"), "курсор записан");
});
