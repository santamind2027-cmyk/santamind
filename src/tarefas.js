// Tarefas agendadas dos agentes: as linhas delas na fila do painel (fila.js), o "!" de resultado novo e a janela de horários.
// Nenhuma tarefa daqui usa IA; a varredura de e-mail é configurada na tela E-mail e só aparece junto.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'America/Sao_Paulo';
const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const hourOf = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(d);
const br = (s) => s.split('-').reverse().slice(0, 2).join('/');
const n = (v, one, many) => `${v} ${v === 1 ? one : many}`;
// Dias da semana de 0 (domingo) a 6 (sábado); na tela, a semana começa na segunda.
const DOW = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const WEEK = [1, 2, 3, 4, 5, 6, 0], ALL = [0, 1, 2, 3, 4, 5, 6];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const target = (r) => (r.target_dow != null ? DOW[r.target_dow] : r.day_offset ? 'amanhã' : 'hoje');
const RUN_MS = 3 * 60 * 1000; // rodando há mais que isso: a busca caiu no meio
const MAIL_RUN_MS = 5 * 60 * 1000;

// agent: quem faz; screen: tela que mostra o resultado; day/time: sugestão para quem ainda não configurou.
const TASKS = {
  pagamentos: {
    agent: 'reservas', screen: 'pagamentos', adminOnly: true, title: 'Conferir reservas', day: 0, time: '08:00',
    help: 'Compara o rooming list com o TOTVS e mostra o que não bate e o que falta pagar.', dayLabel: 'Reservas que chegam',
    text: (r) => [n(r.todas, 'reserva', 'reservas'), `${r.ok} ${r.ok === 1 ? 'certa' : 'certas'}`, r.dif && `${r.dif} não ${r.dif === 1 ? 'bate' : 'batem'}`, r.falta && `${r.falta} com pagamento em falta`,
      r.verificar && `${r.verificar} para conferir à mão`, r.totvs && `TOTVS sem atualizar desde ${when(r.totvs)}`].filter(Boolean).join(', '),
  },
  chegadas: {
    agent: 'estada', screen: 'chegadas', title: 'Gerar rooming list', day: 1, time: '18:00',
    help: 'Prepara a lista de chegadas do dia. Ao abrir, é só imprimir ou exportar para o Excel.', dayLabel: 'Chegadas',
    text: (r) => [n(r.quartos, 'quarto', 'quartos'), n(r.hospedes, 'hóspede', 'hóspedes'), r.fora && `${n(r.fora, 'linha', 'linhas')} da planilha sem nome ou período`].filter(Boolean).join(', '),
  },
  email: {
    agent: 'email', screen: 'email', title: 'Ler e-mails novos',
    text: (r) => [n(r.novos || 0, 'e-mail novo', 'e-mails novos'), r.urgente && n(r.urgente, 'urgente', 'urgentes'), r.respostas && n(r.respostas, 'resposta sugerida', 'respostas sugeridas')].filter(Boolean).join(', '),
  },
};

let rows = {}, opts = null, draft = {};

// "hoje às 08:00", "ontem às 18:00" ou "20/12 às 08:00"
function when(ts) {
  const d = new Date(ts), day = dayOf(d), diff = Math.round((Date.parse(dayOf(new Date())) - Date.parse(day)) / 86400000);
  return `${diff === 0 ? 'hoje' : diff === 1 ? 'ontem' : br(day)} às ${hourOf(d)}`;
}
// Próxima vez que roda: nos dias da semana escolhidos ou em uma data avulsa ("AAAA-MM-DDTHH:MM"), o que vier primeiro.
export function next(times, weekdays = ALL, dates = []) {
  const now = hourOf(new Date()), today = dayOf(new Date()), list = [...times].sort(), dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const found = dates.filter((x) => x > `${today}T${now}`).map((x) => ({ d: Math.round((Date.parse(x.slice(0, 10)) - Date.parse(today)) / 86400000), t: x.slice(11), day: br(x.slice(0, 10)) }));
  for (let d = 0; d <= 7; d++) {
    const t = d ? list[0] : list.find((x) => x > now), day = (dow + d) % 7;
    if (t && weekdays.includes(day)) { found.push({ d, t, day: d === 7 ? `${DOW[day]} que vem` : DOW[day] }); break; }
  }
  const [first] = found.map((x) => ({ ...x, key: `${String(x.d).padStart(3, '0')}${x.t}` })).sort((a, b) => (a.key < b.key ? -1 : 1));
  return first ? { key: first.key, text: `${first.d === 0 ? 'hoje' : first.d === 1 ? 'amanhã' : first.day} às ${first.t}` } : null;
}
// "todos os dias às 08:00", "segunda e sexta às 08:00, 14:00"
export function weekText(times, weekdays) {
  const days = WEEK.filter((w) => weekdays.includes(w)).map((w) => DOW[w]);
  return `${days.length === 7 ? 'todos os dias' : days.join(', ').replace(/, ([^,]*)$/, ' e $1')} às ${times.join(', ')}`;
}
export const weekBoxes = (weekdays) => WEEK.map((w) => `<label><input type="checkbox" data-w="${w}" aria-label="${cap(DOW[w])}"${weekdays.includes(w) ? ' checked' : ''}><i>${cap(DOW[w].slice(0, 3))}</i></label>`).join('');
const usable = (k) => opts.can(TASKS[k].agent) && (!TASKS[k].adminOnly || opts.isAdmin());
const kinds = () => Object.keys(TASKS).filter(usable);
const running = (k, r) => r.running_at && Date.now() - new Date(r.running_at) < (k === 'email' ? MAIL_RUN_MS : RUN_MS);
// Tem resultado que a pessoa ainda não abriu? No e-mail, só quando chegou algo novo ou deu erro.
const isNew = (k, r) => !!r?.last_run_at && !!r.last_result && (!r.seen_at || new Date(r.seen_at) < new Date(r.last_run_at))
  && (k !== 'email' || r.last_result.novos > 0 || !!r.last_result.erro);
