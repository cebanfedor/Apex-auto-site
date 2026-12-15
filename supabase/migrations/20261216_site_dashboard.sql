-- Дашборд сайта в админке (16.12.2026): одна функция отдаёт всё для главной страницы админки —
-- KPI периода и прошлого такого же периода (для «▲▼ к прошлому»), посещаемость по дням, сессии (время, глубина, отказы),
-- часы и дни недели (тепловая карта), каналы, посадочные страницы, разделы, самые просматриваемые лоты и машины,
-- устройства/страны/источники, действия (клики) и воронка визит → каталог → лот → расчёт → контакт → заявка, лента последних действий.
-- Читает только site_hits / site_online (без личных данных: vh = хэш ip+ua+соль суток). Время — по Кишинёву.
create or replace function public.site_dashboard(days int default 7)
returns jsonb
language plpgsql
stable
as $fn$
declare
  d int := greatest(1, least(coalesce(days, 7), 90));
  since  timestamptz := (date_trunc('day', now() at time zone 'Europe/Chisinau') - make_interval(days => d - 1)) at time zone 'Europe/Chisinau';
  psince timestamptz := (date_trunc('day', now() at time zone 'Europe/Chisinau') - make_interval(days => 2 * d - 1)) at time zone 'Europe/Chisinau';
  res jsonb;
