// Remarcações lançadas pelo hub: lê as linhas da planilha e prepara o que vai ser gravado. Tudo no código, sem IA.
import { type Grid, owed } from "./gestao.ts";

export class RebookError extends Error {}
const FIELDS = {
  pedido: { nome: "NÚMERO DO PEDIDO", re: /^(numero|n[o°º.]*) d[oe] pedido|^pedido$/, tipo: "texto" },
  data: { nome: "DATA DO PEDIDO", re: /^data d[oe] pedido/, tipo: "data" },
  hospede: { nome: "NOME DO HÓSPEDE", re: /hospede|cliente/, tipo: "texto" },
  recibo: { nome: "RECIBO", re: /recibo/, tipo: "texto" },
  entradaAntes: { nome: "CHECK-IN ANTERIOR", re: /check-? ?in anterior/, tipo: "data" },
  saidaAntes: { nome: "CHECK-OUT ANTERIOR", re: /check-? ?out anterior/, tipo: "data" },
  entrada: { nome: "NOVO CHECK-IN", re: /novo check-? ?in/, tipo: "data" },
  saida: { nome: "NOVO CHECK-OUT", re: /novo check-? ?out/, tipo: "data" },
  valor: { nome: "VALOR PAGO", re: /^valor/, tipo: "valor" },
  diferenca: { nome: "DIFERENÇA", re: /^diferenca/, tipo: "valor" },
  situacao: { nome: "SITUAÇÃO", re: /^situac|^status/, tipo: "texto" },
  obs: { nome: "OBSERVAÇÃO", re: /^obs/, tipo: "texto" },
} as const;
export type RebookField = keyof typeof FIELDS;
export type RebookForm = Record<RebookField, string>; // datas em AAAA-MM-DD, valores como "1.250,00"
export const REBOOK_FIELDS = Object.keys(FIELDS) as RebookField[];
const STATUS = ["PENDENTE", "CONFIRMADA", "CANCELADA"];