const resultText = (k, r) => (r.erro ? r.erro : TASKS[k].text(r));

export const pending = (agent) => kinds().filter((k) => TASKS[k].agent === agent && isNew(k, rows[k])).length;

export async function loadTasks() {
  if (!opts) return;
  try { rows = await api.loadTasks(); opts.onChange(); } catch (e) { console.error(e); /* o painel funciona sem isto */ }
}

// Um resultado vira uma ou mais linhas da fila: [título, prioridade, grupo que a tela abre].
const FINDINGS = {
  pagamentos: (r, d) => [
    r.falta && [`${n(r.falta, 'reserva', 'reservas')} com pagamento em falta`, 'alta', 'falta'],
    r.dif && [`${n(r.dif, 'reserva', 'reservas')} com valor que não bate`, 'alta', 'dif'],
    r.verificar && [`${n(r.verificar, 'reserva', 'reservas')} para conferir à mão`, 'media', 'verificar'],
    !(r.falta || r.dif || r.verificar) && [r.todas ? `Reservas de ${d} conferidas: tudo certo` : `Nenhuma reserva chegando em ${d}`, 'baixa', 'todas'],
  ],
  chegadas: (r, d) => [[r.quartos ? `Rooming list de ${d} pronto` : `Nenhuma chegada em ${d}`, r.quartos ? 'media' : 'baixa']],
  email: (r) => [r.novos > 0 && [`${n(r.novos, 'e-mail novo lido', 'e-mails novos lidos')} pela IA`, r.urgente ? 'alta' : 'media']],
};
const OLD_MS = 2 * 86400000; // resultado já visto sai da fila depois disso

// Tarefas agendadas para a fila do painel: o que está rodando, os resultados e a próxima vez de cada uma.
export function taskItems() {
  return kinds().filter((k) => rows[k]).flatMap((k) => {
    const t = TASKS[k], r = rows[k], fresh = isNew(k, r), run = running(k, r), last = r.last_result, nx = r.enabled ? next(r.times, r.weekdays, r.dates) : null;
    const title = t.day == null ? t.title : `${t.title} de ${target(r)}`;
    const hours = ['Mudar dias e horários', () => (k === 'email' ? opts.open('email') : openTasks(t.agent))];
    const again = k !== 'email' && !run && ['Rodar agora', () => runFromQueue(k)];
    const base = { agent: t.agent };
    const list = [];
    if (run) list.push({ ...base, id: `${k}:run`, title, sub: 'Buscando agora', prio: 'media', status: 'andamento', open: () => opts.open(t.screen), acts: [hours] });
    if (failed[k]) list.push({ ...base, id: `${k}:fail`, title: `${t.title}: não consegui rodar`, sub: failed[k], prio: 'alta', status: 'pendente', open: () => openTasks(t.agent), acts: [again, hours].filter(Boolean) });
    if (last && (fresh || Date.now() - new Date(r.last_run_at) < OLD_MS)) {
      const day = last.dia ? br(last.dia) : '', see = fresh && ['Marcar como vista', () => markSeen(k)];
      const found = last.erro ? [[`${t.title}: não deu certo`, 'alta']] : FINDINGS[k](last, day).filter(Boolean);
      found.forEach(([name, prio, view], i) => {
        const open = () => seeTask(k, view), done = `Feito ${when(r.last_run_at)}`;
        list.push({ ...base, id: `${k}:${view || i}`, title: name, prio, status: fresh ? 'pendente' : 'vista', bang: fresh, open, acts: [['Abrir', open], see, again, hours].filter(Boolean),
          sub: last.erro ? `${last.erro} ${done}` : k === 'pagamentos' ? `${n(last.todas, 'reserva conferida', 'reservas conferidas')}, chegada em ${day}${last.totvs ? `. TOTVS sem atualizar desde ${when(last.totvs)}` : ''}. ${done}` : `${resultText(k, last)}. ${done}` });
      });
    }
    if (nx && !run) list.push({ ...base, id: `${k}:next`, title, sub: `Agendada para ${nx.text}${r.running_at ? '. A última busca foi interrompida' : ''}`, prio: 'baixa', status: 'agendada', order: nx.key, open: hours[1], acts: [again, hours].filter(Boolean) });
    return list;
  });
}
// "Rodar agora" pela fila usa o dia que está salvo na tarefa.
let failed = {};
async function runFromQueue(k) {
  const r = rows[k];
  delete failed[k];
  r.running_at = new Date().toISOString(); opts.onChange();
  try { await api.runTask(k, r.day_offset, r.target_dow); } catch (e) { failed[k] = e.message; r.running_at = null; }
  await loadTasks(); opts.onChange();
}

