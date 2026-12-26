// Agente de Estada: chegadas do dia, bolos e ornamentações, direto do rooming list do Drive. Não usa IA.
import * as api from './api.js';
import { cash } from './gestao.js';
import { exportArrivals, printSheet } from './estada-saida.js';
import { CAIXA, openCaixa } from './caixa.js';
import { semPagamento } from './sem-pagamento.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const iso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const br = (s) => s.split('-').reverse().slice(0, 2).join('/');
const week = (s) => { const t = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${s}T00:00:00Z`)); return t[0].toUpperCase() + t.slice(1); };
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Endereço da tela (#hash) de cada função.
export const ESTADA = {
  chegadas: { title: 'Chegadas do dia', menu: 'Entradas e saldo a pagar', desc: 'Quem entra no dia escolhido, direto do rooming list do Drive.' },
  bolos: { title: 'Bolos', menu: 'Por dia e horário', desc: 'Bolos anotados no rooming list, por dia e horário. Confira sempre o texto da planilha, que aparece em cada linha.' },
  ornamentacoes: { title: 'Ornamentações', menu: 'Com datas especiais', desc: 'Ornamentações anotadas nas observações do rooming list, e os hóspedes em lua de mel ou aniversário.' },
  caixa: CAIXA,
};

let ready = false, cur = 'chegadas', seq = 0, data = null;
const cache = {}; // resposta de cada período, para trocar de aba sem reler a planilha

const people = (x) => [x.a && `${x.a}A`, x.s && `${x.s}S`, x.cm && `${x.cm}C+`, x.cmenos && `${x.cmenos}C-`].filter(Boolean).join(' ');
const match = (x) => { const t = fold(`${x.apto} ${x.cliente} ${x.recibo} ${x.tipo} ${x.notas.join(' ')} ${x.texto ?? ''}`); return fold($('eq').value).split(/\s+/).filter(Boolean).every((w) => t.includes(w)); };
const wrap = (head, rows) => `<div class="ctable-wrap"><table class="ctable"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const room = (x) => `<td><b>${esc(x.apto)}</b><small>${esc(x.tipo)}</small></td><td>${esc(x.cliente)}${x.recibo ? `<small>${esc(x.recibo)}</small>` : ''}</td>`;

// paper: folha para as camareiras, com uma linha por quarto e nada de pagamento.
function drawArrivals(list, paper) {
  const t = list.reduce((s, x) => ({ a: s.a + x.a, s: s.s + x.s, c: s.c + x.cm + x.cmenos }), { a: 0, s: 0, c: 0 });
  const who = [count(t.a, 'adulto', 'adultos'), t.s && count(t.s, 'extra', 'extras'), t.c && count(t.c, 'criança', 'crianças')].filter(Boolean).join(', ');
  const day = $('efrom').value;
  if (!list.length) return `<h3 class="csub">${week(day)}, ${br(day)}</h3><p class="help">Nenhuma chegada encontrada.</p>`;
  const title = `<h3 class="csub">${week(day)}, ${br(day)}: ${count(list.length, 'quarto', 'quartos')}, ${who}</h3>`;
  if (paper) {
    return title + wrap(['Apto', 'Hóspede', 'Saída', 'Pessoas', 'Cama', 'Hora', 'Observações'], list.map((x) => {
      const obs = semPagamento(x.notas.join(' / ')), cake = x.tags.includes('Bolo') && !/bolo/i.test(obs) ? 'Bolo' : '';
      return `<tr><td><b>${esc(x.apto)}</b></td><td>${esc(x.cliente)}</td><td>${br(x.saida)}</td><td class="nw">${people(x)}</td><td class="nw">${esc(x.cama)}</td><td>${esc(x.hora)}</td><td class="obs">${esc([cake, obs].filter(Boolean).join(' / '))}</td></tr>`;
    }));
  }
  return title + wrap(['Apto', 'Hóspede', 'Saída', 'Pessoas', 'Cama', 'Hora', 'Observações', 'À pagar'], list.map((x) => `<tr>${room(x)}
    <td>${br(x.saida)}</td><td>${people(x)}</td><td>${esc(x.cama)}</td><td>${esc(x.hora)}</td>
    <td class="obs">${x.tags.map((k) => `<span class="kst on">${esc(k)}</span>`).join('')}${esc(x.notas.join(' / '))}</td><td>${cash(x.apagar)}</td></tr>`));
}

// Lista por dia; o que não tem dia anotado vai para o fim, para a equipe confirmar.
function drawDays(list, cake, paper) {
  const price = cake && !paper;
  const head = ['Horário', 'Apto', 'Hóspede', 'Estadia', 'Anotação na planilha', ...(price ? ['Coluna Bolo'] : [])];
  const row = (x) => `<tr><td>${x.quando ? `<b>${esc(x.quando)}</b>` : '<span class="pwarn">não anotado</span>'}</td>${room(x)}<td>${br(x.entrada)} a ${br(x.saida)}</td>
    <td>${esc(x.texto) || '<span class="pwarn">Sem detalhes nas observações</span>'}${x.dia && x.aviso ? `<small class="pwarn">${esc(x.aviso)}</small>` : ''}</td>${price ? `<td>${cash(x.bolo)}</td>` : ''}</tr>`;
  const days = [...new Set(list.filter((x) => x.dia).map((x) => x.dia))];
  const loose = list.filter((x) => !x.dia);
  return days.map((d) => `<h3 class="csub">${week(d)}, ${br(d)}</h3>${wrap(head, list.filter((x) => x.dia === d).map(row))}`).join('')
    + (loose.length ? `<h3 class="csub">Sem dia anotado</h3><p class="help">A estadia passa por este período, mas a planilha não diz o dia. Confirme com o hóspede ou com reservas.</p>${wrap(head, loose.map(row))}` : '');
}

function draw() {
  if (!data) return;
  const d = data, link = (f) => (f.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener">${esc(f.nome)}</a>` : esc(f.nome));
  $('eout').innerHTML = `<p class="help">Fonte: ${d.arquivos.map(link).join(', ')}.${d.faltando.length ? ` <span class="pwarn">Sem rooming list no Drive: ${d.faltando.map(esc).join(', ')}.</span>` : ''}</p>${body()}`;
}

// Listas da aba aberta. Na folha impressa (paper) saem os valores e o que fala de pagamento nas observações.
function body(paper) {
  const d = data, text = (x) => (paper ? { ...x, texto: semPagamento(x.texto) } : x);
  let h = '';
  if (d.semPeriodo.length) h += `<p class="help pwarn">Reservas sem nome ou sem período legível na planilha, por isso fora das listas: ${d.semPeriodo.map((x) => `apto ${esc(x.apto)}, ${esc(x.cliente || 'sem nome')} (aba ${esc(x.tab)})`).join('; ')}.</p>`;
  if (cur === 'chegadas') h += drawArrivals(d.chegadas.filter(match), paper);
  else {
    const list = d[cur].filter(match).map(text), cake = cur === 'bolos';
    h += `<p><b>${cake ? count(list.length, 'bolo', 'bolos') : count(list.length, 'ornamentação', 'ornamentações')}</b> de ${br($('efrom').value)} a ${br(until())}.</p>${drawDays(list, cake, paper)}`;
    const special = cake ? [] : d.ocasioes.filter(match).map(text);
    if (special.length) {
      h += `<h3 class="csub">Datas especiais sem ornamentação anotada</h3>${wrap(['Apto', 'Hóspede', 'Estadia', 'Anotação na planilha'], special.map((x) => `<tr>${room(x)}<td>${br(x.entrada)} a ${br(x.saida)}</td><td>${esc(x.texto)}</td></tr>`))}`;
    }
  }
  return h;
}

function print() {
  const from = $('efrom').value, q = $('eq').value.trim(), day = cur === 'chegadas';
  const sub = [day ? '' : `De ${br(from)} a ${br(until())}.`, q && `Só o que combina com “${q}”.`].filter(Boolean).join(' ');
  const rooms = day ? data.chegadas.filter(match).length : 0;
  const ok = printSheet({ title: ESTADA[cur].title, sub, body: body(true), compact: day, tight: rooms > 48 && rooms <= 70 });
  $('emsg').textContent = ok ? '' : 'O navegador bloqueou a janela de impressão. Libere pop-ups para o hub e tente de novo.';
}

async function download(b) {
  b.disabled = true; $('emsg').textContent = 'Montando a planilha…';
  try { await exportArrivals(data.chegadas.filter(match), $('efrom').value, data.semPeriodo); $('emsg').textContent = ''; }
  catch (e) { console.error(e); $('emsg').textContent = 'Não consegui montar a planilha. Atualize a página e tente de novo.'; }
  buttons();
}

const buttons = () => { $('eprint').disabled = !data; $('exls').disabled = !data?.chegadas.length; $('exls').hidden = cur !== 'chegadas'; };

const until = () => (cur === 'chegadas' ? $('efrom').value : plus($('efrom').value, Number($('espan').value) - 1));

async function load(fresh) {
  const from = $('efrom').value;
  if (!from) return;
  const key = `${from}|${until()}`, id = ++seq; // se a pessoa mudar a busca, a resposta antiga é ignorada
  if (fresh) Object.keys(cache).forEach((k) => delete cache[k]);
  if (!cache[key]) {
    data = null; buttons(); $('eout').innerHTML = ''; $('emsg').textContent = 'Abrindo o rooming list…';
    try {
      const r = await api.estadaCall(from, until());
      if (id !== seq) return;
      cache[key] = r;
    } catch (e) { if (id === seq) $('emsg').textContent = e.message; return; }
  }
  $('emsg').textContent = '';
  data = cache[key];
  buttons();
  draw();
}

// day: dia vindo de uma tarefa agendada.
export function openEstada(hash, day) {
  if (!ready) {
    ready = true;
    $('efrom').value = iso(new Date());
    $('eform').addEventListener('submit', (e) => { e.preventDefault(); load(true); });
    $('efrom').addEventListener('change', () => load());
    $('espan').addEventListener('change', () => load());
    $('eq').addEventListener('input', draw);
    $('eprint').addEventListener('click', print);
    $('exls').addEventListener('click', (e) => download(e.target));
    $('equick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      $('efrom').value = plus(iso(new Date()), Number(b.dataset.d)); load();
    });
  }
  cur = hash;
  if (day) { $('efrom').value = day; $('eq').value = ''; }
  const e = ESTADA[hash], oneDay = hash === 'chegadas';
  $('etitle').textContent = e.title; $('edesc').textContent = hash === 'caixa' ? e.desc : `${e.desc} Esta tela não usa IA e não altera a planilha.`;
  $('etabs').innerHTML = Object.entries(ESTADA).map(([k, x]) => `<a href="#${k}"${k === hash ? ' class="on" aria-current="page"' : ''}>${x.title}</a>`).join('');
  const caixa = hash === 'caixa';
  $('caixaBox').hidden = !caixa; ['eform', 'equick', 'emsg', 'eout'].forEach((id) => { $(id).hidden = caixa; });
  if (caixa) { seq++; openCaixa(); return; }
  $('efromLabel').textContent = oneDay ? 'Dia' : 'A partir de';
  $('espanBox').hidden = oneDay;
  load(!!day);
}
