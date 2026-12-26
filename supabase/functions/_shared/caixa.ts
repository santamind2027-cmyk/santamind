// Fechamento de caixa: entende uma aba da planilha e monta o que vai ser gravado. Tudo no código, sem IA.
// Cada aba é um caixa ("21 A 25 DE DEZEMBRO"), a mais nova primeiro: ENTRADAS (a primeira é o fundo de caixa),
// SAIDA e, no fim, valor previsto (entradas menos saídas), valor real (contado) e saldo (real menos previsto).

export class CaixaError extends Error {}
export type Tipo = "entrada" | "saida";
export type Item = { linha: number; desc: string; valor: number | null; texto: string; fundo: boolean }; // texto: valor que não é número
type Section = { from: number; to: number; items: Item[] }; // linhas da planilha, a partir de 1
export type Caixa = { entrada: Section; saida: Section; linhaReal: number; real: number | null; entradas: number; saidas: number; previsto: number; saldo: number | null; difere: boolean };

const fold = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();
export const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const brl = (n: number) => `${n < 0 ? "-" : ""}R$ ${Math.abs(n).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;

const MONTHS = ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO", "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"];
export const tabMonth = (aba: string) => MONTHS.findIndex((m) => fold(aba).includes(fold(m))) + 1; // 0 = a aba não é de um caixa
const tabKey = (aba: string) => `${(aba.match(/\d+/g) ?? []).slice(0, 2).map(Number).join("-")}/${tabMonth(aba)}`;

// Devolve null se a aba não tiver o formato do fechamento.
export function parseCaixa(rows: unknown[][]): Caixa | null {
  const at = (re: RegExp, from = 0) => rows.findIndex((r, i) => i >= from && re.test(fold(r?.[0])));
  const e = at(/^entradas?$/), t1 = at(/^total$/, e + 1), s = at(/^saidas?$/, t1 + 1), t2 = at(/^total$/, s + 1);
  const p = at(/^valor previsto/, t2 + 1), v = at(/^valor real/, p + 1);
  if ([e, t1, s, t2, p, v].some((i) => i < 0)) return null;
  // O título ocupa duas linhas; os lançamentos vão da seguinte até a linha antes do total.
  const section = (title: number, total: number): Section => {
    const items: Item[] = [];
    for (let i = title + 2; i < total; i++) {
      const desc = String(rows[i]?.[0] ?? "").trim(), x = rows[i]?.[1] ?? "";
      if (!desc && x === "") continue;
      items.push({ linha: i + 1, desc, valor: typeof x === "number" ? x : null, texto: typeof x === "number" ? "" : String(x), fundo: title === e && /^fundo/.test(fold(desc)) });
    }
    return { from: title + 3, to: total, items };
  };
  const entrada = section(e, t1), saida = section(s, t2), sum = (x: Section) => cents(x.items.reduce((n, i) => n + (i.valor ?? 0), 0));
  const x = rows[v]?.[1], real = typeof x === "number" ? x : null;
  const entradas = sum(entrada), saidas = sum(saida), previsto = cents(entradas - saidas), sheet = rows[p]?.[1];
  return {
    entrada, saida, linhaReal: v + 1, real, entradas, saidas, previsto, saldo: real === null ? null : cents(real - previsto) || 0,
    difere: typeof sheet !== "number" || Math.abs(sheet - previsto) > 0.011,
  };
}

/* ---------- gravação ---------- */
type Range = { sheetId: number; startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number };
const area = (sheetId: number, from: number, to: number, c0 = 0, c1 = 2): Range => ({ sheetId, startRowIndex: from - 1, endRowIndex: to, startColumnIndex: c0, endColumnIndex: c1 });
const put = (sheetId: number, linha: number, col: number, values: (string | number)[]) => ({
  updateCells: {
    start: { sheetId, rowIndex: linha - 1, columnIndex: col },
    // Texto vai como texto: nada digitado vira data ou fórmula.
    rows: [{ values: values.map((v) => ({ userEnteredValue: typeof v === "number" ? { numberValue: v } : { stringValue: v } })) }],
    fields: "userEnteredValue",
  },
});
const clear = (range: Range) => ({ repeatCell: { range, cell: {}, fields: "userEnteredValue,note" } });

const amount = (v: unknown, what = "o valor"): number => {
  const n = typeof v === "number" ? cents(v) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new CaixaError(`Preencha ${what} em reais, como 1.250,00.`);
  return n;
};

export type Change = { tipo: Tipo; linha: number | null; antes: { desc: string; valor: number | null } | null; desc: string; valor: unknown; apagar: boolean };
// Sem linha, é um lançamento novo: entra depois do último preenchido.
export function itemRequests(c: Caixa, sheetId: number, x: Change): { requests: unknown[]; linha: number; desc: string; valor: number | null } {
  const sec = x.tipo === "entrada" ? c.entrada : c.saida;
  if (x.linha !== null) {
    const old = sec.items.find((i) => i.linha === x.linha);
    if (!old || !x.antes || old.desc !== x.antes.desc || old.valor !== x.antes.valor) throw new CaixaError("Esse lançamento foi alterado na planilha depois que você abriu a tela. Clique em Atualizar e tente de novo. Nada foi gravado.");
    if (x.apagar) {
      if (old.fundo) throw new CaixaError("O fundo de caixa não pode ser apagado. Corrija o valor dele.");
      return { requests: [clear(area(sheetId, old.linha, old.linha))], linha: old.linha, desc: "", valor: null };
    }
  }
  const desc = x.desc, valor = amount(x.valor);
  if (!desc) throw new CaixaError("Escreva a descrição do lançamento.");
  const write = (linha: number, before: unknown[] = []) => ({ requests: [...before, put(sheetId, linha, 0, [desc, valor])], linha, desc, valor });
  if (x.linha !== null) {
    if (sec.items.find((i) => i.linha === x.linha)!.fundo && !/^fundo/.test(fold(desc))) throw new CaixaError("A primeira entrada é o fundo de caixa: mude só o valor dela.");
    return write(x.linha);
  }
  // "sobra" e "relatorio" às vezes já estão escritos, sem valor: preenche essa linha.
  const waiting = sec.items.find((i) => i.valor === null && !i.texto && fold(i.desc) === fold(desc));
  if (waiting) return write(waiting.linha);
  const last = Math.max(sec.from - 1, ...sec.items.map((i) => i.linha));
  if (last + 1 < sec.to) return write(last + 1);
  // Sem linha livre no fim: abre uma dentro da soma, para o total continuar certo, sobe o último lançamento
  // para ela e grava o novo embaixo dele.
  return write(sec.to, [
    { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: last - 1, endIndex: last }, inheritFromBefore: true } },
    { copyPaste: { source: area(sheetId, last + 1, last + 1), destination: area(sheetId, last, last), pasteType: "PASTE_NORMAL" } },
  ]);
}

// Sobra e falta: um lançamento só por caixa. Sobra entra nas entradas e falta nas saídas, como na planilha.
// Número positivo = sobra; negativo = falta; null = nenhuma das duas.
const sobraRow = (c: Caixa) => c.entrada.items.find((i) => /^sobras?$/.test(fold(i.desc)));
const faltaRow = (c: Caixa) => c.saida.items.find((i) => /^faltas?$/.test(fold(i.desc)));
export function sobraOf(c: Caixa): number | null {
  const s = sobraRow(c)?.valor ?? null, f = faltaRow(c)?.valor ?? null;
  return s === null && f === null ? null : cents((s ?? 0) - (f ?? 0));
}
export function sobraRequests(c: Caixa, sheetId: number, x: { tipo: "sobra" | "falta"; valor: unknown; antes: number | null }): unknown[] {
  if (sobraOf(c) !== x.antes) throw new CaixaError("A sobra ou falta foi alterada na planilha depois que você abriu a tela. Clique em Atualizar e tente de novo. Nada foi gravado.");
  const valor = amount(x.valor), s = sobraRow(c), f = faltaRow(c), falta = x.tipo === "falta";
  const old = falta ? f : s, other = falta ? s : f;
  // A outra sai primeiro: uma linha nova nas entradas empurraria a posição das saídas.
  const requests: unknown[] = other ? [clear(area(sheetId, other.linha, other.linha))] : [];
  if (valor === 0) return [...requests, ...(old ? [clear(area(sheetId, old.linha, old.linha))] : [])];
  if (old) return [...requests, put(sheetId, old.linha, 1, [valor])];
  return [...requests, ...itemRequests(c, sheetId, { tipo: falta ? "saida" : "entrada", linha: null, antes: null, desc: x.tipo, valor, apagar: false }).requests];
}

export const closeRequests = (c: Caixa, sheetId: number, real: unknown) => [put(sheetId, c.linhaReal, 1, [amount(real, "o valor contado")])];

export function tabName(from: string, to: string, abas: string[]): string {
  const ok = (d: string) => /^20\d\d-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (!ok(from) || !ok(to) || !(days >= 0)) throw new CaixaError("Escolha o primeiro e o último dia do caixa.");
  if (days > 31) throw new CaixaError("Um caixa pode ter no máximo 31 dias.");
  const name = `${from.slice(8)}${from === to ? "" : ` A ${to.slice(8)}`} DE ${MONTHS[+to.slice(5, 7) - 1]}`;
  const same = abas.findIndex((a) => tabKey(a) === tabKey(name));
  if (same < 0) return name;
  // A planilha guarda mais de um ano: o mesmo período lá atrás é de outro ano.
  if (same < 12) throw new CaixaError(`Já existe o caixa "${abas[same].trim()}". Escolha outros dias.`);
  return `${name} ${to.slice(0, 4)}`;
}

// Caixa novo: cópia da última aba (mantém fórmulas e cores), sem os lançamentos, e o que ficou no caixa vira o fundo:
// o valor contado ou, se ele ainda não foi digitado, o previsto.
export function openRequests(last: Caixa, sheet: { sheetId: number; index: number }, newId: number, name: string): unknown[] {
  const fundo = last.real ?? last.previsto;
  if (fundo < 0) throw new CaixaError("O caixa atual está com valor previsto negativo. Confira os lançamentos ou digite o valor contado antes de abrir o próximo.");
  const { entrada, saida } = last;
  return [
    { duplicateSheet: { sourceSheetId: sheet.sheetId, insertSheetIndex: sheet.index, newSheetId: newId, newSheetName: name } },
    clear(area(newId, entrada.from, entrada.to - 1)), clear(area(newId, saida.from, saida.to - 1)), clear(area(newId, last.linhaReal, last.linhaReal, 1, 2)),
    put(newId, entrada.from, 0, ["FUNDO DE CAIXA", cents(fundo)]),
  ];
}

/* ---------- conversa com o agente ---------- */
export function caixaText(list: { aba: string; caixa: Caixa }[], months: number[], max = 12000): string {
  const line = (i: Item) => `  - ${i.desc || "(sem descrição)"}: ${i.valor === null ? i.texto || "sem valor" : brl(i.valor)}`;
  const sum = ({ aba, caixa: c }: (typeof list)[number]) => `${aba.trim()}: entradas ${brl(c.entradas)}, saídas ${brl(c.saidas)}, previsto ${brl(c.previsto)}, ` +
    (c.saldo === null ? "ainda sem valor contado (aberto)" : `contado ${brl(c.real!)}, ${c.saldo === 0 ? "sem diferença" : `${c.saldo > 0 ? "sobra" : "falta"} de ${brl(Math.abs(c.saldo))}`}`);
  const pick = months.length ? list.filter((x) => months.includes(tabMonth(x.aba))) : list.slice(0, 2);
  let out = `Caixas, do mais novo para o mais antigo:\n${list.slice(0, 12).map((x) => `- ${sum(x)}`).join("\n")}\n\nLançamentos:`, cut = 0;
  for (const x of pick) {
    const block = `\n\n${sum(x)}\n Entradas:\n${x.caixa.entrada.items.map(line).join("\n")}\n Saídas:\n${x.caixa.saida.items.map(line).join("\n")}`;
    if (out.length + block.length > max) cut++; else out += block;
  }
  return out + (cut ? `\n\n(${cut} caixa(s) do período ficaram de fora por tamanho: diga isso e não some o período inteiro.)` : "");
}
