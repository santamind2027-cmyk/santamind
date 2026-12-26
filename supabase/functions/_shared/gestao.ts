// Agente de Gerenciamento: lê a planilha de cartas de crédito e as marcações do rooming list
// (remarcações e créditos a devolver) e prepara o que vai ser gravado nas cartas. Tudo no código, sem IA.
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
export type CardStatus = "valida" | "vence" | "agendada" | "utilizada" | "vencida" | "cancelada" | "conferir";
export type Card = {
  numero: string; emissao: string | null; hospede: string; cpf: string; validade: string; vence: string | null;
  valor: string; reais: number | null; checkin: string | null; slip: string; obs: string; situacao: CardStatus;
  aba: string; linha: number; // onde a carta está na planilha (linha a partir de 1)
};
export const SOON_DAYS = 60;

// O que a equipe preenche em cada carta; datas em AAAA-MM-DD.
export const CARD_FIELDS = ["emissao", "numero", "hospede", "cpf", "validade", "valor", "checkin", "slip", "obs"] as const;
export type CardField = (typeof CARD_FIELDS)[number];
export type CardForm = Record<CardField, string>;
export const cardForm = (c: Card): CardForm => Object.fromEntries(CARD_FIELDS.map((k) => [k, c[k] ?? ""])) as CardForm;

// Aba já lida: todas as linhas, inclusive as vazias, para a posição bater com a planilha.
export type Grid = { aba: string; rows: unknown[][] };
export type CardTab = { aba: string; cols: Record<CardField, number>; last: number }; // last: última linha com carta (ou o cabeçalho)
export function workbookGrids(wb: XLSX.WorkBook): Grid[] {
  return wb.SheetNames.map((aba) => {
    const ws = wb.Sheets[aba];
    if (!ws["!ref"]) return { aba, rows: [] };
    const range = XLSX.utils.decode_range(ws["!ref"]);
    range.s = { r: 0, c: 0 };
    return { aba, rows: XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "", blankrows: true, range }) };
  });
}

// As marcas ficam na observação, separadas por " | ", porque a planilha não tem coluna de situação.
const parts = (obs: string) => obs.split("|").map((s) => s.trim()).filter(Boolean);
const isCancelled = (obs: string) => parts(obs).some((s) => /^(carta )?cancelad/.test(fold(s)));
const isUsed = (obs: string) => parts(obs).some((s) => { const t = fold(s); return /utilizou|usou/.test(t) ? !/nao (utilizou|usou)/.test(t) : /^(carta )?(ja )?(foi )?(utilizad|usad)/.test(t); });
const MARK = /^(CANCELADA|UTILIZADA) em \d/;
export type Mark = "utilizada" | "cancelada" | "reativar";
export function markObs(obs: string, mark: Mark, today: string, why = ""): string {
  const rest = parts(obs).filter((s) => !MARK.test(s));
  if (mark !== "reativar") rest.push(`${mark.toUpperCase()} em ${br(today)}${why ? `: ${why.replace(/\|/g, "/")}` : ""}`);
  return rest.join(" | ");
}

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
export function parseCards(grids: Grid[], today: string): { cards: Card[]; tabs: CardTab[] } | null {
  const out: Card[] = [], tabs: CardTab[] = [];
  const soon = new Date(+new Date(`${today}T00:00:00Z`) + SOON_DAYS * 86400000).toISOString().slice(0, 10);
  for (const { aba, rows } of grids) {
    const h = rows.findIndex((r) => r.some((c) => /hospede|cliente/.test(fold(String(c)))) && r.some((c) => /carta|emissao/.test(fold(String(c)))));
    if (h < 0) continue;
    const head = rows[h].map((c) => fold(String(c)));
    const col = (re: RegExp) => head.findIndex((c) => re.test(c));
    const C = {
      emissao: col(/emissao/), numero: col(/numero da carta|^carta/), hospede: col(/hospede|cliente/), cpf: col(/cpf/), validade: col(/^valid/),
      valor: col(/^valor/), checkin: col(/check-?in/), slip: col(/slip/), obs: col(/^obs/),
    };
    const tab: CardTab = { aba, cols: C, last: h + 1 };
    tabs.push(tab);
    for (const [i, r] of rows.entries()) {
      if (i <= h) continue;
      const raw = (i: number) => (i < 0 ? "" : r[i]), g = (i: number) => cellText(raw(i));
      if (CARD_FIELDS.some((k) => g(C[k]))) tab.last = i + 1;
      if (!g(C.hospede)) continue;
      const emissao = isoDate(raw(C.emissao)), checkin = isoDate(raw(C.checkin)), vence = expiry(emissao, g(C.validade));
      const v = raw(C.valor), reais = money(v), slip = g(C.slip), obs = g(C.obs);
      let situacao: CardStatus;
      if (isCancelled(obs)) situacao = "cancelada";
      else if (isUsed(obs)) situacao = "utilizada";
      else if (checkin) situacao = checkin < today ? "utilizada" : "agendada";
      else if (!vence) situacao = "conferir";
      else if (vence < today) situacao = "vencida";
      else situacao = vence <= soon ? "vence" : "valida";
      const valor = typeof v === "number" ? (v > 0 && v < 1 ? `${Math.round(v * 100)}%` : brl(v)) : g(C.valor);
      // "12/2026" digitado sem zero à esquerda vira data na planilha (01/12/2026): volta a ser mês/ano.
      const n = raw(C.numero), numero = n instanceof Date ? br(isoDate(n) ?? "").slice(3) : g(C.numero);
      out.push({ numero, emissao, hospede: g(C.hospede), cpf: g(C.cpf), validade: g(C.validade), vence, valor, reais, checkin, slip, obs, situacao, aba, linha: i + 1 });
    }
  }
  // As mais novas primeiro; sem data de emissão ficam no fim.
  return tabs.length ? { cards: out.sort((a, b) => (b.emissao ?? "").localeCompare(a.emissao ?? "")), tabs } : null;
}

