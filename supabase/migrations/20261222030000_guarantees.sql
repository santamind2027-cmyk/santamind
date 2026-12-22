-- Garantias de reservas (conferência de pagamentos do agente Reservas, sem IA).
-- Os dados vêm do relatório "Controle de Garantias de Reservas Previstas" do TOTVS PMS, enviados por um userscript
-- que roda no navegador logado no PMS (public/santa-mind-garantias.user.js).
-- Tem nome de hóspede e valor pago: só administradores leem.
create table public.guarantees (
  id bigint generated always as identity primary key,
  reservation text not null,
  status text,
  uh text,
  date_in date,
  date_out date,
  guarantee_type text,
  guaranteed text,
  guarantee_value numeric,
  deadline text,
  payment_type text,
  amount numeric,
  paid_on date,
  account text
);
alter table public.guarantees enable row level security;
create policy "admin lê garantias" on public.guarantees for select to authenticated using (public.is_admin());
create index guarantees_date_in_idx on public.guarantees (date_in);

-- Última sincronização e o período que ela cobre.
create table public.guarantees_sync (
  id int primary key default 1 check (id = 1),
  synced_at timestamptz not null,
  period_start date not null,
  period_end date not null,
  row_count int not null
);
alter table public.guarantees_sync enable row level security;
create policy "admin lê a sincronização" on public.guarantees_sync for select to authenticated using (public.is_admin());

-- Chave que o userscript usa para gravar. Fica só o hash, e ninguém lê esta tabela pela API (RLS sem política).
create table public.pms_sync_key (
  id int primary key default 1 check (id = 1),
  key_hash bytea not null,
  created_at timestamptz not null default now()
);
alter table public.pms_sync_key enable row level security;
revoke all on public.pms_sync_key from anon, authenticated;

-- Gera uma chave nova (a anterior para de funcionar) e devolve o valor uma única vez.
create function public.pms_key_create() returns text
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  if not public.is_admin() then raise exception 'Só administradores geram a chave.'; end if;
  k := 'sm_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.pms_sync_key (id, key_hash, created_at) values (1, sha256(convert_to(k, 'UTF8')), now())
  on conflict (id) do update set key_hash = excluded.key_hash, created_at = excluded.created_at;
  return k;
end $$;
revoke execute on function public.pms_key_create() from public, anon;
grant execute on function public.pms_key_create() to authenticated;

-- Recebe o relatório inteiro e troca o anterior de uma vez só (ou grava tudo, ou não muda nada).
create function public.pms_save_guarantees(p_key text, p_start date, p_end date, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform 1 from public.pms_sync_key where id = 1 and key_hash = sha256(convert_to(coalesce(p_key, ''), 'UTF8')) for update;
  if not found then raise exception 'Chave inválida.' using errcode = '28000'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 or p_start is null or p_end is null or p_end < p_start then
    raise exception 'Dados inválidos.' using errcode = '22023';
  end if;
  delete from public.guarantees where true;
  insert into public.guarantees (reservation, status, uh, date_in, date_out, guarantee_type, guaranteed, guarantee_value, deadline, payment_type, amount, paid_on, account)
  select r.reservation, r.status, r.uh, r.date_in, r.date_out, r.guarantee_type, r.guaranteed, r.guarantee_value, r.deadline, r.payment_type, r.amount, r.paid_on, r.account
  from jsonb_to_recordset(p_rows) as r(reservation text, status text, uh text, date_in date, date_out date, guarantee_type text, guaranteed text,
    guarantee_value numeric, deadline text, payment_type text, amount numeric, paid_on date, account text);
  get diagnostics n = row_count;
  insert into public.guarantees_sync (id, synced_at, period_start, period_end, row_count) values (1, now(), p_start, p_end, n)
  on conflict (id) do update set synced_at = excluded.synced_at, period_start = excluded.period_start, period_end = excluded.period_end, row_count = excluded.row_count;
  return n;
end $$;
revoke execute on function public.pms_save_guarantees(text, date, date, jsonb) from public;
grant execute on function public.pms_save_guarantees(text, date, date, jsonb) to anon, authenticated;
