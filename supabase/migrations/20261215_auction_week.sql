-- Итоги недели с аукциона (15.12.2026): одна функция считает всю статистику проданных за N дней лотов.
-- Вызывает сервер (server/auction-week.js): понедельник утром — сводка менеджеру в Telegram,
-- в админке (Аналитика → «Итоги недели с аукциона») — предпросмотр и публикация в канал.
-- Выполнить в Supabase → SQL Editor одним запросом. Читает архив по индексу idx_arch_date (20261205_archive_indexes), БД не нагружает.
-- Считаются только легковые (vehicle_type_id=1), США/Канада, 2015+ года, статус «продан» с ценой.

create or replace function public.auction_week_stats(days int default 7)
returns jsonb language sql security definer set statement_timeout = '90s' as $$
with w as materialized (
  select id, auction, make_id, model_id, year, final_bid, damage, fuel_x, title,
         (sale_date >= now() - make_interval(days => days)) as cur
  from public.api_lots
  where archived = true and status_id = 6 and final_bid > 0
    and sale_date >= now() - make_interval(days => 2 * days) and sale_date <= now()
    and vehicle_type_id = 1 and year >= 2015 and country in ('us', 'ca')
), c as (select * from w where cur)
select jsonb_build_object(
  'days', days,
  'sold', (select count(*) from c),
  'sold_prev', (select count(*) from w where not cur),
  'median', (select percentile_cont(0.5) within group (order by final_bid) from c),
  'median_prev', (select percentile_cont(0.5) within group (order by final_bid) from w where not cur),
  'by_auction', coalesce((select jsonb_agg(jsonb_build_object('auction', auction, 'n', n, 'median', med))
      from (select auction, count(*) n, percentile_cont(0.5) within group (order by final_bid) med from c group by auction) x), '[]'::jsonb),
  'top_priced', coalesce((select jsonb_agg(t) from (select id, auction, title, year, final_bid from c order by final_bid desc, id limit 5) t), '[]'::jsonb),
  'top_models', coalesce((select jsonb_agg(jsonb_build_object('n', g.n, 'med', g.med,
        'make', (select payload->>'make' from public.api_lots a where a.make_id = g.make_id and a.model_id = g.model_id limit 1),
        'model', (select payload->>'model' from public.api_lots a where a.make_id = g.make_id and a.model_id = g.model_id limit 1)) order by g.n desc)
      from (select make_id, model_id, count(*) n, percentile_cont(0.5) within group (order by final_bid) med
            from c where model_id is not null group by make_id, model_id order by count(*) desc limit 8) g), '[]'::jsonb),
  'brackets', (select jsonb_build_object(
      'lt5',   count(*) filter (where final_bid < 5000),
      'b5_10', count(*) filter (where final_bid >= 5000 and final_bid < 10000),
      'b10_20', count(*) filter (where final_bid >= 10000 and final_bid < 20000),
      'ge20',  count(*) filter (where final_bid >= 20000)) from c),
  'damage', (select jsonb_build_object(
      'front',  count(*) filter (where damage ilike '%front%'),
      'rear',   count(*) filter (where damage ilike '%rear%'),
      'side',   count(*) filter (where damage ilike '%side%'),
      'water',  count(*) filter (where damage ilike '%water%' or damage ilike '%flood%'),
      'fire',   count(*) filter (where damage ilike '%burn%' or damage ilike '%fire%'),
      'hail',   count(*) filter (where damage ilike '%hail%' or damage ilike '%storm%'),
      'minor',  count(*) filter (where damage ilike '%minor dent%' or damage ilike '%normal wear%' or damage ilike '%scratches%')) from c),
  'fuel', (select jsonb_build_object(
      'electric', count(*) filter (where fuel_x = 2),
      'hybrid',   count(*) filter (where fuel_x in (3, 5))) from c)
);
$$;
revoke execute on function public.auction_week_stats(int) from public, anon, authenticated;
