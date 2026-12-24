// Conferência de pagamentos do agente Reservas (sem IA): compara, por período,
// os valores do rooming list (Drive) com os lançamentos do TOTVS PMS. Só administradores.
import * as api from './api.js';
import { br, brl, compare, STALE_MS, VIEWS } from '../supabase/functions/_shared/conferencia.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);

/* ---------- tela ---------- */
const LABEL = { so_rooming: 'Não achei no TOTVS', so_totvs: 'Não está no rooming list neste período', sem_dados: 'O TOTVS ainda não trouxe esta data', verificar: 'Conferir o valor na planilha', sem_pagamento: 'Nenhum pagamento no TOTVS', ja_entrou: 'Já fez check-in: o TOTVS não lista mais os pagamentos' };
let ready = false, list = [], view = 'todas', wanted = '', turn = 0;

const TEXT = {
  dif: (x) => `Pago não bate: TOTVS tem ${brl(Math.abs(x.diff))} a ${x.diff > 0 ? 'mais' : 'menos'} que a planilha`,
  falta: (x) => `Falta pagar ${brl(x.owed)} (planilha)`,
  aberto: (x) => `Falta pagar ${brl(x.open)} (TOTVS)`,
  a_mais: (x) => `Pago ${brl(-x.open)} acima da diária`,
};
const situation = (x) => {
  if (!x.issues.length) return '<b class="pok">Tudo certo</b>';
  return x.issues.map((i) => `<b class="pwarn">${TEXT[i] ? TEXT[i](x) : LABEL[i]}</b>`).join('');
};
const money = (v) => (v == null ? '—' : brl(v));
// A coluna mostra o total da estadia, que é o que se compara com o pago; embaixo, quanto dá por noite.
const perNight = (x) => {
  if (!x.value || !x.nights) return '';
  const each = brl(Math.round(x.value / x.nights));
  return x.roomCount > 1 ? `<small>${x.roomCount} quartos, ${each} por noite cada</small>` : `<small>${x.nights} ${x.nights > 1 ? 'noites' : 'noite'} de ${each}</small>`;
};

const BAD = /^(dif|a_mais|falta|aberto|sem_pagamento)$/;
const rowClass = (x) => (x.issues.some((i) => BAD.test(i)) ? 'rbad' : x.issues.length ? 'rcheck' : '');

function draw() {
  $('pcards').innerHTML = VIEWS.map(([k, label, note, test]) =>
    `<button type="button" class="cstat${view === k ? ' on' : ''}" data-k="${k}" aria-pressed="${view === k}"><span>${label}</span><b>${list.filter(test).length}</b><small>${note}</small></button>`).join('');
  const shown = list.filter(VIEWS.find(([k]) => k === view)[3]);
  $('pout').innerHTML = shown.length
    ? `<div class="ctable-wrap"><table class="ctable"><thead><tr><th>Apto</th><th>Cliente</th><th>Período</th><th class="pnum">Diária</th><th class="pnum">Valor pago TOTVS</th><th class="pnum">Valor rooming list</th><th>Lançamentos no TOTVS</th><th>Situação</th></tr></thead><tbody>${shown.map((x) =>
      `<tr class="${rowClass(x)}"><td><b>${esc(x.aptos.join(', '))}</b></td><td>${esc(x.names.join(', '))}<small>${esc(x.code || 'sem recibo')}</small></td><td>${x.stays.map(esc).join('<br>')}</td>
        <td class="pnum">${money(x.value)}${perNight(x)}</td><td class="pnum">${money(x.pms)}</td>
        <td class="pnum">${money(x.sheet)}${x.voucher ? `<small>com voucher de ${brl(x.voucher)}</small>` : ''}${x.owed ? `<small>à pagar ${brl(x.owed)}</small>` : ''}</td>
        <td>${x.payments.filter((p) => Number(p.amount)).map((p) => `<div>${esc(p.payment_type || 'Sem tipo')}: ${brl(Math.round(Number(p.amount) * 100))}${p.paid_on ? ` em ${br(p.paid_on)}` : ''}</div>`).join('') || '—'}</td>
        <td class="psit">${situation(x)}${x.notes.map((n) => `<small>${esc(n)}</small>`).join('')}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="help">Nenhuma reserva aqui.</p>';
}

