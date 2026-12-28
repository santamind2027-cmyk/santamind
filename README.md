# Santa Mind

Hub de agentes de inteligência artificial do Hotel Santa Bárbara.
Os agentes aparecem como personagens num escritório: vão para a mesa quando estão respondendo
e voltam a jogar quando ficam livres. O chat funciona com Claude, Google Gemini ou OpenAI, escolhidos por agente na tela de Configurações. A conversa abre pelo menu de cada agente; a central "Santa Mind" não aparece mais no painel (o servidor ainda a aceita).

## Como funciona

| Parte | Onde | O que faz |
|---|---|---|
| Interface | `index.html`, `src/` | Tela inicial com login, escritório animado e chat |
| Rede neural da entrada | `src/neural.js` | Cérebro animado em canvas na página de login; só enfeite, não usa IA. Fica parado para quem pede menos movimento no sistema |
| Login | Supabase Auth | Só entra quem tem conta criada pelo administrador |
| Banco | `supabase/migrations/` | Agentes (com o prompt de cada um), status no escritório, conversas e mensagens |
| IA | `supabase/functions/chat/`, `_shared/ai.ts` | Recebe a mensagem, escolhe o agente (na central), chama a IA configurada e devolve a resposta aos poucos |

A chave da API da Claude fica só nos segredos do Supabase. O navegador nunca vê a chave.

Sem o Supabase configurado, o site abre em **modo demonstração**, com respostas prontas.

## Onde está no ar

- Site: Vercel, importado deste repositório (framework Vite, build `npm run build`, saída `dist`).
- Supabase: projeto `santamind` (`zrolohiliupyiuywtelz`).
- Variáveis na Vercel: `VITE_SUPABASE_URL=https://zrolohiliupyiuywtelz.supabase.co` e
  `VITE_SUPABASE_ANON_KEY=sb_publishable_gUtrDLAOKSfR2fDl9AmXvg_2i8sgB-h` (chave pública; a segurança vem das regras RLS).

## Configuração (uma vez)

1. **Banco:** no Supabase, rode o arquivo `supabase/migrations/20261216000000_init.sql`
   (SQL Editor > New query > colar > Run), ou `supabase db push` pela CLI.
2. **Chave da Claude:** cadastre na tela **Configurações** do site (fica no cofre do Supabase).
   Alternativa: Supabase > Edge Functions > Secrets com o nome `ANTHROPIC_API_KEY`.
3. **Funções:** `supabase functions deploy chat admin` e `supabase functions deploy google-callback --no-verify-jwt`.
4. **Primeiro usuário:** Supabase > Authentication > Users > Add user. O primeiro usuário vira administrador.
   Os próximos podem ser criados direto na tela **Configurações** do site.
5. **Site:** copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`
   (Supabase > Project Settings > API). Na hospedagem (Vercel, Netlify etc.), cadastre as mesmas duas variáveis.

## Rodar localmente

```bash
npm install
npm run dev
```

## Ajustar os agentes

O comportamento de cada agente está na coluna `system_prompt` da tabela `agents`.
Dá para editar direto no Table Editor do Supabase, sem publicar o site de novo.

Hoje os agentes ainda não acessam webmail, redes, PMS, extrato ou Google Drive.
Eles foram instruídos a não inventar dados e a pedir que a pessoa cole as informações na conversa.

## Tela de Configurações (administradores)

- **Usuários:** criar, trocar papel (Equipe ou Administrador), trocar senha, desativar.
  Em **Agentes**, escolha quais agentes cada pessoa usa (`profiles.agents`; vazio = todos). Um agente não liberado some da tela, junto com as telas dele, e o servidor recusa os pedidos (`_shared/access.ts` nas funções e `can_use_agent()` nas regras do banco). Administradores usam todos; a central é de todos, mas não encaminha para agente não liberado.
  O menu com todas as telas é só dos administradores; a equipe abre as telas clicando no agente.
- **Inteligência artificial:** chaves da Claude, do Google Gemini e da OpenAI (cada uma testada, com a lista de modelos carregada da própria IA) e a escolha de IA e modelo por agente. A IA padrão atende a central e escolhe o agente.
  Com um serviço intermediário no cartão da Claude, a mesma chave aceita modelos de outras marcas (GPT, Grok, GLM, Kimi): clique em **Atualizar modelos** depois de mudar o grupo da chave, ou escolha **Outro** e digite o nome.
- **Webmail:** dados IMAP (servidor, porta, usuário, senha). A conexão é testada antes de salvar.
- **Aparência:** estilo claro ou escuro (padrão), guardado na conta de cada pessoa (`user_metadata.tema`). A equipe, que não abre Configurações, troca no botão ao lado de Sair.
  No CSS, use as cores por função do topo de `src/style.css` (`--bg`, `--surface`, `--text`, `--accent`…), nunca a cor direta, para a tela servir aos dois estilos.
- **Conta Google:** Client ID e Client Secret de um cliente OAuth do Google Cloud, depois "Conectar conta Google".
  URI de redirecionamento: `https://zrolohiliupyiuywtelz.supabase.co/functions/v1/google-callback`.

