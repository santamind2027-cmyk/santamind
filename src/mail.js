// Aba E-mail: a caixa de entrada de cada pessoa, direto pelo IMAP. A IA só entra nos botões de IA e nos horários que a pessoa ligar.
import * as api from './api.js';
import { next, weekText, weekBoxes } from './tarefas.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (d) => {
  if (!d) return '';
  const x = new Date(d), now = new Date();
  return x.toDateString() === now.toDateString()
    ? x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: x.getFullYear() === now.getFullYear() ? undefined : '2-digit' });
};
const who = (s) => (s || '').replace(/\s*<[^>]*>$/, '') || s || '';

let ready = false, busy = false, page = 0, q = '', items = [], st = null, openUid = null, cur = null, replyAll = false, organizing = false, sched = null, times = [], dates = [], total = 0, unseen = null;

const msg = (t) => { $('mmsg').textContent = t || ''; };

function showConnect(cancelable) {
  $('mbox').hidden = true; $('mconnect').hidden = false; $('mcancel').hidden = !cancelable;
  $('muser').value = st?.user || st?.suggest || '';
  $('mpass').value = '';
  $('mhost').value = st?.host && st.host !== st?.defaults?.host ? st.host : '';
}

const PRIO = [['', 'Ainda não organizados'], ['urgente', 'Urgente'], ['normal', 'Normal'], ['espera', 'Pode esperar'], ['feito', 'Respondidos']];
const pending = () => items.filter((m) => !m.priority && !m.answered);
const groupOf = (m) => (m.answered ? 'feito' : m.priority || '');

function row(m) {
  return `<li><button type="button" class="mitem${m.unread ? ' unread' : ''}${m.uid === openUid ? ' on' : ''}" data-uid="${m.uid}">
    <span class="mfrom">${esc(who(m.from))}</span><span class="mdate">${esc(when(m.date))}</span>
    <span class="msubj">${m.unread ? '<span class="sr">Não lida: </span>' : ''}${esc(m.subject)}</span>${m.summary || m.answered ? `<span class="msum">${m.answered ? '<span class="mtag done">Respondido</span>' : m.suggested ? '<span class="mtag">Resposta sugerida</span>' : ''}${esc(m.summary)}</span>` : ''}</button></li>`;
}

// Sem nenhuma prioridade, lista por data; depois de organizar, em grupos.
function draw() {
  const left = pending().length;
  $('mlist').innerHTML = !items.some((m) => m.priority) ? items.map(row).join('') : PRIO.map(([id, label]) => {
    const g = items.filter((m) => groupOf(m) === id);
    return g.length ? `<li class="mgroup p-${id || 'novo'}">${label} (${g.length})</li>${g.map(row).join('')}` : '';
  }).join('');
  if (!organizing) { $('mai').disabled = !left; $('mai').textContent = left || !items.length ? `Organizar com IA${left ? ` (${left})` : ''}` : 'Tudo organizado'; }
}

async function organize() {
  if (organizing) return;
  organizing = true; $('mai').disabled = true;
  const uids = pending().map((m) => m.uid), missed = [];
  try {
    for (let i = 0; i < uids.length; i += 15) {
      msg(`A IA está lendo os e-mails… ${i} de ${uids.length}`);
      const part = uids.slice(i, i + 15);
      const got = new Map((await api.mailCall('triage', { uids: part })).items.map((t) => [t.uid, t]));
      for (const m of items) { const t = got.get(m.uid); if (t) { m.priority = t.priority; m.summary = t.summary; m.suggested = !!t.suggested; } }
      missed.push(...part.filter((u) => !got.has(u)));
      draw();
    }
    msg(missed.length ? `A IA não classificou ${missed.length} e-mail(s). Clique de novo para tentar.` : 'E-mails organizados. A prioridade é uma sugestão da IA: confira antes de decidir.');
  } catch (e) { msg(e.message); }
  finally { organizing = false; draw(); }
}

async function prepare(btn) {
  const m = cur, f = $('mreply'), ta = $('mrtext'), out = $('mrmsg');
  if (f.hidden) openReply(false);
  if (m.draft && !ta.value.trim()) { // já escrita na varredura: não gasta outra chamada
    fillDraft(m.draft); m.draft = null; btn.textContent = 'Escrever outra com IA';
    return;
  }
  btn.disabled = true; out.textContent = 'A IA está escrevendo o rascunho…';
  try {
    const r = await api.mailCall('draft', { uid: m.uid, notes: ta.value.trim() });
    if (cur !== m || !ta.isConnected) return; // a pessoa já abriu outra mensagem
    fillDraft(r.text);
  } catch (e) { out.textContent = e.message; }
  finally { btn.disabled = false; }
}

