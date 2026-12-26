// Fechamento de caixa (agente de Estada): lança entradas e saídas direto na planilha do Drive. Não usa IA.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const typed = (n) => (n == null ? '' : n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const day = (n = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + n * 864e5));

export const CAIXA = {
  title: 'Fechamento de caixa', menu: 'Lançar, fechar e abrir',
  desc: 'Cada lançamento é gravado na hora na planilha de caixa do Drive. Esta tela não usa IA.',
};
// Descrições que se repetem nos caixas; a pessoa pode escrever qualquer outra.
const COMMON = { entrada: ['Relatório'], saida: ['Cartão', 'Garçons', 'Recreação', 'Músico', 'Adiantamento ', 'Extra ', 'Ajuda de custo '] };

let ready = false, data = null, editing = null, seq = 0, busy = false;

// "1.250,00", "1250,5", "1.250" e "1250.50" → número; o que não for valor vira null.
export function reais(v) {
  let t = v.replace(/R\$|\s/g, '');
  if (t.includes(',')) t = t.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}

const cents = (n) => Math.round(n * 100) / 100;
const result = (n) => (n === 0 ? 'Sem diferença' : `${n > 0 ? 'Sobra' : 'Falta'} de ${brl(Math.abs(n))}`);

function table(tipo, title, items, total) {
  const ok = data.editar.ok;
  const rows = items.map((x, i) => `<tr><td>${esc(x.desc) || '<span class="pwarn">sem descrição</span>'}</td>
    <td class="pnum">${x.valor === null ? `<span class="pwarn">${esc(x.texto) || 'sem valor'}</span>` : brl(x.valor)}</td>
    ${ok ? `<td class="gacts"><button type="button" class="btn mini" data-act="edit" data-t="${tipo}" data-i="${i}">Editar</button>${x.fundo ? '' : `<button type="button" class="btn mini kdanger" data-act="del" data-t="${tipo}" data-i="${i}">Apagar</button>`}</td>` : ''}</tr>`);
  const span = ok ? 3 : 2;
  return `<section><h3 class="csub">${title}</h3><div class="ctable-wrap"><table class="ctable"><thead><tr><th>Descrição</th><th class="pnum">Valor</th>${ok ? '<th>Ações</th>' : ''}</tr></thead>
    <tbody>${rows.join('') || `<tr><td colspan="${span}">Nada lançado.</td></tr>`}</tbody><tfoot><tr><td>Total</td><td class="pnum">${brl(total)}</td>${ok ? '<td></td>' : ''}</tr></tfoot></table></div></section>`;
}

function draw() {
  const d = data, t = d.totais;
  $('cxAba').innerHTML = d.abas.map((a) => `<option value="${esc(a)}"${a === d.aba ? ' selected' : ''}>${esc(a.replace(/\s+/g, ' ').trim())}</option>`).join('');
  const box = (label, value, note = '', cls = '') => `<div class="cstat"><span>${label}</span><b${cls && ` class="${cls}"`}>${value}</b><small>${note}</small></div>`;
  $('cxStats').innerHTML = box('Entradas', brl(t.entradas), 'com o fundo de caixa') + box('Saídas', brl(t.saidas)) + box('Previsto em caixa', brl(t.previsto), 'entradas menos saídas')
    + box('Valor contado', t.real === null ? 'Em aberto' : brl(t.real), t.real === null ? 'falta fechar' : '')
    + (t.real === null ? '' : box('Diferença', t.saldo === 0 ? 'Nenhuma' : brl(Math.abs(t.saldo)), t.saldo === 0 ? 'contado igual ao previsto' : t.saldo > 0 ? 'sobrou no caixa' : 'faltou no caixa', t.saldo === 0 ? '' : 'pwarn'));
  const f = d.fundoDiferente, name = d.arquivo.link ? `<a href="${esc(d.arquivo.link)}" target="_blank" rel="noopener">${esc(d.arquivo.nome)}</a>` : esc(d.arquivo.nome);
  $('cxLists').innerHTML = table('entrada', 'Entradas', d.entradas, t.entradas) + table('saida', 'Saídas', d.saidas, t.saidas);
  $('cxNote').innerHTML = [`Fonte: ${name}.`,
    d.editar.motivo ? `<span class="pwarn">${esc(d.editar.motivo)}</span>` : d.editar.ok ? '' : 'Caixa antigo, só para consulta. Para corrigir, abra a planilha.',
    f ? `<span class="pwarn">O fundo de caixa (${brl(f.fundo)}) é diferente do valor contado no caixa anterior (${brl(f.contado)}).</span>` : '',
    d.difere ? '<span class="pwarn">O valor previsto na planilha não bate com a soma dos lançamentos. Confira as fórmulas dela.</span>' : ''].filter(Boolean).join(' ');
  $('cxItem').hidden = $('cxSobra').hidden = $('cxClose').hidden = !d.editar.ok;
  $('cxNew').disabled = !d.atual || !d.editar.ok;
  $('cxNew').title = d.atual ? '' : 'Escolha o caixa mais novo para abrir o próximo.';
  $('cxClose').elements.real.value = typed(t.real);
  $('cxClose').querySelector('[type=submit]').textContent = t.real === null ? 'Fechar caixa' : 'Corrigir valor contado';
  $('cxSobra').elements.tipo.value = d.sobra < 0 ? 'falta' : 'sobra';
  $('cxSobra').elements.valor.value = d.sobra ? typed(Math.abs(d.sobra)) : '';
  diff();
}

