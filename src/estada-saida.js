// Agente de Estada: planilha Excel das chegadas e folha para imprimir (chegadas, bolos e ornamentações).
import { toNumber } from './gestao.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const br = (iso) => iso.split('-').reverse().join('/');

const COLS = [
  ['Apto', 9, (x) => x.apto], ['Tipo', 18, (x) => x.tipo], ['Hóspede', 34, (x) => x.cliente], ['Recibo', 14, (x) => x.recibo],
  ['Entrada', 12, (x) => day(x.entrada)], ['Saída', 12, (x) => day(x.saida)],
  ['Adultos', 9, (x) => x.a], ['Extras', 9, (x) => x.s], ['Crianças C+', 12, (x) => x.cm], ['Crianças C-', 12, (x) => x.cmenos],
  ['Cama', 10, (x) => x.cama], ['Hora', 10, (x) => x.hora], ['Observações', 60, (x) => ({ value: x.notas.join(' / '), wrap: true })],
  ['À pagar', 14, (x) => money(x.apagar)], ['Bolo', 12, (x) => money(x.bolo)],
];
const day = (iso) => ({ value: new Date(`${iso}T00:00:00Z`), format: 'dd/mm/yyyy', align: 'left' });
// Valor em dinheiro vira número, para somar no Excel; outro texto na coluna fica como está.
const money = (v) => { const n = /^[\sR$\d.,()-]*$/.test(v) ? toNumber(v) : null; return n == null ? v : { value: n, format: '"R$" #,##0.00' }; };
const cell = (v) => { const c = v !== null && typeof v === 'object' ? v : { value: v }; return c.value === '' || c.value == null ? null : { alignVertical: 'top', ...c }; };

// Baixa o rooming list de chegada do dia. A biblioteca só é carregada quando a pessoa pede o arquivo.
export async function exportArrivals(list, date, loose) {
  const { default: writeExcel } = await import('write-excel-file/browser');
  const total = (k) => list.reduce((s, x) => s + x[k], 0);
  const bold = (value) => ({ value, fontWeight: 'bold' });
  const data = [
    [{ value: `Chegadas de ${br(date)}`, fontWeight: 'bold', fontSize: 14 }],
    COLS.map(([value]) => ({ value, fontWeight: 'bold', backgroundColor: '#00142F', textColor: '#FFFFFF' })),
    ...list.map((x) => COLS.map(([, , get]) => cell(get(x)))),
    [bold('Total'), null, bold(`${list.length} quarto(s)`), null, null, null, ...['a', 's', 'cm', 'cmenos'].map((k) => bold(total(k)))],
    ...(loose.length ? [[bold('Fora da lista, sem nome ou sem período legível na planilha:')], ...loose.map((x) => [cell(x.apto), null, cell(x.cliente || 'sem nome'), cell(x.recibo), cell(`aba ${x.tab}`)])] : []),
  ];
  await writeExcel(data, { sheet: `Chegadas ${br(date).replace(/\//g, '-')}`, columns: COLS.map(([, width]) => ({ width })), orientation: 'landscape', stickyRowsCount: 2 })
    .toFile(`Chegadas ${date}.xlsx`);
}

const CSS = `*{box-sizing:border-box}body{margin:0;padding:12mm;font:10pt/1.35 Arial,sans-serif;color:#000;background:#fff}
.bar{margin:0 0 8mm}.bar button{font:700 15px Arial,sans-serif;min-height:44px;padding:0 18px;border:0;border-radius:10px;background:#BEE123;color:#00142F;cursor:pointer}
h1{font-size:17pt;margin:0 0 1mm}h3{font-size:12pt;margin:6mm 0 2mm;break-after:avoid}p{margin:0 0 2mm}.sub{color:#333}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #777;padding:1.5mm 2mm;text-align:left;vertical-align:top}th{background:#e6e8ec}
thead{display:table-header-group}tr{break-inside:avoid}td small{display:block;font-size:8pt;color:#333}td.obs{width:34%}
.kst{display:inline-block;border:1px solid #000;border-radius:3px;padding:0 1.5mm;margin-right:1.5mm;font-size:8pt;font-weight:700}
.pwarn{font-weight:700}
.compact{font-size:8.5pt;line-height:1.2}.compact h1{font-size:13pt}.compact h3{font-size:10.5pt;margin:2mm 0 1.5mm}.compact p{margin:0 0 1mm}
.compact th,.compact td{padding:.7mm 1.2mm}.compact .obs{width:auto}
.tight{font-size:8pt;line-height:1.1}.tight h1{display:inline;font-size:11pt;margin-right:3mm}.tight .sub{display:inline}.tight h3{font-size:9.5pt;margin:1mm 0}.tight th,.tight td{padding:.25mm 1.2mm}
.nw{white-space:nowrap}
@media print{body{padding:0}.bar{display:none}}`;

// compact: uma linha por quarto. tight: letra um pouco menor, para um dia cheio caber em uma página.
// Abre a folha A4 em outra janela e chama a impressão. body já vem com os textos protegidos. Devolve false se o navegador bloqueou.
export function printSheet({ title, sub, body, compact, tight }) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const now = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:A4 portrait;margin:${compact ? '7mm' : '12mm'}}${CSS}</style></head><body${compact ? ` class="compact${tight ? ' tight' : ''}"` : ''}>
    <div class="bar"><button type="button" id="imp">Imprimir ou salvar em PDF</button></div>
    <h1>${esc(title)}</h1><p class="sub">Hotel Santa Bárbara. ${esc(sub)} Impresso em ${esc(now)}.</p>${body}</body></html>`);
  w.document.close();
  w.document.getElementById('imp').addEventListener('click', () => w.print());
  setTimeout(() => w.print(), 200);
  return true;
}
