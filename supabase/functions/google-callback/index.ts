// Função "google-callback": o Google volta para cá depois que o administrador autoriza a conta.
// Troca o código por um token de longa duração e guarda no cofre. Publicada sem exigir login (verify_jwt = false),
// porque quem chama é o navegador vindo do Google; a segurança vem do "state" gerado pela função admin.
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const STATE_TTL_MS = 15 * 60 * 1000;

function page(msg: string, returnTo: string, ok: boolean) {
  const target = returnTo ? `${returnTo}/#configuracoes` : "";
  const html = `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Santa Mind</title><body style="font:16px system-ui;background:#00142F;color:#fff;display:grid;place-items:center;height:100vh;margin:0">
<div style="max-width:420px;text-align:center"><h2 style="color:${ok ? "#BEE123" : "#F08416"}">${ok ? "Conta Google conectada" : "Não foi possível conectar"}</h2>
<p>${msg.replace(/[<>&]/g, "")}</p>${target ? `<p><a style="color:#BEE123" href="${target}">Voltar para a Santa Mind</a></p>
<script>setTimeout(()=>location.href=${JSON.stringify(target)},${ok ? 1500 : 6000})</script>` : ""}</div></body>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  const { data: st } = await admin.from("settings").select("value").eq("key", "google_oauth_state").maybeSingle();
  const saved = (st?.value ?? {}) as { nonce?: string; return_to?: string; at?: number };
  const returnTo = saved.return_to ?? "";
  if (url.searchParams.get("error")) return page("A autorização foi cancelada no Google.", returnTo, false);
  if (!code || !state || state !== saved.nonce || Date.now() - (saved.at ?? 0) > STATE_TTL_MS) {
    return page("O pedido expirou ou não confere. Tente conectar de novo pela tela de Configurações.", returnTo, false);
  }
  await admin.from("settings").delete().eq("key", "google_oauth_state");

  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const google = (g?.value ?? {}) as { client_id?: string; folder_id?: string; folder_name?: string };
  const { data: secret } = await admin.rpc("secret_get", { p_name: "google_client_secret" });
  if (!google.client_id || !secret) return page("Client ID ou Client Secret não cadastrados.", returnTo, false);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: google.client_id, client_secret: String(secret),
      redirect_uri: `${SUPABASE_URL}/functions/v1/google-callback`, grant_type: "authorization_code",
    }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.refresh_token) {
    console.error("google token error", res.status, tok.error);
    return page(`O Google recusou a troca do código (${tok.error ?? res.status}).`, returnTo, false);
  }
  await admin.rpc("secret_set", { p_name: "google_refresh_token", p_value: tok.refresh_token });

  let email = "";
  const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${tok.access_token}` } });
  if (info.ok) email = (await info.json()).email ?? "";

  await admin.from("settings").upsert({
    key: "google",
    value: { client_id: google.client_id, folder_id: google.folder_id, folder_name: google.folder_name, connected_email: email, connected_at: new Date().toISOString(), scopes: tok.scope ?? "" },
    updated_at: new Date().toISOString(),
  });
  return page(email ? `Conectada como ${email}.` : "Conta conectada.", returnTo, true);
});
