#!/usr/bin/env node
// Страницы «Калькулятор растаможки в Молдове 2027» (RU/RO/EN) — 29.12.2026 (Федор: «отдельная страница, чтобы находили через Google»):
//   node scripts/build-customs-calc.js
// Оболочка (шапка, подвал, переключатель языка, мета) берётся из свежих страниц-статей; тело — калькулятор + пояснения.
// Расчёт — customs-calc.js поверх calc-core.js (ApexCalc.customsMdl, правила 2027): своих ставок здесь нет.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const rd = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const wr = (f, s) => fs.writeFileSync(path.join(ROOT, f), s);
const SITE = "https://apexauto.md";
const URLS = {ru: "/kalkulyator-rastamozhki", ro: "/ro/calculator-vamuire-auto", en: "/en/customs-calculator-moldova"};
const FILES = {ru: "kalkulyator-rastamozhki.html", ro: "ro-calculator-vamuire-auto.html", en: "en-customs-calculator-moldova.html"};
const SHELL = {ru: ["how-bidding-works.html", "/how-bidding-works"], ro: ["ro-cum-se-liciteaza.html", "/ro/cum-se-liciteaza"], en: ["en-how-auction-bidding-works.html", "/en/how-auction-bidding-works"]};
const OG = {ru: "customs.jpg", ro: "customs-ro.jpg", en: "customs-en.jpg"};
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = s => esc(s).replace(/"/g, "&quot;");

const S = {
  ru: {
    title: "Калькулятор растаможки авто в Молдове 2027 — акциз онлайн | Apex Auto",
    desc: "Бесплатный калькулятор растаможки авто в Молдове по ставкам 2027: акциз по объёму двигателя, возрасту и типу топлива, электромобили по массе, plug-in гибриды, налог на роскошь. Результат в леях, евро и долларах.",
    ogTitle: "Калькулятор растаможки авто в Молдове 2027", ogDesc: "Акциз по объёму, возрасту и топливу, электро — по массе. Бесплатно, в леях, евро и долларах.",
    home: "Главная", crumb: "Растаможка", crumbUrl: "/customs",
    badges: ["Тарифы 2027 уже учтены", "Курс НБМ на сегодня", "Бесплатно, без регистрации"],
    s2: "Какой двигатель?", s3: "Какого года?", s4: "Двигатель и цена", otherYear: "Другой год", pickYear: "Выберите год",
    ccLab: "Объём двигателя", ccSub: "из техпаспорта", ccUnit: "см³", freq: "Частые значения:", kgLab: "Масса без нагрузки", kgSub: "из техпаспорта", kgUnit: "кг",
    valLab: "Таможенная стоимость", valSub: "цена покупки, из счёта",
    rTitle: "Растаможка по ставкам 2027", rBreak: "Из чего состоит сумма", rFee: "Сбор за осуществление таможенных процедур", rAll: "ИТОГО таможенных платежей", rGrand: "Общая сумма за автомобиль",
    rNoVal: "Укажите таможенную стоимость — добавим сбор за таможенные процедуры и налог на роскошь.", rFeeNote: "0,4% от таможенной стоимости, не более 36 087 лей",
    forCars: "Для легковых автомобилей", ageShort: "Возраст на момент ввоза", fuelsShort: [["gasoline", "Бензин"], ["diesel", "Дизель"], ["hybrid", "Гибрид"], ["phev", "Plug-in гибрид"], ["electric", "Электро"]],
    kicker: "Растаможка · Молдова · ставки 2027", h1: "Калькулятор растаможки авто в Молдове 2027",
    lead: "Рассчитайте акциз при ввозе легкового автомобиля в Молдову по ставкам 2027 года: по объёму двигателя, возрасту и типу топлива, для электромобилей — по массе. Бесплатно и без регистрации.",
    fuel: "Тип топлива", fuels: [["gasoline", "Бензин / газ"], ["diesel", "Дизель"], ["hybrid", "Гибрид (HEV)"], ["phev", "Plug-in гибрид (PHEV)"], ["electric", "Электромобиль"]],
    year: "Год выпуска", cc: "Объём двигателя, см³", ccHint: "Например, 1998 для двигателя 2.0 л", kg: "Масса без нагрузки, кг", kgHint: "Для электромобилей акциз считается по массе — укажите её из техпаспорта",
    value: "Таможенная стоимость (необязательно)", valueHint: "Нужна только для налога на роскошь: он начисляется при стоимости выше 600 000 лей", cur: [["usd", "USD"], ["eur", "EUR"], ["mdl", "MDL"]],
    rateNote: "Курс НБМ: 1 USD = {usd} лей, 1 EUR = {eur} лей",
    rExcise: "Акциз", rLux: "Налог на роскошь", rTotal: "Итого к уплате (акциз и налог на роскошь), лей",
    mdl: "лей",
    notIncl: "Результат ориентировочный: окончательную сумму определяет Таможенная служба. В расчёт не входят доставка, услуги брокера и регистрация автомобиля.",
    errCc: "Укажите объём двигателя от 300 до 12 000 см³.", errKg: "Укажите массу от 500 до 8 000 кг.",
    fIce: "Ставка {rate} лей/см³ × {cc} см³ = {sum} лей", fEv: "Ставка {rate} лей/кг × {kg} кг = {sum} лей", fDisc: "С учётом скидки {pct}%.",
    luxNote: "Ступень налога на роскошь: {pct}%", age: "Возраст на момент ввоза: {age} лет (группа {band}); считается как {year} минус год выпуска.",
    h2how: "Как считается акциз при растаможке",
    how: ["Акциз на легковой автомобиль = ставка (лей за см³) × объём двигателя. Ставка зависит от типа топлива, объёма двигателя и возраста машины: чем старше автомобиль и чем больше двигатель, тем выше ставка.",
          "Возраст считается как год ввоза минус год выпуска. Автомобили до 2 лет — самая низкая ставка, с 10 лет заметно растёт.",
          "С 1 января 2027 года электромобили облагаются акцизом по массе (лей за кг), обычные гибриды платят полную ставку, а plug-in гибриды получают скидку 25%.",
          "Налог на роскошь начисляется, если таможенная стоимость автомобиля превышает 600 000 лей; ставка растёт ступенями."],
    h2note: "Что учесть", noteList: ["Автомобили старше 30 лет рассматриваются по особым правилам — подробности на странице «Растаможка».", "Ставки 2027 — по Налоговому кодексу РМ; полные таблицы по возрасту и объёму — на странице «Растаможка» и в таблице готовых сумм.", "Сумма для вашего автомобиля зависит от точных данных из техпаспорта: объёма, года и массы."],
    h2faq: "Частые вопросы",
    faq: [["Как рассчитать растаможку авто в Молдове?", "Выберите тип топлива, год выпуска и объём двигателя (для электромобиля — массу). Калькулятор покажет акциз по ставкам 2027 года и, если указана таможенная стоимость, налог на роскошь."],
          ["Как возраст автомобиля влияет на растаможку?", "Возраст считается как год ввоза минус год выпуска. Чем старше автомобиль, тем выше ставка акциза: заметный рост начинается с 10 лет."],
          ["Как растаможиваются электромобили в 2027 году?", "С 1 января 2027 года электромобили облагаются акцизом по массе автомобиля (лей за кг): ставка зависит от массы и возраста."],
          ["Есть ли скидка для гибридов?", "С 2027 года plug-in гибриды получают скидку 25% на акциз (до 2026 года — 50%), а обычные гибриды платят полную ставку."]],
    ctaH: "Нужна полная цена «под ключ»?", ctaP: "Основной калькулятор Apex Auto считает лот, сборы аукциона, доставку и растаможку до Кишинёва.", ctaB1: "Открыть калькулятор «под ключ»", ctaB2: "Таблицы акциза 2027", ctaUrl1: "/#calculator", ctaUrl2: "/customs"
  },
  ro: {
    title: "Calculator vămuire auto în Moldova 2027 — accize online | Apex Auto",
    desc: "Calculator gratuit de vămuire auto în Moldova după tarifele 2027: acciza după capacitatea motorului, vârstă și tipul de combustibil, mașini electrice după masă, hibride plug-in, taxa de lux. Rezultat în lei, euro și dolari.",
    ogTitle: "Calculator vămuire auto în Moldova 2027", ogDesc: "Acciza după capacitate, vârstă și combustibil, electrice — după masă. Gratuit, în lei, euro și dolari.",
    home: "Acasă", crumb: "Vămuire", crumbUrl: "/ro/vamuirea-auto",
    badges: ["Tarifele 2027 sunt incluse", "Cursul BNM de azi", "Gratuit, fără înregistrare"],
    s2: "Ce motor are?", s3: "Din ce an?", s4: "Motor și preț", otherYear: "Alt an", pickYear: "Alegeți anul",
    ccLab: "Capacitatea motorului", ccSub: "din certificatul tehnic", ccUnit: "cm³", freq: "Valori frecvente:", kgLab: "Masa fără încărcătură", kgSub: "din certificatul tehnic", kgUnit: "kg",
    valLab: "Valoarea în vamă", valSub: "prețul de achiziție, din factură",
    rTitle: "Vămuire după tarifele 2027", rBreak: "Din ce se compune suma", rFee: "Taxa pentru efectuarea procedurilor vamale", rAll: "TOTAL plăți vamale", rGrand: "Suma totală pentru mașină",
    rNoVal: "Indicați valoarea în vamă — adăugăm taxa pentru procedurile vamale și taxa de lux.", rFeeNote: "0,4% din valoarea în vamă, maximum 36 087 lei",
    forCars: "Pentru autoturisme", ageShort: "Vârsta la momentul importului", fuelsShort: [["gasoline", "Benzină"], ["diesel", "Diesel"], ["hybrid", "Hibrid"], ["phev", "Hibrid plug-in"], ["electric", "Electric"]],
    kicker: "Vămuire · Moldova · tarife 2027", h1: "Calculator vămuire auto în Moldova 2027",
    lead: "Calculați acciza la importul unui autoturism în Moldova după tarifele din 2027: după capacitatea motorului, vârstă și tipul de combustibil, iar pentru mașinile electrice — după masă. Gratuit și fără înregistrare.",
    fuel: "Tip de combustibil", fuels: [["gasoline", "Benzină / gaz"], ["diesel", "Diesel"], ["hybrid", "Hibrid (HEV)"], ["phev", "Hibrid plug-in (PHEV)"], ["electric", "Mașină electrică"]],
    year: "Anul fabricației", cc: "Capacitatea motorului, cm³", ccHint: "De exemplu, 1998 pentru un motor de 2.0 l", kg: "Masa fără încărcătură, kg", kgHint: "La mașinile electrice acciza se calculează după masă — indicați-o din certificatul tehnic",
    value: "Valoarea în vamă (opțional)", valueHint: "Este necesară doar pentru taxa de lux: se aplică la o valoare peste 600 000 lei", cur: [["usd", "USD"], ["eur", "EUR"], ["mdl", "MDL"]],
    rateNote: "Cursul BNM: 1 USD = {usd} lei, 1 EUR = {eur} lei",
    rExcise: "Acciza", rLux: "Taxa de lux", rTotal: "Total de plată (acciză și taxă de lux), lei",
    mdl: "lei",
    notIncl: "Rezultatul este orientativ: suma finală o stabilește Serviciul Vamal. Calculul nu include transportul, serviciile brokerului și înmatricularea mașinii.",
    errCc: "Indicați capacitatea motorului între 300 și 12 000 cm³.", errKg: "Indicați masa între 500 și 8 000 kg.",
    fIce: "Tarif {rate} lei/cm³ × {cc} cm³ = {sum} lei", fEv: "Tarif {rate} lei/kg × {kg} kg = {sum} lei", fDisc: "Cu reducerea de {pct}%.",
    luxNote: "Treapta taxei de lux: {pct}%", age: "Vârsta la momentul importului: {age} ani (grupa {band}); se calculează ca {year} minus anul fabricației.",
    h2how: "Cum se calculează acciza la vămuire",
    how: ["Acciza pentru un autoturism = tarif (lei pe cm³) × capacitatea motorului. Tariful depinde de tipul de combustibil, de capacitatea motorului și de vârsta mașinii: cu cât mașina e mai veche și motorul mai mare, cu atât tariful e mai mare.",
          "Vârsta se calculează ca anul importului minus anul fabricației. Mașinile de până la 2 ani au cel mai mic tarif, iar de la 10 ani crește vizibil.",
          "Din 1 ianuarie 2027 mașinile electrice sunt supuse accizei după masă (lei pe kg), hibridele obișnuite plătesc tariful întreg, iar hibridele plug-in primesc o reducere de 25%.",
          "Taxa de lux se aplică dacă valoarea în vamă a mașinii depășește 600 000 de lei; tariful crește pe trepte."],
    h2note: "Ce trebuie să știi", noteList: ["Mașinile mai vechi de 30 de ani se tratează după reguli speciale — detalii pe pagina „Vămuire”.", "Tarifele 2027 sunt cele din Codul Fiscal al RM; tabelele complete după vârstă și capacitate — pe pagina „Vămuire” și în tabelul sumelor gata calculate.", "Suma pentru mașina dumneavoastră depinde de datele exacte din certificatul tehnic: capacitatea, anul și masa."],
    h2faq: "Întrebări frecvente",
    faq: [["Cum calculez vămuirea unei mașini în Moldova?", "Alegeți tipul de combustibil, anul fabricației și capacitatea motorului (la o mașină electrică — masa). Calculatorul arată acciza după tarifele din 2027 și, dacă indicați valoarea în vamă, taxa de lux."],
          ["Cum influențează vârsta mașinii vămuirea?", "Vârsta se calculează ca anul importului minus anul fabricației. Cu cât mașina e mai veche, cu atât tariful accizei e mai mare: creșterea vizibilă începe de la 10 ani."],
          ["Cum se vămuiesc mașinile electrice în 2027?", "Din 1 ianuarie 2027 mașinile electrice sunt supuse accizei după masa mașinii (lei pe kg): tariful depinde de masă și de vârstă."],
          ["Există reducere pentru hibride?", "Din 2027 hibridele plug-in primesc o reducere de 25% la acciză (până în 2026 — 50%), iar hibridele obișnuite plătesc tariful întreg."]],
    ctaH: "Ai nevoie de prețul complet la cheie?", ctaP: "Calculatorul principal Apex Auto include lotul, taxele licitației, transportul și vămuirea până la Chișinău.", ctaB1: "Deschide calculatorul la cheie", ctaB2: "Tabele de accize 2027", ctaUrl1: "/ro#calculator", ctaUrl2: "/ro/vamuirea-auto"
  },
  en: {
    title: "Moldova Car Customs Calculator 2027 — Excise Online | Apex Auto",
    desc: "Free car customs clearance calculator for Moldova using 2027 rates: excise by engine size, age and fuel type, electric cars by weight, plug-in hybrids, luxury tax. The result in lei, euro and dollars.",
    ogTitle: "Moldova car customs calculator 2027", ogDesc: "Excise by engine size, age and fuel, electric cars by weight. Free, in lei, euro and dollars.",
    home: "Home", crumb: "Customs clearance", crumbUrl: "/en/customs-clearance-moldova",
    badges: ["2027 rates included", "Today’s NBM rate", "Free, no registration"],
    s2: "Which engine?", s3: "Which year?", s4: "Engine and price", otherYear: "Other year", pickYear: "Pick a year",
    ccLab: "Engine size", ccSub: "from the registration certificate", ccUnit: "cm³", freq: "Common values:", kgLab: "Unladen weight", kgSub: "from the registration certificate", kgUnit: "kg",
    valLab: "Customs value", valSub: "purchase price, from the invoice",
    rTitle: "Customs clearance at 2027 rates", rBreak: "What the amount consists of", rFee: "Customs procedures fee", rAll: "TOTAL customs payments", rGrand: "Total amount for the car",
    rNoVal: "Enter the customs value — we will add the customs procedures fee and the luxury tax.", rFeeNote: "0.4% of the customs value, up to 36,087 lei",
    forCars: "For passenger cars", ageShort: "Age at import", fuelsShort: [["gasoline", "Petrol"], ["diesel", "Diesel"], ["hybrid", "Hybrid"], ["phev", "Plug-in hybrid"], ["electric", "Electric"]],
    kicker: "Customs · Moldova · 2027 rates", h1: "Moldova car customs calculator 2027",
    lead: "Calculate the excise on importing a passenger car into Moldova at 2027 rates: by engine size, age and fuel type, and by weight for electric cars. Free, no registration.",
    fuel: "Fuel type", fuels: [["gasoline", "Petrol / gas"], ["diesel", "Diesel"], ["hybrid", "Hybrid (HEV)"], ["phev", "Plug-in hybrid (PHEV)"], ["electric", "Electric car"]],
    year: "Year of manufacture", cc: "Engine size, cm³", ccHint: "For example 1998 for a 2.0 l engine", kg: "Unladen weight, kg", kgHint: "Excise on electric cars is calculated by weight — take it from the registration certificate",
    value: "Customs value (optional)", valueHint: "Needed only for the luxury tax, which applies when the value is above 600,000 lei", cur: [["usd", "USD"], ["eur", "EUR"], ["mdl", "MDL"]],
    rateNote: "NBM rate: 1 USD = {usd} lei, 1 EUR = {eur} lei",
    rExcise: "Excise", rLux: "Luxury tax", rTotal: "Total payable (excise and luxury tax), lei",
    mdl: "lei",
    notIncl: "The result is indicative: the final amount is set by the Customs Service. It does not include delivery, broker services and the car’s registration.",
    errCc: "Enter an engine size from 300 to 12,000 cm³.", errKg: "Enter a weight from 500 to 8,000 kg.",
    fIce: "Rate {rate} lei/cm³ × {cc} cm³ = {sum} lei", fEv: "Rate {rate} lei/kg × {kg} kg = {sum} lei", fDisc: "With a {pct}% discount.",
    luxNote: "Luxury tax step: {pct}%", age: "Age at import: {age} years (group {band}); calculated as {year} minus the year of manufacture.",
    h2how: "How excise is calculated at customs",
    how: ["Excise on a passenger car = rate (lei per cm³) × engine size. The rate depends on the fuel type, engine size and the age of the car: the older the car and the bigger the engine, the higher the rate.",
          "Age is the year of import minus the year of manufacture. Cars up to 2 years old have the lowest rate, and from 10 years it rises noticeably.",
          "From 1 January 2027 electric cars are subject to excise by weight (lei per kg), ordinary hybrids pay the full rate and plug-in hybrids get a 25% discount.",
          "Luxury tax applies if the customs value of the car exceeds 600,000 lei; the rate rises in steps."],
    h2note: "Good to know", noteList: ["Cars older than 30 years follow special rules — see the Customs page for details.", "The 2027 rates follow the Moldovan Tax Code; the full tables by age and engine size are on the Customs page and in the ready-sums table.", "The amount for your car depends on exact data from the registration certificate: engine size, year and weight."],
    h2faq: "FAQ",
    faq: [["How do I calculate customs clearance for a car in Moldova?", "Choose the fuel type, year of manufacture and engine size (weight for an electric car). The calculator shows the excise at 2027 rates and, if you enter the customs value, the luxury tax."],
          ["How does the car’s age affect customs clearance?", "Age is the year of import minus the year of manufacture. The older the car, the higher the excise rate: the noticeable rise starts at 10 years."],
          ["How are electric cars cleared in 2027?", "From 1 January 2027 electric cars are subject to excise by the car’s weight (lei per kg): the rate depends on weight and age."],
          ["Is there a discount for hybrids?", "From 2027 plug-in hybrids get a 25% excise discount (50% until 2026), while ordinary hybrids pay the full rate."]],
    ctaH: "Need the full turnkey price?", ctaP: "The main Apex Auto calculator covers the lot, auction fees, delivery and customs to Chișinău.", ctaB1: "Open the turnkey calculator", ctaB2: "2027 excise tables", ctaUrl1: "/en#calculator", ctaUrl2: "/en/customs-clearance-moldova"
  }
};

const CSS = `<style>
  .ccWrapV1{max-width:760px;margin:0 auto;padding:0 16px 48px}
  .ccBreadV1{font-size:13px;color:var(--muted,#6b7280);margin:14px 0 6px}.ccBreadV1 a{color:inherit}
  .ccBadgesV1{list-style:none;margin:14px 0 18px;padding:0;display:flex;flex-wrap:wrap;gap:8px 18px}
  .ccBadgesV1 li{font-size:14px;font-weight:600;display:flex;align-items:center;gap:6px}
  .ccBadgesV1 li::before{content:"✓";display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:#e6f6ec;color:#177a43;font-size:12px}
  .ccWizV1{background:var(--surface,#fff);border:1px solid var(--line,#e4e8ee);border-radius:22px;padding:22px;box-shadow:0 10px 30px rgba(20,24,31,.06)}
  .ccForV1{margin:0 0 6px;font-size:12.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#6b7280)}
  .ccStepV1{padding:14px 0;border-top:1px solid var(--line,#eef0f4)}.ccStepV1:first-of-type{border-top:0}
  .ccStepV1 h2{display:flex;align-items:center;gap:10px;margin:0 0 12px;font-size:19px}
  .ccStepV1 h2 i{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:#ed0012;color:#fff;font:700 14px/1 inherit;font-style:normal}
  .ccTilesV1{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}
  .ccTilesV1 button,.ccChipsV1 button,.ccFreqV1 button,.ccSegV1 button{font:inherit;cursor:pointer;border:1px solid var(--line,#d5dae2);background:#fff;color:var(--ink,#14181f)}
  .ccTilesV1 button{min-height:62px;border-radius:14px;font-size:16px;font-weight:700}
  .ccChipsV1{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}.ccChipsV1 button{min-height:42px;padding:0 15px;border-radius:999px;font-weight:700}
  .ccTilesV1 button[aria-pressed=true],.ccChipsV1 button[aria-pressed=true],.ccSegV1 button[aria-pressed=true]{background:#ed0012;border-color:#ed0012;color:#fff}
  #ccYearMore{min-height:42px;padding:0 12px;border:1px solid var(--line,#d5dae2);border-radius:999px;background:#fff;font:inherit;font-weight:700}
  .ccStepV1 label{display:block;font-size:15px;font-weight:700;margin:0 0 6px}.ccStepV1 label small{font-weight:400;color:var(--muted,#6b7280)}
  .ccValLab{margin-top:18px!important}
  .ccInpV1{position:relative}.ccInpV1 input,.ccValRowV1 input{width:100%;box-sizing:border-box;min-height:52px;padding:0 54px 0 14px;border:1px solid var(--line,#d5dae2);border-radius:14px;background:#fff;font:inherit;font-size:18px;color:var(--ink,#14181f)}
  .ccInpV1 span{position:absolute;right:14px;top:50%;transform:translateY(-50%);color:var(--muted,#6b7280);font-weight:700}
  .ccFreqV1{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px;font-size:13px;color:var(--muted,#6b7280)}
  .ccFreqV1 button{min-height:34px;padding:0 12px;border-radius:999px;font-size:13px;font-weight:600}
  .ccValRowV1{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px}.ccValRowV1 input{padding-right:14px}
  .ccSegV1{display:flex;background:#eef0f4;border-radius:14px;padding:4px;gap:2px}
  .ccSegV1 button{border:0;background:transparent;border-radius:10px;padding:0 12px;min-height:44px;font-weight:700}
  .ccSegV1 button[aria-pressed=true]{background:#fff;color:#14181f;box-shadow:0 1px 4px rgba(20,24,31,.12)}
  .ccResV1{margin-top:16px;border-top:2px solid var(--line,#eef0f4);padding-top:18px}
  .ccResV1 h2{margin:0 0 10px;font-size:19px}.ccResV1 h3{margin:16px 0 4px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#6b7280)}
  .ccBigV1{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 14px;padding:16px;border-radius:16px;background:#14181f;color:#fff}
  .ccBigV1 strong{font-size:clamp(26px,6vw,34px);letter-spacing:-.02em}.ccBigV1 strong span{font-size:inherit;color:inherit}.ccBigV1>span{font-size:14px;color:#cfd5de}
  .ccLineV1{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line,#eef0f4);font-size:15px}
  .ccLineV1 small{display:block;font-size:12px;color:var(--muted,#6b7280);font-weight:400}.ccLineV1 b{white-space:nowrap}
  .ccSumV1{font-weight:800;border-bottom:0;background:#f6f7f9;border-radius:10px;padding:12px;margin-top:6px}
  .ccSubV1{font-size:12.5px;color:var(--muted,#6b7280);margin:4px 0;line-height:1.5}
  .ccErrV1{color:#c62828;font-size:13px;min-height:18px;margin:8px 0 0}
  .ccNoteV1{font-size:12.5px;color:var(--muted,#6b7280);margin:10px 0 0;line-height:1.5}
  .ccWrapV1 h2.ccH2{font-size:clamp(20px,2.6vw,26px);margin:32px 0 10px}
  .ccWrapV1 p,.ccWrapV1 li{line-height:1.65;font-size:15.5px}
  .ccFaqV1 details{border:1px solid var(--line,#e4e8ee);border-radius:12px;background:#fff;margin:8px 0;padding:0 14px}
  .ccFaqV1 summary{cursor:pointer;font-weight:700;padding:13px 0;list-style:none}.ccFaqV1 p{margin:0 0 13px}
  @media(max-width:640px){
    .ccWrapV1{padding:0 12px 40px}
    .ccWizV1{padding:16px 14px;border-radius:18px}
    .ccStepV1{padding:12px 0}
    .ccStepV1 h2{font-size:17px;margin-bottom:10px}
    .ccTilesV1{grid-template-columns:repeat(2,1fr);gap:8px}
    .ccTilesV1 button{min-height:54px;font-size:15px;padding:0 8px}
    .ccTilesV1 button:last-child:nth-child(odd){grid-column:1/-1}
    .ccChipsV1{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
    .ccChipsV1 button{min-height:44px;padding:0;font-size:15px}
    #ccYearMore{width:100%;min-height:46px;font-size:15px}
    .ccStepV1 label{font-size:15px}.ccStepV1 label small{display:block;margin-top:2px;font-size:12.5px}
    .ccInpV1 input,.ccValRowV1 input{min-height:50px;font-size:17px}
    .ccFreqV1{gap:6px}.ccFreqV1>span{flex:0 0 100%;font-size:12.5px}
    .ccFreqV1 button{min-height:34px;padding:0 11px;font-size:13px}
    .ccValLab{margin-top:14px!important}
    .ccValRowV1{grid-template-columns:1fr;gap:8px}
    .ccSegV1{width:100%}.ccSegV1 button{flex:1;min-height:42px;padding:0 6px;font-size:14px}
    .ccErrV1{margin:4px 0 0;min-height:0}
    .ccResV1{margin-top:12px;padding-top:14px}
    .ccBigV1{padding:14px}.ccBigV1 strong{font-size:28px}
    .ccLineV1{font-size:14.5px;padding:9px 0}
    .ccSumV1{padding:11px}
    .ccSubV1{font-size:12.5px}
  }
  .ccCtaV1{margin:28px 0 0;padding:20px;border-radius:18px;background:#14181f;color:#fff}
  .ccCtaV1 h2{margin:0 0 6px;font-size:20px;color:#fff}.ccCtaV1 p{margin:0 0 14px;color:#cfd5de}
  .ccCtaV1 a{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;margin:0 8px 8px 0;border-radius:12px;font-weight:700;text-decoration:none;background:#ed0012;color:#fff}
  .ccCtaV1 a.ghost{background:#fff;color:#14181f}
</style>`;

function main(l) {
  const t = S[l];
  const prefix = l === "ru" ? "" : "/" + l;
  const faq = t.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("");
  return `<main class="guideMain">
    <div class="ccWrapV1">
      <nav class="ccBreadV1" aria-label="Breadcrumb"><a href="${l === "ru" ? "/" : prefix}">${esc(t.home)}</a> → <a href="${t.crumbUrl}">${esc(t.crumb)}</a> → <span>${esc(t.h1)}</span></nav>
      <span class="guideKicker">${esc(t.kicker)}</span>
      <h1>${esc(t.h1)}</h1>
      <p class="guideLead">${esc(t.lead)}</p>
      <ul class="ccBadgesV1">${t.badges.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
      <section class="ccWizV1" id="ccWiz" aria-label="${attr(t.h1)}">
        <p class="ccForV1">${esc(t.forCars)}</p>
        <div class="ccStepV1" id="ccS2"><h2><i>1</i>${esc(t.s2)}</h2>
          <div class="ccTilesV1" id="ccFuels">${t.fuelsShort.map(([v, n]) => `<button type="button" data-fuel="${v}" aria-pressed="false">${esc(n)}</button>`).join("")}</div></div>
        <div class="ccStepV1" id="ccS3" hidden><h2><i>2</i>${esc(t.s3)}</h2>
          <div class="ccChipsV1" id="ccYears"></div>
          <select id="ccYearMore" aria-label="${attr(t.otherYear)}"><option value="">${esc(t.otherYear)}</option></select>
          <p class="ccSubV1" id="ccAgeNow"></p></div>
        <div class="ccStepV1" id="ccS4" hidden><h2><i>3</i>${esc(t.s4)}</h2>
          <div id="ccCcRow"><label for="ccCc">${esc(t.ccLab)} <small>· ${esc(t.ccSub)}</small></label>
            <div class="ccInpV1"><input id="ccCc" inputmode="numeric" autocomplete="off" placeholder="0"><span>${esc(t.ccUnit)}</span></div>
            <div class="ccFreqV1"><span>${esc(t.freq)}</span>${[1000, 1400, 1600, 2000, 3000].map(v => `<button type="button" data-cc="${v}">${v === 1000 ? "1 000" : v === 1400 ? "1 400" : v === 1600 ? "1 600" : v === 2000 ? "2 000" : "3 000"} ${esc(t.ccUnit)}</button>`).join("")}</div></div>
          <div id="ccKgRow" hidden><label for="ccKg">${esc(t.kgLab)} <small>· ${esc(t.kgSub)}</small></label>
            <div class="ccInpV1"><input id="ccKg" inputmode="numeric" autocomplete="off" placeholder="0"><span>${esc(t.kgUnit)}</span></div>
            <div class="ccFreqV1"><span>${esc(t.freq)}</span>${[1500, 1800, 2000, 2500].map(v => `<button type="button" data-kg="${v}">${v === 1500 ? "1 500" : v === 1800 ? "1 800" : v === 2000 ? "2 000" : "2 500"} ${esc(t.kgUnit)}</button>`).join("")}</div></div>
          <label for="ccValue" class="ccValLab">${esc(t.valLab)} <small>· ${esc(t.valSub)}</small></label>
          <div class="ccValRowV1"><input id="ccValue" inputmode="decimal" autocomplete="off" placeholder="0">
            <div class="ccSegV1" id="ccCurSeg" role="group">${t.cur.map(([v, n], i) => `<button type="button" data-cur="${v}" aria-pressed="${i === 1 ? "true" : "false"}">${n === "USD" ? "$ USD" : n === "EUR" ? "€ EUR" : n}</button>`).join("")}</div></div>
          <p class="ccErrV1" id="ccErr" role="alert"></p></div>
        <div class="ccResV1" id="ccOut" aria-live="polite" hidden>
          <h2>${esc(t.rTitle)}</h2>
          <div class="ccBigV1"><strong><span id="ccTotal">0</span> ${esc(t.mdl)}</strong><span id="ccTotalAlt"></span></div>
          <h3>${esc(t.rBreak)}</h3>
          <div class="ccLineV1"><span>${esc(t.rExcise)}</span><b><span id="ccExcise">0</span> ${esc(t.mdl)}</b></div>
          <p class="ccSubV1" id="ccFormula"></p>
          <div class="ccLineV1" id="ccFeeRow"><span>${esc(t.rFee)}<small>${esc(t.rFeeNote)}</small></span><b><span id="ccFee">0</span> ${esc(t.mdl)}</b></div>
          <div class="ccLineV1" id="ccLuxRow" hidden><span>${esc(t.rLux)}<small id="ccLuxNote"></small></span><b><span id="ccLux">0</span> ${esc(t.mdl)}</b></div>
          <div class="ccLineV1 ccSumV1"><span>${esc(t.rAll)}</span><b><span id="ccAll">0</span> ${esc(t.mdl)}</b></div>
          <div class="ccLineV1" id="ccGrandRow" hidden><span>${esc(t.rGrand)}</span><b id="ccGrand"></b></div>
          <p class="ccSubV1" id="ccNoVal">${esc(t.rNoVal)}</p>
          <p class="ccSubV1" id="ccAge"></p>
          <p class="ccSubV1" id="ccRate"></p>
          <p class="ccNoteV1">${esc(t.notIncl)}</p>
        </div>
      </section>
      <h2 class="ccH2">${esc(t.h2how)}</h2>
      ${t.how.map(p => `<p>${esc(p)}</p>`).join("")}
      <h2 class="ccH2">${esc(t.h2note)}</h2>
      <ul>${t.noteList.map(p => `<li>${esc(p)}</li>`).join("")}</ul>
      <p><a href="${t.ctaUrl2}">${esc(t.ctaB2)} →</a> · <a href="${l === "ru" ? "/customs-table" : "/customs-table?lang=" + l}">${l === "ru" ? "Таблица: сколько стоит растаможка" : l === "ro" ? "Tabel: cât costă vămuirea" : "Table: how much customs costs"} →</a></p>
      <h2 class="ccH2">${esc(t.h2faq)}</h2>
      <div class="ccFaqV1">${faq}</div>
      <div class="ccCtaV1"><h2>${esc(t.ctaH)}</h2><p>${esc(t.ctaP)}</p><a href="${t.ctaUrl1}">${esc(t.ctaB1)}</a><a class="ghost" href="https://t.me/fedukusa" target="_blank" rel="noopener">Telegram</a></div>
    </div>
  </main>`;
}

function build(l) {
  const t = S[l];
  const [shellFile, shellUrl] = SHELL[l];
  let h = rd(shellFile);
  const url = SITE + URLS[l];
  const img = `${SITE}/assets/og/${OG[l]}?v=4`;
  h = h.replace(/<title>[^<]*<\/title>/, `<title>${esc(t.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${attr(t.desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${attr(t.ogTitle)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${attr(t.ogDesc)}">`)
    .replace(/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${attr(t.ogTitle)}">`)
    .replace(/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${attr(t.ogDesc)}">`)
    .replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${img}">`)
    .replace(/<meta name="twitter:image" content="[^"]*">/, `<meta name="twitter:image" content="${img}">`)
    .replace('<meta property="og:type" content="article">', '<meta property="og:type" content="website">')
    .replace(/\s*<meta property="article:[^>]*>/g, "");
  // адреса: canonical, hreflang, og:url, переключатель языка — с адресов оболочки на адреса калькулятора
  for (const k of ["ru", "ro", "en"]) h = h.split(SHELL[k][1]).join(URLS[k]);
  // тело
  h = h.replace(/<main[\s\S]*?<\/main>/, () => main(l));
  // разметка: WebApplication + FAQPage + BreadcrumbList (вместо Article/FAQ/Breadcrumb оболочки)
  const ld = [
    {"@context": "https://schema.org", "@type": "WebApplication", name: t.h1, url, description: t.desc, applicationCategory: "FinanceApplication", operatingSystem: "Any", inLanguage: l, offers: {"@type": "Offer", price: "0", priceCurrency: "MDL"}, provider: {"@type": "Organization", name: "Apex Auto", url: SITE}},
    {"@context": "https://schema.org", "@type": "FAQPage", inLanguage: l, mainEntity: t.faq.map(([q, a]) => ({"@type": "Question", name: q, acceptedAnswer: {"@type": "Answer", text: a}}))},
    {"@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{"@type": "ListItem", position: 1, name: t.home, item: SITE + (l === "ru" ? "/" : "/" + l)}, {"@type": "ListItem", position: 2, name: t.crumb, item: SITE + t.crumbUrl}, {"@type": "ListItem", position: 3, name: t.h1, item: url}]}
  ].map(o => `<script type="application/ld+json">\n${JSON.stringify(o)}\n</script>\n`).join("");
  h = h.replace(/(?:<script type="application\/ld\+json">[\s\S]*?<\/script>\s*)+/, ld);
  // стили и скрипты
  h = h.replace("</head>", CSS + "\n</head>");
  // ⚠️ CSP сайта запрещает inline-скрипты (script-src 'self' + хеши): строки интерфейса лежат в customs-calc.js, здесь — только подключение файлов
  h = h.replace('<script src="/analytics.js', `<script src="/calc-core.js?v=core-v37"></script>\n<script src="/customs-calc.js?v=cc-v4" defer></script>\n<script src="/analytics.js`);
  wr(FILES[l], h);
  console.log("создано", FILES[l]);
}
for (const l of ["ru", "ro", "en"]) build(l);

// vercel.json (rewrites) + sitemap
{
  let s = rd("vercel.json");
  const lines = [];
  for (const l of ["ru", "ro", "en"]) {
    const rule = `    { "source": "${URLS[l]}", "destination": "/${FILES[l]}" },`;
    if (!s.includes(`"source": "${URLS[l]}", "destination"`)) lines.push(rule);
  }
  if (lines.length) s = s.replace('    { "source": "/damages", "destination": "/damages.html" },\n', m => m + lines.join("\n") + "\n");
  if (!s.includes("|kalkulyator-rastamozhki")) s = s.replace(/(\|cabinet\|airbag[^)]*)\)\.html/, "$1|kalkulyator-rastamozhki).html");
  JSON.parse(s); wr("vercel.json", s);
  let sm = rd("sitemap.xml");
  for (const l of ["ru", "ro", "en"]) {
    const loc = SITE + URLS[l];
    if (!sm.includes(`<loc>${loc}</loc>`)) sm = sm.replace("</urlset>", `  <url><loc>${loc}</loc><lastmod>2026-12-29</lastmod><changefreq>monthly</changefreq><priority>0.9</priority></url>\n</urlset>`);
  }
  wr("sitemap.xml", sm);
}
