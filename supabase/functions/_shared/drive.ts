// Leitura do Google Drive do hotel (somente leitura), usada pelo agente Docs.
// O token fica no cofre; aqui ele vira um token de acesso curto a cada pedido.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as XLSX from "npm:xlsx@0.18.5";
import { type Card, cardFor, cardsText, isRebooked, isRefund, monthsFrom, parseCards, parseTable } from "./gestao.ts";
import { answerRooming, datedRooms, parseRooming, queryRooming } from "./rooming.ts";

const DRIVE = "https://www.googleapis.com/drive/v3";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const FOLDER = "application/vnd.google-apps.folder";
const MAX_FILE_CHARS = 6000;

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
  "mais menos muito muita algum alguma meu minha seu sua uma umas uns com sem dos das nos nas aos que " +
  "consulte consultar quantos quantas quanto chegam chega chegando saem sai hoje amanhã amanha ontem dia dias").split(" "));

const strip = (w: string) => w.normalize("NFD").replace(/\p{M}/gu, "");

function keywords(text: string): string[] {
  const words = text.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w) && !STOP.has(strip(w)) && !MONTHS.includes(strip(w).toUpperCase())))].slice(0, 6);
}

/* ---------- datas: "hoje", "amanhã", "18/12", nomes de meses ---------- */
const MONTHS = ["JANEIRO", "FEVEREIRO", "MARCO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];
type Day = { d: number; m: number; y: number };

// Data de hoje no horário de Brasília.
export function todaySP(now = new Date()): Day {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now).split("-").map(Number);
  return { d, m, y };
}
const addDays = (t: Day, n: number): Day => {
  const x = new Date(Date.UTC(t.y, t.m - 1, t.d + n));
  return { d: x.getUTCDate(), m: x.getUTCMonth() + 1, y: x.getUTCFullYear() };
};

function datesIn(message: string, today: Day): Day[] {
  const t = strip(message.toLowerCase());
  const out: Day[] = [];
  if (/depois de amanha/.test(t)) out.push(addDays(today, 2));
  else if (/amanha/.test(t)) out.push(addDays(today, 1));
  if (/\bhoje\b/.test(t)) out.push(today);
  if (/\bontem\b/.test(t)) out.push(addDays(today, -1));
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const d = +m[1], mo = +m[2];
    if (d < 1 || d > 31 || mo < 1 || mo > 12) continue;
    let y = m[3] ? +m[3] : today.y;
    if (y < 100) y += 2000;
    out.push({ d, m: mo, y });
  }
  return out.slice(0, 4);
}

function monthsIn(message: string, dates: Day[]): { name: string; y?: number }[] {
  const t = strip(message.toUpperCase());
  const list: { name: string; y?: number }[] = dates.map((x) => ({ name: MONTHS[x.m - 1], y: x.y }));
  for (const name of MONTHS) if (new RegExp(`\\b${name}\\b`).test(t)) list.push({ name, y: +(t.match(new RegExp(`${name}\\D{0,4}(20\\d\\d)`))?.[1] ?? 0) || undefined });
  return list;
}

// Formas comuns de escrever a data numa planilha.
function dateForms(x: Day): string[] {
  const dd = String(x.d).padStart(2, "0"), mm = String(x.m).padStart(2, "0"), yy = String(x.y).slice(2);
  return [`${dd}/${mm}/${x.y}`, `${dd}/${mm}/${yy}`, `${x.d}/${x.m}/${x.y}`, `${x.y}-${mm}-${dd}`, `${dd}/${mm}`, `${dd}-${mm}`, `${dd}.${mm}`];
}

/* ---------- leitura de planilhas (Planilhas Google e .xlsx/.xls) ---------- */
const XLSX_MIME = /spreadsheetml|ms-excel/;
const GSHEET = "application/vnd.google-apps.spreadsheet";

function workbookText(buf: ArrayBuffer): string {
  return workbookText0(XLSX.read(new Uint8Array(buf), { type: "array", cellDates: true }));
}
function workbookText0(wb: XLSX.WorkBook): string {
  const parts: string[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    // Datas no formato brasileiro, para a IA e o filtro por dia entenderem.
    for (const k of Object.keys(ws)) {
      const c = ws[k] as { t?: string; v?: unknown; w?: string };
      if (k[0] !== "!" && c?.t === "d" && c.v instanceof Date) {
        const v = c.v as Date;
        c.w = `${String(v.getUTCDate()).padStart(2, "0")}/${String(v.getUTCMonth() + 1).padStart(2, "0")}/${v.getUTCFullYear()}`;
      }
    }
    const csv = XLSX.utils.sheet_to_csv(ws, { blankrows: false }).replace(/,+$/gm, "").trim();
    if (csv) parts.push(`### Aba: ${name}\n${csv}`);
  }
  return parts.join("\n\n");
}

