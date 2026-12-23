-- Страны посетителей (24.12.2026, Федор: «аналитика по странам»): кто заходит, кто считает, кому интересен контакт, кто оставил заявку,
-- какие порты выбирают. Читает только site_hits (vh — хэш, личных данных нет). Время — последние N дней (1..90).
create or replace function public.site_countries(days int default 30)
returns jsonb
language sql
stable
as $fn$
  with p as (select greatest(1, least(coalesce(days, 30), 90)) as d),
  b as (
    select h.vh, coalesce(nullif(h.ctry, ''), '—') as c, h.ev, h.path, h.ts
    from public.site_hits h, p
    where h.ts >= now() - make_interval(days => p.d) and (h.ev is null or h.ev <> '_hb')
  )
  select jsonb_build_object(
    'days', (select d from p),
    'countries', coalesce((select jsonb_agg(jsonb_build_object('c', c, 'visitors', vis, 'views', views, 'calc', calc, 'contact', contact, 'lead', lead, 'import', imp) order by vis desc)
      from (
        select c,
               count(distinct (ts::date, vh)) filter (where ev is null) as vis,
               count(*) filter (where ev is null) as views,
               count(distinct (ts::date, vh)) filter (where ev ~ '^(calc_use|calc_result)') as calc,
               count(distinct (ts::date, vh)) filter (where ev ~ '^(contact_click|lead_open)') as contact,
               count(distinct (ts::date, vh)) filter (where ev ~ '^lead_sent') as lead,
               count(distinct (ts::date, vh)) filter (where ev is null and path like '/import/%') as imp
        from b group by c order by vis desc limit 25
      ) x), '[]'::jsonb),
    'dest', coalesce((select jsonb_agg(jsonb_build_object('c', c, 'd', split_part(ev, ':', 2), 'n', n) order by n desc)
      from (select c, ev, count(*) as n from b where ev like 'dest\_pick:%' group by c, ev order by n desc limit 40) y), '[]'::jsonb)
  );
$fn$;
