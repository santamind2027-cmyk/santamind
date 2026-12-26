// Google Drive do hotel: leitura para os agentes e telas e, nas cartas de crédito e no caixa, gravação na planilha.
// O token fica no cofre; aqui ele vira um token de acesso curto a cada pedido.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as XLSX from "npm:xlsx@0.18.5";
import { type Card, cardChanges, CardError, type CardField, cardFor, cardForm, type CardForm, cardsText, type CardTab, cellFor, type Grid, headerRequests, headerWithoutOrder, isBlank, isRebooked, isRefund, type Mark, markObs, monthsFrom, nextNumber, orderRequests, parseCards, parseTable, SHEET_COLUMNS, tablesText, workbookGrids } from "./gestao.ts";
import { type Caixa, CaixaError, caixaText, type Change, closeRequests, itemRequests, openRequests, parseCaixa, sobraOf, sobraRequests, tabMonth, tabName } from "./caixa.ts";
import { estada, estadaText } from "./estada.ts";
import { parseRebooks, RebookError, type RebookForm, rebookRequests, type RebookSheet, type RebookTarget, rebookView } from "./remarcacoes.ts";
import { answerRooming, datedRooms, type LooseRow, parseRooming, queryRooming } from "./rooming.ts";

const DRIVE = "https://www.googleapis.com/drive/v3";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const FOLDER = "application/vnd.google-apps.folder";
const MAX_FILE_CHARS = 6000;

export class DriveError extends Error {}

export type DriveFile = { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string; capabilities?: { canEdit?: boolean } };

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

const FIELDS = "files(id,name,mimeType,modifiedTime,webViewLink,capabilities/canEdit)";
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

// Abre o rooming list de cada mês do intervalo. Meses contados desde o ano 0 (ano * 12 + mês - 1).
async function roomingMonths(admin: SupabaseClient, first: number, last: number) {
  const token = await driveToken(admin);
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  const root = (g?.value as { folder_id?: string } | undefined)?.folder_id;
  const months = Array.from({ length: last - first + 1 }, (_, i) => ({ y: Math.floor((first + i) / 12), m: (first + i) % 12 + 1 }));
  return await Promise.all(months.map(async ({ y, m }) => {
    const label = `${MONTHS[m - 1].toLowerCase().replace("marco", "março")} de ${y}`;
    const { file } = await monthFile(token, root, m, y);
    const loose: LooseRow[] = [];
    // Sem a pasta do ano, a busca pode achar o mesmo mês de outro ano: não serve.
    const named = file?.name.match(/20\d\d/)?.[0];
    if (!file || (named && +named !== y)) return { label, y, m, file: null, rooms: [], loose };
    const wb = await workbook(token, file);
    const rooms = wb ? parseRooming(wb, loose) : null;
    if (!rooms) throw new DriveError(`O arquivo "${file.name}" não parece um rooming list (não achei as colunas Cliente e Apto).`);
    return { label, y, m, file, rooms, loose };
  }));
}

// Agente de Estada (sem IA): chegadas, bolos e ornamentações do período, de até 31 dias.
export async function estadaLookup(admin: SupabaseClient, from: string, to: string) {
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (![from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) || !(days >= 0)) throw new DriveError("Escolha um dia válido.");
  if (days > 30) throw new DriveError("Escolha um período de até 31 dias.");
  const month = (d: string) => +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1;
  // No começo do mês, quem chegou antes da virada só está no arquivo do mês anterior.
  const start = month(from), read = await roomingMonths(admin, +from.slice(8) <= 10 ? start - 1 : start, month(to));
  const asked = read.filter((r) => r.y * 12 + r.m - 1 >= start), missing = asked.filter((r) => !r.file).map((r) => r.label);
  if (missing.length === asked.length) throw new DriveError(`Não encontrei o rooming list de ${missing.join(" nem de ")}.`);
  return {
    arquivos: asked.filter((r) => r.file).map((r) => ({ nome: r.file!.name, link: r.file!.webViewLink ?? null })), faltando: missing,
    ...estada(read, from, to),
  };
}

