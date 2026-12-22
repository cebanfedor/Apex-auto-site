-- Счётчики фильтров (facet_counts) — 22.12.2026, Федор: «оптимизируй facet, XL пока не берём».
-- Проблема: facet_counts считал group by по api_lots (7 ГБ, строка ~1,8 КБ из-за payload; активных строк 750 тыс., из них ~600 тыс. без даты торгов).
-- На холодном кэше один запрос читал ~70 тыс. страниц с диска и занимал до 100 с, наши 10 с не хватало → кэш ни разу не наполнялся.
-- Решение: две узкие материализованные копии (только колонки-фильтры, ~100 байт на строку): lot_facets — активные лоты (pg_cron раз в час, :12),
-- lot_facets_arch — архив продаж (pg_cron раз в сутки, 03:40). Счётчики считаются по копии (десятки–сотни мс). Нет копии/не наполнена — прежняя функция (facet_counts_heavy).
-- Уже применено через Supabase MCP 22.12.2026. Откат: см. конец файла.

create materialized view if not exists public.lot_facets as
select id, make_id, model_id, country, vehicle_type_id, status_id, sale_date, live_until, auction, buy_now,
  coalesce(fuel_x, fuel_id)::int as fuel_eff, body_id, drive_id, transmission_id, cylinders, condition_id,
  state_code, year, current_bid, odometer_mi, engine_l, resale,
  coalesce((payload->>'timed') = 'true', false) as timed,
  coalesce((payload->>'saleStatusKey') = 'no_reserve', false) as no_reserve
from public.api_lots where archived = false
with no data;
create unique index if not exists lot_facets_id_uq on public.lot_facets (id);
revoke all on public.lot_facets from public, anon, authenticated;

create or replace function public.refresh_lot_facets()
returns void language plpgsql security definer set statement_timeout = '15min' as $$
begin
  if not pg_try_advisory_xact_lock(771022) then return; end if;
  if exists (select 1 from pg_matviews where schemaname = 'public' and matviewname = 'lot_facets' and ispopulated) then
    refresh materialized view concurrently public.lot_facets;
  else
    refresh materialized view public.lot_facets;
  end if;
end $$;
revoke execute on function public.refresh_lot_facets() from public, anon, authenticated;

-- прежняя функция остаётся как запасная (архив + копия не наполнена)
alter function public.facet_counts(jsonb) rename to facet_counts_heavy;

create materialized view if not exists public.lot_facets_arch as
select id, make_id, model_id, country, vehicle_type_id, status_id, sale_date, live_until, auction, buy_now,
  coalesce(fuel_x, fuel_id)::int as fuel_eff, body_id, drive_id, transmission_id, cylinders, condition_id,
  state_code, year, current_bid, odometer_mi, engine_l, resale,
  coalesce((payload->>'timed') = 'true', false) as timed,
  coalesce((payload->>'saleStatusKey') = 'no_reserve', false) as no_reserve
from public.api_lots where archived = true and status_id = 6 and final_bid > 0
with no data;
create unique index if not exists lot_facets_arch_id_uq on public.lot_facets_arch (id);
revoke all on public.lot_facets_arch from public, anon, authenticated;

create or replace function public.refresh_lot_facets_arch()
returns void language plpgsql security definer set statement_timeout = '30min' as $$
begin
  if not pg_try_advisory_xact_lock(771023) then return; end if;
  if exists (select 1 from pg_matviews where schemaname = 'public' and matviewname = 'lot_facets_arch' and ispopulated) then
    refresh materialized view concurrently public.lot_facets_arch;
  else
    refresh materialized view public.lot_facets_arch;
  end if;
end $$;
revoke execute on function public.refresh_lot_facets_arch() from public, anon, authenticated;

create or replace function public.facet_counts(p jsonb)
returns table(mk int, md int, n bigint)
language plpgsql stable security definer set statement_timeout = '25s' as $$
declare
  w text[] := array['country is distinct from ''kr'''];
  tab text := coalesce(p->>'tab', 'all');
  src text := case when coalesce(p->>'tab', 'all') = 'archived' then 'lot_facets_arch' else 'lot_facets' end;
  sales text[] := '{}';
  s text;
  has_sale boolean := false;
  live text := '(sale_date >= now() or live_until >= now() or (live_until is null and sale_date >= now() - interval ''30 minutes''))';
