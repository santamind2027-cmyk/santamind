// Aba Disponibilidade: quartos e tarifas à venda no motor de reservas do site, sem IA. Só consulta.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
const plus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const br = (s) => s.split('-').reverse().join('/');
const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

let ready = false, last = 0;

function drawAges() {
  const n = Math.min(6, Math.max(0, Number($('dkids').value) || 0));
  const old = [...$('dages').querySelectorAll('select')].map((s) => s.value);
  $('dages').innerHTML = Array.from({ length: n }, (_, i) => `<label>Idade da criança ${i + 1}<select>${
    Array.from({ length: 18 }, (_, a) => `<option value="${a}"${String(a) === old[i] ? ' selected' : ''}>${a === 0 ? 'Menos de 1 ano' : count(a, 'ano', 'anos')}</option>`).join('')
  }</select></label>`).join('');
}

function price(v, nights, note) {
  return v == null ? '–' : `<b>${brl(v)}</b><small>${brl(v / nights)} por noite${note ? ` · ${note}` : ''}</small>`;
}

function draw(r, stay) {
  const who = [count(stay.adults, 'adulto', 'adultos'), stay.ages.length && count(stay.ages.length, 'criança', 'crianças')].filter(Boolean).join(' e ');
  const link = `<a href="${esc(r.link)}" target="_blank" rel="noopener">Abrir no motor de reservas</a>`;
  let h = `<h3 class="csub">${br(stay.from)} a ${br(stay.to)}, ${count(r.noites, 'noite', 'noites')}, ${who}</h3>`;
  if (!r.quartos.length) {
    $('dout').innerHTML = `${h}<p>O motor não tem quarto à venda para essa busca. Pode estar lotado, fechado para venda ou exigir mais noites: tente aumentar a estadia ou mudar as datas.</p><p class="help">${link}</p>`;
    return;
  }
  h += `<div class="ctable-wrap"><table class="ctable"><thead><tr><th>Quarto</th><th>À venda</th><th class="pnum">Pix</th><th class="pnum">Cartão</th><th>Cancelamento</th></tr></thead><tbody>${
    r.quartos.map((q) => `<tr><td><b>${esc(q.nome)}</b><small>${esc(q.descricao)}</small></td>
      <td>${q.unidades == null ? '–' : count(q.unidades, 'unidade', 'unidades')}</td>
      <td class="pnum">${price(q.pix, r.noites)}</td>
      <td class="pnum">${price(q.cartao, r.noites, q.parcelas > 1 ? `até ${q.parcelas}x` : '')}</td>
      <td>${q.naoReembolsavel ? 'Não reembolsável' : q.cancelaAte ? `Sem multa antes de ${br(q.cancelaAte)}` : 'Já com multa'}</td></tr>`).join('')
  }</tbody></table></div><p class="help">Valores totais da estadia, para um quarto, como aparecem no site agora. ${link}</p>`;
  $('dout').innerHTML = h;
}

async function run() {
  const stay = { from: $('dfrom').value, to: $('dto').value, adults: Number($('dadults').value), ages: [...$('dages').querySelectorAll('select')].map((s) => Number(s.value)) };
  const id = ++last; // se a pessoa buscar de novo, a resposta antiga é ignorada
  $('dmsg').textContent = 'Consultando o motor de reservas…'; $('dout').innerHTML = '';
  try {
    const r = await api.motorCall(stay);
    if (id !== last) return;
    $('dmsg').textContent = '';
    draw(r, stay);
  } catch (e) { if (id === last) $('dmsg').textContent = e.message; }
}

export function openDisponibilidade() {
  if (ready) return;
  ready = true;
  const today = iso(new Date());
  $('dfrom').min = today; $('dfrom').value = today;
  $('dto').min = plus(today, 1); $('dto').value = plus(today, 2);
  $('dfrom').addEventListener('change', () => {
    const from = $('dfrom').value; if (!from) return;
    $('dto').min = plus(from, 1);
    if ($('dto').value <= from) $('dto').value = plus(from, 2);
  });
  $('dkids').addEventListener('input', drawAges);
  $('dform').addEventListener('submit', (e) => { e.preventDefault(); run(); });
}
