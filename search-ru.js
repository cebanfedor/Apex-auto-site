/* Поиск машин по-русски (17.12.2026, Федор: «искать машины и на русском, и на английском»).
   Названия лотов на аукционах — латиницей, поэтому русский запрос («тойота камри», «х5», «ленд крузер») переводим в английский:
   марки и модели — по словарю, «похожие» кириллические буквы в кодах моделей (х5, а4, м3, с180) — в латиницу.
   window.ApexSearchRu.norm(строка, {drop:true}) → строка на английском; drop — выкинуть неизвестные русские слова
   (для счёта по названию, где их всё равно не найдут), иначе оставляем как есть (каталог сам разберёт «на ходу», «без резерва» и т.п.). */
(function(){
  "use strict";
  // Фразы из нескольких слов — раньше одиночных слов
  var PHRASES = {
    "рендж ровер спорт":"range rover sport","рейндж ровер спорт":"range rover sport","рэндж ровер спорт":"range rover sport","ренж ровер спорт":"range rover sport","ленд ровер":"land rover","лэнд ровер":"land rover","рендж ровер":"range rover","ренж ровер":"range rover","рэндж ровер":"range rover","рейндж ровер":"range rover",
    "ленд крузер":"land cruiser","лэнд крузер":"land cruiser","ленд крузер прадо":"land cruiser prado","крузак":"land cruiser",
    "гранд чероки":"grand cherokee","гранд чирокки":"grand cherokee","гранд вояджер":"grand voyager","гранд караван":"grand caravan",
    "мерседес бенц":"mercedes-benz","альфа ромео":"alfa romeo","астон мартин":"aston martin","роллс ройс":"rolls-royce","рольс ройс":"rolls-royce",
    "санта фе":"santa fe","санта-фе":"santa fe","сантафе":"santa fe","рав 4":"rav4","рав-4":"rav4","си эр ви":"cr-v","си-эр-ви":"cr-v","эйч эр ви":"hr-v",
    "ф 150":"f-150","ф-150":"f-150","ф150":"f-150","ф 250":"f-250","ф-250":"f-250","ф250":"f-250","ф 350":"f-350","ф350":"f-350",
    "сх 5":"cx-5","сх-5":"cx-5","сх5":"cx-5","сх 9":"cx-9","сх-9":"cx-9","сх9":"cx-9","сх 30":"cx-30","сх-30":"cx-30","сх30":"cx-30","сх 50":"cx-50","сх50":"cx-50",
    "ай пейс":"i-pace","джи класс":"g-class","гелентваген":"g-class","гелендваген":"g-class","гелик":"g-class","форд мустанг":"ford mustang",
    "кросс трек":"crosstrek","гранд тур":"grand tour"
  };
  var WORDS = {
    // марки
    "хендай":"hyundai","хундай":"hyundai","хюндай":"hyundai","хендэ":"hyundai","хёндэ":"hyundai","киа":"kia","бмв":"bmw","бумер":"bmw","мерседес":"mercedes-benz","мерс":"mercedes-benz","мерин":"mercedes-benz",
    "генезис":"genesis","тойота":"toyota","тоета":"toyota","ауди":"audi","порше":"porsche","порш":"porsche","лексус":"lexus","тесла":"tesla","шевроле":"chevrolet","шевролет":"chevrolet","шеви":"chevrolet",
    "вольво":"volvo","фольксваген":"volkswagen","фольцваген":"volkswagen","ниссан":"nissan","нисан":"nissan","хонда":"honda","форд":"ford","мини":"mini","джип":"jeep","ленд":"land","ровер":"rover",
    "рено":"renault","ссангйонг":"ssangyong","сангйонг":"ssangyong","кадиллак":"cadillac","кадилак":"cadillac","линкольн":"lincoln","ягуар":"jaguar","пежо":"peugeot","мазерати":"maserati","масерати":"maserati",
    "додж":"dodge","рам":"ram","джмс":"gmc","бьюик":"buick","бюик":"buick","акура":"acura","инфинити":"infiniti","субару":"subaru","мазда":"mazda","крайслер":"chrysler","мицубиси":"mitsubishi","митсубиши":"mitsubishi","митсубиси":"mitsubishi",
    "сузуки":"suzuki","шкода":"skoda","фиат":"fiat","опель":"opel","ситроен":"citroen","бентли":"bentley","феррари":"ferrari","ламборгини":"lamborghini","макларен":"mclaren","лотус":"lotus","сааб":"saab","смарт":"smart","хаммер":"hummer","понтиак":"pontiac","сатурн":"saturn","меркури":"mercury","скион":"scion","сайон":"scion","полестар":"polestar","ривиан":"rivian","люсид":"lucid","фискер":"fisker",
    // Toyota / Lexus
    "камри":"camry","королла":"corolla","корола":"corolla","рав4":"rav4","прадо":"prado","хайлендер":"highlander","хайландер":"highlander","секвойя":"sequoia","секвойа":"sequoia","тундра":"tundra","такома":"tacoma","приус":"prius","сиенна":"sienna","венза":"venza","авалон":"avalon","ярис":"yaris","раннер":"runner","4раннер":"4runner","суприс":"supra","супра":"supra","корона":"crown","краун":"crown",
    "рх":"rx","нкс":"nx","гс":"gs","лс":"ls","гх":"gx","лх":"lx",
    // Honda / Acura
    "сивик":"civic","цивик":"civic","аккорд":"accord","црв":"cr-v","срв":"cr-v","хрв":"hr-v","пилот":"pilot","одиссей":"odyssey","одиссея":"odyssey","ридж":"ridgeline","ридженд":"ridgeline","пассопорт":"passport","фит":"fit","инсайт":"insight","легенд":"legend","мдх":"mdx","рдх":"rdx","тлх":"tlx","интегра":"integra",
    // Nissan / Infiniti
    "альтима":"altima","максима":"maxima","сентра":"sentra","рог":"rogue","мурано":"murano","патфайндер":"pathfinder","армада":"armada","титан":"titan","кашкай":"qashqai","лиф":"leaf","фронтир":"frontier","верса":"versa","кикс":"kicks","джюк":"juke","икстрейл":"x-trail",
    // Mazda / Subaru / Mitsubishi
    "форестер":"forester","аутбек":"outback","аутбэк":"outback","легаси":"legacy","импреза":"impreza","кросстрек":"crosstrek","асцент":"ascent","аутлендер":"outlander","эклипс":"eclipse","лансер":"lancer","паджеро":"pajero",
    // Hyundai / Kia / Genesis
    "соната":"sonata","элантра":"elantra","туксон":"tucson","тусон":"tucson","палисейд":"palisade","пэлисэйд":"palisade","палисад":"palisade","кона":"kona","ионик":"ioniq","айоник":"ioniq","велостер":"veloster","акцент":"accent","венью":"venue","оптима":"optima","спортейдж":"sportage","спортаж":"sportage","соренто":"sorento","рио":"rio","селтос":"seltos","телурайд":"telluride","теллурайд":"telluride","ниро":"niro","форте":"forte","стингер":"stinger","карнивал":"carnival","соул":"soul","седона":"sedona","сид":"ceed",
    // Ford
    "мустанг":"mustang","эксплорер":"explorer","эскейп":"escape","эдж":"edge","фокус":"focus","фиеста":"fiesta","фьюжн":"fusion","фьюжен":"fusion","бронко":"bronco","рейнджер":"ranger","экспедишн":"expedition","транзит":"transit","флекс":"flex","тауурус":"taurus","таурус":"taurus",
    // Chevrolet / GMC / Cadillac / Buick
    "тахо":"tahoe","субурбан":"suburban","сильверадо":"silverado","камаро":"camaro","корвет":"corvette","корветт":"corvette","малибу":"malibu","эквинокс":"equinox","траверс":"traverse","болт":"bolt","круз":"cruze","импала":"impala","колорадо":"colorado","блейзер":"blazer","трейлблейзер":"trailblazer","соник":"sonic","спарк":"spark","юкон":"yukon","сьерра":"sierra","акадия":"acadia","терейн":"terrain","эскалейд":"escalade","эскалэйд":"escalade","энвижн":"envision","энкор":"encore","лакросс":"lacrosse",
    // Dodge / Jeep / Chrysler / Ram
    "челленджер":"challenger","челленджр":"challenger","чарджер":"charger","дуранго":"durango","караван":"caravan","рэнглер":"wrangler","ренглер":"wrangler","врангель":"wrangler","чероки":"cherokee","чирокки":"cherokee","компас":"compass","ренегат":"renegade","гладиатор":"gladiator","патриот":"patriot","либерти":"liberty","пацифика":"pacifica","вояджер":"voyager","дакота":"dakota",
    // Land Rover / Jaguar / Volvo / VW
    "эвок":"evoque","эвоук":"evoque","дискавери":"discovery","дефендер":"defender","велар":"velar","пассат":"passat","гольф":"golf","тигуан":"tiguan","джетта":"jetta","атлас":"atlas","туарег":"touareg","поло":"polo","артеон":"arteon","битл":"beetle","ид4":"id.4",
    // Tesla / EV / прочее
    "модель":"model","модел":"model","родстер":"roadster","кибертрак":"cybertruck","лайтнинг":"lightning",
    // обозначения
    "класс":"class","класса":"class","классе":"class","серия":"series","серии":"series","серию":"series"
  };
  // «Похожие» буквы кириллицы → латиница (х5, а4, м3, с180, е-класс); ф → f (ф150)
  var LOOK = {"а":"a","в":"b","с":"c","е":"e","к":"k","м":"m","н":"h","о":"o","р":"p","т":"t","х":"x","у":"y","ф":"f","ё":"e","і":"i"};
  var PHRASE_KEYS = Object.keys(PHRASES).sort(function(a, b){ return b.length - a.length; });
  function lookalike(tok){
    // токен вида «х5», «а4», «м3», «с180», «gle», «ml63», «ф150» (кириллические буквы + цифры/латиница) → латиница
    if(!/[а-яёі]/i.test(tok)) return tok;
    if(!/\d/.test(tok)) return tok;   // без цифры («на», «как») — обычное слово, не код
    var out = "";
    for(var i = 0; i < tok.length; i++){
      var ch = tok.charAt(i), lo = ch.toLowerCase();
      if(/[a-z0-9\-.]/i.test(ch)) out += ch;
      else if(LOOK[lo]) out += LOOK[lo];
      else return tok;   // есть буква вне таблицы → это слово, а не код
    }
    return out;
  }
  function norm(q, opts){
    opts = opts || {};
    var s = String(q || "").toLowerCase().replace(/ё/g, "е").replace(/[«»"“”]/g, " ").replace(/\s+/g, " ").trim();
    if(!s) return "";
    if(!/[а-яіїє]/i.test(s)) return String(q).trim();   // уже латиница — ничего не трогаем
    // 1) фразы
    PHRASE_KEYS.forEach(function(k){
      if(s.indexOf(k) < 0) return;
      s = s.replace(new RegExp("(^|[\\s,;])" + k.replace(/[-.*+?^${}()|[\]\\]/g, "\\$&") + "(?=$|[\\s,;])", "g"), function(m, pre){ return pre + PHRASES[k]; });
    });
    // 2) одиночные слова
    var toks = s.split(/[\s,;]+/).filter(Boolean), out = [];
    for(var i = 0; i < toks.length; i++){
      var t = toks[i];
      if(WORDS[t]){ out.push(WORDS[t]); continue; }
      var prev = out[out.length - 1];
      // одиночная буква рядом с «model»/«class» («модель х», «с класс») → латиница
      if(t.length === 1 && LOOK[t] && (prev === "model" || toks[i + 1] === "класс" || toks[i + 1] === "класса")){ out.push(LOOK[t]); continue; }
      var lk = lookalike(t);
      if(lk !== t){ out.push(lk); continue; }
      if(/[а-яіїє]/i.test(t)){ if(!opts.drop) out.push(t); continue; }
      out.push(t);
    }
    return out.join(" ").trim();
  }
  window.ApexSearchRu = {norm: norm};
})();