// Itens do menu do agente: os resultados novos vêm primeiro.
export const menuItems = (agent) => kinds().filter((k) => TASKS[k].agent === agent && isNew(k, rows[k]))
  .map((k) => ({ kind: k, title: `Ver resultado: ${TASKS[k].title}${rows[k].last_result.dia ? ` de ${br(rows[k].last_result.dia)}` : ''}`, text: resultText(k, rows[k].last_result) }));
export const hasTasks = (agent) => kinds().some((k) => TASKS[k].agent === agent);

function markSeen(kind) {
  const r = rows[kind];
  if (!isNew(kind, r)) return;
  r.seen_at = r.last_run_at; opts.onChange();
  api.seeTask(kind, r.last_run_at).catch((e) => console.error(e));
}
export function seeTask(kind, view) {
  const day = rows[kind]?.last_result?.dia;
  markSeen(kind);
  opts.open(TASKS[kind].screen, day, view);
}
// A caixa de e-mail é uma só: abrir a tela já conta como visto.
export const mailOpened = () => markSeen('email');

/* ---------- janela "Agendar tarefas" ---------- */
const chips = (k) => draft[k].times.map((t) => `<li><button type="button" class="btn mini" data-del="${t}" aria-label="Remover ${t}">${t} ✕</button></li>`).join('') || '<li class="help">Nenhum horário escolhido.</li>';

const option = (d, v, label) => `<option value="${v}"${v === (d.dow == null ? String(d.day) : `d${d.dow}`) ? ' selected' : ''}>${label}</option>`;

function drawDialog(only) {
  const list = kinds().filter((k) => !only || TASKS[k].agent === only), own = list.filter((k) => k !== 'email');
  draft = {};
  own.forEach((k) => {
    const r = rows[k], t = TASKS[k], set = r?.times.length;
    draft[k] = { enabled: !!r?.enabled, times: set ? [...r.times] : [t.time], day: set ? r.day_offset : t.day, dow: set ? r.target_dow ?? null : null, weekdays: [...(r?.weekdays ?? ALL)] };
  });
  const mail = rows.email, mailNext = mail?.enabled && next(mail.times, mail.weekdays, mail.dates);
  $('tkList').innerHTML = own.map((k) => {
    const t = TASKS[k], d = draft[k];
    return `<fieldset class="tkitem" data-k="${k}"><legend>${esc(opts.name(t.agent))}</legend>
      <label class="chk"><input type="checkbox" data-f="on"${d.enabled ? ' checked' : ''}> ${t.title} automaticamente</label>
      <p class="help">${t.help}</p>
      <div class="tkset"><label>${t.dayLabel}<select data-f="day">${[['0', 'Hoje'], ['1', 'Amanhã']].map((o) => option(d, ...o)).join('')}<optgroup label="Dia da semana (o próximo)">${WEEK.map((w) => option(d, `d${w}`, cap(DOW[w]))).join('')}</optgroup></select></label>
        <label>Novo horário<input type="time" step="300" value="${t.time}" data-f="time"></label><button type="button" class="btn" data-add>Adicionar</button></div>
      <div class="tkweek" role="group" aria-label="Dias em que a tarefa roda"><span>Rodar em</span>${weekBoxes(d.weekdays)}</div>
      <ul class="matimes" aria-label="Horários de ${t.title}">${chips(k)}</ul>
      <div class="brow"><button type="button" class="btn mini" data-run>Rodar agora</button><span class="help" data-note aria-live="polite"></span></div>
    </fieldset>`;
  }).join('') + (list.includes('email') ? `<fieldset class="tkitem"><legend>${esc(opts.name('email'))}</legend>
      <p class="help">Ler e-mails novos: ${mailNext ? `próxima vez ${esc(mailNext.text)}` : 'nada agendado'}. Esta tarefa usa IA. Os dias e horários ficam na tela E-mail, no botão Agendar.</p>
      <a class="btn mini" href="#email">Abrir E-mail</a></fieldset>` : '');
  $('tkSave').hidden = !own.length;
  $('tkMsg').textContent = list.length ? '' : 'Nenhum agente liberado para você tem tarefa agendada.';
}

