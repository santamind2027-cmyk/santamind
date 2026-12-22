// Aba E-mail: a caixa de entrada de cada pessoa, direto pelo IMAP, sem IA. Só leitura.
import * as api from './api.js';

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

let ready = false, busy = false, page = 0, q = '', items = [], st = null, openUid = null;

const msg = (t) => { $('mmsg').textContent = t || ''; };

function showConnect(cancelable) {
  $('mbox').hidden = true; $('mconnect').hidden = false; $('mcancel').hidden = !cancelable;
  $('muser').value = st?.user || st?.suggest || '';
  $('mpass').value = '';
  $('mhost').value = st?.host && st.host !== st?.defaults?.host ? st.host : '';
}

function draw() {
  $('mlist').innerHTML = items.map((m) => `<li><button type="button" class="mitem${m.unread ? ' unread' : ''}${m.uid === openUid ? ' on' : ''}" data-uid="${m.uid}">
    <span class="mfrom">${esc(who(m.from))}</span><span class="mdate">${esc(when(m.date))}</span>
    <span class="msubj">${m.unread ? '<span class="sr">Não lida: </span>' : ''}${esc(m.subject)}</span></button></li>`).join('');
}

async function load(append = false) {
  if (busy) return; busy = true;
  msg(append ? 'Carregando mais…' : q ? 'Buscando…' : 'Carregando a caixa de entrada…');
  try {
    const r = await api.mailCall('list', { page: append ? page + 1 : 0, q });
    page = append ? page + 1 : 0;
    items = append ? items.concat(r.items) : r.items;
    $('mwho').textContent = `${st.user} · ${r.total} mensagens${r.unseen != null ? `, ${r.unseen} não lidas` : ''}`;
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
      ${atts}<div class="mbody"></div>`;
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
    if (it) { it.unread = false; draw(); }
  } catch (e) { box.innerHTML = `<p class="help">${esc(e.message)}</p>`; }
}

async function status() {
  msg('Verificando o seu e-mail…');
  try {
    st = await api.mailCall('status');
    msg('');
    if (!st.connected) return showConnect(false);
    $('mconnect').hidden = true; $('mbox').hidden = false;
    load();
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
    $('mmore').addEventListener('click', () => load(true));
    $('msearch').addEventListener('submit', (e) => { e.preventDefault(); q = $('mq').value.trim(); load(); });
    $('mclear').addEventListener('click', () => { $('mq').value = ''; q = ''; load(); });
    $('mlist').addEventListener('click', (e) => { const b = e.target.closest('[data-uid]'); if (b) read(Number(b.dataset.uid)); });
    $('mread').addEventListener('click', (e) => { if (e.target.id === 'mback') { $('mread').hidden = true; openUid = null; draw(); } });
  }
  if (!st) status();
  else if (st.connected) load();
}
