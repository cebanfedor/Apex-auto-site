const {readBody, sendJson, methodNotAllowed, getQuery} = require("../server/http");
const {
  createSessionCookie,
  clearSessionCookie,
  isAuthenticated
} = require("../server/auth");
const managers = require("../server/managers");
const supabase = require("../server/supabase");

// Rate-limit по IP на попытки логина (брутфорс одного пароля-секрета). In-memory
// per-instance, как в других роутах. 5 НЕУДАЧНЫХ попыток / 10 минут (успешные не считаем: из одного
// офиса входят несколько человек). P3-3.
const loginRateMap = new Map();
function loginClientIp(request){
  const xf = String(request.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return xf || request.socket?.remoteAddress || "unknown";
}
function checkLoginRate(ip){
  const now = Date.now(), WINDOW = 10 * 60e3, MAX = 5;
  const hits = (loginRateMap.get(ip) || []).filter(t => now - t < WINDOW);
  if(hits.length >= MAX){ loginRateMap.set(ip, hits); return false; }
  hits.push(now);   // место занимаем сразу, чтобы залп параллельных запросов не обошёл лимит
  loginRateMap.set(ip, hits);
  if(loginRateMap.size > 5000) loginRateMap.clear();
  return true;
}

async function getLatestLeads(){
  const params = {
    select:"*,customers(name,phone),vehicles(make,model,year,lot)",
    order:"created_at.desc",
    limit:8
  };
  try{
    return await supabase.list("leads", params);
  }catch(error){
    return supabase.list("leads", {...params, select:"*"});
  }
}

async function login(request, response){
  if(request.method !== "POST"){
    methodNotAllowed(response, ["POST"]);
    return;
  }

  if(!checkLoginRate(loginClientIp(request))){
    sendJson(response, 429, {ok:false,error:"Слишком много попыток. Подождите несколько минут."});
    return;
  }

  try{
    const body = await readBody(request);
    const who = await managers.signIn(body.login, body.password);
    if(!who){
      await new Promise(r => setTimeout(r, 1500));
      sendJson(response, 401, {ok:false,error:"Неверный логин или пароль"});
      return;
    }
    // одна роль за раз: чужая cookie гасится
    loginRateMap.get(loginClientIp(request))?.pop();
    response.setHeader("set-cookie", who.role === "admin" ? [createSessionCookie(), managers.clearCookie()] : [managers.createCookie(who.manager), clearSessionCookie()]);
    sendJson(response, 200, {ok:true});
  }catch(error){
    sendJson(response, error.status ? 503 : 400, {ok:false,error: error.status ? "База недоступна, попробуйте позже" : "Bad request"});
  }
}

// «Настройки»: свой логин и пароль (менеджер — только пароль)
async function account(request, response){
  const who = await managers.session(request);
  if(!who){ sendJson(response, 401, {ok:false,error:"Unauthorized"}); return; }
  try{
    if(request.method === "GET"){ sendJson(response, 200, {ok:true, ...await managers.account(who)}); return; }
    if(request.method !== "POST"){ methodNotAllowed(response, ["GET","POST"]); return; }
    const ip = loginClientIp(request);
    if(!checkLoginRate(ip)){ sendJson(response, 429, {ok:false,error:"Слишком много попыток. Подождите несколько минут."}); return; }
    const done = await managers.changeAccount(who, await readBody(request));
    if(done.error){ sendJson(response, 400, {ok:false,error:done.error}); return; }
    loginRateMap.get(ip)?.pop();
    if(done.manager) response.setHeader("set-cookie", managers.createCookie(done.manager));
    sendJson(response, 200, {ok:true});
  }catch(error){
    sendJson(response, error.status || 500, {ok:false,error:error.message});
  }
}

function logout(request, response){
  if(request.method !== "POST"){
    methodNotAllowed(response, ["POST"]);
    return;
  }
  response.setHeader("set-cookie", [clearSessionCookie(), managers.clearCookie()]);
  sendJson(response, 200, {ok:true});
}

async function me(request, response){
  if(request.method !== "GET"){
    methodNotAllowed(response, ["GET"]);
    return;
  }
  const who = await managers.session(request);
  sendJson(response, 200, {ok:true, authenticated: !!who, role: who?.role || null, pages: who?.pages || []});
}

async function dashboard(request, response){
  if(!await managers.gate(request, response, "dashboard")) return;
  if(request.method !== "GET"){
    methodNotAllowed(response, ["GET"]);
    return;
  }

  try{
    const [customersCount, leadsCount, vehiclesCount, latestLeads] = await Promise.all([
      supabase.count("customers"),
      supabase.count("leads"),
      supabase.count("vehicles"),
      getLatestLeads()
    ]);

    sendJson(response, 200, {
      ok:true,
      stats:{
        customers:customersCount,
        leads:leadsCount,
        vehicles:vehiclesCount
      },
      latestLeads
    });
  }catch(error){
    sendJson(response, error.status || 500, {ok:false,error:error.message,details:error.details || null});
  }
}

module.exports = async function handler(request, response){
  const action = getQuery(request).get("action") || "me";
  if(action === "login") return login(request, response);
  if(action === "logout") return logout(request, response);
  if(action === "me") return me(request, response);
  if(action === "account") return account(request, response);
  if(action === "dashboard") return dashboard(request, response);
  sendJson(response, 404, {ok:false,error:"Unknown admin action"});
};
