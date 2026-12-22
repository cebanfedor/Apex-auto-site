// Справочники для SEO-хабов /makes, /states, /damage (23.12.2026, Федор: «сделай 5 — SEO-хабы по маркам, повреждениям и штатам»).
// Цифры страниц берутся из таблицы hub_stats (supabase/migrations/20261223_hub_stats.sql); здесь — только имена, slug'и и текст.
const GM = require("./gen-models");
const {slugify} = require("./model-index");
const {LOCATIONS} = require("../locations");

// ---- Марки: id → имя из справочника поколений (48 марок)
const MAKES = [];
{
  const seen = new Set();
  for(const e of Object.values(GM)){
    const [id, name] = e;
    if(seen.has(id)) continue;
    seen.add(id);
    MAKES.push({id, name, slug:slugify(name)});
  }
  MAKES.sort((a, b) => a.name.localeCompare(b.name));
}
const MAKE_BY_SLUG = new Map(MAKES.map(m => [m.slug, m]));
const MAKE_BY_ID = new Map(MAKES.map(m => [m.id, m]));

// ---- Штаты США: код → названия
const STATE_NAMES = {
  al:["Alabama", "Алабама", "Alabama"], ak:["Alaska", "Аляска", "Alaska"], az:["Arizona", "Аризона", "Arizona"], ar:["Arkansas", "Арканзас", "Arkansas"],
  ca:["California", "Калифорния", "California"], co:["Colorado", "Колорадо", "Colorado"], ct:["Connecticut", "Коннектикут", "Connecticut"], de:["Delaware", "Делавэр", "Delaware"],
  fl:["Florida", "Флорида", "Florida"], ga:["Georgia", "Джорджия", "Georgia"], hi:["Hawaii", "Гавайи", "Hawaii"], id:["Idaho", "Айдахо", "Idaho"],
  il:["Illinois", "Иллинойс", "Illinois"], in:["Indiana", "Индиана", "Indiana"], ia:["Iowa", "Айова", "Iowa"], ks:["Kansas", "Канзас", "Kansas"],
  ky:["Kentucky", "Кентукки", "Kentucky"], la:["Louisiana", "Луизиана", "Louisiana"], me:["Maine", "Мэн", "Maine"], md:["Maryland", "Мэриленд", "Maryland"],
  ma:["Massachusetts", "Массачусетс", "Massachusetts"], mi:["Michigan", "Мичиган", "Michigan"], mn:["Minnesota", "Миннесота", "Minnesota"], ms:["Mississippi", "Миссисипи", "Mississippi"],
  mo:["Missouri", "Миссури", "Missouri"], mt:["Montana", "Монтана", "Montana"], ne:["Nebraska", "Небраска", "Nebraska"], nv:["Nevada", "Невада", "Nevada"],
  nh:["New Hampshire", "Нью-Гэмпшир", "New Hampshire"], nj:["New Jersey", "Нью-Джерси", "New Jersey"], nm:["New Mexico", "Нью-Мексико", "New Mexico"], ny:["New York", "Нью-Йорк", "New York"],
  nc:["North Carolina", "Северная Каролина", "Carolina de Nord"], nd:["North Dakota", "Северная Дакота", "Dakota de Nord"], oh:["Ohio", "Огайо", "Ohio"], ok:["Oklahoma", "Оклахома", "Oklahoma"],
  or:["Oregon", "Орегон", "Oregon"], pa:["Pennsylvania", "Пенсильвания", "Pennsylvania"], ri:["Rhode Island", "Род-Айленд", "Rhode Island"], sc:["South Carolina", "Южная Каролина", "Carolina de Sud"],
  sd:["South Dakota", "Южная Дакота", "Dakota de Sud"], tn:["Tennessee", "Теннесси", "Tennessee"], tx:["Texas", "Техас", "Texas"], ut:["Utah", "Юта", "Utah"],
  vt:["Vermont", "Вермонт", "Vermont"], va:["Virginia", "Виргиния", "Virginia"], wa:["Washington", "Вашингтон", "Washington"], wv:["West Virginia", "Западная Виргиния", "Virginia de Vest"],
  wi:["Wisconsin", "Висконсин", "Wisconsin"], wy:["Wyoming", "Вайоминг", "Wyoming"]
};
// name[0]=EN, [1]=RU, [2]=RO
const stateName = (code, lang) => { const n = STATE_NAMES[code]; return n ? (lang === "ru" ? n[1] : lang === "ro" ? n[2] : n[0]) : code.toUpperCase(); };
const STATE_SLUGS = new Map(Object.entries(STATE_NAMES).map(([code, n]) => [slugify(n[0]), code]));

