-- Configurações: perfis com papel, configurações gerais e segredos no cofre (Supabase Vault).

-- Perfis da equipe. O primeiro usuário criado vira administrador.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text,
  role text not null default 'equipe' check (role in ('admin', 'equipe')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.active);
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create policy "ver o próprio perfil ou todos (admin)" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, name, role)
  values (
    new.id, new.email, coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    case when exists (select 1 from public.profiles where role = 'admin') then 'equipe' else 'admin' end
  );
  return new;
end $$;
revoke execute on function public.handle_new_user() from anon, authenticated, public;

create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- Configurações que não são segredo (servidor do webmail, cliente Google, dicas das chaves).
create table public.settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
create policy "configurações só para admin" on public.settings
  for select to authenticated using (public.is_admin());

-- Segredos (chave da Claude, senha do webmail, tokens do Google) ficam no cofre.
-- Só a chave de serviço (usada pelas funções do servidor) consegue ler ou gravar.
create or replace function public.secret_set(p_name text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  select id into sid from vault.secrets where name = p_name;
  if sid is null then perform vault.create_secret(p_value, p_name);
  else perform vault.update_secret(sid, p_value); end if;
end $$;

create or replace function public.secret_get(p_name text) returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1;
$$;

create or replace function public.secret_delete(p_name text) returns void
language sql security definer set search_path = '' as $$
  delete from vault.secrets where name = p_name;
$$;

revoke execute on function public.secret_set(text, text) from anon, authenticated, public;
revoke execute on function public.secret_get(text) from anon, authenticated, public;
revoke execute on function public.secret_delete(text) from anon, authenticated, public;
grant execute on function public.secret_set(text, text) to service_role;
grant execute on function public.secret_get(text) to service_role;
grant execute on function public.secret_delete(text) to service_role;

-- Perfis para usuários que já existiam antes desta migração.
insert into public.profiles (id, email, role)
select u.id, u.email, case when row_number() over (order by u.created_at) = 1 then 'admin' else 'equipe' end
from auth.users u
on conflict (id) do nothing;
