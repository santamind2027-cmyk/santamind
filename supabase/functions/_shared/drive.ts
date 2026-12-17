// Leitura do Google Drive do hotel (somente leitura), usada pelo agente Docs.
// O token fica no cofre; aqui ele vira um token de acesso curto a cada pedido.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const DRIVE = "https://www.googleapis.com/drive/v3";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const FOLDER = "application/vnd.google-apps.folder";
const MAX_FILE_CHARS = 5000;
const MAX_TOTAL_CHARS = 12000;

export class DriveError extends Error {}

export type DriveFile = { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string };

export async function driveToken(admin: SupabaseClient): Promise<string> {
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const google = (g?.value ?? {}) as { client_id?: string; scopes?: string };
  const [{ data: secret }, { data: refresh }] = await Promise.all([
    admin.rpc("secret_get", { p_name: "google_client_secret" }),
    admin.rpc("secret_get", { p_name: "google_refresh_token" }),
  ]);
  if (!google.client_id || !secret || !refresh) throw new DriveError("A conta Google ainda não foi conectada em Configurações.");
  if (google.scopes && !google.scopes.includes("drive")) {
    throw new DriveError("A conta Google foi conectada sem permissão para o Drive. Em Configurações > Conta Google, clique em Conectar de novo e marque a opção do Google Drive.");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: google.client_id, client_secret: String(secret), refresh_token: String(refresh), grant_type: "refresh_token" }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.access_token) {
    throw new DriveError(tok.error === "invalid_grant"
      ? "A autorização do Google expirou ou foi revogada. Conecte a conta Google de novo em Configurações."
      : `O Google recusou o acesso (${tok.error ?? res.status}).`);
  }
  return tok.access_token;
}

export async function api(token: string, path: string, params: Record<string, string> = {}) {
  const url = new URL(`${DRIVE}${path}`);
  url.search = new URLSearchParams({ supportsAllDrives: "true", ...params }).toString();
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    const reason = body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? "";
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(JSON.stringify(body))) {
      throw new DriveError("A Google Drive API não está ativada no projeto do Google Cloud. Ative em console.cloud.google.com > APIs e serviços > Biblioteca > Google Drive API.");
    }
    if (/insufficient/i.test(reason) || /insufficient/i.test(JSON.stringify(body))) {
      throw new DriveError("A conta Google foi conectada sem permissão para o Drive. Conecte de novo em Configurações e marque a opção do Google Drive.");
    }
    throw new DriveError(`O Drive recusou o acesso (${reason || 403}).`);
  }
  if (res.status === 404) throw new DriveError("Pasta ou arquivo não encontrado no Drive (ou a conta conectada não tem acesso).");
  if (!res.ok) throw new DriveError(`O Drive respondeu com erro ${res.status}.`);
  return res;
}

const FIELDS = "files(id,name,mimeType,modifiedTime,webViewLink)";
const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

// Aceita o link da pasta ou só o ID.
export function folderIdFrom(v: string): string {
  const t = v.trim();
  const m = t.match(/folders\/([A-Za-z0-9_-]{10,})/) ?? t.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{10,}$/.test(t)) return t;
  return "";
}

export async function folderInfo(token: string, id: string): Promise<{ id: string; name: string }> {
  const res = await api(token, `/files/${encodeURIComponent(id)}`, { fields: "id,name,mimeType" });
  const f = await res.json();
  if (f.mimeType !== FOLDER) throw new DriveError("Esse link não é de uma pasta do Drive.");
  return { id: f.id, name: f.name };
}

// A pasta escolhida e as subpastas dela (até um limite, para a busca não ficar lenta).
export async function folderTree(token: string, root: string, max = 40): Promise<string[]> {
  const all = [root];
  for (let i = 0; i < all.length && all.length < max; i++) {
    const res = await api(token, "/files", {
      q: `'${q(all[i])}' in parents and mimeType = '${FOLDER}' and trashed = false`,
      fields: "files(id)", pageSize: "100", includeItemsFromAllDrives: "true", corpora: "allDrives",
    });
    for (const f of (await res.json()).files ?? []) if (all.length < max) all.push(f.id);
  }
  return all;
}

