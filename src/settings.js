// Tela de Configurações (só administradores): usuários, chave da Claude, webmail e conta Google.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');

let me = null;

function flash(text, ok = true) {
  const m = $('msg');
  m.textContent = text; m.className = `smsg ${ok ? 'ok' : 'bad'}`; m.hidden = false;
  clearTimeout(flash.t); flash.t = setTimeout(() => { m.hidden = true; }, 7000);
}

// Executa uma ação, travando o botão enquanto espera, e mostra o resultado.
async function run(btn, fn, okText) {
  if (btn) btn.disabled = true;
  try { const r = await fn(); if (okText) flash(typeof okText === 'function' ? okText(r) : okText); return r; }
  catch (e) { flash(e.message, false); }
  finally { if (btn) btn.disabled = false; }
}

function tab(t) {
  document.querySelectorAll('#stabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  document.querySelectorAll('.spanel section[data-p]').forEach((s) => { s.hidden = s.dataset.p !== t; });
  $('msg').hidden = true;
}

/* ---------- usuários ---------- */
async function loadUsers() {
  const { users } = await api.adminCall('users.list');
  $('ubody').innerHTML = users.map((u) => `<tr data-id="${esc(u.id)}">
    <td>${esc(u.name || '')}</td>
    <td>${esc(u.email)}</td>
    <td><select data-act="role" aria-label="Papel" ${u.id === me.id ? 'disabled' : ''}>
      <option value="equipe"${u.role === 'equipe' ? ' selected' : ''}>Equipe</option>
      <option value="admin"${u.role === 'admin' ? ' selected' : ''}>Administrador</option></select></td>
    <td>${u.id === me.id ? 'Você' : `<button class="btn mini" type="button" data-act="active">${u.active ? 'Desativar' : 'Reativar'}</button>`}
      <small class="${u.active ? 'st-work' : 'st-play'}">${u.active ? 'Ativo' : 'Desativado'}</small></td>
    <td>${when(u.last_sign_in_at)}</td>
    <td><span class="pwf"><input type="password" placeholder="nova senha" aria-label="Nova senha" autocomplete="new-password"><button class="btn mini" type="button" data-act="pw">Trocar</button></span></td>
  </tr>`).join('');
  $('ubody').querySelectorAll('tr').forEach((tr) => { tr._u = users.find((u) => u.id === tr.dataset.id); });
}

/* ---------- status das integrações ---------- */
async function loadStatus() {
  const s = await api.adminCall('settings.get');
  const c = $('cstatus');
  if (s.claude?.hint) { c.textContent = `Cadastrada (${s.claude.hint}), testada em ${when(s.claude.checked_at)}.`; c.className = 'status on'; }
  else if (s.envKey) { c.textContent = 'Usando a chave cadastrada direto no Supabase. Cadastre aqui para trocar pelo painel.'; c.className = 'status on'; }
  else { c.textContent = 'Nenhuma chave cadastrada. O chat não funciona sem ela.'; c.className = 'status off'; }

  const i = $('istatus'), im = s.imap || {};
  if (im.host) {
    i.textContent = `Conectado a ${im.user} em ${im.host}. Caixa de entrada: ${im.messages ?? 0} mensagens, ${im.unseen ?? 0} não lidas (teste em ${when(im.checked_at)}).`;
    i.className = 'status on';
    $('ih').value = im.host; $('ipt').value = im.port || 993; $('iu').value = im.user; $('itls').checked = im.tls !== false;
  } else { i.textContent = 'Webmail não configurado.'; i.className = 'status off'; }

  const g = $('gstatus'), gg = s.google || {};
  if (gg.connected_email) { g.textContent = `Conectada como ${gg.connected_email} desde ${when(gg.connected_at)}.`; g.className = 'status on'; }
  else if (gg.client_id) { g.textContent = 'Credenciais salvas. Falta clicar em Conectar conta Google.'; g.className = 'status off'; }
  else { g.textContent = 'Conta Google não conectada.'; g.className = 'status off'; }
  if (gg.client_id) $('gid').value = gg.client_id;
}

export async function openSettings() {
  try { await Promise.all([loadUsers(), loadStatus()]); }
  catch (e) { flash(e.message, false); }
}

export function initSettings(profile) {
  me = profile;
  $('gredir').textContent = `${api.FUNCTIONS_URL}/google-callback`;

  $('stabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) tab(b.dataset.t); });

  $('uform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await run(e.submitter, () => api.adminCall('users.create', {
      name: $('un').value, email: $('ue').value, password: $('up').value, role: $('ur').value,
    }), 'Usuário criado. Passe o email e a senha inicial para a pessoa.');
    if (r) { e.target.reset(); loadUsers(); }
  });

  $('ubody').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-act="role"]'); if (!sel) return;
    const tr = sel.closest('tr');
    const r = await run(sel, () => api.adminCall('users.update', { id: tr.dataset.id, role: sel.value }), 'Papel atualizado.');
    if (!r) sel.value = tr._u.role;
  });

  $('ubody').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const tr = b.closest('tr'), u = tr._u;
    if (b.dataset.act === 'active') {
      const r = await run(b, () => api.adminCall('users.update', { id: u.id, active: !u.active }), u.active ? 'Acesso desativado.' : 'Acesso reativado.');
      if (r) loadUsers();
    } else if (b.dataset.act === 'pw') {
      const input = tr.querySelector('.pwf input');
      const r = await run(b, () => api.adminCall('users.password', { id: u.id, password: input.value }), 'Senha trocada.');
      if (r) input.value = '';
    }
  });

  $('cform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await run(e.submitter, () => api.adminCall('claude.save', { key: $('ckey').value }), 'Chave testada e salva. O chat já usa a nova chave.');
    if (r) { $('ckey').value = ''; loadStatus(); }
  });
  $('ctest').addEventListener('click', (e) => run(e.currentTarget, () => api.adminCall('claude.test'), 'A chave atual está funcionando.'));
  $('crem').addEventListener('click', async (e) => {
    const r = await run(e.currentTarget, () => api.adminCall('claude.remove'), 'Chave removida do painel.');
    if (r) loadStatus();
  });

  $('iform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await run(e.submitter, () => api.adminCall('imap.save', {
      host: $('ih').value, port: Number($('ipt').value), user: $('iu').value, password: $('ipw').value, tls: $('itls').checked,
    }), (x) => `Webmail conectado. Caixa de entrada: ${x.messages} mensagens, ${x.unseen} não lidas.`);
    if (r) { $('ipw').value = ''; loadStatus(); }
  });
  $('itest').addEventListener('click', async (e) => {
    const r = await run(e.currentTarget, () => api.adminCall('imap.test'), (x) => `Conexão ok: ${x.messages} mensagens, ${x.unseen} não lidas.`);
    if (r) loadStatus();
  });
  $('irem').addEventListener('click', async (e) => {
    const r = await run(e.currentTarget, () => api.adminCall('imap.remove'), 'Webmail removido.');
    if (r) { $('iform').reset(); loadStatus(); }
  });

  $('gform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await run(e.submitter, () => api.adminCall('google.save', { client_id: $('gid').value, client_secret: $('gsec').value }), 'Credenciais do Google salvas. Agora clique em Conectar conta Google.');
    if (r) { $('gsec').value = ''; loadStatus(); }
  });
  $('gconn').addEventListener('click', async (e) => {
    const r = await run(e.currentTarget, () => api.adminCall('google.connect'));
    if (r?.url) location.href = r.url;
  });
  $('gdisc').addEventListener('click', async (e) => {
    const r = await run(e.currentTarget, () => api.adminCall('google.disconnect'), 'Conta Google desconectada.');
    if (r) loadStatus();
  });
  $('gcopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('gredir').textContent); flash('Endereço copiado.'); } catch { flash('Copie o endereço manualmente.', false); }
  });
}