Segredos ficam no Supabase Vault e só as funções do servidor conseguem ler.
Na aba E-mail, a IA só é usada em dois botões: **Organizar com IA** (prioridade e resumo, guardados em `mail_triage` para não ler duas vezes)
e **Preparar resposta com IA** (rascunho que a pessoa revisa e envia). Critérios e modelos de resposta ficam nas instruções do agente Email.

**Vasculhar agora** e **Horários** fazem as duas coisas de uma vez com os e-mails não lidos dos últimos 3 dias. Os horários de cada pessoa ficam em
`mail_schedule`; o `pg_cron` roda `mail_schedule_tick()` a cada 5 minutos e chama a função `mail` com uma senha do cofre (`mail_cron_secret`).
Por isso a função `mail` é publicada com `verify_jwt` desligado: ela confere o login ou essa senha por conta própria.

## Tarefas agendadas dos agentes

A **Fila de tarefas** (`src/fila.js`) junta o que o hub já sabe, sem IA: agentes respondendo agora, tarefas agendadas e seus resultados (`src/tarefas.js`), e-mails não lidos e contratos sem assinatura. Tem busca, filtros e ações por linha. Um **!** marca resultado que a pessoa ainda não abriu, na fila e no cartão do agente. Prioridade alta: pagamento em falta, valor que não bate, busca com erro, e-mail urgente ou contrato com check-in em até 7 dias.
Em **Agendar tarefas**, cada pessoa liga as suas e escolhe os dias da semana, os horários e de quando são as chegadas: hoje, amanhã ou o próximo dia da semana (contando hoje). Nenhuma usa IA:

- **Conferir reservas** (Reservas, só administradores): a mesma conferência da tela Pagamentos (`_shared/conferencia.js`, usado pela tela e pelo servidor).
- **Gerar rooming list** (Estada): conta as chegadas do dia. Ao abrir, a lista é lida de novo na planilha, pronta para imprimir ou exportar.

Os horários ficam em `agent_tasks`, que guarda só contagens. O `pg_cron` roda `agent_tasks_tick()` a cada 5 minutos e chama a função `tasks` com uma senha do cofre (`tasks_cron_secret`);
por isso ela é publicada com `verify_jwt` desligado e confere o login ou essa senha por conta própria. A varredura de e-mail aparece na mesma fila, mas é configurada na tela E-mail.

## Conversa por voz

O botão **Conversar por voz** (`src/voz.js`) aparece em todas as telas. A pessoa aperta uma vez e fica conversando: o hub ouve, responde falando e volta a ouvir sozinho, até encerrar.
Só tira dúvidas (dados do rooming list, das planilhas e do Drive, e como usar o hub); não executa nada. Pausa sozinho depois de 90 segundos sem fala ou ao trocar de aba.

