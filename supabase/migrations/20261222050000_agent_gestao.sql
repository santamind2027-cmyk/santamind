-- Agente de Gerenciamento: estornos, remarcações e cartas de crédito (lidos das planilhas do Drive).
-- system_prompt é antigo e não é mais usado; as regras comuns ficam na função "chat".
insert into public.agents (id, name, role, sort, system_prompt, instructions) values
 ('gestao', 'Gerenciamento', 'Estornos, remarcações e cartas de crédito', 7, '',
  'Acompanhar estornos, remarcações e cartas de crédito a partir das planilhas do hotel: dizer quais cartas estão válidas ou perto de vencer, quais reservas foram remarcadas e quais hóspedes têm crédito. Aponte pendências e a próxima ação; a equipe confere e decide.')
on conflict (id) do nothing;
insert into public.agent_status (agent_id) values ('gestao') on conflict do nothing;
