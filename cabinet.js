/* Личный кабинет клиента (24.11.2026). Данные: localStorage устройства + (если подключён Telegram) сервер cab_items через cab-sync.js.
   Свои переводы RU/RO/EN внутри файла (страница рисуется скриптом, словарь сайта не нужен). Весь динамический текст экранируется. */
(function(){
  "use strict";
  var root = document.getElementById("cab");
  if(!root) return;
  var LANG = (function(){ var l = String(window.APEX_LANG || document.documentElement.lang || "ru").slice(0, 2); return l === "ro" || l === "en" ? l : "ru"; })();
  var LI = LANG === "ro" ? 1 : LANG === "en" ? 2 : 0;

  // ---------- переводы [ru, ro, en] ----------
  var TX = {
    // ---- единый аккаунт: вход по почте (29.12.2026) ----
    ac_h:["Вход по почте","Autentificare cu email","Sign in with email"],
    ac_p:["Один аккаунт для кабинета и закрытого каталога Manheim: войдёте с любого устройства без Telegram, избранное и заметки будут везде.","Un singur cont pentru cabinet și catalogul privat Manheim: intri de pe orice dispozitiv fără Telegram, favoritele și notițele sunt peste tot.","One account for your cabinet and the private Manheim catalogue: sign in from any device without Telegram — favourites and notes follow you."],
    ac_promo_h:["Добавьте вход по почте","Adaugă autentificarea cu email","Add email sign-in"],
    ac_promo_p:["Входите с любого устройства и получите доступ к закрытому каталогу Manheim — без повторных логинов.","Intră de pe orice dispozitiv și primești acces la catalogul privat Manheim — fără autentificări repetate.","Sign in from any device and unlock the private Manheim catalogue — no repeated logins."],
    ac_promo_b:["Настроить","Configurează","Set up"],
    ac_email:["Почта","Email","Email"], ac_pass:["Пароль","Parolă","Password"], ac_pass_h:["Не короче 8 знаков, с буквой и цифрой","Minim 8 caractere, cu literă și cifră","At least 8 characters, with a letter and a digit"],
    ac_consent:["Согласен на обработку персональных данных","Sunt de acord cu prelucrarea datelor personale","I agree to the processing of my personal data"],
    ac_create:["Создать вход по почте","Creează autentificarea cu email","Create email sign-in"], ac_login:["Войти","Intră","Sign in"],
    ac_have:["Уже есть аккаунт? Войти","Ai deja cont? Intră","Already have an account? Sign in"], ac_new:["Нет аккаунта? Создать","Nu ai cont? Creează","No account? Create one"],
    ac_or:["или войдите по почте","sau intră cu emailul","or sign in with email"], ac_forgot:["Забыли пароль?","Ai uitat parola?","Forgot password?"],
    ac_on:["Вход по почте подключён","Autentificarea cu email este activă","Email sign-in is on"],
    ac_ver:["почта подтверждена","email confirmat","email confirmed"], ac_notver:["почта не подтверждена — проверьте письмо","email neconfirmat — verifică mesajul","email not confirmed — check your inbox"],
    ac_mh:["Закрытый каталог Manheim","Catalog privat Manheim","Private Manheim catalogue"],
    ac_st_none:["Доступ не запрошен","Acces nesolicitat","Access not requested"], ac_st_pending:["Заявка на проверке","Cerere în verificare","Request under review"], ac_st_approved:["Доступ открыт","Acces deschis","Access granted"], ac_st_blocked:["Доступ закрыт","Acces închis","Access closed"],
    ac_open:["Открыть Manheim","Deschide Manheim","Open Manheim"],
    ac_sent:["Письмо для подтверждения отправлено на вашу почту.","Am trimis un mesaj de confirmare pe email.","We sent a confirmation email."],
    ac_e_email:["Проверьте адрес почты.","Verifică adresa de email.","Please check the email address."], ac_e_password:["Пароль не короче 8 знаков, с буквой и цифрой.","Parola: minim 8 caractere, cu literă și cifră.","Password: at least 8 characters, with a letter and a digit."], ac_e_consent:["Нужно ваше согласие.","Este nevoie de acordul tău.","Your consent is required."],
    ac_e_exists:["Эта почта уже зарегистрирована — нажмите «Войти».","Acest email este deja înregistrat — apasă „Intră”.","This email is already registered — use “Sign in”."],
    ac_e_has:["К вашему Telegram уже привязана почта","La Telegram-ul tău este deja legat emailul","An email is already linked to your Telegram"],
    ac_e_bad:["Неверная почта или пароль.","Email sau parolă greșite.","Wrong email or password."], ac_e_locked:["Слишком много попыток — подождите 15 минут.","Prea multe încercări — așteaptă 15 minute.","Too many attempts — wait 15 minutes."], ac_e_blocked:["Доступ закрыт. Свяжитесь с менеджером.","Acces închis. Contactează managerul.","Access closed. Please contact the manager."], ac_e_many:["Слишком часто — попробуйте позже.","Prea des — încearcă mai târziu.","Too many requests — try later."], ac_e_net:["Не удалось. Попробуйте ещё раз.","Nu a reușit. Încearcă din nou.","Something went wrong. Try again."],
    hero_k:["ЛИЧНЫЙ КАБИНЕТ","CONTUL PERSONAL","MY ACCOUNT"],
    hero_h:["Ваши машины, торги и расчёты — в одном месте","Mașinile, licitațiile și calculele tale — într-un singur loc","Your cars, auctions and quotes — in one place"],
    hero_p:["Избранные лоты с живыми ставками, заметки, авто в пути и уведомления. Всё синхронизируется между телефоном и компьютером.","Loturi favorite cu oferte live, notițe, mașini în drum și notificări. Totul se sincronizează între telefon și calculator.","Favourite lots with live bids, notes, cars in transit and alerts. Everything syncs between your phone and computer."],
    c_off_h:["Подключите Telegram","Conectează Telegram","Connect Telegram"],
    c_off_p:["Без пароля и регистрации: одно нажатие «Start» в боте. Данные сохранятся и будут на всех ваших устройствах.","Fără parolă și înregistrare: o apăsare pe „Start” în bot. Datele se salvează și apar pe toate dispozitivele.","No password or sign-up: just tap “Start” in the bot. Your data is saved and follows you across devices."],
    c_b1:["Избранное и заметки на всех устройствах","Favorite și notițe pe toate dispozitivele","Favourites and notes on every device"],
    c_b2:["Уведомления о торгах и новых лотах","Notificări despre licitații și loturi noi","Alerts about auctions and new lots"],
    c_b3:["Статус ваших машин в пути","Starea mașinilor tale în drum","Status of your cars in transit"],
    c_btn:["Подключить Telegram","Conectează Telegram","Connect Telegram"],
    c_wait_h:["Осталось нажать Start","Mai rămâne să apeși Start","Just tap Start"],
    c_wait_p:["Откройте бота и нажмите «Start» — страница обновится сама.","Deschide botul și apasă „Start” — pagina se actualizează singură.","Open the bot and tap “Start” — this page updates by itself."],
    c_open:["Открыть Telegram","Deschide Telegram","Open Telegram"],
    c_on_h:["Telegram подключён","Telegram conectat","Telegram connected"],
    c_on_p:["Избранное, заметки и ваши машины сохраняются на сервере — войдите с другого устройства через Telegram, и всё будет на месте.","Favoritele, notițele și mașinile tale sunt salvate pe server — intră de pe alt dispozitiv prin Telegram și găsești totul.","Favourites, notes and your cars are stored on our server — sign in from another device via Telegram and everything is there."],
    c_bot:["Открыть бота","Deschide botul","Open the bot"],
    c_local:["Сейчас данные хранятся только в этом браузере.","Acum datele sunt păstrate doar în acest browser.","Right now your data lives only in this browser."],
    c_err:["Не удалось подключиться. Попробуйте ещё раз.","Conectarea a eșuat. Încearcă din nou.","Could not connect. Please try again."],
    c_notable:["Хранилище на сервере ещё настраивается — пока всё сохраняется на этом устройстве.","Stocarea pe server se configurează — deocamdată totul rămâne pe acest dispozitiv.","Server storage is being set up — for now everything stays on this device."],
    t_over:["Обзор","Prezentare","Overview"], t_fav:["Избранное","Favorite","Favourites"], t_cars:["Мои машины","Mașinile mele","My cars"],
    t_subs:["Уведомления","Notificări","Alerts"], t_recent:["Недавние","Recente","Recent"], t_set:["Настройки","Setări","Settings"],
    s_fav:["В избранном","La favorite","Favourites"], s_soon:["Торги в ближайшие 48 ч","Licitații în 48 h","Auctions in 48 h"], s_cars:["Авто в пути","Mașini în drum","Cars in transit"], s_subs:["Подписок","Abonamente","Alerts"],
    o_next:["Ближайшие торги","Următoarele licitații","Upcoming auctions"], o_next_e:["Добавьте лоты в избранное — здесь появятся даты торгов и обратный отсчёт.","Adaugă loturi la favorite — aici apar datele licitațiilor și numărătoarea inversă.","Add lots to favourites — auction dates and countdowns will show up here."],
    o_cars:["Мои машины","Mașinile mele","My cars"], o_cars_e:["Добавьте VIN вашей машины — покажем, где она сейчас и когда будет в Кишинёве.","Adaugă VIN-ul mașinii — îți arătăm unde este și când ajunge la Chișinău.","Add your car’s VIN — we’ll show where it is and when it reaches Chișinău."],
    o_quick:["Быстрые действия","Acțiuni rapide","Quick actions"], o_recent:["Недавно смотрели","Vizualizate recent","Recently viewed"],
    q_us:["Аукционы США и Канады","Licitații SUA și Canada","US & Canada auctions"], q_kr:["Целые авто из Кореи","Mașini întregi din Coreea","Intact cars from Korea"], q_calc:["Калькулятор под ключ","Calculator la cheie","Turnkey calculator"], q_vin:["Проверка VIN","Verificare VIN","VIN check"], q_msg:["Написать менеджеру","Scrie managerului","Message the manager"], q_track:["Отследить авто","Urmărește mașina","Track a car"],
    f_all:["Все","Toate","All"], f_soon:["Скоро торги","Curând","Soon"], f_sold:["Продано","Vândute","Sold"], f_nodate:["Без даты","Fără dată","No date"],
    sort_date:["По дате торгов","După data licitației","By auction date"], sort_add:["Сначала новые","Cele mai noi","Newest first"],
    src_kr:["Корея","Coreea","Korea"], src_ca:["Канада","Canada","Canada"], cat_chip:["Целая машина","Mașină întreagă","Intact car"], f_cat:["Целые авто","Mașini întregi","Intact cars"], c_price:["Цена","Preț","Price"], c_year:["Год","An","Year"], km_u:["км","km","km"],
    fav_e_h:["В избранном пока пусто","Încă nu ai favorite","No favourites yet"], fav_e_p:["Нажмите ♡ на карточке лота — он появится здесь, со ставкой и обратным отсчётом.","Apasă ♡ pe cardul unui lot — apare aici, cu oferta și numărătoarea inversă.","Tap ♡ on a lot card — it will appear here with the live bid and countdown."], fav_go:["Открыть каталог","Deschide catalogul","Open the catalog"],
    bid:["Ставка","Ofertă","Bid"], buynow:["Выкуп","Cumpărare","Buy Now"], when:["Торги","Licitație","Auction"], odo:["Пробег","Rulaj","Mileage"], sold_for:["Продан","Vândut","Sold"], final:["Финал","Final","Final"],
    nodate:["Дата не назначена","Dată nealocată","No date yet"], live_now:["Идут торги","În desfășurare","Live now"], ended:["Торги прошли","Încheiat","Ended"], in_:["через","peste","in"], d:["д","z","d"], h:["ч","h","h"], m:["мин","min","min"],
    open_lot:["Открыть лот","Deschide lotul","Open lot"], note:["Заметка","Notiță","Note"], note_ph:["Ваша заметка к этому лоту…","Notița ta pentru acest lot…","Your note for this lot…"], saved:["Сохранено","Salvat","Saved"],
    follow:["Следить","Urmărește","Follow"], unfollow:["Не следить","Nu mai urmări","Unfollow"], remove:["Убрать","Elimină","Remove"], add_fav:["В избранное","La favorite","Add to favourites"],
    cars_h:["Мои машины","Mașinile mele","My cars"], cars_p:["Введите VIN или номер лота — подтянем статус доставки, этапы и ожидаемую дату в Кишинёве.","Introdu VIN sau numărul lotului — aducem statusul livrării, etapele și data estimată la Chișinău.","Enter a VIN or lot number — we’ll pull delivery status, stages and the expected date in Chișinău."],
    cars_ph:["VIN (17 символов) или номер лота","VIN (17 caractere) sau numărul lotului","VIN (17 characters) or lot number"], cars_add:["Добавить","Adaugă","Add"],
    cars_bad:["Укажите VIN из 17 символов или номер лота (6–9 цифр).","Introdu un VIN de 17 caractere sau un număr de lot (6–9 cifre).","Enter a 17-character VIN or a 6–9 digit lot number."], cars_nf:["Машина не найдена в трекинге. Проверьте VIN или номер лота.","Mașina nu a fost găsită. Verifică VIN-ul sau lotul.","Car not found in tracking. Check the VIN or lot number."], cars_dup:["Эта машина уже в списке.","Mașina este deja în listă.","This car is already in the list."], cars_lim:["Достигнут лимит машин.","Limita de mașini atinsă.","Car limit reached."],
    cars_e:["Пока нет машин. Добавьте VIN — и следите за доставкой отсюда.","Nu ai mașini încă. Adaugă un VIN și urmărește livrarea de aici.","No cars yet. Add a VIN and follow delivery from here."],
    eta:["Ожидаем в Кишинёве","Ajunge la Chișinău","Expected in Chișinău"], det:["Подробнее и фото","Detalii și poze","Details & photos"], loading:["Загрузка…","Se încarcă…","Loading…"], trk_fail:["Статус пока недоступен","Statusul nu este disponibil","Status unavailable"], proc:["В обработке","În procesare","Processing"], deliv:["Доставлен в Кишинёв","Livrat la Chișinău","Delivered to Chișinău"], enr:["В пути до Кишинёва","În drum spre Chișinău","On the way to Chișinău"],
    st_Car_won:["Куплен","Cumpărat","Bought"], st_Left_auction:["Выехал с аукциона","A plecat de la licitație","Left auction"], st_Delivered_to_loading_place:["На складе","La depozit","At warehouse"], st_Loading:["Погружен","Încărcat","Loaded"], st_Arrival:["Порт Клайпеда","Portul Klaipeda","Klaipeda port"], st_Chisinau:["Кишинёв","Chișinău","Chișinău"],
    subs_h:["Подписки на лоты и поиски","Abonamente la loturi și căutări","Lot & search subscriptions"], subs_e:["Подписок пока нет. Нажмите 🔔 на лоте или «Уведомлять о новых» в каталоге — сообщения придут в Telegram.","Nu ai abonamente. Apasă 🔔 pe un lot sau „Notifică” în catalog — mesajele vin în Telegram.","No subscriptions yet. Tap 🔔 on a lot or “Notify me” in the catalog — messages arrive in Telegram."],
    sub_lot:["Лот","Lot","Lot"], sub_search:["Поиск","Căutare","Search"], sub_del:["Удалить","Șterge","Delete"], subs_need:["Подключите Telegram, чтобы получать уведомления о торгах и новых лотах.","Conectează Telegram ca să primești notificări despre licitații și loturi noi.","Connect Telegram to get alerts about auctions and new lots."],
    prefs_h:["О чём сообщать","Despre ce să anunțăm","What to notify about"], p_date:["Назначена дата торгов","Data licitației stabilită","Auction date set"], p_timed:["Лот стал Timed","Lotul a devenit Timed","Lot went Timed"], p_day:["В день торгов","În ziua licitației","On auction day"], p_hour:["За час до торгов","Cu o oră înainte","One hour before"], p_buynow:["Появился Buy Now","A apărut Buy Now","Buy Now appeared"], p_play:["Торги идут, итог (продан / нет)","Licitația rulează, rezultatul","Auction live and result"],
    rec_h:["Недавно смотрели","Vizualizate recent","Recently viewed"], rec_e:["Лоты, которые вы открывали, появятся здесь.","Loturile deschise apar aici.","Lots you open will appear here."], rec_clear:["Очистить","Șterge istoricul","Clear"],
    ap_h:["Подборка по моим интересам","Selecție după interesele mele","Picks based on my interests"], ap_d:["Раз в день пришлём до 3 лотов, похожих на то, что вы смотрели и добавили в избранное — в Telegram и в раздел «Подборки». Выключается в любой момент.","O dată pe zi vă trimitem până la 3 loturi asemănătoare cu ce ați văzut sau ați adăugat la favorite — în Telegram și în secțiunea «Selecții». Se oprește oricând.","Once a day we send up to 3 lots similar to what you viewed or favorited — in Telegram and in «Picks». You can turn it off anytime."], ap_on:["Присылать подборку","Trimite selecția","Send picks"], ap_off:["Выключить","Oprește","Turn off"], ap_st_on:["Включено","Activat","On"], ap_st_off:["Выключено","Dezactivat","Off"],
    push_h:["Уведомления на устройстве","Notificări pe dispozitiv","Notifications on this device"], push_d:["Торги, статусы доставки и подборки менеджера — сообщением на телефон или компьютер, даже без Telegram.","Licitații, statusuri de livrare și selecții de la manager — direct pe telefon sau computer, chiar și fără Telegram.","Auctions, delivery statuses and manager picks — straight to your phone or computer, even without Telegram."],
    push_on:["Включить","Activează","Turn on"], push_off:["Выключить","Dezactivează","Turn off"], push_test:["Проверить","Testează","Send a test"],
    push_st_on:["Включены на этом устройстве","Activate pe acest dispozitiv","On for this device"], push_st_off:["Выключены","Dezactivate","Off"],
    push_denied:["Уведомления запрещены в настройках браузера — разрешите их для apexauto.md.","Notificările sunt blocate în setările browserului — permite-le pentru apexauto.md.","Notifications are blocked in your browser settings — allow them for apexauto.md."],
    push_ios:["На iPhone сначала добавьте сайт на экран «Домой»: Поделиться → «На экран Домой», потом откройте его оттуда.","Pe iPhone adaugă mai întâi site-ul pe ecranul principal: Partajare → „Adaugă pe ecranul principal”, apoi deschide-l de acolo.","On iPhone, first add the site to your Home Screen: Share → “Add to Home Screen”, then open it from there."],
    push_unsup:["Этот браузер не поддерживает push-уведомления.","Acest browser nu suportă notificări push.","This browser doesn't support push notifications."],
    push_need:["Сначала подключите Telegram — это ваш вход в кабинет.","Mai întâi conectează Telegram — este accesul în cont.","Connect Telegram first — it's your sign-in."],
    push_err:["Не получилось включить. Попробуйте ещё раз.","Nu a reușit. Încearcă din nou.","Couldn't turn on. Try again."], push_sent:["Отправили проверочное уведомление","Am trimis o notificare de test","Test notification sent"],
    set_h:["Настройки и вход","Setări și autentificare","Settings & sign-in"], set_dev_h:["Как войти с другого устройства","Cum intri de pe alt dispozitiv","Sign in on another device"], set_dev:["Откройте этот кабинет на новом устройстве → «Подключить Telegram» → «Start» в боте. Те же данные появятся автоматически.","Deschide acest cont pe noul dispozitiv → „Conectează Telegram” → „Start” în bot. Aceleași date apar automat.","Open this page on the new device → “Connect Telegram” → “Start” in the bot. The same data appears automatically."],
    ref_h:["Пригласите друга","Invită un prieten","Invite a friend"],
    ref_p:["Поделитесь своей ссылкой. Когда друг оставит заявку по ней, менеджер увидит, что он от вас, и учтёт это в условиях для вас обоих.","Distribuie linkul tău. Când un prieten lasă o cerere prin el, managerul vede că vine de la tine și ține cont în condițiile pentru amândoi.","Share your link. When a friend sends a request through it, the manager will see they came from you and take it into account for both of you."],
    ref_copy:["Скопировать ссылку","Copiază linkul","Copy link"], ref_share:["Поделиться","Distribuie","Share"], ref_ok:["Ссылка скопирована","Link copiat","Link copied"],
    ref_hits:["Заявок по вашей ссылке","Cereri prin linkul tău","Requests via your link"],
    ref_msg:["Привезу авто из США, Канады и Кореи под ключ в Молдову — вот ссылка на Apex Auto:","Aduc mașini din SUA, Canada și Coreea la cheie în Moldova — iată linkul Apex Auto:","Cars from the USA, Canada and Korea, turnkey to Moldova — here is the Apex Auto link:"],
    set_out:["Выйти на этом устройстве","Ieși de pe acest dispozitiv","Sign out on this device"], set_out_d:["Данные на сервере останутся, с устройства будут убраны токен и локальные копии.","Datele de pe server rămân; de pe dispozitiv se șterg tokenul și copiile locale.","Server data stays; the token and local copies are removed from this device."],
    set_wipe:["Удалить все мои данные","Șterge toate datele mele","Delete all my data"], set_wipe_d:["Удалит избранное, заметки, список машин и историю просмотров на сервере и на этом устройстве.","Șterge favoritele, notițele, mașinile și istoricul de pe server și de pe acest dispozitiv.","Removes favourites, notes, cars and history from the server and this device."],
    confirm_out:["Выйти из кабинета на этом устройстве?","Ieși din cont pe acest dispozitiv?","Sign out on this device?"], confirm_wipe:["Удалить ВСЕ данные кабинета? Это нельзя отменить.","Ștergi TOATE datele? Nu se poate anula.","Delete ALL account data? This cannot be undone."], done:["Готово","Gata","Done"],
    mgr:["Менеджер","Manager","Manager"],
    nx_h:["Что дальше","Ce urmează","What’s next"],
    nx_Car_won:["Оплачиваем лот и организуем вывоз с площадки автовозом до порта.","Plătim lotul și organizăm transportul din parcare până în port.","We pay for the lot and arrange the truck to the port."],
    nx_Left_auction:["Машина едет на склад в порту, затем её погрузят в контейнер.","Mașina merge la depozitul din port, apoi se încarcă în container.","The car is heading to the port warehouse, then it is loaded into a container."],
    nx_Delivered_to_loading_place:["Машина на складе: ждёт формирования и погрузки контейнера.","Mașina e la depozit: așteaptă formarea și încărcarea containerului.","The car is at the warehouse waiting for the container to be loaded."],
    nx_Loading:["Контейнер отправится на судно, дальше — морской переход до Клайпеды.","Containerul pleacă pe navă, urmează traversarea mării până la Klaipeda.","The container sails next — sea crossing to Klaipeda."],
    nx_Arrival:["Машина в Клайпеде: оформляем документы и везём в Кишинёв (≈ 2 недели).","Mașina e la Klaipeda: pregătim actele și o aducem la Chișinău (≈ 2 săptămâni).","The car is in Klaipeda: paperwork, then transport to Chișinău (≈ 2 weeks)."],
    nx_Chisinau:["Растаможка и выдача: менеджер свяжется с вами о времени.","Vămuire și predare: managerul te contactează pentru oră.","Customs clearance and handover: the manager will contact you about the time."],
    exp_csv:["Скачать CSV","Descarcă CSV","Download CSV"], exp_copy:["Копировать список","Copiază lista","Copy list"], exp_ok:["Список скопирован","Lista a fost copiată","List copied"],
    p_digest:["Утренняя сводка по избранному","Rezumat de dimineață despre favorite","Morning digest of my favourites"],
    t_deals:["Мои сделки","Tranzacțiile mele","My orders"],
    dl_h:["Мои сделки","Tranzacțiile mele","My orders"],
    dl_ics:["📅 Добавить выдачу в календарь","📅 Adaugă predarea în calendar","📅 Add handover to calendar"],
    dl_ics_ev:["Выдача авто","Predarea mașinii","Car handover"],
    dl_verify_h:["Подтвердите номер телефона","Confirmă numărul de telefon","Confirm your phone number"],
    dl_verify_p:["Менеджер заводит вашу сделку по номеру телефона. Нажмите кнопку, затем в Telegram — «Поделиться номером»: Telegram передаёт только ваш собственный номер. После этого здесь появятся этапы, фото и документы по вашей машине.","Managerul creează tranzacția după numărul de telefon. Apasă butonul, apoi în Telegram — „Trimite numărul”: Telegram trimite doar propriul număr. Apoi apar aici etapele, pozele și documentele.","Your manager creates the order by phone number. Tap the button, then “Share my number” in Telegram — Telegram only shares your own number. Stages, photos and documents will then appear here."],
    dl_verify_b:["Подтвердить номер в Telegram","Confirmă numărul în Telegram","Confirm number in Telegram"],
    dl_wait:["Ждём подтверждения в Telegram…","Așteptăm confirmarea în Telegram…","Waiting for confirmation in Telegram…"],
    dl_none_h:["Сделок пока нет","Nu ai tranzacții încă","No orders yet"],
    dl_none_p:["Как только менеджер оформит вашу покупку, она появится здесь: этапы, фото, документы и платежи. Об изменениях бот напишет вам в Telegram.","De îndată ce managerul înregistrează achiziția, apare aici: etape, poze, documente și plăți. Botul te anunță în Telegram.","As soon as your manager registers your purchase it will appear here: stages, photos, documents and payments. The bot will message you in Telegram."],
    dl_need_tg:["Подключите Telegram, чтобы увидеть свои сделки.","Conectează Telegram ca să vezi tranzacțiile.","Connect Telegram to see your orders."],
    dl_stage:["Этап","Etapa","Stage"], dl_eta:["Ожидаемая выдача","Predare estimată","Expected handover"], dl_pay:["Оплата","Plată","Payment"], dl_paid:["Оплачено","Plătit","Paid"], dl_left:["Осталось","Rămas","Left to pay"], dl_total:["Сумма сделки","Total tranzacție","Order total"],
    dl_calc_h:["Доставка и таможня","Livrare și vamă","Delivery and customs"], dl_land:["Доставка по США","Livrare în SUA","Delivery in the USA"], dl_sea:["Море и дорога до Кишинёва","Mare și drum până la Chișinău","Sea and road to Chișinău"], dl_disc:["Скидка","Reducere","Discount"], dl_ship_total:["Итого доставка","Total livrare","Delivery total"], dl_customs:["Таможенные платежи","Taxe vamale","Customs duties"], dl_broker:["Брокер и утиль сбор","Broker și taxa de reciclare","Broker and recycling fee"], dl_lei_total:["Итого в леях","Total în lei","Total in lei"], dl_rate:["Курс","Curs","Rate"], dl_calc_p:["Расчёт подготовил менеджер. Точные суммы подтвердит менеджер при оформлении.","Calculul este pregătit de manager. Sumele exacte le confirmă managerul.","Prepared by your manager. Exact amounts are confirmed by the manager."],
    dl_photos:["Фото","Poze","Photos"], dl_docs:["Документы","Documente","Documents"], dl_tl:["История событий","Istoric evenimente","Event history"], dl_upd:["Обновлено","Actualizat","Updated"], dl_nodb:["Сделки пока недоступны — база настраивается.","Tranzacțiile nu sunt disponibile încă — baza se configurează.","Orders are not available yet — database is being set up."],
    dl_s_bought:["Куплен","Cumpărat","Bought"], dl_s_paid:["Оплачен","Plătit","Paid"], dl_s_pickup:["Вывоз","Ridicare","Pickup"], dl_s_port:["Порт","Port","Port"], dl_s_sea:["В море","Pe mare","At sea"], dl_s_klaipeda:["Клайпеда","Klaipeda","Klaipeda"], dl_s_road:["В пути","În drum","On road"], dl_s_customs:["Таможня","Vamă","Customs"], dl_s_ready:["Готова","Gata","Ready"], dl_s_done:["Выдана","Predată","Handed over"],
    dl_f_bought:["Куплен на аукционе","Cumpărat la licitație","Bought at auction"], dl_f_paid:["Лот оплачен","Lot plătit","Lot paid"], dl_f_pickup:["Вывоз с площадки","Ridicare din parcare","Pickup from the yard"], dl_f_port:["На складе в порту","La depozitul din port","At the port warehouse"], dl_f_sea:["В море","Pe mare","At sea"], dl_f_klaipeda:["В порту Клайпеда","În portul Klaipeda","In Klaipeda port"], dl_f_road:["В пути в Кишинёв","În drum spre Chișinău","On the way to Chișinău"], dl_f_customs:["Растаможка","Vămuire","Customs clearance"], dl_f_ready:["Готова к выдаче","Gata de predare","Ready for handover"], dl_f_done:["Выдана","Predată","Handed over"],
    gd_h:["Ориентир ставки","Reper de ofertă","Bid guide"],
    gd_low:["Ставка ниже ориентира","Oferta sub reper","Bid below guide"], gd_in:["Ставка в пределах ориентира","Oferta în limita reperului","Bid within guide"], gd_high:["Ставка выше ориентира","Oferta peste reper","Bid above guide"],
    gd_note:["По продажам похожих лотов. Это ориентир, а не гарантия.","După vânzările unor loturi similare. Este un reper, nu o garanție.","Based on sales of similar lots. A guide, not a guarantee."],
    p_cars:["Этапы доставки моих машин","Etapele livrării mașinilor mele","Delivery stages of my cars"],
    hello:["Привет, ","Salut, ","Hi, "],
    feed_h:["Что нового с прошлого визита","Noutăți de la ultima vizită","What’s new since your last visit"],
    feed_bid:["ставка выросла","oferta a crescut","bid went up"], feed_sold:["лот продан","lot vândut","lot sold"], feed_date:["назначена дата торгов","data licitației stabilită","auction date set"],
    feed_moved:["торги перенесены на","licitația mutată pe","auction moved to"], feed_buy:["появился выкуп","a apărut Buy Now","Buy Now appeared"], feed_clear:["Скрыть","Ascunde","Dismiss"],
    cmp:["Сравнить","Compară","Compare"], cmp_h:["Сравнение лотов","Compararea loturilor","Lot comparison"], cmp_n:["Выбрано","Selectate","Selected"], cmp_go:["Сравнить выбранные","Compară selecția","Compare selected"], cmp_max:["Можно сравнить до 4 лотов.","Poți compara până la 4 loturi.","You can compare up to 4 lots."], cmp_min:["Выберите хотя бы 2 лота.","Alege cel puțin 2 loturi.","Pick at least 2 lots."], cmp_close:["Закрыть","Închide","Close"],
    cf_year:["Год","An","Year"], cf_odo:["Пробег","Rulaj","Mileage"], cf_bid:["Текущая ставка","Oferta curentă","Current bid"], cf_buy:["Выкуп","Cumpărare","Buy Now"], cf_acv:["Оценка аукциона (ACV)","Evaluare licitație (ACV)","Auction value (ACV)"], cf_rep:["Оценка ремонта","Estimare reparație","Repair estimate"],
    t_picks:["Подборки","Selecții","Picks"],
    pk_h:["Подборки от менеджера","Selecții de la manager","Picks from your manager"],
    pk_ov:["Менеджер подобрал для вас","Managerul a ales pentru tine","Your manager picked for you"],
    pk_all:["Все подборки","Toate selecțiile","All picks"],
    pk_e_h:["Пока нет подборок","Nicio selecție încă","No picks yet"],
    pk_e_p:["Когда менеджер найдёт для вас интересные лоты, они появятся здесь — и придёт сообщение в Telegram.","Când managerul găsește loturi potrivite pentru tine, apar aici — și primești un mesaj în Telegram.","When your manager finds good lots for you, they appear here — and you get a Telegram message."],
    pk_need:["Подключите Telegram, чтобы получать подборки от менеджера.","Conectează Telegram ca să primești selecții de la manager.","Connect Telegram to receive picks from your manager."],
    pk_new:["Новое","Nou","New"], pk_from:["От менеджера","De la manager","From your manager"],
    pk_like:["Нравится","Îmi place","Like it"], pk_no:["Не подходит","Nu mi se potrivește","Not for me"], pk_disc:["Обсудить","De discutat","Let’s talk"],
    pk_note_ph:["Комментарий менеджеру (необязательно)…","Comentariu pentru manager (opțional)…","Comment for your manager (optional)…"],
    pk_sent:["Менеджер получил ваш ответ","Managerul a primit răspunsul","Your manager got your answer"],
    pk_nodb:["Подборки пока недоступны — база настраивается.","Selecțiile nu sunt disponibile încă — baza se configurează.","Picks are not available yet — database is being set up."],
    pf_h:["Мои данные","Datele mele","My details"],
    pf_p:["Эти данные видит менеджер Apex Auto — чтобы связаться с вами и подбирать подходящие машины.","Aceste date le vede managerul Apex Auto — ca să te contacteze și să aleagă mașini potrivite.","Your Apex Auto manager sees these details — to contact you and pick suitable cars."],
    pf_name:["Имя","Nume","Name"], pf_city:["Город","Oraș","City"], pf_phone:["Телефон","Telefon","Phone"],
    pf_name_ph:["Как к вам обращаться","Cum să te strigăm","How should we call you"], pf_city_ph:["Например, Кишинёв","De exemplu, Chișinău","For example, Chișinău"], pf_phone_ph:["+373 …","+373 …","+373 …"],
    pf_save:["Сохранить","Salvează","Save"],
    onb_h:["Давайте познакомимся","Să ne cunoaștem","Let’s get acquainted"],
    onb_p:["Укажите, как к вам обращаться, и номер телефона — менеджер сразу будет знать, с кем говорит, и сможет быстро помочь с машиной.","Spune cum să te strigăm și numărul de telefon — managerul va ști imediat cu cine vorbește și te va ajuta rapid cu mașina.","Tell us your name and phone number — the manager will know who they are talking to and can help with your car faster."],
    onb_go:["Сохранить","Salvează","Save"],
    pf_ver:["Номер подтверждён в Telegram","Număr confirmat în Telegram","Number confirmed in Telegram"],
    pf_notver:["Номер для сделок подтверждается во вкладке «Мои сделки».","Numărul pentru tranzacții se confirmă în fila „Tranzacțiile mele”.","The number for orders is confirmed in the “My orders” tab."],
    pf_need:["Подключите Telegram, чтобы сохранить свои данные.","Conectează Telegram ca să-ți salvezi datele.","Connect Telegram to save your details."],
    pf_bad_phone:["Проверьте номер телефона.","Verifică numărul de telefon.","Please check the phone number."],
    cf_dmg:["Повреждение","Daune","Damage"], cf_doc:["Документ","Document","Title"], cf_eng:["Двигатель","Motor","Engine"], cf_fuel:["Топливо","Combustibil","Fuel"], cf_drv:["Привод","Tracțiune","Drive"], cf_loc:["Локация","Locație","Location"], cf_date:["Торги","Licitație","Auction"], cf_key:["Ключи","Chei","Keys"], cf_best:["лучшее значение","cea mai bună valoare","best value"]
  };
  function t(k){ var r = TX[k]; return r ? (r[LI] || r[0]) : k; }
  function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
  function $(sel, el){ return (el || root).querySelector(sel); }
  function $$(sel, el){ return Array.prototype.slice.call((el || root).querySelectorAll(sel)); }

  // ---------- хранилище ----------
  var K = {name:"apexCabNameV1", snap:"apexCabSnapV1", feed:"apexCabFeedV1", tok:"apexAlertTokenV1", fav:"apexFavsV1", note:"apexNotesV1", rec:"apexRecentV1", cars:"apexCabCarsV1", lots:"apexAlertLotsV1"};
  function ls(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }
  function lsSet(k, v){ try{ localStorage.setItem(k, v); }catch(e){} }
  function jget(k, d){ try{ var v = JSON.parse(ls(k) || "null"); return v == null ? d : v; }catch(e){ return d; } }
  function token(){ return ls(K.tok) || ""; }
  function cab(){ return window.apexCab || null; }

  var S = {
    bound:false, ready:true, connecting:false, url:"", bot:"", acct:null, acctLoaded:false, mailOn:false, viaMail:false, mailMode:"", acctMsg:"",
    name:"", profile:{name:"", city:"", phone:""}, tgName:"", phoneVerified:false, verifiedPhone:"", autopick:false, picks:null, band:{}, deals:null, dealsTries:0, feed:[], cmp:{}, favs:[], notes:{}, cars:[], recent:[], subs:[], prefs:{}, live:{}, track:{}, tab:"over", favFilter:"all", favSort:"date", booted:false, subsLoaded:false
  };
  function loadLocal(){
    S.name = ls(K.name) || "";
    var fm = jget(K.fav, {});
    S.favs = Object.keys(fm).reverse().map(function(id){ var o = fm[id] || {}; if(!o.id) o.id = id; return o; });
    S.notes = jget(K.note, {});
    var r = jget(K.rec, []); S.recent = Array.isArray(r) ? r : [];
    var c = jget(K.cars, []); S.cars = Array.isArray(c) ? c.filter(function(x){ return x && /^[A-HJ-NPR-Z0-9]{17}$/.test(x.vin || ""); }) : [];
  }
  function saveFavs(){
    var m = {}; S.favs.slice().reverse().forEach(function(f){ m[f.id] = f; });
    lsSet(K.fav, JSON.stringify(m));
  }
  function saveCars(){ lsSet(K.cars, JSON.stringify(S.cars)); }

  // ---------- форматирование ----------
  var LOC = LANG === "ro" ? "ro-RO" : LANG === "en" ? "en-GB" : "ru-RU";
  function money(n, ca){ n = Number(n) || 0; return n.toLocaleString("en-US").replace(/,/g, " ") + (ca ? " CAD" : " $"); }
  function isCa(l){ return /canada|,\s*(AB|BC|MB|NB|NL|NS|ON|PE|QC|SK)\b/i.test(String(l && l.location || "")); }
  function fmtDate(iso){
    var d = new Date(iso); if(isNaN(d.getTime())) return "";
    try{ return d.toLocaleString(LOC, {timeZone:"Europe/Chisinau", day:"numeric", month:"short", hour:"2-digit", minute:"2-digit"}); }catch(e){ return d.toISOString().slice(0, 16).replace("T", " "); }
  }
  function fmtDay(iso){
    var d = new Date(iso); if(isNaN(d.getTime())) return "";
    try{ return d.toLocaleDateString(LOC, {timeZone:"Europe/Chisinau", day:"numeric", month:"long", year:"numeric"}); }catch(e){ return String(iso).slice(0, 10); }
  }
  function left(ms){
    if(ms <= 0) return "";
    var m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if(d >= 1) return t("in_") + " " + d + " " + t("d") + (h % 24 ? " " + (h % 24) + " " + t("h") : "");
    if(h >= 1) return t("in_") + " " + h + " " + t("h") + " " + (m % 60) + " " + t("m");
    return t("in_") + " " + Math.max(1, m) + " " + t("m");
  }
  function lotUrl(id){
    var f = /^(kr|ca)-/.test(String(id)) ? (S.favs.filter(function(x){ return x.id === id; })[0] || S.recent.filter(function(x){ return x.id === id; })[0]) : null;
    if(f && f.url) return f.url;
    var mm = String(id).match(/^(kr|ca)-(.+)$/);
    if(mm) return (mm[1] === "ca" ? "/canada/" : "/korea/") + encodeURIComponent(mm[2]);
    return "/auctions/" + encodeURIComponent(id);
  }
  function img(l){ return l.image || (l.images && l.images[0]) || ""; }
  function titleOf(l){ return l.title || [l.year, l.make, l.model].filter(Boolean).join(" ") || l.id; }
  function aucName(l){ if(l.catalog) return t(l.src === "ca" ? "src_ca" : "src_kr"); return String(l.auction || String(l.id || "").split("-")[0] || "").toUpperCase(); }
  function ico(name){
    var P = {
      user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
      heart:'<path d="M12 21s-7-4.6-9.3-9.1C1.1 8.7 3 5.5 6.2 5.5c2 0 3.4 1.1 4.1 2.2h3.4c.7-1.1 2.1-2.2 4.1-2.2 3.2 0 5.1 3.2 3.5 6.4C19 16.4 12 21 12 21z"/>',
      bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
      car:'<path d="M5 17h14M3 13l2-6h14l2 6v4H3v-4z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/>',
      clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      trash:'<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/>',
      note:'<path d="M4 4h16v12l-4 4H4z"/><path d="M8 9h8M8 13h5"/>',
      out:'<path d="M9 21H5V3h4M16 17l5-5-5-5M21 12H9"/>',
      tg:'<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
      ok:'<path d="M20 6 9 17l-5-5"/>'
    };
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (P[name] || "") + "</svg>";
  }

  // ---------- сеть ----------
  function api(action, body){
    var opts = body ? {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body)} : {};
    var url = "/api/auctions?action=" + action + (body ? "" : "");
    return fetch(url, opts).then(function(r){ return r.json(); }).catch(function(){ return null; });
  }
  function getApi(action, qs){ return fetch("/api/auctions?action=" + action + (qs ? "&" + qs : "")).then(function(r){ return r.json(); }).catch(function(){ return null; }); }

  // ---------- подключение Telegram ----------
  var pollTimer = null;
  function stopPoll(){ if(pollTimer){ clearInterval(pollTimer); pollTimer = null; } }
  function refreshStatus(){
    if(!token()){ S.bound = false; return Promise.resolve(); }
    return getApi("alertstatus", "token=" + encodeURIComponent(token())).then(function(r){
      if(!r || !r.ok){ return; }
      if(r.exists === false){ S.bound = false; return; }
      S.bound = !!r.bound; S.viaMail = !!r.account; S.url = r.url || S.url; S.prefs = r.prefs || {}; S.subs = r.subs || []; S.subsLoaded = true;
    });
  }
  function startConnect(){
    if(S.connecting) return;
    S.connecting = true; render();
    var prep = (token() ? refreshStatus() : Promise.resolve()).then(function(){
      if(S.bound || (token() && S.url)) return;
      return api("alertlink", {lang:LANG}).then(function(r){
        if(r && r.ok && r.token){ lsSet(K.tok, r.token); S.url = r.url; }
        else throw new Error("link");
      });
    });
    Promise.resolve(prep).then(function(){
      if(S.bound){ S.connecting = false; return afterBound(); }
    }).then(function(){
      render();
      var tries = 0;
      stopPoll();
      pollTimer = setInterval(function(){
        tries++;
        refreshStatus().then(function(){
          if(S.bound){ stopPoll(); S.connecting = false; afterBound(); }
          else if(tries > 100){ stopPoll(); S.connecting = false; render(); }
        });
      }, 3000);
    }).catch(function(){ S.connecting = false; toast(t("c_err")); render(); });
  }
  function afterBound(){
    var c = cab();
    var p = c ? (c.setBound(true, true), c.pull(true)) : Promise.resolve(null);
    return Promise.resolve(p).then(function(r){
      if(r && r.ready === false) S.ready = false;
      applyLoad(r);
      loadRef();
      if(r && r.name){ lsSet(K.name, r.name); }
      if(r && r.items && r.items.car){
        var cars = r.items.car.map(function(it){ return {vin:it.key, label:(it.data && it.data.label) || "", addedAt:(it.data && it.data.addedAt) || it.t}; });
        if(cars.length || ls(K.cars) == null) lsSet(K.cars, JSON.stringify(cars));
      }
      loadLocal(); return refreshStatus();
    }).then(function(){ toast(t("done")); render(); refreshLive(); refreshTracks(); loadDeals(); loadPicks(); loadBands(); });
  }

  // ---------- живые данные по избранному ----------
  function refreshLive(){
    var ids = S.favs.map(function(f){ return f.id; }).concat(S.picks ? S.picks.list.map(function(p){ return p.lot_id; }) : []).filter(function(id, i, a){ return /^(copart|iaai)-\d+$/.test(id) && a.indexOf(id) === i; });
    if(!ids.length){ computeFeed(); return; }
    var pending = 0;
    for(var i = 0; i < ids.length; i += 30){
      pending++;
      (function(chunk){
        getApi("livebids", "ids=" + chunk.join(",")).then(function(r){
          if(r && r.items) Object.keys(r.items).forEach(function(id){ if(r.items[id]) S.live[id] = r.items[id]; });
          if(--pending === 0){ computeFeed(); }
          if(S.tab === "over" || S.tab === "fav") render(true);
        });
      })(ids.slice(i, i + 30));
    }
  }
  function merged(f){
    var lv = S.live[f.id], o = Object.assign({}, f);
    if(lv){
      if(lv.auctionDate !== undefined && lv.auctionDate !== "") o.auctionDate = lv.auctionDate;
      if(lv.currentBid) o.currentBid = lv.currentBid;
      if(lv.buyNow !== undefined) o.buyNow = lv.buyNow;
      if(lv.sold){ o.sold = true; o.finalBid = lv.finalBid; }
    }
    if(!o.sold && Number(o.statusId) === 6 && o.finalBid && Date.parse(o.auctionDate || "") < Date.now()){ o.sold = true; }
    return o;
  }
  function status(o){
    if(o.catalog) return {k:"cat", label:t("cat_chip")};
    var now = Date.now(), ts = Date.parse(o.auctionDate || "");
    if(o.sold) return {k:"sold", label:t("sold_for") + (o.finalBid ? " " + money(o.finalBid, isCa(o)) : "")};
    if(!isFinite(ts)) return {k:"nodate", label:t("nodate")};
    if(ts > now) return {k:ts - now < 48 * 3600e3 ? "soon" : "future", label:left(ts - now), ts:ts};
    if(now - ts < 3 * 3600e3) return {k:"live", label:t("live_now"), ts:ts};
    return {k:"ended", label:t("ended"), ts:ts};
  }


  // ---------- «Что нового»: сравниваем избранное с прошлым визитом ----------
  var prevSnap = jget(K.snap, null);
  function feedLoad(){ var a = jget(K.feed, []); return Array.isArray(a) ? a.filter(function(x){ return x && Date.now() - x.t < 3 * 86400e3; }) : []; }
  function computeFeed(){
    var out = feedLoad(), seen = {};
    out.forEach(function(x){ seen[x.id + "|" + x.k + "|" + (x.b || x.a || "")] = 1; });
    if(prevSnap){
      S.favs.forEach(function(f){
        var o = merged(f), p = prevSnap[f.id]; if(!p) return;
        var bid = Number(o.currentBid) || 0, add = [];
        if(o.sold && !p.sold) add.push({k:"sold", a:o.finalBid || bid});
        else{
          if(bid > 0 && bid > (p.bid || 0) && (p.bid || 0) > 0) add.push({k:"bid", a:p.bid, b:bid});
          if(o.auctionDate && !p.date) add.push({k:"date", a:o.auctionDate});
          else if(o.auctionDate && p.date && isFinite(Date.parse(o.auctionDate)) && Math.abs(Date.parse(o.auctionDate) - Date.parse(p.date)) > 3600e3) add.push({k:"moved", a:o.auctionDate});
          if(Number(o.buyNow) > 0 && !p.buyNow) add.push({k:"buy", a:o.buyNow});
        }
        add.forEach(function(x){
          var key = f.id + "|" + x.k + "|" + (x.b || x.a || "");
          if(seen[key]) return; seen[key] = 1;
          out.unshift({id:f.id, t:Date.now(), title:titleOf(o), ca:isCa(o), k:x.k, a:x.a, b:x.b});
        });
      });
    }
    S.feed = out.slice(0, 12);
    lsSet(K.feed, JSON.stringify(S.feed));
    var m = {};
    S.favs.forEach(function(f){ var o = merged(f); m[f.id] = {bid:Number(o.currentBid) || 0, date:o.auctionDate || "", sold:!!o.sold, buyNow:Number(o.buyNow) || 0}; });
    lsSet(K.snap, JSON.stringify(m));
  }
  function feedText(x){
    var ca = x.ca;
    if(x.k === "bid") return t("feed_bid") + ": " + money(x.a, ca) + " → " + money(x.b, ca);
    if(x.k === "sold") return t("feed_sold") + (x.a ? " · " + money(x.a, ca) : "");
    if(x.k === "date") return t("feed_date") + ": " + fmtDate(x.a);
    if(x.k === "moved") return t("feed_moved") + " " + fmtDate(x.a);
    return t("feed_buy") + ": " + money(x.a, ca);
  }


  // ---------- «Мои сделки» ----------
  var DSTAGES = ["bought","paid","pickup","port","sea","klaipeda","road","customs","ready","done"];
  var dealPoll = null;
  function loadDeals(){
    if(!token() || !S.bound) return Promise.resolve();
    return getApi("cabdeals", "token=" + encodeURIComponent(token())).then(function(r){
      if(!r || !r.ok) return;
      S.deals = {verified:!!r.verified, list:r.deals || [], noTable:r.reason === "no_table"};
      if(S.deals.verified && dealPoll){ clearInterval(dealPoll); dealPoll = null; toast(t("done")); }
      if(S.tab === "deals" || S.tab === "over") render(true);
    });
  }
  // Ответ cabload: профиль, подтверждённый телефон, имя из Telegram
  function applyLoad(r){
    if(!r) return;
    if(r.profile) S.profile = {name:r.profile.name || "", city:r.profile.city || "", phone:r.profile.phone || ""};
    S.tgName = r.tgName || S.tgName; S.phoneVerified = !!r.phoneVerified; S.verifiedPhone = r.verifiedPhone || ""; S.autopick = !!r.autopick;
  }

  // ---------- Подборки от менеджера ----------
  function loadPicks(){
    if(!token() || !S.bound) return Promise.resolve();
    return getApi("cabpicks", "token=" + encodeURIComponent(token())).then(function(r){
      if(!r || !r.ok) return;
      S.picks = {list:r.picks || [], noTable:r.reason === "no_table"};
      if(S.tab === "picks") markPicksSeen();
      render(true);
      refreshLive();
    });
  }
  function unseenPicks(){ return S.picks ? S.picks.list.filter(function(p){ return !p.seen_at; }) : []; }
  var seenTimer = null;
  function markPicksSeen(){
    var list = unseenPicks(); if(!list.length || seenTimer) return;
    seenTimer = setTimeout(function(){
      seenTimer = null;
      list.forEach(function(p){ api("cabpickreact", {token:token(), id:p.id, seen:true}); p.seen_at = new Date().toISOString(); });
      render(true);
    }, 2500);
  }
  function pickLot(p){ return merged(Object.assign({}, p.data || {}, {id:p.lot_id})); }
  function pickCard(p){
    var o = pickLot(p), st = status(o), ca = isCa(o), pic = img(o), id = o.id;
    var rows = "";
    if(!o.sold && Number(o.currentBid) > 0) rows += '<div><span>' + t("bid") + '</span><b>' + money(o.currentBid, ca) + '</b></div>';
    if(!o.sold && Number(o.buyNow) > 0) rows += '<div><span>' + t("buynow") + '</span><b>' + money(o.buyNow, ca) + '</b></div>';
    if(o.sold && o.finalBid) rows += '<div><span>' + t("final") + '</span><b>' + money(o.finalBid, ca) + '</b></div>';
    if(o.auctionDate && isFinite(Date.parse(o.auctionDate))) rows += '<div><span>' + t("when") + '</span><b>' + esc(fmtDate(o.auctionDate)) + '</b></div>';
    if(o.odometerText) rows += '<div><span>' + t("odo") + '</span><b>' + esc(o.odometerText) + '</b></div>';
    var rx = function(v, k){ return '<button type="button" class="cabIcoBtnV1 cabRx-' + v + (p.reaction === v ? " on" : "") + '" data-act="pkreact" data-id="' + p.id + '" data-v="' + v + '" aria-pressed="' + (p.reaction === v) + '">' + t(k) + '</button>'; };
    var isFav = !!findFav(id);
    return '<article class="cabCardV1 cabPickV1' + (p.seen_at ? "" : " isNew") + '" data-id="' + esc(id) + '">' +
      '<a class="cabPicV1" href="' + lotUrl(id) + '">' + (pic ? '<img src="' + esc(pic) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") +
      '<span class="cabAucV1">' + esc(aucName(o)) + '</span><span class="cabChipV1 is-' + st.k + '">' + esc(st.label) + '</span>' + (p.seen_at ? "" : '<span class="cabNewV1">' + t("pk_new") + '</span>') + '</a>' +
      '<div class="cabBodyV1"><a class="cabTitleV1" href="' + lotUrl(id) + '">' + esc(titleOf(o)) + '</a>' + (o.vin ? '<div class="cabVinV1">' + esc(o.vin) + '</div>' : "") +
      (p.note ? '<div class="cabPickNoteV1"><b>' + t("pk_from") + '</b><span>' + esc(p.note) + '</span></div>' : "") +
      '<div class="cabRowsV1">' + rows + '</div>' + bandRow(o) +
      '<div class="cabRxV1">' + rx("like", "pk_like") + rx("no", "pk_no") + rx("discuss", "pk_disc") + '</div>' +
      '<textarea class="cabPkNoteV1" data-pknote="' + p.id + '" rows="2" maxlength="400" placeholder="' + esc(t("pk_note_ph")) + '">' + esc(p.reaction_note || "") + '</textarea>' +
      '<div class="cabActsV1"><a class="cabIcoBtnV1" href="' + lotUrl(id) + '">' + t("open_lot") + '</a><button type="button" class="cabIcoBtnV1' + (isFav ? " on" : "") + '" data-act="pkfav" data-id="' + esc(id) + '" aria-pressed="' + isFav + '">' + ico("heart") + '<span>' + t("add_fav") + '</span></button></div>' +
      '</div></article>';
  }
  function panePicks(){
    if(!S.bound) return '<section class="cabBoxV1"><h2>' + t("pk_h") + '</h2><p class="cabMutedV1">' + t("pk_need") + '</p><button type="button" class="cabBtnV1" data-act="connect">' + t("c_btn") + '</button></section>';
    if(!S.picks) return '<p class="cabMutedV1 cabPadV1">' + t("loading") + '</p>';
    if(S.picks.noTable) return '<section class="cabBoxV1"><p class="cabMutedV1">' + t("pk_nodb") + '</p></section>';
    if(!S.picks.list.length) return empty(t("pk_e_h"), t("pk_e_p"), "", "");
    return '<div class="cabCardsV1">' + S.picks.list.map(pickCard).join("") + '</div>';
  }
  function reactPick(id, v, b){
    var pk = S.picks && S.picks.list.filter(function(x){ return x.id === id; })[0]; if(!pk) return;
    var next = pk.reaction === v ? "" : v;
    var ta = root.querySelector('[data-pknote="' + id + '"]'), note = ta ? ta.value : "";
    api("cabpickreact", {token:token(), id:id, reaction:next, note:note}).then(function(r){
      if(!r || !r.ok) return;
      pk.reaction = next || null; pk.reaction_note = next ? note : null; pk.seen_at = pk.seen_at || new Date().toISOString();
      if(next) toast(t("pk_sent")); render();
    });
  }

  function verifyUrl(){ return String(S.url || "").replace(/\?start=/, "?start=ph_"); }
  function startDealPoll(){
    if(dealPoll) return;
    var tries = 0;
    dealPoll = setInterval(function(){ if(++tries > 100){ clearInterval(dealPoll); dealPoll = null; return; } /* alertstatus заодно опрашивает Telegram (getUpdates) — без него бот отвечает только по крону раз в 3 мин */ getApi("alertstatus", "token=" + encodeURIComponent(token())).catch(function(){}).then(loadDeals); }, 3000);
  }
  function money0(n){ return Number(n || 0).toLocaleString("en-US").replace(/,/g, " ") + " $"; }
  function lei(n){ return Number(n || 0).toLocaleString("en-US").replace(/,/g, " ") + " " + ({ru:"лей", ro:"lei", en:"MDL"}[LANG] || "MDL"); }
  function calcBlock(c){
    if(!c) return "";
    var land = Number(c.land_usd) || 0, sea = Number(c.sea_usd) || 0, cus = Number(c.customs_mdl) || 0, brk = Number(c.broker_mdl) || 0;
    var disc = c.discount_on ? Math.min(Number(c.discount_usd) || 0, land + sea) : 0, rate = Number(c.usd_mdl) || 0;
    if(!(land || sea || cus || brk)) return "";
    var row = function(k, v, cls){ return '<div class="cabCalcRowV1' + (cls ? " " + cls : "") + '"><span>' + k + '</span><b>' + v + '</b></div>'; };
    var ship = "";
    if(land || sea){
      ship = (land ? row(t("dl_land"), money0(land)) : "") + (sea ? row(t("dl_sea"), money0(sea)) : "") +
        (disc ? row(t("dl_disc") + (c.note ? " · " + esc(c.note) : ""), "−" + money0(disc), "isDisc") : "") +
        row(t("dl_ship_total"), money0(land + sea - disc), "isSum");
    }
    var lei2 = "";
    if(cus || brk){
      var approx = rate && cus ? ' <em>≈ ' + money0(Math.round(cus / rate)) + '</em>' : "";
      lei2 = (cus ? row(t("dl_customs"), lei(cus) + approx) : "") + (brk ? row(t("dl_broker"), lei(brk)) : "") +
        (cus && brk ? row(t("dl_lei_total"), lei(cus + brk), "isSum") : "");
    }
    return '<div class="cabCalcV1"><div class="cabCalcHeadV1"><b>' + t("dl_calc_h") + '</b>' + (rate ? '<small>' + t("dl_rate") + ' 1 $ = ' + rate + ' ' + ({ru:"лей", ro:"lei", en:"MDL"}[LANG] || "MDL") + '</small>' : "") + '</div>' + ship + lei2 + '<p class="cabMutedV1">' + t("dl_calc_p") + '</p></div>';
  }
  // .ics на дату выдачи (целый день + напоминание за сутки), собирается в браузере
  function downloadIcs(id){
    var d = (S.deals && S.deals.list || []).filter(function(x){ return String(x.id) === String(id); })[0];
    if(!d || !d.eta) return;
    var day = String(d.eta).replace(/-/g, "");
    var nxt = new Date(String(d.eta) + "T00:00:00Z"); nxt.setUTCDate(nxt.getUTCDate() + 1);
    var end = nxt.toISOString().slice(0, 10).replace(/-/g, "");
    var esc2 = function(s){ return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); };
    var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Apex Auto//Cabinet//RU", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
      "UID:deal-" + d.id + "-" + day + "@apexauto.md", "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, ""),
      "DTSTART;VALUE=DATE:" + day, "DTEND;VALUE=DATE:" + end,
      "SUMMARY:" + esc2(t("dl_ics_ev") + ": " + d.title),
      "DESCRIPTION:" + esc2((d.next_step ? d.next_step + "\n" : "") + "https://apexauto.md/cabinet#deals"),
      "LOCATION:" + esc2("Strada Bucovinei 9F, Chișinău"),
      "BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY", "DESCRIPTION:" + esc2(t("dl_ics_ev") + ": " + d.title), "END:VALARM", "END:VEVENT", "END:VCALENDAR"];
    var blob = new Blob([lines.join("\r\n")], {type: "text/calendar;charset=utf-8"});
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "apex-auto-" + d.id + ".ics";
    document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function dealCard(d, compact){
    var idx = Math.max(0, DSTAGES.indexOf(d.stage));
    var steps = DSTAGES.map(function(k, i){
      return '<li class="' + (i < idx ? "done" : i === idx ? "current" : "todo") + '"><i></i><span>' + t("dl_s_" + k) + '</span></li>';
    }).join("");
    var pct = Math.round((idx + (d.stage === "done" ? 1 : .5)) / DSTAGES.length * 100);
    var pay = "";
    if(d.total > 0){
      var paid = Math.min(d.paid || 0, d.total), pp = Math.round(paid / d.total * 100);
      pay = '<div class="cabPayV1"><div class="cabPayHeadV1"><b>' + t("dl_pay") + '</b><span>' + money0(paid) + ' / ' + money0(d.total) + '</span></div><div class="cabBarV1"><i style="width:' + pp + '%"></i></div>' +
        '<div class="cabPayFootV1"><span>' + t("dl_paid") + ': <b>' + money0(paid) + '</b></span><span>' + t("dl_left") + ': <b>' + money0(Math.max(0, d.total - paid)) + '</b></span></div></div>';
    }
    var head = '<header class="cabDealHeadV1"><div><h3>' + esc(d.title) + '</h3>' + (d.vin ? '<small>' + esc(d.vin) + '</small>' : "") + '</div><span class="cabStatusV1' + (d.stage === "done" || d.stage === "ready" ? " isDone" : "") + '">' + t("dl_f_" + d.stage) + '</span></header>';
    var stepper = '<ol class="cabStepperV1" data-cur="' + idx + '">' + steps + '</ol>';
    var next = d.next_step ? '<div class="cabNextV1"><b>' + t("nx_h") + '</b><span>' + esc(d.next_step) + '</span></div>' : "";
    var eta = d.eta && d.stage !== "done" ? '<div class="cabEtaV1">' + t("dl_eta") + ': <b>' + esc(fmtDay(d.eta)) + '</b> <button type="button" class="cabLinkV1" data-act="ics" data-id="' + esc(String(d.id)) + '">' + t("dl_ics") + '</button></div>' : "";
    if(compact) return '<article class="cabDealV1 isCompact">' + head + '<div class="cabBarV1"><i style="width:' + pct + '%"></i></div>' + next + eta + '<a class="cabLinkV1" href="#deals" data-act="tab" data-v="deals">' + t("det") + ' →</a></article>';
    var photos = d.photos && d.photos.length ? '<div class="cabDealSecV1"><h4>' + t("dl_photos") + ' <em>' + d.photos.length + '</em></h4><div class="cabPhotosV1">' +
      d.photos.map(function(p){ return '<a href="' + esc(p.url) + '" target="_blank" rel="noopener"><img src="' + esc(p.url) + '" alt="' + esc(p.caption || "") + '" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()">' + (p.caption ? '<small>' + esc(p.caption) + '</small>' : "") + '</a>'; }).join("") + '</div></div>' : "";
    var docs = d.docs && d.docs.length ? '<div class="cabDealSecV1"><h4>' + t("dl_docs") + '</h4><div class="cabDocsV1">' +
      d.docs.map(function(x){ return '<a href="' + esc(x.url) + '" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg><span>' + esc(x.name) + '</span></a>'; }).join("") + '</div></div>' : "";
    var tl = d.timeline && d.timeline.length ? '<div class="cabDealSecV1"><h4>' + t("dl_tl") + '</h4><ol class="cabTimelineV1">' +
      d.timeline.slice().sort(function(a, b){ return String(b.at || "").localeCompare(String(a.at || "")); }).map(function(x){ return '<li><i></i><div><small>' + (x.at ? esc(fmtDay(x.at)) : "") + '</small><span>' + esc(x.text) + '</span></div></li>'; }).join("") + '</ol></div>' : "";
    return '<article class="cabDealV1">' + head + stepper + next + '<div class="cabDealMetaV1">' + eta + pay + '</div>' + calcBlock(d.calc) + photos + docs + tl + '</article>';
  }
  function paneDeals(){
    if(!S.bound) return '<section class="cabBoxV1"><h2>' + t("dl_h") + '</h2><p class="cabMutedV1">' + t("dl_need_tg") + '</p><button type="button" class="cabBtnV1" data-act="connect">' + t("c_btn") + '</button></section>';
    if(!S.deals) return '<p class="cabMutedV1 cabPadV1">' + t("loading") + '</p>';
    if(S.deals.noTable) return '<section class="cabBoxV1"><p class="cabMutedV1">' + t("dl_nodb") + '</p></section>';
    if(!S.deals.verified){
      var wait = !!dealPoll;
      return '<section class="cabBoxV1 cabVerifyV1"><div class="cabVerifyIcoV1">' + ico("tg") + '</div><div><h2>' + t("dl_verify_h") + '</h2><p class="cabMutedV1">' + t("dl_verify_p") + '</p>' +
        '<a class="cabBtnV1" href="' + esc(verifyUrl()) + '" target="_blank" rel="noopener" data-act="dealverify">' + ico("tg") + ' ' + t("dl_verify_b") + '</a>' + (wait ? '<p class="cabMutedV1 cabPadV1"><span class="cabSpinV1 isDark"></span> ' + t("dl_wait") + '</p>' : "") + '</div></section>';
    }
    if(!S.deals.list.length) return empty(t("dl_none_h"), t("dl_none_p"), "", "");
    return '<div class="cabDealsV1">' + S.deals.list.map(function(d){ return dealCard(d); }).join("") + '</div>';
  }

  // ---------- трекинг машин ----------
  var STAGE_KEY = {"Car won":"st_Car_won","Left auction":"st_Left_auction","Delivered to loading place":"st_Delivered_to_loading_place","Loading":"st_Loading","Arrival":"st_Arrival","Chisinau":"st_Chisinau"};
  function trackFetch(vin){
    var ck = "apexCabTrk:" + vin, c = null;
    try{ c = JSON.parse(sessionStorage.getItem(ck) || "null"); }catch(e){}
    if(c && Date.now() - c.t < 10 * 60e3) return Promise.resolve(c.d);
    var ctl = new AbortController(), timer = setTimeout(function(){ ctl.abort(); }, 15000);
    return fetch("/api/w8-tracking?vin=" + encodeURIComponent(vin), {signal:ctl.signal}).then(function(r){ return r.json(); }).then(function(d){
      clearTimeout(timer);
      if(!d || d.error) return null;
      try{ sessionStorage.setItem(ck, JSON.stringify({t:Date.now(), d:d})); }catch(e){}
      return d;
    }).catch(function(){ clearTimeout(timer); return null; });
  }
  function refreshTracks(){
    S.cars.forEach(function(c){
      if(S.track[c.vin] !== undefined) return;
      S.track[c.vin] = "loading";
      trackFetch(c.vin).then(function(d){ S.track[c.vin] = d || false; if(S.tab === "over" || S.tab === "cars") render(true); });
    });
  }
  function trackModel(d){
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var stages = (d.stages || []).map(function(s){ return Object.assign({}, s); });
    var portDate = d.container && d.container.portArrival ? new Date(d.container.portArrival + "T00:00:00") : null;
    if(portDate && today >= portDate){ var kl = stages.filter(function(s){ return s.title === "Arrival"; })[0]; if(kl) kl.status = "completed"; }
    var chis = d.etaChisinau || null, cs = "todo";
    if(chis){ var ed = new Date(chis + "T00:00:00"); if(today >= ed) cs = "completed"; else if(portDate && today >= portDate) cs = "current"; }
    if(d.source !== "dealer" && (d.source !== "avtoshipping" || d.etaChisinau)) stages.push({title:"Chisinau", date:chis, status:cs});
    var done = stages.filter(function(s){ return s.status === "completed"; }).length;
    var cur = stages.filter(function(s){ return s.status === "current"; })[0] || stages.slice().reverse().filter(function(s){ return s.status === "completed"; })[0];
    var label = t("proc");
    if(cur){ if(cur.title === "Chisinau" && cur.status === "completed") label = t("deliv"); else if(cur.title === "Chisinau") label = t("enr"); else label = STAGE_KEY[cur.title] ? t(STAGE_KEY[cur.title]) : (/^[A-Z_]+$/.test(cur.title) ? t("proc") : cur.title); }
    var eta = d.source === "dealer" ? d.expectedDate : (d.etaChisinau || (d.container && d.container.portArrival));
    var total = Math.max(stages.length, 1);
    return {stages:stages, cur:cur ? cur.title : "", label:label, eta:eta, pct:Math.round(Math.min(100, (done + (cur && cur.status === "current" ? .5 : 0)) / total * 100)), delivered:!!(cur && cur.title === "Chisinau" && cur.status === "completed")};
  }

  // ---------- рендер ----------
  function toast(msg){
    var el = $("#cabToast"); if(!el) return;
    el.textContent = msg; el.classList.add("on"); clearTimeout(el._t); el._t = setTimeout(function(){ el.classList.remove("on"); }, 2600);
  }

  // ---------- «Ориентир ставки» в избранном ----------
  // Облегчённая копия compsParamsFor из auctions.js (кабинет не грузит auctions.js). Меняете формулу параметров там — сверьте здесь.
  function compsItem(o){
    var low = function(v){ return String(v || "").toLowerCase(); };
    var cond = low(o.condition).replace(/[_-]+/g, " ");
    var runTone = /run and drive|runs and drives|заводится и едет/.test(cond) ? "good" : /dismantl|на разбор/.test(cond) ? "bad" : "";
    var p1 = low(o.primaryDamage), p2 = low(o.secondaryDamage), dmgTxt = p1 + " " + p2 + " " + low(o.damage);
    var heavy = /all over|roll ?over|undercarriage|frame|burn|flood|water|strip|biohazard/.test(dmgTxt);
    var corner = /\bfront end\b/.test(p1) && /\b(left|right) front\b/.test(p2) || /\brear end\b/.test(p1) && /\b(left|right) rear\b/.test(p2);
    var multi = !corner && (/&|,|\band\b|\+/.test(dmgTxt) || (o.secondaryDamage && o.secondaryDamage !== "-" && !/unknown|none|normal/.test(p2)));
    var cq = runTone === "good" && !heavy && !multi ? "good" : (runTone === "bad" || heavy) ? "poor" : "mid";
    var dParts = String(o.damage || "").split(/\s+\/\s+/);
    var it = {id:o.id, manufacturer_id:o.makeId, model_id:o.modelId, year:o.year, odometer:o.odometer, cq:cq,
      fuel:o.fuel, fuel_x:o.fuelKind, generation_id:o.generationId, run:runTone === "good" ? "1" : runTone === "bad" ? "0" : undefined,
      dmg:String(o.primaryDamage || dParts[0] || "").slice(0, 60), dmg2:String(o.secondaryDamage || dParts[1] || "").replace(/^-$/, "").slice(0, 60),
      cond:o.condition, doc:o.document, make_name:o.make, model_name:o.model, title:o.title, gen:o.generationName,
      airbags:o.airbags, keys:o.keys, lot_id:o.id, auction:o.auction, state:o.stateCode, loc:o.location};
    if(Number(o.estimatedRetailValue) > 500) it.acv = Math.round(o.estimatedRetailValue);
    else if(Number(o.cleanWholesalePrice) > 500 && /copart/i.test(o.auction || "")) it.acv = Math.round(o.cleanWholesalePrice * 0.94);
    if(Number(o.repairCost) > 0) it.repair = Math.round(o.repairCost);
    Object.keys(it).forEach(function(k){ if(it[k] === undefined || it[k] === null || it[k] === "") delete it[k]; });
    return it;
  }
  function loadBands(){
    var items = S.favs.map(merged).filter(function(o){ return !o.sold && !isCa(o) && o.makeId && o.modelId && o.year && !S.band[o.id]; }).slice(0, 40).map(compsItem);
    if(!items.length) return;
    fetch("/api/auctions?action=compsbatch", {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({items:items})})
      .then(function(r){ return r.json(); }).catch(function(){ return null; })
      .then(function(r){
        if(!r || !r.items) return;
        Object.keys(r.items).forEach(function(id){ var c = r.items[id]; if(c && c.p25 > 0 && c.p75 >= c.p25) S.band[id] = {lo:c.p25, hi:c.p75}; });
        if(S.tab === "fav" || S.tab === "over") render(true);
      });
  }
  function bandRow(o){
    var b = S.band[o.id];
    if(!b || o.sold) return "";
    var bid = Number(o.currentBid) || 0, k = "";
    if(bid > 0) k = bid < b.lo ? "low" : bid <= b.hi ? "in" : "high";
    return '<div class="cabGuideV1' + (k ? " is-" + k : "") + '" title="' + esc(t("gd_note")) + '"><span>' + t("gd_h") + '</span><b>' + money(b.lo) + ' – ' + money(b.hi) + '</b>' + (k ? '<em>' + t("gd_" + k) + '</em>' : "") + '</div>';
  }

  function favCard(f, opt){
    opt = opt || {};
    var o = merged(f), st = status(o), ca = isCa(o), pic = img(o), id = o.id;
    var followed = S.subs.some(function(s){ return s.kind === "lot" && s.lot_id === id; });
    var note = (S.notes[id] && S.notes[id].text) || "";
    var rows = "";
    if(o.catalog){
      if(Number(o.usd) > 0) rows += '<div><span>' + t("c_price") + '</span><b>' + money(o.usd) + '</b></div>';
      if(o.year) rows += '<div><span>' + t("c_year") + '</span><b>' + esc(o.year) + '</b></div>';
      if(Number(o.odoKm) > 0) rows += '<div><span>' + t("odo") + '</span><b>' + Number(o.odoKm).toLocaleString("en-US").replace(/,/g, " ") + ' ' + t("km_u") + '</b></div>';
    }else{
      if(!o.sold && Number(o.currentBid) > 0) rows += '<div><span>' + t("bid") + '</span><b>' + money(o.currentBid, ca) + '</b></div>';
      if(!o.sold && Number(o.buyNow) > 0) rows += '<div><span>' + t("buynow") + '</span><b>' + money(o.buyNow, ca) + '</b></div>';
      if(o.sold && o.finalBid) rows += '<div><span>' + t("final") + '</span><b>' + money(o.finalBid, ca) + '</b></div>';
      if(o.auctionDate && isFinite(Date.parse(o.auctionDate))) rows += '<div><span>' + t("when") + '</span><b>' + esc(fmtDate(o.auctionDate)) + '</b></div>';
      if(o.odometerText) rows += '<div><span>' + t("odo") + '</span><b>' + esc(o.odometerText) + '</b></div>';
    }
    return '<article class="cabCardV1" data-id="' + esc(id) + '">' +
      '<a class="cabPicV1" href="' + lotUrl(id) + '">' + (pic ? '<img src="' + esc(pic) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") +
      '<span class="cabAucV1">' + esc(aucName(o)) + '</span><span class="cabChipV1 is-' + st.k + '">' + esc(st.label) + '</span></a>' +
      '<div class="cabBodyV1"><a class="cabTitleV1" href="' + lotUrl(id) + '">' + esc(titleOf(o)) + '</a>' +
      (o.vin ? '<div class="cabVinV1">' + esc(o.vin) + '</div>' : "") +
      '<div class="cabRowsV1">' + rows + '</div>' + bandRow(o) +
      '<div class="cabActsV1">' +
        (o.catalog ? '' : '<button type="button" class="cabIcoBtnV1' + (followed ? " on" : "") + '" data-act="follow" data-id="' + esc(id) + '" title="' + esc(followed ? t("unfollow") : t("follow")) + '">' + ico("bell") + '<span>' + (followed ? t("unfollow") : t("follow")) + '</span></button>') +
        '<button type="button" class="cabIcoBtnV1' + (note ? " on" : "") + '" data-act="notetoggle" data-id="' + esc(id) + '">' + ico("note") + '<span>' + t("note") + '</span></button>' +
        (o.catalog ? '' : '<button type="button" class="cabIcoBtnV1' + (S.cmp[id] ? " on" : "") + '" data-act="cmpt" data-id="' + esc(id) + '" aria-pressed="' + (!!S.cmp[id]) + '">' + ico("ok") + '<span>' + t("cmp") + '</span></button>') +
        '<button type="button" class="cabIcoBtnV1 isDanger" data-act="unfav" data-id="' + esc(id) + '" title="' + esc(t("remove")) + '">' + ico("trash") + '</button>' +
      '</div>' +
      '<div class="cabNoteV1"' + (note ? "" : " hidden") + '><textarea data-note="' + esc(id) + '" rows="3" maxlength="2000" placeholder="' + esc(t("note_ph")) + '">' + esc(note) + '</textarea><i class="cabSavedV1">' + t("saved") + '</i></div>' +
      '</div></article>';
  }
  function miniRow(f){
    var o = merged(f), st = status(o);
    return '<a class="cabMiniV1" href="' + lotUrl(o.id) + '"><span class="cabMiniPicV1">' + (img(o) ? '<img src="' + esc(img(o)) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") + '</span>' +
      '<span class="cabMiniTxtV1"><b>' + esc(titleOf(o)) + '</b><small>' + (o.auctionDate && isFinite(Date.parse(o.auctionDate)) ? esc(fmtDate(o.auctionDate)) : esc(t("nodate"))) + (Number(o.currentBid) > 0 && !o.sold ? " · " + money(o.currentBid, isCa(o)) : "") + '</small></span>' +
      '<span class="cabChipV1 is-' + st.k + '">' + esc(st.label) + '</span></a>';
  }
  function carCard(c, compact){
    var d = S.track[c.vin], body;
    if(d === "loading" || d === undefined) body = '<div class="cabMutedV1">' + t("loading") + '</div>';
    else if(!d) body = '<div class="cabMutedV1">' + t("trk_fail") + '</div>';
    else{
      var m = trackModel(d);
      body = '<div class="cabStatusV1' + (m.delivered ? " isDone" : "") + '">' + esc(m.label) + '</div>' +
        '<div class="cabBarV1"><i style="width:' + m.pct + '%"></i></div>' +
        (compact ? "" : '<ol class="cabStagesV1">' + m.stages.map(function(s){ return '<li class="' + esc(s.status || "todo") + '"><i></i><span>' + esc(STAGE_KEY[s.title] ? t(STAGE_KEY[s.title]) : (/^[A-Z_]+$/.test(s.title) ? "·" : s.title)) + '</span><small>' + (s.date ? esc(fmtDay(s.date)) : "—") + '</small></li>'; }).join("") + '</ol>') +
        (m.eta && !m.delivered ? '<div class="cabEtaV1">' + t("eta") + ': <b>' + esc(fmtDay(m.eta)) + '</b></div>' : "") +
        (!compact && m.cur && TX["nx_" + m.cur.replace(/ /g, "_")] ? '<div class="cabNextV1"><b>' + t("nx_h") + '</b><span>' + t("nx_" + m.cur.replace(/ /g, "_")) + '</span></div>' : "");
    }
    var name = (d && d.vehicle) || c.label || c.vin;
    return '<article class="cabCarV1"><div class="cabCarHeadV1"><div><b>' + esc(name) + '</b><small>' + esc(c.vin) + '</small></div>' +
      (compact ? "" : '<button type="button" class="cabIcoBtnV1 isDanger" data-act="delcar" data-vin="' + esc(c.vin) + '" title="' + esc(t("remove")) + '">' + ico("trash") + '</button>') + '</div>' +
      body + '<a class="cabLinkV1" href="/tracking?vin=' + encodeURIComponent(c.vin) + '">' + t("det") + ' →</a></article>';
  }
  function empty(h, p, cta, href){
    return '<div class="cabEmptyV1"><div class="cabEmptyIcoV1">' + ico("heart") + '</div><h3>' + h + '</h3><p>' + p + '</p>' + (cta ? '<a class="cabBtnV1" href="' + href + '">' + cta + '</a>' : "") + '</div>';
  }

  function feedBox(){
    if(!S.feed.length) return "";
    var rows = S.feed.slice(0, 6).map(function(x){
      return '<a class="cabFeedRowV1 is-' + esc(x.k) + '" href="' + lotUrl(x.id) + '"><i></i><span><b>' + esc(x.title) + '</b><small>' + esc(feedText(x)) + '</small></span></a>';
    }).join("");
    return '<section class="cabBoxV1 cabFeedV1"><div class="cabFeedHeadV1"><h2>' + ico("bell") + t("feed_h") + '</h2><button type="button" class="cabGhostV1" data-act="feedclear">' + t("feed_clear") + '</button></div>' + rows + '</section>';
  }
  function paneOver(){
    var favs = S.favs.map(merged);
    var upcoming = favs.map(function(o){ return {o:o, s:status(o)}; }).filter(function(x){ return x.s.k === "soon" || x.s.k === "future" || x.s.k === "live"; }).sort(function(a, b){ return (a.s.ts || 0) - (b.s.ts || 0); }).slice(0, 5);
    var nextHtml = upcoming.length ? upcoming.map(function(x){ return miniRow(x.o); }).join("") : '<p class="cabMutedV1">' + t("o_next_e") + '</p>';
    var carsHtml = S.cars.length ? S.cars.slice(0, 3).map(function(c){ return carCard(c, true); }).join("") : '<p class="cabMutedV1">' + t("o_cars_e") + '</p>';
    var quick = [["/auctions", "q_us"], ["/korea", "q_kr"], ["/#calculator", "q_calc"], ["/vin-check", "q_vin"], ["/tracking", "q_track"], ["https://t.me/fedukusa", "q_msg"]].map(function(q){ return '<a href="' + q[0] + '"' + (/^https/.test(q[0]) ? ' target="_blank" rel="noopener"' : "") + '>' + t(q[1]) + '</a>'; }).join("");
    var rec = S.recent.slice(0, 6).map(function(r){ return miniRow(r); }).join("");
    var dealTop = S.deals && S.deals.verified && S.deals.list.length ? '<section class="cabBoxV1 cabDealTopV1"><h2>' + ico("car") + t("dl_h") + '</h2>' + S.deals.list.slice(0, 2).map(function(d){ return dealCard(d, true); }).join("") + '</section>' : "";
    var np = unseenPicks();
    var picksTop = np.length ? '<section class="cabBoxV1 cabPickTopV1"><h2>🎯 ' + t("pk_ov") + ' <em>' + np.length + '</em></h2>' + np.slice(0, 3).map(function(p){ return miniRow(pickLot(p)); }).join("") +
      '<a class="cabLinkV1" href="#picks" data-act="tab" data-v="picks">' + t("pk_all") + ' →</a></section>' : "";
    return picksTop + dealTop + feedBox() + '<div class="cabGridV1"><div class="cabColV1"><section class="cabBoxV1"><h2>' + ico("clock") + t("o_next") + '</h2>' + nextHtml + '</section>' +
      (rec ? '<section class="cabBoxV1"><h2>' + t("o_recent") + '</h2>' + rec + '</section>' : "") + '</div>' +
      '<div class="cabColV1"><section class="cabBoxV1"><h2>' + ico("car") + t("o_cars") + '</h2>' + carsHtml + '</section>' +
      '<section class="cabBoxV1"><h2>' + t("o_quick") + '</h2><div class="cabQuickV1">' + quick + '</div></section></div></div>';
  }
  function paneFav(){
    if(!S.favs.length) return empty(t("fav_e_h"), t("fav_e_p"), t("fav_go"), "/auctions");
    var items = S.favs.map(function(f){ var o = merged(f); return {f:f, o:o, s:status(o)}; });
    var filters = [["all", "f_all"], ["soon", "f_soon"], ["sold", "f_sold"], ["nodate", "f_nodate"]];
    if(items.some(function(x){ return x.o.catalog; })) filters.push(["cat", "f_cat"]);
    var shown = items.filter(function(x){
      if(S.favFilter === "soon") return x.s.k === "soon" || x.s.k === "future" || x.s.k === "live";
      if(S.favFilter === "sold") return x.s.k === "sold";
      if(S.favFilter === "nodate") return x.s.k === "nodate";
      if(S.favFilter === "cat") return x.s.k === "cat";
      return true;
    });
    if(S.favSort === "date") shown.sort(function(a, b){
      var A = a.s.ts && a.s.k !== "ended" && a.s.k !== "sold" ? a.s.ts : 9e15, B = b.s.ts && b.s.k !== "ended" && b.s.k !== "sold" ? b.s.ts : 9e15;
      return A - B;
    });
    return '<div class="cabToolbarV1"><div class="cabPillsV1">' + filters.map(function(f){ return '<button type="button" class="' + (S.favFilter === f[0] ? "on" : "") + '" data-act="ffilter" data-v="' + f[0] + '">' + t(f[1]) + '</button>'; }).join("") + '</div>' +
      '<div class="cabExpV1"><button type="button" class="cabGhostV1" data-act="expcopy">' + t("exp_copy") + '</button><button type="button" class="cabGhostV1" data-act="expcsv">' + t("exp_csv") + '</button></div>' +
      '<select data-act="fsort" aria-label="sort"><option value="date"' + (S.favSort === "date" ? " selected" : "") + '>' + t("sort_date") + '</option><option value="add"' + (S.favSort === "add" ? " selected" : "") + '>' + t("sort_add") + '</option></select></div>' +
      '<div class="cabCardsV1">' + shown.map(function(x){ return favCard(x.f); }).join("") + '</div>';
  }
  function paneCars(){
    var form = '<form class="cabAddV1" data-form="car"><input type="text" name="v" inputmode="text" autocomplete="off" autocapitalize="characters" maxlength="30" placeholder="' + esc(t("cars_ph")) + '" aria-label="' + esc(t("cars_ph")) + '"><button class="cabBtnV1" type="submit">' + t("cars_add") + '</button></form><p class="cabErrV1" id="cabCarErr" hidden></p>';
    return '<section class="cabBoxV1"><h2>' + ico("car") + t("cars_h") + '</h2><p class="cabMutedV1">' + t("cars_p") + '</p>' + form + '</section>' +
      (S.cars.length ? '<div class="cabCarsV1">' + S.cars.map(function(c){ return carCard(c); }).join("") + '</div>' : '<p class="cabMutedV1 cabPadV1">' + t("cars_e") + '</p>');
  }
  function paneSubs(){
    if(!S.bound) return '<section class="cabBoxV1"><h2>' + ico("bell") + t("subs_h") + '</h2><p class="cabMutedV1">' + t("subs_need") + '</p><button type="button" class="cabBtnV1" data-act="connect">' + t("c_btn") + '</button></section>';
    var rows = S.subs.length ? S.subs.map(function(s){
      var isLot = s.kind === "lot";
      var href = isLot ? lotUrl(s.lot_id) : "/auctions?" + (s.qs || "");
      return '<div class="cabSubV1"><span class="cabSubKindV1">' + (isLot ? t("sub_lot") : t("sub_search")) + '</span><a href="' + esc(href) + '">' + esc(s.name || s.lot_title || s.lot_id || "") + '</a>' +
        '<button type="button" class="cabIcoBtnV1 isDanger" data-act="delsub" data-id="' + esc(s.id) + '" title="' + esc(t("sub_del")) + '">' + ico("trash") + '</button></div>';
    }).join("") : '<p class="cabMutedV1">' + t("subs_e") + '</p>';
    var keys = ["date", "timed", "day", "hour", "buynow", "play", "cars", "digest"];
    var prefs = keys.map(function(k){ var on = S.prefs[k] !== false; return '<label class="cabSwitchV1"><input type="checkbox" data-pref="' + k + '"' + (on ? " checked" : "") + '><i></i><span>' + t("p_" + k) + '</span></label>'; }).join("");
    return '<div class="cabGridV1"><div class="cabColV1"><section class="cabBoxV1"><h2>' + ico("bell") + t("subs_h") + '</h2>' + rows + '</section></div>' +
      '<div class="cabColV1"><section class="cabBoxV1"><h2>' + t("prefs_h") + '</h2><div class="cabPrefsV1">' + prefs + '</div></section></div></div>';
  }
  function paneRecent(){
    if(!S.recent.length) return empty(t("rec_h"), t("rec_e"), t("fav_go"), "/auctions");
    var favIds = {}; S.favs.forEach(function(f){ favIds[f.id] = 1; });
    return '<div class="cabToolbarV1"><h2 class="cabH2V1">' + t("rec_h") + '</h2><button type="button" class="cabGhostV1" data-act="clearrecent">' + t("rec_clear") + '</button></div><div class="cabCardsV1">' +
      S.recent.map(function(r){
        var st = status(merged(r));
        return '<article class="cabCardV1"><a class="cabPicV1" href="' + lotUrl(r.id) + '">' + (img(r) ? '<img src="' + esc(img(r)) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") + '<span class="cabAucV1">' + esc(aucName(r)) + '</span></a>' +
          '<div class="cabBodyV1"><a class="cabTitleV1" href="' + lotUrl(r.id) + '">' + esc(titleOf(r)) + '</a><div class="cabVinV1">' + esc(r.vin || "") + '</div>' +
          '<div class="cabRowsV1">' + (r.catalog ? (Number(r.usd) > 0 ? '<div><span>' + t("c_price") + '</span><b>' + money(r.usd) + '</b></div>' : "") + (r.year ? '<div><span>' + t("c_year") + '</span><b>' + esc(r.year) + '</b></div>' : "") : '<div><span>' + t("when") + '</span><b>' + (r.auctionDate && isFinite(Date.parse(r.auctionDate)) ? esc(fmtDate(r.auctionDate)) : esc(t("nodate"))) + '</b></div>') + '</div>' +
          '<div class="cabActsV1"><button type="button" class="cabIcoBtnV1' + (favIds[r.id] ? " on" : "") + '" data-act="addfav" data-id="' + esc(r.id) + '">' + ico("heart") + '<span>' + t("add_fav") + '</span></button></div></div></article>';
      }).join("") + '</div>';
  }
  // Знакомство: клиент пришёл из Telegram, а имени/телефона у нас нет — заметная форма сверху «Обзора» (26.11.2026)
  function onbCard(){
    var P = S.profile || {};
    if(!S.bound || P.name || S.onbHide) return "";
    return '<section class="cabBoxV1 cabOnbV1"><h2>' + ico("user") + t("onb_h") + '</h2><p class="cabMutedV1">' + t("onb_p") + '</p>' +
      '<form class="cabPfV1 cabOnbFormV1" data-form="profile">' +
      '<input type="hidden" name="city" value="' + esc(P.city || "") + '">' +
      '<label><span>' + t("pf_name") + '</span><input name="name" type="text" maxlength="60" autocomplete="name" value="' + esc(S.tgName || "") + '" placeholder="' + esc(t("pf_name_ph")) + '" required></label>' +
      '<label><span>' + t("pf_phone") + '</span><input name="phone" type="tel" inputmode="tel" maxlength="24" autocomplete="tel" value="' + esc(P.phone || S.verifiedPhone || "") + '" placeholder="' + esc(t("pf_phone_ph")) + '"></label>' +
      '<p class="cabErrV1" id="cabPfErr" hidden></p>' +
      '<button class="cabBtnV1" type="submit">' + t("onb_go") + '</button></form></section>';
  }
  function profileBox(){
    var P = S.profile || {}, ph = P.phone || "";
    var ver = S.phoneVerified ? '<p class="cabPfVerV1 isOk">' + ico("ok") + '<span>' + t("pf_ver") + (S.verifiedPhone ? ' · ' + esc(S.verifiedPhone) : "") + '</span></p>' : '<p class="cabPfVerV1">' + t("pf_notver") + '</p>';
    if(!S.bound) return '<section class="cabBoxV1"><h2>' + t("pf_h") + '</h2><p class="cabMutedV1">' + t("pf_need") + '</p><button type="button" class="cabBtnV1" data-act="connect">' + t("c_btn") + '</button></section>';
    return '<section class="cabBoxV1"><h2>' + t("pf_h") + '</h2><p class="cabMutedV1">' + t("pf_p") + '</p>' +
      '<form class="cabPfV1" data-form="profile">' +
      '<label><span>' + t("pf_name") + '</span><input name="name" type="text" maxlength="60" autocomplete="name" value="' + esc(P.name || S.tgName || "") + '" placeholder="' + esc(t("pf_name_ph")) + '"></label>' +
      '<label><span>' + t("pf_city") + '</span><input name="city" type="text" maxlength="60" autocomplete="address-level2" value="' + esc(P.city || "") + '" placeholder="' + esc(t("pf_city_ph")) + '"></label>' +
      '<label><span>' + t("pf_phone") + '</span><input name="phone" type="tel" inputmode="tel" maxlength="24" autocomplete="tel" value="' + esc(ph || S.verifiedPhone || "") + '" placeholder="' + esc(t("pf_phone_ph")) + '"></label>' +
      '<p class="cabErrV1" id="cabPfErr" hidden></p>' +
      '<button class="cabBtnV1" type="submit">' + t("pf_save") + '</button></form>' + ver + '</section>' + refBox();
  }
  // Реферальная ссылка: код создаёт сервер (action=cabref), счётчик — по заявкам с этим кодом
  function refUrl(){ return S.ref && S.ref.code ? "https://apexauto.md/?ref=" + S.ref.code : ""; }
  function refBox(){
    if(!S.ref || !S.ref.code) return "";
    return '<section class="cabBoxV1 cabRefV1"><h2>' + ico("tg") + ' ' + t("ref_h") + '</h2><p class="cabMutedV1">' + t("ref_p") + '</p>' +
      '<div class="cabRefRowV1"><input readonly value="' + esc(refUrl()) + '" aria-label="ref"><button type="button" class="cabBtnV1" data-act="refcopy">' + t("ref_copy") + '</button>' +
      '<a class="cabGhostV1" target="_blank" rel="noopener" href="https://t.me/share/url?url=' + encodeURIComponent(refUrl()) + '&text=' + encodeURIComponent(t("ref_msg")) + '">' + t("ref_share") + '</a></div>' +
      (S.ref.hits ? '<p class="cabMutedV1">' + t("ref_hits") + ': <b>' + S.ref.hits + '</b></p>' : "") + '</section>';
  }
  function loadRef(){
    if(!token() || !S.bound || S.ref) return Promise.resolve();
    return getApi("cabref", "token=" + encodeURIComponent(token())).then(function(r){
      if(r && r.ok && r.code){ S.ref = {code:r.code, hits:r.hits || 0}; if(S.tab === "profile" || S.tab === "set") render(true); }
    });
  }
  function saveProfile(f){
    var err = $("#cabPfErr"); if(err) err.hidden = true;
    var prof = {name:f.elements.name.value, city:f.elements.city.value, phone:f.elements.phone.value};
    if(prof.phone && String(prof.phone).replace(/\D/g, "").length < 7){ if(err){ err.textContent = t("pf_bad_phone"); err.hidden = false; } return; }
    var btn = f.querySelector("button[type=submit]"); if(btn) btn.disabled = true;
    api("cabprofile", {token:token(), profile:prof}).then(function(r){
      if(btn) btn.disabled = false;
      if(r && r.ok){ S.profile = r.profile || prof; S.name = S.profile.name || S.tgName; lsSet(K.name, S.name); toast(t("saved")); render(); }
    });
  }
  // ---- Push-уведомления на устройстве (26.11.2026) ----
  var pushSt = null;   // unsupported | needinstall | denied | off | on (null — ещё не проверили)
  function pushRefresh(){
    if(!window.apexPush){ pushSt = "unsupported"; return; }
    window.apexPush.state().then(function(st){ if(st !== pushSt){ pushSt = st; if(S.tab === "set") render(); } });
  }
  function pushBox(){
    if(pushSt === null) pushRefresh();
    var body;
    if(!S.bound) body = '<p class="cabMutedV1">' + t("push_need") + '</p>';
    else if(pushSt === "unsupported") body = '<p class="cabMutedV1">' + t("push_unsup") + '</p>';
    else if(pushSt === "needinstall") body = '<p class="cabWarnV1">' + t("push_ios") + '</p>';
    else if(pushSt === "denied") body = '<p class="cabWarnV1">' + t("push_denied") + '</p>';
    else if(pushSt === "on") body = '<div class="cabSetRowV1"><div><b>' + t("push_st_on") + '</b></div><div class="cabActsV1"><button type="button" class="cabGhostV1" data-act="pushtest">' + t("push_test") + '</button><button type="button" class="cabGhostV1" data-act="pushoff">' + t("push_off") + '</button></div></div>';
    else body = '<div class="cabSetRowV1"><div><b>' + t("push_st_off") + '</b></div><button type="button" class="cabBtnV1" data-act="pushon">' + t("push_on") + '</button></div>';
    return '<section class="cabBoxV1"><h2>' + ico("bell") + t("push_h") + '</h2><p class="cabMutedV1">' + t("push_d") + '</p>' + body + '<p class="cabErrV1" id="cabPushErr" hidden></p></section>';
  }
  function autoPickBox(){
    var on = S.autopick;
    return '<section class="cabBoxV1"><h2>' + ico("bell") + t("ap_h") + '</h2><p class="cabMutedV1">' + t("ap_d") + '</p><div class="cabSetRowV1"><div><b>' + t(on ? "ap_st_on" : "ap_st_off") + '</b></div><button type="button" class="' + (on ? "cabGhostV1" : "cabBtnV1") + '" data-act="autopick">' + t(on ? "ap_off" : "ap_on") + '</button></div></section>';
  }
  function paneSet(){
    return '<div class="cabGridV1"><div class="cabColV1">' + accountBox() + profileBox() + '<section class="cabBoxV1"><h2>' + ico("tg") + t("set_dev_h") + '</h2><p class="cabMutedV1">' + t("set_dev") + '</p></section></div>' +
      '<div class="cabColV1">' + pushBox() + autoPickBox() + '<section class="cabBoxV1"><h2>' + t("set_h") + '</h2>' +
      '<div class="cabSetRowV1"><div><b>' + t("set_out") + '</b><small>' + t("set_out_d") + '</small></div><button type="button" class="cabGhostV1" data-act="logout">' + ico("out") + '</button></div>' +
      '<div class="cabSetRowV1"><div><b>' + t("set_wipe") + '</b><small>' + t("set_wipe_d") + '</small></div><button type="button" class="cabGhostV1 isDanger" data-act="wipe">' + ico("trash") + '</button></div></section></div></div>';
  }

  // ---------- единый аккаунт: вход по почте (29.12.2026) ----------
  // Почтовый вход выдаёт на устройство тот же токен, что и Telegram — вся синхронизация кабинета работает как раньше.
  // Cookie-сессия (HttpOnly) одновременно открывает закрытый каталог /manheim: второй раз логиниться не нужно.
  function pApi(action, body){
    var o = body ? {method:"POST", headers:{"content-type":"application/json"}, credentials:"same-origin", body:JSON.stringify(body)} : {credentials:"same-origin"};
    return fetch("/api/portal?action=" + action, o).then(function(r){ return r.json().then(function(j){ j.__s = r.status; return j; }, function(){ return {ok:false, error:"net", __s:r.status}; }); }).catch(function(){ return {ok:false, error:"net"}; });
  }
  function accountInit(){
    return pApi("me").then(function(r){
      S.acctLoaded = true;
      if(r && r.ok && r.user){
        S.acct = r.user; S.mailOn = !!r.mailOn;
        if(r.token && r.token !== token()){ lsSet(K.tok, r.token); }
      }
    });
  }
  function acctErr(r, form){
    var e = r && r.error, f = r && r.fields || {};
    if(e === "invalid") return t(f.email ? "ac_e_email" : f.password ? "ac_e_password" : "ac_e_consent");
    if(e === "exists") return t("ac_e_exists");
    if(e === "has_account") return t("ac_e_has") + (r.email ? " " + r.email : "") + " — " + t("ac_login") + ".";
    if(e === "bad_credentials") return t("ac_e_bad");
    if(e === "locked") return t("ac_e_locked");
    if(e === "blocked") return t("ac_e_blocked");
    if(e === "too_many") return t("ac_e_many");
    return t("ac_e_net");
  }
  function mailForm(mode){
    var create = mode === "create";
    return '<form class="cabPfV1 cabAcV1" data-form="' + (create ? "acct_link" : "acct_login") + '" novalidate>' +
      '<label><span>' + t("ac_email") + '</span><input name="email" type="email" maxlength="120" autocomplete="email" inputmode="email" required></label>' +
      '<label><span>' + t("ac_pass") + '</span><input name="password" type="password" maxlength="100" autocomplete="' + (create ? "new-password" : "current-password") + '" required>' + (create ? '<small class="cabMutedV1">' + t("ac_pass_h") + '</small>' : "") + '</label>' +
      (create ? '<label class="cabChkV1"><input name="consent" type="checkbox"><span>' + t("ac_consent") + '</span></label>' : "") +
      '<input name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;opacity:0;height:0">' +
      '<p class="cabErrV1" id="cabAcErr" hidden></p>' +
      '<button class="cabBtnV1" type="submit">' + t(create ? "ac_create" : "ac_login") + '</button>' +
      '<div class="cabAcLinksV1"><button type="button" class="cabLinkV1" data-act="mailmode" data-v="' + (create ? "login" : "create") + '">' + t(create ? "ac_have" : "ac_new") + '</button>' + (create ? "" : '<a class="cabLinkV1" href="/manheim">' + t("ac_forgot") + '</a>') + '</div></form>';
  }
  // Блок на карточке «Подключите Telegram»: вход/регистрация по почте для тех, у кого нет Telegram или кто уже заводил почту
  function mailEntry(){
    if(S.acct) return "";
    if(!S.mailMode) return '<div class="cabAcOrV1"><button type="button" class="cabLinkV1" data-act="mailmode" data-v="login">' + t("ac_or") + ' →</button></div>';
    return '<div class="cabAcBoxV1">' + mailForm(S.mailMode) + '</div>';
  }
  function acctPromo(){
    if(!S.acctLoaded || S.acct || !S.bound) return "";
    return '<section class="cabBoxV1 cabAcPromoV1"><div><h2>' + t("ac_promo_h") + '</h2><p class="cabMutedV1">' + t("ac_promo_p") + '</p></div><button type="button" class="cabBtnV1" data-act="acctgo">' + t("ac_promo_b") + '</button></section>';
  }
  function accountBox(){
    var a = S.acct, body;
    if(a){
      var st = a.status || "none";
      body = '<div class="cabSetRowV1"><div><b>' + esc(a.email) + '</b><small class="' + (a.verified || !S.mailOn ? "cabOkTxtV1" : "cabWarnTxtV1") + '">' + t(a.verified || !S.mailOn ? "ac_ver" : "ac_notver") + '</small></div></div>' +
        '<div class="cabSetRowV1"><div><b>' + t("ac_mh") + '</b><small>' + t("ac_st_" + st) + '</small></div><a class="cabBtnV1" href="/manheim">' + t("ac_open") + '</a></div>';
    }else{
      body = (S.acctMsg ? '<p class="cabOkV1">' + esc(S.acctMsg) + '</p>' : "") + mailForm(S.mailMode === "login" ? "login" : "create");
    }
    return '<section class="cabBoxV1" id="cabAcct"><h2>' + ico("tg") + t(a ? "ac_on" : "ac_h") + '</h2><p class="cabMutedV1">' + t("ac_p") + '</p>' + body + '</section>';
  }
  function submitAccount(f, create){
    var err = $("#cabAcErr"), btn = f.querySelector("button[type=submit]");
    var body = {email:f.elements.email.value, password:f.elements.password.value, lang:LANG, website:f.elements.website ? f.elements.website.value : "", token:token()};
    if(create) body.consent = !!(f.elements.consent && f.elements.consent.checked);
    if(btn) btn.disabled = true; if(err) err.hidden = true;
    pApi(create ? "link_email" : "login", body).then(function(r){
      if(r && r.ok && r.token){
        lsSet(K.tok, r.token);
        try{ if(cab()) cab().setBound(true, true); }catch(e){}
        location.reload();
        return;
      }
      if(btn) btn.disabled = false;
      if(err){ err.textContent = acctErr(r); err.hidden = false; }
    });
  }

  function connectCard(){
    if(S.bound){
      var note = !S.ready ? '<p class="cabWarnV1">' + t("c_notable") + '</p>' : "";
      return '<div class="cabConnV1 isOn"><div class="cabConnHeadV1"><span class="cabDotV1"></span><b>' + t("c_on_h") + '</b></div><p>' + t("c_on_p") + '</p>' + note +
        (S.url ? '<a class="cabBtnV1 isLight" href="' + esc(S.url) + '" target="_blank" rel="noopener">' + t("c_bot") + '</a>' : "") + '</div>';
    }
    if(S.connecting){
      return '<div class="cabConnV1"><div class="cabConnHeadV1"><span class="cabSpinV1"></span><b>' + t("c_wait_h") + '</b></div><p>' + t("c_wait_p") + '</p>' +
        (S.url ? '<a class="cabBtnV1" href="' + esc(S.url) + '" target="_blank" rel="noopener">' + ico("tg") + ' ' + t("c_open") + '</a>' : "") + '</div>';
    }
    return '<div class="cabConnV1"><div class="cabConnHeadV1">' + ico("tg") + '<b>' + t("c_off_h") + '</b></div><p>' + t("c_off_p") + '</p>' +
      '<ul><li>' + t("c_b1") + '</li><li>' + t("c_b2") + '</li><li>' + t("c_b3") + '</li></ul>' +
      '<button type="button" class="cabBtnV1" data-act="connect">' + t("c_btn") + '</button><small>' + t("c_local") + '</small>' + mailEntry() + '</div>';
  }

  function render(soft){
    // мягкое обновление не трогает поля ввода в фокусе (заметки, VIN)
    var ae = document.activeElement;
    if(soft && ae && root.contains(ae) && /^(TEXTAREA|INPUT|SELECT)$/.test(ae.tagName)) return;
    var favs = S.favs.map(merged);
    var soonN = favs.filter(function(o){ var s = status(o); return s.k === "soon" || s.k === "live"; }).length;
    var stats = [[ico("heart"), S.favs.length, "s_fav", "fav"], [ico("clock"), soonN, "s_soon", "fav"], [ico("car"), S.cars.length, "s_cars", "cars"], [ico("bell"), S.subs.length, "s_subs", "subs"]];
    var newPicks = unseenPicks().length;
    var tabs = [["over", "t_over", ""], ["deals", "t_deals", S.deals && S.deals.list.length ? S.deals.list.length : ""], ["picks", "t_picks", newPicks || (S.picks && S.picks.list.length) || ""], ["fav", "t_fav", S.favs.length], ["cars", "t_cars", S.cars.length], ["subs", "t_subs", S.subs.length || ""], ["recent", "t_recent", S.recent.length || ""], ["set", "t_set", ""]];
    var pane = S.tab === "picks" ? panePicks() : S.tab === "deals" ? paneDeals() : S.tab === "fav" ? paneFav() : S.tab === "cars" ? paneCars() : S.tab === "subs" ? paneSubs() : S.tab === "recent" ? paneRecent() : S.tab === "set" ? paneSet() : paneOver();
    root.innerHTML =
      '<section class="cabHeroV1"><div class="cabHeroTxtV1"><span class="cabKickerV1">' + t("hero_k") + '</span><h1>' + (S.bound && S.name ? esc(t("hello") + S.name) + "! " : "") + t("hero_h") + '</h1><p>' + t("hero_p") + '</p></div>' + connectCard() + '</section>' + acctPromo() +
      onbCard() +
      '<div class="cabStatsV1">' + stats.map(function(s){ return '<button type="button" class="cabStatV1" data-act="tab" data-v="' + s[3] + '"><span class="cabStatIcoV1">' + s[0] + '</span><b>' + s[1] + '</b><small>' + t(s[2]) + '</small></button>'; }).join("") + '</div>' +
      '<nav class="cabTabsV1" role="tablist">' + tabs.map(function(x){ return '<button type="button" role="tab" aria-selected="' + (S.tab === x[0]) + '" class="' + (S.tab === x[0] ? "on" : "") + '" data-act="tab" data-v="' + x[0] + '">' + t(x[1]) + (x[2] !== "" && x[2] !== 0 ? ' <em>' + x[2] + '</em>' : "") + '</button>'; }).join("") + '</nav>' +
      '<div class="cabPaneV1" role="tabpanel">' + pane + '</div>' + (S.tab === "fav" ? cmpBar() : "") + (S.cmpOpen ? cmpModal() : "") + '<div class="cabToastV1" id="cabToast" role="status" aria-live="polite"></div>';
    scrollSteppers();
  }



  // ---------- экспорт избранного ----------
  function favRows(){ return S.favs.map(function(f){ var o = merged(f), ca = isCa(o); return {
    id:o.id, title:titleOf(o), vin:o.vin || "", auction:aucName(o), date:o.auctionDate || "", bid:Number(o.catalog ? o.usd : o.currentBid) || "", buy:Number(o.buyNow) || "",
    odo:o.odometerText || "", dmg:o.primaryDamage || "", cur:ca ? "CAD" : "USD", url:location.origin + lotUrl(o.id), note:(S.notes[o.id] && S.notes[o.id].text) || ""
  }; }); }
  function expCsv(){
    var rows = favRows(), cols = ["id","title","vin","auction","date","bid","buy","cur","odo","dmg","note","url"];
    var q = function(v){ v = String(v == null ? "" : v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var csv = "\ufeff" + cols.join(",") + "\n" + rows.map(function(r){ return cols.map(function(c){ return q(r[c]); }).join(","); }).join("\n");
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], {type:"text/csv;charset=utf-8"})); a.download = "apex-auto-favourites.csv";
    document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function expCopy(){
    var txt = favRows().map(function(r, i){ return (i + 1) + ". " + r.title + (r.vin ? " · " + r.vin : "") + (r.bid ? " · " + money(r.bid, r.cur === "CAD") : "") + (r.date ? " · " + fmtDate(r.date) : "") + "\n" + r.url; }).join("\n\n");
    var done = function(){ toast(t("exp_ok")); };
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done); else done();
  }

  // ---------- сравнение лотов ----------
  function cmpIds(){ return Object.keys(S.cmp).filter(function(k){ return S.cmp[k]; }); }
  function cmpBar(){
    var n = cmpIds().length; if(!n) return "";
    return '<div class="cabCmpBarV1"><span>' + t("cmp_n") + ': <b>' + n + '</b></span><button type="button" class="cabBtnV1" data-act="cmpopen">' + t("cmp_go") + '</button><button type="button" class="cabGhostV1" data-act="cmpclear">' + t("cmp_close") + '</button></div>';
  }
  function num(v){ var n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.]/g, "")); return isFinite(n) ? n : null; }
  function cmpModal(){
    var ids = cmpIds(), lots = ids.map(function(id){ return merged(findFav(id) || {id:id}); });
    var rowsDef = [
      ["cf_year", function(o){ return o.year || ""; }, "min-year"],
      ["cf_odo", function(o){ return o.odometerText || ""; }, "min", function(o){ return num(o.odometerText); }],
      ["cf_bid", function(o){ return Number(o.currentBid) > 0 ? money(o.currentBid, isCa(o)) : ""; }, "min", function(o){ return Number(o.currentBid) > 0 ? Number(o.currentBid) : null; }],
      ["cf_buy", function(o){ return Number(o.buyNow) > 0 ? money(o.buyNow, isCa(o)) : ""; }, "min", function(o){ return Number(o.buyNow) > 0 ? Number(o.buyNow) : null; }],
      ["cf_acv", function(o){ return Number(o.estimatedRetailValue) > 0 ? money(o.estimatedRetailValue, isCa(o)) : ""; }, "max", function(o){ return Number(o.estimatedRetailValue) || null; }],
      ["cf_rep", function(o){ return Number(o.repairCost) > 0 ? money(o.repairCost, isCa(o)) : ""; }, "min", function(o){ return Number(o.repairCost) > 0 ? Number(o.repairCost) : null; }],
      ["cf_dmg", function(o){ return [o.primaryDamage, o.secondaryDamage].filter(Boolean).join(" / "); }],
      ["cf_doc", function(o){ return o.document || ""; }],
      ["cf_eng", function(o){ return o.engine || ""; }],
      ["cf_fuel", function(o){ return o.fuel || ""; }],
      ["cf_drv", function(o){ return o.drive || ""; }],
      ["cf_key", function(o){ return o.keys || ""; }],
      ["cf_loc", function(o){ return o.location || ""; }],
      ["cf_date", function(o){ return o.auctionDate && isFinite(Date.parse(o.auctionDate)) ? fmtDate(o.auctionDate) : t("nodate"); }]
    ];
    var head = '<tr><th></th>' + lots.map(function(o){
      return '<th><a href="' + lotUrl(o.id) + '">' + (img(o) ? '<img src="' + esc(img(o)) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : "") + '<b>' + esc(titleOf(o)) + '</b></a></th>';
    }).join("") + '</tr>';
    var body = rowsDef.map(function(r){
      var vals = lots.map(r[1]);
      if(!vals.some(function(v){ return v !== "" && v != null; })) return "";
      var best = -1;
      if(r[3] && lots.length > 1){
        var nums = lots.map(r[3]), pick = null;
        nums.forEach(function(n, i){ if(n == null) return; if(pick == null || (r[2] === "max" ? n > nums[pick] : n < nums[pick])) pick = i; });
        if(pick != null && nums.filter(function(n){ return n != null; }).length > 1) best = pick;
      }
      return '<tr><td>' + t(r[0]) + '</td>' + vals.map(function(v, i){ return '<td' + (i === best ? ' class="best" title="' + esc(t("cf_best")) + '"' : "") + '>' + (v === "" || v == null ? "—" : esc(v)) + '</td>'; }).join("") + '</tr>';
    }).join("");
    return '<div class="cabModalV1" data-act="cmpclose"><div class="cabModalCardV1" role="dialog" aria-modal="true" aria-label="' + esc(t("cmp_h")) + '"><div class="cabModalHeadV1"><h2>' + t("cmp_h") + '</h2><button type="button" class="cabGhostV1" data-act="cmpclose">' + t("cmp_close") + ' ✕</button></div><div class="cabModalScrollV1"><table class="cabCmpTblV1">' + head + body + '</table></div></div></div>';
  }

  function scrollSteppers(){ $$(".cabStepperV1").forEach(function(el){ var c = el.querySelector("li.current"); if(c) el.scrollLeft = Math.max(0, c.offsetLeft - el.clientWidth / 2 + c.clientWidth / 2); }); }

  // ---------- действия ----------
  function setTab(v){
    if(["over", "deals", "picks", "fav", "cars", "subs", "recent", "set"].indexOf(v) < 0) v = "over";
    S.tab = v;
    try{ history.replaceState(null, "", "#" + v); }catch(e){}
    render();
    if(v === "cars") refreshTracks();
    if(v === "deals") loadDeals();
    loadRef();
    if(v === "picks") loadPicks();
    if(v === "fav") refreshLive();
  }
  function findFav(id){ return S.favs.filter(function(f){ return f.id === id; })[0]; }
  function unfav(id){
    S.favs = S.favs.filter(function(f){ return f.id !== id; }); saveFavs();
    if(cab()) cab().del("fav", id);
    render();
  }
  function addFav(id){
    var r = S.recent.filter(function(x){ return x.id === id; })[0]; if(!r || findFav(id)) return;
    var o = Object.assign({}, r); delete o.viewedAt;
    S.favs.unshift(o); saveFavs();
    if(cab()) cab().put("fav", id, o);
    toast(t("done")); render();
  }
  var noteTimers = {};
  function saveNote(id, text){
    clearTimeout(noteTimers[id]);
    noteTimers[id] = setTimeout(function(){
      text = String(text || "").trim();
      var m = jget(K.note, {});
      if(text){ m[id] = {text:text.slice(0, 2000), updatedAt:Date.now()}; if(cab()) cab().put("note", id, m[id]); }
      else{ delete m[id]; if(cab()) cab().del("note", id); }
      lsSet(K.note, JSON.stringify(m)); S.notes = m;
      var card = root.querySelector('[data-id="' + id + '"] .cabSavedV1'); if(card){ card.classList.add("on"); setTimeout(function(){ card.classList.remove("on"); }, 1400); }
    }, 600);
  }
  function followLot(id){
    if(!S.bound){ toast(t("subs_need")); return; }
    var f = findFav(id) || {}, followed = S.subs.some(function(s){ return s.kind === "lot" && s.lot_id === id; });
    var p = followed ? api("alertdellot", {token:token(), lot_id:id}) : api("alertsub", {token:token(), kind:"lot", lots:[{id:id, title:titleOf(f), vin:f.vin || "", saleDate:f.auctionDate || ""}]});
    p.then(function(r){ if(r && r.ok === false && r.error === "limit") toast("Limit"); return refreshStatus(); }).then(function(){ render(); });
  }
  function addCar(raw){
    var err = $("#cabCarErr"); function fail(m){ if(err){ err.textContent = m; err.hidden = false; } }
    if(err) err.hidden = true;
    var v = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
    var isVin = /^[A-HJ-NPR-Z0-9]{17}$/.test(v), isLot = /^\d{6,9}$/.test(v);
    if(!isVin && !isLot) return fail(t("cars_bad"));
    var btn = $('[data-form="car"] button'); if(btn) btn.disabled = true;
    var req = isVin ? trackFetch(v) : fetch("/api/w8-tracking?lot=" + encodeURIComponent(v)).then(function(r){ return r.json(); }).catch(function(){ return null; });
    Promise.resolve(req).then(function(d){
      if(btn) btn.disabled = false;
      if(!d || d.error) return fail(t("cars_nf"));
      var vin = isVin ? v : String(d.vin || "").toUpperCase();
      if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return fail(t("cars_nf"));
      if(S.cars.some(function(c){ return c.vin === vin; })) return fail(t("cars_dup"));
      var car = {vin:vin, label:String(d.vehicle || "").slice(0, 80), addedAt:Date.now()};
      var done = function(){ S.cars.unshift(car); saveCars(); S.track[vin] = d; if(cab()) cab().put("car", vin, {label:car.label, addedAt:car.addedAt}); render(); };
      done();
    });
  }
  function delCar(vin){
    S.cars = S.cars.filter(function(c){ return c.vin !== vin; }); saveCars();
    if(cab()) cab().del("car", vin);
    render();
  }

  document.addEventListener("apex-cab-pulled", function(){ setTimeout(function(){ loadLocal(); loadBands(); }, 50); });
  root.addEventListener("click", function(e){
    var b = e.target.closest("[data-act]"); if(!b || !root.contains(b)) return;
    var act = b.getAttribute("data-act"), id = b.getAttribute("data-id");
    if(act === "tab"){ e.preventDefault(); return setTab(b.getAttribute("data-v")); }
    if(act === "connect") return startConnect();
    if(act === "mailmode"){ S.mailMode = b.getAttribute("data-v"); return render(); }
    if(act === "acctgo"){ S.mailMode = "create"; setTab("set"); setTimeout(function(){ var el = document.getElementById("cabAcct"); if(el && el.scrollIntoView) el.scrollIntoView({behavior:"smooth", block:"start"}); }, 60); return; }
    if(act === "refcopy"){ var u = refUrl(); try{ navigator.clipboard.writeText(u).then(function(){ toast(t("ref_ok")); }); }catch(e){ window.prompt("", u); } return; }
    if(act === "ics") return downloadIcs(id);
    if(act === "pkreact") return reactPick(Number(id), b.getAttribute("data-v"), b);
    if(act === "pkfav"){ var rid = id, fromPick = S.picks && S.picks.list.filter(function(x){ return x.lot_id === rid; })[0]; if(findFav(rid)){ unfav(rid); } else if(fromPick){ var fo = Object.assign({}, fromPick.data, {id:rid}); S.favs.unshift(fo); saveFavs(); if(cab()) cab().put("fav", rid, fo); toast(t("done")); render(); } return; }
    if(act === "dealverify"){ startDealPoll(); setTimeout(function(){ render(true); }, 50); return; }
    if(act === "cmpt"){
      if(S.cmp[id]) delete S.cmp[id];
      else if(cmpIds().length >= 4){ toast(t("cmp_max")); return; }
      else S.cmp[id] = 1;
      return render();
    }
    if(act === "cmpopen"){ if(cmpIds().length < 2){ toast(t("cmp_min")); return; } S.cmpOpen = true; document.body.style.overflow = "hidden"; return render(); }
    if(act === "cmpclose"){ if(e.target.closest(".cabModalCardV1") && !b.matches("button")) return; S.cmpOpen = false; document.body.style.overflow = ""; return render(); }
    if(act === "expcsv") return expCsv();
    if(act === "expcopy") return expCopy();
    if(act === "cmpclear"){ S.cmp = {}; return render(); }
    if(act === "feedclear"){ S.feed = []; lsSet(K.feed, "[]"); return render(); }
    if(act === "ffilter"){ S.favFilter = b.getAttribute("data-v"); return render(); }
    if(act === "unfav") return unfav(id);
    if(act === "addfav") return addFav(id);
    if(act === "follow") return followLot(id);
    if(act === "notetoggle"){ var n = root.querySelector('[data-id="' + id + '"] .cabNoteV1'); if(n){ n.hidden = !n.hidden; var ta = n.querySelector("textarea"); if(!n.hidden && ta) ta.focus(); } return; }
    if(act === "delcar") return delCar(b.getAttribute("data-vin"));
    if(act === "delsub"){ api("alertdel", {token:token(), id:Number(id)}).then(refreshStatus).then(function(){ render(); }); return; }
    if(act === "clearrecent"){
      var ids = S.recent.map(function(r){ return r.id; }); S.recent = []; lsSet(K.rec, "[]");
      if(cab()) ids.slice(0, 60).forEach(function(i){ cab().del("view", i); });
      return render();
    }
    if(act === "autopick"){
      var nv = !S.autopick; b.disabled = true;
      api("cabautopick", {token:token(), on:nv}).then(function(r){ if(r && r.ok){ S.autopick = nv; } render(); }).catch(function(){ b.disabled = false; });
      return;
    }
    if(act === "pushon"){
      b.disabled = true;
      window.apexPush.enable().then(function(r){
        b.disabled = false;
        if(r && r.ok){ pushSt = "on"; toast(t("push_st_on")); window.apexPush.test(); render(); }
        else if(r && r.error === "denied"){ pushSt = "denied"; render(); }
        else{ var e = $("#cabPushErr"); if(e){ e.textContent = t("push_err"); e.hidden = false; } }
      });
      return;
    }
    if(act === "pushoff"){ window.apexPush.disable().then(function(){ pushSt = "off"; render(); }); return; }
    if(act === "pushtest"){ window.apexPush.test().then(function(){ toast(t("push_sent")); }); return; }
    if(act === "logout"){ if(!confirm(t("confirm_out"))) return; pApi("logout"); if(cab()) cab().logout(); ["apexFavsV1", "apexNotesV1", "apexRecentV1"].forEach(function(k){ try{ localStorage.removeItem(k); }catch(e){} }); location.reload(); return; }
    if(act === "wipe"){
      if(!confirm(t("confirm_wipe"))) return;
      var tk = token(), p = tk ? api("cabwipe", {token:tk}) : Promise.resolve();
      Promise.resolve(p).then(function(){ pApi("logout"); if(cab()) cab().logout(); ["apexFavsV1", "apexNotesV1", "apexRecentV1"].forEach(function(k){ try{ localStorage.removeItem(k); }catch(e){} }); location.reload(); });
    }
  });
  root.addEventListener("change", function(e){
    var el = e.target;
    if(el.matches('[data-act="fsort"]')){ S.favSort = el.value; return render(); }
    if(el.matches("[data-pref]")){
      var prefs = {}; $$("[data-pref]").forEach(function(c){ prefs[c.getAttribute("data-pref")] = c.checked; });
      S.prefs = prefs; api("alertprefs", {token:token(), prefs:prefs}).then(function(){ toast(t("saved")); });
    }
  });
  root.addEventListener("input", function(e){ var el = e.target; if(el.matches("textarea[data-note]")) saveNote(el.getAttribute("data-note"), el.value); });
  root.addEventListener("submit", function(e){
    var f = e.target.closest("[data-form]"); if(!f) return;
    e.preventDefault();
    if(f.getAttribute("data-form") === "car") addCar(f.elements.v.value);
    if(f.getAttribute("data-form") === "profile") saveProfile(f);
    if(f.getAttribute("data-form") === "acct_link") submitAccount(f, true);
    if(f.getAttribute("data-form") === "acct_login") submitAccount(f, false);
  });
  document.addEventListener("keydown", function(e){ if(e.key === "Escape" && S.cmpOpen){ S.cmpOpen = false; document.body.style.overflow = ""; render(); } });
  window.addEventListener("hashchange", function(){ var h = location.hash.replace("#", ""); if(h && h !== S.tab) setTab(h); });
  document.addEventListener("visibilitychange", function(){ if(!document.hidden && S.booted){ refreshLive(); loadPicks(); } });

  // ---------- старт ----------
  function boot(){
    var h = location.hash.replace("#", ""); if(["over", "deals", "picks", "fav", "cars", "subs", "recent", "set"].indexOf(h) >= 0) S.tab = h;
    loadLocal(); render();
    var c = cab(), p = accountInit().then(function(){ if(S.acctLoaded) render(); });
    if(true){
      p = p.then(function(){ return token() ? refreshStatus() : null; }).then(function(){
        if((S.bound || S.viaMail) && c) return c.pull(true).then(function(r){
          if(r && r.ready === false) S.ready = false;
          applyLoad(r);
          if(r && r.name){ lsSet(K.name, r.name); }
          if(r && r.items && r.items.car){
            var cars = r.items.car.map(function(it){ return {vin:it.key, label:(it.data && it.data.label) || "", addedAt:(it.data && it.data.addedAt) || it.t}; });
            lsSet(K.cars, JSON.stringify(cars));
          }
        });
      });
    }
    p.then(function(){ loadLocal(); S.booted = true; render(); refreshLive(); refreshTracks(); loadDeals(); loadPicks(); loadBands(); });
  }
  boot();
})();
