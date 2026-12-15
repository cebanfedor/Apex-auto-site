-- «Спрос» в админке (15.12.2026, Федор: «прослеживать что ищут люди — любые машины, все действия людей, чтобы предлагать варианты в канале»).
-- Всё из site_hits (анонимно, без cookie): что ищут (search_q / search_zero), какие лоты смотрят/избранят/считают/пишут, лента последних действий.
-- Читает только сервер (service_role): права anon/authenticated отозваны.
create or replace function public.demand_stats(days int default 7)
returns jsonb
language plpgsql
stable
as $fn$
declare
  d int := greatest(1, least(coalesce(days, 7), 90));
  since timestamptz := (date_trunc('day', now() at time zone 'Europe/Chisinau') - make_interval(days => d - 1)) at time zone 'Europe/Chisinau';
begin
  return jsonb_build_object(
    -- поиски: подпись «Марка · Модель · годы [US/KR/CA]»; n — сколько нашлось (среднее), zero — сколько раз «ничего не найдено»
    'searches', coalesce((select jsonb_agg(to_jsonb(t) order by t.searches desc, t.visitors desc) from (
      select x->>'l' as label, count(*) as searches, count(distinct vh) as visitors,
             count(*) filter (where ev = 'search_zero') as zero, round(avg(nullif((x->>'n')::int, 0)))::int as found
      from public.site_hits
      where ts >= since and ev in ('search_q', 'search_zero') and x->>'l' is not null
      group by 1 order by count(*) desc, count(distinct vh) desc limit 40) t), '[]'::jsonb),
    -- лоты: просмотры и действия по странице лота (у одного лота бывает несколько slug — группируем по «площадка-номер»)
    'lots', coalesce((select jsonb_agg(to_jsonb(t) order by t.score desc, t.views desc) from (
      select min(path) as path, substring(path from '^/auctions/([a-z]+-[0-9]+)') as lot, count(*) filter (where ev is null) as views, count(distinct vh) filter (where ev is null) as visitors,
             count(*) filter (where ev = 'fav_add') as favs, count(*) filter (where ev in ('alert_lot')) as alerts,
             count(*) filter (where ev like 'contact_click%') as contacts, count(*) filter (where ev = 'calc_use') as calcs,
             count(*) filter (where ev = 'lead_open') as leads,
             (count(*) filter (where ev = 'contact_click') * 5 + count(*) filter (where ev = 'lead_open') * 4 + count(*) filter (where ev = 'fav_add') * 3
              + count(*) filter (where ev = 'alert_lot') * 3 + count(*) filter (where ev = 'calc_use') * 2 + count(distinct vh) filter (where ev is null)) as score
      from public.site_hits
      where ts >= since and path ~ '^/auctions/[a-z]+-[0-9]+' and (ev is null or ev in ('fav_add', 'alert_lot', 'calc_use', 'lead_open') or ev like 'contact_click%')
      group by 2 order by score desc, views desc limit 30) t), '[]'::jsonb),
    -- лента последних действий (кроме служебных хартбитов); vh — короткий анонимный id посетителя в пределах суток
    'feed', coalesce((select jsonb_agg(to_jsonb(t) order by t.ts desc) from (
      select ts, left(vh, 5) as v, dev, ctry, coalesce(ev, 'view') as ev, path, x->>'l' as label, (x->>'n')::int as found
      from public.site_hits where ts >= now() - interval '48 hours' and (ev is null or ev <> '_hb')
      order by ts desc limit 250) t), '[]'::jsonb)
  );
end;
$fn$;

revoke execute on function public.demand_stats(int) from public, anon, authenticated;
notify pgrst, 'reload schema';
