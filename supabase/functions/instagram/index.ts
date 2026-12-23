// Função "instagram": posts e comentários da conta do hotel pela API oficial da Meta (Instagram API com login do Instagram).
// Sem IA. Lê posts e comentários e publica respostas escritas pela equipe (o agente não responde sozinho). O token fica no cofre; só administradores conectam ou trocam a conta.
// Tokens de longa duração valem 60 dias: a função renova sozinha quando o token tem mais de 7 dias.
import { createClient } from "npm:@supabase/supabase-js@2";
import { canUse, NOT_ALLOWED } from "../_shared/access.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
class UserError extends Error {}

const GRAPH = "https://graph.instagram.com/v23.0";
const KEY = "instagram", SECRET = "instagram_token";
const DAY = 86400000;
type Cfg = { user_id?: string; username?: string; name?: string; picture?: string; saved_at?: number; refreshed_at?: number };

async function getCfg(): Promise<Cfg> {
  const { data } = await admin.from("settings").select("value").eq("key", KEY).maybeSingle();
  return (data?.value as Cfg) ?? {};
}
async function putCfg(v: Cfg) {
  const { error } = await admin.from("settings").upsert({ key: KEY, value: v, updated_at: new Date().toISOString() });
  if (error) throw error;
}
async function getToken(): Promise<string | null> {
  const { data } = await admin.rpc("secret_get", { p_name: SECRET });
  return (data as string | null) ?? null;
}
async function setToken(t: string) {
  const { error } = await admin.rpc("secret_set", { p_name: SECRET, p_value: t });
  if (error) throw error;
}