- Falar: a função `voz` usa o Google Cloud Text-to-Speech (vozes Chirp 3 HD), com a chave e a voz escolhidas em **Configurações > Inteligência artificial > Voz da conversa**. O Google dá 1 milhão de letras grátis por mês; o hub conta em `voz_uso` e para em 950 mil. Sem chave, com erro ou no limite, fala com a voz do navegador.
- Ouvir usa a Web Speech API do navegador, sem custo. Funciona no Chrome e no Edge; o áudio é transcrito pelo serviço de voz do próprio navegador.
- A resposta vem da função `chat`, pela central, com `voice: true`: respostas curtas, sem formatação, com a lista de telas liberadas para a pessoa e só os últimos 30 minutos de conversa. Ao criar uma tela nova, inclua em `SCREENS`.

## Disponibilidade no motor de reservas

A aba **Disponibilidade** (`src/disponibilidade.js`, `supabase/functions/motor/`) mostra os quartos e as tarifas à venda no motor de reservas
do site (Niara/Omnibees), sem IA e sem userscript. A função usa o mesmo acesso anônimo dos visitantes do site e só consulta, nunca reserva.
A Niara não documenta essa consulta: se o motor mudar, o ajuste é em `_shared/motor.ts`.

## Estada: chegadas, bolos e ornamentações

O agente **Estada** (`src/estada.js`, `supabase/functions/_shared/estada.ts`) lê o rooming list do mês no Drive, sem IA nas telas:

- **Chegadas do dia:** quem entra no dia escolhido, com pessoas, cama, hora, observações e o que falta pagar.
- **Bolos:** coluna BOLO e observações com "bolo". O dia e o horário saem do texto (ex.: `bolo 19/12 as10h`), que aparece sempre inteiro na tela.
- **Ornamentações:** observações com ornamentação, decoração, espumante, pétalas etc. Lua de mel e aniversário sem ornamentação ficam numa lista à parte.

O botão **Imprimir** abre a lista da aba em folha A4. Em Chegadas do dia, **Exportar Excel** baixa o rooming list de chegada (`src/estada-saida.js`). Os dois respeitam a busca. A folha impressa vai para as camareiras: sai em pé, sem valores e sem os trechos de pagamento das observações (`src/sem-pagamento.js`).

A **Consulta rápida** do hub também abre para quem tem este agente.

### Fechamento de caixa

A tela **Fechamento de caixa** (`src/caixa.js`, `supabase/functions/_shared/caixa.ts`) lê e grava na planilha do Drive chamada `CAIXA` e um ano (ex.: `CAIXA 2024`), onde quer que ela esteja no Drive. A conta Google conectada precisa ser Editora dela.

- Cada aba é um caixa, a mais nova primeiro: entradas (a primeira é o fundo), saídas, valor previsto, valor real (contado) e saldo.
- **Lançar** fica embaixo de cada lista, e a linha nova entra sempre por último do seu lado. Sem linha livre, abre uma dentro da soma.
- **Sobra ou falta** é um lançamento só por caixa: sobra entra nas entradas, falta nas saídas.
- **Fechar** grava o valor contado. **Abrir novo caixa** cria a aba com o nome do período digitado, copiando a última sem os lançamentos. O fundo é o valor contado no caixa anterior ou, se ele ainda não foi digitado, o previsto.
- Só os dois caixas mais novos mudam pelo hub; os antigos são consulta.
- Na conversa, o agente lê a planilha quando a pergunta fala de caixa ou fechamento, e só lê.

Item sem dia anotado, com data fora da estadia ou reserva sem período na planilha aparece com aviso, em vez de sumir.

## Gerenciamento: cartas de crédito, remarcações e estornos

O agente **Gerenciamento** (`src/gestao.js`, `supabase/functions/_shared/gestao.ts`) usa as planilhas do Drive, sem IA nas telas:

- **Cartas de crédito:** planilha com "Cartas de crédito" no nome, solta na pasta do hub. O vencimento é a emissão mais a validade. O botão **Gerar carta** monta o documento no modelo do hotel (`src/carta.js`), para imprimir ou salvar em PDF; as condições de uso saem em letras pequenas.
  As condições são cadastradas pela equipe na própria tela (tabela `card_conditions`) e as escolhidas em cada carta ficam na coluna OBSERVAÇÃO.
  Toda a equipe pode criar, editar, marcar como utilizada e cancelar; o hub grava na própria planilha pela Google Sheets API (ativada no projeto do Google Cloud) com a conta conectada, que precisa ser Editora. Utilizada fica marcada na coluna OBSERVAÇÃO. Cancelada sai da planilha e fica guardada no hub (tabela `cancelled_cards`), de onde pode ser reativada.
