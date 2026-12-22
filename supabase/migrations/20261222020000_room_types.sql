-- Tipos de apartamento usados nos contratos: quem cadastra um tipo novo deixa ele salvo para os próximos.
create table if not exists public.room_types (
  name text primary key check (length(trim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
alter table public.room_types enable row level security;
create policy "equipe lê tipos de apto" on public.room_types for select to authenticated using (true);
create policy "equipe cadastra tipos de apto" on public.room_types for insert to authenticated with check (true);
create policy "admin apaga tipos de apto" on public.room_types for delete to authenticated using (public.is_admin());
insert into public.room_types (name) values ('DUPLO STANDART'), ('DUPLO SUÍTE MATA'), ('DUPLO SUÍTE COM AR') on conflict do nothing;
