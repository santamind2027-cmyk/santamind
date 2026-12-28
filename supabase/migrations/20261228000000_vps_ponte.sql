-- Claude da VPS: fila dos pedidos de IA do dono, respondidos pelo script vps/ponte.py na VPS dele.
-- É um plano pessoal do Claude, então só o dono usa: a função do servidor confere o usuário e a fila confere de novo.

-- Uma linha só: quem é o dono, o hash do segredo guardado na VPS e quando a ponte apareceu pela última vez.
create table public.vps_config (
  id boolean primary key default true check (id),
  dono uuid not null references public.profiles(id) on delete cascade,
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  visto timestamptz
);

-- Pedidos em andamento. A função do servidor apaga cada um assim que recebe a resposta.
create table public.vps_pedidos (
  id uuid primary key default gen_random_uuid(),
  dono uuid not null references public.profiles(id) on delete cascade,
  sistema text not null,
  mensagem text not null,
  estado text not null default 'fila' check (estado in ('fila', 'processando', 'pronto', 'erro')),
  resposta text,
  criado timestamptz not null default now()
);
create index vps_pedidos_fila_idx on public.vps_pedidos (criado) where estado = 'fila';

-- Sem políticas de acesso: só a chave de serviço (funções do servidor) lê e grava.
alter table public.vps_config enable row level security;
alter table public.vps_pedidos enable row level security;
revoke all on public.vps_config, public.vps_pedidos from anon, authenticated, public;
grant all on public.vps_config, public.vps_pedidos to service_role;

-- Única porta da VPS. Sem p_id, entrega o próximo pedido; com p_id, grava a resposta dele.
create function public.vps_ponte(p_token text, p_id uuid default null, p_texto text default null, p_estado text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.vps_config; j public.vps_pedidos; painel boolean;
begin
  select * into c from public.vps_config;
  if c.hash is null or p_token is null or encode(sha256(convert_to(p_token, 'UTF8')), 'hex') <> c.hash then
    raise insufficient_privilege;
  end if;
  -- Fila do painel "Teste da VPS", criada à mão pelo dono; pode não existir.
  painel := to_regprocedure('public.sm_root_vps(text,uuid,text,text)') is not null;

  if p_id is not null then
    if p_estado is null or p_estado not in ('pronto', 'erro') then raise exception 'estado inválido'; end if;
    update public.vps_pedidos set estado = p_estado, resposta = left(p_texto, 60000)
      where id = p_id and estado = 'processando';
    if found then return jsonb_build_object('gravado', true); end if;
    if painel then return public.sm_root_vps(p_token, p_id, p_texto, p_estado); end if;
    return jsonb_build_object('gravado', false);
  end if;

  if c.visto is null or c.visto < now() - interval '10 seconds' then
    update public.vps_config set visto = now() where id; -- o Supabase recusa update sem where
  end if;
  delete from public.vps_pedidos where criado < now() - interval '10 minutes';
  update public.vps_pedidos set estado = 'processando'
    where id = (select p.id from public.vps_pedidos p join public.profiles u on u.id = p.dono
      where p.estado = 'fila' and p.dono = c.dono and u.active order by p.criado limit 1 for update of p skip locked)
    returning * into j;
  if found then return jsonb_build_object('id', j.id, 'sistema', j.sistema, 'mensagem', j.mensagem); end if;
  if painel then return public.sm_root_vps(p_token); end if;
  return '{}'::jsonb;
end $$;
revoke all on function public.vps_ponte(text, uuid, text, text) from public, authenticated;
grant execute on function public.vps_ponte(text, uuid, text, text) to anon;
