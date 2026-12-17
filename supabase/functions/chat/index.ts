// Função "chat": recebe a mensagem da equipe, escolhe o agente (na central),
// chama a IA configurada para esse agente (Claude, Gemini ou OpenAI) e devolve a resposta
// em tempo real (Server-Sent Events). As chaves ficam no cofre do Supabase, nunca no navegador.
import { createClient } from "npm:@supabase/supabase-js@2";
import { AIError, type Cred, FALLBACK_CHOICE, KEY_NAME, LABEL, type ModelChoice, type Msg, pickDefaultModel, PROVIDERS, NO_BALANCE, stream } from "../_shared/ai.ts";
import { driveContext, DriveError } from "../_shared/drive.ts";

const AGENT_IDS = ["email", "social", "grupos", "dayuse", "reservas", "docs"] as const;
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
  ["dayuse", /day ?use|diária de dia|piscina|vagas? (de )?hoje/],
  ["grupos", /grupo|evento|casamento|retiro|excurs|or[cç]amento|confraterniza|rooming/],
  ["reservas", /reserva|check-?in|check-?out|pms|pagamento|extrato|pix|boleto|tarif/],
  ["email", /e-?mail|caixa de entrada|webmail|inbox/],
  ["social", /instagram|facebook|rede social|redes sociais|coment[aá]rio|direct|whatsapp|post/],
  ["docs", /drive|documento|arquivo|pasta|pol[ií]tica|contrato|modelo de|planilha|regulamento/],
];
function routeMessage(text: string): string {
  const t = text.toLowerCase();
  return ROUTES.find(([, re]) => re.test(t))?.[0] ?? "hub";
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

// Data e hora de Brasília, para a IA entender "hoje", "amanhã" etc.
function nowLine(): string {
  const now = new Date();
  const fmt = (d: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
  const hour = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(now);
  return `\n\nAgora é ${fmt(now)}, ${hour} (horário de Brasília). Amanhã é ${fmt(new Date(now.getTime() + 86400000))}.`;
}

// Para o agente Docs: busca no Drive e junta os arquivos ao contexto da resposta.
async function docsContext(text: string): Promise<string> {
  const head = "\n\n# Google Drive (atualização que vale mais que o aviso de integrações acima)\n";
  try {
    const found = await driveContext(admin, text);
    return head + "Você TEM acesso de leitura ao Google Drive do hotel. A busca abaixo foi feita agora no Drive com base no pedido. " +
      "Responda usando estes arquivos, cite o nome do arquivo de origem e inclua o link quando ajudar. " +
      "Se a informação não estiver aqui, diga isso e sugira palavras melhores para buscar. Não invente conteúdo de arquivos.\n\n" + found;
  } catch (e) {
    console.error("drive", e);
    const why = e instanceof DriveError ? e.message : "Erro inesperado ao consultar o Drive.";
    return head + `A consulta ao Google Drive falhou agora: ${why} Explique isso à pessoa com essas palavras e não invente arquivos.`;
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
  const { data: profile } = await admin.from("profiles").select("active").eq("id", user.id).maybeSingle();
  if (profile && !profile.active) return json({ error: "Seu acesso está desativado." }, 403);

  const { agent_id: chatId, message } = await req.json().catch(() => ({}));
  const text = typeof message === "string" ? message.trim().slice(0, 8000) : "";
  if (!text || ![...AGENT_IDS, "hub"].includes(chatId)) return json({ error: "Mensagem ou agente inválido." }, 400);

  const ai = await aiSettings();
  const first = choiceFor(ai, chatId);
  const firstKey = await keyFor(ai, first);
  if (!firstKey) return json({ error: `A chave da ${LABEL[first.provider]} ainda não foi cadastrada. Um administrador pode cadastrar em Configurações.` }, 500);

  // Conversa da pessoa com esse agente (cria se não existir).
  const { data: conv, error: convErr } = await admin.from("conversations")
    .upsert({ user_id: user.id, agent_id: chatId }, { onConflict: "user_id,agent_id" })
    .select("id").single();
  if (convErr || !conv) return json({ error: "Não foi possível abrir a conversa." }, 500);

  const { data: past } = await admin.from("messages").select("role, content")
    .eq("conversation_id", conv.id).order("created_at", { ascending: false }).limit(HISTORY_LIMIT);
  await admin.from("messages").insert({ conversation_id: conv.id, role: "user", content: text, agent_id: chatId });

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
        if (chatId === "hub") agentId = routeMessage(text);
        const choice = choiceFor(ai, agentId);
        const key = choice.provider === first.provider ? firstKey : await keyFor(ai, choice);
        if (!key) throw new AIError(choice.provider, `A chave da ${LABEL[choice.provider]} ainda não foi cadastrada.`);
        send({ type: "route", agent: agentId, provider: choice.provider, model: choice.model });
        await setStatus(agentId, "work", text.slice(0, 80));

        const { data: agent } = await admin.from("agents").select("system_prompt").eq("id", agentId).single();
        let system = (agent?.system_prompt ?? "Você é a Santa Mind, assistente da equipe do Hotel Santa Bárbara.") + nowLine();
        if (agentId === "docs") system += await docsContext(text);
        const result = await streamWithRetry(ai, choice, key, system,
          history, (t) => { answer += t; send({ type: "delta", text: t }); });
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
