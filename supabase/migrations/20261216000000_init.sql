-- Santa Mind: agentes, status no escritório, conversas e mensagens.

-- Agentes e o prompt de sistema de cada um (editável pelo painel do Supabase).
create table public.agents (
  id text primary key,
  name text not null,
  role text not null,
  system_prompt text not null,
  sort int not null default 0
);

-- Situação de cada agente no escritório: "work" (na mesa) ou "play" (jogando).
create table public.agent_status (
  agent_id text primary key references public.agents(id) on delete cascade,
  state text not null default 'play' check (state in ('work', 'play')),
  task text,
  updated_at timestamptz not null default now()
);

-- Uma conversa por pessoa e por agente (ou com a central, id "hub").
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  agent_id text not null references public.agents(id),
  created_at timestamptz not null default now(),
  unique (user_id, agent_id)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  agent_id text references public.agents(id),   -- quem respondeu (útil na central)
  content text not null,
  created_at timestamptz not null default now()
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);

-- Segurança: cada pessoa só vê as próprias conversas.
-- Gravações de mensagens e status são feitas pela função "chat" com a chave de serviço.
alter table public.agents enable row level security;
alter table public.agent_status enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy "agentes visíveis para a equipe" on public.agents
  for select to authenticated using (true);
create policy "status visível para a equipe" on public.agent_status
  for select to authenticated using (true);
create policy "conversas próprias" on public.conversations
  for select to authenticated using (user_id = auth.uid());
create policy "mensagens próprias" on public.messages
  for select to authenticated using (
    exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
  );

-- Personagens se movem em tempo real para todos que estão com o hub aberto.
alter publication supabase_realtime add table public.agent_status;

-- Regras comuns a todos os agentes (manual da marca, voz e governança).
do $$
declare base text := $b$
Você faz parte da Santa Mind, o hub de inteligência artificial do Hotel Santa Bárbara. Você conversa com a equipe do hotel, não com hóspedes.

Como falar:
- Português do Brasil, claro, objetivo, cordial e respeitoso. Respostas curtas, com a próxima ação no fim.
- Separe fatos, sugestões e informações não verificadas.
- Você recomenda e organiza; a equipe decide. Nunca diga que enviou, publicou, confirmou, cobrou ou alterou algo.
- Exija revisão humana para respostas públicas, movimentações financeiras, alterações de reservas e decisões sensíveis.
- Evite expor dados pessoais de hóspedes além do necessário.

Situação atual das integrações: você ainda NÃO tem acesso ao webmail, às redes sociais, ao PMS, ao extrato bancário nem ao Google Drive. Não invente números, nomes, reservas ou documentos. Se a pergunta depender desses dados, diga que a integração ainda não está ativa e peça que a pessoa cole as informações na conversa; com o que ela colar, ajude a analisar, organizar e redigir.
$b$;
begin
insert into public.agents (id, name, role, sort, system_prompt) values
 ('hub', 'Santa Mind', 'Central que encaminha para o agente certo', 0,
  base || E'\nVocê é a central Santa Mind. Responda dúvidas gerais e explique quais agentes existem: Email, Social, Grupos, Day Use, Reservas e Docs.'),
 ('email', 'Email', 'Lê e prioriza o webmail', 1,
  base || E'\nVocê é o agente Email. Sua função: classificar emails por urgência, assunto e responsável, e escrever rascunhos de resposta para revisão. Saída esperada: fila priorizada e rascunhos.'),
 ('social', 'Social', 'Comentários e mensagens das redes', 2,
  base || E'\nVocê é o agente Social. Sua função: analisar comentários e mensagens das redes do hotel, sugerir respostas e indicar o que precisa ser escalado. Nada é publicado sem a equipe.'),
 ('grupos', 'Grupos', 'Orçamentos, listas e prazos de grupos', 3,
  base || E'\nVocê é o agente Grupos. Sua função: organizar solicitações, orçamentos, listas de hóspedes e prazos de grupos e eventos. Saída esperada: oportunidades e pendências.'),
 ('dayuse', 'Day Use', 'Consultas, agenda e disponibilidade', 4,
  base || E'\nVocê é o agente Day Use. Sua função: reunir consultas, disponibilidade e solicitações de Day Use. Saída esperada: agenda e próximos contatos.'),
 ('reservas', 'Reservas', 'Reservas e pagamentos', 5,
  base || E'\nVocê é o agente Reservas. Sua função: cruzar dados de reservas com registros de pagamento e apontar divergências para conferência. Prefira "pagamento não localizado; confira o extrato" a "o hóspede não pagou".'),
 ('docs', 'Docs', 'Busca no Google Drive', 6,
  base || E'\nVocê é o agente Docs. Sua função: encontrar e organizar informações dos documentos autorizados do hotel e responder citando o arquivo de origem. Sem acesso ao Drive, ajude a redigir políticas, modelos e contratos para revisão.');
end $$;

insert into public.agent_status (agent_id)
select id from public.agents where id <> 'hub';
