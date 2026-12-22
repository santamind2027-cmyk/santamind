// Aba Instagram: posts e comentários da conta do hotel, sem IA. A equipe pode responder; a resposta sai pela conta do hotel.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const cut = (s, n) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

let ready = false, busy = false, st = null, posts = [], after = null, openId = null, comments = [], cAfter = null;
const msg = (t) => { $('imsg').textContent = t || ''; };

function showConnect(cancelable) {
  $('ibox').hidden = true; $('inone').hidden = true;
  $('iconnect').hidden = false; $('icancel').hidden = !cancelable; $('itoken').value = '';
}

function drawPosts() {
  $('ilist').innerHTML = posts.map((p) => {
    const img = p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url;
    return `<li><button type="button" class="mitem ipost${p.id === openId ? ' on' : ''}" data-id="${esc(p.id)}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : '<span class="inoimg"></span>'}
      <span class="itxt"><span class="msubj">${esc(cut(p.caption, 90) || '(sem legenda)')}</span>
      <span class="mdate">${esc(when(p.timestamp))} · 💬 ${p.comments_count ?? 0} · ♥ ${p.like_count ?? 0}</span></span></button></li>`;
  }).join('');
}

const one = (c, child) => `<li class="icom${child ? ' child' : ''}">
  <p><b>@${esc(c.username || '')}</b> <span class="mdate">${esc(when(c.timestamp))}</span></p>
  <p class="ctext">${esc(c.text)}</p>
  ${child ? '' : `<button type="button" class="btn mini irep" data-id="${esc(c.id)}" data-user="${esc(c.username || '')}">Responder</button>
  <form class="irform" data-id="${esc(c.id)}" hidden><textarea rows="2" maxlength="2200" aria-label="Resposta para @${esc(c.username || '')}"></textarea>
  <div class="brow"><button class="btn pri mini" type="submit">Enviar resposta</button><button class="btn mini" type="button" data-x="1">Cancelar</button></div><p class="help" aria-live="polite"></p></form>`}
  ${(c.replies?.data || []).length ? `<ul>${[...c.replies.data].sort((a, b) => a.timestamp.localeCompare(b.timestamp)).map((r) => one(r, true)).join('')}</ul>` : ''}
</li>`;

function drawPost() {
  const p = posts.find((x) => x.id === openId);
  if (!p) return;
  $('iread').innerHTML = `<button type="button" class="btn mini mback" id="iback">← Voltar</button>
    <p class="help">${esc(when(p.timestamp))} · <a href="${esc(p.permalink)}" target="_blank" rel="noopener">Abrir no Instagram</a></p>
    <p class="icap">${esc(p.caption || '(sem legenda)')}</p>
    <h3>Comentários</h3>
    ${comments.length ? `<ul class="icoms">${comments.map((c) => one(c)).join('')}</ul>` : '<p class="help">Nenhum comentário ainda.</p>'}
    ${cAfter ? '<button type="button" class="btn mini" id="icmore">Carregar mais comentários</button>' : ''}`;
}

async function openPost(id, more = false) {
  openId = id; drawPosts();
  const box = $('iread'); box.hidden = false;
  if (!more) { comments = []; cAfter = null; box.innerHTML = '<p class="help">Carregando os comentários…</p>'; }
  try {
    const r = await api.igCall('comments', { id, after: more ? cAfter : '' });
    if (openId !== id) return;
    comments = more ? comments.concat(r.items) : r.items; cAfter = r.after;
    drawPost();
  } catch (e) { box.innerHTML = `<button type="button" class="btn mini mback" id="iback">← Voltar</button><p class="help">${esc(e.message)}</p>`; }
}

async function load(more = false) {
  if (busy) return; busy = true;
  msg(more ? 'Carregando mais posts…' : 'Carregando os posts…');
  try {
    const r = await api.igCall('media', { after: more ? after : '' });
    posts = more ? posts.concat(r.items) : r.items; after = r.after;
    if (r.profile) $('iwho').textContent = `@${r.profile.username}${r.profile.followers != null ? ` · ${r.profile.followers} seguidores` : ''}${r.profile.posts != null ? ` · ${r.profile.posts} posts` : ''}`;
    $('imore').hidden = !after;
    drawPosts();
    msg(posts.length ? '' : 'A conta ainda não tem posts.');
  } catch (e) { msg(e.message); }
  finally { busy = false; }
}

async function status() {
  msg('Verificando o Instagram…');
  try { st = await api.igCall('status'); } catch (e) { msg(e.message); return; }
  msg('');
  $('ichange').hidden = $('iout').hidden = !st.isAdmin;
  if (!st.connected) { if (st.isAdmin) showConnect(false); else { $('ibox').hidden = true; $('iconnect').hidden = true; $('inone').hidden = false; } return; }
  $('iconnect').hidden = true; $('inone').hidden = true; $('ibox').hidden = false;
  $('iwho').textContent = `@${st.username}`;
  load();
}

function wire() {
  $('iconnect').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = e.submitter; b.disabled = true; msg('Conectando…');
    try {
      const r = await api.igCall('connect', { token: $('itoken').value });
      $('itoken').value = ''; msg(`Conectado: @${r.username}.`);
      await status();
    } catch (x) { msg(x.message); }
    finally { b.disabled = false; }
  });
  $('icancel').addEventListener('click', () => { $('iconnect').hidden = true; $('ibox').hidden = false; msg(''); });
  $('ichange').addEventListener('click', () => showConnect(true));
  $('iout').addEventListener('click', async () => {
    if (!confirm('Desconectar o Instagram do hotel para toda a equipe?')) return;
    try { await api.igCall('disconnect'); posts = []; openId = null; $('iread').hidden = true; await status(); } catch (e) { msg(e.message); }
  });
  $('ireload').addEventListener('click', () => { load(); if (openId) openPost(openId); });
  $('imore').addEventListener('click', () => load(true));
  $('ilist').addEventListener('click', (e) => { const b = e.target.closest('.ipost'); if (b) openPost(b.dataset.id); });
  $('iread').addEventListener('click', (e) => {
    if (e.target.id === 'iback') { openId = null; $('iread').hidden = true; drawPosts(); return; }
    if (e.target.id === 'icmore') { openPost(openId, true); return; }
    const rep = e.target.closest('.irep');
    if (rep) {
      const f = rep.nextElementSibling; f.hidden = false; rep.hidden = true;
      const t = f.querySelector('textarea'); if (!t.value) t.value = `@${rep.dataset.user} `; t.focus();
      return;
    }
    if (e.target.dataset.x) { const f = e.target.closest('form'); f.hidden = true; f.previousElementSibling.hidden = false; }
  });
  $('iread').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, t = f.querySelector('textarea'), note = f.querySelector('.help'), b = e.submitter;
    if (!t.value.trim()) { note.textContent = 'Escreva a resposta.'; return; }
    b.disabled = true; note.textContent = 'Enviando…';
    try {
      const r = await api.igCall('reply', { id: f.dataset.id, text: t.value });
      const c = comments.find((x) => x.id === f.dataset.id);
      if (c) { c.replies = c.replies || { data: [] }; c.replies.data.push({ id: r.id, text: r.text, username: r.username, timestamp: r.timestamp }); }
      drawPost();
    } catch (x) { note.textContent = x.message; b.disabled = false; }
  });
}

export function openInsta() {
  if (!ready) { wire(); ready = true; }
  status();
}
