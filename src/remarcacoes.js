// Remarcações: lista, formulário e mudança de situação, gravados na planilha do Drive (sem IA).
const FIELDS = ['pedido', 'data', 'hospede', 'recibo', 'entradaAntes', 'saidaAntes', 'entrada', 'saida', 'valor', 'diferenca', 'situacao', 'obs'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
const isIso = (v) => /^\d{4}-\d\d-\d\d$/.test(v);
const br = (v) => (isIso(v) ? v.split('-').reverse().join('/') : esc(v) || '—');
const stay = (a, b) => (a || b ? `${br(a)} a ${br(b)}` : '—');
const COLOR = { pendente: 'warn', confirmada: 'on', cancelada: 'off' };

export const textOf = (x) => `${FIELDS.map((k) => (isIso(x.form[k]) ? br(x.form[k]) : x.form[k])).join(' ')} ${x.extras}`;
export const statusOf = (x) => x.form.situacao || 'Sem situação';

// Mais novos primeiro. i é a posição em p.itens, usada pelos botões.
export function rebookRows(p, list, cash) {
  return [...list].reverse().map((x) => {
    const f = x.form, i = p.itens.indexOf(x), st = fold(f.situacao);
    const btn = (a, t, cls = '') => `<button type="button" class="btn mini${cls}" data-rem="${a}" data-i="${i}">${t}</button>`;
    const canMark = !p.faltam.includes('situacao');
    const acts = p.ok ? `<td class="gacts">${btn('edit', 'Editar')}${!canMark ? '' : st === 'confirmada' || st === 'cancelada' ? btn('PENDENTE', 'Voltar a pendente') : btn('CONFIRMADA', 'Confirmar') + btn('CANCELADA', 'Cancelar', ' kdanger')}</td>` : '';
    return `<tr><td><b>${esc(f.pedido || 'sem número')}</b><small>${f.data ? `pedido em ${br(f.data)}` : 'sem data'}</small></td><td>${esc(f.hospede)}${f.recibo ? `<small>recibo ${esc(f.recibo)}</small>` : ''}</td>
      <td>${stay(f.entradaAntes, f.saidaAntes)}</td><td>${stay(f.entrada, f.saida)}</td><td class="pnum">${cash(f.valor)}</td><td class="pnum">${cash(f.diferenca)}</td>
      <td><span class="kst ${COLOR[st] || 'mute'}">${esc(statusOf(x))}</span></td><td>${esc(f.obs)}${x.extras ? `<small>${esc(x.extras)}</small>` : ''}</td>${acts}</tr>`;
  });
}
export const rebookHead = (p) => `<th>Pedido</th><th>Hóspede</th><th>Período anterior</th><th>Novo período</th><th class="pnum">Valor pago</th><th class="pnum">Diferença</th><th>Situação</th><th>Observação</th>${p.ok ? '<th>Ações</th>' : ''}`;

export function fillForm(f, p, item, today) {
  const v = item ? item.form : { pedido: p.faltam.includes('pedido') ? '' : p.proximo, data: today, situacao: 'PENDENTE' };
  // Situação escrita à mão na planilha continua na lista, para não ser trocada sem querer.
  const list = [...(item ? [''] : []), ...p.situacoes, ...(v.situacao && !p.situacoes.includes(v.situacao) ? [v.situacao] : [])];
  f.elements.situacao.innerHTML = list.map((s) => `<option value="${esc(s)}">${esc(s || 'Sem situação')}</option>`).join('');
  FIELDS.forEach((k) => {
    const e = f.elements[k], old = v[k] ?? '';
    e.disabled = p.faltam.includes(k);
    e.value = e.type === 'date' && !isIso(old) ? '' : old;
    // Data que o campo não consegue mostrar: avisa e só troca se a pessoa preencher.
    e.title = e.type === 'date' && old && !isIso(old) ? `Na planilha está escrito: ${old}` : '';
  });
}
export function readForm(f, item) {
  return Object.fromEntries(FIELDS.map((k) => {
    const e = f.elements[k], v = e.value.trim().replace(/\s+/g, ' '), old = item?.form[k] ?? '';
    return [k, e.disabled || (e.type === 'date' && !v && old && !isIso(old)) ? old : v];
  }));
}
