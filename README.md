# Santa Mind

Hub de agentes de inteligência artificial do Hotel Santa Bárbara.
Os agentes aparecem como personagens num escritório: vão para a mesa quando estão respondendo
e voltam a jogar quando ficam livres. O chat usa a API da Claude.

## Como funciona

| Parte | Onde | O que faz |
|---|---|---|
| Interface | `index.html`, `src/` | Tela inicial com login, escritório animado e chat |
| Login | Supabase Auth | Só entra quem tem conta criada pelo administrador |
| Banco | `supabase/migrations/` | Agentes (com o prompt de cada um), status no escritório, conversas e mensagens |
| IA | `supabase/functions/chat/` | Recebe a mensagem, escolhe o agente (na central), chama a Claude e devolve a resposta aos poucos |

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
2. **Chave da Claude:** crie uma chave em <https://platform.claude.com> e cadastre em
   Supabase > Edge Functions > Secrets com o nome `ANTHROPIC_API_KEY`.
3. **Função de chat:** `supabase functions deploy chat` (pela CLI, dentro desta pasta).
4. **Usuários:** Supabase > Authentication > Users > Add user (email e senha de cada pessoa da equipe).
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