begin
  with b as (
    select vh, ts, path, ref, dev, ctry, ev, ch, x,
           (ts at time zone 'Europe/Chisinau') as lts,
           (ts >= since) as cur
    from public.site_hits
    where ts >= psince
  ),
  v as (select * from b where ev is null),
  h as (
    select vh, ts, ev, path, ch, dev, lag(ts) over (partition by vh order by ts) as prev
    from b where ev is null or ev = '_hb'
  ),
  m as (
    select *, sum(case when prev is null or ts - prev > interval '30 minutes' then 1 else 0 end) over (partition by vh order by ts) as sid
    from h
  ),
  s as (
    select vh, sid, min(ts) as st,
           extract(epoch from max(ts) - min(ts)) as dur,
           count(*) filter (where ev is null) as views,
           (array_agg(path order by ts) filter (where ev is null))[1] as landing,
           (array_agg(ch order by ts) filter (where ch is not null))[1] as ch,
           (array_agg(dev order by ts))[1] as dev
    from m group by vh, sid
    having count(*) filter (where ev is null) >= 1
  ),
  sc as (select *, (st >= since) as cur from s),
  kv as (select cur, count(distinct (lts::date, vh)) as visitors, count(*) as views from v group by cur),
  ks as (
    select cur, count(*) as sessions,
           coalesce(round(avg(dur)), 0)::int as avg_dur,
           coalesce(round((percentile_cont(0.5) within group (order by dur))::numeric), 0)::int as med_dur,
           coalesce(round(100.0 * count(*) filter (where views = 1) / nullif(count(*), 0)), 0)::int as bounce,
           coalesce(round(avg(views)::numeric, 1), 0) as pps
    from sc group by cur
  ),
  sect as (
    select cur,
      case when path = '/' then 'Главная'
           when path like '/auctions/%' then 'Страницы лотов'
           when path like '/auctions%' then 'Каталог аукционов'
           when path like '/in-transit%' then 'Авто в пути'
           when path like '/korea%' then 'Корея'
           when path like '/canada%' then 'Канада'
           when path like '/tracking%' then 'Отслеживание'
           when path like '/cabinet%' then 'Личный кабинет'
           when path like '/contacts%' then 'Контакты'
           when path like '/vin/%' or path like '/models%' then 'VIN и модели (из поиска)'
           else 'Статьи и прочее' end as sec,
      vh, lts
    from v
  )
  select jsonb_build_object(
    'since', since, 'days', d,
    'kpi', jsonb_build_object(
      'cur', jsonb_build_object(
        'visitors', coalesce((select visitors from kv where cur), 0), 'views', coalesce((select views from kv where cur), 0),
        'sessions', coalesce((select sessions from ks where cur), 0), 'avg_dur', coalesce((select avg_dur from ks where cur), 0),
        'med_dur', coalesce((select med_dur from ks where cur), 0), 'bounce', coalesce((select bounce from ks where cur), 0),
        'pps', coalesce((select pps from ks where cur), 0)),
      'prev', jsonb_build_object(
        'visitors', coalesce((select visitors from kv where not cur), 0), 'views', coalesce((select views from kv where not cur), 0),
        'sessions', coalesce((select sessions from ks where not cur), 0), 'avg_dur', coalesce((select avg_dur from ks where not cur), 0),
        'med_dur', coalesce((select med_dur from ks where not cur), 0), 'bounce', coalesce((select bounce from ks where not cur), 0),
        'pps', coalesce((select pps from ks where not cur), 0))
    ),
    'online', (select count(*) from public.site_online where ts > now() - interval '5 minutes'),
    'online30', (select count(*) from public.site_online where ts > now() - interval '30 minutes'),
    'online_pages', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'n', n) order by n desc)
      from (select path, count(*) n from public.site_online where ts > now() - interval '5 minutes' group by path order by n desc limit 8) t), '[]'::jsonb),
    'hours24', coalesce((select jsonb_agg(jsonb_build_object('t', hr, 'v', c) order by hr)
      from (select date_trunc('hour', ts) hr, count(distinct vh) c from public.site_hits where ts > now() - interval '24 hours' and ev is null group by 1) x), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object('day', g.dt, 'visitors', coalesce(a.v, 0), 'views', coalesce(a.w, 0), 'sessions', coalesce(sx.n, 0)) order by g.dt)
      from (select generate_series((since at time zone 'Europe/Chisinau')::date, (now() at time zone 'Europe/Chisinau')::date, interval '1 day')::date as dt) g
      left join (select lts::date dt, count(distinct vh) v, count(*) w from v where cur group by 1) a on a.dt = g.dt
      left join (select (st at time zone 'Europe/Chisinau')::date dt, count(*) n from sc where cur group by 1) sx on sx.dt = g.dt), '[]'::jsonb),
    'prev_series', coalesce((select jsonb_agg(jsonb_build_object('day', g.dt, 'visitors', coalesce(a.v, 0), 'views', coalesce(a.w, 0)) order by g.dt)
      from (select generate_series((psince at time zone 'Europe/Chisinau')::date, ((since at time zone 'Europe/Chisinau')::date - 1), interval '1 day')::date as dt) g
      left join (select lts::date dt, count(distinct vh) v, count(*) w from v where not cur group by 1) a on a.dt = g.dt), '[]'::jsonb),
    'hourly', coalesce((select jsonb_agg(jsonb_build_object('h', hh, 'n', n) order by hh)
      from (select extract(hour from lts)::int hh, count(*) n from v where cur group by 1) x), '[]'::jsonb),
    'heat', coalesce((select jsonb_agg(jsonb_build_object('dow', dw, 'h', hh, 'n', n))
      from (select extract(isodow from lts)::int dw, extract(hour from lts)::int hh, count(*) n from v where cur group by 1, 2) x), '[]'::jsonb),
    'dur', (select jsonb_build_object(
        'lt10', count(*) filter (where dur < 10), 'lt30', count(*) filter (where dur >= 10 and dur < 30),
        'lt60', count(*) filter (where dur >= 30 and dur < 60), 'lt180', count(*) filter (where dur >= 60 and dur < 180),
        'lt600', count(*) filter (where dur >= 180 and dur < 600), 'ge600', count(*) filter (where dur >= 600)) from sc where cur),
    'pages', (select jsonb_build_object(
        'p1', count(*) filter (where views = 1), 'p2', count(*) filter (where views = 2),
        'p3_5', count(*) filter (where views between 3 and 5), 'p6_10', count(*) filter (where views between 6 and 10),
        'p11', count(*) filter (where views > 10)) from sc where cur),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('ch', ch, 'sessions', n, 'avg_dur', ad, 'bounce', bn, 'pps', pp) order by n desc)
      from (select coalesce(ch, '(unknown)') ch, count(*) n, coalesce(round(avg(dur)), 0)::int ad,
                   coalesce(round(100.0 * count(*) filter (where views = 1) / nullif(count(*), 0)), 0)::int bn,
                   coalesce(round(avg(views)::numeric, 1), 0) pp
            from sc where cur group by 1 order by n desc limit 12) x), '[]'::jsonb),
    'landing', coalesce((select jsonb_agg(jsonb_build_object('page', pg, 'sessions', n, 'bounce', bn) order by n desc)
      from (select case when landing like '/auctions/%' then '/auctions/… (страница лота)' when landing like '/in-transit/%' then '/in-transit/… (объявление)'
                       when landing like '/korea/%' then '/korea/… (машина)' when landing like '/canada/%' then '/canada/… (машина)'
                       when landing like '/vin/%' then '/vin/… (по VIN)' when landing like '/models/%' then '/models/… (модель)' else landing end pg,
                   count(*) n, coalesce(round(100.0 * count(*) filter (where views = 1) / nullif(count(*), 0)), 0)::int bn
            from sc where cur group by 1 order by n desc limit 10) x), '[]'::jsonb),
    'sections', coalesce((select jsonb_agg(jsonb_build_object('sec', sec, 'views', w, 'prev', pw) order by w desc)
      from (select sec, count(*) filter (where cur) w, count(*) filter (where not cur) pw from sect group by sec) x where w > 0 or pw > 0), '[]'::jsonb),
    'top_lots', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'views', w, 'visitors', c) order by w desc)
      from (select path, count(*) w, count(distinct vh) c from v where cur and path like '/auctions/%' group by path order by w desc limit 12) x), '[]'::jsonb),
    'top_cars', coalesce((select jsonb_agg(jsonb_build_object('path', path, 'views', w, 'visitors', c) order by w desc)
      from (select path, count(*) w, count(distinct vh) c from v where cur and (path like '/korea/%' or path like '/canada/%' or path like '/in-transit/%') group by path order by w desc limit 10) x), '[]'::jsonb),
    'refs', coalesce((select jsonb_agg(jsonb_build_object('ref', r, 'visitors', c) order by c desc)
      from (select ref r, count(distinct (lts::date, vh)) c from v where cur and ref is not null and ref <> '' group by 1 order by c desc limit 10) x), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('d', dv, 'visitors', c) order by c desc)
      from (select coalesce(dev, '?') dv, count(distinct (lts::date, vh)) c from v where cur group by 1) x), '[]'::jsonb),
    'countries', coalesce((select jsonb_agg(jsonb_build_object('c', cc, 'visitors', c) order by c desc)
      from (select coalesce(nullif(ctry, ''), '—') cc, count(distinct (lts::date, vh)) c from v where cur group by 1 order by c desc limit 8) x), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('ev', ev, 'n', n, 'visitors', c, 'prev', pn) order by n desc)
      from (select ev, count(*) filter (where cur) n, count(distinct vh) filter (where cur) c, count(*) filter (where not cur) pn
            from b where ev is not null and ev <> '_hb' group by ev order by 2 desc limit 40) x where n > 0 or pn > 0), '[]'::jsonb),
    'funnel', jsonb_build_object(
      'all', (select count(distinct (lts::date, vh)) from v where cur),
      'catalog', (select count(distinct (lts::date, vh)) from v where cur and path in ('/auctions', '/korea', '/canada', '/in-transit')),
      'lot', (select count(distinct (lts::date, vh)) from v where cur and (path like '/auctions/_%' or path like '/korea/_%' or path like '/canada/_%' or path like '/in-transit/_%')),
      'calc', (select count(distinct (lts::date, vh)) from b where cur and ev ~ '^(calc_use|calc_result)'),
      'contact', (select count(distinct (lts::date, vh)) from b where cur and ev ~ '^(contact_click|lead_open)'),
      'lead', (select count(distinct (lts::date, vh)) from b where cur and ev ~ '^lead_sent')),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('ts', ts, 'ev', ev, 'path', path, 'dev', dev, 'ctry', ctry, 'ch', ch) order by ts desc)
      from (select ts, ev, path, dev, ctry, ch from b where ts > now() - interval '3 hours' and (ev is null or ev <> '_hb') order by ts desc limit 30) x), '[]'::jsonb)
  ) into res;
  return res;
end;
$fn$;

-- Нужна только серверу (сервисный ключ): закрываем от публичных ролей Supabase.
revoke execute on function public.site_dashboard(int) from public, anon, authenticated;
notify pgrst, 'reload schema';