async function run() {
  const from = $('pfrom').value, to = $('pto').value, mine = ++turn;
  if (!from) return;
  $('pbox').hidden = true;
  if (to && to < from) { $('pmsg').textContent = 'A data de saída precisa ser depois da chegada.'; return; }
  $('pmsg').textContent = 'Lendo o rooming list e o TOTVS…';
  try {
    const [{ rows, sync }, revenue] = await Promise.all([api.loadGuarantees(), api.loadRevenue()]);
    if (mine !== turn) return;
    $('psetup').open = !sync;
    if (!sync) { $('pmsg').textContent = 'Ainda não chegou nenhum dado do TOTVS. Siga os passos em "Ligar ao TOTVS".'; return; }
    const cover = { start: sync.period_start, end: sync.period_end }, last = to || from;
    if (last < cover.start || from > cover.end) { $('pmsg').textContent = `Os dados do TOTVS vão de ${br(cover.start)} a ${br(cover.end)}. Escolha um período dentro dessas datas.`; return; }
    const r = await api.roomingPeriod(from, last);
    if (mine !== turn) return;
    list = compare(r.reservas, rows, from, to, cover, revenue.rows); view = VIEWS.some(([k]) => k === wanted) ? wanted : 'todas'; wanted = '';
    const when = new Date(sync.synced_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const warn = [
      !revenue.sync && 'A diária ainda não chegou: atualize o script no PMS e clique em Atualizar agora.',
      Date.now() - new Date(sync.synced_at) > STALE_MS && 'Para atualizar o TOTVS, abra o PMS e entre com seu login.',
      (from < cover.start || last > cover.end) && `O TOTVS só trouxe chegadas de ${br(cover.start)} a ${br(cover.end)}. O resto do período não dá para conferir.`,
      r.faltando.length && `Não encontrei o rooming list de ${r.faltando.join(' nem de ')}.`,
    ].filter(Boolean);
    $('pinfo').className = warn.length ? 'status off' : 'help';
    $('pinfo').textContent = [`Rooming list: ${r.arquivos.join(', ')}. TOTVS atualizado em ${when}.`, ...warn].join(' ');
    $('pmsg').textContent = ''; $('pbox').hidden = false;
    draw();
  } catch (e) { if (mine === turn) $('pmsg').textContent = `Não consegui conferir: ${e.message}`; }
}

// day e group: dia de chegada e grupo de situação vindos da fila de tarefas.
export function openConferencia(day, group) {
  wanted = group || '';
  if (ready) {
    if (day) { $('pfrom').value = day; $('pto').value = ''; run(); }
    return;
  }
  ready = true;
  $('pscript').href = `${import.meta.env.BASE_URL}santa-mind-garantias.user.js`;
  $('pfrom').value = day || iso(new Date(Date.now() + 86400000));
  $('pfrom').addEventListener('change', () => { $('pto').min = $('pfrom').value; });
  $('pform').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  $('pcards').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { view = b.dataset.k; draw(); } });
  $('pkeybtn').addEventListener('click', async () => {
    if (!confirm('Gerar uma chave nova? Se já existir outra em uso, ela para de funcionar.')) return;
    $('pkeybtn').disabled = true; $('pkeymsg').textContent = 'Gerando…';
    try { $('pkey').value = await api.createPmsKey(); $('pkeywrap').hidden = false; $('pkey').select(); $('pkeymsg').textContent = 'Copie agora: ela não aparece de novo.'; }
    catch (e) { $('pkeymsg').textContent = e.message; }
    finally { $('pkeybtn').disabled = false; }
  });
  run();
}
