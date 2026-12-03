-- ============================================================
--  Cuánto · esquema Supabase (fase 3: sincronización en la nube)
--  Ejecutar en el SQL Editor de Supabase, de una sola vez.
--
--  La app funciona SIN esto: la verdad vive en el IndexedDB del
--  teléfono. Este esquema existe para respaldar y sincronizar
--  entre dispositivos cuando el usuario lo active.
-- ============================================================

create extension if not exists "pgcrypto";

-- ------------------------------------------------------------
--  Utilidad: updated_at / deleted_at como epoch en milisegundos
--  (bigint). Se usan para resolver conflictos con last-write-wins.
-- ------------------------------------------------------------

-- ------------------------------------------------------------
--  Perfiles
-- ------------------------------------------------------------
create table if not exists public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  display_name      text,
  default_currency  text not null default 'VES' check (default_currency in ('VES','USD')),
  rate_source       text not null default 'binance' check (rate_source in ('bcv','binance')),
  tz                text not null default 'America/Caracas',
  created_at        timestamptz not null default now()
);

-- ------------------------------------------------------------
--  Cuentas (efectivo, banco, Zelle, Binance…)
-- ------------------------------------------------------------
create table if not exists public.accounts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null,
  icon          text not null default '💳',
  kind          text not null default 'cash',
  created_at    timestamptz not null default now(),
  updated_at    bigint not null default 0,
  deleted_at    bigint
);

-- ------------------------------------------------------------
--  Categorías
-- ------------------------------------------------------------
create table if not exists public.categories (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null,
  icon          text not null default '📦',
  color         text not null default '#94A3B8',
  kind          text not null check (kind in ('expense','income')),
  sort          int  not null default 50,
  is_system     boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    bigint not null default 0,
  deleted_at    bigint
);

-- ------------------------------------------------------------
--  Movimientos
--  Regla de oro: amount_ves/amount_usd y rate_used se CONGELAN
--  al momento de registrar. Nunca se recalculan con la tasa de hoy.
--  Todo en centésimas (bigint), nunca en float.
-- ------------------------------------------------------------
create table if not exists public.transactions (
  id                 uuid primary key,                    -- UUIDv7 generado en el cliente
  user_id            uuid not null references auth.users (id) on delete cascade,
  kind               text not null check (kind in ('expense','income')),
  amount_original    bigint not null check (amount_original > 0),
  currency_original  text not null check (currency_original in ('VES','USD')),
  rate_used          numeric(18,6) not null check (rate_used > 0),
  rate_source        text not null check (rate_source in ('bcv','binance','manual')),
  rate_date          date not null,
  amount_ves_cents   bigint not null,
  amount_usd_cents   bigint not null,
  category_id        uuid references public.categories (id) on delete set null,
  account_id         uuid references public.accounts (id) on delete set null,
  note               text default '',
  occurred_on        date not null,                       -- día local en America/Caracas
  device_id          text,
  client_created_at  bigint not null default 0,
  updated_at         bigint not null default 0,           -- ms epoch, para LWW
  deleted_at         bigint
);

create index if not exists tx_user_day_idx      on public.transactions (user_id, occurred_on desc);
create index if not exists tx_user_kind_idx     on public.transactions (user_id, kind, occurred_on desc);
create index if not exists tx_user_cat_idx      on public.transactions (user_id, category_id, occurred_on desc);
create index if not exists tx_user_updated_idx  on public.transactions (user_id, updated_at);

-- ------------------------------------------------------------
--  Capturas de pago (opcionales). El binario vive en Storage;
--  aquí solo la referencia y metadatos.
-- ------------------------------------------------------------
create table if not exists public.attachments (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  storage_path   text not null,
  mime           text not null default 'image/webp',
  bytes          int,
  width          int,
  height         int,
  sha256         text,
  upload_status  text not null default 'pending' check (upload_status in ('pending','uploaded','failed')),
  created_at     timestamptz not null default now()
);

