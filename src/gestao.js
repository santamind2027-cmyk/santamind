// Agente de Gerenciamento: cartas de crédito, remarcações e estornos, direto das planilhas do Drive.
// Não usa IA e só lê: para corrigir um dado, a pessoa abre a planilha pelo link.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Endereço da tela (#hash) de cada função.
export const GESTAO = {
  cartas: {
    kind: 'cartas', title: 'Cartas de crédito', menu: 'Ver quais estão válidas, vencendo, agendadas, usadas ou vencidas.',
    desc: 'As cartas da planilha do Drive, com a validade calculada pela data de emissão. Esta tela não usa IA e não altera a planilha.',
    find: 'Hóspede, CPF, número da carta ou observação',
  },
  remarcacoes: {
    kind: 'remarcacoes', title: 'Remarcações', menu: 'Reservas marcadas como remarcação no rooming list.',
    desc: 'Reservas com “remarcação” na observação do rooming list. Esta tela não usa IA e não altera a planilha.',
    find: 'Hóspede, apto ou recibo',
  },
  estornos: {
    kind: 'estornos', title: 'Estornos', menu: 'Reservas com crédito do hóspede ou estorno anotado.',
    desc: 'Possíveis estornos: reservas com À PAGAR negativo (crédito do hóspede) ou com “estorno” na observação do rooming list. Confira antes de devolver. Esta tela não usa IA e não altera a planilha.',
    find: 'Hóspede, apto ou recibo',
  },
};
const STATUS = {
  abertas: ['Em aberto', (c) => ['valida', 'vence', 'agendada', 'conferir'].includes(c.situacao)],
  vence: ['Vencem em 60 dias', (c) => c.situacao === 'vence'],
  utilizada: ['Utilizadas', (c) => c.situacao === 'utilizada'],
  vencida: ['Vencidas sem uso', (c) => c.situacao === 'vencida'],
  todas: ['Todas', () => true],
};
const LABEL = { valida: ['Válida', 'on'], vence: ['Vence em breve', 'warn'], agendada: ['Agendada', 'on'], utilizada: ['Utilizada', 'mute'], vencida: ['Vencida', 'off'], conferir: ['Conferir validade', 'warn'] };

let ready = false, cur = null, seq = 0, open = 'abertas';
const cache = {}; // resposta de cada consulta, para trocar de aba sem reler a planilha

