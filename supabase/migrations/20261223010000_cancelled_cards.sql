-- Cartas de crédito canceladas: saem da planilha do Drive e ficam guardadas aqui, para consultar e reativar.
-- Sem políticas de acesso de propósito: só a função "drive" lê e grava (tem CPF de hóspede).
create table if not exists public.cancelled_cards (
  id bigint generated always as identity primary key,
  card jsonb not null,
  reason text not null default '',
  cancelled_on date not null default current_date,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.cancelled_cards enable row level security;
revoke all on public.cancelled_cards from anon, authenticated;
