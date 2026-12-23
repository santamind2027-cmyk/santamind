// Leitura das planilhas de rooming list do hotel (uma aba por período, ex.: "04 A 06").
// Transforma cada linha em um registro e responde no código o que dá para contar
// (chegadas, saídas, hospedados, busca por nome/apto/recibo), para a IA receber só o necessário.
import * as XLSX from "npm:xlsx@0.18.5";
import { stayDates } from "./estada.ts";

export type Room = {
  tab: string; tipo: string; cliente: string; apto: string; cama: string;
  a: number; s: number; cm: number; cmenos: number; recibo: string;
  ini: number; fim: number; hora: string; obs: string[]; pago: string; apagar: string; voucher: string; bolo: string;
};

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();
const num = (v: string) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
const PERIOD = /^\s*(\d{1,2})\s*[-aA]\s*(\d{1,2})\s*$/;
const SLASH = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/; // "08/10": só vale na coluna do guia, para não confundir com data ou horário

// Linha com apto e recibo, mas sem o nome do hóspede ou sem período legível.
export type LooseRow = { tab: string; apto: string; cliente: string; recibo: string };

// Lê o arquivo; devolve null se não parecer um rooming list (aí o texto normal da planilha é usado).
// loose, se vier, recebe as reservas que ficaram de fora por falta de nome ou de período.
export function parseRooming(wb: XLSX.WorkBook, loose?: LooseRow[]): Room[] | null {
  const out: Room[] = [];
  let found = false;
  for (const tab of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[tab], { header: 1, raw: false, defval: "", blankrows: false });
    const h = rows.findIndex((r) => r.some((c) => /cliente/i.test(String(c))) && r.some((c) => /apto/i.test(String(c))));
    if (h < 0) continue;
    found = true;
    const head = rows[h].map((c) => fold(String(c)));
    const col = (re: RegExp, def: number) => { const i = head.findIndex((c) => re.test(c)); return i < 0 ? def : i; };
    const C = {
      tipo: col(/^tipo/, 0), cliente: col(/cliente/, 1), apto: col(/apto/, 2), cama: col(/cama/, 3), pessoas: col(/pessoas/, 4),
      recibo: col(/recibo/, 8), guia: col(/guia/, 9), hora: col(/^hora/, 10), obs1: col(/obs\.? ?1/, 11), obs2: col(/obs\.? ?2/, 12),
      pago: col(/^pago/, 13), apagar: col(/pagar/, 14), voucher: col(/voucher/, 15), bolo: col(/bolo/, 16),
    };
    let tipo = "";
    for (const r of rows.slice(h + 1)) {
      const g = (i: number) => String(r[i] ?? "").replace(/\s+/g, " ").trim();
      if (g(C.tipo)) tipo = g(C.tipo);
      if (/^total/i.test(g(C.tipo))) continue;
      const cliente = g(C.cliente);
      const skip = () => { if (g(C.apto) && g(C.recibo)) loose?.push({ tab: tab.trim(), apto: g(C.apto), cliente, recibo: g(C.recibo).toUpperCase() }); };
      if (!cliente) { skip(); continue; }
      // O período (ex.: "04-06") fica na coluna do guia; procura na linha toda por segurança.
      const per = r.map((c) => String(c ?? "")).find((c) => PERIOD.test(c))?.match(PERIOD) ?? g(C.guia).match(SLASH);
      if (!per) { skip(); continue; }
      out.push({
        tab, tipo: /^total/i.test(tipo) ? "" : tipo, cliente, apto: g(C.apto), cama: g(C.cama),
        a: num(g(C.pessoas)), s: num(g(C.pessoas + 1)), cm: num(g(C.pessoas + 2)), cmenos: num(g(C.pessoas + 3)),
        recibo: g(C.recibo).toUpperCase(), ini: +per[1], fim: +per[2], hora: g(C.hora),
        obs: [g(C.obs1), g(C.obs2)].filter(Boolean), pago: g(C.pago), apagar: g(C.apagar), voucher: g(C.voucher), bolo: g(C.bolo),
      });
    }
  }
  if (!found) return null;
  // A mesma reserva aparece em várias abas (uma por período): fica uma vez só, com os valores da primeira aba.
  const seen = new Map<string, Room>();
  for (const x of out) {
    const k = `${x.apto}|${x.recibo || fold(x.cliente)}|${x.ini}-${x.fim}`;
    const old = seen.get(k);
    if (!old) seen.set(k, x);
    else {
      for (const o of x.obs) if (!old.obs.includes(o)) old.obs.push(o);
      old.pago ||= x.pago; old.apagar ||= x.apagar; old.voucher ||= x.voucher; old.bolo ||= x.bolo;
    }
  }
  return [...seen.values()];
}