function diff() {
  const n = reais($('cxClose').elements.real.value), p = data.totais.previsto;
  const gap = n === null ? 0 : cents(n - p), next = cents((data.sobra ?? 0) + gap), b = $('cxDiffAdd');
  b.hidden = !gap; b.dataset.v = next;
  b.textContent = next === 0 ? 'Tirar a sobra ou falta lançada' : `Lançar ${next > 0 ? 'sobra' : 'falta'} de ${brl(Math.abs(next))}`;
  $('cxDiff').textContent = `Previsto: ${brl(p)}.${n === null ? ' Digite quanto tem no caixa para ver a diferença.' : ` ${result(gap)}.`}`;
}

function edit(tipo, item) {
  const f = $('cxItem'), e = f.elements;
  editing = item ? { tipo, item } : null;
  e.tipo.disabled = !!item; e.desc.readOnly = !!item?.fundo;
  if (tipo) e.tipo.value = tipo;
  e.desc.value = item?.desc ?? ''; e.valor.value = typed(item?.valor);
  $('cxItemTitle').textContent = item ? 'Corrigir lançamento' : 'Novo lançamento';
  f.querySelector('[type=submit]').textContent = item ? 'Salvar' : 'Lançar'; $('cxItemOff').hidden = !item;
  hints();
}
const hints = () => { $('cxDesc').innerHTML = COMMON[$('cxItem').elements.tipo.value].map((x) => `<option value="${esc(x)}">`).join(''); };
const openForm = (on) => { $('cxOpen').hidden = !on; $('cxPick').hidden = on; };

async function load(aba) {
  const id = ++seq;
  $('cxMsg').textContent = 'Abrindo a planilha de caixa…';
  try {
    const d = await api.caixaCall('', aba ? { aba } : {});
    if (id !== seq) return;
    data = d; edit(); openForm(false); draw(); $('cxMsg').textContent = '';
  } catch (e) { if (id === seq) { $('cxMsg').textContent = e.message; if (data) $('cxAba').value = data.aba; } }
}

// Grava e redesenha com o que voltou da planilha. Um pedido por vez, para não lançar em dobro.
async function save(what, payload, done) {
  if (busy) return false;
  busy = true; const id = ++seq;
  $('caixaBox').querySelectorAll('button,select').forEach((b) => { b.disabled = true; });
  $('cxMsg').textContent = 'Gravando na planilha…';
  let ok = false;
  try {
    const d = await api.caixaCall(what, payload);
    ok = true;
    if (id === seq) { data = d; $('cxMsg').textContent = done(d); }
  } catch (e) { if (id === seq) $('cxMsg').textContent = e.message; }
  busy = false;
  $('caixaBox').querySelectorAll('button,select').forEach((b) => { b.disabled = false; });
  $('cxItem').elements.tipo.disabled = !!editing && !ok;
  const typedReal = $('cxClose').elements.real.value;
  draw();
  if (!ok) { $('cxClose').elements.real.value = typedReal; diff(); }
  return ok;
}

async function submitItem(e) {
  e.preventDefault();
  const f = $('cxItem').elements, valor = reais(f.valor.value), desc = f.desc.value.trim(), tipo = f.tipo.value, was = editing;
  if (valor === null) { $('cxMsg').textContent = 'Escreva o valor em reais, como 1.250,00.'; f.valor.focus(); return; }
  const old = was?.item;
  const ok = await save('lancar', { aba: data.aba, tipo, desc, valor, ...(old ? { linha: old.linha, antes: { desc: old.desc, valor: old.valor } } : {}) },
    () => `${old ? 'Corrigido' : tipo === 'entrada' ? 'Entrada lançada' : 'Saída lançada'}: ${desc}, ${brl(valor)}.`);
  if (ok) { edit(tipo); f.desc.focus(); } // já pronto para o próximo
}

