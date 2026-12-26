// Agente de Gerenciamento: cartas de crédito, remarcações e estornos, direto das planilhas do Drive.
// Não usa IA. Cartas e remarcações são criadas e editadas aqui e gravadas na planilha; em estornos,
// o hub só cria as colunas da planilha em branco e depois lê.
import * as api from './api.js';
import { abrirCarta, cartaFalta } from './carta.js';
import { fillForm, readForm, rebookHead, rebookRows, statusOf, textOf } from './remarcacoes.js';
import { caixas, juntar, limpar, marcadas, separar } from './condicoes.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const br = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Endereço da tela (#hash) de cada função.
export const GESTAO = {
  cartas: {
    kind: 'cartas', title: 'Cartas de crédito', menu: 'Criar, imprimir e acompanhar',
    desc: 'As cartas da planilha do Drive, com a validade calculada pela data de emissão. O que você salva aqui é gravado na própria planilha. Esta tela não usa IA.',
    find: 'Hóspede, CPF, número da carta ou observação',
  },
  remarcacoes: {
    kind: 'remarcacoes', title: 'Remarcações', menu: 'Lançar, editar e acompanhar',
    desc: 'Os pedidos da planilha Remarcações do Drive, por situação. O que você salva aqui é gravado na própria planilha. Esta tela não usa IA.',
    find: 'Hóspede, recibo ou qualquer palavra', cols: 'NÚMERO DO PEDIDO, DATA DO PEDIDO, NOME DO HÓSPEDE, RECIBO, CHECK-IN ANTERIOR, CHECK-OUT ANTERIOR, NOVO CHECK-IN, NOVO CHECK-OUT, VALOR PAGO, DIFERENÇA, SITUAÇÃO e OBSERVAÇÃO',
    note: 'Reservas com “remarcação” na observação do rooming list, para ver se alguma ficou fora da planilha.',
  },
  estornos: {
    kind: 'estornos', title: 'Estornos', menu: 'Pedidos e situação',
    desc: 'Os pedidos da planilha Estornos do Drive, por situação. Esta tela não usa IA e não altera os pedidos.',
    find: 'Hóspede, recibo ou qualquer palavra', cols: 'DATA DO PEDIDO, NOME DO HÓSPEDE, RECIBO, VALOR, MOTIVO, FORMA DE DEVOLUÇÃO, PRAZO, DATA DO ESTORNO, SITUAÇÃO e OBSERVAÇÃO',
    note: 'Reservas com À PAGAR negativo (crédito do hóspede) ou “estorno” na observação do rooming list, para ver se alguma ficou fora da planilha. Confira antes de devolver.',
  },
};
const STATUS = {
  abertas: ['Em aberto', (c) => ['valida', 'vence', 'agendada', 'conferir'].includes(c.situacao)],
  vence: ['Vencem em 60 dias', (c) => c.situacao === 'vence'],
  utilizada: ['Utilizadas', (c) => c.situacao === 'utilizada'],
  vencida: ['Vencidas sem uso', (c) => c.situacao === 'vencida'],
  cancelada: ['Canceladas', (c) => c.situacao === 'cancelada'],
  todas: ['Todas', () => true],
};
const LABEL = { valida: ['Válida', 'on'], vence: ['Vence em breve', 'warn'], agendada: ['Agendada', 'on'], utilizada: ['Utilizada', 'mute'], vencida: ['Vencida', 'off'], cancelada: ['Cancelada', 'off'], conferir: ['Conferir validade', 'warn'] };

let ready = false, cur = null, seq = 0, open = 'abertas', pick = '';
const cache = {}; // resposta de cada consulta, para trocar de aba sem reler a planilha

