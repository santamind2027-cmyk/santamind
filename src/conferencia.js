// Conferência de pagamentos do agente Reservas (sem IA): compara, por período,
// os valores do rooming list (Drive) com os lançamentos do TOTVS PMS. Só administradores.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const br = (s) => (s ? s.split('-').reverse().join('/') : '');
const iso = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
const STALE_MS = 6 * 3600 * 1000;

/* ---------- comparação ---------- */
// Valor da planilha em centavos: "R$ 4,842.64" (número formatado) ou "R$ 1.234,56" (digitado). Texto vira null.
export function cents(s) {
  const t = String(s ?? '').replace(/R\$|\s/g, '');
  if (!/^-?\d[\d.,]*$/.test(t)) return null;
  const m = t.match(/^(-?)([\d.,]*?)(?:[.,](\d{1,2}))?$/);
  return (m[1] ? -1 : 1) * (Number(m[2].replace(/\D/g, '') || 0) * 100 + Number((m[3] || '').padEnd(2, '0')));
}
// O RECIBO da planilha é o Nº Reserva do TOTVS sem o final "-00001". Uma célula pode ter mais de um código.
const codesOf = (recibo) => String(recibo ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter((c) => c.length === 9 || (c.length >= 6 && /\d/.test(c)));
const baseOf = (reservation) => String(reservation).toUpperCase().replace(/-\d+$/, '');
const sum = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0);

// Período: chega em "from" ou depois e sai até "to". Sem "to", vale quem chega exatamente em "from".
export const inPeriod = (dIn, dOut, from, to) => (to ? dIn >= from && dOut <= to : dIn === from);
const stay = (a, b) => `${br(a)} a ${br(b)}`;

// Coluna da receita com o valor da reserva (nos dados reais, é igual ao total pago na maioria das reservas).
const VALUE = 'total_expected';
const toCents = (v) => Math.round(Number(v || 0) * 100);
const ROUNDING = 99; // centavos: diferença menor que R$ 1,00 entre valor e pago é arredondamento
const checkedIn = (list) => list.some((x) => /^check ?in/i.test(x.status || ''));
const oddStatus = (s) => s && !/^(confirmada|check ?in)/i.test(s);

