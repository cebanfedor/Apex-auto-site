-- Закрытый кабинет клиентов (Manheim) — 28.12.2026
create table if not exists portal_users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  phone text not null,
  birth_date date not null,
  pass_hash text not null,
  status text not null default 'pending' check (status in ('pending','approved','blocked')),
  notes text,
  reg_ip text,
  reg_ua text,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  last_login_at timestamptz,
  login_count int not null default 0,
  fail_count int not null default 0,
  locked_until timestamptz
);
create unique index if not exists portal_users_email_uq on portal_users (lower(email));
create index if not exists portal_users_status_idx on portal_users (status, created_at desc);

create table if not exists portal_sessions (
  token_hash text primary key,
  user_id uuid not null references portal_users(id) on delete cascade,
  ua_hash text,
  ip text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists portal_sessions_user_idx on portal_sessions (user_id, created_at desc);

create table if not exists portal_events (
  id bigserial primary key,
  user_id uuid references portal_users(id) on delete cascade,
  kind text not null,
  ref text,
  ip text,
  at timestamptz not null default now()
);
create index if not exists portal_events_user_idx on portal_events (user_id, at desc);
create index if not exists portal_events_kind_idx on portal_events (user_id, kind, at desc);
create index if not exists portal_events_ip_idx on portal_events (ip, kind, at desc);

-- Доступ только через сервер (service role). Для anon/authenticated политик нет — закрыто.
alter table portal_users enable row level security;
alter table portal_sessions enable row level security;
alter table portal_events enable row level security;

-- Часть 2 (28.12.2026): подтверждение почты, сброс пароля, согласие с условиями. Безопасно выполнять повторно.
alter table portal_users add column if not exists lang text;
alter table portal_users add column if not exists email_verified_at timestamptz;
alter table portal_users add column if not exists terms_version text;
alter table portal_users add column if not exists terms_accepted_at timestamptz;
alter table portal_users add column if not exists terms_ip text;

create table if not exists portal_tokens (
  token_hash text primary key,
  user_id uuid not null references portal_users(id) on delete cascade,
  kind text not null check (kind in ('verify','reset')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists portal_tokens_user_idx on portal_tokens (user_id, kind, created_at desc);
alter table portal_tokens enable row level security;

-- Часть 3 (29.12.2026): один аккаунт на кабинет, Telegram и Manheim. Безопасно выполнять повторно.
-- chat_id — привязанный Telegram, alert_token — «ключ устройства» (тот же токен, что в localStorage кабинета),
-- cab_id — ключ данных кабинета (cab_items): chat_id или, если Telegram не подключён, служебное отрицательное число.
alter table portal_users add column if not exists chat_id bigint;
alter table portal_users add column if not exists alert_token text;
alter table portal_users add column if not exists cab_id bigint;
alter table portal_users alter column name drop not null;
alter table portal_users alter column phone drop not null;
alter table portal_users alter column birth_date drop not null;
alter table portal_users drop constraint if exists portal_users_status_check;
alter table portal_users add constraint portal_users_status_check check (status in ('none','pending','approved','blocked'));
create unique index if not exists portal_users_chat_uq on portal_users (chat_id) where chat_id is not null;
create index if not exists portal_users_token_idx on portal_users (alert_token) where alert_token is not null;
notify pgrst, 'reload schema';
