// Função "chat": recebe a mensagem da equipe, escolhe o agente (na central),
// chama a API da Claude e devolve a resposta em tempo real (Server-Sent Events).
// A chave ANTHROPIC_API_KEY fica nos segredos do Supabase, nunca no navegador.
import Anthropic from "npm:@anthropic-ai/sdk@1.22.0";
import { createClient } from "npm:@supabase/supabase-js@2";

const MODEL = "claude-opus-5-5";
const AGENT_IDS = ["email", "social", "grupos", "dayuse", "reservas", "docs"] as const;
const HISTORY_LIMIT = 30;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Chave da Claude: a cadastrada na tela de Configurações (cofre) ou, se não houver, o segredo da função.
async function claudeKey(): Promise<string | null> {
  const { data } = await admin.rpc("secret_get", { p_name: "anthropic_api_key" });
  return (data as string | null) || Deno.env.get("ANTHROPIC_API_KEY") || null;
}

// Na central, decide qual agente deve responder.
async function routeMessage(anthropic: Anthropic, text: string): Promise<string> {
  const res = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1024,
    output_config: {
      effort: "low",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          properties: { agente: { type: "string", enum: [...AGENT_IDS, "hub"] } },
          required: ["agente"],
          additionalProperties: false,
        },
      },
    },
    system:
      "Você encaminha pedidos da equipe do Hotel Santa Bárbara para um agente. " +
      "email: emails e caixa de entrada. social: redes sociais, comentários, directs. " +
      "grupos: grupos, eventos, orçamentos, casamentos, retiros. dayuse: Day Use, vagas e agenda do dia. " +
      "reservas: reservas, pagamentos, extrato, PMS. docs: documentos, políticas, contratos, Drive. " +
      "hub: dúvidas gerais ou nenhum dos anteriores.",
    messages: [{ role: "user", content: text }],
  });
  if (res.stop_reason === "refusal") return "hub";
  const block = res.content.find((b) => b.type === "text");
  try {
    const id = JSON.parse(block && block.type === "text" ? block.text : "{}").agente;
    return [...AGENT_IDS, "hub"].includes(id) ? id : "hub";
  } catch {
    return "hub";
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
  const apiKey = await claudeKey();
  if (!apiKey) return json({ error: "A chave da Claude ainda não foi cadastrada. Um administrador pode cadastrar em Configurações." }, 500);
  const anthropic = new Anthropic({ apiKey });

  // Conversa da pessoa com esse agente (cria se não existir).
  const { data: conv, error: convErr } = await admin.from("conversations")
    .upsert({ user_id: user.id, agent_id: chatId }, { onConflict: "user_id,agent_id" })
    .select("id").single();
  if (convErr || !conv) return json({ error: "Não foi possível abrir a conversa." }, 500);

  const { data: past } = await admin.from("messages").select("role, content")
    .eq("conversation_id", conv.id).order("created_at", { ascending: false }).limit(HISTORY_LIMIT);
  await admin.from("messages").insert({ conversation_id: conv.id, role: "user", content: text, agent_id: chatId });

  // Monta o histórico alternando usuário/assistente, como a API exige.
  const history: Anthropic.MessageParam[] = [];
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
  const stream = new ReadableStream({
    async start(controller) {
      const send = (ev: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
      let agentId = chatId as string;
      let answer = "";
      try {
        if (chatId === "hub") agentId = await routeMessage(anthropic, text);
        send({ type: "route", agent: agentId });
        await setStatus(agentId, "work", text.slice(0, 80));

        const { data: agent } = await admin.from("agents").select("system_prompt").eq("id", agentId).single();

        const s = anthropic.beta.messages.stream({
          model: MODEL,
          max_tokens: 16000,
          output_config: { effort: "medium" },
          // Se a Claude recusar por política, a própria API tenta o modelo reserva recomendado.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: agent?.system_prompt ?? "Você é a Santa Mind, assistente da equipe do Hotel Santa Bárbara.",
          messages: history,
        });
        for await (const ev of s) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
            answer += ev.delta.text;
            send({ type: "delta", text: ev.delta.text });
          }
        }
        const final = await s.finalMessage();
        if (final.stop_reason === "refusal") {
          answer = "Não posso ajudar com esse pedido. Tente reformular ou fale com o responsável da área.";
          send({ type: "delta", text: answer });
        }
        await admin.from("messages").insert({ conversation_id: conv.id, role: "assistant", content: answer, agent_id: agentId });
        send({ type: "done" });
      } catch (e) {
        console.error(e);
        const msg = e instanceof Anthropic.RateLimitError ? "Muitas solicitações agora. Tente em alguns segundos."
          : e instanceof Anthropic.AuthenticationError ? "A chave da API da Claude é inválida."
          : e instanceof Anthropic.APIError ? `A API da Claude respondeu com erro (${e.status ?? "sem status"}).`
          : "Erro inesperado na função de chat.";
        send({ type: "error", message: msg });
      } finally {
        await setStatus(agentId, "play", null).catch(() => {});
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
});
