// Agente de Estada: chegadas do dia, bolos e ornamentações, tirados do rooming list. Sem IA.
// Bolos e ornamentações são anotados pela equipe nas observações (ex.: "bolo 19/12 as10h (brigadeiro)"),
// então o texto original vai sempre junto e o que não dá para ler com certeza vira um aviso.
import type { LooseRow, Room } from "./rooming.ts";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const isoDate = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const DAY = 86400000;
const MON = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const CAKE = /\bbolos?\b/;
const DECOR = /ornament|decorac|arrumacao especial|petala|romantic|\bbal(ao|oes)\b|espumante|buque|\bflores\b/;
const OCCASION = /lua de mel|aniversari|\bbodas\b|\bnoiv[oa]s?\b|pedido de casamento|namorados/;

export type Stay = {
  apto: string; tipo: string; cliente: string; recibo: string; entrada: string; saida: string;
  a: number; s: number; cm: number; cmenos: number; cama: string; hora: string; apagar: string; bolo: string; notas: string[];
};
export type Extra = Stay & { dia: string | null; quando: string; texto: string; aviso: string };
export type MonthRooms = { m: number; y: number; rooms: Room[]; loose: LooseRow[] };

// Entrada e saída em data completa. "30-02" numa aba do começo do mês (ex.: "01 A 03") entrou no mês anterior;
// nas outras abas, sai no mês seguinte.
export function stayDates(x: Room, m: number, y: number) {
  const wraps = x.fim < x.ini, before = wraps && (parseInt(x.tab, 10) || 31) <= 15;
  return { entrada: isoDate(y, before ? m - 1 : m, x.ini), saida: isoDate(y, wraps && !before ? m + 1 : m, x.fim) };
}

// Junta os meses: quem vira o mês está nos dois arquivos e fica uma vez só, com as anotações dos dois.
export function stays(months: MonthRooms[]): Stay[] {
  const seen = new Map<string, Stay>();
  for (const { m, y, rooms } of months) {
    for (const x of rooms) {
      const { entrada, saida } = stayDates(x, m, y);
      const notas = [...x.obs, ...(CAKE.test(fold(x.voucher)) || DECOR.test(fold(x.voucher)) ? [x.voucher] : [])];
      const k = [x.apto, x.recibo || fold(x.cliente), entrada, saida].join("|"), old = seen.get(k);
      if (old) {
        for (const n of notas) if (!old.notas.includes(n)) old.notas.push(n);
        old.bolo ||= x.bolo; old.apagar ||= x.apagar; old.hora ||= x.hora;
        continue;
      }
      seen.set(k, {
        apto: x.apto, tipo: x.tipo, cliente: x.cliente, recibo: x.recibo, entrada, saida, a: x.a, s: x.s, cm: x.cm, cmenos: x.cmenos,
        cama: x.cama, hora: x.hora, apagar: x.apagar, bolo: x.bolo, notas,
      });
    }
  }
  return [...seen.values()];
}

const DATE = /(?<!\d)(\d{1,2})\s*(?:[/.]\s*(\d{1,2})(?!\d)(?:\/\d{2,4})?|(?:de\s+)?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*)/g;

// Datas citadas na anotação. O ano é o que deixa a data mais perto da entrada.
function datesOf(text: string, stay: Stay): string[] {
  const out: string[] = [], t = fold(text), near = Date.parse(stay.entrada);
  for (const x of t.matchAll(DATE)) {
    const d = +x[1], m = x[2] ? +x[2] : MON.indexOf(x[3]) + 1;
    if (d < 1 || d > 31 || m < 1 || m > 12) continue;
    const y = +stay.entrada.slice(0, 4);
    const best = [y - 1, y, y + 1].map((k) => isoDate(k, m, d)).sort((a, b) => Math.abs(Date.parse(a) - near) - Math.abs(Date.parse(b) - near))[0];
    if (!out.includes(best)) out.push(best);
  }
  // Só o dia ("bolo dia 5"): vale se cair dentro da estadia.
  if (!out.length) {
    const d = t.match(/\bdia (\d{1,2})\b/)?.[1];
    if (d) for (let ms = near; ms <= Date.parse(stay.saida); ms += DAY) if (new Date(ms).getUTCDate() === +d) return [new Date(ms).toISOString().slice(0, 10)];
  }
  return out;
}

// Horário citado na anotação ("as10h", "ás 21hs", "15:30") ou o período do dia.
function timeOf(text: string): string {
  const t = fold(text).replace(DATE, " ");
  const m = t.match(/(?<!\d)(\d{1,2})\s*(?::|h)\s*(\d{2})(?!\d)/) ?? t.match(/(?<!\d)(\d{1,2})\s*h(?:s|rs?|oras?)?\b/) ?? t.match(/\bas\s*(\d{1,2})(?!\d)/);
  if (m && +m[1] < 24 && +(m[2] ?? 0) < 60) return `${m[1].padStart(2, "0")}:${m[2] ?? "00"}`;
  return t.match(/\b(?:de|pela|a) (manha|tarde|noite)\b/)?.[1].replace("manha", "manhã") ?? "";
}

