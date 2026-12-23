// Função "admin": tudo da tela de Configurações.
// Só administradores ativos usam (exceto a ação "me", que qualquer pessoa logada pode chamar).
// Segredos (chave da Claude, senha do webmail, segredo do Google) vão para o cofre e nunca voltam ao navegador.
import { createClient } from "npm:@supabase/supabase-js@2";
import { ImapFlow } from "npm:imapflow@1";
import { cleanAgents } from "../_shared/access.ts";
import { AIError, cleanBaseURL, type Cred, KEY_NAME, LABEL, listModels, type ModelChoice, pickDefaultModel, type Provider, PROVIDERS } from "../_shared/ai.ts";
import { DriveError, driveToken, folderIdFrom, folderInfo } from "../_shared/drive.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class UserError extends Error {}

const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/spreadsheets", // criar e editar cartas de crédito na planilha
];

async function getSetting(key: string): Promise<Record<string, unknown>> {
  const { data } = await admin.from("settings").select("value").eq("key", key).maybeSingle();
  return (data?.value as Record<string, unknown>) ?? {};
}
async function putSetting(key: string, value: Record<string, unknown>) {
  const { error } = await admin.from("settings").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}
async function setSecret(name: string, value: string) {
  const { error } = await admin.rpc("secret_set", { p_name: name, p_value: value });
  if (error) throw error;
}
async function getSecret(name: string): Promise<string | null> {
  const { data, error } = await admin.rpc("secret_get", { p_name: name });
  if (error) throw error;
  return (data as string | null) ?? null;
}
async function deleteSecret(name: string) {
  await admin.rpc("secret_delete", { p_name: name });
}
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const isProvider = (p: unknown): p is Provider => PROVIDERS.includes(p as Provider);

// Valida a chave listando os modelos; erros da IA viram mensagens para a tela.
async function modelsFor(p: Provider, cred: Cred): Promise<string[]> {
  try { return await listModels(p, cred); }
  catch (e) { if (e instanceof AIError) throw new UserError(e.message); throw e; }
}

async function testImap(cfg: { host: string; port: number; user: string; tls: boolean }, password: string) {
  const client = new ImapFlow({
    host: cfg.host, port: cfg.port, secure: cfg.tls,
    auth: { user: cfg.user, pass: password }, logger: false,
  });
  try {
    await client.connect();
    const status = await client.status("INBOX", { messages: true, unseen: true });
    return { messages: status.messages ?? 0, unseen: status.unseen ?? 0 };
  } catch (e) {
    throw new UserError(`Não consegui entrar no webmail: ${(e as Error).message}`);
  } finally {
    await client.logout().catch(() => {});
  }
}

type Body = Record<string, unknown> & { action?: string };