// Valores do rooming list chegam como "R$ 1,238.12", "-R$ 205.60" ou "R$217,00": o último separador é o decimal.
function toNumber(v) {
  const t = String(v ?? '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(t)) return null;
  const m = t.match(/^(.*)[.,](\d{1,2})$/);
  const n = Number((m ? m[1] : t).replace(/[.,]/g, '') + (m ? `.${m[2]}` : ''));
  return /^\s*[-(]|R\$\s*-/.test(v) ? -n : n;
}
const cash = (v) => { const n = toNumber(v); return n == null ? esc(v) : brl(n); };
const link = (f) => (f.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener">${esc(f.nome)}</a>` : esc(f.nome));
const match = (text) => fold($('gq').value).split(/\s+/).filter(Boolean).every((t) => fold(text).includes(t));
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const wrap = (head, rows, empty) => (rows.length ? `<div class="ctable-wrap"><table class="ctable"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="help">${empty}</p>`);

function drawCards(d) {
  const q = digits($('gq').value);
  const found = d.cartas.filter((c) => match(`${c.hospede} ${c.numero} ${c.cpf} ${c.valor} ${c.obs}`) || (q.length >= 4 && digits(c.cpf).includes(q)));
  const cards = Object.entries(STATUS).map(([k, [label, test]]) => {
    const list = found.filter(test), sum = list.reduce((s, c) => s + (c.reais || 0), 0);
    return `<button type="button" class="cstat${open === k ? ' on' : ''}" data-k="${k}" aria-pressed="${open === k}"><span>${label}</span><b>${list.length}</b><small>${brl(sum)} em valores</small></button>`;
  }).join('');
  const rows = found.filter(STATUS[open][1]).map((c) => {
    const [label, cls] = LABEL[c.situacao];
    return `<tr><td><b>${esc(c.numero || 'sem número')}</b><small>emitida ${br(c.emissao)}</small></td><td>${esc(c.hospede)}${c.cpf ? `<small>CPF ${esc(c.cpf)}</small>` : ''}</td>
      <td>${c.valor ? esc(c.valor) : '<span class="pwarn">não preenchido</span>'}</td><td>${br(c.vence)}</td><td><span class="kst ${cls}">${label}</span></td>
      <td>${br(c.checkin)}${c.slip ? `<small>slip ${esc(c.slip)}</small>` : ''}</td><td>${esc(c.obs)}</td></tr>`;
  });
  return `<p class="help">Fonte: ${link(d.arquivo)}. Conta como utilizada a carta com check-in que já passou ou com “utilizou” na observação. Os valores não somam cartas de diárias nem de desconto.</p>
    <div class="cstats">${cards}</div>${wrap('<th>Carta</th><th>Hóspede</th><th>Valor ou diárias</th><th>Vence em</th><th>Situação</th><th>Check-in</th><th>Observação</th>', rows, 'Nenhuma carta aqui.')}`;
}

function drawBookings(d, refunds) {
  const list = d.reservas.filter((x) => match(`${x.cliente} ${x.apto} ${x.recibo} ${x.obs}`));
  const credit = list.reduce((s, x) => s + Math.min(0, toNumber(x.apagar) || 0), 0);
  const rows = list.map((x) => `<tr><td><b>${esc(x.apto)}</b><small>${esc(x.tipo)}</small></td><td>${esc(x.cliente)}</td><td>${br(x.entrada)} a ${br(x.saida)}</td><td>${esc(x.recibo)}</td>
    <td class="pnum">${cash(x.pago)}</td><td class="pnum">${cash(x.apagar)}${toNumber(x.apagar) < 0 ? '<small>crédito do hóspede</small>' : ''}${x.carta ? `<small>já tem a carta ${esc(x.carta)}</small>` : ''}</td><td>${esc(x.obs)}</td></tr>`);
  let h = '';
  if (d.planilha) {
    h += `<h3 class="csub">Planilha ${link(d.planilha.arquivo)}</h3>` + d.planilha.tabelas.map((t) => `${d.planilha.tabelas.length > 1 ? `<p class="help">Aba ${esc(t.aba)}</p>` : ''}${wrap(t.colunas.map((c) => `<th>${esc(c)}</th>`).join(''),
      t.linhas.filter((l) => match(l.join(' '))).map((l) => `<tr>${l.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`), 'Nenhuma linha encontrada.')}`).join('') + '<h3 class="csub">No rooming list</h3>';
  }
  h += `<p class="help">Fonte: ${d.arquivos.map(esc).join(', ')}.${d.faltando.length ? ` Sem arquivo no Drive: ${d.faltando.map(esc).join(', ')}.` : ''}</p>
    <p><b>${list.length} quarto(s)</b>${refunds && credit ? ` · ${brl(-credit)} em crédito de hóspedes` : ''}</p>`;
  return h + wrap('<th>Apto</th><th>Cliente</th><th>Período</th><th>Recibo</th><th class="pnum">Pago</th><th class="pnum">À pagar</th><th>Observação</th>', rows, 'Nenhuma reserva encontrada neste período.');
}

function draw() {
  const d = cache[key()];
  if (d) $('gout').innerHTML = cur === 'cartas' ? drawCards(d) : drawBookings(d, cur === 'estornos');
}
const key = () => (cur === 'cartas' ? cur : `${cur}|${$('gmonth').value}|${$('gspan').value}`);

async function load(fresh) {
  const k = key(), n = ++seq;
  if (fresh) delete cache[k];
  if (!cache[k]) {
    $('gout').innerHTML = ''; $('gmsg').textContent = 'Abrindo a planilha no Drive…';
    try {
      const [year, month] = $('gmonth').value.split('-').map(Number);
      const d = await api.gestaoCall(GESTAO[cur].kind, cur === 'cartas' ? {} : { year, month, months: Number($('gspan').value) });
      cache[k] = d;
    } catch (e) { if (n === seq) $('gmsg').textContent = e.message; return; }
    if (n !== seq) return; // a pessoa já trocou de aba ou de mês
  }
  $('gmsg').textContent = '';
  draw();
}

export function openGestao(hash) {
  if (!ready) {
    ready = true;
    $('gmonth').value = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(0, 7);
    $('gspan').value = '3';
    $('gfilter').addEventListener('submit', (e) => { e.preventDefault(); load(true); });
    $('gmonth').addEventListener('change', () => { if ($('gmonth').value) load(); });
    $('gspan').addEventListener('change', () => load());
    $('gq').addEventListener('input', draw);
    $('gout').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { open = b.dataset.k; draw(); } });
  }
  if (cur !== hash) $('gq').value = '';
  cur = hash;
  const g = GESTAO[hash];
  $('gtitle').textContent = g.title; $('gdesc').textContent = g.desc; $('gq').placeholder = g.find;
  $('gtabs').innerHTML = Object.entries(GESTAO).map(([h, x]) => `<a href="#${h}"${h === hash ? ' class="on" aria-current="page"' : ''}>${x.title}</a>`).join('');
  document.querySelectorAll('#gestaoView .gper').forEach((el) => { el.hidden = hash === 'cartas'; });
  load();
}