function extras(stay: Stay, texts: string[]): Extra[] {
  const texto = texts.join(" / "), dates = datesOf(texto, stay), quando = timeOf(texto);
  if (!dates.length) return [{ ...stay, dia: null, quando, texto, aviso: "Dia não anotado" }];
  return dates.map((dia) => ({ ...stay, dia, quando, texto, aviso: dia < stay.entrada || dia > stay.saida ? "Data fora da estadia: confira na planilha" : "" }));
}

const byApto = (a: Stay, b: Stay) => a.apto.localeCompare(b.apto, "pt-BR", { numeric: true });
const byDay = (a: Extra, b: Extra) => (a.dia ?? a.entrada).localeCompare(b.dia ?? b.entrada) || (a.quando || "99").localeCompare(b.quando || "99") || byApto(a, b);

// Tudo do período [from, to]. Um item sem dia, ou com data fora da estadia, aparece se a estadia passa pelo período.
export function estada(months: MonthRooms[], from: string, to: string) {
  const all = stays(months);
  const inside = (d: string) => d >= from && d <= to;
  const here = (x: Extra) => (x.dia && inside(x.dia)) || ((!x.dia || x.aviso) && x.entrada <= to && x.saida >= from);
  const pick = (re: RegExp, x: Stay) => x.notas.filter((n) => re.test(fold(n)));
  const bolos: Extra[] = [], ornamentacoes: Extra[] = [], ocasioes: Extra[] = [];
  for (const x of all) {
    const cake = pick(CAKE, x), decor = pick(DECOR, x), occasion = pick(OCCASION, x);
    if (cake.length || x.bolo) bolos.push(...extras(x, cake).filter(here));
    if (decor.length) ornamentacoes.push(...extras(x, decor).filter(here));
    else if (occasion.length) ocasioes.push(...extras(x, occasion).filter(here));
  }
  const chegadas = all.filter((x) => inside(x.entrada)).sort((a, b) => a.entrada.localeCompare(b.entrada) || byApto(a, b)).map((x) => ({
    ...x, tags: [(x.bolo || pick(CAKE, x).length) && "Bolo", pick(DECOR, x).length && "Ornamentação", pick(OCCASION, x).length && "Data especial"].filter(Boolean) as string[],
  }));
  // Linhas com apto e recibo, mas sem nome ou sem período legível: ficam fora das listas e são avisadas pela aba.
  const known = new Set(all.map((x) => x.recibo).filter(Boolean));
  const semPeriodo = months.flatMap(({ m, y, loose }) => loose.flatMap((l) => {
    const t = l.tab.match(/(\d{1,2})\s*a\s*(\d{1,2})/i);
    if (!t || known.has(l.recibo)) return [];
    const a = isoDate(y, m, +t[1]), b = isoDate(y, +t[2] < +t[1] ? m + 1 : m, +t[2]);
    return a <= to && b >= from ? [l] : [];
  }));
  return { chegadas, bolos: bolos.sort(byDay), ornamentacoes: ornamentacoes.sort(byDay), ocasioes: ocasioes.sort(byDay), semPeriodo };
}

const br = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");
const people = (x: Stay) => [x.a && `${x.a} adulto(s)`, x.s && `${x.s} extra(s)`, x.cm && `${x.cm} criança(s) C+`, x.cmenos && `${x.cmenos} criança(s) C-`].filter(Boolean).join(", ");

// Versão em texto para a conversa com o agente: chegadas dos dias pedidos, bolos e ornamentações do período todo.
export function estadaText(r: ReturnType<typeof estada>, days: string[], from: string, to: string, maxChars = 12000): string {
  const who = (x: Stay) => `Apto ${x.apto} | ${x.cliente} | ${br(x.entrada)} a ${br(x.saida)}`;
  const item = (x: Extra) => `- ${x.dia ? br(x.dia) : "dia não anotado"}${x.quando ? ` ${x.quando}` : ""} | ${who(x)} | ${x.texto || "sem detalhes na observação"}${x.aviso && x.dia ? ` | ATENÇÃO: ${x.aviso}` : ""}`;
  const list = (title: string, items: string[]) => `${title}: ${items.length}.${items.length ? "\n" + items.join("\n") : ""}`;
  const period = `${br(from)} a ${br(to)}`;
  const text = [
    list(`Bolos de ${period}`, r.bolos.map(item)),
    list(`Ornamentações de ${period}`, r.ornamentacoes.map(item)),
    list(`Datas especiais sem ornamentação anotada, de ${period}`, r.ocasioes.map(item)),
    r.semPeriodo.length ? list("Reservas sem nome ou sem período legível na planilha (não entram nas contagens)", r.semPeriodo.map((l) => `- Apto ${l.apto} | ${l.cliente || "sem nome"} | aba ${l.tab}`)) : "",
    ...days.map((d) => list(`Chegadas em ${br(d)} (quartos)`, r.chegadas.filter((x) => x.entrada === d)
      .map((x) => `- ${[who(x), people(x), x.notas.join(" / "), x.apagar && `a pagar ${x.apagar}`].filter(Boolean).join(" | ")}`))),
  ].filter(Boolean).join("\n\n");
  return text.length > maxChars ? text.slice(0, maxChars) + "\n(lista cortada por tamanho; os totais estão completos)" : text;
}
