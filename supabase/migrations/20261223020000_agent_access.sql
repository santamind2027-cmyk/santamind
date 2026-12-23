-- Agentes liberados por usuário. NULL = todos (inclusive os criados depois); lista = só os citados.
-- Administradores sempre usam todos. A central ("hub") é de todos.
alter table public.profiles add column if not exists agents text[];

-- A pessoa logada pode usar algum destes agentes?
create or replace function public.can_use_agent(variadic p_agents text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and (p.role = 'admin' or p.agents is null or p.agents && p_agents)
  );
$$;
revoke execute on function public.can_use_agent(text[]) from public, anon;
grant execute on function public.can_use_agent(text[]) to authenticated;

-- A situação do agente mostra o começo do pedido em andamento: só para quem usa o agente.
drop policy if exists "status visível para a equipe" on public.agent_status;
create policy "status dos agentes liberados" on public.agent_status
  for select to authenticated using ((select public.can_use_agent(agent_id)));

-- Contratos: agente Grupos.
drop policy if exists "equipe lê contratos" on public.contracts;
drop policy if exists "equipe cria contratos" on public.contracts;
drop policy if exists "equipe altera contratos" on public.contracts;
create policy "quem usa Grupos lê contratos" on public.contracts
  for select to authenticated using ((select public.can_use_agent('grupos')));
create policy "quem usa Grupos cria contratos" on public.contracts
  for insert to authenticated with check ((select public.can_use_agent('grupos')));
create policy "quem usa Grupos altera contratos" on public.contracts
  for update to authenticated using ((select public.can_use_agent('grupos'))) with check ((select public.can_use_agent('grupos')));
drop policy if exists "equipe cadastra tipos de apto" on public.room_types;
create policy "quem usa Grupos cadastra tipos de apto" on public.room_types
  for insert to authenticated with check ((select public.can_use_agent('grupos')));

-- Condições das cartas de crédito: agente de Gerenciamento.
drop policy if exists "equipe usa as condições das cartas" on public.card_conditions;
create policy "quem usa Gerenciamento usa as condições das cartas" on public.card_conditions for all to authenticated
  using ((select public.can_use_agent('gestao'))) with check ((select public.can_use_agent('gestao')));