// Valores do rooming list chegam como "R$ 1,238.12", "-R$ 205.60" ou "R$217,00": o último separador é o decimal.
export function toNumber(v) {
  const t = String(v ?? '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(t)) return null;
  const m = t.match(/^(.*)[.,](\d{1,2})$/);
  const n = Number((m ? m[1] : t).replace(/[.,]/g, '') + (m ? `.${m[2]}` : ''));
  return /^\s*[-(]|R\$\s*-/.test(v) ? -n : n;
}
export const cash = (v) => { const n = toNumber(v); return n == null ? esc(v) : brl(n); };
const link = (f) => (f.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener">${esc(f.nome)}</a>` : esc(f.nome));
const match = (text) => fold($('gq').value).split(/\s+/).filter(Boolean).every((t) => fold(text).includes(t));
const digits = (s) => String(s ?? '').replace(/\D/g, '');
const wrap = (head, rows, empty) => (rows.length ? `<div class="ctable-wrap"><table class="ctable"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : `<p class="help">${empty}</p>`);

const FIELDS = ['emissao', 'numero', 'hospede', 'cpf', 'validade', 'valor', 'checkin', 'slip', 'obs'];
const target = (c) => ({ aba: c.aba, linha: c.linha, antes: Object.fromEntries(FIELDS.map((k) => [k, c[k] ?? ''])) });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const MARKED = /(^|\|)\s*(CANCELADA|UTILIZADA) em \d/; // marca feita pelo hub, que dá para desfazer
let conds = []; // condições de uso cadastradas: { id, text }
let editing = null; // carta aberta no formulário; null é uma carta nova

function openCard(c) {
  editing = c;
  const f = $('gcard'), v = c ? target(c).antes : { numero: cache.cartas.proximo, emissao: today(), validade: '1 ano' };
  FIELDS.forEach((k) => { f.elements[k].value = v[k] ?? ''; });
  const { escolhidas, resto } = separar(v.obs);
  f.elements.obs.value = resto;
  caixas(document, $('gcardConds'), conds.map((x) => x.text), escolhidas);
  $('gcardTitle').textContent = c ? `Editar a carta ${c.numero || 'sem número'} de ${c.hospede}` : 'Nova carta de crédito';
  $('gcardMsg').textContent = ''; f.hidden = false;
  f.scrollIntoView({ block: 'nearest' }); f.elements.hospede.focus();
}
const closeCard = () => { $('gcard').hidden = true; editing = null; };

async function saveCard(e) {
  e.preventDefault();
  const f = e.target, b = e.submitter || f.querySelector('[type=submit]'), was = editing;
  const carta = Object.fromEntries(FIELDS.map((k) => [k, f.elements[k].value.trim()]));
  // Sem mudança nas condições nem na observação, o texto da planilha fica exatamente como estava.
  const antes = separar(was?.obs), escolhidas = marcadas($('gcardConds'));
  carta.obs = was && carta.obs === antes.resto && [...escolhidas].sort().join(';') === [...antes.escolhidas].sort().join(';') ? was.obs : juntar(escolhidas, carta.obs);
  if (carta.obs.length > 1000) { $('gcardMsg').textContent = 'As condições e a observação juntas passam de 1.000 letras. Encurte a observação.'; return; }
  b.disabled = true; $('gcardMsg').textContent = '';
  try {
    cache.cartas = await api.saveCard(carta, was ? target(was) : null);
    closeCard();
    if (cur === 'cartas') { $('gmsg').textContent = `Carta ${carta.numero} de ${carta.hospede} salva na planilha. Para imprimir, clique em Gerar carta na linha dela.`; draw(); }
  } catch (x) { $('gcardMsg').textContent = x.message; }
  b.disabled = false;
}

async function markCard(c, marca, b) {
  const who = `a carta ${c.numero || 'sem número'} de ${c.hospede}`;
  let why = '';
  if (marca === 'cancelada' && c.situacao === 'cancelada') { // cancelada antes, só marcada na planilha
    if (!confirm(`Tirar ${who} da planilha do Drive?\nEla fica guardada aqui no hub, em Canceladas, de onde pode ser reativada.`)) return;
    why = c.obs.match(/CANCELADA em [\d/]+: ([^|]*)/)?.[1] ?? '';
  } else if (marca === 'cancelada') {
    why = prompt(`Cancelar ${who}?\nEla sai da planilha do Drive e fica guardada aqui no hub, em Canceladas, de onde pode ser reativada.\n\nMotivo (opcional):`);
    if (why === null) return;
  } else if (!confirm(marca === 'utilizada' ? `Marcar ${who} como utilizada?` : `Reativar ${who}?`)) return;
  b.disabled = true; $('gmsg').textContent = 'Gravando na planilha…';
  try {
    cache.cartas = await (c.guardada ? api.restoreCard(c.guardada) : api.markCard(target(c), marca, why.trim()));
    closeCard();
    if (cur === 'cartas') { $('gmsg').textContent = `Pronto: ${who} foi ${marca === 'reativar' ? 'reativada e voltou para a planilha' : marca === 'cancelada' ? 'cancelada e saiu da planilha' : 'marcada como utilizada'}.`; draw(); }
  } catch (x) { if (cur === 'cartas') $('gmsg').textContent = x.message; b.disabled = false; }
}

function printCard(c) {
  const falta = cartaFalta(c);
  if (falta.length) $('gmsg').textContent = `Para gerar a carta de ${c.hospede}, preencha na planilha: ${falta.join(', ')}.`;
  else $('gmsg').textContent = abrirCarta(c, conds.map((x) => x.text)) ? '' : 'O navegador bloqueou a janela. Libere pop-ups para o hub e tente de novo.';
}

// Lista de condições de uso, que toda a equipe pode mudar.
async function loadConds() {
  try { conds = await api.loadConditions(); $('gcondMsg').textContent = ''; } catch (e) { $('gcondMsg').textContent = e.message; }
  $('gcondList').innerHTML = conds.map((x) => `<li><span>${esc(x.text)}</span><button type="button" class="btn mini" data-cond="edit" data-id="${x.id}">Editar</button><button type="button" class="btn mini kdanger" data-cond="del" data-id="${x.id}">Excluir</button></li>`).join('') || '<li>Nenhuma condição cadastrada.</li>';
}
async function changeCond(run, done) {
  try { await run(); await loadConds(); $('gcondMsg').textContent ||= done; return true; } catch (e) { $('gcondMsg').textContent = e.message; return false; }
}
async function addCond(e) {
  e.preventDefault();
  const text = limpar($('gcondNew').value);
  if (await changeCond(() => api.saveCondition(null, text), 'Condição cadastrada.')) $('gcondNew').value = '';
}
function condAction(b) {
  const x = conds.find((c) => String(c.id) === b.dataset.id);
  if (b.dataset.cond === 'edit') {
    const text = limpar(prompt('Texto da condição (as cartas já salvas não mudam):', x.text) ?? '');
    if (text && text !== x.text) changeCond(() => api.saveCondition(x.id, text), 'Condição alterada.');
  } else if (confirm(`Excluir “${x.text}” da lista?\nAs cartas já salvas com ela não mudam.`)) changeCond(() => api.deleteCondition(x.id), 'Condição excluída.');
}

function cardActions(c, i, canEdit) {
  const btn = (a, t, cls = '') => `<button type="button" class="btn mini${cls}" data-act="${a}" data-i="${i}">${t}</button>`;
  const done = c.situacao === 'utilizada' || c.situacao === 'cancelada';
  if (c.guardada && canEdit) return `<td class="gacts">${btn('print', 'Gerar carta')}${btn('reativar', 'Reativar')}</td>`;
  if (!canEdit) return `<td class="gacts">${btn('print', 'Gerar carta')}</td>`;
  return `<td class="gacts">${btn('print', 'Gerar carta')}${btn('edit', 'Editar')}${done ? (MARKED.test(c.obs) ? btn('reativar', 'Reativar') : '') + (c.situacao === 'cancelada' ? btn('cancelada', 'Tirar da planilha', ' kdanger') : '') : btn('utilizada', 'Utilizada') + btn('cancelada', 'Cancelar', ' kdanger')}</td>`;
}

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
      <td>${br(c.checkin)}${c.slip ? `<small>slip ${esc(c.slip)}</small>` : ''}</td><td>${esc(c.obs)}</td>${cardActions(c, d.cartas.indexOf(c), d.editar.ok)}</tr>`;
  });
  return `<div class="gtop"><p class="help">Fonte: ${link(d.arquivo)}. Conta como utilizada a carta com check-in que já passou ou com “utilizada” na observação. Os valores não somam cartas de diárias nem de desconto.</p>${d.editar.ok ? '<button type="button" class="btn pri" data-act="new">Nova carta</button>' : ''}</div>
    ${d.editar.ok ? '' : `<p class="help pwarn">${esc(d.editar.motivo)}</p>`}
    <div class="cstats">${cards}</div>${wrap(`<th>Carta</th><th>Hóspede</th><th>Valor ou diárias</th><th>Vence em</th><th>Situação</th><th>Check-in</th><th>Observação</th><th>Ações</th>`, rows, 'Nenhuma carta aqui.')}`;
}

// Planilha de estornos ou remarcações: totais pela coluna SITUAÇÃO e valores pela coluna VALOR.
function drawSheet(d) {
  const g = GESTAO[cur];
  if (!d.planilha) {
    return `<h3 class="csub">A planilha ${esc(g.title)} ainda não foi encontrada</h3><p class="help">Crie no Drive uma Planilha Google com “${esc(g.title)}” no nome, na pasta Pendências ou solta na pasta ${esc(d.pasta || 'do hub')}, e compartilhe a pasta como Editor com a conta Google conectada ao hub. Pode deixar em branco: o hub cria as colunas. Depois clique em Atualizar.</p>`;
  }
  if (d.planilha.vazia) {
    return `<h3 class="csub">A planilha ${link(d.planilha.arquivo)} está em branco</h3><p class="help">O hub pode criar as colunas nela: ${esc(g.cols)}. As datas, os valores e a lista de situações já ficam prontos para preencher.</p>
      ${d.planilha.motivo ? `<p class="help pwarn">${esc(d.planilha.motivo)}</p>` : '<div class="brow"><button type="button" class="btn pri" data-cols>Criar as colunas na planilha</button></div>'}`;
  }
  const falta = !d.planilha.semPedido || d.planilha.motivo ? '' : '<div class="brow"><button type="button" class="btn" data-cols>Incluir a coluna NÚMERO DO PEDIDO</button></div>';
  if (d.planilha.pedidos) return falta + drawRebooks(d.planilha);
  const rows = d.planilha.tabelas.flatMap((t) => {
    const st = t.colunas.findIndex((c) => /situac|status/.test(fold(c))), val = t.colunas.findIndex((c) => /^valor/.test(fold(c)));
    return t.linhas.map((l) => ({ t, l, val, st: st < 0 ? '' : l[st].trim() || 'Sem situação' }));
  }).filter((r) => match(r.l.join(' ')));
  const groups = new Map([['', { label: 'Todos', list: rows }]]);
  rows.forEach((r) => { const k = fold(r.st); if (k) { if (!groups.has(k)) groups.set(k, { label: r.st, list: [] }); groups.get(k).list.push(r); } });
  if (!groups.has(pick)) pick = '';
  const hasValue = rows.some((r) => r.val >= 0);
  const cards = [...groups].map(([k, x]) => `<button type="button" class="cstat${pick === k ? ' on' : ''}" data-s="${esc(k)}" aria-pressed="${pick === k}"><span>${esc(x.label)}</span><b>${x.list.length}</b>${hasValue ? `<small>${brl(x.list.reduce((s, r) => s + (toNumber(r.l[r.val]) || 0), 0))}</small>` : ''}</button>`).join('');
  const money = (c) => /^(valor|diferenca)/.test(fold(c));
  const tables = d.planilha.tabelas.map((t) => `${d.planilha.tabelas.length > 1 ? `<h3 class="csub">${esc(t.aba)}</h3>` : ''}${wrap(t.colunas.map((c) => `<th${money(c) ? ' class="pnum"' : ''}>${esc(c)}</th>`).join(''),
    groups.get(pick).list.filter((r) => r.t === t).map(({ l }) => `<tr>${l.map((c, i) => (money(t.colunas[i]) ? `<td class="pnum">${cash(c)}</td>` : `<td>${esc(c)}</td>`)).join('')}</tr>`), 'Nenhuma linha aqui.')}`).join('');
  return `<p class="help">Fonte: ${link(d.planilha.arquivo)}. Para incluir ou corrigir, abra a planilha e depois clique em Atualizar.</p><div class="cstats">${cards}</div>${tables || '<p class="help">Não achei o cabeçalho da planilha. A primeira linha precisa ter o nome das colunas.</p>'}`;
}

function drawRebooks({ arquivo, pedidos: p }) {
  const found = p.itens.filter((x) => match(textOf(x))), groups = new Map([['', { label: 'Todos', list: found }], ...p.situacoes.map((s) => [fold(s), { label: s[0] + s.slice(1).toLowerCase(), list: [] }])]);
  found.forEach((x) => { const s = statusOf(x), k = fold(s); if (!groups.has(k)) groups.set(k, { label: s, list: [] }); groups.get(k).list.push(x); });
  if (!groups.has(pick)) pick = '';
  const cards = [...groups].map(([k, x]) => `<button type="button" class="cstat${pick === k ? ' on' : ''}" data-s="${esc(k)}" aria-pressed="${pick === k}"><span>${esc(x.label)}</span><b>${x.list.length}</b><small>${brl(x.list.reduce((s, y) => s + (toNumber(y.form.valor) || 0), 0))}</small></button>`).join('');
  return `<div class="gtop"><p class="help">Fonte: ${link(arquivo)}. Os valores somam a coluna VALOR PAGO.</p>${p.ok ? '<button type="button" class="btn pri" data-rem="new">Nova remarcação</button>' : ''}</div>
    ${p.ok ? '' : `<p class="help pwarn">${esc(p.motivo)}</p>`}<div class="cstats">${cards}</div>${wrap(rebookHead(p), rebookRows(p, groups.get(pick).list, cash), 'Nenhuma remarcação aqui.')}`;
}

let rebook = null; // pedido aberto no formulário; null é um pedido novo
const closeRebook = () => { $('grem').hidden = true; rebook = null; };
function openRebook(x) {
  const f = $('grem');
  rebook = x;
  fillForm(f, cache.remarcacoes.planilha.pedidos, x, today());
  $('gremTitle').textContent = x ? `Editar a remarcação de ${x.form.hospede || 'hóspede sem nome'}` : 'Nova remarcação';
  $('gremMsg').textContent = ''; f.hidden = false;
  f.scrollIntoView({ block: 'nearest' }); f.elements.hospede.focus();
}
const rebookTarget = (x) => (x ? { linha: x.linha, antes: x.form } : null);
async function saveRebook(e) {
  e.preventDefault();
  const f = e.target, b = f.querySelector('[type=submit]'), was = rebook, form = readForm(f, was);
  b.disabled = true; $('gremMsg').textContent = '';
  try {
    cache.remarcacoes = await api.saveRebook(form, rebookTarget(was));
    closeRebook();
    if (cur === 'remarcacoes') { $('gmsg').textContent = `Remarcação de ${form.hospede} salva na planilha.`; draw(); }
  } catch (x) { $('gremMsg').textContent = x.message; }
  b.disabled = false;
}
async function markRebook(x, situacao, b) {
  const done = { CONFIRMADA: 'confirmada', CANCELADA: 'cancelada', PENDENTE: 'pendente' }[situacao], who = `a remarcação de ${x.form.hospede || 'hóspede sem nome'}`;
  if (!confirm(`Marcar ${who} como ${done}?${situacao === 'CANCELADA' ? '\nEla continua na planilha, só muda a situação.' : ''}`)) return;
  b.disabled = true; $('gmsg').textContent = 'Gravando na planilha…';
  try {
    cache.remarcacoes = await api.saveRebook({ ...x.form, situacao }, rebookTarget(x));
    closeRebook();
    if (cur === 'remarcacoes') { $('gmsg').textContent = `Pronto: ${who} está ${done}.`; draw(); }
  } catch (e) { if (cur === 'remarcacoes') $('gmsg').textContent = e.message; b.disabled = false; }
}

async function createCols(b) {
  const k = cur;
  b.disabled = true; $('gmsg').textContent = 'Gravando na planilha…';
  try {
    cache[k] = await api.createColumns(GESTAO[k].kind);
    if (cur === k) { $('gmsg').textContent = 'Pronto: as colunas estão na planilha.'; draw(); }
  } catch (e) { if (cur === k) $('gmsg').textContent = e.message; b.disabled = false; }
}

function drawBookings(d) {
  const list = d.reservas, credit = list.reduce((s, x) => s + Math.min(0, toNumber(x.apagar) || 0), 0);
  const rows = list.map((x) => `<tr><td><b>${esc(x.apto)}</b><small>${esc(x.tipo)}</small></td><td>${esc(x.cliente)}</td><td>${br(x.entrada)} a ${br(x.saida)}</td><td>${esc(x.recibo)}</td>
    <td class="pnum">${cash(x.pago)}</td><td class="pnum">${cash(x.apagar)}${toNumber(x.apagar) < 0 ? '<small>crédito do hóspede</small>' : ''}${x.carta ? `<small>já tem a carta ${esc(x.carta)}</small>` : ''}</td><td>${esc(x.obs)}</td></tr>`);
  return `<p class="help">Fonte: ${d.arquivos.map(esc).join(', ')}.${d.faltando.length ? ` Sem arquivo no Drive: ${d.faltando.map(esc).join(', ')}.` : ''}</p>
    <p><b>${list.length} quarto(s)</b>${cur === 'estornos' && credit ? ` · ${brl(-credit)} em crédito de hóspedes` : ''}</p>${wrap('<th>Apto</th><th>Cliente</th><th>Período</th><th>Recibo</th><th class="pnum">Pago</th><th class="pnum">À pagar</th><th>Observação</th>', rows, 'Nenhuma reserva encontrada neste período.')}`;
}

function draw() {
  const d = cache[cur];
  if (d) $('gout').innerHTML = cur === 'cartas' ? drawCards(d) : drawSheet(d);
}

async function load(fresh) {
  const k = cur, n = ++seq;
  if (fresh) { delete cache[k]; closeCard(); closeRebook(); }
  if (!cache[k]) {
    $('gout').innerHTML = ''; $('gmsg').textContent = 'Abrindo a planilha no Drive…';
    try { cache[k] = await api.gestaoCall(GESTAO[k].kind); }
    catch (e) { if (n === seq) $('gmsg').textContent = e.message; return; }
    if (n !== seq) return; // a pessoa já trocou de aba
  }
  $('gmsg').textContent = '';
  draw();
}

async function loadBookings() {
  const k = cur, [year, month] = $('gmonth').value.split('-').map(Number);
  $('gbook').innerHTML = ''; $('gbmsg').textContent = 'Lendo o rooming list…';
  try {
    const d = await api.gestaoCall(GESTAO[k].kind, { year, month, months: Number($('gspan').value) });
    if (k === cur) { $('gbmsg').textContent = ''; $('gbook').innerHTML = drawBookings(d); }
  } catch (e) { if (k === cur) $('gbmsg').textContent = e.message; }
}

export function openGestao(hash) {
  if (!ready) {
    ready = true;
    $('gmonth').value = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(0, 7);
    $('gspan').value = '3';
    $('gfilter').addEventListener('submit', (e) => { e.preventDefault(); load(true); });
    $('gperiod').addEventListener('submit', (e) => { e.preventDefault(); loadBookings(); });
    $('gq').addEventListener('input', draw);
    $('gcard').addEventListener('submit', saveCard);
    $('grem').addEventListener('submit', saveRebook);
    $('gremOff').addEventListener('click', closeRebook);
    $('gout').addEventListener('click', (e) => {
      const b = e.target.closest('[data-rem]'); if (!b) return;
      const x = cache.remarcacoes.planilha.pedidos.itens[b.dataset.i], a = b.dataset.rem;
      if (a === 'new') openRebook(null); else if (a === 'edit') openRebook(x); else markRebook(x, a, b);
    });
    $('gcardOff').addEventListener('click', closeCard);
    $('gcondForm').addEventListener('submit', addCond);
    $('gcondList').addEventListener('click', (e) => { const b = e.target.closest('[data-cond]'); if (b) condAction(b); });
    $('gout').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const c = cache.cartas.cartas[b.dataset.i], a = b.dataset.act;
      if (a === 'new') openCard(null); else if (a === 'edit') openCard(c); else if (a === 'print') printCard(c); else markCard(c, a, b);
    });
    $('gout').addEventListener('click', (e) => { const b = e.target.closest('[data-cols]'); if (b) createCols(b); });
    $('gout').addEventListener('click', (e) => { const b = e.target.closest('.cstat'); if (!b) return; if (cur === 'cartas') open = b.dataset.k; else pick = b.dataset.s; draw(); });
  }
  if (cur !== hash) { $('gq').value = ''; pick = ''; $('gbook').innerHTML = ''; $('gbmsg').textContent = ''; $('groom').open = false; closeCard(); closeRebook(); }
  cur = hash;
  const g = GESTAO[hash];
  $('gtitle').textContent = g.title; $('gdesc').textContent = g.desc; $('gq').placeholder = g.find;
  $('gtabs').innerHTML = Object.entries(GESTAO).map(([h, x]) => `<a href="#${h}"${h === hash ? ' class="on" aria-current="page"' : ''}>${x.title}</a>`).join('');
  $('gconds').hidden = hash !== 'cartas'; if (hash === 'cartas') loadConds();
  $('groom').hidden = !g.note; $('gnote').textContent = g.note || '';
  load();
}