// all: reservas do rooming list; rows: pagamentos lançados no TOTVS; cover: período que os dados do TOTVS cobrem;
// revenue: valor de cada reserva no TOTVS (vazio enquanto o script não trouxer esse relatório).
export function compare(all, rows, from, to, cover, revenue = []) {
  const rooms = all.filter((r) => inPeriod(r.entrada, r.saida, from, to));
  const pmsIn = (x) => inPeriod(x.date_in, x.date_out, from, to);
  // 1) junta as linhas da planilha que têm código em comum (um código pode ter vários quartos)
  const groups = [];
  for (const r of rooms) {
    const codes = codesOf(r.recibo);
    const same = groups.filter((g) => codes.some((c) => g.codes.has(c)));
    const g = same[0] || { codes: new Set(), rooms: [] };
    if (!same.length) groups.push(g);
    for (const other of same.slice(1)) {
      other.codes.forEach((c) => g.codes.add(c)); g.rooms.push(...other.rooms);
      groups.splice(groups.indexOf(other), 1);
    }
    codes.forEach((c) => g.codes.add(c)); g.rooms.push(r);
  }
  // 2) acha os lançamentos do TOTVS pelo código; vale o que está no período, ou outra data se só houver em outra
  const used = new Set();
  const take = (g, list) => { g.pms = list; list.forEach((x) => used.add(x)); };
  for (const g of groups) {
    const found = rows.filter((x) => g.codes.has(baseOf(x.reservation)));
    const inside = found.filter(pmsIn);
    take(g, inside.length ? inside : found);
  }
  // 3) sem código igual: tenta o mesmo apartamento nas mesmas datas, se só houver uma reserva possível
  for (const g of groups.filter((x) => !x.pms.length)) {
    const free = rows.filter((x) => !used.has(x) && g.rooms.some((r) => r.apto && r.apto === x.uh && r.entrada === x.date_in && r.saida === x.date_out));
    if (new Set(free.map((x) => baseOf(x.reservation))).size === 1) { take(g, free); g.byRoom = true; }
  }
  // Grupo com vários quartos em que um deles tem outro código no TOTVS: junta só se assim a soma fechar.
  const paidOf = (g) => sum(g.rooms, (r) => (cents(r.pago) || 0) + (cents(r.voucher) || 0));
  const amountOf = (list) => sum(list, (x) => toCents(x.amount));
  for (const g of groups.filter((x) => x.rooms.length > 1 && x.pms.length && amountOf(x.pms) < paidOf(x))) {
    const extra = rows.filter((x) => !used.has(x) && g.rooms.some((r) => r.apto && r.apto === x.uh && r.entrada === x.date_in && r.saida === x.date_out));
    if (extra.length && amountOf([...g.pms, ...extra]) === paidOf(g)) { take(g, [...g.pms, ...extra]); g.byRoom = true; g.extra = extra; }
  }
  // O valor da reserva vem de outro relatório: pelo código, ou pelo mesmo apartamento nas mesmas datas
  const usedValue = new Set();
  for (const g of groups) {
    const codes = new Set([...g.codes, ...g.pms.map((x) => baseOf(x.reservation))]);
    const found = revenue.filter((x) => codes.has(baseOf(x.reservation)));
    const inside = found.filter(pmsIn);
    g.value = inside.length ? inside : found;
    g.value.forEach((x) => usedValue.add(x));
  }
  for (const g of groups.filter((x) => !x.value.length)) {
    const free = revenue.filter((x) => !usedValue.has(x) && g.rooms.some((r) => r.apto && r.apto === x.uh && r.entrada === x.date_in && r.saida === x.date_out));
    if (new Set(free.map((x) => baseOf(x.reservation))).size === 1) { g.value = free; g.valueByRoom = true; free.forEach((x) => usedValue.add(x)); }
  }
  // 4) situação de cada reserva
  const out = groups.map((g) => {
    const paid = g.rooms.map((r) => cents(r.pago)), due = g.rooms.map((r) => cents(r.apagar));
    // O voucher conta como pago (combinado com o hotel): entra na soma da planilha.
    const vouchers = g.rooms.map((r) => cents(r.voucher)), voucher = sum(vouchers, (v) => v);
    const known = [...paid, ...vouchers].some((v) => v != null);
    const sheet = sum(paid, (v) => v) + voucher, owed = sum(due, (v) => Math.max(v, 0));
    const pms = g.pms.length ? sum(g.pms, (x) => toCents(x.amount)) : null;
    const issues = [], notes = [];
    let diff = null;
    const value = g.value.length ? sum(g.value, (x) => toCents(x[VALUE])) : null;
    // O relatório de pagamentos só lista reservas previstas: quem já entrou some dele
    if (pms == null && checkedIn(g.value)) issues.push('ja_entrou');
    else if (pms == null && value === 0) notes.push('Valor zero no TOTVS');
    else if (pms == null && value != null) issues.push('sem_pagamento');
    else if (pms == null) issues.push(g.rooms.some((r) => r.entrada >= cover.start && r.entrada <= cover.end) ? 'so_rooming' : 'sem_dados');
    else if (known) {
      diff = pms - sheet;
      if (diff) issues.push('dif');
      if (diff && diff === -voucher) notes.push('A diferença é o valor do voucher');
    }
    if (!known && pms != null) issues.push('verificar');
    if (owed > 0) issues.push('falta');
    g.rooms.forEach((r, i) => {
      if (r.pago && paid[i] == null) { notes.push(`PAGO na planilha: "${r.pago}"`); if (!issues.includes('verificar')) issues.push('verificar'); }
      if (r.apagar && due[i] == null) { notes.push(`À PAGAR na planilha: "${r.apagar}"`); if (!issues.includes('verificar')) issues.push('verificar'); }
      if (r.voucher && vouchers[i] == null) notes.push(`VOUCHER na planilha: "${r.voucher}"`);
    });
    const credit = -sum(due, (v) => Math.min(v, 0));
    if (credit > 0) notes.push(`Crédito do hóspede: ${brl(credit)}`);
    if (g.byRoom) notes.push(`Código diferente no TOTVS: ${[...new Set((g.extra || g.pms).map((x) => baseOf(x.reservation)))].join(', ')} (${[...new Set((g.extra || g.pms).map((x) => x.account).filter(Boolean))].join(', ')})`);
    const dates = new Set(g.rooms.map((r) => stay(r.entrada, r.saida)));
    const other = [...new Set(g.pms.map((x) => stay(x.date_in, x.date_out)))].filter((d) => !dates.has(d));
    if (other.length) notes.push(`Datas no TOTVS: ${other.join(', ')}`);
    const outside = all.filter((r) => !rooms.includes(r) && codesOf(r.recibo).some((c) => g.codes.has(c)));
    if (outside.length && issues.includes('dif')) notes.push(`O mesmo código tem quarto fora do período: ${outside.map((r) => `${r.apto} (${stay(r.entrada, r.saida)})`).join(', ')}`);
    // Os três valores: reserva x pago no TOTVS x planilha (o que já pagou mais o que falta)
    const credits = sum(due, (v) => Math.min(v, 0));
    const open = value != null ? value - (pms || 0) : null;
    if (open > ROUNDING && pms != null) issues.push('aberto');
    // Voucher e crédito do hóspede explicam um pagamento acima do valor da reserva
    if (open < -ROUNDING && -open === voucher - credits) { if (voucher) notes.push('O TOTVS tem o voucher além da diária'); }
    else if (open < -ROUNDING) issues.push('a_mais');
    const planned = known || owed ? sheet + owed + credits : null;
    const gap = value != null && planned != null ? planned - value : null;
    if (Math.abs(gap) > ROUNDING && gap !== voucher) notes.push(`Na planilha, pago mais À PAGAR dá ${brl(planned)}: ${brl(Math.abs(gap))} a ${gap > 0 ? 'mais' : 'menos'} que a diária`);
    if (g.valueByRoom) notes.push(`Diária achada pelo apartamento e datas: ${[...new Set(g.value.map((x) => baseOf(x.reservation)))].join(', ')}`);
    const status = [...new Set([...g.pms, ...g.value].map((x) => x.status).filter(oddStatus))];
    if (status.length) notes.push(`No TOTVS: ${status.join(', ')}`);
    return { stays: [...dates], aptos: [...new Set(g.rooms.map((r) => r.apto))], names: [...new Set(g.rooms.map((r) => r.cliente))], code: [...g.codes].join(', '), value, nights: sum(g.value, (x) => Number(x.nights)), roomCount: g.value.length, open, sheet: known ? sheet : null, voucher, pms, diff, owed, payments: g.pms, issues, notes };
  });
  // 5) o que está no TOTVS no período e não está na planilha
  const rest = new Map();
  const entry = (x) => { const k = baseOf(x.reservation); if (!rest.has(k)) rest.set(k, { paid: [], value: [] }); return rest.get(k); };
  for (const x of rows) if (pmsIn(x) && !used.has(x)) entry(x).paid.push(x);
  for (const x of revenue) if (pmsIn(x) && !usedValue.has(x)) entry(x).value.push(x);
  for (const [code, { paid, value }] of rest) {
    const both = [...paid, ...value], uniq = (f) => [...new Set(both.map(f).filter(Boolean))];
    const elsewhere = [...new Set(all.filter((r) => codesOf(r.recibo).includes(code)).map((r) => `${r.apto} (${stay(r.entrada, r.saida)})`))];
    const pms = paid.length ? amountOf(paid) : null, total = value.length ? sum(value, (x) => toCents(x[VALUE])) : null;
    const status = uniq((x) => x.status).filter(oddStatus);
    out.push({ stays: uniq((x) => stay(x.date_in, x.date_out)), aptos: uniq((x) => x.uh), names: uniq((x) => x.account || x.guest), code, value: total, nights: sum(value, (x) => Number(x.nights)), roomCount: value.length, open: total != null ? total - (pms || 0) : null,
      sheet: null, voucher: 0, pms, diff: null, owed: 0, payments: paid, issues: ['so_totvs'],
      notes: [...(elsewhere.length ? [`No rooming list está em: ${elsewhere.join(', ')}`] : []), ...(status.length ? [`No TOTVS: ${status.join(', ')}`] : [])] });
  }
  return out.sort((a, b) => a.aptos.join().localeCompare(b.aptos.join(), 'pt-BR', { numeric: true }));
}

