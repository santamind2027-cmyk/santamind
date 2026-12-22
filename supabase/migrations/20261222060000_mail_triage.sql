-- Prioridade e resumo que a IA deu a cada e-mail. Guardar evita pagar duas vezes pela leitura da mesma mensagem.
-- Só a função "mail" (chave de serviço) lê e grava: sem políticas, ninguém acessa direto do navegador.
create table public.mail_triage (
  user_id uuid not null references auth.users(id) on delete cascade,
  account text not null,          -- endereço da caixa; muda se a pessoa trocar de e-mail
  uidvalidity text not null,      -- o servidor troca este número quando renumera as mensagens
  uid bigint not null,
  priority text not null check (priority in ('urgente', 'normal', 'espera')),
  summary text not null default '',
  created_at timestamptz not null default now(),
  primary key (user_id, account, uidvalidity, uid)
);
alter table public.mail_triage enable row level security;
revoke all on public.mail_triage from anon, authenticated;
