-- Страна покупателя проданных лотов за N дней (15.12.2026, Федор: «в какую страну уходят проданные машины»).
-- Фид auctionsapi отдаёт buyer_country (ISO-2) НЕ для каждого лота: у Copart примерно у 20–30% проданных, у IAAI — ни у одного
-- (проверено 15.12.2026 сырым search-lot), поэтому считаем только Copart и по тем лотам, где страна известна. Читает payload — запрос заметно тяжелее
-- обычных (~55 с на неделю данных — дольше лимита Vercel), поэтому её раз в сутки считает pg_cron (refresh_auction_week_buyers → alert_meta),
-- а server/auction-week.js (текст итогов недели) читает готовый снимок.
create or replace function public.auction_week_buyers(days int default 7)
returns jsonb language sql security definer set statement_timeout = '90s' as $$
with w as (
  select upper(payload->>'buyerCountry') as cc
  from public.api_lots
  where archived = true and status_id = 6 and final_bid > 0
    and sale_date >= now() - make_interval(days => days) and sale_date <= now()
    and auction = 'copart' and vehicle_type_id = 1 and year >= 2015 and country in ('us', 'ca')
)
select jsonb_build_object(
  'copart_sold', (select count(*) from w),
  'known', (select count(*) from w where cc ~ '^[A-Z]{2}$'),
  'top', coalesce((select jsonb_agg(jsonb_build_object('cc', cc, 'n', n) order by n desc)
                   from (select cc, count(*) n from w where cc ~ '^[A-Z]{2}$' group by cc order by n desc limit 15) t), '[]'::jsonb)
);
$$;
revoke execute on function public.auction_week_buyers(int) from public, anon, authenticated;

-- Снимок за 7 дней в alert_meta (читает сайт). Запускает pg_cron раз в сутки.
create or replace function public.refresh_auction_week_buyers()
returns void language plpgsql security definer set statement_timeout = '10min' as $$
begin
  insert into public.alert_meta(k, v, updated_at) values ('auction_week_buyers', public.auction_week_buyers(7), now())
  on conflict (k) do update set v = excluded.v, updated_at = excluded.updated_at;
end $$;
revoke execute on function public.refresh_auction_week_buyers() from public, anon, authenticated;

-- Расписание (отдельным запросом): select cron.schedule('auction-week-buyers-daily', '30 3 * * *', 'select public.refresh_auction_week_buyers()');
-- Первый расчёт вручную (отдельным запросом, ~1 мин): select public.refresh_auction_week_buyers();