async function readText(token: string, f: DriveFile): Promise<string | null> {
  if (f.mimeType === GSHEET) {
    const res = await api(token, `/files/${f.id}/export`, { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    return workbookText(await res.arrayBuffer());
  }
  if (XLSX_MIME.test(f.mimeType)) return workbookText(await (await api(token, `/files/${f.id}`, { alt: "media" })).arrayBuffer());
  const exportAs: Record<string, string> = {
    "application/vnd.google-apps.document": "text/plain",
    "application/vnd.google-apps.presentation": "text/plain",
  };
  let res: Response;
  if (exportAs[f.mimeType]) res = await api(token, `/files/${f.id}/export`, { mimeType: exportAs[f.mimeType] });
  else if (/^text\/|json|csv|xml/.test(f.mimeType)) res = await api(token, `/files/${f.id}`, { alt: "media" });
  else return null;
  return (await res.text()).replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

// Com datas no pedido, manda só o cabeçalho de cada aba e as linhas daquele(s) dia(s).
function onlyDates(text: string, dates: Day[]): { text: string; hits: number } {
  if (!dates.length) return { text, hits: -1 };
  const forms = dates.flatMap(dateForms);
  const re = new RegExp(`(^|[^\\d])(${forms.map((x) => x.replace(/[.]/g, "\\.")).join("|")})(?!\\d)`);
  let hits = 0;
  const out = text.split("\n### ").map((block, i) => {
    const lines = (i ? "### " + block : block).split("\n");
    const head = lines.slice(0, 4).filter((l) => !/\d{1,2}[/.-]\d{1,2}/.test(l)); // título e cabeçalho, sem linhas de dados
    const rows = lines.filter((l) => re.test(l));
    hits += rows.length;
    return rows.length ? [...head, ...rows].join("\n") : "";
  }).filter(Boolean);
  return { text: out.join("\n\n"), hits };
}

const fmtDay = (x: Day) => `${String(x.d).padStart(2, "0")}/${String(x.m).padStart(2, "0")}/${x.y}`;

// Escolhe o ano quando a pergunta cita só o mês: meses que já passaram há mais de 2 meses são do ano que vem.
function yearFor(m: number, today: Day): number {
  return m >= today.m - 2 ? today.y : today.y + 1;
}

// Acha o arquivo do mês: primeiro a pasta do ano (ex.: "2026") dentro da pasta do hub, depois o arquivo com o nome do mês.
async function monthFile(token: string, root: string | undefined, m: number, y: number): Promise<{ file?: DriveFile; where: string }> {
  const base = { fields: FIELDS, includeItemsFromAllDrives: "true", corpora: "allDrives", pageSize: "100" };
  const name = MONTHS[m - 1];
  let folders: string[] | null = null, where = "Drive";
  if (root) {
    const kids: DriveFile[] = (await (await api(token, "/files", { ...base, q: `'${q(root)}' in parents and mimeType = '${FOLDER}' and trashed = false` })).json()).files ?? [];
    const yearDir = kids.find((f) => f.name.includes(String(y)));
    folders = yearDir ? await folderTree(token, yearDir.id) : await folderTree(token, root);
    where = yearDir ? `pasta ${yearDir.name}` : "pasta do hub";
  }
  const scope = [`trashed = false`, `mimeType != '${FOLDER}'`, `name contains '${name === "MARCO" ? "MAR" : name}'`];
  if (folders) scope.push(`(${folders.map((id) => `'${q(id)}' in parents`).join(" or ")})`);
  const found: DriveFile[] = (await (await api(token, "/files", { ...base, q: scope.join(" and "), orderBy: "modifiedTime desc" })).json()).files ?? [];
  const ok = found.filter((f) => strip(f.name.toUpperCase()).includes(name) && (XLSX_MIME.test(f.mimeType) || f.mimeType === GSHEET));
  const pool = ok.length ? ok : found.filter((f) => strip(f.name.toUpperCase()).includes(name));
  // Prefere o arquivo com o ano no nome e que não seja "Cópia de ...".
  const score = (f: DriveFile) => (f.name.includes(String(y)) ? 2 : 0) + (/^c[oó]pia/i.test(f.name) ? 0 : 1);
  const file = [...pool].sort((x, z) => score(z) - score(x))[0];
  return { file, where };
}

async function workbook(token: string, f: DriveFile): Promise<XLSX.WorkBook | null> {
  let buf: ArrayBuffer;
  if (f.mimeType === GSHEET) buf = await (await api(token, `/files/${f.id}/export`, { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).arrayBuffer();
  else if (XLSX_MIME.test(f.mimeType)) buf = await (await api(token, `/files/${f.id}`, { alt: "media" })).arrayBuffer();
  else return null;
  return XLSX.read(new Uint8Array(buf), { type: "array", cellDates: true });
}

// Monta o trecho de contexto que vai para o agente: vai na pasta do ano, abre o arquivo do mês e
// já responde no código o que dá para contar (chegadas, saídas, hospedados, busca por nome/apto/grupo).
export async function driveContext(admin: SupabaseClient, message: string): Promise<string> {
  const token = await driveToken(admin);
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const folder = (g?.value as { folder_id?: string; folder_name?: string } | undefined) ?? {};

  const today = todaySP();
  const dates = datesIn(message, today);
  // Meses pedidos: os das datas citadas e os nomes de meses (com o ano dito, ou o mais provável).
  const targets: { m: number; y: number }[] = [];
  const addT = (m: number, y: number) => { if (!targets.some((t) => t.m === m && t.y === y)) targets.push({ m, y }); };
  for (const d of dates) addT(d.m, d.y);
  for (const x of monthsIn(message, [])) { const m = MONTHS.indexOf(x.name) + 1; addT(m, x.y ?? yearFor(m, today)); }
  if (!targets.length) addT(today.m, today.y);
  const words = keywords(message);

  let out = `Hoje é ${fmtDay(today)}.`;
  for (const t of targets.slice(0, 2)) {
    const label = `${MONTHS[t.m - 1]} ${t.y}`;
    const { file, where } = await monthFile(token, folder.folder_id, t.m, t.y);
    if (!file) { out += `\n\n--- ${label}: não encontrei o arquivo desse mês (procurei na ${where} da pasta "${folder.folder_name ?? "do Drive"}").`; continue; }
    try {
      const wb = await workbook(token, file);
      const rooms = wb ? parseRooming(wb) : null;
      const head = `\n\n--- Arquivo "${file.name}" (${where}; ${file.webViewLink ?? ""})`;
      if (rooms) {
        const days = dates.filter((d) => d.m === t.m && d.y === t.y).map((d) => d.d);
        out += `${head}, rooming list lido e conferido pelo sistema:\n${answerRooming(rooms, t.m, days, words)}`;
      } else {
        const raw = wb ? workbookText0(wb) : await readText(token, file);
        const { text, hits } = onlyDates(raw ?? "", dates);
        const cut = (hits === 0 ? raw ?? "" : text).slice(0, MAX_FILE_CHARS * 2);
        out += `${head}:\n${cut}`;
      }
    } catch (e) {
      out += `\n\n--- ${file.name}: não consegui ler (${(e as Error).message}).`;
    }
  }
  return out;
}

// Tela "Consulta" (sem IA): abre o rooming list do mês e devolve totais e listas.
export async function roomingLookup(admin: SupabaseClient, opts: { date?: string; month?: number; year?: number; q?: string }) {
  const token = await driveToken(admin);
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const folder = (g?.value as { folder_id?: string } | undefined) ?? {};
  const today = todaySP();
  const dm = opts.date?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const y = dm ? +dm[1] : opts.year || today.y, m = dm ? +dm[2] : opts.month || today.m, day = dm ? +dm[3] : null;
  if (m < 1 || m > 12) throw new DriveError("Mês inválido.");
  const { file, where } = await monthFile(token, folder.folder_id, m, y);
  if (!file) throw new DriveError(`Não encontrei o rooming list de ${MONTHS[m - 1].toLowerCase()} de ${y} (procurei na ${where}).`);
  const wb = await workbook(token, file);
  const rooms = wb ? parseRooming(wb) : null;
  if (!rooms) throw new DriveError(`O arquivo "${file.name}" não parece um rooming list (não achei as colunas Cliente e Apto).`);
  return { arquivo: { nome: file.name, link: file.webViewLink ?? null, onde: where }, mes: m, ano: y, ...queryRooming(rooms, m, day, opts.q ?? "") };
}

// Conferência de pagamentos (sem IA): todas as reservas dos meses que o período toca.
export async function roomingPeriod(admin: SupabaseClient, from: string, to: string) {
  const a = from.match(/^(\d{4})-(\d{2})-\d{2}$/), b = to.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!a || !b || to < from) throw new DriveError("Período inválido: a saída precisa ser depois da chegada.");
  const first = +a[1] * 12 + +a[2] - 1, last = +b[1] * 12 + +b[2] - 1;
  if (last - first > 2) throw new DriveError("Escolha um período de até 3 meses.");
  const token = await driveToken(admin);
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const root = (g?.value as { folder_id?: string } | undefined)?.folder_id;
  const months = Array.from({ length: last - first + 1 }, (_, i) => ({ y: Math.floor((first + i) / 12), m: (first + i) % 12 + 1 }));
  const read = await Promise.all(months.map(async ({ y, m }) => {
    const label = `${MONTHS[m - 1].toLowerCase().replace("marco", "março")} de ${y}`;
    const { file } = await monthFile(token, root, m, y);
    // Sem a pasta do ano, a busca pode achar o mesmo mês de outro ano: não serve para conferir.
    const named = file?.name.match(/20\d\d/)?.[0];
    if (!file || (named && +named !== y)) return { label, file: null, rooms: [] };
    const wb = await workbook(token, file);
    const rooms = wb ? parseRooming(wb) : null;
    if (!rooms) throw new DriveError(`O arquivo "${file.name}" não parece um rooming list (não achei as colunas Cliente e Apto).`);
    return { label, file: file.name, rooms: datedRooms(rooms, m, y) };
  }));
  if (read.every((x) => !x.file)) throw new DriveError(`Não encontrei o rooming list de ${read.map((x) => x.label).join(" nem de ")}.`);
  // Quem vira o mês pode estar nos dois arquivos: fica uma vez só, com os valores do primeiro que tiver.
  const seen = new Map<string, (typeof read)[number]["rooms"][number]>();
  for (const x of read.flatMap((r) => r.rooms)) {
    const k = [x.apto, x.recibo || x.cliente.toLowerCase(), x.entrada, x.saida].join("|"), old = seen.get(k);
    if (!old) seen.set(k, x);
    else { old.pago ||= x.pago; old.apagar ||= x.apagar; old.voucher ||= x.voucher; old.obs ||= x.obs; }
  }
  return { arquivos: read.filter((x) => x.file).map((x) => x.file), faltando: read.filter((x) => !x.file).map((x) => x.label), reservas: [...seen.values()] };
}

/* ---------- agente de Gerenciamento: cartas de crédito, remarcações e estornos (sem IA) ---------- */
export type GestaoKind = "cartas" | "remarcacoes" | "estornos";
const SHEET: Record<GestaoKind, { find: string; re: RegExp }> = {
  cartas: { find: "carta", re: /cartas?\b.*credito/ },
  remarcacoes: { find: "remarca", re: /remarca/ },
  estornos: { find: "estorno", re: /estorno/ },
};

// Planilha com esse assunto no nome, solta na pasta do hub (ou no Drive todo, se nenhuma pasta foi escolhida).
async function subjectSheet(token: string, root: string | undefined, kind: GestaoKind): Promise<DriveFile | null> {
  const scope = ["trashed = false", `name contains '${SHEET[kind].find}'`];
  if (root) scope.push(`'${q(root)}' in parents`);
  const res = await api(token, "/files", { q: scope.join(" and "), fields: FIELDS, orderBy: "modifiedTime desc", pageSize: "50", includeItemsFromAllDrives: "true", corpora: "allDrives" });
  const files: DriveFile[] = (await res.json()).files ?? [];
  return files.find((f) => (f.mimeType === GSHEET || XLSX_MIME.test(f.mimeType)) && SHEET[kind].re.test(strip(f.name.toLowerCase()))) ?? null;
}

const hubFolder = async (admin: SupabaseClient) => {
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  return (g?.value ?? {}) as { folder_id?: string; folder_name?: string };
};
const todayIso = () => { const t = todaySP(); return `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`; };
const fileRef = (f: DriveFile) => ({ nome: f.name, link: f.webViewLink ?? null, alterado: f.modifiedTime ?? null });

async function readCards(token: string, folder: { folder_id?: string; folder_name?: string }): Promise<{ file: DriveFile; cards: Card[] }> {
  const file = await subjectSheet(token, folder.folder_id, "cartas");
  if (!file) throw new DriveError(`Não encontrei a planilha de cartas de crédito ${folder.folder_id ? `na pasta "${folder.folder_name ?? "do hub"}"` : "no Drive"}. O nome dela precisa ter "Cartas de crédito".`);
  const wb = await workbook(token, file);
  const cards = wb ? parseCards(wb, todayIso()) : null;
  if (!cards) throw new DriveError(`A planilha "${file.name}" não tem as colunas esperadas (nome do hóspede, número da carta e data de emissão).`);
  return { file, cards };
}

export async function gestaoLookup(admin: SupabaseClient, kind: GestaoKind, y: number, m: number, months: number) {
  const token = await driveToken(admin);
  const folder = await hubFolder(admin);
  if (kind === "cartas") {
    const { file, cards } = await readCards(token, folder);
    return { arquivo: fileRef(file), cartas: cards };
  }
  // Se existir uma planilha própria do assunto, ela aparece junto com o que está marcado no rooming list.
  const file = await subjectSheet(token, folder.folder_id, kind);
  const wb = file ? await workbook(token, file) : null;
  const { from, to } = monthsFrom(y, m, months);
  const rooming = await roomingPeriod(admin, from, to);
  const test = kind === "remarcacoes" ? isRebooked : isRefund;
  // Sem a planilha de cartas, os estornos aparecem do mesmo jeito, só sem o cruzamento.
  const cards = kind === "estornos" ? await readCards(token, folder).then((r) => r.cards).catch(() => [] as Card[]) : [];
  return {
    planilha: file && wb ? { arquivo: fileRef(file), tabelas: parseTable(wb) } : null,
    arquivos: rooming.arquivos, faltando: rooming.faltando,
    reservas: rooming.reservas.filter(test).map((x) => ({ ...x, carta: cardFor(x, cards)?.numero ?? null })).sort((a, b) => a.entrada.localeCompare(b.entrada) || a.apto.localeCompare(b.apto, "pt-BR", { numeric: true })),
  };
}

// Contexto da conversa com o agente de Gerenciamento. As cartas vão sempre; o rooming list só quando a pergunta pede.
export async function gestaoContext(admin: SupabaseClient, message: string): Promise<string> {
  const token = await driveToken(admin);
  const { file, cards } = await readCards(token, await hubFolder(admin));
  let out = `--- Cartas de crédito (planilha "${file.name}"; ${file.webViewLink ?? ""})\n${cardsText(cards, keywords(message))}`;
  const t = strip(message.toLowerCase());
  const wants = [/remarca/.test(t) && "remarcacoes", /estorn|devol|reembols/.test(t) && "estornos"].filter(Boolean) as GestaoKind[];
  if (wants.length) {
    const today = todaySP(), asked = monthsIn(message, datesIn(message, today))[0];
    const m = asked ? MONTHS.indexOf(asked.name) + 1 : today.m, y = asked ? asked.y ?? yearFor(m, today) : today.y;
    const { from, to } = monthsFrom(y, m, asked ? 1 : 3);
    const rooming = await roomingPeriod(admin, from, to);
    for (const kind of wants) {
      const list = rooming.reservas.filter(kind === "remarcacoes" ? isRebooked : isRefund);
      out += `\n\n--- ${kind === "remarcacoes" ? "Reservas marcadas como remarcação" : "Possíveis estornos (anotação de estorno ou A PAGAR negativo, que é crédito do hóspede)"} no rooming list, ${from} a ${to}: ${list.length}\n` +
        list.slice(0, 50).map((x) => `- ${[`Apto ${x.apto}`, x.cliente, `${x.entrada} a ${x.saida}`, x.recibo && `recibo ${x.recibo}`, x.pago && `pago ${x.pago}`, x.apagar && `a pagar ${x.apagar}`, kind === "estornos" && cardFor(x, cards) && `já tem a carta de crédito ${cardFor(x, cards)!.numero}`, x.obs].filter(Boolean).join(" | ")}`).join("\n");
      if (rooming.faltando.length) out += `\nSem arquivo no Drive: ${rooming.faltando.join(", ")}.`;
    }
  }
  return out.slice(0, MAX_FILE_CHARS * 2);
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