create index if not exists att_tx_idx on public.attachments (transaction_id);

-- ------------------------------------------------------------
--  Tasas del día. Son globales (no por usuario): el BCV es uno solo.
--  Se escriben solo desde el Worker con service_role.
-- ------------------------------------------------------------
create table if not exists public.rates (
  rate_date      date primary key,
  bcv            numeric(18,6),
  binance_buy    numeric(18,6),
  binance_sell   numeric(18,6),
  binance_mid    numeric(18,6),
  spread_pct     numeric(8,4),
  sources        jsonb not null default '[]'::jsonb,
  confidence     text default 'high',
  fetched_at     bigint not null default 0
);

-- ------------------------------------------------------------
--  Presupuestos (fase 5)
-- ------------------------------------------------------------
create table if not exists public.budgets (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  category_id   uuid references public.categories (id) on delete cascade,
  period        text not null default 'month' check (period in ('week','month')),
  amount_cents  bigint not null check (amount_cents > 0),
  starts_on     date not null default date_trunc('month', now())::date,
  created_at    timestamptz not null default now(),
  updated_at    bigint not null default 0,
  deleted_at    bigint
);

-- ============================================================
--  Row Level Security
-- ============================================================

alter table public.profiles    enable row level security;
alter table public.accounts    enable row level security;
alter table public.categories  enable row level security;
alter table public.transactions enable row level security;
alter table public.attachments enable row level security;
alter table public.budgets     enable row level security;
alter table public.rates       enable row level security;

-- Perfiles: cada quien el suyo.
drop policy if exists "perfil propio: leer"   on public.profiles;
drop policy if exists "perfil propio: editar" on public.profiles;
create policy "perfil propio: leer"   on public.profiles for select using (auth.uid() = id);
create policy "perfil propio: editar" on public.profiles for update using (auth.uid() = id);
create policy "perfil propio: crear"  on public.profiles for insert with check (auth.uid() = id);

-- Tablas con user_id: aislamiento total.
do $$
declare t text;
begin
  foreach t in array array['accounts','categories','transactions','attachments','budgets']
  loop
    execute format('drop policy if exists "%s: leer"   on public.%I;', t, t);
    execute format('drop policy if exists "%s: crear"  on public.%I;', t, t);
    execute format('drop policy if exists "%s: editar" on public.%I;', t, t);
    execute format('drop policy if exists "%s: borrar" on public.%I;', t, t);
    execute format('create policy "%s: leer"   on public.%I for select using (auth.uid() = user_id);', t, t);
    execute format('create policy "%s: crear"  on public.%I for insert with check (auth.uid() = user_id);', t, t);
    execute format('create policy "%s: editar" on public.%I for update using (auth.uid() = user_id) with check (auth.uid() = user_id);', t, t);
    execute format('create policy "%s: borrar" on public.%I for delete using (auth.uid() = user_id);', t, t);
  end loop;
end $$;

-- Tasas: lectura pública para usuarios autenticados; escritura solo backend.
drop policy if exists "tasas: lectura" on public.rates;
create policy "tasas: lectura" on public.rates for select to authenticated using (true);

-- ============================================================
--  Perfil automático al registrarse
-- ============================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
--  Storage: capturas privadas por usuario
--  Ruta: {user_id}/{yyyy}/{mm}/{transaction_id}.webp
-- ============================================================
insert into storage.buckets (id, name, public)
values ('captures', 'captures', false)
on conflict (id) do nothing;

drop policy if exists "capturas: leer propias"   on storage.objects;
drop policy if exists "capturas: subir propias"  on storage.objects;
drop policy if exists "capturas: borrar propias" on storage.objects;

create policy "capturas: leer propias" on storage.objects
  for select using (
    bucket_id = 'captures' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "capturas: subir propias" on storage.objects
  for insert with check (
    bucket_id = 'captures' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "capturas: borrar propias" on storage.objects
  for delete using (
    bucket_id = 'captures' and (storage.foldername(name))[1] = auth.uid()::text
  );
