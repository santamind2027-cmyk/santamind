// Função "motor": disponibilidade e tarifas do motor de reservas do hotel, sem IA.
// Só consulta. Pode usar quem tem o agente Reservas liberado.
import { createClient } from "npm:@supabase/supabase-js@2";
import { canUse, NOT_ALLOWED } from "../_shared/access.ts";
import { availability, MotorError, readStay } from "../_shared/motor.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const { data: profile } = await admin.from("profiles").select("role, active, agents").eq("id", auth.user.id).maybeSingle();
  if (!profile?.active) return json({ error: "Seu acesso está desativado." }, 403);
  if (!canUse(profile, "reservas")) return json({ error: NOT_ALLOWED }, 403);

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  try {
    return json(await availability(readStay(body ?? {})));
  } catch (e) {
    if (e instanceof MotorError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado ao consultar o motor de reservas." }, 500);
  }
});
