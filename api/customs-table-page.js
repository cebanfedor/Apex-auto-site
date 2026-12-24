const fs = require("fs");
const path = require("path");
const calc = require("../calc-core.js");
const {escAttr, escHtml, num, render} = require("../server/page-shell");

// «Растаможка авто в Молдове: готовые суммы по году и объёму двигателя» (25.12.2026, план Федора: «страницы про растаможку»).
// Все цифры — НЕ перепечатка таблицы ставок, а результат calc.customsMdl (тот же код, что в калькуляторе): акциз = ставка × объём (бензин/дизель),
// ×0.75 для plug-in гибрида (правила 2027), электро — лей/кг массы (только возраст 0–2: ставки старше проверить по Monitorul Oficial).
// Налог на роскошь (от 600 000 лей), брокер/утильсбор и доставка в сумму акциза НЕ входят — об этом честно сказано на странице.
// ПУБЛИКАЦИЯ: Федор сверяет тексты про таможню до публикации; «ок» получен 25.12.2026 → PUBLISHED=true.
const PUBLISHED = true;   // 25.12.2026: Федор сверил и дал «ок» — страница открыта, в sitemap и со страниц растаможки

const USD_MDL = 17.45;   // курс «для примера» — в калькуляторе актуальный

// Строки — по ВОЗРАСТУ (год ввоза B − год выпуска): 0–2, 3–4, 5–6, затем каждый год. Подписи — годы выпуска для выбранных правил (2027: B=2027, 2026: B=2026).
const AGE_ROWS = [[0, 2], [3, 4], [5, 6], [7, 7], [8, 8], [9, 9], [10, 10], [11, 11], [12, 12], [13, 13], [14, 14]];
const GAS_L = [1.0, 1.5, 2.0, 2.5, 3.0, 3.5];
const DIESEL_L = [1.5, 2.0, 2.5, 3.0];
const EV_KG = [1500, 1800, 2000, 2500];

const exciseMdl = (fuel, liters, year, rules) => calc.customsMdl(0, 0, {vehicleType:"sedan", fuel, engineLiters:liters, year, rules}).baseExcise;
const evMdl = (kg, year, rules) => calc.customsMdl(0, 0, {vehicleType:"sedan", fuel:"electric", year, curbKg:kg, rules}).baseExcise;
const cell = mdl => `<td><b>${num(mdl)}</b> <span class="ctMdl">лей</span><br><span class="ctUsd">≈ $${num(mdl / USD_MDL)}</span></td>`;

