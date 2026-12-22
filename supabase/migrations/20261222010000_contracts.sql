-- Contratos de grupo (aba Contratos, sem IA).
-- hotel_profile: dados do hotel que aparecem no papel timbrado e nas cláusulas (a equipe lê; só administradores alteram).
-- contracts: contratos preenchidos pela equipe, para reabrir e imprimir de novo.
create table if not exists public.hotel_profile (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.hotel_profile enable row level security;
create policy "equipe lê dados do hotel" on public.hotel_profile for select to authenticated using (true);
create policy "admin grava dados do hotel" on public.hotel_profile for insert to authenticated with check (public.is_admin());
create policy "admin altera dados do hotel" on public.hotel_profile for update to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.contracts (
  id uuid primary key default gen_random_uuid(),
  client text not null default '',
  checkin date,
  total numeric,
  data jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.contracts enable row level security;
create policy "equipe lê contratos" on public.contracts for select to authenticated using (true);
create policy "equipe cria contratos" on public.contracts for insert to authenticated with check (true);
create policy "equipe altera contratos" on public.contracts for update to authenticated using (true) with check (true);
create policy "admin apaga contratos" on public.contracts for delete to authenticated using (public.is_admin());
create index if not exists contracts_created_idx on public.contracts (created_at desc);