export async function openTasks(only) {
  drawDialog(only);
  $('tkDialog').showModal();
  // Outra aba pode ter mudado os horários: relê, sem apagar o que a pessoa já começou a mexer.
  const before = JSON.stringify(draft);
  await loadTasks();
  if ($('tkDialog').open && JSON.stringify(draft) === before) drawDialog(only);
}

async function save(e) {
  e.preventDefault();
  const wrong = Object.keys(draft).find((k) => draft[k].enabled && !draft[k].times.length);
  if (wrong) { $('tkMsg').textContent = `Escolha pelo menos um horário para "${TASKS[wrong].title}".`; return; }
  const noDay = Object.keys(draft).find((k) => draft[k].enabled && !draft[k].weekdays.length);
  if (noDay) { $('tkMsg').textContent = `Escolha pelo menos um dia da semana para "${TASKS[noDay].title}".`; return; }
  $('tkSave').disabled = true; $('tkMsg').textContent = 'Salvando…';
  try {
    await Promise.all(Object.entries(draft).map(([k, d]) => api.saveTask(k, d)));
    await loadTasks();
    $('tkDialog').close();
  } catch (x) { $('tkMsg').textContent = `Não consegui salvar: ${x.message}`; }
  finally { $('tkSave').disabled = false; }
}

async function runNow(btn, box) {
  const k = box.dataset.k, note = box.querySelector('[data-note]');
  btn.disabled = true; note.textContent = 'Fazendo a busca…';
  try { const r = await api.runTask(k, draft[k].day, draft[k].dow); note.textContent = `${r.erro ? 'Não deu certo. ' : 'Pronto: '}${resultText(k, r)}.`.replace(/\.\.$/, '.'); }
  catch (x) { note.textContent = x.message; }
  finally { btn.disabled = false; }
  loadTasks();
}

// o: { can(agente), isAdmin(), name(agente), onChange(), open(tela, dia, grupo) }
export function initTasks(o) {
  opts = o;
  const box = (e) => e.target.closest('[data-k]');
  $('tkOpen').addEventListener('click', () => openTasks());
  $('tkClose').addEventListener('click', () => $('tkDialog').close());
  $('tkForm').addEventListener('submit', save);
  $('tkList').addEventListener('change', (e) => {
    const d = draft[box(e)?.dataset.k]; if (!d) return;
    if (e.target.dataset.f === 'on') d.enabled = e.target.checked;
    if (e.target.dataset.f === 'day') {
      const v = e.target.value;
      if (v[0] === 'd') d.dow = Number(v[1]); else { d.day = Number(v); d.dow = null; }
    }
    if (e.target.dataset.w) { const w = Number(e.target.dataset.w); d.weekdays = e.target.checked ? [...d.weekdays, w].sort() : d.weekdays.filter((x) => x !== w); }
  });
  $('tkList').addEventListener('click', (e) => {
    if (e.target.closest('a')) { $('tkDialog').close(); return; }
    const f = box(e), b = e.target.closest('button'); if (!f || !b) return;
    const d = draft[f.dataset.k];
    if ('run' in b.dataset) { runNow(b, f); return; }
    if ('add' in b.dataset) {
      const v = f.querySelector('[data-f="time"]').value;
      if (!v) return;
      if (Number(v.slice(3)) % 5) { $('tkMsg').textContent = 'Use horários de 5 em 5 minutos, como 08:00 ou 18:30.'; return; }
      d.times = [...new Set([...d.times, v])].sort();
    }
    if (b.dataset.del) d.times = d.times.filter((t) => t !== b.dataset.del);
    $('tkMsg').textContent = '';
    f.querySelector('.matimes').innerHTML = chips(f.dataset.k);
  });
}
