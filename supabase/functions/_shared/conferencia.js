// Regras da conferência de pagamentos (rooming list x TOTVS). JavaScript puro, sem IA:
// a tela (src/conferencia.js) e a tarefa agendada (função "tasks") usam este mesmo arquivo.
export const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const br = (s) => (s ? s.split('-').reverse().join('/') : '');
export const STALE_MS = 6 * 3600 * 1000; // dados do TOTVS mais velhos que isso ganham aviso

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

// Grupos de situação: chave, título, explicação e quais reservas entram.
export const VIEWS = [
  ['todas', 'Reservas', 'no período', () => true],
  ['ok', 'Tudo certo', 'os valores batem e está pago', (x) => !x.issues.length],
  ['dif', 'Não bate', 'valores diferentes', (x) => x.issues.some((i) => i === 'dif' || i === 'a_mais')],
  ['falta', 'Falta pagar', 'na planilha ou no TOTVS', (x) => x.issues.some((i) => /^(falta|aberto|sem_pagamento)$/.test(i))],
  ['verificar', 'Conferir à mão', 'só em um lado ou sem valor', (x) => x.issues.some((i) => /^(so_|sem_dados|ja_entrou|verificar)/.test(i))],
];
