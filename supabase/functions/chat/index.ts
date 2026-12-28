// Função "chat": recebe a mensagem da equipe, escolhe o agente (na central),
// chama a IA configurada para esse agente (Claude, Gemini ou OpenAI) e devolve a resposta
// em tempo real (Server-Sent Events). As chaves ficam no cofre do Supabase, nunca no navegador.
import { createClient } from "npm:@supabase/supabase-js@2";
import { type Access, AGENT_IDS, canUse, NOT_ALLOWED } from "../_shared/access.ts";
import { AIError, type Cred, FALLBACK_CHOICE, isClaude, KEY_NAME, LABEL, type ModelChoice, type Msg, pickDefaultModel, PROVIDERS, NO_BALANCE, stream } from "../_shared/ai.ts";
import { asksCaixa, caixaContext, driveContext, DriveError, estadaContext, gestaoContext } from "../_shared/drive.ts";
import { VPS_OFF, vpsAsk, vpsFor } from "../_shared/vps.ts";

const HISTORY_LIMIT = 12; // mensagens anteriores enviadas à IA (menos histórico = menos custo)

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type AiSettings = {
  default?: ModelChoice; agents?: Record<string, ModelChoice | undefined>;
  keys?: Record<string, unknown>; models?: Record<string, string[]>; base?: Record<string, string>;
};

async function aiSettings(): Promise<AiSettings> {
  const { data } = await admin.from("settings").select("value").eq("key", "ai").maybeSingle();
  return (data?.value as AiSettings) ?? {};
}

// Chave da IA: a cadastrada em Configurações (cofre). Para a Claude, aceita também o segredo da função.
async function keyFor(ai: AiSettings, c: ModelChoice): Promise<Cred | null> {
  const { data } = await admin.rpc("secret_get", { p_name: KEY_NAME[c.provider] });
  const key = (data as string | null) || (c.provider === "anthropic" ? Deno.env.get("ANTHROPIC_API_KEY") ?? null : null);
  return key ? { key, baseURL: ai.base?.[c.provider] || undefined } : null;
}

// Sem IA padrão escolhida, usa a primeira IA que tem chave cadastrada.
function defaultChoice(ai: AiSettings): ModelChoice {
  if (ai.default) return ai.default;
  const p = PROVIDERS.find((x) => ai.keys?.[x]);
  return p ? { provider: p, model: pickDefaultModel(p, ai.models?.[p]) } : FALLBACK_CHOICE;
}
const choiceFor = (ai: AiSettings, agentId: string): ModelChoice => ai.agents?.[agentId] ?? defaultChoice(ai);

