-- Каналы трафика, воронка заявок и спрос по поискам (04.12.2026).
-- Выполнить целиком в Supabase → SQL Editor (вставить СОДЕРЖИМОЕ, не имя файла). Безопасно запускать повторно.

-- 1) Канал в каждом визите/событии и подпись поиска
alter table public.site_hits add column if not exists ch text;     -- «google/organic», «instagram/social», «(direct)/(none)»
alter table public.site_hits add column if not exists x  jsonb;    -- для search_q / search_zero: {l: подпись поиска, n: сколько нашлось, s: us|ca|kr}
create index if not exists idx_site_hits_ch on public.site_hits (ch, ts desc) where ch is not null;

-- 2) Канал в заявке (CRM): откуда пришёл клиент
alter table public.leads add column if not exists channel     text;   -- последнее не прямое касание за 30 дней
alter table public.leads add column if not exists first_touch text;   -- первое касание (до 90 дней)
alter table public.leads add column if not exists landing     text;   -- страница, на которую человек зашёл
alter table public.leads add column if not exists campaign    text;   -- utm_campaign

-- 3) Сводка для админки и еженедельного отчёта в Telegram
create or replace function public.site_attr_stats(days int default 7)
returns jsonb
language plpgsql
stable
as $fn$
declare
  d int := greatest(1, least(coalesce(days, 7), 90));
  since timestamptz := (date_trunc('day', now() at time zone 'Europe/Chisinau') - make_interval(days => d - 1)) at time zone 'Europe/Chisinau';
begin
  return jsonb_build_object(
    'channels', coalesce((select jsonb_agg(jsonb_build_object('ch', ch, 'visitors', v, 'views', w, 'leads', l, 'contacts', c, 'calc', k, 'lead_open', o) order by v desc, l desc)
      from (
        select coalesce(ch, '(unknown)') as ch,
               count(distinct vh) filter (where ev is null) as v,
               count(*)           filter (where ev is null) as w,
               count(*)           filter (where ev like 'lead_sent%') as l,
               count(*)           filter (where ev like 'contact_click%') as c,
               count(*)           filter (where ev = 'calc_result') as k,
               count(*)           filter (where ev = 'lead_open') as o
        from public.site_hits
        where ts >= since and (ev is null or ev like 'lead_sent%' or ev like 'contact_click%' or ev in ('calc_result', 'lead_open'))
        group by 1
        order by v desc, l desc
        limit 25
      ) t), '[]'::jsonb),
    'searches', coalesce((select jsonb_agg(jsonb_build_object('q', q, 'n', n, 'visitors', v, 'avg_found', a) order by n desc)
      from (select x->>'l' as q, count(*) as n, count(distinct vh) as v, round(avg(nullif(x->>'n', '')::numeric)) as a
            from public.site_hits where ts >= since and ev = 'search_q' and x ? 'l'
            group by 1 order by n desc limit 20) s), '[]'::jsonb),
    'zero', coalesce((select jsonb_agg(jsonb_build_object('q', q, 'n', n, 'visitors', v) order by n desc)
      from (select x->>'l' as q, count(*) as n, count(distinct vh) as v
            from public.site_hits where ts >= since and ev = 'search_zero' and x ? 'l'
            group by 1 order by n desc limit 20) z), '[]'::jsonb)
  );
end;
$fn$;

revoke execute on function public.site_attr_stats(int) from public, anon, authenticated;

notify pgrst, 'reload schema';