function fillDraft(text) {
  $('mrtext').value = text; $('mrtext').rows = 14;
  $('mrmsg').textContent = /\[confirmar/i.test(text) ? 'Rascunho pronto. Complete os trechos [confirmar: …] antes de enviar.' : 'Rascunho pronto. Revise antes de enviar.';
}

/* ---------- varredura: na hora ou nos horários escolhidos ---------- */
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
function scanText(r) {
  if (!r) return '';
  const parts = [];
  if (r.novos != null) parts.push(r.novos ? `${plural(r.novos, 'e-mail novo', 'e-mails novos')} (${plural(r.urgente, 'urgente', 'urgentes')})` : 'nenhum e-mail novo');
  if (r.respostas) parts.push(plural(r.respostas, 'resposta sugerida', 'respostas sugeridas'));
  if (r.faltam) parts.push(`${r.faltam} para a próxima varredura`);
  if (r.erro) parts.push(`erro: ${r.erro}`);
  return parts.join(', ');
}

function drawSched() {
  if (!sched) return;
  const nx = sched.enabled ? next(sched.times, sched.weekdays, sched.dates) : null;
  const auto = nx ? `Próxima verificação automática: ${nx.text}.` : 'Nenhuma verificação automática agendada.';
  $('mlast').textContent = `${auto}${sched.last_run_at ? ` Última: ${new Date(sched.last_run_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}, ${scanText(sched.last_result)}` : ''}`;
}
const dateText = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} às ${d.slice(11)}`;
const localNow = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16).replace(' ', 'T');
function drawTimes() {
  const chips = (list, text) => list.map((t) => `<li><button type="button" class="btn mini" data-t="${esc(t)}" aria-label="Remover ${esc(text(t))}">${esc(text(t))} ✕</button></li>`).join('');
  $('matimes').innerHTML = chips(times, (t) => t);
  $('madates').innerHTML = chips(dates, dateText);
}
function fillSched() {
  times = [...sched.times]; dates = sched.dates.filter((d) => d > localNow());
  $('maweek').innerHTML = weekBoxes(sched.weekdays);
  $('maon').checked = sched.enabled; $('madraft').checked = sched.drafts;
  drawTimes();
}
function schedText() {
  if (!sched.enabled) return 'Salvo. A verificação automática está desligada.';
  return `Salvo. Os e-mails serão verificados ${[sched.times.length && weekText(sched.times, sched.weekdays), sched.dates.length && `em ${sched.dates.map(dateText).join(', ')}`].filter(Boolean).join(' e também ')}.`;
}
// Horário ou data nova na lista; quem adiciona quer que rode, então a verificação já fica ligada.
function addSlot(list, value) {
  if (!/[05]$/.test(value)) { $('mamsg').textContent = 'Use horários de 5 em 5 minutos, como 08:00 ou 14:35.'; return list; }
  $('maon').checked = true; $('mamsg').textContent = 'Clique em Salvar agendamento para valer.';
  return [...new Set([...list, value])].sort();
}
async function loadSched() {
  try { sched = await api.mailSchedule(); drawSched(); }
  catch { /* a caixa funciona sem isto */ }
}

async function scanNow() {
  const btn = $('mscan');
  btn.disabled = true; btn.textContent = 'Vasculhando…';
  msg('A IA está lendo os e-mails novos. Pode levar até 2 minutos.');
  let done;
  try {
    const r = await api.mailCall('scan');
    done = `Varredura pronta: ${scanText(r)}.`;
  } catch (e) { done = e.message; }
  await Promise.all([load(), loadSched()]);
  msg(done);
  btn.disabled = false; btn.textContent = 'Vasculhar agora';
}

function openReply(all) {
  replyAll = all;
  const me = (st?.user || '').toLowerCase();
  const strip = (s) => (s || '').split(',').map((x) => x.trim()).filter((x) => x && !x.toLowerCase().includes(me));
  const to = cur.from;
  const cc = replyAll ? [...strip(cur.to), ...strip(cur.cc)].filter((x) => x !== to) : [];
  $('mrto').textContent = `Para: ${to}${cc.length ? ` · Cc: ${cc.join(', ')}` : ''} · Assunto: ${/^\s*(re|res)\s*:/i.test(cur.subject) ? cur.subject : `Re: ${cur.subject}`}`;
  $('mrmsg').textContent = '';
  $('mreply').hidden = false; $('mrtext').focus();
}

function drawWho() {
  $('mwho').textContent = `Caixa: ${st.user} · ${plural(total, 'mensagem', 'mensagens')}${unseen != null ? `, ${plural(unseen, 'não lida', 'não lidas')}` : ''}`;
}

async function load(append = false) {
  if (busy) return; busy = true;
  msg(append ? 'Carregando mais…' : q ? 'Buscando…' : 'Carregando a caixa de entrada…');
  try {
    const r = await api.mailCall('list', { page: append ? page + 1 : 0, q });
    page = append ? page + 1 : 0;
    items = append ? items.concat(r.items) : r.items;
    total = r.total; unseen = r.unseen; drawWho();
    $('mmore').hidden = !r.more;
    if (r.unseen != null && !q) dispatchEvent(new CustomEvent('mail-unseen', { detail: r.unseen }));
    $('mclear').hidden = !q;
    draw();
    msg(items.length ? '' : q ? 'Nada encontrado.' : 'A caixa de entrada está vazia.');
  } catch (e) { msg(e.message); }
  finally { busy = false; }
}

async function read(uid) {
  openUid = uid; draw();
  const box = $('mread');
  box.hidden = false;
  box.innerHTML = '<p class="help">Abrindo a mensagem…</p>';
  try {
    const m = await api.mailCall('read', { uid });
    if (openUid !== uid) return;
    const atts = m.attachments.length ? `<p class="help">Anexos: ${m.attachments.map((a) => esc(a.name)).join(', ')} (abra no webmail para baixar)</p>` : '';
    box.innerHTML = `<button type="button" class="btn mini mback" id="mback">← Voltar</button>
      <h3>${esc(m.subject)}</h3>
      <p class="mhead"><b>De:</b> ${esc(m.from)}<br><b>Para:</b> ${esc(m.to)}${m.cc ? `<br><b>Cc:</b> ${esc(m.cc)}` : ''}<br><b>Data:</b> ${m.date ? esc(new Date(m.date).toLocaleString('pt-BR')) : ''}</p>
      <div class="brow mreplybar"><button type="button" class="btn mini pri" data-r="ai">${m.draft ? 'Ver resposta sugerida' : 'Preparar resposta com IA'}</button><button type="button" class="btn mini" data-r="1">Responder</button>${m.cc || (m.to || '').includes(',') ? '<button type="button" class="btn mini" data-r="all">Responder a todos</button>' : ''}</div>
      <form class="mreply" id="mreply" hidden>
        <p class="help" id="mrto"></p>
        <textarea id="mrtext" rows="7" maxlength="20000" aria-label="Sua resposta" placeholder="Escreva a sua resposta, ou anote o que quer dizer e clique em Preparar resposta com IA…"></textarea>
        <div class="brow"><button class="btn pri" type="submit">Enviar resposta</button><button class="btn" type="button" data-r="x">Cancelar</button></div>
        <p class="help" id="mrmsg" aria-live="polite"></p>
      </form>
      ${atts}<div class="mbody"></div>`;
    cur = m;
    const body = box.querySelector('.mbody');
    if (m.html) {
      // HTML do e-mail fica isolado: sem scripts e sem acesso ao hub. Links abrem em outra aba.
      const f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
      f.setAttribute('title', 'Conteúdo da mensagem');
      f.srcdoc = `<base target="_blank"><style>body{font-family:Inter,Arial,sans-serif;margin:12px;color:#111;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>${m.html}`;
      f.addEventListener('load', () => { try { f.style.height = `${Math.min(f.contentDocument?.body?.scrollHeight + 40 || 600, 4000)}px`; } catch { /* isolado */ } });
      body.appendChild(f);
    } else {
      const pre = document.createElement('pre');
      pre.textContent = m.text || '(mensagem sem texto)';
      body.appendChild(pre);
    }
    const it = items.find((x) => x.uid === uid);
    if (it?.unread && m.seen) {
      it.unread = false; draw();
      if (unseen > 0) { unseen--; drawWho(); dispatchEvent(new CustomEvent('mail-unseen', { detail: unseen })); }
    }
  } catch (e) { box.innerHTML = `<p class="help">${esc(e.message)}</p>`; }
}