begin
  -- Нужной узкой копии нет / не наполнена — прежняя тяжёлая функция по api_lots.
  if not exists (select 1 from pg_matviews where schemaname = 'public' and matviewname = src and ispopulated) then
    return query select * from public.facet_counts_heavy(p);
    return;
  end if;

  if p->>'auction' in ('copart', 'iaai') then w := w || format('auction = %L', p->>'auction'); end if;

  if jsonb_array_length(coalesce(p->'vtype', '[]'::jsonb)) > 0 then
    w := w || format('vehicle_type_id = any(%L::int[])', public._facet_ints(p->'vtype'));
  else
    w := w || 'vehicle_type_id is distinct from 3'::text;
  end if;

  if jsonb_array_length(coalesce(p->'sale', '[]'::jsonb)) > 0 then
    for s in select jsonb_array_elements_text(p->'sale') loop
      if s = 'timed' then sales := sales || 'timed'::text;
      elsif s = 'no_reserve' then sales := sales || 'no_reserve'::text;
      elsif s = 'on_approval' then sales := sales || 'status_id = 4'::text;
      end if;
    end loop;
    if coalesce(array_length(sales, 1), 0) > 0 then
      w := w || ('(' || array_to_string(sales, ' or ') || ')');
      has_sale := true;
    end if;
  end if;

  if tab = 'archived' then
    w := w || 'sale_date <= now()'::text;
  elsif tab = 'buy_now' then
    w := w || 'buy_now > 0 and status_id is distinct from 6 and (sale_date >= now() - interval ''24 hours'' or sale_date is null)'::text;
  elsif tab = 'soon' then
    w := w || ('status_id is distinct from 6 and sale_date <= now() + interval ''48 hours'' and ' || live);
  else
    w := w || ('status_id is distinct from 6 and (' || live || case when has_sale then '' else ' or sale_date is null' end || ')');
  end if;

  if jsonb_array_length(coalesce(p->'fuel', '[]'::jsonb)) > 0 then w := w || format('fuel_eff = any(%L::int[])', public._facet_ints(p->'fuel')); end if;
  if jsonb_array_length(coalesce(p->'body', '[]'::jsonb)) > 0 then w := w || format('body_id = any(%L::int[])', public._facet_ints(p->'body')); end if;
  if jsonb_array_length(coalesce(p->'drive', '[]'::jsonb)) > 0 then w := w || format('drive_id = any(%L::int[])', public._facet_ints(p->'drive')); end if;
  if jsonb_array_length(coalesce(p->'trans', '[]'::jsonb)) > 0 then w := w || format('transmission_id = any(%L::int[])', public._facet_ints(p->'trans')); end if;
  if jsonb_array_length(coalesce(p->'cyl', '[]'::jsonb)) > 0 then w := w || format('cylinders = any(%L::int[])', public._facet_ints(p->'cyl')); end if;
  if jsonb_array_length(coalesce(p->'cond', '[]'::jsonb)) > 0 then w := w || format('condition_id = any(%L::int[])', public._facet_ints(p->'cond')); end if;
  if jsonb_array_length(coalesce(p->'country', '[]'::jsonb)) = 1 then w := w || format('country = %L', case when p->'country'->>0 = 'ca' then 'ca' else 'us' end); end if;
  if coalesce(p->>'state', '') <> '' then w := w || format('state_code = %L', lower(p->>'state')); end if;

  if p->>'year_from' is not null then w := w || format('year >= %s', (p->>'year_from')::int); end if;
  if p->>'year_to' is not null then w := w || format('year <= %s', (p->>'year_to')::int); end if;
  if p->>'bid_from' is not null then w := w || format('current_bid >= %s', (p->>'bid_from')::int); end if;
  if p->>'bid_to' is not null then w := w || format('current_bid <= %s', (p->>'bid_to')::int); end if;
  if p->>'buynow_from' is not null then w := w || format('buy_now >= %s', (p->>'buynow_from')::int); end if;
  if p->>'buynow_to' is not null then w := w || format('buy_now <= %s', (p->>'buynow_to')::int); end if;
  if p->>'odo_from' is not null then w := w || format('odometer_mi >= %s', (p->>'odo_from')::int); end if;
  if p->>'odo_to' is not null then w := w || format('odometer_mi <= %s', (p->>'odo_to')::int); end if;
  if p->>'eng_from' is not null or p->>'eng_to' is not null then
    w := w || 'engine_l > 0'::text;
    if p->>'eng_from' is not null then w := w || format('engine_l >= %s', (p->>'eng_from')::numeric); end if;
    if p->>'eng_to' is not null then w := w || format('engine_l <= %s', (p->>'eng_to')::numeric); end if;
  end if;
  if coalesce(p->>'smart', '') = '1' then w := w || '(resale is null or resale = 0)'::text; end if;

  return query execute format('select make_id, model_id, count(*)::bigint from public.%I where ', src) || array_to_string(w, ' and ') || ' group by 1, 2';
end $$;
revoke execute on function public.facet_counts(jsonb) from public, anon, authenticated;

-- расписание (pg_cron): живые — раз в час в :12, архив — раз в сутки 03:40. Таймаут задаём в самой команде (внутри функции он не поднимается).
-- Первое наполнение делалось одноразовыми минутными задачами (lot_facets_first / lot_facets_arch_first) — их потом надо снять (cron.unschedule).
select cron.schedule('refresh_lot_facets', '12 * * * *', 'set statement_timeout = ''20min''; select public.refresh_lot_facets();');
select cron.schedule('refresh_lot_facets_arch', '40 3 * * *', 'set statement_timeout = ''30min''; select public.refresh_lot_facets_arch();');

-- ОТКАТ (если что-то пойдёт не так):
--   select cron.unschedule('refresh_lot_facets'); select cron.unschedule('refresh_lot_facets_arch');
--   drop function public.facet_counts(jsonb);
--   alter function public.facet_counts_heavy(jsonb) rename to facet_counts;
--   drop materialized view public.lot_facets; drop materialized view public.lot_facets_arch; drop function public.refresh_lot_facets(); drop function public.refresh_lot_facets_arch();
