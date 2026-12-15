/* Кнопка «Я новичок» (30.11.2026): плавающая кнопка с пошаговым FAQ простыми словами. Подключается из site-nav.js на всех публичных страницах.
   Тексты RU/RO/EN — прямо здесь (блок помечен data-no-i18n). Факты — из «Условий сопровождения покупки» и страницы /how-we-work. */
(function(){
  "use strict";
  if(window.__apexNewbieV1) return;
  window.__apexNewbieV1 = true;
  if(/^\/(admin|api|invoice)(\/|$)/.test(location.pathname)) return;
  if(/[?&]embed=1\b/.test(location.search)) return;

  var TG = "https://t.me/fedukusa";
  var SEEN = "apexNewbieSeenV1";
  var HIDDEN = "apexNewbieHiddenV1";   // 07.12.2026 (Федор: «мешает, особенно на телефоне — сделай крестик»): клиент может скрыть кнопку; возвращается через 30 дней или по ?newbie=1
  var HIDE_DAYS = 30;

  var T = {
    ru: {
      btn: "Я новичок", btnAria: "Я новичок: помощь простыми словами",
      title: "Первый раз покупаете авто из-за границы?",
      sub: "Это нормально. Выберите вопрос, ответим простыми словами.",
      close: "Закрыть", hide: "Скрыть кнопку",
      qaTitle: "Частые вопросы новичков",
      pick: "Подобрать авто за 5 вопросов", how: "Как мы работаем", tg: "Написать в Telegram",
      more: "Подробнее →", calc: "Рассчитать стоимость", still: "Не нашли свой вопрос?", ask: "Спросить в Telegram",
      qa: [
        ["С чего начать?", "Напишите нам бюджет и пожелания: мы подберём варианты и посчитаем цену под ключ ещё до ставки. От вас нужны только удостоверение личности и аванс 10% при подписании договора.", "how"],
        ["Сколько это стоит на самом деле?", "Считаем цену «под ключ» в Кишинёве: лот, сборы аукциона, доставка, страховка, таможня и наша комиссия. Её видно до ставки, скрытых платежей нет.", "calc"],
        ["Когда и сколько я плачу?", "Аванс 10% при подписании договора. Лот и сбор аукциона: в течение 2 банковских дней после выигрыша. Доставка и таможня: за 3–10 дней до прибытия, обычно через 2–3 месяца. Всё официально через банк, по счёту.", "how"],
        ["Почему на аукционах дешевле?", "Там продают машины страховые компании и дилеры, в том числе после аварий и аренды. Цены ниже рыночных, потому что машины продаются «как есть», без гарантий. Мы проверяем историю и говорим о рисках.", "cost"],
        ["А если у машины скрытые дефекты?", "Мы проверяем историю каждого лота (ДТП, обслуживание), сообщаем обо всём найденном, а если лот плохой, а вам он нравится, отговариваем. Но аукцион продаёт «как есть», видно не всё, поэтому решение всегда за вами.", "lot"],
        ["Что если лот проиграли?", "Ищем дальше и участвуем в торгах, пока не купим. Если за 4 месяца автомобиль не куплен, вы вправе потребовать полный возврат аванса.", "how"],
        ["А если купили машину и отказались?", "Выигранный лот оплачивается всегда: аукцион берёт штраф за отказ (Copart 10% от стоимости лота, не менее 600 USD; IAAI 15%, не менее 1000 USD; на Manheim отказаться нельзя), плюс вы возмещаете наши подтверждённые расходы, а аванс не возвращается. Поэтому каждый лот мы обсуждаем заранее, а до начала торгов отказ ничего не стоит.", "how"],
        ["Сколько ждать машину?", "Из США и Канады обычно 45–120 дней с оплаты лота, из Европы 15–30 дней. По номеру контейнера можно следить онлайн.", "track"],
        ["Что я получу в итоге?", "Растаможенный автомобиль в Кишинёве и полный пакет документов. При необходимости поможем поставить на учёт.", "how"],
        ["Что значат непонятные слова?", "Salvage: страховой лот, машина с повреждениями. Run & Drive: на торгах заводилась и ехала. Buy Now: можно купить сразу по фиксированной цене. Timed: онлайн-торги, которые заканчиваются по таймеру. Титул: документ на машину из страны покупки.", "lot"]
      ],
      links: {how: ["Читать «Как мы работаем»", "/how-we-work"], calc: ["Рассчитать стоимость", "/#calculator"], cost: ["Сколько стоит привезти авто", "/import-cost"], lot: ["Как читать карточку лота", "/lot-card-guide"], track: ["Отследить автомобиль", "/tracking"]}
    },
    ro: {
      btn: "Sunt începător", btnAria: "Sunt începător: ajutor pe înțelesul tuturor",
      title: "Cumpărați prima dată o mașină din străinătate?",
      sub: "E normal. Alegeți o întrebare, răspundem pe înțelesul tuturor.",
      close: "Închide", hide: "Ascunde butonul",
      qaTitle: "Întrebări frecvente ale începătorilor",
      pick: "Alege mașina în 5 întrebări", how: "Cum lucrăm", tg: "Scrie pe Telegram",
      more: "Mai multe →", calc: "Calculează costul", still: "Nu ați găsit întrebarea?", ask: "Întreabă pe Telegram",
      qa: [
        ["De unde încep?", "Scrieți-ne bugetul și dorințele: vă căutăm variante și calculăm prețul la cheie încă înainte de ofertă. De la dumneavoastră se cer doar actul de identitate și avansul de 10% la semnarea contractului.", "how"],
        ["Cât costă de fapt?", "Calculăm prețul «la cheie» la Chișinău: lotul, taxele licitației, livrarea, asigurarea, vama și comisionul nostru. Se vede înainte de ofertă, fără costuri ascunse.", "calc"],
        ["Când și cât plătesc?", "Avans 10% la semnarea contractului. Lotul și taxa licitației: în 2 zile bancare după câștigare. Livrarea și vama: cu 3–10 zile înainte de sosire, de obicei peste 2–3 luni. Totul oficial, prin bancă, pe bază de factură.", "how"],
        ["De ce e mai ieftin la licitații?", "Acolo vând mașini companiile de asigurări și dealerii, inclusiv după accidente sau închiriere. Prețurile sunt sub cele de piață, deoarece mașinile se vând «așa cum sunt», fără garanții. Noi verificăm istoricul și vorbim despre riscuri.", "cost"],
        ["Și dacă mașina are defecte ascunse?", "Verificăm istoricul fiecărui lot (accidente, service), vă spunem tot ce găsim, iar dacă lotul e prost și vi-l doriți, vă descurajăm. Dar licitația vinde «așa cum este», nu se vede totul, de aceea decizia e mereu a dumneavoastră.", "lot"],
        ["Ce se întâmplă dacă pierdem lotul?", "Căutăm mai departe și participăm la licitații până cumpărăm. Dacă în 4 luni mașina nu e cumpărată, aveți dreptul să cereți returnarea integrală a avansului.", "how"],
        ["Și dacă am cumpărat mașina și renunț?", "Lotul câștigat se plătește întotdeauna: licitația percepe o penalitate pentru renunțare (Copart 10% din valoarea lotului, minimum 600 USD; IAAI 15%, minimum 1000 USD; la Manheim nu se poate renunța), plus returnați cheltuielile noastre confirmate, iar avansul nu se returnează. De aceea discutăm fiecare lot din timp, iar până la începerea licitației renunțarea nu costă nimic.", "how"],
        ["Cât aștept mașina?", "Din SUA și Canada de obicei 45–120 de zile de la plata lotului, din Europa 15–30 de zile. După numărul containerului puteți urmări online.", "track"],
        ["Ce primesc la final?", "Mașina vămuită la Chișinău și setul complet de acte. Dacă e nevoie, vă ajutăm cu înmatricularea.", "how"],
        ["Ce înseamnă cuvintele neclare?", "Salvage: lot de asigurări, mașină cu daune. Run & Drive: la licitație pornea și circula. Buy Now: se poate cumpăra imediat la preț fix. Timed: licitație online care se încheie la un cronometru. Titlul: documentul mașinii din țara de cumpărare.", "lot"]
      ],
      links: {how: ["Citește «Cum lucrăm»", "/ro/cum-lucram"], calc: ["Calculează costul", "/#calculator"], cost: ["Cât costă să aduci o mașină", "/ro/cost-import-auto"], lot: ["Cum citești fișa lotului", "/ro/cum-citesti-lotul"], track: ["Urmărește mașina", "/tracking"]}
    },
    en: {
      btn: "I'm new", btnAria: "I'm new: help in plain words",
      title: "Buying a car from abroad for the first time?",
      sub: "That's normal. Pick a question and we'll answer in plain words.",
      close: "Close", hide: "Hide button",
      qaTitle: "Beginners' common questions",
      pick: "Find a car in 5 questions", how: "How we work", tg: "Write on Telegram",
      more: "Read more →", calc: "Calculate the cost", still: "Didn't find your question?", ask: "Ask on Telegram",
      qa: [
        ["Where do I start?", "Send us your budget and wishes: we find options and calculate the turnkey price even before you bid. All we need from you is an ID card and a 10% advance when you sign the contract.", "how"],
        ["What does it really cost?", "We calculate the “turnkey” price in Chisinau: the lot, auction fees, delivery, insurance, customs and our commission. You see it before you bid, with no hidden fees.", "calc"],
        ["When and how much do I pay?", "A 10% advance when you sign the contract. The lot and the auction fee: within 2 banking days after the win. Delivery and customs: 3–10 days before arrival, usually 2–3 months later. Everything is official, through the bank, on an invoice.", "how"],
        ["Why is it cheaper at auctions?", "Insurance companies and dealers sell cars there, including after accidents or rental. Prices are below market because cars are sold “as is”, with no warranty. We check the history and tell you about the risks.", "cost"],
        ["What if the car has hidden defects?", "We check the history of every lot (accidents, servicing), tell you everything we find and, if a lot is bad and you like it, we talk you out of it. But auctions sell “as is” and not everything is visible, so the decision is always yours.", "lot"],
        ["What if we lose the lot?", "We keep searching and bidding until we buy. If the car has not been bought within 4 months, you have the right to demand a full refund of the advance.", "how"],
        ["What if I buy the car and back out?", "A won lot is always paid for: the auction charges a penalty for backing out (Copart 10% of the lot price, at least 600 USD; IAAI 15%, at least 1000 USD; at Manheim you cannot back out), plus you reimburse our documented costs, and the advance is not refunded. That is why we discuss every lot in advance, and before bidding starts backing out costs nothing.", "how"],
        ["How long is the wait?", "From the USA and Canada usually 45–120 days from paying for the lot, from Europe 15–30 days. With the container number you can track it online.", "track"],
        ["What do I get at the end?", "A customs-cleared car in Chisinau and the full set of documents. If needed, we help with registration.", "how"],
        ["What do the confusing words mean?", "Salvage: an insurance lot, a car with damage. Run & Drive: it started and drove at the auction. Buy Now: you can buy right away at a fixed price. Timed: online bidding that ends on a timer. Title: the car's document from the country of purchase.", "lot"]
      ],
      links: {how: ["Read “How we work”", "/en/how-we-work"], calc: ["Calculate the cost", "/#calculator"], cost: ["How much does it cost to import a car", "/en/car-import-cost"], lot: ["How to read a lot card", "/en/how-to-read-auction-lot"], track: ["Track your car", "/tracking"]}
    }
  };


  // Мини-тест «Подойдёт ли вам авто из-за границы?» (30.11.2026): 5 утверждений, ответ «Да»/«Нет». Вывод честный: не подошло — подсказываем «Авто в пути» и покупку в Молдове.
  var QZ = {
    ru: {
      btn: "Тест: подойдёт ли вам авто из-за границы?", of: "Вопрос", back: "← Назад к вопросам", yes: "Да", no: "Нет", again: "Пройти заново",
      qs: [
        "Я могу подождать машину 2–3 месяца.",
        "Я понимаю, что на аукционе машины продают «как есть», без гарантии, и некоторым нужен ремонт.",
        "Меня устраивает платить официально, через банк по счёту и частями (аванс, лот, потом доставка и растаможка).",
        "Я готов, что лот может достаться другому и поиск займёт больше времени.",
        "Я готов дать удостоверение личности и подписать договор."
      ],
      res: {
        ok: ["Вам, скорее всего, подойдёт", "Вы понимаете, как это устроено, и готовы к срокам и правилам. Напишите бюджет и пожелания, посчитаем цену под ключ ещё до ставки."],
        maybe: ["Возможно, подойдёт, но есть нюансы", "Часть условий вас смущает, это нормально. Для начала посмотрите машины «в пути»: они уже едут, цену и сроки видно сразу. Или спросите нас, что именно вызывает сомнения."],
        no: ["Лучше выбрать другой путь", "Авто из-за границы требует времени и готовности к рискам. Если машина нужна быстро или без нюансов, надёжнее купить в Молдове или взять машину «в пути», которая уже в дороге. Мы можем помочь с этим."]
      },
      ctaTg: "Написать в Telegram", ctaTransit: "Машины в пути", ctaHow: "Как мы работаем"
    },
    ro: {
      btn: "Test: vi se potrivește o mașină din străinătate?", of: "Întrebarea", back: "← Înapoi la întrebări", yes: "Da", no: "Nu", again: "Reia testul",
      qs: [
        "Pot aștepta mașina 2–3 luni.",
        "Înțeleg că la licitații mașinile se vând «ca atare», fără garanție, iar unele necesită reparații.",
        "Mă simt confortabil să plătesc oficial, prin bancă, pe bază de factură și în rate (avans, lot, apoi livrare și vamă).",
        "Accept că lotul poate fi câștigat de altcineva și că găsirea mașinii poate dura mai mult.",
        "Sunt gata să prezint actul de identitate și să semnez un contract."
      ],
      res: {
        ok: ["Cel mai probabil vi se potrivește", "Înțelegeți cum funcționează și sunteți pregătit pentru termene și reguli. Scrieți-ne bugetul și dorințele, calculăm prețul la cheie înainte de ofertă."],
        maybe: ["Poate vi se potrivește, dar sunt nuanțe", "Unele condiții vă fac să ezitați, e normal. Începeți cu mașinile «în drum»: sunt deja pe drum, prețul și termenele se văd imediat. Sau întrebați-ne ce anume vă îngrijorează."],
        no: ["Mai bine alegeți altă cale", "O mașină din străinătate cere timp și disponibilitatea de a accepta riscuri. Dacă vă trebuie rapid sau fără nuanțe, e mai sigur să cumpărați în Moldova sau o mașină «în drum». Vă putem ajuta și cu asta."]
      },
      ctaTg: "Scrie pe Telegram", ctaTransit: "Mașini în drum", ctaHow: "Cum lucrăm"
    },
    en: {
      btn: "Quiz: is a car from abroad right for you?", of: "Question", back: "← Back to questions", yes: "Yes", no: "No", again: "Take it again",
      qs: [
        "I can wait 2–3 months for the car.",
        "I understand that auction cars are sold “as is”, with no warranty, and some need repairs.",
        "I'm fine paying officially, through a bank by invoice and in parts (advance, lot, then delivery and customs).",
        "I accept that the lot may go to someone else and the search may take longer.",
        "I'm ready to provide an ID card and sign a contract."
      ],
      res: {
        ok: ["It will most likely suit you", "You understand how it works and are ready for the timing and rules. Send us your budget and wishes, we'll calculate the turnkey price before you bid."],
        maybe: ["It may suit you, with some caveats", "Some conditions give you pause, and that's normal. Start with cars “in transit”: they're already on the way, and the price and timing are visible at once. Or ask us what exactly worries you."],
        no: ["Another route may be better", "A car from abroad takes time and a readiness to accept some risk. If you need a car quickly or without caveats, it's safer to buy in Moldova or take a car “in transit”. We can help with that too."]
      },
      ctaTg: "Write on Telegram", ctaTransit: "Cars in transit", ctaHow: "How we work"
    }
  };
  var QZ_LINKS = {ru: {transit: "/in-transit", how: "/how-we-work"}, ro: {transit: "/in-transit?lang=ro", how: "/ro/cum-lucram"}, en: {transit: "/in-transit?lang=en", how: "/en/how-we-work"}};

  function lang(){
    var l = window.APEX_LANG;
    if(!l){ try{ l = new URLSearchParams(location.search).get("lang") || ""; }catch(_){ l = ""; } }
    // Страницы /en/…, /ro/… и ro-*.html уже на своём языке (<html lang>) — он важнее сохранённого выбора
    if(!l){ var hl = String(document.documentElement.lang || "").toLowerCase(); if(hl === "en" || hl === "ro") l = hl; }
    if(!l){ try{ l = localStorage.getItem("apexAutoLang") || ""; }catch(_){ l = ""; } }
    l = String(l || "").toLowerCase();
    return l.indexOf("ro") === 0 || l.indexOf("mo") === 0 ? "ro" : l.indexOf("en") === 0 ? "en" : "ru";
  }
  function esc(s){ return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function track(e){ try{ if(window.apexTrack) window.apexTrack(e); }catch(_){} }

  var css = [
    ".nwbFabV1{position:fixed;left:16px;bottom:18px;z-index:9100}.nwbXV1{position:absolute;top:-10px;right:-8px;z-index:1;display:grid;place-items:center;width:24px;height:24px;padding:0;border:2px solid #fff;border-radius:50%;background:#5b6472;color:#fff;font:700 15px/1 var(--font,Inter,system-ui,sans-serif);cursor:pointer;box-shadow:0 2px 8px rgba(15,18,24,.3)}.nwbXV1::after{content:'';position:absolute;inset:-9px}.nwbXV1:hover{background:#ed0012}.nwbXV1:focus-visible{outline:3px solid #ed0012;outline-offset:2px}.nwbBtnV1{position:relative;display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 16px 0 12px;border:0;border-radius:999px;background:#14181f;color:#fff;font:700 14px/1 var(--font,Inter,system-ui,sans-serif);cursor:pointer;box-shadow:0 8px 24px rgba(15,18,24,.28);transition:transform .15s,background .15s}",
    ".nwbBtnV1:hover{background:#ed0012;transform:translateY(-2px)}",
    ".nwbBtnV1:focus-visible{outline:3px solid #ed0012;outline-offset:3px}",
    ".nwbBtnV1 i{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#ed0012;font-style:normal;font-weight:800;font-size:15px;transition:background .15s}",
    ".nwbBtnV1:hover i{background:#fff;color:#ed0012}",
    ".nwbBtnV1.isPulseV1::after{content:'';position:absolute;inset:-4px;border-radius:999px;border:2px solid #ed0012;opacity:.7;animation:nwbPulse 2s ease-out infinite;pointer-events:none}",
    "@keyframes nwbPulse{0%{transform:scale(1);opacity:.7}100%{transform:scale(1.25);opacity:0}}",
    ".nwbWrapV1{position:fixed;inset:0;z-index:10001;visibility:hidden;pointer-events:none}",
    ".nwbWrapV1.isOpenV1{visibility:visible;pointer-events:auto}",
    ".nwbVeilV1{position:absolute;inset:0;background:rgba(15,18,24,.45);opacity:0;transition:opacity .2s}",
    ".nwbWrapV1.isOpenV1 .nwbVeilV1{opacity:1}",
    ".nwbPanelV1{position:absolute;left:18px;bottom:76px;width:min(420px,calc(100vw - 36px));max-height:min(680px,calc(100vh - 110px));display:flex;flex-direction:column;background:#fff;border-radius:20px;box-shadow:0 24px 70px rgba(15,18,24,.35);overflow:hidden;transform:translateY(14px);opacity:0;transition:transform .22s,opacity .22s}",
    ".nwbWrapV1.isOpenV1 .nwbPanelV1{transform:none;opacity:1}",
    ".nwbHeadV1{position:relative;padding:20px 52px 16px 20px;background:linear-gradient(135deg,#14181f,#2a1217);color:#fff}",
    ".nwbHeadV1 h2{margin:0 0 6px;font:800 19px/1.25 var(--font,Inter,system-ui,sans-serif);letter-spacing:-.02em;color:#fff}",
    ".nwbHeadV1 p{margin:0;font-size:13.5px;line-height:1.45;color:rgba(255,255,255,.78)}",
    ".nwbCloseV1{position:absolute;top:12px;right:12px;width:34px;height:34px;border:0;border-radius:50%;background:rgba(255,255,255,.14);color:#fff;font-size:22px;line-height:1;cursor:pointer}",
    ".nwbCloseV1:hover{background:rgba(255,255,255,.26)}",
    ".nwbBodyV1{overflow:auto;padding:14px 14px 18px;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}",
    ".nwbQuickV1{display:grid;gap:8px;margin-bottom:14px}",
    ".nwbQuickV1 a,.nwbQuickV1 button{display:flex;align-items:center;justify-content:center;min-height:46px;padding:0 16px;border-radius:12px;border:1px solid #e3e7ee;background:#fff;color:#14181f;font:700 14.5px/1.2 var(--font,Inter,system-ui,sans-serif);text-decoration:none;cursor:pointer;text-align:center}",
    ".nwbQuickV1 .isMainV1{background:#ed0012;border-color:#ed0012;color:#fff}",
    ".nwbQuickV1 .isMainV1:hover{background:#c8000f}",
    ".nwbQuickV1 a:not(.isMainV1):hover,.nwbQuickV1 button:not(.isMainV1):hover{border-color:#ed0012;color:#ed0012}",
    ".nwbQuickRowV1{display:grid;grid-template-columns:1fr 1fr;gap:8px}",
    ".nwbH3V1{margin:0 0 8px;font:800 12px/1 var(--font,Inter,system-ui,sans-serif);letter-spacing:.07em;text-transform:uppercase;color:#6b7484}",
    ".nwbQaV1{border:1px solid #e3e7ee;border-radius:12px;margin-bottom:8px;background:#fff;overflow:hidden}",
    ".nwbQaV1 summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 14px;font:700 14.5px/1.3 var(--font,Inter,system-ui,sans-serif);color:#14181f}",
    ".nwbQaV1 summary::-webkit-details-marker{display:none}",
    ".nwbQaV1 summary::after{content:'+';flex:none;width:24px;height:24px;border-radius:50%;background:#f2f4f8;display:grid;place-items:center;font-size:17px;font-weight:700;color:#14181f;transition:transform .2s,background .2s}",
    ".nwbQaV1[open] summary::after{content:'−';background:#ed0012;color:#fff}",
    ".nwbQaV1[open]{border-color:#f3b4ba;box-shadow:0 4px 14px rgba(237,0,18,.08)}",
    ".nwbAnsV1{padding:0 14px 14px;font-size:14px;line-height:1.6;color:#3a4150}",
    ".nwbAnsV1 a{display:inline-block;margin-top:8px;color:#ed0012;font-weight:700;text-decoration:none}",
    ".nwbAnsV1 a:hover{text-decoration:underline}",
    ".nwbStillV1{margin-top:14px;padding:14px;border-radius:12px;background:#f6f8fb;text-align:center;font-size:13.5px;color:#3a4150}",
    ".nwbStillV1 a{display:inline-flex;margin-top:8px;align-items:center;justify-content:center;min-height:42px;padding:0 18px;border-radius:12px;background:#14181f;color:#fff;font-weight:700;text-decoration:none}",
    ".nwbQuizBtnV1{margin-top:2px;min-height:46px;padding:0 16px;border-radius:12px;border:1px dashed #ed0012!important;background:#fff5f6!important;color:#c8000f!important}",
    ".nwbQzV1{padding:6px 4px 4px}",
    ".nwbQzBarV1{height:6px;border-radius:99px;background:#eef0f4;overflow:hidden}",
    ".nwbQzBarV1 i{display:block;height:100%;background:#ed0012;border-radius:99px;transition:width .25s}",
    ".nwbQzNumV1{margin:14px 0 6px;font:800 12px/1 var(--font,Inter,system-ui,sans-serif);letter-spacing:.07em;text-transform:uppercase;color:#6b7484}",
    ".nwbQzQV1{margin:0 0 16px;font:800 19px/1.3 var(--font,Inter,system-ui,sans-serif);letter-spacing:-.01em;color:#14181f}",
    ".nwbQzTxtV1{margin:-6px 0 16px;font-size:14.5px;line-height:1.6;color:#3a4150}",
    ".nwbQzBtnsV1{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px}",
    ".nwbQzBtnsV1 button{min-height:52px;border-radius:12px;border:1px solid #e3e7ee;background:#fff;color:#14181f;font:800 16px/1 var(--font,Inter,system-ui,sans-serif);cursor:pointer}",
    ".nwbQzBtnsV1 button:hover{border-color:#ed0012;color:#ed0012}",
    ".nwbQzBtnsV1 .isMainV1{background:#ed0012;border-color:#ed0012;color:#fff}",
    ".nwbQzBtnsV1 .isMainV1:hover{background:#c8000f;color:#fff}",
    ".nwbQzBackV1{display:block;width:100%;min-height:40px;margin-top:6px;border:0;background:none;color:#6b7484;font:700 13.5px/1 var(--font,Inter,system-ui,sans-serif);cursor:pointer}",
    ".nwbQzBackV1:hover{color:#14181f}",
    ".nwbQzScoreV1{display:inline-block;margin-bottom:10px;padding:5px 12px;border-radius:99px;background:#eef0f4;font:800 13px/1 var(--font,Inter,system-ui,sans-serif);color:#14181f}",
    ".isokV1 .nwbQzScoreV1{background:#e3f6ea;color:#12713a}.ismaybeV1 .nwbQzScoreV1{background:#fff2d6;color:#8a5a00}.isnoV1 .nwbQzScoreV1{background:#fde6e8;color:#b0000e}",
    "@media (max-width:820px){",
    // 14.12.2026 (Федор: «пилюля закрывает контент»): на телефоне — маленькая круглая «?» справа над нижней панелью без подписи;
    // при прокрутке вниз уезжает за край, при прокрутке вверх возвращается (класс isAwayV1, см. onScroll).
    ".nwbFabV1{left:auto;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));transition:transform .25s,opacity .25s}",
    ".nwbFabV1.isAwayV1{transform:translateX(calc(100% + 24px));opacity:0;pointer-events:none}",
    ".nwbBtnV1{width:46px;height:46px;padding:0;justify-content:center;gap:0}.nwbBtnV1 span{display:none}.nwbBtnV1 i{width:32px;height:32px;font-size:18px}",
    ".nwbXV1{top:-8px;right:-6px}",
    "body.mBarLotV1 .nwbFabV1{bottom:calc(88px + env(safe-area-inset-bottom))}",
    "body.mBarHideV1 .nwbFabV1,body.filtersOpenV1 .nwbFabV1{display:none}",
    ".nwbPanelV1{left:0;right:0;bottom:0;width:auto;max-height:88vh;max-height:88dvh;border-radius:22px 22px 0 0;transform:translateY(100%);opacity:1}",
    ".nwbWrapV1.isOpenV1 .nwbPanelV1{transform:none}",
    ".nwbBodyV1{padding-bottom:calc(20px + env(safe-area-inset-bottom))}",
    "}",
    "@media (prefers-reduced-motion:reduce){.nwbBtnV1.isPulseV1::after{animation:none}.nwbPanelV1,.nwbVeilV1{transition:none}}"
  ].join("");

  var wrap, btn, fab, xBtn, curLang = "";
  function build(){
    try{
      if(/[?&]newbie=1\b/.test(location.search)) localStorage.removeItem(HIDDEN);
      var hs = parseInt(localStorage.getItem(HIDDEN) || "0", 10);
      if(hs && Date.now() - hs < HIDE_DAYS * 864e5) return;   // клиент скрыл кнопку
    }catch(_){}
    var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    btn = document.createElement("button");
    btn.type = "button"; btn.className = "nwbBtnV1"; btn.setAttribute("data-no-i18n", "true"); btn.setAttribute("aria-haspopup", "dialog");
    wrap = document.createElement("div");
    wrap.className = "nwbWrapV1"; wrap.setAttribute("data-no-i18n", "true");
    fab = document.createElement("div"); fab.className = "nwbFabV1"; fab.setAttribute("data-no-i18n", "true");
    xBtn = document.createElement("button"); xBtn.type = "button"; xBtn.className = "nwbXV1"; xBtn.innerHTML = "&times;";
    fab.appendChild(btn); fab.appendChild(xBtn);
    document.body.appendChild(fab); document.body.appendChild(wrap);
    xBtn.addEventListener("click", function(e){
      e.stopPropagation();
      try{ localStorage.setItem(HIDDEN, String(Date.now())); }catch(_){}
      track("newbie_hide");
      fab.remove();
    });
    try{ if(!localStorage.getItem(SEEN) && window.innerWidth > 820) btn.classList.add("isPulseV1"); }catch(_){}
    btn.addEventListener("click", open);
    wrap.addEventListener("click", function(e){
      if(e.target.classList.contains("nwbVeilV1") || e.target.closest(".nwbCloseV1")) close();
      var qb = e.target.closest("[data-nwb-quiz]");
      if(qb){ e.preventDefault(); quizStart(); return; }
      var qa2 = e.target.closest("[data-nwb-qans]");
      if(qa2){ e.preventDefault(); quizAnswer(qa2.getAttribute("data-nwb-qans") === "1"); return; }
      if(e.target.closest("[data-nwb-qback]")){ e.preventDefault(); curLang = ""; render(); return; }
      var pick = e.target.closest("[data-nwb-pick]");
      if(pick){ e.preventDefault(); startWizard(); }
      var a = e.target.closest("a[href]");
      if(a){ var k = a.getAttribute("data-nwb"); if(k) track("newbie_click:" + k); }
    });
    wrap.addEventListener("toggle", function(e){
      if(e.target.matches && e.target.matches("details.nwbQaV1") && e.target.open){ track("newbie_q:" + (e.target.getAttribute("data-i") || "x")); }
    }, true);
    document.addEventListener("keydown", function(e){ if(e.key === "Escape" && wrap.classList.contains("isOpenV1")) close(); });
    var lastY = window.scrollY || 0;
    window.addEventListener("scroll", function(){
      if(!fab || !fab.isConnected || window.innerWidth > 820) return;
      var y = window.scrollY || 0, dy = y - lastY;
      if(Math.abs(dy) < 8) return;
      lastY = y;
      fab.classList.toggle("isAwayV1", dy > 0 && y > 160);
    }, {passive:true});
    document.addEventListener("apex-dict-ready", function(){ curLang = ""; render(); });
    render();
  }
  function render(){
    var l = lang(); if(l === curLang) return; curLang = l;
    var t = T[l];
    btn.innerHTML = '<i aria-hidden="true">?</i><span>' + esc(t.btn) + '</span>';
    btn.setAttribute("aria-label", t.btnAria);
    xBtn.setAttribute("aria-label", t.hide); xBtn.setAttribute("title", t.hide);
    var qa = t.qa.map(function(q, i){
      var lk = t.links[q[2]];
      return '<details class="nwbQaV1" data-i="' + i + '"><summary>' + esc(q[0]) + '</summary><div class="nwbAnsV1">' + esc(q[1])
        + (lk ? '<br><a href="' + esc(lk[1]) + '" data-nwb="' + esc(q[2]) + '">' + esc(lk[0]) + ' →</a>' : '') + '</div></details>';
    }).join("");
    wrap.innerHTML =
      '<div class="nwbVeilV1"></div>'
      + '<div class="nwbPanelV1" role="dialog" aria-modal="true" aria-label="' + esc(t.title) + '">'
        + '<div class="nwbHeadV1"><h2>' + esc(t.title) + '</h2><p>' + esc(t.sub) + '</p><button type="button" class="nwbCloseV1" aria-label="' + esc(t.close) + '">&times;</button></div>'
        + '<div class="nwbBodyV1">'
          + '<div class="nwbQuickV1"><a class="isMainV1" href="/auctions?wizard=1" data-nwb-pick="1" data-nwb="pick">' + esc(t.pick) + '</a>'
          + '<div class="nwbQuickRowV1"><a href="' + esc(t.links.how[1]) + '" data-nwb="how">' + esc(t.how) + '</a><a href="' + TG + '" target="_blank" rel="noopener" data-nwb="tg">' + esc(t.tg) + '</a></div>'
          + '<button type="button" class="nwbQuizBtnV1" data-nwb-quiz="1">' + esc(QZ[l].btn) + '</button></div>'
          + '<h3 class="nwbH3V1">' + esc(t.qaTitle) + '</h3>' + qa
          + '<div class="nwbStillV1">' + esc(t.still) + '<br><a href="' + TG + '" target="_blank" rel="noopener" data-nwb="tg">' + esc(t.ask) + '</a></div>'
        + '</div></div>';
  }

  var qzStep = 0, qzYes = 0;
  function quizBody(html){ var b = wrap.querySelector(".nwbBodyV1"); if(b){ b.innerHTML = html; b.scrollTop = 0; } }
  function quizStart(){ qzStep = 0; qzYes = 0; track("newbie_click:quiz"); quizShow(); }
  function quizShow(){
    var q = QZ[lang()], n = q.qs.length;
    quizBody('<div class="nwbQzV1"><div class="nwbQzBarV1"><i style="width:' + Math.round(qzStep / n * 100) + '%"></i></div>'
      + '<div class="nwbQzNumV1">' + esc(q.of) + ' ' + (qzStep + 1) + ' / ' + n + '</div>'
      + '<h3 class="nwbQzQV1">' + esc(q.qs[qzStep]) + '</h3>'
      + '<div class="nwbQzBtnsV1"><button type="button" class="isMainV1" data-nwb-qans="1">' + esc(q.yes) + '</button><button type="button" data-nwb-qans="0">' + esc(q.no) + '</button></div>'
      + '<button type="button" class="nwbQzBackV1" data-nwb-qback="1">' + esc(q.back) + '</button></div>');
  }
  function quizAnswer(yes){
    var q = QZ[lang()];
    if(yes) qzYes++;
    qzStep++;
    if(qzStep < q.qs.length){ quizShow(); return; }
    var kind = qzYes >= 4 ? "ok" : qzYes >= 2 ? "maybe" : "no", r = q.res[kind], l = lang(), ln = QZ_LINKS[l];
    track("newbie_click:quiz" + kind);
    quizBody('<div class="nwbQzV1 isResV1 is' + kind + 'V1"><div class="nwbQzScoreV1">' + qzYes + ' / ' + q.qs.length + '</div>'
      + '<h3 class="nwbQzQV1">' + esc(r[0]) + '</h3><p class="nwbQzTxtV1">' + esc(r[1]) + '</p>'
      + '<div class="nwbQuickV1">'
      + (kind === "ok" ? '<a class="isMainV1" href="' + TG + '" target="_blank" rel="noopener" data-nwb="tg">' + esc(q.ctaTg) + '</a>'
        : '<a class="isMainV1" href="' + esc(ln.transit) + '" data-nwb="transit">' + esc(q.ctaTransit) + '</a>')
      + '<div class="nwbQuickRowV1"><a href="' + esc(ln.how) + '" data-nwb="how">' + esc(q.ctaHow) + '</a>'
      + (kind === "ok" ? '<button type="button" data-nwb-quiz="1">' + esc(q.again) + '</button>' : '<a href="' + TG + '" target="_blank" rel="noopener" data-nwb="tg">' + esc(q.ctaTg) + '</a>') + '</div></div>'
      + '<button type="button" class="nwbQzBackV1" data-nwb-qback="1">' + esc(q.back) + '</button></div>');
  }
  var lastFocus = null;
  function open(){
    render();
    lastFocus = document.activeElement;
    wrap.classList.add("isOpenV1");
    btn.classList.remove("isPulseV1");
    try{ localStorage.setItem(SEEN, "1"); }catch(_){}
    track("newbie_open");
    var c = wrap.querySelector(".nwbCloseV1"); if(c) c.focus();
  }
  function close(){
    wrap.classList.remove("isOpenV1");
    if(lastFocus && lastFocus.focus) lastFocus.focus(); else btn.focus();
  }
  function startWizard(){
    close();
    var has = document.querySelector('script[src*="wizard.js"]');
    if(has){
      var tmp = document.createElement("span"); tmp.setAttribute("data-open-wizard", ""); tmp.style.display = "none"; document.body.appendChild(tmp);
      tmp.click(); setTimeout(function(){ tmp.remove(); }, 50);
    } else {
      var q = location.search.indexOf("lang=") > -1 ? location.search.match(/[?&]lang=[a-z]{2}/i) : null;
      location.href = "/auctions?wizard=1" + (q ? "&" + q[0].slice(1) : "");
    }
  }
  // 15.12.2026 (аналитика недели: кнопку скрыли 145 человек, открыли 20): показываем её только там, где новичку правда нужна подсказка
  // (главная, гид, «как мы работаем», этапы доставки, таможня, сборы, о нас) — не на каталоге, лотах, Канаде/Корее, отслеживании, кабинете,
  // где внизу уже липкая панель связи. И не сразу: через 12 секунд на странице или после прокрутки на треть экрана.
  var SHOW_RE = /^\/((ro|en)\/?)?$|^\/(ro\/|en\/)?(guide|how-we-work|delivery-stages|customs|auction-fees|about)(\/|\.html)?$/;
  function start(){
    var path = location.pathname.replace(/\/index\.html$/, "/");
    if(!SHOW_RE.test(path) && !/[?&]newbie=1\b/.test(location.search)) return;
    var done = false;
    function go(){ if(done) return; done = true; window.removeEventListener("scroll", onS); build(); }
    function onS(){ if((window.scrollY || 0) > window.innerHeight * 0.33) go(); }
    window.addEventListener("scroll", onS, {passive:true});
    setTimeout(go, 12000);
  }
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