const two = (n: number) => String(n).padStart(2, "0");
const stay = (x: Room, m: number) => `${two(x.ini)}/${two(m)} a ${two(x.fim)}/${two(x.fim < x.ini ? (m % 12) + 1 : m)}`;
const pax = (x: Room) => [x.a && `${x.a} adulto(s)`, x.s && `${x.s} extra(s)`, x.cm && `${x.cm} criança(s) C+`, x.cmenos && `${x.cmenos} criança(s) C-`].filter(Boolean).join(", ");
export function line(x: Room, m: number): string {
  return [`Apto ${x.apto}`, x.tipo, x.cliente, stay(x, m), pax(x), x.cama && `cama ${x.cama}`, x.recibo && `recibo ${x.recibo}`,
    x.hora && `hora ${x.hora}`, x.obs.length && `obs: ${x.obs.join(" / ")}`, x.pago && `pago ${x.pago}`, x.apagar && `a pagar no hotel ${x.apagar}`,
    x.voucher && `voucher ${x.voucher}`, x.bolo && `bolo ${x.bolo}`].filter(Boolean).join(" | ");
}

const total = (list: Room[]) => {
  const t = list.reduce((s, x) => ({ a: s.a + x.a, s: s.s + x.s, cm: s.cm + x.cm, cmenos: s.cmenos + x.cmenos }), { a: 0, s: 0, cm: 0, cmenos: 0 });
  return `${list.length} quarto(s); ${t.a} adulto(s), ${t.s} extra(s), ${t.cm} criança(s) C+, ${t.cmenos} criança(s) C-`;
};
// Está no hotel na noite do dia d? (períodos que viram o mês, ex.: 30-01, terminam no mês seguinte)
const inHouse = (x: Room, d: number) => x.fim < x.ini ? d >= x.ini : d >= x.ini && d < x.fim;

const NOT_WORDS = new Set(("quarto quartos apto aptos hospede hospedes chegada chegadas chegam chega saida saidas saem sai " +
  "hospedado hospedados quantos quantas quem qual quais lista rooming list planilha mes dia dias periodo reserva reservas").split(" "));

// Responde no código o que foi pedido. days: dias do mês do arquivo citados na pergunta. words: palavras da pergunta.
const short = (x: Room, m: number) => [`Apto ${x.apto}`, x.cliente, stay(x, m), pax(x), x.obs.length && x.obs.join(" / "), x.apagar && `a pagar ${x.apagar}`, x.bolo && `bolo ${x.bolo}`].filter(Boolean).join(" | ");

// Responde no código o que foi pedido. days: dias do mês do arquivo citados na pergunta. words: palavras da pergunta.
export function answerRooming(rooms: Room[], month: number, days: number[], words: string[], maxChars = 12000): string {
  const sums: string[] = [], lists: string[] = [];
  for (const d of days) {
    const dd = `${two(d)}/${two(month)}`;
    const arr = rooms.filter((x) => x.ini === d), dep = rooms.filter((x) => x.fim === d && x.ini !== d), inh = rooms.filter((x) => inHouse(x, d));
    sums.push(`Chegadas em ${dd} (check-in nesse dia): ${total(arr)}.`, `Saídas em ${dd} (check-out nesse dia): ${total(dep)}.`, `Hospedados na noite de ${dd}: ${total(inh)}.`);
    if (arr.length) lists.push(`Lista das chegadas em ${dd}:\n` + arr.map((x) => "- " + short(x, month)).join("\n"));
    if (dep.length) lists.push(`Lista das saídas em ${dd}:\n` + dep.map((x) => "- " + short(x, month)).join("\n"));
  }
  const terms = words.map(fold).filter((w) => w.length >= 3 && !NOT_WORDS.has(w) && !/^20\d\d$/.test(w));
  if (terms.length) {
    const hay = (x: Room) => fold(`apto ${x.apto} ${x.tipo} ${x.cliente} ${x.recibo} ${x.hora} ${x.obs.join(" ")} ${x.voucher} ${x.bolo ? "bolo " + x.bolo : ""}`);
    const has = (h: string, t: string) => /^\d+$/.test(t) ? new RegExp(`(^|\\D)${t}(\\D|$)`).test(h) : h.includes(t);
    // Primeiro as linhas que têm todas as palavras; se nenhuma, as que têm alguma.
    let hits = rooms.filter((x) => terms.every((t) => has(hay(x), t)));
    if (!hits.length) hits = rooms.filter((x) => terms.some((t) => has(hay(x), t)));
    if (days.length) hits = hits.filter((x) => days.some((d) => inHouse(x, d) || x.ini === d || x.fim === d));
    if (hits.length || !days.length) {
      sums.push(`Linhas que citam "${terms.join('", "')}"${days.length ? " nesses dias" : ""}: ${total(hits)}.`);
      if (hits.length) lists.unshift(`Linhas encontradas:\n` + hits.slice(0, 60).map((x) => "- " + line(x, month)).join("\n"));
    }
  }
  if (!sums.length) {
    // Nada específico: resumo por aba, sem mandar a planilha inteira.
    const tabs = [...new Set(rooms.map((x) => x.tab))];
    sums.push(`Resumo do mês (${total(rooms)}). Períodos (abas): ` +
      tabs.map((t) => `${t}: ${rooms.filter((x) => x.tab === t).length} quarto(s)`).join("; ") +
      ". Para detalhes, peça um dia, um nome, um apartamento ou um grupo.");
  }
  let text = sums.join("\n") + (lists.length ? "\n\n" + lists.join("\n\n") : "");
  if (text.length > maxChars) text = text.slice(0, maxChars) + "\n(lista cortada por tamanho; os totais acima estão completos)";
  return text;
}

