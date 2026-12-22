// Aba Consulta: rooming list do mês direto da planilha do Drive, sem IA (não gasta crédito).
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
const br = (s) => s.split('-').reverse().join('/');
const people = (t) => [`${t.adultos} adulto(s)`, t.extras && `${t.extras} extra(s)`, t.cmais && `${t.cmais} criança(s) C+`, t.cmenos && `${t.cmenos} criança(s) C-`].filter(Boolean).join(', ');

let ready = false, busy = false, data = null, open = 'chegadas';

function table(list) {
  if (!list.length) return '<p class="help">Nenhum quarto.</p>';
  return `<div class="ctable-wrap"><table class="ctable"><thead><tr><th>Apto</th><th>Cliente</th><th>Período</th><th>Pessoas</th><th>Cama</th><th>Obs.</th><th>A pagar</th><th>Bolo</th><th>Recibo</th></tr></thead><tbody>${
    list.map((x) => `<tr><td><b>${esc(x.apto)}</b><small>${esc(x.tipo)}</small></td><td>${esc(x.cliente)}</td><td>${esc(x.periodo)}</td>
      <td>${[x.a && `${x.a}A`, x.s && `${x.s}S`, x.cm && `${x.cm}C+`, x.cmenos && `${x.cmenos}C-`].filter(Boolean).join(' ')}</td>
      <td>${esc(x.cama)}</td><td>${esc(x.obs)}</td><td>${esc(x.apagar)}</td><td>${esc(x.bolo)}</td><td>${esc(x.recibo)}</td></tr>`).join('')
  }</tbody></table></div>`;
}

function draw() {
  const r = data;
  const file = r.arquivo.link ? `<a href="${esc(r.arquivo.link)}" target="_blank" rel="noopener">${esc(r.arquivo.nome)}</a>` : esc(r.arquivo.nome);
  let h = `<p class="help">Fonte: ${file} (${esc(r.arquivo.onde)}). Contagem feita pelo sistema, sem IA.</p>`;
  if (r.dia) {
    h += `<h3 class="csub">Dia ${esc(br($('cdate').value))}</h3>`;
    const cards = [['chegadas', 'Chegadas'], ['saidas', 'Saídas'], ['hospedados', 'Hospedados na noite']];
    h += `<div class="cstats" role="tablist">${cards.map(([k, label]) => {
      const t = r.dia[k].total;
      return `<button type="button" role="tab" class="cstat${open === k ? ' on' : ''}" data-k="${k}" aria-selected="${open === k}"><span>${label}</span><b>${t.quartos}</b><small>quarto(s)</small><small>${people(t)}</small></button>`;
    }).join('')}</div>${table(r.dia[open].lista)}`;
  }
  if (r.busca) {
    h += `<h3 class="csub">Busca no mês: ${r.busca.total.quartos} quarto(s)${r.busca.total.quartos ? ` · ${people(r.busca.total)}` : ''}</h3>${table(r.busca.lista)}`;
  }
  if (r.resumo) h += `<p><b>Mês inteiro:</b> ${r.resumo.total.quartos} reservas · ${people(r.resumo.total)}. Escolha um dia ou busque um nome, apartamento ou grupo.</p>`;
  $('cout').innerHTML = h;
}

async function run() {
  if (busy) return; busy = true;
  const date = $('cdate').value, q = $('cq').value.trim();
  $('cmsg').textContent = 'Abrindo a planilha do mês…'; $('cout').innerHTML = '';
  try {
    // Com busca, procura no mês inteiro do dia escolhido; sem busca, mostra o dia.
    const [y, m] = date.split('-').map(Number);
    data = await api.roomingCall(q ? { year: y, month: m, q } : { date });
    $('cmsg').textContent = '';
    open = 'chegadas';
    draw();
  } catch (e) { $('cmsg').textContent = e.message; }
  finally { busy = false; }
}

export function openConsulta() {
  if (!ready) {
    ready = true;
    const tomorrow = iso(new Date(Date.now() + 86400000));
    $('cdate').value = tomorrow;
    $('cform').addEventListener('submit', (e) => { e.preventDefault(); run(); });
    $('cquick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-d]'); if (!b) return;
      $('cdate').value = iso(new Date(Date.now() + Number(b.dataset.d) * 86400000)); run();
    });
    $('cclear').addEventListener('click', () => { $('cq').value = ''; run(); });
    $('cout').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b && data) { open = b.dataset.k; draw(); } });
    run();
  }
}