// Contexto da conversa com o agente de Estada: os dias citados (ou hoje) e a semana a partir deles.
export async function estadaContext(admin: SupabaseClient, message: string): Promise<string> {
  const iso = (x: Day) => new Date(Date.UTC(x.y, x.m - 1, x.d)).toISOString().slice(0, 10);
  const today = todaySP(), said = datesIn(message, today).map(iso).sort();
  const days = said.length ? [...new Set(said)] : [iso(today)];
  const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const next = /(proxima semana|semana que vem)/.test(strip(message.toLowerCase()));
  const from = days[0], limit = plus(from, 30), week = plus(from, next ? 13 : 6), last = days[days.length - 1];
  const to = last > limit ? limit : last > week ? last : week;
  const r = await estadaLookup(admin, from, to);
  return `Arquivo(s): ${r.arquivos.map((f) => `"${f.nome}" (${f.link ?? ""})`).join(", ")}.` +
    `${r.faltando.length ? ` Sem rooming list no Drive: ${r.faltando.join(", ")}.` : ""}\n\n${estadaText(r, days.filter((d) => d <= to), from, to)}`;
}

// Conferência de pagamentos (sem IA): todas as reservas dos meses que o período toca.
export async function roomingPeriod(admin: SupabaseClient, from: string, to: string) {
  const a = from.match(/^(\d{4})-(\d{2})-\d{2}$/), b = to.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (!a || !b || to < from) throw new DriveError("Período inválido: a saída precisa ser depois da chegada.");
  const first = +a[1] * 12 + +a[2] - 1, last = +b[1] * 12 + +b[2] - 1;
  if (last - first > 2) throw new DriveError("Escolha um período de até 3 meses.");
  const read = (await roomingMonths(admin, first, last)).map((r) => ({ label: r.label, file: r.file?.name ?? null, rooms: datedRooms(r.rooms, r.m, r.y) }));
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
// As de remarcações e estornos também podem ficar na pasta "Pendências", dentro ou fora da pasta do hub.
async function subjectSheet(token: string, root: string | undefined, kind: GestaoKind): Promise<DriveFile | null> {
  const file = await sheetIn(token, root ? [root] : [], kind);
  if (file || !root || kind === "cartas") return file;
  const res = await api(token, "/files", { q: `trashed = false and mimeType = '${FOLDER}' and name contains 'pend'`, fields: "files(id,name)", pageSize: "50", includeItemsFromAllDrives: "true", corpora: "allDrives" });
  const folders = ((await res.json()).files ?? []).filter((f: DriveFile) => /^pendencias?$/.test(strip(f.name.toLowerCase()).trim())).map((f: DriveFile) => f.id);
  return folders.length ? sheetIn(token, folders, kind) : null;
}
async function sheetIn(token: string, folders: string[], kind: GestaoKind): Promise<DriveFile | null> {
  const scope = ["trashed = false", `name contains '${SHEET[kind].find}'`];
  if (folders.length) scope.push(`(${folders.map((id) => `'${q(id)}' in parents`).join(" or ")})`);
  const res = await api(token, "/files", { q: scope.join(" and "), fields: FIELDS, orderBy: "modifiedTime desc", pageSize: "50", includeItemsFromAllDrives: "true", corpora: "allDrives" });
  const files: DriveFile[] = (await res.json()).files ?? [];
  return files.find((f) => (f.mimeType === GSHEET || XLSX_MIME.test(f.mimeType)) && SHEET[kind].re.test(strip(f.name.toLowerCase()))) ?? null;
}

type HubFolder = { folder_id?: string; folder_name?: string; scopes?: string; connected_email?: string };
const hubFolder = async (admin: SupabaseClient) => {
  const { data: g } = await admin.from("settings").select("value").eq("key", "google").maybeSingle();
  return (g?.value ?? {}) as HubFolder;
};
const todayIso = () => { const t = todaySP(); return `${t.y}-${String(t.m).padStart(2, "0")}-${String(t.d).padStart(2, "0")}`; };
const fileRef = (f: DriveFile) => ({ nome: f.name, link: f.webViewLink ?? null, alterado: f.modifiedTime ?? null });

/* API do Google Planilhas: só para as cartas de crédito, as remarcações e o fechamento de caixa, que são editados pelo hub. */
export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
async function sheetsApi(token: string, path: string, body?: unknown) {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.ok) return await res.json();
  const text = await res.text();
  console.error("sheets", res.status, text.slice(0, 300));
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used/.test(text)) throw new DriveError("A Google Sheets API não está ativada no projeto do Google Cloud. Ative em console.cloud.google.com > APIs e serviços > Biblioteca > Google Sheets API.");
  if (/protected/i.test(text)) throw new DriveError("Essa parte da planilha está protegida. Peça ao dono dela para liberar a edição.");
  if (res.status === 403) throw new DriveError("O Google não deixou a conta conectada editar esta planilha. Ela precisa ser Editora.");
  if (res.status === 429) throw new DriveError("O Google pediu para esperar um pouco. Tente de novo em um minuto.");
  throw new DriveError(`O Google Planilhas respondeu com erro ${res.status}. Nada foi alterado.`);
}

