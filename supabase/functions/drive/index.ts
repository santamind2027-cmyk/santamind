// Função "drive": navegação e busca no Google Drive do hotel, direto pela API do Google.
// Não chama nenhuma IA, então não gasta crédito. Cada parte exige um agente liberado para a pessoa.
// Só lê, menos em "cartas.salvar", "cartas.marcar" e "cartas.reativar", que gravam na planilha de cartas de crédito.
import { createClient } from "npm:@supabase/supabase-js@2";
import { canUse, NOT_ALLOWED } from "../_shared/access.ts";
import { CARD_FIELDS, type CardForm, type Mark } from "../_shared/gestao.ts";
import { browse, type CardTarget, DriveError, estadaLookup, gestaoLookup, type GestaoKind, gestaoRooming, restoreCard, roomingLookup, roomingPeriod, saveCard, search } from "../_shared/drive.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const form = (v: unknown): CardForm => {
  const o = (v ?? {}) as Record<string, unknown>;
  return Object.fromEntries(CARD_FIELDS.map((k) => [k, str(o[k], k === "obs" ? 1000 : 200).replace(/\s+/g, " ")])) as CardForm;
};
const target = (v: unknown): CardTarget | null => {
  const o = v as Record<string, unknown> | null | undefined;
  return o ? { aba: String(o.aba ?? ""), linha: Number(o.linha), antes: form(o.antes) } : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const { data: profile } = await admin.from("profiles").select("active, role, agents").eq("id", auth.user.id).maybeSingle();
  if (profile && !profile.active) return json({ error: "Seu acesso está desativado." }, 403);

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action ?? "");
  // Qual agente dá acesso a cada parte: consulta do rooming list, conferência, planilhas ou o Drive em si.
  const need = action === "rooming" ? ["dayuse", "reservas", "docs", "estada"] : action === "rooming.period" ? ["reservas"] : action === "estada" ? ["estada"]
    : action === "gestao" || action.startsWith("cartas.") ? ["gestao"] : ["docs"];
  if (!canUse(profile, ...need)) return json({ error: NOT_ALLOWED }, 403);
  try {
    if (body.action === "rooming") {
      return json(await roomingLookup(admin, { date: str(body.date, 10), month: Number(body.month) || undefined, year: Number(body.year) || undefined, q: str(body.q, 100) }));
    }
    if (body.action === "rooming.period") return json(await roomingPeriod(admin, str(body.from, 10), str(body.to, 10)));
    if (body.action === "estada") return json(await estadaLookup(admin, str(body.from, 10), str(body.to, 10)));
    if (body.action === "gestao") {
      const kind = str(body.kind, 20), y = Number(body.year), m = Number(body.month), months = Number(body.months) || 1;
      if (!["cartas", "remarcacoes", "estornos"].includes(kind)) return json({ error: "Função inválida." }, 400);
      if (!body.month || kind === "cartas") return json(await gestaoLookup(admin, kind as GestaoKind));
      if (!(y >= 2020 && y <= 2100 && m >= 1 && m <= 12 && months >= 1 && months <= 3)) return json({ error: "Escolha um mês válido." }, 400);
      return json(await gestaoRooming(admin, kind as GestaoKind, y, m, months));
    }
    if (body.action === "cartas.salvar" || body.action === "cartas.marcar") {
      if (!profile?.active) return json({ error: "Seu acesso está desativado." }, 403);
      const alvo = target(body.alvo);
      if (body.action === "cartas.salvar") return json(await saveCard(admin, alvo, { form: form(body.carta) }, auth.user.id));
      const mark = str(body.marca, 20);
      if (!alvo || !["utilizada", "cancelada", "reativar"].includes(mark)) return json({ error: "Pedido inválido." }, 400);
      return json(await saveCard(admin, alvo, { mark: mark as Mark, why: str(body.motivo, 300).replace(/\s+/g, " ") }, auth.user.id));
    }
    if (body.action === "cartas.reativar") {
      if (!profile?.active) return json({ error: "Seu acesso está desativado." }, 403);
      return json(await restoreCard(admin, Number(body.id) || 0));
    }
    if (body.action === "search") return json(await search(admin, str(body.q, 100)));
    return json(await browse(admin, str(body.folder, 100) || undefined, str(body.page, 500) || undefined));
  } catch (e) {
    if (e instanceof DriveError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado ao consultar o Drive." }, 500);
  }
});
