-- «Выгодные лоты» (08.12.2026): оценка выгодности ближайших торгов (считает крон dealindex).
-- Выполнить целиком в Supabase → SQL Editor (вставить СОДЕРЖИМОЕ). Безопасно запускать повторно.
alter table public.api_lots add column if not exists deal_mask  smallint;      -- биты: 1 Buy Now, 2 ставка, 4 запас до ACV, 8 резерв, 16 лёгкий ремонт, 32 дешевле архива
alter table public.api_lots add column if not exists deal_pct   smallint;      -- насколько выгодно, % (для сортировки «Самые выгодные»)
alter table public.api_lots add column if not exists deal_lo    integer;       -- низ вилки «Ориентира ставки», $
alter table public.api_lots add column if not exists deal_hi    integer;       -- верх вилки, $
alter table public.api_lots add column if not exists deal_at    timestamptz;   -- когда оценён
alter table public.api_lots add column if not exists deal_since timestamptz;   -- когда лот впервые стал выгодным (для уведомлений)
notify pgrst, 'reload schema';

-- ВТОРЫМ ОТДЕЛЬНЫМ запросом (CONCURRENTLY нельзя вместе с другими командами):
-- create index concurrently if not exists idx_lots_deal on public.api_lots (deal_pct desc, sale_date) where deal_mask > 0;