type SheetCell = { effectiveValue?: { numberValue?: number; stringValue?: string; boolValue?: boolean }; effectiveFormat?: { numberFormat?: { type?: string } } };
type SheetMeta = { sheetId: number; title: string };
async function sheetGrids(token: string, id: string): Promise<{ grids: Grid[]; sheets: SheetMeta[] }> {
  const fields = "sheets(properties(sheetId,title),data(rowData(values(effectiveValue,effectiveFormat/numberFormat/type))))";
  const { sheets = [] } = await sheetsApi(token, `${encodeURIComponent(id)}?includeGridData=true&fields=${encodeURIComponent(fields)}`) as
    { sheets?: { properties: SheetMeta; data?: { rowData?: { values?: SheetCell[] }[] }[] }[] };
  const value = (c: SheetCell) => {
    const v = c.effectiveValue;
    if (v?.numberValue != null) return /^DATE/.test(c.effectiveFormat?.numberFormat?.type ?? "") ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v.numberValue) * 86400000) : v.numberValue;
    return v?.stringValue ?? "";
  };
  return {
    grids: sheets.map((s) => ({ aba: s.properties.title, rows: (s.data?.[0]?.rowData ?? []).map((r) => (r.values ?? []).map(value)) })),
    sheets: sheets.map((s) => s.properties),
  };
}

// Por que ainda não dá para editar esta planilha pelo hub (vazio quando dá).
function editBlock(file: DriveFile, folder: HubFolder): string {
  if (file.mimeType !== GSHEET) return "Para editar por aqui, a planilha precisa estar no formato Planilhas Google.";
  if (!folder.scopes?.includes(SHEETS_SCOPE)) return "Para gravar na planilha por aqui, um administrador precisa conectar de novo a conta Google em Configurações > Conta Google, autorizando a edição de planilhas.";
  if (file.capabilities?.canEdit === false) return `A conta Google conectada${folder.connected_email ? ` (${folder.connected_email})` : ""} só pode ver esta planilha. Peça ao dono para compartilhar com ela como Editor.`;
  return "";
}

type CardsRead = { file: DriveFile; cards: Card[]; tabs: CardTab[]; sheets: SheetMeta[]; block: string };
async function readCards(token: string, folder: HubFolder): Promise<CardsRead> {
  const file = await subjectSheet(token, folder.folder_id, "cartas");
  if (!file) throw new DriveError(`Não encontrei a planilha de cartas de crédito ${folder.folder_id ? `na pasta "${folder.folder_name ?? "do hub"}"` : "no Drive"}. O nome dela precisa ter "Cartas de crédito".`);
  let block = editBlock(file, folder), grids: Grid[] | null = null, sheets: SheetMeta[] = [];
  if (!block) {
    try { ({ grids, sheets } = await sheetGrids(token, file.id)); }
    catch (e) { if (!(e instanceof DriveError)) throw e; block = e.message; } // sem a API de edição, a consulta continua funcionando
  }
  if (!grids) { const wb = await workbook(token, file); grids = wb ? workbookGrids(wb) : []; }
  const read = parseCards(grids, todayIso());
  if (!read) throw new DriveError(`A planilha "${file.name}" não tem as colunas esperadas (nome do hóspede, número da carta e data de emissão).`);
  return { file, ...read, sheets, block };
}