// Chamada à API da Meta; os erros viram mensagens em português.
async function ig(path: string, token: string, params: Record<string, string> = {}, base = GRAPH) {
  const u = new URL(`${base}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("access_token", token);
  const r = await fetch(u);
  const b = await r.json().catch(() => ({}));
  if (!r.ok || b.error) {
    const e = b.error ?? {};
    if (e.code === 190) throw new UserError("O token do Instagram expirou ou é inválido. Um administrador precisa gerar outro token e conectar de novo.");
    if (e.code === 10 || e.code === 200) throw new UserError("O token não tem permissão para ler os comentários. Gere o token com a permissão instagram_business_manage_comments.");
    if (e.code === 4 || e.code === 17 || e.code === 32) throw new UserError("O Instagram pediu para esperar um pouco (limite de consultas). Tente de novo em alguns minutos.");
    throw new UserError(`O Instagram recusou a consulta: ${e.message ?? r.statusText}`);
  }
  return b;
}

const profile = (t: string) => ig("me", t, { fields: "user_id,username,name,profile_picture_url,followers_count,media_count" });

// Renova o token de 60 dias quando ele já tem mais de 7 dias (a Meta só renova tokens com 24 h ou mais).
async function token(cfg: Cfg): Promise<string> {
  const t = await getToken();
  if (!t) throw new UserError("O Instagram do hotel ainda não foi conectado. Um administrador conecta nesta tela.");
  const last = cfg.refreshed_at ?? cfg.saved_at ?? 0;
  if (Date.now() - last > 7 * DAY) {
    try {
      const r = await ig("refresh_access_token", t, { grant_type: "ig_refresh_token" }, "https://graph.instagram.com");
      if (r.access_token) { await setToken(r.access_token); await putCfg({ ...cfg, refreshed_at: Date.now() }); return r.access_token; }
    } catch (e) { console.error("refresh", e); }
  }
  return t;
}

const MEDIA = "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count";
const COMMENT = "id,text,timestamp,username,like_count,replies{id,text,timestamp,username,like_count}";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(jwt);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const { data: me } = await admin.from("profiles").select("role, active, agents").eq("id", auth.user.id).maybeSingle();
  if (me && !me.active) return json({ error: "Seu acesso está desativado." }, 403);
  if (!canUse(me, "social")) return json({ error: NOT_ALLOWED }, 403);
  const isAdmin = me?.role === "admin";

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const cfg = await getCfg();
    switch (body.action) {
      case "status":
        return json({ connected: !!cfg.username, username: cfg.username ?? null, name: cfg.name ?? null, picture: cfg.picture ?? null, isAdmin,
          expires: cfg.username ? (cfg.refreshed_at ?? cfg.saved_at ?? 0) + 60 * DAY : null });
      case "connect": {
        if (!isAdmin) throw new UserError("Só administradores conectam o Instagram.");
        const t = str(body.token, 1000).replace(/\s+/g, "");
        if (t.length < 20) throw new UserError("Cole o token de acesso do Instagram.");
        let tok = t;
        const p = await profile(tok);
        // Se for um token curto (1 hora), não dá para trocar sem o segredo do app; avisamos na tela pelo prazo.
        try {
          const r = await ig("refresh_access_token", tok, { grant_type: "ig_refresh_token" }, "https://graph.instagram.com");
          if (r.access_token) tok = r.access_token;
        } catch { /* token com menos de 24 h: renova depois, sozinho */ }
        await setToken(tok);
        const v: Cfg = { user_id: String(p.user_id ?? p.id ?? ""), username: p.username, name: p.name, picture: p.profile_picture_url, saved_at: Date.now(), refreshed_at: Date.now() };
        await putCfg(v);
        return json({ ok: true, username: p.username, followers: p.followers_count ?? null, posts: p.media_count ?? null });
      }
      case "disconnect": {
        if (!isAdmin) throw new UserError("Só administradores desconectam o Instagram.");
        await admin.rpc("secret_delete", { p_name: SECRET });
        await admin.from("settings").delete().eq("key", KEY);
        return json({ ok: true });
      }
      case "media": {
        const t = await token(cfg);
        const params: Record<string, string> = { fields: MEDIA, limit: "12" };
        const after = str(body.after, 300);
        if (after) params.after = after;
        const [r, p] = await Promise.all([ig("me/media", t, params), after ? Promise.resolve(null) : profile(t).catch(() => null)]);
        return json({
          items: r.data ?? [],
          after: r.paging?.next ? r.paging?.cursors?.after ?? null : null,
          profile: p ? { username: p.username, followers: p.followers_count ?? null, posts: p.media_count ?? null } : null,
        });
      }
      case "comments": {
        const id = str(body.id, 60);
        if (!/^\d+$/.test(id)) throw new UserError("Post inválido.");
        const t = await token(cfg);
        const params: Record<string, string> = { fields: COMMENT, limit: "50" };
        const after = str(body.after, 300);
        if (after) params.after = after;
        const r = await ig(`${id}/comments`, t, params);
        return json({ items: r.data ?? [], after: r.paging?.next ? r.paging?.cursors?.after ?? null : null });
      }
      case "reply": {
        // Resposta escrita por uma pessoa da equipe, publicada pela conta do hotel.
        const id = str(body.id, 60), text = str(body.text, 2200);
        if (!/^\d+$/.test(id)) throw new UserError("Comentário inválido.");
        if (!text) throw new UserError("Escreva a resposta.");
        const t = await token(cfg);
        const u = new URL(`${GRAPH}/${id}/replies`);
        const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ message: text, access_token: t }) });
        const b = await r.json().catch(() => ({}));
        if (!r.ok || b.error) {
          const e = b.error ?? {};
          if (e.code === 190) throw new UserError("O token do Instagram expirou. Um administrador precisa conectar de novo.");
          if (e.code === 10 || e.code === 200) throw new UserError("O token não tem permissão para responder. Gere o token com a permissão instagram_business_manage_comments.");
          throw new UserError(`O Instagram não aceitou a resposta: ${e.message ?? r.statusText}`);
        }
        console.log("instagram reply", { by: auth.user.id, comment: id, reply: b.id });
        return json({ ok: true, id: b.id, username: cfg.username ?? "", text, timestamp: new Date().toISOString() });
      }
      default:
        return json({ error: "Ação desconhecida." }, 400);
    }
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado ao consultar o Instagram." }, 500);
  }
});
