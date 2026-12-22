-- Varredura automática do e-mail: cada pessoa escolhe os horários; nos horários, a função "mail" lê os e-mails novos.
create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Resposta sugerida pela IA, guardada até a pessoa enviar a dela.
alter table public.mail_triage add column draft text;

create table public.mail_schedule (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  times text[] not null default '{}',       -- "HH:MM", horário de Brasília
  drafts boolean not null default true,     -- já escrever a resposta sugerida
  last_slot timestamptz,                    -- último horário já disparado
  running_at timestamptz,                   -- trava para não rodar duas varreduras juntas
  last_run_at timestamptz,
  last_result jsonb
);
alter table public.mail_schedule enable row level security;
revoke all on public.mail_schedule from anon, authenticated;

-- Senha entre o agendador e a função. Fica só no cofre.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'mail_cron_secret')
where not exists (select 1 from vault.secrets where name = 'mail_cron_secret');

-- Roda a cada 5 minutos e só chama a função para quem tem horário vencido (tolerância de 30 minutos).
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
revoke execute on function public.mail_schedule_tick() from public, anon, authenticated;

select cron.schedule('mail-schedule', '*/5 * * * *', 'select public.mail_schedule_tick()');