// Cartas canceladas saem da planilha e ficam guardadas no hub (tabela cancelled_cards), de onde podem voltar.
type Cancelled = Card & { guardada: number };
async function cancelledCards(admin: SupabaseClient): Promise<Cancelled[]> {
  const { data, error } = await admin.from("cancelled_cards").select("id, card, reason, cancelled_on").order("id", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((x) => {
    const card = x.card as Card;
    return { ...card, obs: markObs(card.obs, "cancelada", x.cancelled_on, x.reason), situacao: "cancelada", aba: "", linha: 0, guardada: x.id };
  });
}
async function cardsView(admin: SupabaseClient, r: CardsRead) {
  const kept = await cancelledCards(admin);
  // O número de uma carta cancelada não é usado de novo.
  return { arquivo: fileRef(r.file), cartas: [...r.cards, ...kept], editar: { ok: !r.block, motivo: r.block }, proximo: nextNumber([...r.cards, ...kept], todaySP().y) };
}
const sameCard = (a: Card, b: Card) => { const x = cardForm(a), y = cardForm(b); return (Object.keys(x) as CardField[]).every((k) => x[k] === y[k]); };

// Guarda a carta no hub e só depois tira a linha da planilha: se o Google recusar, nada se perde.
async function cancelCard(admin: SupabaseClient, token: string, folder: HubFolder, r: CardsRead, card: Card, why: string, by: string) {
  const { data, error } = await admin.from("cancelled_cards").insert({ card, reason: why, cancelled_on: todayIso(), cancelled_by: by }).select("id").single();
  if (error) throw error;
  const sheetId = r.sheets.find((s) => s.title === card.aba)!.sheetId;
  try {
    await sheetsApi(token, `${encodeURIComponent(r.file.id)}:batchUpdate`, { requests: [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: card.linha - 1, endIndex: card.linha } } }] });
  } catch (e) {
    await admin.from("cancelled_cards").delete().eq("id", data.id);
    throw e;
  }
  const after = await readCards(token, folder);
  // Alguém mexeu na ordem das linhas no mesmo instante: avisa, em vez de deixar outra carta sumir em silêncio.
  if (after.cards.filter((c) => sameCard(c, card)).length >= r.cards.filter((c) => sameCard(c, card)).length) {
    await admin.from("cancelled_cards").delete().eq("id", data.id);
    const lost = r.cards.find((c) => !after.cards.some((x) => sameCard(x, c)));
    throw new DriveError(`A planilha mudou durante o cancelamento e saiu a linha errada${lost ? `: carta ${lost.numero || "sem número"}, de ${lost.hospede}` : ""}. Abra a planilha e use Arquivo > Histórico de versões para recuperar.`);
  }
  return cardsView(admin, after);
}

// Devolve para a planilha uma carta cancelada, em uma linha nova.
export async function restoreCard(admin: SupabaseClient, id: number) {
  const token = await driveToken(admin), folder = await hubFolder(admin);
  const r = await readCards(token, folder);
  if (r.block) throw new DriveError(r.block);
  // Tira da lista antes de gravar, para dois cliques não criarem a carta duas vezes.
  const { data, error } = await admin.from("cancelled_cards").delete().eq("id", id).select("*").maybeSingle();
  if (error) throw error;
  if (!data) throw new DriveError("Essa carta já foi reativada. Clique em Atualizar.");
  try {
    const next = cardForm(data.card as Card), tab = r.tabs[0];
    next.obs = markObs(next.obs, "reativar", todayIso());
    const same = next.numero && r.cards.find((c) => c.numero === next.numero);
    if (same) throw new DriveError(`A planilha já tem a carta ${same.numero}, de ${same.hospede}. Mude o número dela antes de reativar esta.`);
    await writeCard(token, r, tab, null, next, (Object.keys(next) as CardField[]).filter((k) => next[k] && tab.cols[k] >= 0));
  } catch (e) {
    await admin.from("cancelled_cards").insert({ card: data.card, reason: data.reason, cancelled_on: data.cancelled_on, cancelled_by: data.cancelled_by });
    throw e;
  }
  return cardsView(admin, await readCards(token, folder));
}

