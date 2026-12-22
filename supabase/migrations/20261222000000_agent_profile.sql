-- Nome e função de cada agente editáveis pelo hub (só administradores).
-- "instructions" guarda só a parte própria do agente; as regras comuns ficam na função "chat".
alter table public.agents add column if not exists instructions text;

update public.agents
set instructions = regexp_replace(
  substring(system_prompt from '\n\n(Você é [^\n]*)$'),
  '^Você é (o agente|a central) [^.]+\.\s*(Sua função:\s*)?', '')
where instructions is null;

create policy "admin edita agentes" on public.agents
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke update on public.agents from anon, authenticated;
grant update (name, role, instructions) on public.agents to authenticated;
