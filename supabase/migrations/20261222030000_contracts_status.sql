-- Gestão de contratos: situação (ativo/cancelado), motivo e quem alterou por último.
alter table public.contracts
  add column if not exists status text not null default 'ativo' check (status in ('ativo', 'cancelado')),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text,
  add column if not exists updated_by uuid references auth.users(id);
