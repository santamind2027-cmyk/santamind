// Camada única para falar com várias IAs: Claude (Anthropic), Gemini (Google) e OpenAI.
// As funções chat e admin usam só o que está aqui, então trocar de IA não muda o resto do código.
import Anthropic from "npm:@anthropic-ai/sdk@1.22.0";

export type Provider = "anthropic" | "google" | "openai";
export type Msg = { role: "user" | "assistant"; content: string };
export type ModelChoice = { provider: Provider; model: string };

export const PROVIDERS: Provider[] = ["anthropic", "google", "openai"];
export const LABEL: Record<Provider, string> = { anthropic: "Claude", google: "Google Gemini", openai: "OpenAI" };
export const KEY_NAME: Record<Provider, string> = {
  anthropic: "anthropic_api_key",
  google: "google_ai_key",
  openai: "openai_api_key",
};
export const FALLBACK_CHOICE: ModelChoice = { provider: "anthropic", model: "claude-opus-5-5" };

// Modelos Claude que aceitam o reserva automático do servidor quando há recusa por política.
const CLAUDE_FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"]);

export class AIError extends Error {
  constructor(public provider: Provider, message: string, public status?: number) { super(message); }
}

const GOOGLE = "https://generativelanguage.googleapis.com/v1beta";
const OPENAI = "https://api.openai.com/v1";

async function httpError(p: Provider, res: Response): Promise<never> {
  const body = await res.json().catch(() => ({}));
  const detail = body?.error?.message ?? body?.error ?? "";
  if (res.status === 401 || res.status === 403) throw new AIError(p, `${LABEL[p]}: chave recusada ou sem permissão.`, res.status);
  if (res.status === 429) throw new AIError(p, `${LABEL[p]}: limite de uso atingido. Tente em alguns segundos.`, 429);
  throw new AIError(p, `${LABEL[p]} respondeu com erro ${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ""}.`, res.status);
}

function anthropicError(e: unknown): never {
  if (e instanceof Anthropic.AuthenticationError) throw new AIError("anthropic", "Claude: chave recusada.", 401);
  if (e instanceof Anthropic.PermissionDeniedError) throw new AIError("anthropic", "Claude: a chave não tem permissão para esse modelo.", 403);
  if (e instanceof Anthropic.RateLimitError) throw new AIError("anthropic", "Claude: limite de uso atingido. Tente em alguns segundos.", 429);
  if (e instanceof Anthropic.APIError) throw new AIError("anthropic", `Claude respondeu com erro ${e.status ?? ""}.`, e.status);
  throw e;
}

// Modelos que não servem para conversa em texto (voz, imagem, transcrição etc.).
const NOT_CHAT = /(tts|transcribe|image|robotics|computer-use|nano-banana|customtools|embedding|live|audio|realtime|search)/;

// Modelo sugerido quando ninguém escolheu ainda.
export function pickDefaultModel(p: Provider, models: string[] = []): string {
  const prefer: Record<Provider, string[]> = {
    anthropic: ["claude-opus-5-5"],
    google: ["gemini-pro-latest", "gemini-flash-latest"],
    openai: [],
  };
  return prefer[p].find((m) => models.includes(m)) ?? models[0] ?? (p === "anthropic" ? "claude-opus-5-5" : "");
}

// Lista os modelos de conversa que a chave pode usar (também serve de teste da chave).
export async function listModels(p: Provider, key: string): Promise<string[]> {
  if (p === "anthropic") {
    try {
      const ids: string[] = [];
      for await (const m of new Anthropic({ apiKey: key }).models.list({ limit: 100 })) ids.push(m.id);
      return ids;
    } catch (e) { anthropicError(e); }
  }
  if (p === "google") {
    const res = await fetch(`${GOOGLE}/models?pageSize=1000`, { headers: { "x-goog-api-key": key } });
    if (!res.ok) await httpError(p, res);
    const data = await res.json();
    return (data.models ?? [])
      .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m: { name: string }) => m.name.replace(/^models\//, ""))
      .filter((id: string) => id.startsWith("gemini") && !NOT_CHAT.test(id))
      .sort().reverse();
  }
  const res = await fetch(`${OPENAI}/models`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) await httpError(p, res);
  const data = await res.json();
  return (data.data ?? [])
    .map((m: { id: string }) => m.id)
    .filter((id: string) => /^(gpt|o\d|chatgpt)/.test(id) && !NOT_CHAT.test(id))
    .sort().reverse();
}

// Resposta inteira de uma vez (usada para escolher o agente na central).
export async function complete(c: ModelChoice, key: string, system: string, messages: Msg[], maxTokens = 1024): Promise<string> {
  let out = "";
  await stream(c, key, system, messages, (t) => { out += t; }, maxTokens);
  return out;
}

// Resposta aos poucos: chama onDelta a cada trecho de texto. Devolve "refusal" se a IA recusar.
export async function stream(
  c: ModelChoice, key: string, system: string, messages: Msg[],
  onDelta: (text: string) => void, maxTokens = 16000,
): Promise<"ok" | "refusal"> {
  if (c.provider === "anthropic") {
    try {
      const client = new Anthropic({ apiKey: key });
      const withFallback = CLAUDE_FALLBACK_MODELS.has(c.model);
      const s = client.beta.messages.stream({
        model: c.model,
        max_tokens: maxTokens,
        system,
        messages,
        ...(withFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
      for await (const ev of s) {
        if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") onDelta(ev.delta.text);
      }
      const final = await s.finalMessage();
      return final.stop_reason === "refusal" ? "refusal" : "ok";
    } catch (e) { anthropicError(e); }
  }

  let res: Response;
  if (c.provider === "google") {
    res = await fetch(`${GOOGLE}/models/${encodeURIComponent(c.model)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    });
  } else {
    res = await fetch(`${OPENAI}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: c.model,
        stream: true,
        max_completion_tokens: maxTokens,
        messages: [{ role: "system", content: system }, ...messages],
      }),
    });
  }
  if (!res.ok || !res.body) await httpError(c.provider, res);

  let refused = false;
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let ev;
      try { ev = JSON.parse(data); } catch { continue; }
      if (c.provider === "google") {
        const cand = ev.candidates?.[0];
        for (const part of cand?.content?.parts ?? []) if (part.text && !part.thought) onDelta(part.text);
        if (cand?.finishReason === "SAFETY" || ev.promptFeedback?.blockReason) refused = true;
      } else {
        const ch = ev.choices?.[0];
        if (ch?.delta?.content) onDelta(ch.delta.content);
        if (ch?.delta?.refusal || ch?.finish_reason === "content_filter") refused = true;
      }
    }
  }
  return refused ? "refusal" : "ok";
}
