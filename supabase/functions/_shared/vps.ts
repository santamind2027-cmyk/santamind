// Claude da VPS: os pedidos de IA do dono da VPS são respondidos pelo Claude instalado nela (vps/ponte.py).
// É o plano pessoal dele: nenhum outro usuário pode passar por aqui. Os outros seguem com a chave de API.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { AIError, type Msg } from "./ai.ts";

const ONLINE_MS = 60_000; // a ponte aparece no banco a cada 10 segundos, mais ou menos
const WAIT_MS = 120_000, STEP_MS = 1000;

export const VPS_OFF = "O Claude da sua VPS está desligado e não há chave de IA cadastrada. Ligue a ponte na VPS ou cadastre uma chave em Configurações.";

// mine: a pessoa é a dona da VPS. online: além disso, a ponte está ligada agora.
export async function vpsFor(admin: SupabaseClient, userId: string): Promise<{ mine: boolean; online: boolean }> {
  const { data } = await admin.from("vps_config").select("dono, visto").eq("dono", userId).maybeSingle();
  const mine = data?.dono === userId;
  return { mine, online: mine && !!data.visto && Date.now() - new Date(data.visto).getTime() < ONLINE_MS };
}

// O Claude da VPS recebe um texto só, então a conversa anterior vai junto da mensagem.
export function transcript(messages: Msg[]): string {
  const last = messages[messages.length - 1]?.content ?? "";
  if (messages.length < 2) return last;
  const past = messages.slice(0, -1).map((m) => `[${m.role === "user" ? "Pessoa" : "Você"}]\n${m.content}`).join("\n\n");
  return `Conversa até aqui:\n\n${past}\n\n---\nResponda só a esta mensagem da pessoa:\n\n${last}`;
}

// onWait roda enquanto espera, para quem precisa manter a conexão do navegador viva.
export async function vpsAsk(admin: SupabaseClient, userId: string, system: string, messages: Msg[], onWait?: () => void): Promise<string> {
  if (!(await vpsFor(admin, userId)).mine) throw new AIError("anthropic", "O Claude da VPS é só do dono dela.", 403);
  const { data: row, error } = await admin.from("vps_pedidos")
    .insert({ dono: userId, sistema: system, mensagem: transcript(messages) }).select("id").single();
  if (error) throw error;
  try {
    for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
      await new Promise((r) => setTimeout(r, STEP_MS));
      onWait?.();
      const { data } = await admin.from("vps_pedidos").select("estado, resposta").eq("id", row.id).maybeSingle();
      if (data?.estado === "pronto") return data.resposta ?? "";
      if (data?.estado === "erro") throw new AIError("anthropic", `Claude da VPS: ${data.resposta || "não consegui responder."}`);
    }
    throw new AIError("anthropic", "O Claude da VPS não respondeu a tempo. Tente de novo ou confira se a ponte está ligada.");
  } finally {
    await admin.from("vps_pedidos").delete().eq("id", row.id); // tem dados do hotel: não fica guardado
  }
}
