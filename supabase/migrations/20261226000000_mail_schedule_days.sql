-- Verificação automática do e-mail: dias da semana para os horários que se repetem e datas avulsas com horário.
alter table public.mail_schedule
  -- 0 (domingo) a 6 (sábado), como em agent_tasks.
  add column weekdays smallint[] not null default '{0,1,2,3,4,5,6}' check (weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  -- "AAAA-MM-DDTHH:MM", horário de Brasília. Cada data roda uma vez só.
  add column dates text[] not null default '{}';

drop function public.my_mail_task();
create function public.my_mail_task() returns table (enabled boolean, times text[], weekdays smallint[], dates text[], drafts boolean, running_at timestamptz, last_run_at timestamptz, last_result jsonb, seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.enabled, s.times, s.weekdays, s.dates, s.drafts, s.running_at, s.last_run_at, s.last_result, s.seen_at
  from public.mail_schedule s where s.user_id = auth.uid() and public.can_use_agent('email');
$$;
revoke execute on function public.my_mail_task() from public, anon;
grant execute on function public.my_mail_task() to authenticated;

-- A tela salva por aqui. A ação "schedule.save" da função mail só continua para quem está com a tela antiga aberta.
create function public.save_mail_schedule(p_enabled boolean, p_times text[], p_weekdays int[], p_dates text[], p_drafts boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  ts text[];
  wd smallint[];
  ds text[];
  agora timestamp := now() at time zone 'America/Sao_Paulo';
begin
  if not public.can_use_agent('email') then raise exception 'O agente de Email não está liberado para você.'; end if;
  select coalesce(array_agg(distinct t order by t), '{}') into ts from unnest(p_times) t;
  select coalesce(array_agg(distinct d::smallint order by d::smallint), '{}') into wd from unnest(p_weekdays) d;
  if exists (select 1 from unnest(ts) t where t is null or t !~ '^([01][0-9]|2[0-3]):[0-5][05]$')
    or exists (select 1 from unnest(p_dates) d where d is null or d !~ '^\d{4}-\d\d-\d\dT([01][0-9]|2[0-3]):[0-5][05]$') then
    raise exception 'Use horários de 5 em 5 minutos, como 08:00 ou 14:35.';
  end if;
  -- Data que já passou sai da lista.
  select coalesce(array_agg(distinct d order by d), '{}') into ds from unnest(p_dates) d where d::timestamp > agora;
  if cardinality(ts) > 6 then raise exception 'Escolha no máximo 6 horários por dia.'; end if;
  if cardinality(ds) > 20 then raise exception 'Escolha no máximo 20 datas.'; end if;
  if exists (select 1 from unnest(ds) d where d::timestamp > agora + interval '1 year') then raise exception 'Escolha datas de até um ano à frente.'; end if;
  if p_enabled and cardinality(ts) = 0 and cardinality(ds) = 0 then raise exception 'Adicione pelo menos um horário ou uma data que ainda não passou.'; end if;
  if p_enabled and cardinality(ts) > 0 and cardinality(wd) = 0 then raise exception 'Escolha pelo menos um dia da semana.'; end if;
  -- last_slot = agora: um horário que acabou de passar só vale na próxima vez.
  insert into public.mail_schedule (user_id, enabled, times, weekdays, dates, drafts, last_slot)
  values (auth.uid(), coalesce(p_enabled, false), ts, wd, ds, coalesce(p_drafts, true), now())
  on conflict (user_id) do update set enabled = excluded.enabled, times = excluded.times, weekdays = excluded.weekdays,
    dates = excluded.dates, drafts = excluded.drafts, last_slot = excluded.last_slot;
end $$;
revoke execute on function public.save_mail_schedule(boolean, text[], int[], text[], boolean) from public, anon;
grant execute on function public.save_mail_schedule(boolean, text[], int[], text[], boolean) to authenticated;

-- Igual à anterior, só que respeita os dias da semana e inclui as datas avulsas.
create or replace function public.mail_schedule_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  secret text;
  r record;
begin
  for r in
    with due as (
      select s.user_id, max(t.slot) as slot
      from public.mail_schedule s
      cross join lateral (
        select ((now() at time zone 'America/Sao_Paulo')::date + x::time) at time zone 'America/Sao_Paulo' as slot
        from unnest(s.times) x
        where extract(dow from now() at time zone 'America/Sao_Paulo')::smallint = any (s.weekdays)
        union all
        select d::timestamp at time zone 'America/Sao_Paulo' from unnest(s.dates) d
      ) t
      where s.enabled and t.slot <= now() and t.slot > now() - interval '30 minutes'
      group by s.user_id
    )
    update public.mail_schedule s set last_slot = due.slot
    from due where due.user_id = s.user_id and (s.last_slot is null or s.last_slot < due.slot)
    returning s.user_id
  loop
    if secret is null then
      select decrypted_secret into secret from vault.decrypted_secrets where name = 'mail_cron_secret' limit 1;
    end if;
    perform net.http_post(
      url := 'https://zrolohiliupyiuywtelz.supabase.co/functions/v1/mail',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
      body := jsonb_build_object('action', 'cron', 'user_id', r.user_id),
      timeout_milliseconds := 10000
    );
  end loop;
end $$;