async function remove(tipo, x) {
  if (!confirm(`Apagar da planilha o lançamento “${x.desc || 'sem descrição'}”${x.valor === null ? '' : `, de ${brl(x.valor)}`}?`)) return;
  if (await save('lancar', { aba: data.aba, tipo, linha: x.linha, antes: { desc: x.desc, valor: x.valor }, apagar: true }, () => `Apagado: ${x.desc || 'lançamento sem descrição'}.`)) edit(tipo);
}

async function submitClose(e) {
  e.preventDefault();
  const real = reais($('cxClose').elements.real.value);
  if (real === null) { $('cxDiff').textContent = 'Escreva o valor contado em reais, como 1.250,00.'; return; }
  await save('fechar', { aba: data.aba, real }, (d) => `Caixa fechado com ${brl(real)}. ${result(d.totais.saldo)}.`);
}

// v: positivo é sobra, negativo é falta, zero tira as duas.
const saveSobra = (v) => save('sobra', { aba: data.aba, tipo: v < 0 ? 'falta' : 'sobra', valor: Math.abs(v), antes: data.sobra },
  () => (v === 0 ? 'Sobra ou falta retirada.' : v > 0 ? `Sobra de ${brl(v)} lançada nas entradas.` : `Falta de ${brl(-v)} lançada nas saídas.`));
function submitSobra(e) {
  e.preventDefault();
  const f = $('cxSobra').elements, v = reais(f.valor.value);
  if (v === null) { $('cxMsg').textContent = 'Escreva a sobra ou falta em reais, como 25,00.'; f.valor.focus(); return; }
  saveSobra(f.tipo.value === 'falta' ? -v : v);
}
async function addDiff(e) {
  const real = $('cxClose').elements.real.value;
  if (await saveSobra(Number(e.target.dataset.v))) { $('cxClose').elements.real.value = real; diff(); } // o contado pode ainda não ter sido salvo
}

// Nome da aba, igual ao que o servidor monta (tabName em _shared/caixa.ts), e o fundo que vai entrar.
function preview() {
  const f = $('cxOpen').elements, de = f.de.value, ate = f.ate.value, t = data.totais;
  const month = ate && new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', month: 'long' }).format(new Date(`${ate}T00:00:00Z`)).toUpperCase();
  const name = de && ate && de <= ate ? `Nome da aba: ${de.slice(8)}${de === ate ? '' : ` A ${ate.slice(8)}`} DE ${month}. ` : '';
  $('cxFund').textContent = `${name}Fundo de caixa: ${brl(t.real ?? t.previsto)}, ${t.real === null ? 'o previsto do caixa atual, que ainda está sem valor contado' : 'o valor contado no caixa atual'}.`;
}
function startNew() {
  const f = $('cxOpen').elements;
  f.de.value = f.ate.value = day();
  preview();
  openForm(true);
}
async function submitNew(e) {
  e.preventDefault();
  const f = $('cxOpen').elements;
  if (await save('abrir', { de: f.de.value, ate: f.ate.value }, (d) => `Caixa ${d.aba} aberto na planilha.`)) { openForm(false); edit('saida'); $('cxItem').elements.desc.focus(); }
}

export function openCaixa() {
  if (!ready) {
    ready = true;
    $('cxPick').addEventListener('submit', (e) => { e.preventDefault(); load(data?.aba); });
    $('cxAba').addEventListener('change', (e) => load(e.target.value));
    $('cxItem').addEventListener('submit', submitItem);
    $('cxItem').elements.tipo.addEventListener('change', hints);
    $('cxItemOff').addEventListener('click', () => edit());
    $('cxClose').addEventListener('submit', submitClose);
    $('cxClose').elements.real.addEventListener('input', diff);
    $('cxSobra').addEventListener('submit', submitSobra);
    $('cxDiffAdd').addEventListener('click', addDiff);
    $('cxOpen').addEventListener('input', preview);
    $('cxNew').addEventListener('click', startNew);
    $('cxOpen').addEventListener('submit', submitNew);
    $('cxOpenOff').addEventListener('click', () => openForm(false));
    $('cxLists').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const x = (b.dataset.t === 'entrada' ? data.entradas : data.saidas)[b.dataset.i];
      if (b.dataset.act === 'del') remove(b.dataset.t, x);
      else { edit(b.dataset.t, x); $('cxItem').scrollIntoView({ block: 'center' }); $('cxItem').elements.valor.focus(); }
    });
  }
  if (!busy) load();
}