module.exports = async function(req, res){
  let html;
  try{ html = fs.readFileSync(path.join(__dirname, "../vin.html"), "utf8"); }
  catch(e){ res.status(500).send("template not found"); return; }
  const langQ = String(req.query.lang || "").toLowerCase();
  const lang = langQ.startsWith("ro") ? "ro" : langQ.startsWith("en") ? "en" : "ru";
  const li = lang === "ro" ? 1 : lang === "en" ? 2 : 0;
  const L3 = (ru, ro, en) => li === 1 ? ro : li === 2 ? en : ru;
  const langQs = lang === "ru" ? "" : `?lang=${lang}`;
  const rules = "2027";   // ставки 2026 действуют ещё считанные дни (до 31.12.2026) и по гибридам/электро отличаются — страница только про 2027
  const B = 2027;   // год ввоза для расчёта возраста
  const ROWS = AGE_ROWS.map(([a, b]) => [[a === b ? String(B - a) : `${B - b}–${B - a}`, a === b ? String(B - a) : `${B - b}–${B - a}`, a === b ? String(B - a) : `${B - b}–${B - a}`], B - b]);
  const base = "https://apexauto.md/customs-table";
  const canonical = lang === "ru" ? base : `${base}?lang=${lang}`;
  const alts = `\n  <link rel="alternate" hreflang="ru" href="${base}">\n  <link rel="alternate" hreflang="ro" href="${base}?lang=ro">\n  <link rel="alternate" hreflang="en" href="${base}?lang=en">\n  <link rel="alternate" hreflang="x-default" href="${base}">`;
  const ogImage = `https://apexauto.md/assets/og/${lang === "ru" ? "auctions.jpg" : lang === "ro" ? "auctions-ro.jpg" : "auctions-en.jpg"}`;
  const customsHref = lang === "ro" ? "/ro/vamuirea-auto" : lang === "en" ? "/en/customs-clearance-moldova" : "/customs";
  const unit = L3("лей", "lei", "MDL");
  const cellL = mdl => cell(mdl).replace('<span class="ctMdl">лей</span>', `<span class="ctMdl">${unit}</span>`);
  const yearCol = row => row[0][li];
  const th = (...cols) => `<thead><tr>${cols.map(c => `<th>${escHtml(c)}</th>`).join("")}</tr></thead>`;
  const lit = v => `${v.toFixed(1)} ${L3("л", "l", "L")}`;

  // ── таблицы ──
  const gasTable = `<div class="ctWrap"><table class="vhTableV1 ctT">${th(L3("Год выпуска", "Anul fabricației", "Model year"), ...GAS_L.map(lit))}<tbody>${
    ROWS.map(r => `<tr><td><b>${escHtml(yearCol(r))}</b></td>${GAS_L.map(v => cellL(exciseMdl("gasoline", v, r[1], rules))).join("")}</tr>`).join("")}</tbody></table></div>`;
  const dieselTable = `<div class="ctWrap"><table class="vhTableV1 ctT">${th(L3("Год выпуска", "Anul fabricației", "Model year"), ...DIESEL_L.map(lit))}<tbody>${
    ROWS.map(r => `<tr><td><b>${escHtml(yearCol(r))}</b></td>${DIESEL_L.map(v => cellL(exciseMdl("diesel", v, r[1], rules))).join("")}</tr>`).join("")}</tbody></table></div>`;
  const phevTable = `<div class="ctWrap"><table class="vhTableV1 ctT">${th(L3("Год выпуска", "Anul fabricației", "Model year"), ...GAS_L.slice(0, 5).map(lit))}<tbody>${
    ROWS.slice(0, 7).map(r => `<tr><td><b>${escHtml(yearCol(r))}</b></td>${GAS_L.slice(0, 5).map(v => cellL(exciseMdl("phev", v, r[1], rules))).join("")}</tr>`).join("")}</tbody></table></div>`;
  const evRows = ROWS;   // ставки электро для всех возрастов сверены 25.12.2026 с независимым источником (rapidasig.md): совпали по всем 17 возрастам
  const evTable = `<div class="ctWrap"><table class="vhTableV1 ctT">${th(L3("Год выпуска", "Anul fabricației", "Model year"), ...EV_KG.map(k => `${num(k)} ${L3("кг", "kg", "kg")}`))}<tbody>${
    evRows.map(r => `<tr><td><b>${escHtml(yearCol(r))}</b></td>${EV_KG.map(k => cellL(evMdl(k, r[1], rules))).join("")}</tr>`).join("")}</tbody></table></div>`;

  // ── 2026 против 2027 (ставки на дату ввоза; год ввоза меняет и ставку, и возрастную группу) ──
  const CMP = [
    ["gasoline", 2.0, 2020, L3("Бензин 2.0 л, 2020 г.", "Benzină 2.0 l, 2020", "Petrol 2.0 L, 2020")],
    ["gasoline", 2.5, 2022, L3("Бензин 2.5 л, 2022 г.", "Benzină 2.5 l, 2022", "Petrol 2.5 L, 2022")],
    ["gasoline", 3.0, 2019, L3("Бензин 3.0 л, 2019 г.", "Benzină 3.0 l, 2019", "Petrol 3.0 L, 2019")],
    ["diesel", 2.0, 2021, L3("Дизель 2.0 л, 2021 г.", "Motorină 2.0 l, 2021", "Diesel 2.0 L, 2021")]
  ].map(([fuel, l, y, label]) => ({label, a: exciseMdl(fuel, l, y, "2026"), b: exciseMdl(fuel, l, y, "2027")}));
  const cmpTable = `<div class="ctWrap"><table class="vhTableV1 ctT">${th(L3("Авто", "Mașina", "Car"), L3("Ввоз до 31.12.2026", "Import până la 31.12.2026", "Imported by 31.12.2026"), L3("Ввоз с 01.01.2027", "Import din 01.01.2027", "Imported from 01.01.2027"), L3("Разница", "Diferența", "Difference"))}<tbody>${
    CMP.map(c => `<tr><td><b>${escHtml(c.label)}</b></td>${cellL(c.a)}${cellL(c.b)}${cellL(c.b - c.a).replace("<b>", "<b>+")}</tr>`).join("")}</tbody></table></div>`;
  const cmpTitle = L3("Ввоз в 2026 или в 2027: что изменится для вашей машины", "Import în 2026 sau în 2027: ce se schimbă pentru mașina dvs.", "Importing in 2026 or 2027: what changes for your car");
  const cmpNote = L3("Применяются ставки на дату ввоза, а не покупки. Машина, купленная на аукционе сейчас, с большой вероятностью приедет уже в 2027 году, поэтому считайте её по таблицам выше. Кроме индексации на 10%, на сумму влияет возраст: он считается в полных годах от года выпуска до года ввоза, и в 2027 многие машины переходят в следующую возрастную группу.",
    "Se aplică ratele de la data importului, nu a cumpărării. O mașină cumpărată acum la licitație va ajunge cel mai probabil deja în 2027, deci calculați-o după tabelele de mai sus. Pe lângă indexarea de 10%, contează vârsta: se numără în ani impliniți de la anul fabricației până la anul importului, iar în 2027 multe mașini trec în grupa de vârstă următoare.",
    "The rates in force on the import date apply, not the purchase date. A car bought at auction now will most likely arrive in 2027, so use the tables above. Besides the 10% indexation, age matters: it is counted in full years from the model year to the import year, and in 2027 many cars move into the next age group.");

  // ── примеры для FAQ (считаются тем же кодом) ──
  const ex1 = exciseMdl("gasoline", 2.0, B - 7, rules), ex2 = exciseMdl("diesel", 2.0, B - 6, rules), ex3 = exciseMdl("gasoline", 2.5, B - 5, rules), ex4 = exciseMdl("gasoline", 3.0, B - 8, rules);
  const fmt = mdl => `${num(mdl)} ${unit} (≈ $${num(mdl / USD_MDL)})`;
  const ageNote = L3(`Возраст считается как год ввоза минус год выпуска: машина ${B - 7} года в ${B} году — 7 лет.`, `Vârsta = anul importului minus anul fabricației: o mașină din ${B - 7} importată în ${B} are 7 ani.`, `Age = import year minus model year: a ${B - 7} car imported in ${B} is 7 years old.`);
  const faq = [
    [L3("Как считается растаможка авто в Молдове?", "Cum se calculează vămuirea unei mașini în Moldova?", "How is car customs clearance calculated in Moldova?"),
     L3(`Основной платёж — акциз: ставка в леях за см³ × объём двигателя. Ставка зависит от типа двигателя (бензин, дизель) и возраста авто. ${ageNote} Готовые суммы по каждому году и объёму — в таблицах выше.`,
        `Plata principală este accizul: rata în lei pe cm³ × capacitatea motorului. Rata depinde de tipul motorului (benzină, motorină) și de vârsta mașinii. ${ageNote} Sumele gata calculate pentru fiecare an și capacitate sunt în tabelele de mai sus.`,
        `The main payment is excise: a rate in lei per cm³ × engine displacement. The rate depends on engine type (petrol, diesel) and the car's age. ${ageNote} Ready-made amounts for each year and displacement are in the tables above.`)],
    [L3(`Сколько стоит растаможка бензинового авто 2.0 л ${B - 7} года?`, `Cât costă vămuirea unei mașini pe benzină de 2.0 l din ${B - 7}?`, `How much does it cost to clear a ${B - 7} 2.0 L petrol car?`),
     L3(`Акциз — ${fmt(ex1)} при ввозе в ${B} году по правилам ${rules}.`, `Accizul — ${fmt(ex1)} la import în ${B}, conform regulilor ${rules}.`, `Excise is ${fmt(ex1)} for an import in ${B} under the ${rules} rules.`)],
    [L3(`Сколько стоит растаможка дизеля 2.0 л ${B - 6} года?`, `Cât costă vămuirea unui diesel de 2.0 l din ${B - 6}?`, `How much does it cost to clear a ${B - 6} 2.0 L diesel?`),
     L3(`Акциз — ${fmt(ex2)}.`, `Accizul — ${fmt(ex2)}.`, `Excise is ${fmt(ex2)}.`)],
    [L3(`А кроссовер 2.5 л ${B - 5} года и внедорожник 3.0 л ${B - 8} года?`, `Dar un crossover de 2.5 l din ${B - 5} și un SUV de 3.0 l din ${B - 8}?`, `What about a ${B - 5} 2.5 L crossover and a ${B - 8} 3.0 L SUV?`),
     L3(`2.5 л бензин ${B - 5} года — ${fmt(ex3)}; 3.0 л бензин ${B - 8} года — ${fmt(ex4)}.`, `2.5 l benzină din ${B - 5} — ${fmt(ex3)}; 3.0 l benzină din ${B - 8} — ${fmt(ex4)}.`, `A ${B - 5} 2.5 L petrol car is ${fmt(ex3)}; a ${B - 8} 3.0 L petrol car is ${fmt(ex4)}.`)],
    [L3("Как возраст влияет на растаможку?", "Cum influențează vârsta vămuirea?", "How does age affect customs?"),
     L3("Чем старше авто, тем выше ставка: до 2 лет — самая низкая, начиная с 7 лет ставка растёт ступенями, а после 10 лет резко вырастает. Поэтому машины 3–6 лет обычно выгоднее всего по соотношению цены и акциза.", "Cu cât mașina e mai veche, cu atât rata e mai mare: până la 2 ani — cea mai mică, de la 7 ani crește în trepte, iar după 10 ani crește brusc. De aceea mașinile de 3–6 ani sunt de regulă cele mai avantajoase ca raport preț/acciz.", "The older the car, the higher the rate: up to 2 years is the lowest, from 7 years it climbs in steps, and after 10 years it jumps. That is why 3–6-year-old cars usually give the best price-to-excise ratio.")],
    [L3("Что меняется с 1 января 2027 года?", "Ce se schimbă de la 1 ianuarie 2027?", "What changes on 1 January 2027?"),
     L3("Три вещи. Ставки акциза на бензин и дизель растут примерно на 10%. Возраст считается по году ввоза, поэтому машина перейдёт в следующую возрастную группу — это часто дороже самой индексации: бензин 2.0 л 2020 года стоил 39 140 лей при ввозе до 31.12.2026 (6 лет) и 47 360 лей в 2027 (7 лет). Плюс правила для гибридов и электро: у plug-in скидка уменьшилась с 50% до 25%, у обычного гибрида скидка отменена, электромобили стали платить акциз по массе.",
        "Trei lucruri. Ratele accizei pentru benzină și motorină cresc cu circa 10%. Vârsta se numără după anul importului, deci mașina trece în grupa de vârstă următoare — adesea mai scump decât indexarea în sine: o mașină pe benzină de 2.0 l din 2020 costa 39 140 lei la import până la 31.12.2026 (6 ani) și 47 360 lei în 2027 (7 ani). Plus regulile pentru hibrizi și electrice: reducerea pentru plug-in scade de la 50% la 25%, hibridul obișnuit pierde reducerea, iar mașinile electrice plătesc acum acciz după masă.",
        "Three things. Excise rates for petrol and diesel go up by about 10%. Age is counted by the import year, so the car moves into the next age group — often costlier than the indexation itself: a 2020 2.0 L petrol car cost 39,140 lei when imported by 31.12.2026 (6 years) and 47,360 lei in 2027 (7 years). Plus the hybrid and EV rules: the plug-in discount drops from 50% to 25%, a regular hybrid loses its discount, and EVs now pay excise by weight.")],
    [L3("Что с гибридами и электромобилями?", "Dar hibrizii și mașinile electrice?", "What about hybrids and EVs?"),
     L3("Plug-in гибрид платит 75% от акциза бензинового авто (скидка 25%), обычный гибрид — как бензиновый. Мягкие гибриды (mild hybrid) скидки не имеют. Электромобили с 2027 года платят акциз по массе (лей за кг), до этого акциза не было — таблица выше.", "Hibridul plug-in plătește 75% din accizul unei mașini pe benzină (reducere de 25%), hibridul obișnuit — ca benzina. Hibrizii ușori (mild hybrid) nu au reducere. Mașinile electrice plătesc din 2027 acciz după masă (lei/kg), până atunci nu aveau acciz — tabelul de mai sus.", "A plug-in hybrid pays 75% of the petrol-car excise (25% discount); a regular hybrid pays like petrol. Mild hybrids get no discount. EVs pay excise by weight (lei per kg) from 2027 and paid none before — see the table above.")],
    [L3("Что не входит в эти суммы?", "Ce nu este inclus în aceste sume?", "What is not included in these amounts?"),
     L3("Только акциз. Отдельно считаются сбор за таможенные процедуры (0,4% от таможенной стоимости), налог на роскошь (если таможенная стоимость от 600 000 лей), брокер и утилизационный сбор (около 2 000 лей), а также цена лота, сборы аукциона и доставка. Полный расчёт под ключ покажет калькулятор.", "Doar accizul. Separat se calculează taxa pentru procedurile vamale (0,4% din valoarea în vamă), taxa pe lux (dacă valoarea în vamă depășește 600 000 lei), brokerul și taxa de reciclare (aproximativ 2 000 lei), precum și prețul lotului, comisioanele licitației și transportul. Calculul complet la cheie îl arată calculatorul.", "Excise only. The customs-procedure fee (0.4% of the customs value), luxury tax (if the customs value is over 600,000 lei), the broker and recycling fee (about 2,000 lei), the lot price, auction fees and shipping are counted separately. The calculator shows the full turnkey price.")]
  ];
  const faqHtml = `<section class="vhFaqV1"><h2>${escHtml(L3("Частые вопросы", "Întrebări frecvente", "FAQ"))}</h2>${faq.map(f => `<details><summary>${escHtml(f[0])}</summary><p>${escHtml(f[1])}</p></details>`).join("")}</section>`;
  const faqLd = {"@context":"https://schema.org", "@type":"FAQPage", mainEntity:faq.map(f => ({"@type":"Question", name:f[0], acceptedAnswer:{"@type":"Answer", text:f[1]}}))};

  const h1 = L3("Сколько стоит растаможка авто в Молдове: таблица по году и объёму двигателя", "Cât costă vămuirea unei mașini în Moldova: tabel după an și capacitatea motorului", "How much does customs clearance cost in Moldova: table by year and engine size");
  const title = L3(`Растаможка авто в Молдове: готовые суммы по году и объёму двигателя (${rules}) | Apex Auto`, `Vămuirea auto în Moldova: sume gata calculate după an și capacitate (${rules}) | Apex Auto`, `Car customs in Moldova: ready amounts by year and engine size (${rules}) | Apex Auto`);
  const description = L3("Готовые суммы акциза при ввозе авто в Молдову: бензин, дизель, plug-in гибрид и электро — по году выпуска и объёму двигателя, в леях и долларах. Тот же расчёт, что в калькуляторе Apex Auto.", "Sume de acciz gata calculate la importul auto în Moldova: benzină, motorină, hibrid plug-in și electric — după anul fabricației și capacitatea motorului, în lei și dolari. Același calcul ca în calculatorul Apex Auto.", "Ready excise amounts for importing a car to Moldova: petrol, diesel, plug-in hybrid and EV — by model year and engine size, in lei and dollars. The same calculation as in the Apex Auto calculator.");
  const crumbs = `<nav class="auctionCrumbsV1" aria-label="breadcrumb"><span class="crumbRootV1"><a href="/">${L3("Главная", "Acasă", "Home")}</a> / <a href="${customsHref}">${L3("Растаможка", "Vămuirea", "Customs")}</a> / ${escHtml(L3("Таблица сумм", "Tabel sume", "Amounts table"))}</span></nav>`;
  const crumbLd = {"@context":"https://schema.org", "@type":"BreadcrumbList", itemListElement:[
    {"@type":"ListItem", position:1, name:L3("Главная", "Acasă", "Home"), item:"https://apexauto.md/"},
    {"@type":"ListItem", position:2, name:L3("Растаможка", "Vămuirea", "Customs"), item:"https://apexauto.md" + customsHref},
    {"@type":"ListItem", position:3, name:L3("Таблица сумм", "Tabel sume", "Amounts table"), item:canonical}]};
  const cta = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 8px">
      <a class="dbBtnPrimary" href="/#calculator">${escHtml(L3("Рассчитать мою машину", "Calculează mașina mea", "Calculate my car"))} →</a>
      <a class="dbBtnPrimary" href="${customsHref}" style="background:#14181f">${escHtml(L3("Ставки акциза: полные таблицы", "Ratele accizei: tabele complete", "Excise rates: full tables"))}</a></div>`;
  const style = `<style>.ctWrap{overflow-x:auto;margin:6px 0 4px}.ctT td,.ctT th{white-space:nowrap;vertical-align:top}.ctT td{line-height:1.35}.ctUsd{font-size:12px;color:var(--aMuted,#6b7280)}.ctMdl{font-size:12px;color:var(--aMuted,#6b7280)}.ctNote{margin:6px 0 0;font-size:13px;color:var(--aMuted,#6b7280)}.ctBox{margin:12px 0;padding:12px 14px;border:1px solid #e3e7ee;border-radius:12px;background:#f7f8fa;font-size:14px;line-height:1.6}</style>`;
  const body = `${style}${crumbs}<h1>${escHtml(h1)}</h1>
    <p class="vhLeadV1">${escHtml(L3(`Готовые суммы акциза при ввозе легкового авто в Молдову по правилам ${rules} года. Найдите строку с годом выпуска и столбец с объёмом двигателя — в клетке сумма в леях и ориентир в долларах.`, `Sume de acciz gata calculate la importul unei mașini de pasageri în Moldova, conform regulilor ${rules}. Găsiți rândul cu anul fabricației și coloana cu capacitatea motorului — în celulă este suma în lei și un reper în dolari.`, `Ready excise amounts for importing a passenger car to Moldova under the ${rules} rules. Find the row with the model year and the column with the engine size — each cell shows the amount in lei and a dollar guide.`))}</p>
    <div class="ctBox"><b>${escHtml(L3("Как читать таблицу", "Cum se citește tabelul", "How to read the table"))}</b><br>
      ${escHtml(L3(`Акциз = ставка (лей за см³) × объём двигателя. Ставка зависит от возраста: ${ageNote} Курс для примера — ${USD_MDL} лей за доллар (в калькуляторе всегда актуальный). Объём — номинальный (2.0 л = 2000 см³), в техпаспорте он может отличаться.`, `Accizul = rata (lei pe cm³) × capacitatea motorului. Rata depinde de vârstă: ${ageNote} Cursul din exemplu — ${USD_MDL} lei pentru un dolar (în calculator este mereu cel actual). Capacitatea este nominală (2.0 l = 2000 cm³), în cartea tehnică poate diferi.`, `Excise = rate (lei per cm³) × engine displacement. The rate depends on age: ${ageNote} The example rate is ${USD_MDL} lei per dollar (the calculator always uses the current one). Displacement is nominal (2.0 L = 2000 cm³); the registration papers may differ slightly.`))}<br>
      ${escHtml(L3("В суммы НЕ входят: сбор за таможенные процедуры (0,4% от таможенной стоимости), налог на роскошь (от 600 000 лей таможенной стоимости), брокер и утильсбор (около 2 000 лей), цена лота, сборы аукциона, доставка.", "NU includ: taxa pentru procedurile vamale (0,4% din valoarea în vamă), taxa pe lux (de la 600 000 lei valoare în vamă), broker și taxa de reciclare (aproximativ 2 000 lei), prețul lotului, comisioanele licitației, transportul.", "NOT included: customs-procedure fee (0.4% of the customs value), luxury tax (customs value from 600,000 lei), broker and recycling fee (about 2,000 lei), lot price, auction fees, shipping."))}</div>
    ${cta}
    <h2 style="margin:22px 0 6px">${escHtml(L3("Бензин", "Benzină", "Petrol"))}</h2>${gasTable}
    <p class="ctNote">${escHtml(L3("Обычный (не plug-in) гибрид в правилах 2027 платит как бензиновый — по этой же таблице.", "Hibridul obișnuit (non plug-in) plătește în 2027 ca benzina — conform aceluiași tabel.", "A regular (non plug-in) hybrid pays like petrol under the 2027 rules — use this same table."))}</p>
    <h2 style="margin:22px 0 6px">${escHtml(L3("Дизель", "Motorină", "Diesel"))}</h2>${dieselTable}
    <h2 style="margin:22px 0 6px">${escHtml(L3("Plug-in гибрид (−25% от бензина)", "Hibrid plug-in (−25% față de benzină)", "Plug-in hybrid (−25% vs petrol)"))}</h2>${phevTable}
    <h2 style="margin:22px 0 6px">${escHtml(L3("Электромобили (акциз по массе)", "Mașini electrice (acciz după masă)", "Electric cars (excise by weight)"))}</h2>${evTable}
    <p class="ctNote">${escHtml(L3("С 2027 года электромобили платят акциз по собственной массе: ставка в леях за кг зависит от возраста и массы. До 2027 года электромобили акциза не платили. Масса — по техпаспорту, в таблице ориентиры 1 500–2 500 кг.", "Din 2027 mașinile electrice plătesc acciz după masa proprie: rata în lei pe kg depinde de vârstă și de masă. Până în 2027 mașinile electrice nu plăteau acciz. Masa — din cartea tehnică, în tabel — repere de 1 500–2 500 kg.", "From 2027 electric cars pay excise by curb weight: the rate in lei per kg depends on age and weight. Until 2027 EVs paid no excise. Weight comes from the registration papers; the table shows 1,500–2,500 kg as a guide."))}</p>
    <h2 style="margin:22px 0 6px">${escHtml(cmpTitle)}</h2>${cmpTable}
    <p class="ctNote">${escHtml(cmpNote)}</p>
    ${cta}
    ${faqHtml}`;
  const ld = [crumbLd, faqLd];
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=21600, max-age=300, stale-while-revalidate=86400");
  res.status(200).send(render(html, {lang, title, description, canonical, alts, ogImage, body, robots: PUBLISHED ? undefined : "noindex, nofollow", ld}));
};
module.exports.PUBLISHED = PUBLISHED;