/* ---------- gravação das cartas ---------- */
export class CardError extends Error {}
const LABELS: Record<CardField, string> = { emissao: "data de emissão", numero: "número da carta", hospede: "nome do hóspede", cpf: "CPF", validade: "validade", valor: "valor", checkin: "check-in", slip: "slip", obs: "observação" };

const cardNumber = (s: string) => { const m = s.match(/^\s*(\d+)\s*\/\s*(\d{4})\s*$/); return m ? { n: +m[1], y: +m[2] } : null; };
// Próximo número do ano: "16/2026" depois de "15/2026".
export function nextNumber(cards: Card[], year: number): string {
  const used = cards.map((c) => cardNumber(c.numero)).filter((x) => x?.y === year).map((x) => x!.n);
  return `${two(Math.max(0, ...used) + 1)}/${year}`;
}

// Célula no formato da API do Google Planilhas. Texto vai como texto: nada digitado vira data ou fórmula.
export type Cell = { userEnteredValue?: { stringValue: string } | { numberValue: number }; userEnteredFormat?: { numberFormat: { type: string; pattern: string } } };
export function cellFor(k: CardField, v: string): Cell {
  if (!v) return {};
  if (k === "emissao" || k === "checkin") {
    return { userEnteredValue: { numberValue: Math.round((Date.parse(`${v}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000) }, userEnteredFormat: { numberFormat: { type: "DATE", pattern: "dd/mm/yyyy" } } };
  }
  if (k === "valor" && /^(R\$)?\s*\d[\d.,]*$/i.test(v)) {
    return { userEnteredValue: { numberValue: owed(v) }, userEnteredFormat: { numberFormat: { type: "CURRENCY", pattern: "[$R$ -416]#,##0.00" } } };
  }
  return { userEnteredValue: { stringValue: v }, userEnteredFormat: { numberFormat: { type: "TEXT", pattern: "@" } } };
}

// Confere o que foi digitado e devolve só os campos que mudaram. Sem "before", é uma carta nova.
export function cardChanges(next: CardForm, before: Card | null, cards: Card[], cols: Record<CardField, number>): CardField[] {
  const old = before ? cardForm(before) : null;
  const changed = CARD_FIELDS.filter((k) => next[k] !== (old?.[k] ?? ""));
  const touched = (k: CardField) => !old || changed.includes(k);
  if (!next.hospede) throw new CardError("Preencha o nome do hóspede.");
  if (touched("numero") && !next.numero) throw new CardError("Preencha o número da carta.");
  if (touched("valor") && !next.valor) throw new CardError("Preencha o valor, o desconto ou as diárias.");
  if (touched("emissao") && !isIso(next.emissao)) throw new CardError("Preencha a data de emissão.");
  if (touched("checkin") && next.checkin && !isIso(next.checkin)) throw new CardError("A data de check-in não é válida.");
  if (touched("validade") && !expiry("2026-01-01", next.validade)) throw new CardError("Escreva a validade como \"1 ano\", \"6 meses\" ou uma data (31/12/2027).");
  if (touched("numero")) {
    const a = cardNumber(next.numero);
    const same = cards.find((c) => { const b = cardNumber(c.numero); return !(c.aba === before?.aba && c.linha === before?.linha) && (a && b ? a.n === b.n && a.y === b.y : fold(c.numero) === fold(next.numero)); });
    if (same) throw new CardError(`Já existe a carta ${same.numero}, de ${same.hospede}. Use outro número.`);
  }
  const missing = changed.find((k) => cols[k] < 0);
  if (missing) throw new CardError(`A planilha não tem a coluna de ${LABELS[missing]}.`);
  return changed;
}
const isIso = (v: string) => /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

// Resumo para a conversa com o agente: sem CPF, só o que ainda pode ser usado e o que a pergunta citou.
export function cardsText(cards: Card[], words: string[]): string {
  const NAME: Record<CardStatus, string> = { valida: "válida", vence: "vence em breve", agendada: "com check-in agendado", utilizada: "utilizada", vencida: "vencida", cancelada: "cancelada", conferir: "sem emissão ou validade, conferir" };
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

// Colunas das planilhas de remarcações e de estornos, para o hub criar numa planilha em branco.
type NewColumn = { nome: string; largura: number; tipo?: "data" | "valor" | "texto"; opcoes?: string[] };
const date = (nome: string): NewColumn => ({ nome, largura: 125, tipo: "data" }), value = (nome: string): NewColumn => ({ nome, largura: 115, tipo: "valor" });
export const SHEET_COLUMNS: Record<"remarcacoes" | "estornos", NewColumn[]> = {
  remarcacoes: [
    { nome: "NÚMERO DO PEDIDO", largura: 110, tipo: "texto" }, // texto: "01/2027" não vira data
    date("DATA DO PEDIDO"), { nome: "NOME DO HÓSPEDE", largura: 250 }, { nome: "RECIBO", largura: 110 },
    date("CHECK-IN ANTERIOR"), date("CHECK-OUT ANTERIOR"), date("NOVO CHECK-IN"), date("NOVO CHECK-OUT"), value("VALOR PAGO"), value("DIFERENÇA"),
    { nome: "SITUAÇÃO", largura: 125, opcoes: ["PENDENTE", "CONFIRMADA", "CANCELADA"] }, { nome: "OBSERVAÇÃO", largura: 300 },
  ],
  estornos: [
    date("DATA DO PEDIDO"), { nome: "NOME DO HÓSPEDE", largura: 250 }, { nome: "RECIBO", largura: 110 }, value("VALOR"), { nome: "MOTIVO", largura: 200 },
    { nome: "FORMA DE DEVOLUÇÃO", largura: 150 }, date("PRAZO"), date("DATA DO ESTORNO"),
    { nome: "SITUAÇÃO", largura: 125, opcoes: ["PENDENTE", "FEITO", "CANCELADO"] }, { nome: "OBSERVAÇÃO", largura: 300 },
  ],
};
export const isBlank = (grids: Grid[]) => grids.every((g) => g.rows.every((r) => r.every((c) => c === "")));

// Cabeçalho, formatos de data e de valor e a lista de situações, no formato da API do Google Planilhas.
// row: linha do cabeçalho, a partir de 0.
export function headerRequests(sheetId: number, cols: NewColumn[], row = 0): unknown[] {
  const column = (i: number) => ({ sheetId, startRowIndex: row + 1, startColumnIndex: i, endColumnIndex: i + 1 });
  const white = { red: 1, green: 1, blue: 1 }, navy = { red: 0, green: 20 / 255, blue: 47 / 255 };
  const format = { data: { type: "DATE", pattern: "dd/mm/yyyy" }, valor: { type: "CURRENCY", pattern: "[$R$ -416]#,##0.00" }, texto: { type: "TEXT", pattern: "@" } };
  return [
    { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: row + 1 } }, fields: "gridProperties.frozenRowCount" } },
    {
      updateCells: {
        start: { sheetId, rowIndex: row, columnIndex: 0 },
        rows: [{ values: cols.map((c) => ({
          userEnteredValue: { stringValue: c.nome },
          userEnteredFormat: { backgroundColor: navy, textFormat: { bold: true, foregroundColor: white }, horizontalAlignment: "CENTER", verticalAlignment: "MIDDLE", wrapStrategy: "WRAP" },
        })) }],
        fields: "userEnteredValue,userEnteredFormat",
      },
    },
    ...cols.flatMap((c, i) => [
      { updateDimensionProperties: { range: { sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 }, properties: { pixelSize: c.largura }, fields: "pixelSize" } },
      ...(c.tipo ? [{ repeatCell: { range: column(i), cell: { userEnteredFormat: { numberFormat: format[c.tipo] } }, fields: "userEnteredFormat.numberFormat" } }] : []),
      ...(c.opcoes ? [{ setDataValidation: { range: column(i), rule: { condition: { type: "ONE_OF_LIST", values: c.opcoes.map((v) => ({ userEnteredValue: v })) }, strict: true, showCustomUi: true } } }] : []),
    ]),
  ];
}

// Planilha de remarcações criada antes do NÚMERO DO PEDIDO: linha do cabeçalho (a partir de 0), ou -1 se não falta nada.
export function headerWithoutOrder(g: Grid | undefined): number {
  const h = g ? g.rows.findIndex((r) => r.filter((c) => c !== "").length >= 3) : -1;
  return h >= 0 && !g!.rows[h].some((c) => /^(numero|n[o°º.]*) d[oe] pedido|^pedido$/.test(fold(String(c)))) ? h : -1;
}
// Abre a coluna no começo da planilha; as outras vão uma para a direita, com tudo o que têm.
export const orderRequests = (sheetId: number, row: number) => [
  { insertDimension: { range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 1 }, inheritFromBefore: false } },
  ...headerRequests(sheetId, SHEET_COLUMNS.remarcacoes.slice(0, 1), row),
];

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
