-- Letras faladas pela voz natural (Google) em cada mês. Serve de trava: perto do limite grátis, o hub volta à voz do navegador.
create table public.voz_uso (
  month text primary key,         -- AAAA-MM no fuso do faturamento do Google (Pacífico)
  chars bigint not null default 0
);
alter table public.voz_uso enable row level security;
revoke all on public.voz_uso from anon, authenticated;

-- Reserva as letras antes de falar. Numa instrução só, para dois pedidos juntos não passarem do limite.
create function public.voz_use(p_chars int, p_limit bigint) returns boolean
language sql security definer set search_path = '' as $$
  with r as (
    insert into public.voz_uso as u (month, chars)
    select to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM'), p_chars where p_chars between 1 and p_limit
    on conflict (month) do update set chars = u.chars + excluded.chars where u.chars + excluded.chars <= p_limit
    returning 1
  ) select exists (select 1 from r);
$$;
revoke execute on function public.voz_use(int, bigint) from public, anon, authenticated;
grant execute on function public.voz_use(int, bigint) to service_role;
