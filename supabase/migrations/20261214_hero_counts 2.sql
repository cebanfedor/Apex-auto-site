-- Суточный снимок «сколько активных лотов у каждой марки/модели» для hero главной (14.12.2026).
-- Считает pg_cron раз в сутки (ночью), сайт читает готовое (action=heromakes) — тяжёлый group by по всей базе в запросе пользователя не нужен.
create table if not exists public.hero_counts (
  id int primary key,
  v jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.hero_counts enable row level security;

create or replace function public.refresh_hero_counts()
returns void language plpgsql security definer set statement_timeout = '10min' as $$
declare mk jsonb; md jsonb;
begin
  create temp table _hc on commit drop as
    select make_id as mk, model_id as md, count(*)::int as n
    from public.api_lots
    where country is distinct from 'kr'
      and vehicle_type_id is distinct from 3
      and archived = false
      and status_id is distinct from 6
      and (sale_date >= now() or live_until >= now()
           or (live_until is null and sale_date >= now() - interval '30 minutes')
           or sale_date is null)
    group by 1, 2;
  select coalesce(jsonb_object_agg(t.mk::text, t.s), '{}'::jsonb) into mk
    from (select _hc.mk, sum(_hc.n)::int as s from _hc where _hc.mk is not null group by _hc.mk) t;
  select coalesce(jsonb_object_agg(_hc.md::text, _hc.n), '{}'::jsonb) into md from _hc where _hc.md is not null;
  insert into public.hero_counts(id, v, updated_at) values (1, jsonb_build_object('makes', mk, 'models', md), now())
    on conflict (id) do update set v = excluded.v, updated_at = excluded.updated_at;
end $$;
revoke execute on function public.refresh_hero_counts() from public, anon, authenticated;