// Cria uma carta (sem "alvo") ou altera a que está na linha indicada. Relê a planilha antes de gravar:
// se a linha mudou desde que a pessoa abriu a tela, não grava por cima.
export type CardTarget = { aba: string; linha: number; antes: CardForm };
export async function saveCard(admin: SupabaseClient, target: CardTarget | null, change: { form: CardForm } | { mark: Mark; why: string }, by: string) {
  const token = await driveToken(admin), folder = await hubFolder(admin);
  const r = await readCards(token, folder);
  if (r.block) throw new DriveError(r.block);
  let before: Card | null = null;
  if (target) {
    before = r.cards.find((c) => c.aba === target.aba && c.linha === target.linha) ?? null;
    const now = before && cardForm(before);
    if (!now || (Object.keys(now) as CardField[]).some((k) => now[k] !== target.antes[k])) throw new DriveError("Essa carta foi alterada na planilha depois que você abriu a tela. Clique em Atualizar e tente de novo. Nada foi gravado.");
  }
  const tab = before ? r.tabs.find((t) => t.aba === before!.aba)! : r.tabs[0];
  let next: CardForm;
  if ("form" in change) next = change.form;
  else {
    if (!before) throw new DriveError("Carta não encontrada.");
    if (change.mark === "cancelada") return cancelCard(admin, token, folder, r, before, change.why, by);
    next = { ...cardForm(before), obs: markObs(before.obs, change.mark, todayIso(), change.why) };
  }
  let fields: CardField[];
  try { fields = cardChanges(next, before, [...r.cards, ...await cancelledCards(admin)], tab.cols); }
  catch (e) { if (e instanceof CardError) throw new DriveError(e.message); throw e; }
  if (!fields.length) return cardsView(admin, r);
  await writeCard(token, r, tab, before, next, fields);
  return cardsView(admin, await readCards(token, folder));
}

async function writeCard(token: string, r: CardsRead, tab: CardTab, before: Card | null, next: CardForm, fields: CardField[]) {
  const sheetId = r.sheets.find((s) => s.title === tab.aba)!.sheetId, row = before ? before.linha - 1 : tab.last;
  const requests: unknown[] = fields.map((k) => ({
    updateCells: { start: { sheetId, rowIndex: row, columnIndex: tab.cols[k] }, rows: [{ values: [cellFor(k, next[k])] }], fields: next[k] ? "userEnteredValue,userEnteredFormat.numberFormat" : "userEnteredValue" },
  }));
  // Carta nova entra em uma linha inserida depois da última: duas pessoas salvando juntas não se sobrescrevem.
  if (!before) requests.unshift({ insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: row, endIndex: row + 1 }, inheritFromBefore: true } });
  await sheetsApi(token, `${encodeURIComponent(r.file.id)}:batchUpdate`, { requests });
}

// Cartas, estornos e remarcações vêm cada um da sua planilha.
export async function gestaoLookup(admin: SupabaseClient, kind: GestaoKind) {
  const token = await driveToken(admin);
  const folder = await hubFolder(admin);
  if (kind === "cartas") return cardsView(admin, await readCards(token, folder));
  const file = await subjectSheet(token, folder.folder_id, kind);
  const wb = file ? await workbook(token, file) : null;
  if (!file || !wb) return { pasta: folder.folder_name ?? null, planilha: null };
  const grids = workbookGrids(wb), vazia = isBlank(grids), semPedido = kind === "remarcacoes" && headerWithoutOrder(grids[0]) >= 0;
  // Remarcações podem ser lançadas pelo hub: a lista vem com a linha de cada pedido.
  let pedidos = null;
  if (kind === "remarcacoes" && !vazia) {
    let block = editBlock(file, folder), first: Grid | undefined = grids[0];
    // Lê pelo mesmo caminho da gravação, para a conferência antes de salvar comparar valores iguais.
    if (!block) try { first = (await sheetGrids(token, file.id)).grids[0]; } catch (e) { if (!(e instanceof DriveError)) throw e; block = e.message; }
    const sheet = parseRebooks(first);
    pedidos = sheet && rebookView(sheet, todaySP().y, block);
  }
  return { pasta: folder.folder_name ?? null, planilha: { arquivo: fileRef(file), tabelas: parseTable(wb), pedidos, vazia, semPedido, motivo: vazia || semPedido ? editBlock(file, folder) : "" } };
}