- **Estornos** e **Remarcações:** planilhas com "Estornos" e "Remarcações" no nome, soltas na mesma pasta ou na pasta "Pendências", dentro ou fora dela. Se a planilha estiver em branco, a tela oferece um botão que cria as colunas. A tela mostra as colunas que existirem, com totais pela coluna SITUAÇÃO e pela coluna VALOR.
  As remarcações podem ser lançadas, editadas e ter a situação mudada pelo hub (`src/remarcacoes.js`, `_shared/remarcacoes.ts`), que grava na própria planilha. Cancelar só muda a situação; nenhuma linha é apagada.
- **Conferir com o rooming list:** opcional nas duas telas; lista reservas com "remarcação" na observação, ou com A PAGAR negativo, para achar o que ficou fora da planilha.

## Conferência de pagamentos (administradores)

No agente **Reservas**, o botão **Conferir pagamentos** compara, por período (chegada e saída), o valor da reserva e o valor pago no TOTVS PMS com o rooming list do Drive (`src/conferencia.js`, sem IA).
A ligação entre os dois é o RECIBO da planilha, que é o Nº Reserva do TOTVS sem o final "-00001".
Os dados do TOTVS vêm dos relatórios "Controle de Garantias de Reservas Previstas" (valor pago) e "Receita de Hospedagem no Período (Analítico)" (valor da reserva), enviados pelo userscript `public/santa-mind-garantias.user.js` (Tampermonkey), que roda no navegador com o PMS aberto e logado.
Ele grava pela função do banco `pms_save_guarantees`, com uma chave gerada na própria tela. O banco guarda só o hash dessa chave.

## Teste do Claude da VPS (piloto de uma pessoa)

A tela **Teste da VPS** (`src/ponte.js`) grava um pedido em `sm_root_pedidos` e espera a resposta. Um script na VPS do dono consulta essa fila, chama o Claude de lá e grava o rascunho.

- A tabela e a função `sm_root_vps` são criadas pelo dono no SQL Editor, com o SQL que o script da VPS gera. Não há migração neste repositório.
- O RLS só mostra a fila ao dono. O menu aparece para o administrador que enxerga ao menos um pedido na fila; sem nenhum registro, a tela some no próximo acesso.
- É só para teste com dados fictícios. Não ligue o chat nem o e-mail da equipe a esta fila: o Claude da VPS usa um plano pessoal, e a equipe precisa de chave de API.

## Claude da VPS nos agentes (só o dono)

Quando o dono da VPS usa o hub, os agentes, a conversa por voz e a IA do e-mail dele são respondidos pelo Claude instalado na VPS, sem chave de API. **Os outros usuários nunca passam por lá**: é um plano pessoal, e a equipe precisa de chave de API.

1. A função `chat` ou `mail` confere se a pessoa é a dona (`vps_config`) e se a ponte apareceu no último minuto (`_shared/vps.ts`).
2. O pedido entra em `vps_pedidos`, que só a chave de serviço lê.
3. `vps/ponte.py`, na VPS, busca o pedido pela função `vps_ponte`, chama `claude -p` sem ferramentas e grava a resposta.
4. A função do servidor devolve a resposta e apaga o pedido. O que sobrar é apagado depois de 10 minutos.

Com a ponte desligada, o dono volta a usar a chave de API, se houver. A ponte também atende o painel **Teste da VPS**.

Publicação: aplicar a migração `20261228000000_vps_ponte.sql`, gravar a linha de `vps_config` (dono e hash do segredo da VPS), publicar as funções `chat` e `mail` e instalar `vps/ponte.py` e `vps/santamind-ponte.service`. Para ligar e desligar: `systemctl start santamind-ponte` e `systemctl stop santamind-ponte`.
