-- Среднее время на сайте (15.12.2026): раньше site_stats считал длительность как max(ts)-min(ts) посетителя за сутки →
-- вкладка, открытая утром и вечером, давала «часы» (в админке было 4180 с). Теперь сессия = серия просмотров/хартбитов
-- без пауз дольше 30 минут. Возвращает avg/median длительности, долю отказов (сессия из 1 просмотра) и число сессий.
create or replace function public.site_engagement(days int default 7)
returns jsonb
language sql
stable
as $fn$
  with p as (
    select (date_trunc('day', now() at time zone 'Europe/Chisinau') - make_interval(days => greatest(1, least(coalesce(days, 7), 90)) - 1)) at time zone 'Europe/Chisinau' as since
  ),
  h as (
    select vh, ts, ev, lag(ts) over (partition by vh order by ts) as prev
    from public.site_hits, p
    where ts >= p.since and (ev is null or ev = '_hb')
  ),
  m as (
    select vh, ts, ev,
           sum(case when prev is null or ts - prev > interval '30 minutes' then 1 else 0 end) over (partition by vh order by ts) as sid
    from h
  ),
  s as (
    select vh, sid, count(*) filter (where ev is null) as views, extract(epoch from max(ts) - min(ts)) as dur
    from m group by vh, sid
    having count(*) filter (where ev is null) >= 1
  )
  select jsonb_build_object(
    'avg_duration_sec', coalesce(round(avg(dur))::int, 0),
    'median_duration_sec', coalesce(round((percentile_cont(0.5) within group (order by dur))::numeric)::int, 0),
    'bounce_rate', coalesce(round(100.0 * count(*) filter (where views = 1) / nullif(count(*), 0))::int, 0),
    'sessions', count(*)
  ) from s;
$fn$;

revoke execute on function public.site_engagement(int) from public, anon, authenticated;
notify pgrst, 'reload schema';