// площадки по штату (из locations.js — те же данные, что считает калькулятор)
function yardsOf(code){
  const up = code.toUpperCase();
  // только Copart и IAAI (в locations.js есть ещё Adesa, Manheim и др. — на страницах «Copart и IAAI» они не нужны)
  return LOCATIONS.filter(l => String(l.state || "").toUpperCase() === up && /^(copart|iaai)$/i.test(String(l.auction || "")));
}

// ---- Повреждения: slug → группа каталога (label для ?damage=) + названия + пояснения
// Тексты — общие сведения, без обещаний по конкретным лотам; вердикт по лоту — всегда по фото и осмотру (см. /damages).
const DAMAGES = [
  {slug:"front", label:"Front End", name:["Front end damage", "Повреждение передней части", "Daune la partea din față"],
    what:["Удар в переднюю часть: бампер, капот, фары, радиатор, крылья, иногда подушки безопасности и силовые элементы.", "Lovitură în partea din față: bară, capotă, faruri, radiator, aripi, uneori airbag-uri și elemente de structură.", "Impact to the front: bumper, hood, headlights, radiator, fenders, sometimes airbags and structural members."],
    check:["Проверяйте лонжероны и телевизор (рамку радиатора), сработавшие подушки, утечки охлаждающей жидкости. Чем больше деталей кузова вокруг удара, тем дороже ремонт.", "Verificați longeroanele și panoul frontal, airbag-urile declanșate, scurgerile de lichid de răcire. Cu cât sunt mai multe piese afectate, cu atât reparația costă mai mult.", "Check the frame rails and radiator support, deployed airbags and coolant leaks. The more body parts around the impact, the costlier the repair."]},
  {slug:"rear", label:"Rear End", name:["Rear end damage", "Повреждение задней части", "Daune la partea din spate"],
    what:["Удар сзади: бампер, крышка багажника, задние фонари, панель кузова, иногда пол багажника.", "Lovitură în spate: bară, portbagaj, stopuri, panou caroserie, uneori podeaua portbagajului.", "Rear impact: bumper, trunk lid, tail lights, quarter panel, sometimes the trunk floor."],
    check:["Смотрите заднюю панель кузова и пол багажника: замена панели — самая дорогая часть ремонта. Двигатель и коробка обычно целы.", "Priviți panoul lateral spate și podeaua portbagajului: înlocuirea panoului este cea mai scumpă parte. Motorul și cutia sunt de obicei intacte.", "Look at the rear quarter panel and trunk floor: panel replacement is the costliest part. Engine and gearbox are usually intact."]},
  {slug:"side", label:"Side", name:["Side damage", "Боковое повреждение", "Daune laterale"],
    what:["Удар в бок: двери, пороги, стойки, боковые подушки и шторки, иногда подвеска и колёсные диски.", "Lovitură laterală: uși, praguri, stâlpi, airbag-uri laterale și cortină, uneori suspensia și jantele.", "Side impact: doors, sills, pillars, side and curtain airbags, sometimes suspension and wheels."],
    check:["Боковые удары опаснее по геометрии: проверяйте стойки и пороги и сработавшие шторки. После ремонта обязательна проверка геометрии кузова.", "Loviturile laterale afectează mai des geometria: verificați stâlpii, pragurile și airbag-urile cortină. După reparație este necesară verificarea geometriei.", "Side hits tend to affect body geometry: check the pillars, sills and curtain airbags. Body geometry must be verified after repair."]},
  {slug:"hail", label:"Hail / Storm", name:["Hail damage", "Град", "Grindină"],
    what:["Множество вмятин на крыше, капоте и багажнике от града. Механика, как правило, не затронута.", "Multiple îndoituri pe plafon, capotă și portbagaj cauzate de grindină. Mecanica nu este, de regulă, afectată.", "Many dents on the roof, hood and trunk from hail. Mechanical parts are normally unaffected."],
    check:["Часто это самый «косметический» вид повреждений: ремонт — выпрямление вмятин без покраски (PDR) или перекраска панелей. Проверьте стёкла и оптику: град их тоже бьёт.", "Este adesea cea mai „cosmetică” daună: reparația se face prin îndreptare fără vopsire (PDR) sau revopsirea panourilor. Verificați parbrizul și farurile.", "Often the most cosmetic type of damage: repair is paintless dent removal (PDR) or repainting panels. Check glass and lights too."]},
  {slug:"minor", label:"Minor / Normal Wear", name:["Minor dents and normal wear", "Мелкие вмятины и обычный износ", "Mici îndoituri și uzură normală"],
    what:["Царапины, небольшие вмятины и износ без серьёзных ударов. Лот попал на аукцион, например, из страховой или лизинга.", "Zgârieturi, mici îndoituri și uzură fără lovituri serioase. Lotul provine, de exemplu, de la o asigurare sau leasing.", "Scratches, small dents and wear without a serious impact. The lot may come from an insurer or a lease return."],
    check:["Это самые «чистые» лоты, но и цены на них выше. Смотрите историю по VIN и документы: причина продажи может быть не в кузове.", "Sunt cele mai „curate” loturi, dar și prețurile sunt mai mari. Verificați istoricul după VIN și actele: motivul vânzării poate fi altul.", "These are the cleanest lots, but prices are higher too. Check the VIN history and title: the reason for sale may not be the body."]},
  {slug:"mechanical", label:"Mechanical / Electrical", name:["Mechanical damage", "Механические повреждения", "Daune mecanice"],
    what:["Неисправности двигателя, коробки, подвески, рулевого управления или электрики — кузов может быть целым.", "Defecțiuni la motor, cutie, suspensie, direcție sau electrică — caroseria poate fi intactă.", "Engine, transmission, suspension, steering or electrical faults — the body may be intact."],
    check:["Главный риск — стоимость агрегата. Без осмотра на площадке оценить ремонт нельзя; смотрите, заводится ли машина (статус «Run & Drive» и видео запуска).", "Riscul principal este costul agregatului. Fără inspecție nu se poate estima reparația; verificați dacă mașina pornește (Run & Drive).", "The main risk is the cost of the unit. Repair cannot be estimated without inspection; check whether the car starts (Run & Drive status)."]},
  {slug:"rollover", label:"Rollover", name:["Rollover damage", "Переворот", "Răsturnare"],
    what:["Автомобиль переворачивался: деформация крыши, стоек, стёкол и боковых панелей.", "Mașina s-a răsturnat: deformarea plafonului, stâlpilor, geamurilor și panourilor laterale.", "The car rolled over: deformed roof, pillars, glass and side panels."],
    check:["Переворот почти всегда затрагивает стойки и крышу — это сложный и дорогой ремонт, а геометрию кузова нужно проверять на стапеле.", "Răsturnarea afectează aproape întotdeauna stâlpii și plafonul — reparație dificilă și scumpă; geometria se verifică pe bancul de îndreptat.", "A rollover almost always affects pillars and roof — a complex, expensive repair; body geometry must be checked on a frame machine."]},
  {slug:"undercarriage", label:"Undercarriage", name:["Undercarriage damage", "Повреждение днища", "Daune la șasiu"],
    what:["Повреждены днище, подрамник, подвеска, поддон двигателя или выхлопная система.", "Sunt afectate podeaua, subansamblul, suspensia, baia de ulei sau sistemul de evacuare.", "Damage to the underbody, subframe, suspension, oil pan or exhaust system."],
    check:["По фото днище почти не видно — это один из самых «слепых» типов повреждений. Закладывайте запас на подвеску и геометрию.", "Din fotografii șasiul se vede puțin — este unul dintre cele mai „oarbe” tipuri de daune. Prevedeți rezervă pentru suspensie și geometrie.", "The underbody is barely visible in photos — one of the most “blind” damage types. Budget extra for suspension and alignment."]},
  {slug:"frame", label:"Frame / Structural", name:["Frame and structural damage", "Повреждение рамы и силовой структуры", "Daune la cadru și structură"],
    what:["Деформация рамы, лонжеронов или силовой структуры кузова.", "Deformarea cadrului, longeroanelor sau structurii caroseriei.", "Deformed frame, rails or the car's structure."],
    check:["Самый серьёзный класс повреждений: ремонт возможен только на стапеле, а цену и срок трудно прогнозировать. Берите такие лоты только с запасом по бюджету.", "Cea mai gravă clasă de daune: reparația se face doar pe banc, iar costul și durata sunt greu de prevăzut. Alegeți astfel de loturi doar cu rezervă de buget.", "The most serious class: repair is possible only on a frame machine, and cost and time are hard to predict. Bid only with a budget buffer."]},
  {slug:"roof", label:"Roof / Top", name:["Roof damage", "Повреждение крыши", "Daune la plafon"],
    what:["Вмятины, деформация или повреждение крыши — от упавшего предмета, переворота или града.", "Îndoituri, deformare sau deteriorarea plafonului — de la un obiect căzut, răsturnare sau grindină.", "Dents, deformation or damage to the roof — from a falling object, rollover or hail."],
    check:["Замена крыши — трудоёмкая работа со стёклами и обшивкой. Уточните, сработали ли шторки безопасности.", "Înlocuirea plafonului este o lucrare laborioasă cu geamuri și tapițerie. Verificați dacă s-au declanșat airbag-urile cortină.", "Replacing a roof is labor-intensive with glass and headliner. Check whether the curtain airbags went off."]},
  {slug:"vandalism", label:"Vandalism / Theft", name:["Vandalism and theft damage", "Вандализм и угон", "Vandalism și furt"],
    what:["Разбитые стёкла, поцарапанный кузов, отсутствующие детали или следы вскрытия.", "Geamuri sparte, caroserie zgâriată, piese lipsă sau urme de efracție.", "Broken glass, scratched body, missing parts or signs of break-in."],
    check:["Важно, что именно украдено или испорчено: электроника и салон дороже кузова. Проверьте, не вывезли ли блоки и ключи.", "Contează ce anume a fost furat sau deteriorat: electronica și interiorul costă mai mult decât caroseria. Verificați unitățile și cheile.", "What exactly was stolen or damaged matters: electronics and interior cost more than bodywork. Check the control units and keys."]},
  {slug:"allover", label:"All Over", name:["All-over damage", "Повреждения по всему кузову", "Daune pe toată caroseria"],
    what:["Множественные повреждения разных частей машины сразу.", "Daune multiple pe mai multe părți ale mașinii simultan.", "Multiple damage across several parts of the car at once."],
    check:["Ремонт обычно экономически оправдан только для дорогих моделей. Считайте сумму ремонта до ставки, а не после.", "Reparația este de obicei justificată economic doar pentru modele scumpe. Calculați costul reparației înainte de licitație.", "Repair usually makes sense only for expensive models. Estimate repair cost before bidding, not after."]},
  {slug:"stripped", label:"Stripped", name:["Stripped vehicles", "Раздетые автомобили", "Mașini dezmembrate"],
    what:["С машины сняты детали: колёса, агрегаты, салон или электроника.", "De pe mașină au fost demontate piese: roți, agregate, interior sau electronică.", "Parts have been removed: wheels, units, interior or electronics."],
    check:["Цена ниже, но докупить недостающее иногда дороже самой машины. Считайте полный список недостающих деталей.", "Prețul este mai mic, dar completarea pieselor lipsă poate costa mai mult decât mașina. Calculați lista completă.", "The price is lower, but replacing missing parts can cost more than the car. Tally the full list of what is missing."]}
];
const DAMAGE_BY_SLUG = new Map(DAMAGES.map(d => [d.slug, d]));

module.exports = {MAKES, MAKE_BY_SLUG, MAKE_BY_ID, STATE_NAMES, STATE_SLUGS, stateName, yardsOf, DAMAGES, DAMAGE_BY_SLUG, slugify};
