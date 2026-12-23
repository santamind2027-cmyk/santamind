// Tarefas agendadas dos agentes: a lista "Em andamento" do painel, o "!" de resultado novo e a janela de horários.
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
// Próxima vez que roda, nos dias da semana escolhidos (a varredura de e-mail roda todos os dias).
function next(times, weekdays = ALL) {
  const now = hourOf(new Date()), list = [...times].sort(), dow = new Date(`${dayOf(new Date())}T00:00:00Z`).getUTCDay();
  for (let d = 0; d <= 7; d++) {
    const t = d ? list[0] : list.find((x) => x > now), day = (dow + d) % 7;
    if (t && weekdays.includes(day)) return { key: `${d}${t}`, text: `${d === 0 ? 'hoje' : d === 1 ? 'amanhã' : d === 7 ? `${DOW[day]} que vem` : DOW[day]} às ${t}` };
  }
  return null;
}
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
export function clearTasks() { rows = {}; if ($('tkDialog').open) $('tkDialog').close(); }

// Linhas do painel: primeiro o que tem resultado para ver, depois as próximas, pela hora.
export function taskRows() {
  return kinds().filter((k) => rows[k] && (rows[k].enabled || isNew(k, rows[k]))).map((k) => {
    const t = TASKS[k], r = rows[k], fresh = isNew(k, r), run = running(k, r), nx = r.enabled && r.times.length ? next(r.times, r.weekdays) : null, last = r.last_result;
    const day = last?.dia ? ` de ${br(last.dia)}` : '';
    const dead = !run && r.running_at;
    const title = fresh ? `${t.title}${day}` : t.day == null ? t.title : `${t.title} de ${target(r)}`;
    const info = [
      fresh && `${resultText(k, last)}. Feito ${when(r.last_run_at)}.`,
      dead && 'A última busca foi interrompida.',
      fresh && nx && `Próxima ${nx.text}.`,
      !fresh && last && `Última: ${when(r.last_run_at)}, ${last.erro ? 'não deu certo' : resultText(k, last)}.`,
    ].filter(Boolean).join(' ');
    const tag = run ? '<span class="tag">Rodando</span>'
      : fresh ? `<button type="button" class="btn mini pri" data-see="${k}" aria-label="Ver resultado: ${esc(title)}">Ver</button>`
        : `<span class="tag plan">Agendada: ${esc(nx?.text || 'sem horário')}</span>`;
    return { sort: fresh ? '' : nx?.key || '9', html: `<li class="task${fresh ? ' new' : ''}"><span>${esc(opts.name(t.agent))}</span><span><b>${fresh ? '<i class="bang" role="img" aria-label="Resultado novo">!</i>' : ''}${esc(title)}</b><small${fresh && last.erro ? ' class="pwarn"' : ''}>${esc(info)}</small></span>${tag}</li>` };
  }).sort((a, b) => a.sort.localeCompare(b.sort)).map((x) => x.html);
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
export function seeTask(kind) {
  const day = rows[kind]?.last_result?.dia;
  markSeen(kind);
  opts.open(TASKS[kind].screen, day);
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
  const mail = rows.email;
  $('tkList').innerHTML = own.map((k) => {
    const t = TASKS[k], d = draft[k];
    return `<fieldset class="tkitem" data-k="${k}"><legend>${esc(opts.name(t.agent))}</legend>
      <label class="chk"><input type="checkbox" data-f="on"${d.enabled ? ' checked' : ''}> ${t.title} automaticamente</label>
      <p class="help">${t.help}</p>
      <div class="tkset"><label>${t.dayLabel}<select data-f="day">${[['0', 'Hoje'], ['1', 'Amanhã']].map((o) => option(d, ...o)).join('')}<optgroup label="Dia da semana (o próximo)">${WEEK.map((w) => option(d, `d${w}`, cap(DOW[w]))).join('')}</optgroup></select></label>
        <label>Novo horário<input type="time" step="300" value="${t.time}" data-f="time"></label><button type="button" class="btn" data-add>Adicionar</button></div>
      <div class="tkweek" role="group" aria-label="Dias em que a tarefa roda"><span>Rodar em</span>${WEEK.map((w) => `<label><input type="checkbox" data-w="${w}" aria-label="${cap(DOW[w])}"${d.weekdays.includes(w) ? ' checked' : ''}><i>${cap(DOW[w].slice(0, 3))}</i></label>`).join('')}</div>
      <ul class="matimes" aria-label="Horários de ${t.title}">${chips(k)}</ul>
      <div class="brow"><button type="button" class="btn mini" data-run>Rodar agora</button><span class="help" data-note aria-live="polite"></span></div>
    </fieldset>`;
  }).join('') + (list.includes('email') ? `<fieldset class="tkitem"><legend>${esc(opts.name('email'))}</legend>
      <p class="help">Ler e-mails novos: ${mail?.enabled ? `todos os dias às ${mail.times.map(esc).join(', ')}` : 'desligado'}. Esta tarefa usa IA. Os horários ficam na tela E-mail, no botão Horários.</p>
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

// o: { can(agente), isAdmin(), name(agente), onChange(), open(tela, dia) }
export function initTasks(o) {
  opts = o;
  const box = (e) => e.target.closest('[data-k]');
  $('feed').addEventListener('click', (e) => { const b = e.target.closest('[data-see]'); if (b) seeTask(b.dataset.see); });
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