// Na central, escolhe o agente por palavras-chave, sem gastar uma chamada de IA.
// Sem palavra clara, a própria Santa Mind responde.
const ROUTES: [string, RegExp][] = [
  ["gestao", /estorn|remarca|cartas? de cr[eé]dito/],
  ["estada", /fechamento de caixa|fundo de caixa|\b(o|os|do|dos|no|nos|ao|um|novo) caixas?\b|\bbolos?\b|ornamenta|decora[cç][aãoõ]|\bchegadas?\b|quem chega|lua de mel/],
  ["dayuse", /day ?use|diária de dia|piscina|vagas? (de )?hoje/],
  ["grupos", /grupo|evento|casamento|retiro|excurs|or[cç]amento|confraterniza|rooming/],
  ["reservas", /reserva|check-?in|check-?out|pms|pagamento|extrato|pix|boleto|tarif/],
  ["email", /e-?mail|caixa de entrada|webmail|inbox/],
  ["social", /instagram|facebook|rede social|redes sociais|coment[aá]rio|direct|whatsapp|post/],
  ["docs", /drive|documento|arquivo|pasta|pol[ií]tica|contrato|modelo de|planilha|regulamento/],
];
type Agent = { id: string; name: string; role: string; instructions: string | null };
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
function routeMessage(text: string, agents: Agent[]): string {
  const t = text.toLowerCase(), f = fold(text);
  // Chamou o agente pelo nome que a equipe deu (ex.: "Clara, ...")? Vai direto para ele.
  const named = agents.find((a) => a.id !== "hub" && a.name.length > 2 && new RegExp(`(^|[^\\p{L}])${fold(a.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(f));
  if (named) return named.id;
  return ROUTES.find(([, re]) => re.test(t))?.[0] ?? "hub";
}

// Regras comuns a todos os agentes (manual da marca, voz e governança).
const BASE = `Você faz parte da Santa Mind, o hub de inteligência artificial do Hotel Santa Bárbara. Você conversa com a equipe do hotel, não com hóspedes.

Como falar:
- Português do Brasil, claro, objetivo, cordial e respeitoso. Respostas curtas, com a próxima ação no fim.
- Separe fatos, sugestões e informações não verificadas.
- Você recomenda e organiza; a equipe decide. Nunca diga que enviou, publicou, confirmou, cobrou ou alterou algo.
- Exija revisão humana para respostas públicas, movimentações financeiras, alterações de reservas e decisões sensíveis.
- Evite expor dados pessoais de hóspedes além do necessário.`;

const NO_DATA = `Integrações: você não tem acesso direto ao webmail, às redes sociais, ao PMS nem ao extrato bancário. Não invente números, nomes, reservas ou documentos. Se a pergunta depender desses dados, peça que a pessoa cole as informações na conversa; com o que ela colar, ajude a analisar, organizar e redigir.`;

function systemFor(agentId: string, agents: Agent[]): string {
  const a = agents.find((x) => x.id === agentId);
  const name = a?.name || "Santa Mind";
  let who: string;
  if (agentId === "hub") {
    const team = agents.filter((x) => x.id !== "hub").map((x) => `- ${x.name}: ${x.role}`).join("\n");
    who = `Você é ${name}, a central da Santa Mind. A equipe também pode conversar direto com cada agente clicando nele no escritório. Agentes:\n${team}`;
  } else {
    who = `Seu nome é ${name}. Você é o agente de ${a?.role ?? agentId} da Santa Mind. Apresente-se pelo seu nome quando fizer sentido.`;
  }
  const extra = a?.instructions?.trim() ? `\n\nSua função e instruções (definidas pela equipe):\n${a.instructions.trim()}` : "";
  return `${BASE}\n\n${["docs", "gestao", "estada"].includes(agentId) ? "" : NO_DATA + "\n\n"}${who}${extra}`;
}

// Ordem de tentativa quando a chave (ex.: serviço intermediário) não libera o modelo escolhido.
const CLAUDE_TRY = ["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-sonnet-5", "claude-opus-4-8", "claude-fable-5-1", "claude-fable-5", "claude-haiku-5-5"];
const blocked = (e: unknown) => e instanceof AIError && (e.status === 403 || e.status === 404);

// Guarda o modelo que funcionou no lugar dos que a chave recusou, para não tentar de novo a cada mensagem.
async function rememberModel(failed: string[], model: string) {
  const fresh = await aiSettings();
  const swap = (c?: ModelChoice) => c && c.provider === "anthropic" && failed.includes(c.model) ? { ...c, model } : c;
  fresh.default = swap(fresh.default) ?? (fresh.default ? fresh.default : { provider: "anthropic", model });
  for (const k of Object.keys(fresh.agents ?? {})) fresh.agents![k] = swap(fresh.agents![k]);
  await admin.from("settings").update({ value: fresh, updated_at: new Date().toISOString() }).eq("key", "ai");
}

async function streamWithRetry(ai: AiSettings, choice: ModelChoice, key: Cred, system: string, history: Msg[], onDelta: (t: string) => void) {
  try { return await stream(choice, key, system, history, onDelta); }
  catch (e) {
    if (choice.provider !== "anthropic" || !blocked(e)) throw e;
    if (NO_BALANCE.test((e as AIError).message)) {
      throw new AIError("anthropic", "Claude: o saldo da chave acabou. Recarregue os créditos no painel do serviço da API ou escolha outra IA em Configurações.", 402);
    }
    // Modelo de outra marca escolhido pela equipe: não troca por um Claude (mais caro) sem avisar.
    if (!isClaude(choice.model)) throw e;
    const tried = [choice.model];
    let last = e as AIError;
    const available = ai.models?.anthropic ?? [];
    for (const m of CLAUDE_TRY.filter((x) => x !== choice.model && (!available.length || available.includes(x))).slice(0, 3)) {
      try {
        const r = await stream({ ...choice, model: m }, key, system, history, onDelta);
        await rememberModel(tried, m).catch((err) => console.error("remember", err));
        return r;
      } catch (e2) {
        if (!blocked(e2) || NO_BALANCE.test((e2 as AIError).message)) throw e2;
        tried.push(m); last = e2 as AIError;
      }
    }
    throw new AIError("anthropic", `${last.message} Tentei: ${tried.join(", ")}. Confira no painel do serviço quais modelos e saldo o seu plano tem, e escolha o modelo certo em Configurações > Inteligência artificial.`, 403);
  }
}

// ---------- conversa por voz ----------
const VOICE_WINDOW_MS = 30 * 60 * 1000; // a conversa falada só lembra dos últimos 30 minutos

// Telas do hub, para a voz explicar onde fica cada coisa: [agentes que dão acesso, texto, só administrador].
const SCREENS: [string[], string, boolean?][] = [
  [["email"], "E-mail: ler, buscar e responder a própria caixa; organizar com IA; vasculhar agora e horários."],
  [["social"], "Comentários do Instagram: ver e responder."],
  [["grupos"], "Criar contrato de grupo (preencher e imprimir no papel timbrado) e Gerenciar contratos (buscar, editar, duplicar, cancelar)."],
  [["reservas"], "Ver disponibilidade: quartos e tarifas à venda no motor de reservas do site."],
  [["reservas"], "Conferir pagamentos: compara o rooming list com o TOTVS.", true],
  [["dayuse", "reservas", "docs", "estada"], "Consulta rápida: chegadas, saídas e hospedados do dia, ou busca por nome, apartamento, recibo ou grupo."],
  [["estada"], "Chegadas do dia, Bolos e Ornamentações: listas para imprimir; as chegadas também saem em Excel."],
  [["estada"], "Fechamento de caixa: lançar entradas e saídas, fechar com o valor contado e abrir o próximo caixa."],
  [["gestao"], "Cartas de crédito (criar, gerar, cancelar), Remarcações e Estornos."],
  [["docs"], "Google Drive: navegar e buscar os arquivos do hotel."],
];

function voicePrompt(profile: Access | null, agents: Agent[]): string {
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? id;
  const isAdmin = profile?.role === "admin";
  const list = SCREENS.filter(([ids, , adm]) => canUse(profile, ...ids) && (!adm || isAdmin))
    .map(([ids, t]) => `- ${t} Abre no painel, clicando no agente ${ids.filter((id) => canUse(profile, id)).map(name).join(" ou ")}.`);
  if (isAdmin) list.push("- Configurações, no menu: usuários, inteligência artificial, agentes, aparência e contas conectadas.");
  return `\n\n# Conversa por voz (vale acima das outras regras de formato)
A pessoa está falando e a sua resposta será lida em voz alta.
- Responda em uma a três frases curtas, em tom de conversa, começando pela resposta. Sem listas, títulos, asteriscos, links, emojis ou tabelas.
- Se houver muitos itens, diga o total e os principais, e ofereça continuar.
- O texto vem do reconhecimento de voz e pode ter palavras trocadas, principalmente nomes. Se não entender, pergunte.
- Nesta conversa você só tira dúvidas. Não executa, envia, altera nem agenda nada. Se pedirem uma ação, diga isso e explique em qual tela a pessoa faz. Não peça para colar informações.
- Se você não tem o dado, diga em qual tela a pessoa encontra. Não invente telas nem botões.

Telas do hub liberadas para esta pessoa:
${list.join("\n")}`;
}

// Por voz, a pessoa pergunta do sistema ("como faço…"), do rooming list ("quantos hóspedes…") ou continua o assunto ("e amanhã?").
const HOW_TO = /\b(como|onde)\b.*\b(fa[cç]o|fazer|faz|crio|criar|abro|abrir|vejo|encontro|uso|usar|funciona|cadastr\w*|agend\w*|imprim\w*|conect\w*|mudo|mudar|troco|trocar|tela|menu|bot[aã]o|sistema)\b/;
const ROOMING = /h[oó]sped|quarto|apartamento|\bapto\b|sa[ií]das?\b|\bchega|ocupa[cç]/;
const FREE_ROOMS = /dispon[ií]|quartos? (livre|vago)|tarifa/;
function routeVoice(text: string, agents: Agent[], profile: Access | null, lastAgent: string | null): string {
  const t = text.toLowerCase();
  if (HOW_TO.test(t) || FREE_ROOMS.test(t)) return "hub";
  let to = routeMessage(text, agents);
  if (to === "hub" && ROOMING.test(t)) to = "docs";
  // O agente de Reservas não lê dados no chat; quem lê o rooming list é o Docs.
  if (to === "reservas" && canUse(profile, "docs")) to = "docs";
  if (to === "docs" && !canUse(profile, "docs") && canUse(profile, "estada")) to = "estada";
  return to === "hub" && lastAgent && canUse(profile, lastAgent) ? lastAgent : to;
}

// Data e hora de Brasília, para a IA entender "hoje", "amanhã" etc.
function nowLine(): string {
  const now = new Date();
  const fmt = (d: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
  const hour = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(now);
  return `\n\nAgora é ${fmt(now)}, ${hour} (horário de Brasília). Amanhã é ${fmt(new Date(now.getTime() + 86400000))}.`;
}

// Para o agente Docs: busca no Drive e junta os arquivos ao contexto da resposta.
async function docsContext(text: string): Promise<string> {
  const head = "\n\n# Google Drive\n";
  try {
    const found = await driveContext(admin, text);
    return head + "Você TEM acesso de leitura ao Google Drive do hotel. A busca abaixo foi feita agora no Drive com base no pedido. " +
      "Responda usando estes arquivos, cite o nome do arquivo de origem e inclua o link quando ajudar. " +
      "Nos rooming lists, os totais (chegadas, saídas, hospedados, quartos e pessoas) já foram contados pelo sistema: use esses números, não reconte. " +
      "Se a informação não estiver aqui, diga isso e sugira como perguntar (dia, nome, apartamento ou grupo). Não invente conteúdo de arquivos.\n\n" + found;
  } catch (e) {
    console.error("drive", e);
    const why = e instanceof DriveError ? e.message : "Erro inesperado ao consultar o Drive.";
    return head + `A consulta ao Google Drive falhou agora: ${why} Explique isso à pessoa com essas palavras e não invente arquivos.`;
  }
}

// Para o agente de Gerenciamento: cartas de crédito, remarcações e estornos, lidos agora das planilhas.
async function gestaoPrompt(text: string): Promise<string> {
  const head = "\n\n# Planilhas do Google Drive\n";
  try {
    return head + "Você só LÊ estas planilhas; não altera nada nelas nem faz estorno. A situação de cada carta foi calculada pelo sistema. " +
      "Use só estes dados, cite a planilha de origem e, se a informação não estiver aqui, diga isso. Não invente cartas, valores ou reservas.\n\n" + await gestaoContext(admin, text);
  } catch (e) {
    console.error("gestao", e);
    const why = e instanceof DriveError ? e.message : "Erro inesperado ao consultar o Drive.";
    return head + `A leitura das planilhas falhou agora: ${why} Explique isso à pessoa e não invente dados.`;
  }
}

// Para o agente de Estada, quando a pergunta é do caixa: a planilha de fechamento, lida agora.
async function caixaPrompt(text: string): Promise<string> {
  const head = "\n\n# Fechamento de caixa\n";
  try {
    return head + "Aqui na conversa você só LÊ a planilha de fechamento de caixa. Para lançar, fechar ou abrir um caixa, a pessoa usa a tela Fechamento de caixa, clicando no agente. " +
      "Os totais de cada caixa já foram calculados pelo sistema: use esses números. Use só estes dados e, se a informação não estiver aqui, diga isso e peça o mês. Não invente lançamentos nem valores.\n\n" + await caixaContext(admin, text);
  } catch (e) {
    console.error("caixa", e);
    const why = e instanceof DriveError ? e.message : "Erro inesperado ao consultar o Drive.";
    return head + `A leitura da planilha de caixa falhou agora: ${why} Explique isso à pessoa e não invente dados.`;
  }
}

// Para o agente de Estada: chegadas, bolos e ornamentações, lidos agora do rooming list.
async function estadaPrompt(text: string): Promise<string> {
  const head = "\n\n# Rooming list do hotel\n";
  try {
    return head + "Você só LÊ o rooming list; não altera nada nele. Os totais já foram contados pelo sistema: use esses números, não reconte. " +
      "Use só estes dados, cite o arquivo de origem e avise quando o dia ou o horário não estiver anotado. Se a informação não estiver aqui, diga isso e peça um dia. Não invente hóspedes, sabores ou horários.\n\n" + await estadaContext(admin, text);
  } catch (e) {
    console.error("estada", e);
    const why = e instanceof DriveError ? e.message : "Erro inesperado ao consultar o Drive.";
    return head + `A leitura do rooming list falhou agora: ${why} Explique isso à pessoa e não invente dados.`;
  }
}

async function setStatus(agentId: string, state: "work" | "play", task: string | null) {
  if (agentId === "hub") return;
  await admin.from("agent_status").upsert({ agent_id: agentId, state, task, updated_at: new Date().toISOString() });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  // Quem está pedindo? (token do login do Supabase)
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  const user = auth?.user;
  if (!user) return json({ error: "Faça login para usar o chat." }, 401);
  const { data: profile } = await admin.from("profiles").select("active, role, agents").eq("id", user.id).maybeSingle();
  if (profile && !profile.active) return json({ error: "Seu acesso está desativado." }, 403);

  const { agent_id: chatId, message, voice: v } = await req.json().catch(() => ({}));
  const voice = v === true;
  const text = typeof message === "string" ? message.trim().slice(0, 8000) : "";
  if (!text || ![...AGENT_IDS, "hub"].includes(chatId)) return json({ error: "Mensagem ou agente inválido." }, 400);
  if (chatId !== "hub" && !canUse(profile, chatId)) return json({ error: NOT_ALLOWED }, 403);

  const ai = await aiSettings();
  const first = choiceFor(ai, chatId);
  const vps = await vpsFor(admin, user.id); // Claude da VPS: só para o dono dela
  const firstKey = vps.online ? null : await keyFor(ai, first);
  if (!vps.online && !firstKey) return json({ error: vps.mine ? VPS_OFF : `A chave da ${LABEL[first.provider]} ainda não foi cadastrada. Um administrador pode cadastrar em Configurações.` }, 500);

  // Conversa da pessoa com esse agente (cria se não existir).
  const { data: conv, error: convErr } = await admin.from("conversations")
    .upsert({ user_id: user.id, agent_id: chatId }, { onConflict: "user_id,agent_id" })
    .select("id").single();
  if (convErr || !conv) return json({ error: "Não foi possível abrir a conversa." }, 500);

  let recent = admin.from("messages").select("role, content, agent_id").eq("conversation_id", conv.id);
  if (voice) recent = recent.gte("created_at", new Date(Date.now() - VOICE_WINDOW_MS).toISOString());
  const { data: past } = await recent.order("created_at", { ascending: false }).limit(HISTORY_LIMIT);
  await admin.from("messages").insert({ conversation_id: conv.id, role: "user", content: text, agent_id: chatId });

  const lastAgent = past?.[0]?.role === "assistant" && past[0].agent_id !== "hub" ? past[0].agent_id as string : null;

  // Monta o histórico alternando usuário/assistente, como as APIs exigem.
  const history: Msg[] = [];
  for (const m of (past ?? []).reverse()) {
    const role = m.role === "user" ? "user" : "assistant";
    const last = history[history.length - 1];
    if (last && last.role === role) last.content = `${last.content}\n\n${m.content}`;
    else history.push({ role, content: m.content });
  }
  while (history.length && history[0].role !== "user") history.shift();
  const last = history[history.length - 1];
  if (last && last.role === "user") last.content = `${last.content}\n\n${text}`;
  else history.push({ role: "user", content: text });

  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (ev: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      let agentId = chatId as string;
      let answer = "";
      try {
        const { data: agentRows } = await admin.from("agents").select("id, name, role, instructions");
        const agents = (agentRows ?? []) as Agent[];
        if (chatId === "hub") {
          const to = voice ? routeVoice(text, agents, profile, lastAgent) : routeMessage(text, agents);
          // Assunto de um agente que a pessoa não usa: avisa, sem gastar uma chamada de IA.
          if (to !== "hub" && !canUse(profile, to)) {
            answer = `Esse assunto é com o agente ${agents.find((a) => a.id === to)?.name ?? to}, que não está liberado para você. Peça a um administrador para liberar em Configurações > Usuários.`;
            send({ type: "route", agent: "hub" });
            send({ type: "delta", text: answer });
            await admin.from("messages").insert({ conversation_id: conv.id, role: "assistant", content: answer, agent_id: "hub" });
            send({ type: "done" });
            return;
          }
          agentId = to;
        }
        const choice: ModelChoice = vps.online ? { provider: "anthropic", model: "Claude da VPS" } : choiceFor(ai, agentId);
        const key = vps.online ? null : choice.provider === first.provider ? firstKey : await keyFor(ai, choice);
        if (!vps.online && !key) throw new AIError(choice.provider, `A chave da ${LABEL[choice.provider]} ainda não foi cadastrada.`);
        send({ type: "route", agent: agentId, provider: choice.provider, model: choice.model });
        await setStatus(agentId, "work", text.slice(0, 80));

        let system = systemFor(agentId, agents.filter((a) => a.id === "hub" || canUse(profile, a.id))) + nowLine();
        if (agentId === "docs") system += await docsContext(text);
        if (agentId === "estada") system += await (asksCaixa(text) ? caixaPrompt(text) : estadaPrompt(text));
        if (agentId === "gestao") system += await gestaoPrompt(text);
        if (voice) system += voicePrompt(profile, agents);
        const onDelta = (t: string) => { answer += t; send({ type: "delta", text: t }); };
        let result: "ok" | "refusal" = "ok";
        if (key) result = await streamWithRetry(ai, choice, key, system, history, onDelta);
        else onDelta(await vpsAsk(admin, user.id, system, history, () => controller.enqueue(encoder.encode(": aguardando\n\n"))));
        if (result === "refusal" && !answer) {
          answer = "Não posso ajudar com esse pedido. Tente reformular ou fale com o responsável da área.";
          send({ type: "delta", text: answer });
        }
        await admin.from("messages").insert({ conversation_id: conv.id, role: "assistant", content: answer, agent_id: agentId });
        send({ type: "done" });
      } catch (e) {
        console.error(e);
        send({ type: "error", message: e instanceof AIError ? e.message : "Erro inesperado na função de chat." });
      } finally {
        await setStatus(agentId, "play", null).catch(() => {});
        controller.close();
      }
    },
  });

  return new Response(body, {
    headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
});
