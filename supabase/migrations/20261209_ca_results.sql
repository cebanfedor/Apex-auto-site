-- Канада (OpenLane): собственный архив итогов торгов (09.12.2026).
-- Провайдер не отдаёт цену продажи; крон каждые 10 минут сохраняет ПОСЛЕДНЮЮ ставку у лотов, у которых торги заканчиваются
-- в ближайшие ~100 минут. После окончания строка замирает — это и есть «последняя ставка на торгах».
create table if not exists public.ca_results (
  id            text primary key,          -- <car_id>|<время окончания торгов, до минуты>
  car_id        text not null,
  vin           text,
  year          int,
  brand         text,
  model         text,
  badge         text,
  odometer      int,
  ends_at       timestamptz not null,
  channel       text,
  listing_type  text,
  start_bid     int,
  last_bid      int,
  reserve       int,
  market_avg    numeric,
  market_min    numeric,
  market_max    numeric,
  grade         numeric,
  has_accident  boolean,
  fuel_id       int,
  had_bids      boolean default false,
  notified      boolean default false,     -- менеджеру уже отправлено «выгодный лот»
  seen_at       timestamptz default now(),
  updated_at    timestamptz default now()
);
create index if not exists idx_ca_results_model on public.ca_results (brand, model, year);
create index if not exists idx_ca_results_ends on public.ca_results (ends_at desc);
alter table public.ca_results enable row level security;