// Cria as colunas de remarcações ou de estornos numa planilha em branco, relida na hora. Se a de remarcações já tem
// colunas mas não o NÚMERO DO PEDIDO, inclui só essa. Fora isso, não mexe.
export async function createColumns(admin: SupabaseClient, kind: "remarcacoes" | "estornos") {
  const token = await driveToken(admin), folder = await hubFolder(admin), file = await subjectSheet(token, folder.folder_id, kind);
  if (!file) throw new DriveError("Não encontrei a planilha. Clique em Atualizar.");
  const block = editBlock(file, folder);
  if (block) throw new DriveError(block);
  const { grids, sheets } = await sheetGrids(token, file.id);
  const row = kind === "remarcacoes" ? headerWithoutOrder(grids[0]) : -1;
  if (!isBlank(grids) && row < 0) throw new DriveError("A planilha já tem alguma coisa escrita, então não mexi nela. Clique em Atualizar.");
  await sheetsApi(token, `${encodeURIComponent(file.id)}:batchUpdate`, { requests: row >= 0 ? orderRequests(sheets[0].sheetId, row) : headerRequests(sheets[0].sheetId, SHEET_COLUMNS[kind]) });
  return gestaoLookup(admin, kind);
}

// Cria um pedido de remarcação (sem alvo) ou altera o da linha indicada, relendo a planilha antes e depois de gravar.
export async function saveRebook(admin: SupabaseClient, target: RebookTarget | null, form: RebookForm) {
  const token = await driveToken(admin), folder = await hubFolder(admin), file = await subjectSheet(token, folder.folder_id, "remarcacoes");
  if (!file) throw new DriveError("Não encontrei a planilha. Clique em Atualizar.");
  const block = editBlock(file, folder);
  if (block) throw new DriveError(block);
  const { grids, sheets } = await sheetGrids(token, file.id), sheet: RebookSheet | null = parseRebooks(grids[0]);
  if (!sheet) throw new DriveError("Não achei o cabeçalho da planilha. A primeira linha precisa ter o nome das colunas.");
  let requests: unknown[];
  try { requests = rebookRequests(sheet, sheets[0].sheetId, target, form); }
  catch (e) { if (e instanceof RebookError) throw new DriveError(e.message); throw e; }
  if (requests.length) await sheetsApi(token, `${encodeURIComponent(file.id)}:batchUpdate`, { requests });
  return gestaoLookup(admin, "remarcacoes");
}

// Conferência opcional: o que está marcado no rooming list (observação ou A PAGAR negativo) no período.
export async function gestaoRooming(admin: SupabaseClient, kind: GestaoKind, y: number, m: number, months: number) {
  const { from, to } = monthsFrom(y, m, months);
  const rooming = await roomingPeriod(admin, from, to);
  // Sem a planilha de cartas, a lista aparece do mesmo jeito, só sem o cruzamento.
  const cards = kind === "estornos" ? await readCards(await driveToken(admin), await hubFolder(admin)).then((r) => r.cards).catch(() => [] as Card[]) : [];
  return {
    arquivos: rooming.arquivos, faltando: rooming.faltando,
    reservas: rooming.reservas.filter(kind === "remarcacoes" ? isRebooked : isRefund).map((x) => ({ ...x, carta: cardFor(x, cards)?.numero ?? null }))
      .sort((a, b) => a.entrada.localeCompare(b.entrada) || a.apto.localeCompare(b.apto, "pt-BR", { numeric: true })),
  };
}

