-- 23.12.2026 — сводная таблица для SEO-хабов /makes, /states, /damage (api/hub-page.js, server/hub-data.js).
-- Применено в проде через Supabase MCP. Пересчёт раз в сутки (03:50 UTC, pg_cron), один проход по проданным лотам (~3 мин) + чтение lot_facets.
-- Страницы только читают ~3 тыс. готовых строк. Откат: select cron.unschedule('refresh_hub_stats'); drop function public.refresh_hub_stats(); drop table public.hub_stats;

create table if not exists public.hub_stats (
  kind text not null,            -- make | model | state | damage | make_damage
  k1 text not null,              -- make_id / model_id / state / damage-slug
  k2 text not null default '',   -- для model: make_id; для make_damage: damage-slug
  live int not null default 0,   -- предстоящие торги сейчас (США)
  sold int not null default 0,   -- продано (архив США, 2010+, без утиля/огня/воды)
  med int, p25 int, p75 int,     -- цена продажи, округлена до $50
  extra jsonb,                   -- для make: {years:{год:лотов}, fuel:{fuel_eff:лотов}}
  updated_at timestamptz not null default now(),
  primary key (kind, k1, k2)
);
alter table public.hub_stats enable row level security;
revoke all on public.hub_stats from anon, authenticated;

-- Функция refresh_hub_stats() — полный текст см. в истории применения (create or replace function public.refresh_hub_stats() … security definer, advisory lock 771024).
-- Логика: 1) временная таблица _s — проданные (archived, status 6, final_bid>0, country=us, year>=2010, не позже 12 ч назад, без утиля/огня/воды/биоопасных);
-- 2) _l — предстоящие торги из lot_facets (+ damage из api_lots по id); 3) delete + insert агрегатов (make, model, state, damage, make_damage) и живых счётчиков;
-- 4) extra (годы и топливо) для марок. Группы повреждений (regex, как в каталоге DAMAGE_GROUPS): front, rear, side, minor, hail, rollover, undercarriage,
-- mechanical, allover, roof, frame, stripped, vandalism.

-- расписание: set statement_timeout внутри команды (в функции cron-сессия его не поднимает)
select cron.schedule('refresh_hub_stats', '50 3 * * *', 'set statement_timeout = ''30min''; select public.refresh_hub_stats();');
