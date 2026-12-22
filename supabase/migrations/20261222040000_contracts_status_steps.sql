-- Situação do contrato: rascunho → enviado → assinado, ou cancelado (reativar volta à situação anterior).
alter table public.contracts drop constraint if exists contracts_status_check;
update public.contracts set status = 'rascunho' where status = 'ativo';
alter table public.contracts alter column status set default 'rascunho';
alter table public.contracts add constraint contracts_status_check check (status in ('rascunho', 'enviado', 'assinado', 'cancelado'));
alter table public.contracts add column if not exists prev_status text;