// Contexto da conversa com o agente de Gerenciamento. As cartas vão sempre; as outras planilhas, quando a pergunta pede.
export async function gestaoContext(admin: SupabaseClient, message: string): Promise<string> {
  const token = await driveToken(admin);
  const folder = await hubFolder(admin);
  const t = strip(message.toLowerCase()), words = keywords(message);
  const wants = [/remarca/.test(t) && "remarcacoes", /estorn|devol|reembols/.test(t) && "estornos"].filter(Boolean) as GestaoKind[];
  const parts = await Promise.all([
    ...wants.map(async (kind) => {
      const label = kind === "remarcacoes" ? "Remarcações" : "Estornos";
      const file = await subjectSheet(token, folder.folder_id, kind);
      const wb = file ? await workbook(token, file) : null;
      if (!file || !wb) return `--- ${label}: não encontrei a planilha na pasta do hub nem na pasta Pendências (o nome precisa ter "${label}").`;
      return `--- ${label} (planilha "${file.name}"; ${file.webViewLink ?? ""})\n${tablesText(parseTable(wb), words)}`;
    }),
    readCards(token, folder).then(({ file, cards }) => `--- Cartas de crédito (planilha "${file.name}"; ${file.webViewLink ?? ""})\n${cardsText(cards, words)}`)
      .catch((e) => { if (e instanceof DriveError) return `--- Cartas de crédito: ${e.message}`; throw e; }),
  ]);
  return parts.map((p) => p.slice(0, MAX_FILE_CHARS)).join("\n\n");
}

/* ---------- fechamento de caixa (agente de Estada, sem IA) ---------- */
// A planilha fica fora da pasta do hub: é achada pelo nome, "CAIXA" e o ano. Com mais de uma, vale a mexida por último.
async function caixaFile(token: string): Promise<DriveFile> {
  const res = await api(token, "/files", { q: `trashed = false and mimeType = '${GSHEET}' and name contains 'caixa'`, fields: FIELDS, orderBy: "modifiedTime desc", pageSize: "50", includeItemsFromAllDrives: "true", corpora: "allDrives" });
  const files: DriveFile[] = (await res.json()).files ?? [];
  const file = files.find((f) => /^caixa 20\d\d$/i.test(f.name.trim().replace(/\s+/g, " ")));
  if (!file) throw new DriveError('Não encontrei a planilha de fechamento de caixa. O nome dela precisa ser "CAIXA" e o ano, como "CAIXA 2024", e a conta Google conectada precisa ter acesso.');
  return file;
}
type CaixaTab = SheetMeta & { index: number };
async function caixaTabs(token: string, id: string): Promise<CaixaTab[]> {
  const { sheets = [] } = await sheetsApi(token, `${encodeURIComponent(id)}?fields=${encodeURIComponent("sheets(properties(sheetId,title,index))")}`) as { sheets?: { properties: CaixaTab }[] };
  return sheets.map((s) => ({ ...s.properties, index: s.properties.index ?? 0 })).filter((s) => tabMonth(s.title)).sort((a, b) => a.index - b.index);
}
async function caixaRead(token: string, id: string, tabs: CaixaTab[]): Promise<(Caixa | null)[]> {
  if (!tabs.length) return [];
  const p = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", majorDimension: "ROWS" });
  for (const t of tabs) p.append("ranges", `'${t.title.replace(/'/g, "''")}'!A1:B300`);
  const { valueRanges = [] } = await sheetsApi(token, `${encodeURIComponent(id)}/values:batchGet?${p}`) as { valueRanges?: { values?: unknown[][] }[] };
  return tabs.map((_, i) => parseCaixa(valueRanges[i]?.values ?? []));
}

const EDITABLE = 2; // só os dois caixas mais novos mudam por aqui; os antigos são consulta
async function openCaixa(admin: SupabaseClient, aba?: string) {
  const token = await driveToken(admin), folder = await hubFolder(admin), file = await caixaFile(token), tabs = await caixaTabs(token, file.id);
  if (!tabs.length) throw new DriveError(`A planilha "${file.name}" não tem abas de caixa, como "21 A 25 DE DEZEMBRO".`);
  const i = aba ? tabs.findIndex((t) => t.title === aba) : 0;
  if (i < 0) throw new DriveError("Esse caixa não está mais na planilha. Clique em Atualizar.");
  const [caixa, before] = await caixaRead(token, file.id, tabs.slice(i, i + 2));
  if (!caixa) throw new DriveError(`A aba "${tabs[i].title}" não está no formato do fechamento (Entradas, Saída, Valor previsto e Valor real).`);
  return { token, file, tabs, i, caixa, before: before ?? null, block: editBlock(file, folder) };
}
type CaixaOpen = Awaited<ReturnType<typeof openCaixa>>;
function caixaView({ file, tabs, i, caixa: c, before, block }: CaixaOpen) {
  const fundo = c.entrada.items.find((x) => x.fundo)?.valor ?? null;
  return {
    arquivo: fileRef(file), abas: tabs.map((t) => t.title), aba: tabs[i].title, atual: i === 0, editar: { ok: !block && i < EDITABLE, motivo: block },
    entradas: c.entrada.items, saidas: c.saida.items, totais: { entradas: c.entradas, saidas: c.saidas, previsto: c.previsto, real: c.real, saldo: c.saldo }, sobra: sobraOf(c), difere: c.difere,
    // O fundo deveria ser o valor contado no caixa anterior.
    fundoDiferente: before?.real != null && fundo !== null && Math.abs(before.real - fundo) > 0.011 ? { fundo, contado: before.real, aba: tabs[i + 1].title } : null,
  };
}
export const caixaLookup = async (admin: SupabaseClient, aba?: string) => caixaView(await openCaixa(admin, aba));

