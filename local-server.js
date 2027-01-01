const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const handler = require("./api/lot.js");
const bidAdviceHandler = require("./api/bid-advice.js");

const apiRoutes = {
  "/api/admin":"./api/admin.js",
  "/api/auctions":"./api/auctions.js",
  "/api/hot-lots":"./api/hot-lots.js",
  "/api/catalog":"./api/catalog.js",
  "/api/vehicles":"./api/vehicles.js",
  "/api/customers":"./api/customers.js",
  "/api/leads":"./api/leads.js",
  "/api/deals":"./api/deals.js",
  "/api/ledger":"./api/ledger.js",
  "/api/crm-bot":"./api/crm-bot.js",
  "/api/clients":"./api/clients.js",
  "/api/portal":"./api/portal.js",
  "/api/content":"./api/content.js",
  "/api/calc":"./server/calc-handler.js",
  "/api/locations":"./server/calc-handler.js",
  "/api/uploads":"./api/uploads.js"
};

const root = __dirname;
const port = Number(process.env.PORT || 8081);
const mime = {
  ".html":"text/html; charset=utf-8",
  ".css":"text/css; charset=utf-8",
  ".js":"application/javascript; charset=utf-8",
  ".json":"application/json; charset=utf-8",
  ".png":"image/png",
  ".jpg":"image/jpeg",
  ".jpeg":"image/jpeg",
  ".svg":"image/svg+xml",
  ".ico":"image/x-icon"
};

function send(res, status, body, type = "text/plain; charset=utf-8"){
  res.writeHead(status, {"content-type":type});
  res.end(body);
}

function jsonResponse(res){
  return {
    setHeader(name, value){
      res.setHeader(name, value);
      return this;
    },
    status(code){
      this.statusCode = code;
      return this;
    },
    json(payload){
      res.writeHead(this.statusCode || 200, {"content-type":"application/json; charset=utf-8"});
      res.end(JSON.stringify(payload));
    }
  };
}

