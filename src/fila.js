// Fila de tarefas do painel: tabela com busca, filtros e "Mostrar mais". Só mostra o que o hub já sabe, sem IA.
// Item: { id, title, sub, agent, prio: alta|media|baixa, status: pendente|andamento|agendada|vista, bang, order, open(), acts: [[texto, função]] }
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
export const PRIO = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
export const STATUS = { andamento: 'Em andamento', pendente: 'Pendente', agendada: 'Agendada', vista: 'Vista' };
const PAGE = 6, STATUS_ORDER = Object.keys(STATUS), PRIO_ORDER = Object.keys(PRIO);

let items = [], shown = PAGE, opts = null, html = '';

const rank = (x) => `${STATUS_ORDER.indexOf(x.status)}${PRIO_ORDER.indexOf(x.prio)}${x.order || ''}`;

function draw() {
  const q = fold($('fq').value).split(/\s+/).filter(Boolean), f = { agent: $('fagent').value, prio: $('fprio').value, status: $('fstatus').value };
  const on = Object.values(f).filter(Boolean).length;
  $('ffilter').textContent = on ? `Filtros (${on})` : 'Filtros';
  $('ffilter').classList.toggle('on', !!on);
  const list = items.filter((x) => Object.entries(f).every(([k, v]) => !v || x[k] === v)
    && q.every((w) => fold(`${x.title} ${x.sub} ${opts.name(x.agent)} ${PRIO[x.prio]} ${STATUS[x.status]}`).includes(w)));
  const page = list.slice(0, shown);
  const out = page.map((x) => `<tr data-id="${esc(x.id)}">
      <td class="ftask"><button type="button" data-open>${x.bang ? '<i class="bang" role="img" aria-label="Resultado novo">!</i>' : ''}${esc(x.title)}</button><small>${esc(x.sub)}</small></td>
      <td class="fag">${opts.icon(x.agent)}<span>${esc(opts.name(x.agent))}</span></td>
      <td><span class="fprio p-${x.prio}"><span class="sr">Prioridade </span>${PRIO[x.prio]}</span></td>
      <td><span class="fst s-${x.status}">${STATUS[x.status]}</span></td>
      <td class="fmore"><details><summary aria-label="Ações: ${esc(x.title)}">•••</summary><div>${x.acts.map(([t], i) => `<button type="button" data-act="${i}">${esc(t)}</button>`).join('')}</div></details></td></tr>`).join('')
    || `<tr class="fempty"><td colspan="5">${items.length ? 'Nenhuma tarefa combina com a busca ou os filtros.' : `Nenhuma tarefa agora.${opts.canSchedule() ? ' Clique em Agendar tarefas para escolher os horários.' : ''}`}</td></tr>`;
  // Só troca o que mudou: a tela se atualiza sozinha e fecharia o menu de ações aberto.
  if (out !== html) { html = out; $('feed').innerHTML = out; }
  $('fcount').textContent = list.length ? `${page.length} de ${list.length} ${list.length === 1 ? 'tarefa' : 'tarefas'}` : '';
  $('fmore').hidden = list.length <= shown;
}

export function setQueue(list) {
  items = [...list].sort((a, b) => rank(a).localeCompare(rank(b)));
  // O filtro lista só os agentes que têm tarefa, sem perder o que já estava escolhido.
  const cur = $('fagent').value, ids = [...new Set([...items.map((x) => x.agent), ...(cur ? [cur] : [])])];
  const options = `<option value="">Todos</option>${ids.map((id) => `<option value="${id}"${id === cur ? ' selected' : ''}>${esc(opts.name(id))}</option>`).join('')}`;
  if ($('fagent')._html !== options) { $('fagent').innerHTML = options; $('fagent')._html = options; }
  draw();
}

// o: { name(agente), icon(agente), canSchedule() }
export function initQueue(o) {
  opts = o;
  const fill = (id, map) => { $(id).innerHTML = `<option value="">Todas</option>${Object.entries(map).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}`; };
  fill('fprio', PRIO); fill('fstatus', STATUS);
  $('fstatus').options[0].textContent = 'Todos';
  const again = () => { shown = PAGE; draw(); };
  $('fq').addEventListener('input', again);
  ['fagent', 'fprio', 'fstatus'].forEach((k) => $(k).addEventListener('change', again));
  $('ffilter').addEventListener('click', () => { const p = $('fpanel'); p.hidden = !p.hidden; $('ffilter').setAttribute('aria-expanded', String(!p.hidden)); });
  $('fclear').addEventListener('click', () => { ['fq', 'fagent', 'fprio', 'fstatus'].forEach((k) => { $(k).value = ''; }); again(); });
  $('fmore').addEventListener('click', () => { shown += PAGE; draw(); });
  const closeMenus = (but) => $('feed').querySelectorAll('details[open]').forEach((d) => { if (d !== but) d.open = false; });
  $('feed').addEventListener('click', (e) => {
    const x = items.find((i) => i.id === e.target.closest('tr')?.dataset.id); if (!x) return;
    const act = e.target.closest('[data-act]');
    if (act) { closeMenus(); x.acts[act.dataset.act][1](); return; }
    if (!e.target.closest('details')) x.open();
  });
  document.addEventListener('click', (e) => closeMenus(e.target.closest('#feed details')));
  document.addEventListener('keydown', (e) => { const d = e.key === 'Escape' && $('feed').querySelector('details[open]'); if (d) { d.open = false; d.querySelector('summary').focus(); } });
}