async function caixaWrite<T>(o: CaixaOpen, build: () => T & { requests: unknown[] }): Promise<T> {
  if (o.block) throw new DriveError(o.block);
  if (o.i >= EDITABLE) throw new DriveError("Por aqui só dá para mudar os dois caixas mais novos. Para corrigir um antigo, abra a planilha.");
  let r: T & { requests: unknown[] };
  try { r = build(); } catch (e) { if (e instanceof CaixaError) throw new DriveError(e.message); throw e; }
  await sheetsApi(o.token, `${encodeURIComponent(o.file.id)}:batchUpdate`, { requests: r.requests });
  return r;
}
export async function saveCaixaItem(admin: SupabaseClient, aba: string, change: Change) {
  const o = await openCaixa(admin, aba), w = await caixaWrite(o, () => itemRequests(o.caixa, o.tabs[o.i].sheetId, change));
  const after = await openCaixa(admin, aba), row = [...after.caixa.entrada.items, ...after.caixa.saida.items].find((x) => x.linha === w.linha);
  // Duas pessoas lançando no mesmo instante podem cair na mesma linha.
  if ((row?.desc ?? "") !== w.desc || (row?.valor ?? null) !== w.valor) throw new DriveError("Outra pessoa mexeu na planilha no mesmo instante. Clique em Atualizar e confira se o seu lançamento está na lista.");
  return caixaView(after);
}
export async function closeCaixa(admin: SupabaseClient, aba: string, real: unknown) {
  const o = await openCaixa(admin, aba);
  await caixaWrite(o, () => ({ requests: closeRequests(o.caixa, o.tabs[o.i].sheetId, real) }));
  return caixaLookup(admin, aba);
}
export async function saveSobra(admin: SupabaseClient, aba: string, x: { tipo: "sobra" | "falta"; valor: unknown; antes: number | null }) {
  const o = await openCaixa(admin, aba);
  await caixaWrite(o, () => ({ requests: sobraRequests(o.caixa, o.tabs[o.i].sheetId, x) }));
  return caixaLookup(admin, aba);
}
export async function newCaixa(admin: SupabaseClient, from: string, to: string) {
  const o = await openCaixa(admin), id = 1 + Math.floor(Math.random() * 2_000_000_000);
  const { name } = await caixaWrite(o, () => {
    const name = tabName(from, to, o.tabs.map((t) => t.title));
    return { name, requests: openRequests(o.caixa, o.tabs[0], id, name) };
  });
  return caixaLookup(admin, name);
}

// Contexto da conversa: resumo dos últimos caixas e os lançamentos dos meses citados (ou dos dois mais novos).
export const asksCaixa = (message: string) => /\bcaixas?\b|\bfechamento/.test(strip(message.toLowerCase()));
export async function caixaContext(admin: SupabaseClient, message: string): Promise<string> {
  const token = await driveToken(admin), file = await caixaFile(token), tabs = await caixaTabs(token, file.id);
  const read = await caixaRead(token, file.id, tabs);
  const months = monthsIn(message, datesIn(message, todaySP())).map((x) => MONTHS.indexOf(x.name) + 1);
  return `Planilha "${file.name}" (${file.webViewLink ?? ""})\n${caixaText(tabs.flatMap((t, i) => (read[i] ? [{ aba: t.title, caixa: read[i]! }] : [])), months)}`;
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
