// Função "voz": transforma a resposta da conversa por voz em fala natural (Google Cloud, vozes Chirp 3 HD).
// A chave fica no cofre e nunca volta ao navegador. Sem chave, com erro ou perto do limite grátis, o site usa a voz do navegador.
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class UserError extends Error {}

const API = "https://texttospeech.googleapis.com/v1/text:synthesize";
const SECRET = "google_tts_key";
// O Google dá 1 milhão de letras grátis por mês nas vozes Chirp 3 HD e cobra o que passar. O hub para antes.
const LIMIT = 950_000;
const MAX = 1500; // letras por pedido: uma frase, com folga
const SAMPLE = "Bom dia! Hoje chegam catorze quartos. Quer que eu diga quem tem bolo ou ornamentação?";
const VOICES = [
  { id: "pt-BR-Chirp3-HD-Kore", name: "Kore", about: "feminina" },
  { id: "pt-BR-Chirp3-HD-Aoede", name: "Aoede", about: "feminina" },
  { id: "pt-BR-Chirp3-HD-Leda", name: "Leda", about: "feminina" },
  { id: "pt-BR-Chirp3-HD-Sulafat", name: "Sulafat", about: "feminina" },
  { id: "pt-BR-Chirp3-HD-Charon", name: "Charon", about: "masculina" },
  { id: "pt-BR-Chirp3-HD-Puck", name: "Puck", about: "masculina" },
  { id: "pt-BR-Chirp3-HD-Orus", name: "Orus", about: "masculina" },
];
const isVoice = (v: unknown): v is string => VOICES.some((x) => x.id === v);

type Setting = { voice?: string; hint?: string; checked_at?: string };
async function setting(): Promise<Setting> {
  const { data } = await admin.from("settings").select("value").eq("key", "voz").maybeSingle();
  return (data?.value as Setting) ?? {};
}
async function save(value: Setting) {
  const { error } = await admin.from("settings").upsert({ key: "voz", value, updated_at: new Date().toISOString() });
  if (error) throw error;
}
async function secret(): Promise<string | null> {
  const { data, error } = await admin.rpc("secret_get", { p_name: SECRET });
  if (error) throw error;
  return (data as string | null) || null;
}

async function reason(res: Response): Promise<string> {
  const e = (await res.json().catch(() => null))?.error;
  const code = (e?.details ?? []).map((d: { reason?: string }) => d.reason ?? "").join(" ");
  console.error("google tts", res.status, code, e?.message);
  if (/API_KEY_INVALID/.test(code)) return "A chave do Google não é válida.";
  if (/BILLING/.test(code) || /billing/i.test(e?.message ?? "")) return "Falta ativar o faturamento no projeto do Google Cloud.";
  if (/SERVICE_DISABLED/.test(code)) return "Falta ativar a Cloud Text-to-Speech API no projeto do Google Cloud. Se acabou de ativar, espere alguns minutos.";
  if (/API_KEY/.test(code)) return "As restrições desta chave do Google não deixam usar a Cloud Text-to-Speech API.";
  if (res.status === 429) return "O Google recebeu pedidos demais agora. Tente de novo em instantes.";
  return `O Google respondeu com erro (${res.status}).`;
}

async function speak(key: string, voice: string, text: string): Promise<Response> {
  const { data: free, error } = await admin.rpc("voz_use", { p_chars: text.length, p_limit: LIMIT });
  if (error) throw error;
  if (!free) throw new UserError("O limite grátis de voz deste mês acabou.");
  const res = await fetch(API, {
    method: "POST",
    headers: { "X-Goog-Api-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ input: { text }, voice: { languageCode: "pt-BR", name: voice }, audioConfig: { audioEncoding: "MP3" } }),
  });
  if (!res.ok) throw new UserError(await reason(res));
  const { audioContent } = await res.json();
  if (!audioContent) throw new UserError("O Google não devolveu o áudio.");
  return new Response(Uint8Array.from(atob(audioContent), (c) => c.charCodeAt(0)), {
    headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
  });
}
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const { data: profile } = await admin.from("profiles").select("role, active").eq("id", auth.user.id).maybeSingle();
  if (!profile?.active) return json({ error: "Seu acesso está desativado." }, 403);

  const body = await req.json().catch(() => ({}));
  try {
    const cfg = await setting();
    const voice = isVoice(cfg.voice) ? cfg.voice : VOICES[0].id;
    if (body.action === "ligada") return json({ on: Boolean(cfg.hint) });
    if (body.action === "falar") {
      const text = str(body.text, MAX), key = text ? await secret() : null;
      if (!text) throw new UserError("Nada para falar.");
      if (!key) throw new UserError("A voz natural ainda não foi ligada.");
      return await speak(key, voice, text);
    }

    if (profile.role !== "admin") return json({ error: "Apenas administradores mudam a voz." }, 403);
    switch (body.action) {
      case "ver": {
        const month = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }).slice(0, 7);
        const { data } = await admin.from("voz_uso").select("chars").eq("month", month).maybeSingle();
        return json({ voices: VOICES, voice, hint: cfg.hint ?? null, used: data?.chars ?? 0, limit: LIMIT });
      }
      case "salvar": {
        const typed = str(body.key, 300), key = typed || await secret();
        if (!key) throw new UserError("Cole a chave do Google.");
        if (!isVoice(body.voice)) throw new UserError("Escolha uma voz da lista.");
        // Testa a chave falando a amostra com a voz escolhida; só salva se funcionar.
        const res = await speak(key, body.voice, SAMPLE);
        if (typed) {
          const { error } = await admin.rpc("secret_set", { p_name: SECRET, p_value: typed });
          if (error) throw error;
        }
        await save({ voice: body.voice, hint: `…${key.slice(-4)}`, checked_at: new Date().toISOString() });
        return res;
      }
      case "remover":
        await admin.rpc("secret_delete", { p_name: SECRET });
        await save({ voice });
        return json({ ok: true });
    }
    throw new UserError("Ação desconhecida.");
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado na função de voz." }, 500);
  }
});