function readBody(req){
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if(body.length > 1024 * 1024) reject(new Error("Request body too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  req.query = Object.fromEntries(url.searchParams.entries());

  if(url.pathname === "/api/lot"){
    return handler(req, jsonResponse(res));
  }

  if(url.pathname === "/api/w8-tracking"){
    const { vin, lot } = req.query;
    const query = vin || lot;
    if(!query){
      return send(res, 400, JSON.stringify({error:"vin or lot required"}), "application/json; charset=utf-8");
    }
    const paramKey = vin ? "vin" : "lot";
    const w8url = `https://dc.w8shipping.ua/ru/cargo-tracking?${paramKey}=${encodeURIComponent(query)}`;
    fetch(w8url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ApexAutoTracker/1.0)",
        "Accept": "text/html,application/xhtml+xml",
      }
    }).then(r => {
      if(!r.ok) return send(res, 502, JSON.stringify({error:"W8 fetch failed", status:r.status}), "application/json; charset=utf-8");
      return r.text().then(html => {
        const chunks = [];
        const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
        let m;
        while((m = re.exec(html)) !== null) chunks.push(m[1]);
        const rsc = chunks.join("").replace(/\\n/g,"\n").replace(/\\\\/g,"\\").replace(/\\"/g,'"');
        if(!rsc.includes("tracking-results") && !rsc.includes("Car won")){
          return send(res, 404, JSON.stringify({error:"not_found",message:"Лот или VIN не найден в системе W8"}), "application/json; charset=utf-8");
        }
        function extractLabel(key){
          const rx = new RegExp(`"label":"${key}","value":"([^"]+)"`, "i");
          const m2 = rx.exec(rsc);
          return m2 ? m2[1] : null;
        }
        let stages = [];
        const stagesMatch = rsc.match(/"items":\[(\{"title":"[^}]+\}(?:,\{"title":"[^}]+\})*)\]/);
        if(stagesMatch){ try{ stages = JSON.parse("["+stagesMatch[1]+"]"); }catch(_){} }
        let vehicleName = null;
        const nameMatch = rsc.match(/"baggage-claim[^"]*"[^}]+\}[^\]]+\][^,]+,\s*"([0-9]{4}\s+[A-Z][^"]+)"\]/i);
        if(nameMatch) vehicleName = nameMatch[1];
        const vinCode = extractLabel("VIN number") || (vin ? vin : null);
        const portArrival = extractLabel("Expected arrival date");
        let etaChisinau = null;
        if(portArrival){
          const pd = new Date(portArrival + "T00:00:00Z");
          const dow = pd.getUTCDay();
          let days = 14;
          if(dow === 5) days += 2;
          else if(dow === 6) days += 1;
          pd.setUTCDate(pd.getUTCDate() + days);
          etaChisinau = pd.toISOString().slice(0, 10);
        }
        // Photos categorized from W8 RSC attachments
        const PHOTO_LABELS = {
          "item_photo":                "С аукциона",
          "item_interior_photo":       "Салон",
          "item_pickup_photo":         "Со склада",
          "item_at_destination_photo": "С выгрузки",
          "item_damaged_photo":        "Повреждения",
          "item_keys_photo":           "Ключи",
          "item_battery_photo":        "Аккумулятор",
        };
        const photoMap2 = Object.create(null);
        const photoRe2 = /"attachment_type":"([^"]+)","url":"(https:\/\/static\.w8shipping\.com\/images\/auto\/[^"]+)"/g;
        let pmt2;
        while((pmt2 = photoRe2.exec(rsc)) !== null) {
          const type = pmt2[1], url = pmt2[2];
          if(!photoMap2[type]) photoMap2[type] = [];
          photoMap2[type].push(url);
        }
        const photoCategories = Object.entries(photoMap2)
          .filter(([, arr]) => arr.length > 0)
          .map(([type, phArr]) => ({ type, label: PHOTO_LABELS[type] || type, photos: phArr }));
        const photos = photoCategories.flatMap(c => c.photos).slice(0, 12);
        // NHTSA VIN decode
        let vehicleDecoded = vehicleName;
        const doNhtsa = () => {
          if(!vinCode || vehicleDecoded) return Promise.resolve();
          return fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/decodevinvalues/${encodeURIComponent(vinCode)}?format=json`, {headers:{"Accept":"application/json"}})
            .then(r => r.ok ? r.json() : null)
            .then(j => {
              const r = j?.Results?.[0];
              if(r?.ModelYear && r?.Make && r?.Model) vehicleDecoded = `${r.ModelYear} ${r.Make} ${r.Model}`;
            }).catch(()=>{});
        };
        doNhtsa().then(() => {
          const data = {
            vehicle: vehicleDecoded,
            vin: vinCode,
            auction: extractLabel("Auction"),
            city: extractLabel("City"),
            lotNumber: extractLabel("Lot number"),
            keys: rsc.includes('"Yes"') ? "yes" : rsc.includes('"No"') ? "no" : null,
            container: {
              number: extractLabel("Container number"),
              booking: extractLabel("Booking number"),
              loadingPort: extractLabel("Loading port"),
              destinationPort: extractLabel("Destination port"),
              portArrival,
            },
            etaChisinau,
            stages,
            photos,
            photoCategories,
            source: "w8shipping",
          };
          res.setHeader("Cache-Control","s-maxage=600, stale-while-revalidate=60");
          send(res, 200, JSON.stringify(data), "application/json; charset=utf-8");
        });
      });
    }).catch(e => {
      send(res, 502, JSON.stringify({error:"W8 unreachable", detail:e.message}), "application/json; charset=utf-8");
    });
    return;
  }

  if(url.pathname === "/api/bid-advice"){
    return readBody(req)
      .then(body => {
        req.body = body;
        return bidAdviceHandler(req, jsonResponse(res));
      })
      .catch(() => send(res, 400, JSON.stringify({ok:false,error:"Bad request body"}), "application/json; charset=utf-8"));
  }

  if(apiRoutes[url.pathname]){
    if(url.pathname === "/api/uploads"){
      const routeHandler = require(apiRoutes[url.pathname]);
      return routeHandler(req, jsonResponse(res));
    }

    return readBody(req)
      .then(body => {
        if(body) req.body = body;
        const routeHandler = require(apiRoutes[url.pathname]);
        return routeHandler(req, jsonResponse(res));
      })
      .catch(error => send(res, 500, JSON.stringify({ok:false,error:error.message}), "application/json; charset=utf-8"));
  }

  let pathname = url.pathname === "/admin" ? "/admin/" : url.pathname;
  if(pathname === "/auctions") pathname = "/auctions.html";
  if(pathname === "/tracking") pathname = "/tracking.html";
  if(pathname === "/cabinet") pathname = "/cabinet.html";
  if(pathname === "/manheim/terms") pathname = "/portal-terms.html";
  if(/^\/(ro|en)\/[^/]+$/.test(pathname)) pathname = pathname.replace(/^\/(ro|en)\//, "/$1-") + ".html";
  else if(/^\/[a-z0-9-]+$/.test(pathname) && fs.existsSync(path.join(root, pathname + ".html"))) pathname += ".html";
  if(pathname === "/in-transit") pathname = "/in-transit.html";
  if(pathname === "/catalog" || pathname === "/korea") pathname = "/catalog.html";
  if(pathname === "/canada") pathname = "/canada.html";
  if(/^\/canada\/[^/]+$/.test(pathname)) pathname = "/canada-car.html";
  if(/^\/auctions\/[^/]+$/.test(pathname)) pathname = "/auctions.html";
  if(/^\/(catalog|korea)\/[^/]+$/.test(pathname)) pathname = "/catalog-car.html";
  const safePath = path.normalize(pathname === "/" ? "/index.html" : pathname);
  const filePath = path.join(root, safePath.endsWith("/") ? `${safePath}index.html` : safePath);
  if(!filePath.startsWith(root)){
    send(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if(error){
      send(res, 404, "Not found");
      return;
    }
    res.writeHead(200, {"content-type":mime[path.extname(filePath)] || "application/octet-stream"});
    res.end(data);
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`APEX local API server: http://127.0.0.1:${port}`);
});
