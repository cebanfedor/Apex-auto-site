-- Архив продаж: индексы под вкладку «Архив» (05.12.2026).
-- Выполнять в Supabase → SQL Editor ПО ОДНОЙ команде (CREATE INDEX CONCURRENTLY не работает в транзакции и не блокирует запись синка).
-- Индексы частичные: только проданные лоты архива с ценой — небольшие и быстрые.

-- 1) Лента архива: новые продажи первыми (общая и по площадке)
create index concurrently if not exists idx_arch_date
  on public.api_lots (sale_date desc, id)
  where archived = true and status_id = 6 and final_bid > 0;

-- 2) Архив по площадке (Copart / IAAI)
create index concurrently if not exists idx_arch_auc_date
  on public.api_lots (auction, sale_date desc, id)
  where archived = true and status_id = 6 and final_bid > 0;

-- 3) Сортировка архива по цене продажи
create index concurrently if not exists idx_arch_price
  on public.api_lots (final_bid desc, id)
  where archived = true and status_id = 6 and final_bid > 0;

-- 4) Архив по марке/модели и дате (карточка «сколько ушло такое авто», страницы моделей)
create index concurrently if not exists idx_arch_mkmd_date
  on public.api_lots (make_id, model_id, sale_date desc)
  where archived = true and status_id = 6 and final_bid > 0;

-- после создания всех индексов:
analyze public.api_lots;
