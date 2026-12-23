-- Tarefas agendadas: em quais dias da semana rodam e de qual dia da semana são as chegadas.
-- Dias da semana de 0 (domingo) a 6 (sábado), como no extract(dow) e no getDay() do navegador.
alter table public.agent_tasks
  add column weekdays smallint[] not null default '{0,1,2,3,4,5,6}' check (weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  -- Chegadas do próximo dia da semana escolhido, contando hoje. Vazio = vale day_offset (hoje ou amanhã).
  add column target_dow smallint check (target_dow between 0 and 6);

-- A versão de 4 parâmetros continua valendo para quem está com a tela antiga aberta.
create function public.save_agent_task(p_kind text, p_enabled boolean, p_times text[], p_day int, p_dow int, p_weekdays int[]) returns void
language plpgsql security definer set search_path = '' as $$
declare days smallint[];
begin
  select coalesce(array_agg(distinct d::smallint order by d::smallint), '{}') into days from unnest(p_weekdays) d;
  if p_enabled and cardinality(days) = 0 then raise exception 'Escolha pelo menos um dia da semana.'; end if;
  perform public.save_agent_task(p_kind, p_enabled, p_times, p_day); -- confere o acesso e os horários
  -- last_slot = agora: um horário que já passou hoje não dispara na hora em que o dia é ligado.
  update public.agent_tasks set weekdays = days, target_dow = p_dow, last_slot = now()
  where user_id = auth.uid() and kind = p_kind and (weekdays, target_dow) is distinct from (days, p_dow::smallint);
end $$;
revoke execute on function public.save_agent_task(text, boolean, text[], int, int, int[]) from public, anon;
grant execute on function public.save_agent_task(text, boolean, text[], int, int, int[]) to authenticated;

-- Igual à anterior, só que respeita os dias da semana escolhidos.
create or replace function public.agent_tasks_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret text;
  r record;
begin
  for r in
    with due as (
      select a.user_id, a.kind, max(t.slot) as slot
      from public.agent_tasks a
      cross join lateral (
        select ((now() at time zone 'America/Sao_Paulo')::date + x::time) at time zone 'America/Sao_Paulo' as slot
        from unnest(a.times) x
      ) t
      where a.enabled and extract(dow from now() at time zone 'America/Sao_Paulo')::smallint = any (a.weekdays)
        and t.slot <= now() and t.slot > now() - interval '30 minutes'
      group by a.user_id, a.kind
    )
    update public.agent_tasks a set last_slot = due.slot
    from due where due.user_id = a.user_id and due.kind = a.kind and (a.last_slot is null or a.last_slot < due.slot)
    returning a.user_id, a.kind
  loop
    if secret is null then
      select decrypted_secret into secret from vault.decrypted_secrets where name = 'tasks_cron_secret' limit 1;
    end if;
    perform net.http_post(
      url := 'https://zrolohiliupyiuywtelz.supabase.co/functions/v1/tasks',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
      body := jsonb_build_object('user_id', r.user_id, 'kind', r.kind),
      timeout_milliseconds := 10000
    );
  end loop;
end $$;