async function status() {
  msg('Verificando o seu e-mail…');
  try {
    st = await api.mailCall('status');
    msg('');
    if (!st.connected) return showConnect(false);
    $('mconnect').hidden = true; $('mbox').hidden = false;
    load(); loadSched();
  } catch (e) { msg(e.message); }
}

export function openMail() {
  if (!ready) {
    ready = true;
    $('mconnect').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true; msg('Testando a conexão com o servidor de e-mail…');
      try {
        const r = await api.mailCall('connect', { user: $('muser').value, password: $('mpass').value, host: $('mhost').value, port: $('mport').value });
        $('mpass').value = '';
        st = { ...st, connected: true, user: r.user, host: $('mhost').value || st?.defaults?.host };
        $('mconnect').hidden = true; $('mbox').hidden = false; items = []; openUid = null; $('mread').hidden = true;
        sched = null; loadSched();
        await load();
      } catch (err) { msg(err.message); }
      finally { btn.disabled = false; }
    });
    $('mcancel').addEventListener('click', () => { $('mconnect').hidden = true; $('mbox').hidden = false; msg(''); });
    $('mchange').addEventListener('click', () => showConnect(true));
    $('mout').addEventListener('click', async (e) => {
      if (!confirm('Desconectar o seu e-mail do hub? A senha guardada será apagada.')) return;
      const btn = e.currentTarget; btn.disabled = true;
      try { await api.mailCall('disconnect'); st = { ...st, connected: false, user: null }; items = []; showConnect(false); msg('E-mail desconectado.'); }
      catch (err) { msg(err.message); }
      finally { btn.disabled = false; }
    });
    $('mreload').addEventListener('click', () => load());
    $('mai').addEventListener('click', organize);
    $('mscan').addEventListener('click', scanNow);
    $('mhours').addEventListener('click', async () => {
      const f = $('mauto');
      if (f.hidden && !sched) await loadSched();
      f.hidden = !f.hidden; $('mhours').setAttribute('aria-expanded', String(!f.hidden));
      if (f.hidden) return;
      $('mamsg').textContent = sched ? '' : 'Não consegui carregar o agendamento. Feche e abra de novo.';
      const now = localNow().slice(0, 10);
      $('madate').min = now; $('madate').value ||= now;
      if (sched) fillSched();
    });
    $('maadd').addEventListener('click', () => {
      const t = $('matime').value;
      if (!t) return;
      times = addSlot(times, t); drawTimes();
    });
    $('madadd').addEventListener('click', () => {
      const d = $('madate').value, t = $('madtime').value;
      if (!d || !t) { $('mamsg').textContent = 'Escolha a data e o horário.'; return; }
      if (`${d}T${t}` <= localNow()) { $('mamsg').textContent = 'Essa data e horário já passaram.'; return; }
      dates = addSlot(dates, `${d}T${t}`); drawTimes();
    });
    $('madates').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { dates = dates.filter((t) => t !== b.dataset.t); drawTimes(); } });
    $('matimes').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { times = times.filter((t) => t !== b.dataset.t); drawTimes(); } });
    $('mauto').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.submitter; if (btn) btn.disabled = true;
      try {
        sched = await api.saveMailSchedule({ enabled: $('maon').checked, times, dates, drafts: $('madraft').checked, weekdays: [...$('maweek').querySelectorAll(':checked')].map((x) => Number(x.dataset.w)) });
        drawSched(); fillSched();
        $('mamsg').textContent = schedText();
      } catch (x) { $('mamsg').textContent = x.message; }
      finally { if (btn) btn.disabled = false; }
    });
    $('mmore').addEventListener('click', () => load(true));
    $('msearch').addEventListener('submit', (e) => { e.preventDefault(); q = $('mq').value.trim(); load(); });
    $('mclear').addEventListener('click', () => { $('mq').value = ''; q = ''; load(); });
    $('mlist').addEventListener('click', (e) => { const b = e.target.closest('[data-uid]'); if (b) read(Number(b.dataset.uid)); });
    $('mread').addEventListener('click', (e) => {
      if (e.target.id === 'mback') { $('mread').hidden = true; openUid = null; draw(); return; }
      const r = e.target.dataset?.r;
      if (!r || !cur) return;
      const f = $('mreply');
      if (r === 'x') { f.hidden = true; return; }
      if (r === 'ai') { prepare(e.target); return; }
      openReply(r === 'all');
    });
    $('mread').addEventListener('submit', async (e) => {
      if (e.target.id !== 'mreply') return;
      e.preventDefault();
      const t = $('mrtext').value.trim(), btn = e.submitter;
      if (!t) { $('mrmsg').textContent = 'Escreva a resposta.'; return; }
      if (/\[confirmar/i.test(t) && !confirm('A resposta ainda tem trechos [confirmar: …]. Enviar assim mesmo?')) return;
      btn.disabled = true; $('mrmsg').textContent = 'Enviando…';
      try {
        const r = await api.mailCall('reply', { uid: cur.uid, text: t, all: replyAll });
        $('mreply').hidden = true; $('mrtext').value = '';
        const it = items.find((x) => x.uid === cur.uid);
        if (it) { it.suggested = false; it.answered = true; draw(); }
        const bar = $('mread').querySelector('.mreplybar');
        const note = document.createElement('p'); note.className = 'status on';
        note.textContent = `Resposta enviada para ${[...r.to, ...r.cc].join(', ')}.${r.saved ? ' A cópia está em Enviados.' : ''}`;
        bar.after(note);
      } catch (x) { $('mrmsg').textContent = x.message; }
      finally { btn.disabled = false; }
    });
  }
  if (!st) status();
  else if (st.connected) { load(); loadSched(); }
}
