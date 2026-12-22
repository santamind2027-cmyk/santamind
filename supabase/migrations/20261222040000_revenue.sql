-- Receita de hospedagem por reserva, do relatório "Receita de Hospedagem no Período (Analítico)" do TOTVS PMS.
-- Enviada pelo mesmo userscript e com a mesma chave das garantias. Tem nome de hóspede e valores: só administradores leem.
create table public.lodging_revenue (
  id bigint generated always as identity primary key,
  reservation text not null,
  status text,
  uh text,
  guest text,
  date_in date,
  date_out date,
  nights numeric,
  total_expected numeric,
  total_actual numeric,
  lodging_total numeric
);
alter table public.lodging_revenue enable row level security;
create policy "admin lê receita" on public.lodging_revenue for select to authenticated using (public.is_admin());
create index lodging_revenue_date_in_idx on public.lodging_revenue (date_in);

-- Última sincronização e o período que ela cobre.
create table public.lodging_revenue_sync (
  id int primary key default 1 check (id = 1),
  synced_at timestamptz not null,
  period_start date not null,
  period_end date not null,
  row_count int not null
);
alter table public.lodging_revenue_sync enable row level security;
create policy "admin lê a sincronização da receita" on public.lodging_revenue_sync for select to authenticated using (public.is_admin());

-- Recebe o relatório inteiro e troca o anterior de uma vez só (ou grava tudo, ou não muda nada).
create function public.pms_save_revenue(p_key text, p_start date, p_end date, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform 1 from public.pms_sync_key where id = 1 and key_hash = sha256(convert_to(coalesce(p_key, ''), 'UTF8')) for update;
  if not found then raise exception 'Chave inválida.' using errcode = '28000'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 or p_start is null or p_end is null or p_end < p_start then
    raise exception 'Dados inválidos.' using errcode = '22023';
  end if;
  delete from public.lodging_revenue where true;
  insert into public.lodging_revenue (reservation, status, uh, guest, date_in, date_out, nights, total_expected, total_actual, lodging_total)
  select r.reservation, r.status, r.uh, r.guest, r.date_in, r.date_out, r.nights, r.total_expected, r.total_actual, r.lodging_total
  from jsonb_to_recordset(p_rows) as r(reservation text, status text, uh text, guest text, date_in date, date_out date, nights numeric,
    total_expected numeric, total_actual numeric, lodging_total numeric);
  get diagnostics n = row_count;
  insert into public.lodging_revenue_sync (id, synced_at, period_start, period_end, row_count) values (1, now(), p_start, p_end, n)
  on conflict (id) do update set synced_at = excluded.synced_at, period_start = excluded.period_start, period_end = excluded.period_end, row_count = excluded.row_count;
  return n;
end $$;
revoke execute on function public.pms_save_revenue(text, date, date, jsonb) from public;
grant execute on function public.pms_save_revenue(text, date, date, jsonb) to anon, authenticated;