async function handle(body: Body, me: { id: string; role: string }, origin: string | null) {
  switch (body.action) {
    case "me":
      return { profile: me };

    /* ---------- usuários ---------- */
    case "users.list": {
      const { data: profiles, error } = await admin.from("profiles").select("*").order("created_at");
      if (error) throw error;
      const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
      const last = new Map((list?.users ?? []).map((u) => [u.id, u.last_sign_in_at]));
      return { users: profiles.map((p) => ({ ...p, last_sign_in_at: last.get(p.id) ?? null })) };
    }
    case "users.create": {
      const email = str(body.email, 200).toLowerCase(), password = str(body.password, 200), name = str(body.name, 120);
      const role = body.role === "admin" ? "admin" : "equipe";
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new UserError("Email inválido.");
      if (password.length < 8) throw new UserError("A senha precisa ter pelo menos 8 caracteres.");
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
      if (error) throw new UserError(/already/i.test(error.message) ? "Já existe um usuário com esse email." : error.message);
      const { error: perr } = await admin.from("profiles").update({ role, name: name || null, agents: cleanAgents(body.agents) }).eq("id", data.user.id);
      if (perr) throw perr;
      return { ok: true };
    }
    case "users.update": {
      const id = str(body.id, 64);
      const patch: Record<string, unknown> = {};
      if (body.role === "admin" || body.role === "equipe") patch.role = body.role;
      if (typeof body.active === "boolean") patch.active = body.active;
      if ("agents" in body) patch.agents = cleanAgents(body.agents); // null = todos
      if (typeof body.name === "string") patch.name = str(body.name, 120) || null;
      if (id === me.id && (patch.role === "equipe" || patch.active === false)) {
        throw new UserError("Você não pode tirar o seu próprio acesso de administrador.");
      }
      const { error } = await admin.from("profiles").update(patch).eq("id", id);
      if (error) throw error;
      if (typeof body.active === "boolean") {
        await admin.auth.admin.updateUserById(id, { ban_duration: body.active ? "none" : "876000h" });
      }
      return { ok: true };
    }
    case "users.password": {
      const password = str(body.password, 200);
      if (password.length < 8) throw new UserError("A senha precisa ter pelo menos 8 caracteres.");
      const { error } = await admin.auth.admin.updateUserById(str(body.id, 64), { password });
      if (error) throw new UserError(error.message);
      return { ok: true };
    }

    /* ---------- visão geral ---------- */
    case "settings.get": {
      const [imap, google] = await Promise.all([getSetting("imap"), getSetting("google")]);
      return { imap, google };
    }

    /* ---------- inteligências artificiais ---------- */
    case "ai.get": {
      const ai = await getSetting("ai");
      const envClaude = Boolean(Deno.env.get("ANTHROPIC_API_KEY"));
      return { ai, envClaude, providers: PROVIDERS.map((p) => ({ id: p, label: LABEL[p] })) };
    }
    case "ai.key.save": {
      if (!isProvider(body.provider)) throw new UserError("IA desconhecida.");
      const p = body.provider, key = str(body.key, 400);
      if (key.length < 20) throw new UserError("A chave parece incompleta.");
      let base = "";
      if (p === "anthropic") {
        try { base = cleanBaseURL(str(body.base, 300)); }
        catch (e) { throw new UserError(e instanceof TypeError ? "Endereço da API inválido." : (e as Error).message); }
      }
      const models = await modelsFor(p, { key, baseURL: base || undefined });
      await setSecret(KEY_NAME[p], key);
      const ai = await getSetting("ai") as Record<string, any>;
      ai.base = { ...(ai.base ?? {}), [p]: base };
      if (!base) delete ai.base[p];
      ai.keys = { ...(ai.keys ?? {}), [p]: { hint: `…${key.slice(-4)}`, checked_at: new Date().toISOString() } };
      ai.models = { ...(ai.models ?? {}), [p]: models };
      if (!ai.default) ai.default = { provider: p, model: pickDefaultModel(p, models) };
      await putSetting("ai", ai);
      return { ok: true, models: models.length };
    }
    case "ai.key.test": {
      if (!isProvider(body.provider)) throw new UserError("IA desconhecida.");
      const p = body.provider;
      const key = (await getSecret(KEY_NAME[p])) ?? (p === "anthropic" ? Deno.env.get("ANTHROPIC_API_KEY") ?? null : null);
      if (!key) throw new UserError(`Nenhuma chave da ${LABEL[p]} cadastrada.`);
      const ai = await getSetting("ai") as Record<string, any>;
      const models = await modelsFor(p, { key, baseURL: ai.base?.[p] || undefined });
      ai.models = { ...(ai.models ?? {}), [p]: models };
      if (ai.keys?.[p]) ai.keys[p].checked_at = new Date().toISOString();
      await putSetting("ai", ai);
      return { ok: true, models: models.length };
    }
    case "ai.key.remove": {
      if (!isProvider(body.provider)) throw new UserError("IA desconhecida.");
      await deleteSecret(KEY_NAME[body.provider]);
      const ai = await getSetting("ai") as Record<string, any>;
      if (ai.keys) delete ai.keys[body.provider];
      if (ai.models) delete ai.models[body.provider];
      if (ai.base) delete ai.base[body.provider];
      if (ai.default?.provider === body.provider) delete ai.default;
      for (const k of Object.keys(ai.agents ?? {})) if (ai.agents[k]?.provider === body.provider) delete ai.agents[k];
      await putSetting("ai", ai);
      return { ok: true };
    }
    case "ai.assign": {
      const clean = (c: unknown): ModelChoice | undefined => {
        const x = c as ModelChoice | null;
        return x && isProvider(x.provider) && typeof x.model === "string" && x.model ? { provider: x.provider, model: str(x.model, 120) } : undefined;
      };
      const ai = await getSetting("ai") as Record<string, any>;
      ai.default = clean(body.default);
      const agents: Record<string, ModelChoice> = {};
      for (const [k, v] of Object.entries((body.agents ?? {}) as Record<string, unknown>)) {
        const c = clean(v); if (c && /^[a-z]+$/.test(k)) agents[k] = c;
      }
      ai.agents = agents;
      await putSetting("ai", ai);
      return { ok: true };
    }

    /* ---------- webmail (IMAP) ---------- */
    case "imap.save": {
      const cfg = {
        host: str(body.host, 200), port: Number(body.port) || 993,
        user: str(body.user, 200), tls: body.tls !== false,
      };
      if (!cfg.host || !cfg.user) throw new UserError("Preencha o servidor e o usuário do webmail.");
      const password = str(body.password, 300) || (await getSecret("imap_password"));
      if (!password) throw new UserError("Informe a senha do webmail.");
      const info = await testImap(cfg, password);
      await setSecret("imap_password", password);
      await putSetting("imap", { ...cfg, ok: true, checked_at: new Date().toISOString(), ...info });
      return { ok: true, ...info };
    }
    case "imap.test": {
      const cfg = await getSetting("imap") as { host: string; port: number; user: string; tls: boolean };
      const password = await getSecret("imap_password");
      if (!cfg.host || !password) throw new UserError("O webmail ainda não foi configurado.");
      const info = await testImap(cfg, password);
      await putSetting("imap", { ...cfg, ok: true, checked_at: new Date().toISOString(), ...info });
      return { ok: true, ...info };
    }
    case "imap.remove": {
      await deleteSecret("imap_password");
      await putSetting("imap", {});
      return { ok: true };
    }

    /* ---------- conta Google (Drive) ---------- */
    case "google.save": {
      const clientId = str(body.client_id, 300), clientSecret = str(body.client_secret, 300);
      if (!clientId.endsWith(".apps.googleusercontent.com")) throw new UserError("O Client ID do Google termina com .apps.googleusercontent.com.");
      const current = await getSetting("google");
      if (clientSecret) await setSecret("google_client_secret", clientSecret);
      else if (!(await getSecret("google_client_secret"))) throw new UserError("Informe o Client Secret.");
      await putSetting("google", { ...current, client_id: clientId });
      return { ok: true };
    }
    case "google.connect": {
      const g = await getSetting("google");
      if (!g.client_id) throw new UserError("Cadastre primeiro o Client ID e o Client Secret.");
      const nonce = crypto.randomUUID();
      const returnTo = origin && /^https?:\/\//.test(origin) ? origin : "";
      await putSetting("google_oauth_state", { nonce, return_to: returnTo, by: me.id, at: Date.now() });
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: String(g.client_id),
        redirect_uri: `${SUPABASE_URL}/functions/v1/google-callback`,
        response_type: "code",
        access_type: "offline",
        prompt: "consent",
        scope: GOOGLE_SCOPES.join(" "),
        state: nonce,
      }).toString();
      return { url: url.toString() };
    }
    case "google.folder": {
      const g = await getSetting("google");
      const raw = str(body.folder, 400);
      if (!raw) {
        delete g.folder_id; delete g.folder_name;
        await putSetting("google", g);
        return { ok: true, name: null };
      }
      const id = folderIdFrom(raw);
      if (!id) throw new UserError("Cole o link da pasta do Drive (drive.google.com/drive/folders/...) ou o ID dela.");
      try {
        const info = await folderInfo(await driveToken(admin), id);
        await putSetting("google", { ...g, folder_id: info.id, folder_name: info.name });
        return { ok: true, name: info.name };
      } catch (e) { if (e instanceof DriveError) throw new UserError(e.message); throw e; }
    }
    case "google.disconnect": {
      await deleteSecret("google_refresh_token");
      const g = await getSetting("google");
      await putSetting("google", { client_id: g.client_id });
      return { ok: true };
    }
  }
  throw new UserError("Ação desconhecida.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "Faça login." }, 401);
  const { data: profile } = await admin.from("profiles").select("id, email, name, role, active, agents").eq("id", auth.user.id).maybeSingle();
  if (!profile?.active) return json({ error: "Seu acesso está desativado." }, 403);

  const body = (await req.json().catch(() => ({}))) as Body;
  if (body.action !== "me" && profile.role !== "admin") return json({ error: "Apenas administradores podem mexer nas configurações." }, 403);

  try {
    return json(await handle(body, profile, req.headers.get("Origin")));
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Erro inesperado no servidor." }, 500);
  }
});