// Versão estruturada para a tela "Consulta" (sem IA): totais e listas prontas para mostrar.
export type Totals = { quartos: number; adultos: number; extras: number; cmais: number; cmenos: number };
const sum = (list: Room[]): Totals => list.reduce((t, x) => ({ quartos: t.quartos + 1, adultos: t.adultos + x.a, extras: t.extras + x.s, cmais: t.cmais + x.cm, cmenos: t.cmenos + x.cmenos }),
  { quartos: 0, adultos: 0, extras: 0, cmais: 0, cmenos: 0 });
const view = (x: Room, m: number) => ({
  apto: x.apto, tipo: x.tipo, cliente: x.cliente, periodo: stay(x, m), a: x.a, s: x.s, cm: x.cm, cmenos: x.cmenos, cama: x.cama,
  recibo: x.recibo, hora: x.hora, obs: x.obs.join(" / "), pago: x.pago, apagar: x.apagar, voucher: x.voucher, bolo: x.bolo,
});
const byApto = (a: Room, b: Room) => a.apto.localeCompare(b.apto, "pt-BR", { numeric: true });

export function queryRooming(rooms: Room[], month: number, day: number | null, text: string) {
  const out: Record<string, unknown> = {};
  if (day) {
    const arr = rooms.filter((x) => x.ini === day).sort(byApto);
    const dep = rooms.filter((x) => x.fim === day && x.ini !== day).sort(byApto);
    const inh = rooms.filter((x) => inHouse(x, day)).sort(byApto);
    out.dia = {
      chegadas: { total: sum(arr), lista: arr.map((x) => view(x, month)) },
      saidas: { total: sum(dep), lista: dep.map((x) => view(x, month)) },
      hospedados: { total: sum(inh), lista: inh.map((x) => view(x, month)) },
    };
  }
  const terms = fold(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  if (terms.length) {
    const hay = (x: Room) => fold(`apto ${x.apto} ${x.tipo} ${x.cliente} ${x.recibo} ${x.obs.join(" ")} ${x.voucher} ${x.bolo ? "bolo " + x.bolo : ""}`);
    const has = (h: string, t: string) => /^\d+$/.test(t) ? new RegExp(`(^|\\D)${t}(\\D|$)`).test(h) : h.includes(t);
    let hits = rooms.filter((x) => terms.every((t) => has(hay(x), t)));
    if (day) hits = hits.filter((x) => inHouse(x, day) || x.ini === day || x.fim === day);
    hits.sort((a, b) => a.ini - b.ini || byApto(a, b));
    out.busca = { total: sum(hits), lista: hits.slice(0, 300).map((x) => view(x, month)) };
  }
  if (!day && !terms.length) out.resumo = { total: sum(rooms) };
  return out;
}

// Conferência de pagamentos: cada reserva do arquivo do mês com a entrada e a saída em data completa.
export function datedRooms(rooms: Room[], month: number, year: number) {
  return rooms.map((x) => ({
    apto: x.apto, tipo: x.tipo, cliente: x.cliente, recibo: x.recibo, pago: x.pago, apagar: x.apagar, voucher: x.voucher, obs: x.obs.join(" / "),
    ...stayDates(x, month, year),
  }));
}
