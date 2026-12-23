-- Agente de Estada: chegadas do dia, bolos e ornamentações (lidos do rooming list no Drive).
-- system_prompt é antigo e não é mais usado; as regras comuns ficam na função "chat".
insert into public.agents (id, name, role, sort, system_prompt, instructions) values
 ('estada', 'Estada', 'Chegadas, bolos e ornamentações', 8, '',
  'Ajudar a equipe a preparar a estada dos hóspedes a partir do rooming list: quem chega no dia, quais bolos e quais ornamentações estão anotados para a semana. Organize por dia e horário e aponte o que está sem dia, sem horário ou sem sabor, para a equipe confirmar.')
on conflict (id) do nothing;
insert into public.agent_status (agent_id) values ('estada') on conflict do nothing;