const fold = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const isIso = (v: string) => /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && iso(new Date(v)) === v;
const reais = (n: number) => `${n < 0 ? "-" : ""}${Math.abs(n).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;

function read(k: RebookField, v: unknown): string {
  const { tipo } = FIELDS[k];
  if (v instanceof Date) {
    const [y, m, d] = iso(v).split("-");
    // "1/2027" digitado como número do pedido pode ter virado data: volta a ser mês/ano.
    return tipo === "data" ? iso(v) : k === "pedido" ? `${m}/${y}` : `${d}/${m}/${y}`;
  }
  if (typeof v === "number") return tipo === "valor" ? reais(v) : String(v);
  const t = String(v ?? "").replace(/\s+/g, " ").trim(), m = tipo === "data" ? t.match(/^(\d{1,2})\/(\d{1,2})\/(20\d\d)$/) : null;
  const date = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
  return isIso(date) ? date : t;
}

export type Rebook = { linha: number; form: RebookForm; extras: string }; // linha a partir de 1; extras: colunas criadas pela equipe
export type RebookSheet = { cols: Record<RebookField, number>; header: number; last: number; itens: Rebook[] };

// Devolve null se a aba não tiver cabeçalho com o nome do hóspede.
export function parseRebooks(g: Grid | undefined): RebookSheet | null {
  const header = g ? g.rows.findIndex((r) => r.filter((c) => c !== "").length >= 3) : -1;
  if (header < 0) return null;
  const head = g!.rows[header].map(fold);
  const cols = Object.fromEntries(REBOOK_FIELDS.map((k) => [k, head.findIndex((c) => FIELDS[k].re.test(c))])) as Record<RebookField, number>;
  if (cols.hospede < 0) return null;
  const known = new Set(Object.values(cols)), itens: Rebook[] = [];
  let last = header + 1;
  g!.rows.forEach((r, i) => {
    if (i <= header || r.every((c) => c === "")) return;
    last = i + 1;
    const extras = r.flatMap((c, j) => (known.has(j) || c === "" ? [] : [`${String(g!.rows[header][j] ?? "") || "sem título"}: ${c instanceof Date ? iso(c).split("-").reverse().join("/") : c}`])).join(" · ");
    itens.push({ linha: i + 1, form: Object.fromEntries(REBOOK_FIELDS.map((k) => [k, cols[k] < 0 ? "" : read(k, r[cols[k]] ?? "")])) as RebookForm, extras });
  });
  return { cols, header, last, itens };
}

const orderNumber = (s: string) => { const m = s.match(/^\s*(\d+)\s*\/\s*(20\d\d)\s*$/); return m ? { n: +m[1], y: +m[2] } : null; };
const sameNumber = (a: string, b: string) => { const x = orderNumber(a), y = orderNumber(b); return x && y ? x.n === y.n && x.y === y.y : fold(a) === fold(b); };
export function nextOrder(itens: Rebook[], year: number): string {
  const used = itens.map((x) => orderNumber(x.form.pedido)).filter((x) => x?.y === year).map((x) => x!.n);
  return `${String(Math.max(0, ...used) + 1).padStart(2, "0")}/${year}`;
}

// O que a tela precisa para mostrar e editar.
export const rebookView = (s: RebookSheet, year: number, motivo: string) => ({
  ok: !motivo, motivo, itens: s.itens, proximo: nextOrder(s.itens, year), situacoes: STATUS, faltam: REBOOK_FIELDS.filter((k) => s.cols[k] < 0),
});

function cell(k: RebookField, v: string) {
  if (!v) return {};
  const { tipo } = FIELDS[k];
  if (tipo === "data") return { userEnteredValue: { numberValue: Math.round((Date.parse(v) - Date.UTC(1899, 11, 30)) / 86400000) }, userEnteredFormat: { numberFormat: { type: "DATE", pattern: "dd/mm/yyyy" } } };
  if (tipo === "valor") return { userEnteredValue: { numberValue: owed(v) }, userEnteredFormat: { numberFormat: { type: "CURRENCY", pattern: "[$R$ -416]#,##0.00" } } };
  return { userEnteredValue: { stringValue: v }, userEnteredFormat: { numberFormat: { type: "TEXT", pattern: "@" } } };
}

export type RebookTarget = { linha: number; antes: RebookForm };
// Confere o que foi digitado e monta a gravação só do que mudou. Sem alvo, é um pedido novo, numa linha depois do último.
export function rebookRequests(s: RebookSheet, sheetId: number, target: RebookTarget | null, next: RebookForm): unknown[] {
  const old = target ? s.itens.find((x) => x.linha === target.linha) : null;
  if (target && (!old || REBOOK_FIELDS.some((k) => old.form[k] !== target.antes[k]))) {
    throw new RebookError("Esse pedido foi alterado na planilha depois que você abriu a tela. Clique em Atualizar e tente de novo. Nada foi gravado.");
  }
  const changed = REBOOK_FIELDS.filter((k) => next[k] !== (old?.form[k] ?? "")), touched = (k: RebookField) => changed.includes(k);
  if (!next.hospede) throw new RebookError("Preencha o nome do hóspede.");
  if (!old && s.cols.data >= 0 && !next.data) throw new RebookError("Preencha a data do pedido.");
  if (!old && s.cols.pedido >= 0 && !next.pedido) throw new RebookError("Preencha o número do pedido.");
  for (const k of changed) {
    const { tipo, nome } = FIELDS[k];
    if (s.cols[k] < 0) throw new RebookError(`A planilha não tem a coluna ${nome}.`);
    if (tipo === "data" && next[k] && !isIso(next[k])) throw new RebookError(`A data em ${nome} não é válida.`);
    if (tipo === "valor" && next[k] && !/^-?\s*(R\$)?\s*-?\s*\d[\d.,]*$/i.test(next[k])) throw new RebookError(`Escreva ${nome} em reais, como 1.250,00.`);
  }
  if (touched("situacao") && next.situacao && !STATUS.includes(next.situacao)) throw new RebookError("Escolha uma situação da lista.");
  const inverted = (a: RebookField, b: RebookField) => (touched(a) || touched(b)) && isIso(next[a]) && isIso(next[b]) && next[b] <= next[a];
  if (inverted("entradaAntes", "saidaAntes")) throw new RebookError("O check-out anterior precisa ser depois do check-in anterior.");
  if (inverted("entrada", "saida")) throw new RebookError("O novo check-out precisa ser depois do novo check-in.");
  if (touched("pedido") && next.pedido) {
    const same = s.itens.find((x) => x !== old && x.form.pedido && sameNumber(x.form.pedido, next.pedido));
    if (same) throw new RebookError(`Já existe o pedido ${same.form.pedido}, de ${same.form.hospede || "hóspede sem nome"}. Use outro número.`);
  }
  if (!changed.length) return [];
  const row = old ? old.linha - 1 : s.last;
  const writes: unknown[] = changed.map((k) => ({
    updateCells: { start: { sheetId, rowIndex: row, columnIndex: s.cols[k] }, rows: [{ values: [cell(k, next[k])] }], fields: next[k] ? "userEnteredValue,userEnteredFormat.numberFormat" : "userEnteredValue" },
  }));
  // Linha inserida: duas pessoas salvando juntas não se sobrescrevem. A primeira não copia o visual do cabeçalho.
  if (!old) writes.unshift({ insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: row, endIndex: row + 1 }, inheritFromBefore: s.last > s.header + 1 } });
  return writes;
}