const STOP = new Set(("para pelo pela pelos pelas como qual quais quem onde quando sobre entre nosso nossa nossos nossas " +
  "esse essa esses essas este esta estes estas isso isto aquele aquela favor preciso quero queria gostaria pode poderia " +
  "voce você vocês tem temos ter ser está estão acesse acessar acesso abra abrir veja ver mostre mostrar liste listar " +
  "arquivo arquivos documento documentos pasta pastas drive google hotel santa barbara bárbara agora tudo todos todas " +
  "mais menos muito muita algum alguma meu minha seu sua uma umas uns com sem dos das nos nas aos que").split(" "));

function keywords(text: string): string[] {
  const words = text.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w) && !STOP.has(w.normalize("NFD").replace(/\p{M}/gu, ""))))].slice(0, 6);
}

async function readText(token: string, f: DriveFile): Promise<string | null> {
  const exportAs: Record<string, string> = {
    "application/vnd.google-apps.document": "text/plain",
    "application/vnd.google-apps.spreadsheet": "text/csv",
    "application/vnd.google-apps.presentation": "text/plain",
  };
  let res: Response;
  if (exportAs[f.mimeType]) res = await api(token, `/files/${f.id}/export`, { mimeType: exportAs[f.mimeType] });
  else if (/^text\/|json|csv|xml/.test(f.mimeType)) res = await api(token, `/files/${f.id}`, { alt: "media" });
  else return null;
  return (await res.text()).replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

// Monta o trecho de contexto que vai para o agente: lista de arquivos achados e o conteúdo dos principais.
export async function driveContext(admin: SupabaseClient, message: string): Promise<string> {
  const token = await driveToken(admin);
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const folder = (g?.value as { folder_id?: string; folder_name?: string } | undefined) ?? {};

  const scope: string[] = ["trashed = false", `mimeType != '${FOLDER}'`];
  if (folder.folder_id) {
    const tree = await folderTree(token, folder.folder_id);
    scope.push(`(${tree.map((id) => `'${q(id)}' in parents`).join(" or ")})`);
  }
  const base = { fields: FIELDS, includeItemsFromAllDrives: "true", corpora: "allDrives", pageSize: "10" };

  const words = keywords(message);
  let files: DriveFile[] = [];
  if (words.length) {
    const match = words.map((w) => `name contains '${q(w)}' or fullText contains '${q(w)}'`).join(" or ");
    const res = await api(token, "/files", { ...base, q: `${scope.join(" and ")} and (${match})` });
    files = (await res.json()).files ?? [];
  }
  const searched = files.length > 0;
  if (!searched) {
    const res = await api(token, "/files", { ...base, q: scope.join(" and "), orderBy: "modifiedTime desc" });
    files = (await res.json()).files ?? [];
  }

  const where = folder.folder_id ? `na pasta "${folder.folder_name ?? folder.folder_id}" do Google Drive (e subpastas)` : "no Google Drive conectado";
  if (!files.length) return `Busca ${where}: nenhum arquivo encontrado.`;

  const lines = files.map((f, i) => `${i + 1}. ${f.name} (${f.mimeType.replace("application/vnd.google-apps.", "Google ")}, alterado em ${f.modifiedTime?.slice(0, 10) ?? "?"}) ${f.webViewLink ?? ""}`);
  let out = `${searched ? `Arquivos encontrados ${where} para as palavras: ${words.join(", ")}` : `Nenhum arquivo bateu com o pedido; estes são os mais recentes ${where}`}:\n${lines.join("\n")}`;

  let total = 0;
  for (const f of files.slice(0, 3)) {
    if (total >= MAX_TOTAL_CHARS) break;
    try {
      const text = await readText(token, f);
      if (text === null) { out += `\n\n--- ${f.name}: conteúdo não lido (formato ${f.mimeType}; só Google Docs, Planilhas, Apresentações e arquivos de texto são lidos por enquanto).`; continue; }
      const cut = text.slice(0, Math.min(MAX_FILE_CHARS, MAX_TOTAL_CHARS - total));
      total += cut.length;
      out += `\n\n--- Conteúdo de "${f.name}"${cut.length < text.length ? " (trecho inicial)" : ""}:\n${cut}`;
    } catch (e) {
      out += `\n\n--- ${f.name}: não consegui ler (${(e as Error).message}).`;
    }
  }
  return out;
}

/* ---------- navegação direta (aba Drive do hub, sem IA) ---------- */
type Item = { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string; iconLink?: string; size?: string };
const ITEM_FIELDS = "nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,iconLink,size)";

async function rootOf(admin: SupabaseClient, token: string): Promise<{ id: string; name: string; limited: boolean }> {
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const v = (g?.value ?? {}) as { folder_id?: string; folder_name?: string };
  if (v.folder_id) return { id: v.folder_id, name: v.folder_name ?? "Pasta do hotel", limited: true };
  const r = await (await api(token, "/files/root", { fields: "id" })).json();
  return { id: r.id, name: "Meu Drive", limited: false };
}

const SHARED = { id: "shared", name: "Compartilhados comigo" };

// Caminho da pasta até a raiz permitida; recusa pastas fora dela.
// Sem pasta limitada, uma pasta que não fica no Meu Drive é tratada como "Compartilhados comigo".
async function pathTo(token: string, root: { id: string; name: string; limited: boolean }, id: string) {
  const path: { id: string; name: string }[] = [];
  let cur = id;
  for (let i = 0; i < 20; i++) {
    if (cur === root.id) return [{ id: root.id, name: root.name }, ...path.reverse()];
    let f;
    try { f = await (await api(token, `/files/${encodeURIComponent(cur)}`, { fields: "id,name,mimeType,parents" })).json(); }
    catch (e) { if (path.length && !root.limited) break; throw e; } // pasta-mãe de um compartilhamento, sem acesso
    if (f.mimeType !== FOLDER) throw new DriveError("Isso não é uma pasta.");
    path.push({ id: f.id, name: f.name });
    if (!f.parents?.length) break;
    cur = f.parents[0];
  }
  if (!root.limited) return [SHARED, ...path.reverse()];
  throw new DriveError("Essa pasta fica fora da pasta liberada para o hub.");
}

export async function browse(admin: SupabaseClient, folderId?: string, pageToken?: string) {
  const token = await driveToken(admin);
  const root = await rootOf(admin, token);
  const id = folderId || root.id;
  const roots = root.limited ? [] : [{ id: root.id, name: root.name }, SHARED];
  const shared = !root.limited && id === SHARED.id;
  const path = shared ? [SHARED] : await pathTo(token, root, id);
  const params: Record<string, string> = shared
    ? { q: "sharedWithMe = true and trashed = false", fields: ITEM_FIELDS, pageSize: "200", orderBy: "sharedWithMeTime desc" }
    : {
      q: `'${q(id)}' in parents and trashed = false`, fields: ITEM_FIELDS, pageSize: "200",
      orderBy: "folder,name_natural", includeItemsFromAllDrives: "true", corpora: "allDrives",
    };
  if (pageToken) params.pageToken = pageToken;
  const data = await (await api(token, "/files", params)).json();
  const items: Item[] = data.files ?? [];
  return { path, roots, items, next: data.nextPageToken ?? null };
}

export async function search(admin: SupabaseClient, text: string) {
  const token = await driveToken(admin);
  const root = await rootOf(admin, token);
  const t = q(text.trim().slice(0, 100));
  if (!t) return { items: [] };
  const parts = [`trashed = false`, `(name contains '${t}' or fullText contains '${t}')`];
  if (root.limited) {
    const tree = await folderTree(token, root.id, 60);
    parts.push(`(${tree.map((x) => `'${q(x)}' in parents`).join(" or ")})`);
  }
  const data = await (await api(token, "/files", {
    q: parts.join(" and "), fields: ITEM_FIELDS, pageSize: "50", includeItemsFromAllDrives: "true", corpora: "allDrives",
  })).json();
  return { items: (data.files ?? []) as Item[] };
}
