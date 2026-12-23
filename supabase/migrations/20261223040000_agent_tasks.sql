-- Tarefas agendadas dos agentes (sem IA): cada pessoa liga as suas e escolhe os horários.
-- Nos horários, a função "tasks" faz a busca e guarda só o resumo (contagens, sem nome de hóspede).
create table public.agent_tasks (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('pagamentos', 'chegadas')),
  enabled boolean not null default false,
  times text[] not null default '{}',                              -- "HH:MM", horário de Brasília
  day_offset smallint not null default 0 check (day_offset in (0, 1)), -- chegadas de hoje (0) ou de amanhã (1)
  last_slot timestamptz,                                           -- último horário já disparado
  running_at timestamptz,                                          -- trava para não rodar duas vezes juntas
  last_run_at timestamptz,
  last_result jsonb,
  seen_at timestamptz,                                             -- resultado que a pessoa já viu (compara com last_run_at)
  primary key (user_id, kind)
);
alter table public.agent_tasks enable row level security;
revoke all on public.agent_tasks from anon, authenticated;
grant select on public.agent_tasks to authenticated;

-- Quem pode ter cada tarefa: a mesma regra da tela que ela abre.
create function public.can_use_task(p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(case p_kind
    when 'pagamentos' then public.is_admin()
    when 'chegadas' then public.can_use_agent('estada')
  end, false);
$$;
revoke execute on function public.can_use_task(text) from public, anon;
grant execute on function public.can_use_task(text) to authenticated;

create policy "tarefas próprias" on public.agent_tasks
  for select to authenticated using (user_id = (select auth.uid()) and public.can_use_task(kind));

create function public.save_agent_task(p_kind text, p_enabled boolean, p_times text[], p_day int) returns void
language plpgsql security definer set search_path = '' as $$
declare ts text[];
begin
  if not public.can_use_task(p_kind) then raise exception 'Esta tarefa não está liberada para você.'; end if;
  select coalesce(array_agg(distinct t order by t), '{}') into ts from unnest(p_times) t;
  if exists (select 1 from unnest(ts) t where t is null or t !~ '^([01][0-9]|2[0-3]):[0-5][05]$') then
    raise exception 'Use horários de 5 em 5 minutos, como 08:00 ou 18:30.';
  end if;
  if cardinality(ts) > 12 then raise exception 'Escolha até 12 horários.'; end if;
  if p_enabled and cardinality(ts) = 0 then raise exception 'Escolha pelo menos um horário.'; end if;
  -- last_slot = agora: um horário que já passou hoje só vale a partir de amanhã.
  insert into public.agent_tasks as a (user_id, kind, enabled, times, day_offset, last_slot)
  values (auth.uid(), p_kind, p_enabled, ts, p_day, now())
  on conflict (user_id, kind) do update
    set enabled = excluded.enabled, times = excluded.times, day_offset = excluded.day_offset, last_slot = excluded.last_slot
    where (a.enabled, a.times, a.day_offset) is distinct from (excluded.enabled, excluded.times, excluded.day_offset);
end $$;
revoke execute on function public.save_agent_task(text, boolean, text[], int) from public, anon;
grant execute on function public.save_agent_task(text, boolean, text[], int) to authenticated;

-- A varredura de e-mail (mail_schedule) aparece junto no painel. O que já rodou até aqui conta como visto.
alter table public.mail_schedule add column seen_at timestamptz default now();

create function public.my_mail_task() returns table (enabled boolean, times text[], running_at timestamptz, last_run_at timestamptz, last_result jsonb, seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.enabled, s.times, s.running_at, s.last_run_at, s.last_result, s.seen_at
  from public.mail_schedule s where s.user_id = auth.uid() and public.can_use_agent('email');
$$;
revoke execute on function public.my_mail_task() from public, anon;
grant execute on function public.my_mail_task() to authenticated;

-- Marca como visto o resultado que estava na tela; se outra busca terminou depois, ela continua com o "!".
create function public.mark_task_seen(p_kind text, p_run timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind = 'email' then
    update public.mail_schedule set seen_at = p_run where user_id = auth.uid();
  else
    update public.agent_tasks set seen_at = p_run where user_id = auth.uid() and kind = p_kind;
  end if;
end $$;
revoke execute on function public.mark_task_seen(text, timestamptz) from public, anon;
grant execute on function public.mark_task_seen(text, timestamptz) to authenticated;

-- Senha entre o agendador e a função. Fica só no cofre.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'tasks_cron_secret')
where not exists (select 1 from vault.secrets where name = 'tasks_cron_secret');

-- Roda a cada 5 minutos e só chama a função para tarefa com horário vencido (tolerância de 30 minutos).
create function public.agent_tasks_tick() returns void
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
      where a.enabled and t.slot <= now() and t.slot > now() - interval '30 minutes'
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
revoke execute on function public.agent_tasks_tick() from public, anon, authenticated;

select cron.schedule('agent-tasks', '*/5 * * * *', 'select public.agent_tasks_tick()');