/* ---------- tela ---------- */
const VIEWS = [
  ['todas', 'Reservas', 'no período', () => true],
  ['ok', 'Tudo certo', 'os valores batem e está pago', (x) => !x.issues.length],
  ['dif', 'Não bate', 'valores diferentes', (x) => x.issues.some((i) => i === 'dif' || i === 'a_mais')],
  ['falta', 'Falta pagar', 'na planilha ou no TOTVS', (x) => x.issues.some((i) => /^(falta|aberto|sem_pagamento)$/.test(i))],
  ['verificar', 'Conferir à mão', 'só em um lado ou sem valor', (x) => x.issues.some((i) => /^(so_|sem_dados|ja_entrou|verificar)/.test(i))],
];
const LABEL = { so_rooming: 'Não achei no TOTVS', so_totvs: 'Não está no rooming list neste período', sem_dados: 'O TOTVS ainda não trouxe esta data', verificar: 'Conferir o valor na planilha', sem_pagamento: 'Nenhum pagamento no TOTVS', ja_entrou: 'Já fez check-in: o TOTVS não lista mais os pagamentos' };
let ready = false, list = [], view = 'todas', turn = 0;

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
    list = compare(r.reservas, rows, from, to, cover, revenue.rows); view = 'todas';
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

export function openConferencia() {
  if (ready) return;
  ready = true;
  $('pscript').href = `${import.meta.env.BASE_URL}santa-mind-garantias.user.js`;
  $('pfrom').value = iso(new Date(Date.now() + 86400000));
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
