-- Condições de uso que a equipe cadastra e escolhe em cada carta de crédito.
-- A escolha fica escrita na própria carta (coluna OBSERVAÇÃO), então editar ou excluir aqui não muda cartas já salvas.
create table if not exists public.card_conditions (
  id bigint generated always as identity primary key,
  text text not null unique check (char_length(text) between 3 and 200),
  created_at timestamptz not null default now()
);
alter table public.card_conditions enable row level security;
create policy "equipe usa as condições das cartas" on public.card_conditions for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.active))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.active));
insert into public.card_conditions (text) values
  ('Válida para feriados'),
  ('Não válida para feriados, alta temporada, datas comemorativas e pacotes de finais de semana'),
  ('Válida para pacotes de segunda a sexta'),
  ('Válida para pacotes de meio de semana (segunda a sexta)'),
  ('Válida para pacotes de feriados'),
  ('Não válida para pacotes de feriados'),
  ('Válida para alta temporada'),
  ('Não válida para alta temporada')
on conflict do nothing;
