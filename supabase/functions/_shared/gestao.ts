// Agente de Gerenciamento: lê a planilha de cartas de crédito e as marcações do rooming list
// (remarcações e créditos a devolver). Tudo é calculado no código, sem IA.
import * as XLSX from "npm:xlsx@0.18.5";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();
const two = (n: number) => String(n).padStart(2, "0");

/* ---------- células ---------- */
// "05/01/2022", "22/03/24" e "27/01/2026." viram 2022-01-05 etc.; o que não for data vira null.
function isoDate(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(+v) ? null : v.toISOString().slice(0, 10);
  const m = String(v ?? "").match(/^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\.?\s*$/);
  if (!m) return null;
  const y = +m[3] < 100 ? 2000 + +m[3] : +m[3], d = new Date(Date.UTC(y, +m[2] - 1, +m[1]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[1] ? d.toISOString().slice(0, 10) : null;
}
const br = (iso: string) => iso.split("-").reverse().join("/");
const brl = (n: number) => `R$ ${n.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
function cellText(v: unknown): string {
  if (v instanceof Date) return br(isoDate(v) ?? "");
  return String(v ?? "").replace(/\s+/g, " ").trim();
}
// Valor em reais. Diárias, descontos em % e cortesias por pessoa não têm valor em dinheiro: null.
export function money(v: unknown): number | null {
  if (typeof v === "number") return v > 0 && v < 1 ? null : v; // célula em % chega como fração (0,6)
  const t = fold(String(v ?? ""));
  if (!t || /%|diaria|adulto|crianca|desc/.test(t)) return null;
  const parts = t.match(/\d[\d.]*(?:,\d{1,2})?/g);
  return parts ? parts.reduce((s, p) => s + Number(p.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")), 0) : null;
}
const grid = (ws: XLSX.WorkSheet) => XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "", blankrows: false });

/* ---------- cartas de crédito ---------- */
export type CardStatus = "valida" | "vence" | "agendada" | "utilizada" | "vencida" | "conferir";
export type Card = {
  numero: string; emissao: string | null; hospede: string; cpf: string; validade: string; vence: string | null;
  valor: string; reais: number | null; checkin: string | null; slip: string; obs: string; situacao: CardStatus;
};
export const SOON_DAYS = 60;

function expiry(emissao: string | null, validade: string): string | null {
  const direct = isoDate(validade);
  if (direct) return direct;
  const m = fold(validade).match(/(\d+)\s*(ano|mes|dia)/);
  if (!emissao || !m) return null;
  const d = new Date(`${emissao}T00:00:00Z`), n = +m[1];
  if (m[2] === "ano") d.setUTCFullYear(d.getUTCFullYear() + n);
  else if (m[2] === "mes") d.setUTCMonth(d.getUTCMonth() + n);
  else d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Devolve null se nenhuma aba tiver as colunas de uma lista de cartas.
export function parseCards(wb: XLSX.WorkBook, today: string): Card[] | null {
  const out: Card[] = [];
  let found = false;
  const soon = new Date(+new Date(`${today}T00:00:00Z`) + SOON_DAYS * 86400000).toISOString().slice(0, 10);
  for (const tab of wb.SheetNames) {
    const rows = grid(wb.Sheets[tab]);
    const h = rows.findIndex((r) => r.some((c) => /hospede|cliente/.test(fold(String(c)))) && r.some((c) => /carta|emissao/.test(fold(String(c)))));
    if (h < 0) continue;
    found = true;
    const head = rows[h].map((c) => fold(String(c)));
    const col = (re: RegExp) => head.findIndex((c) => re.test(c));
    const C = {
      emissao: col(/emissao/), numero: col(/numero da carta|^carta/), hospede: col(/hospede|cliente/), cpf: col(/cpf/), validade: col(/^valid/),
      valor: col(/^valor/), checkin: col(/check-?in/), slip: col(/slip/), obs: col(/^obs/),
    };
    for (const r of rows.slice(h + 1)) {
      const raw = (i: number) => (i < 0 ? "" : r[i]), g = (i: number) => cellText(raw(i));
      if (!g(C.hospede)) continue;
      const emissao = isoDate(raw(C.emissao)), checkin = isoDate(raw(C.checkin)), vence = expiry(emissao, g(C.validade));
      const v = raw(C.valor), reais = money(v), slip = g(C.slip), obs = g(C.obs);
      let situacao: CardStatus;
      if (/utiliz|usad[ao]/.test(fold(obs)) && !/nao (foi )?(utiliz|usad)/.test(fold(obs))) situacao = "utilizada";
      else if (checkin) situacao = checkin < today ? "utilizada" : "agendada";
      else if (!vence) situacao = "conferir";
      else if (vence < today) situacao = "vencida";
      else situacao = vence <= soon ? "vence" : "valida";
      const valor = typeof v === "number" ? (v > 0 && v < 1 ? `${Math.round(v * 100)}%` : brl(v)) : g(C.valor);
      // "12/2026" digitado sem zero à esquerda vira data na planilha (01/12/2026): volta a ser mês/ano.
      const n = raw(C.numero), numero = n instanceof Date ? br(isoDate(n) ?? "").slice(3) : g(C.numero);
      out.push({ numero, emissao, hospede: g(C.hospede), cpf: g(C.cpf), validade: g(C.validade), vence, valor, reais, checkin, slip, obs, situacao });
    }
  }
  // As mais novas primeiro; sem data de emissão ficam no fim.
  return found ? out.sort((a, b) => (b.emissao ?? "").localeCompare(a.emissao ?? "")) : null;
}

// Resumo para a conversa com o agente: sem CPF, só o que ainda pode ser usado e o que a pergunta citou.
export function cardsText(cards: Card[], words: string[]): string {
  const NAME: Record<CardStatus, string> = { valida: "válida", vence: "vence em breve", agendada: "com check-in agendado", utilizada: "utilizada", vencida: "vencida", conferir: "sem emissão ou validade, conferir" };
  const count = (Object.keys(NAME) as CardStatus[]).map((k) => `${NAME[k]}: ${cards.filter((c) => c.situacao === k).length}`).join("; ");
  const line = (c: Card) => `- ${[c.numero && `carta ${c.numero}`, c.hospede, c.valor || "valor não preenchido", c.emissao && `emitida ${br(c.emissao)}`, c.vence && `vence ${br(c.vence)}`, c.checkin && `check-in ${br(c.checkin)}`, NAME[c.situacao], c.obs].filter(Boolean).join(" | ")}`;
  const cited = cards.filter((c) => words.some((w) => w.length >= 3 && fold(`${c.hospede} ${c.numero}`).includes(fold(w))));
  const open = cards.filter((c) => ["valida", "vence", "agendada", "conferir"].includes(c.situacao));
  return `Total de ${cards.length} cartas (${count}).` + (cited.length ? `\nCitadas na pergunta:\n${cited.slice(0, 15).map(line).join("\n")}` : "") +
    `\nEm aberto:\n${open.slice(0, 40).map(line).join("\n")}`;
}

/* ---------- planilha própria de estornos ou remarcações ---------- */
// Mostra a planilha como ela é: a primeira linha com 3 ou mais células preenchidas é o cabeçalho.
export function parseTable(wb: XLSX.WorkBook, max = 1000): { aba: string; colunas: string[]; linhas: string[][] }[] {
  return wb.SheetNames.flatMap((aba) => {
    const rows = grid(wb.Sheets[aba]).map((r) => r.map((v) => (typeof v === "number" && !Number.isInteger(v) ? v.toFixed(2).replace(".", ",") : cellText(v))));
    const h = rows.findIndex((r) => r.filter(Boolean).length >= 3);
    if (h < 0) return [];
    const body = rows.slice(h + 1).filter((r) => r.some(Boolean));
    const keep = rows[h].map((c, i) => (c || body.some((r) => r[i]) ? i : -1)).filter((i) => i >= 0);
    return [{ aba, colunas: keep.map((i) => rows[h][i]), linhas: body.slice(0, max).map((r) => keep.map((i) => r[i] ?? "")) }];
  });
}

// Para a conversa: primeiro as linhas citadas na pergunta, depois as mais recentes (fim da planilha). Sem colunas de CPF ou Pix.
export function tablesText(tables: ReturnType<typeof parseTable>, words: string[], max = 40): string {
  const text = tables.map(({ aba, colunas, linhas }) => {
    const show = colunas.map((c, i) => (/cpf|pix|conta/.test(fold(c)) ? -1 : i)).filter((i) => i >= 0);
    const hit = (l: string[]) => words.some((w) => w.length >= 3 && fold(l.join(" ")).includes(fold(w)));
    const rows = [...linhas.filter(hit), ...linhas.filter((l) => !hit(l)).reverse()].slice(0, max);
    return `Aba ${aba}: ${linhas.length} linha(s)${linhas.length > max ? `, mostrando ${max}` : ""}.\n` +
      rows.map((l) => "- " + show.filter((i) => l[i]).map((i) => `${colunas[i] || "?"}: ${l[i]}`).join(" | ")).join("\n");
  }).join("\n");
  return text || "A planilha está vazia ou sem cabeçalho.";
}

/* ---------- marcações no rooming list ---------- */
type Booking = { obs: string; apagar: string };
export const isRebooked = (x: Booking) => /remarca/.test(fold(x.obs));
export const isRefund = (x: Booking) => /estorn/.test(fold(x.obs)) || /^\s*(-|\()|R\$\s*-/.test(x.apagar) && /[1-9]/.test(x.apagar);
// "R$ 1,238.12", "-R$ 205.60" e "R$ 2.403,33" aparecem misturados: o último separador é o decimal.
export function owed(v: string): number {
  const t = v.replace(/[^\d.,]/g, ""), m = t.match(/^(.*)[.,](\d{1,2})$/);
  const n = Number((m ? m[1] : t).replace(/[.,]/g, "") + (m ? `.${m[2]}` : ""));
  return /^\s*[-(]|R\$\s*-/.test(v) ? -n : n;
}
// Carta já emitida para esse crédito (mesmo primeiro nome e mesmo valor), para não devolver duas vezes.
export function cardFor(x: { cliente: string; apagar: string }, cards: Card[]): Card | undefined {
  const credit = -owed(x.apagar), first = fold(x.cliente).split(" ")[0];
  return credit > 0 ? cards.find((c) => c.reais != null && Math.abs(c.reais - credit) < 0.01 && fold(c.hospede).split(" ")[0] === first) : undefined;
}
export const monthsFrom = (y: number, m: number, n: number) => {
  const last = new Date(Date.UTC(y, m - 1 + n, 0));
  return { from: `${y}-${two(m)}-01`, to: last.toISOString().slice(0, 10) };
};
