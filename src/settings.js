// Tela de Configurações (só administradores): usuários, chave da Claude, webmail e conta Google.
import * as api from './api.js';
import { AGENTS, HUB } from './agents.js';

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
// Agentes liberados: null = todos (inclusive os que forem criados depois).
const agentsText = (u) => u.role === 'admin' || !u.agents ? 'Todos' : u.agents.length ? AGENTS.filter((a) => u.agents.includes(a.id)).map((a) => a.name).join(', ') : 'Só a central';
const agentChecks = (list) => `<label class="chk all"><input type="checkbox" data-ag="*"${list ? '' : ' checked'}> Todos os agentes</label>
  ${AGENTS.map((a) => `<label class="chk"><input type="checkbox" data-ag="${a.id}"${!list || list.includes(a.id) ? ' checked' : ''}> <span>${esc(a.name)}<small>${esc(a.role)}</small></span></label>`).join('')}`;
const readChecks = (box) => (box.querySelector('[data-ag="*"]').checked ? null : [...box.querySelectorAll('[data-ag]:checked')].map((i) => i.dataset.ag));
// "Todos" marca ou desmarca a lista; desmarcar um agente desliga o "Todos".
function syncChecks(e) {
  const i = e.target.closest('[data-ag]'); if (!i) return;
  const box = i.closest('.agpick'), all = box.querySelector('[data-ag="*"]'), each = [...box.querySelectorAll('[data-ag]')].filter((x) => x !== all);
  if (i === all) each.forEach((x) => { x.checked = all.checked; }); else all.checked = each.every((x) => x.checked);
}

async function loadUsers() {
  const { users } = await api.adminCall('users.list');
  $('ubody').innerHTML = users.map((u) => `<tr data-id="${esc(u.id)}">
    <td>${esc(u.name || '')}</td>
    <td>${esc(u.email)}</td>
    <td><select data-act="role" aria-label="Papel" ${u.id === me.id ? 'disabled' : ''}>
      <option value="equipe"${u.role === 'equipe' ? ' selected' : ''}>Equipe</option>
      <option value="admin"${u.role === 'admin' ? ' selected' : ''}>Administrador</option></select></td>
    <td class="agcell"><span>${esc(agentsText(u))}</span>${u.role === 'admin' ? '' : '<button class="btn mini" type="button" data-act="agents" aria-expanded="false">Escolher</button>'}</td>
    <td>${u.id === me.id ? 'Você' : `<button class="btn mini" type="button" data-act="active">${u.active ? 'Desativar' : 'Reativar'}</button>`}
      <small class="${u.active ? 'st-work' : 'st-play'}">${u.active ? 'Ativo' : 'Desativado'}</small></td>
    <td>${when(u.last_sign_in_at)}</td>
    <td><span class="pwf"><input type="password" placeholder="nova senha" aria-label="Nova senha" autocomplete="new-password"><button class="btn mini" type="button" data-act="pw">Trocar</button></span></td>
  </tr>`).join('');
  $('ubody').querySelectorAll('tr').forEach((tr) => { tr._u = users.find((u) => u.id === tr.dataset.id); });
}


/* ---------- inteligência artificial ---------- */
const PROV_INFO = {
  anthropic: { label: 'Claude', url: 'https://platform.claude.com/settings/keys', ph: 'sk-ant-…' },
  google: { label: 'Google Gemini', url: 'https://aistudio.google.com/apikey', ph: 'AIza…' },
  openai: { label: 'OpenAI', url: 'https://platform.openai.com/api-keys', ph: 'sk-…' },
};
let aiState = { ai: {}, envClaude: false };

const hasKey = (p) => Boolean(aiState.ai.keys?.[p]) || (p === 'anthropic' && aiState.envClaude);
const modelsOf = (p) => aiState.ai.models?.[p] ?? (p === 'anthropic' ? ['claude-opus-5-5'] : []);

// Com um serviço intermediário, a mesma chave pode ter modelos de várias marcas: mostra o endereço dele no nome.
const provLabel = (p) => {
  const base = aiState.ai.base?.[p];
  if (!base) return PROV_INFO[p].label;
  try { return `${new URL(base).host} (Claude e outros)`; } catch { return PROV_INFO[p].label; }
};

function drawProviders() {
  $('provs').innerHTML = Object.entries(PROV_INFO).map(([p, i]) => {
    const k = aiState.ai.keys?.[p];
    const st = k ? `Conectada (${esc(k.hint)}) · ${modelsOf(p).length} modelos` : (p === 'anthropic' && aiState.envClaude ? 'Usando a chave do Supabase' : 'Sem chave');
    return `<div class="prov" data-p="${p}"><h4>${i.label}</h4><p class="status ${hasKey(p) ? 'on' : 'off'}">${st}</p>
      <input type="password" autocomplete="off" placeholder="${i.ph}" aria-label="Chave da ${i.label}">
      ${p === 'anthropic' ? `<input type="url" data-f="base" autocomplete="off" placeholder="Endereço da API (opcional), ex.: https://api.exemplo.com" aria-label="Endereço da API da Claude" value="${esc(aiState.ai.base?.anthropic || '')}"><small class="help">Deixe vazio para usar a Anthropic direto. Preencha só se usar um serviço intermediário.</small>` : ''}
      <div class="brow"><button class="btn pri mini" type="button" data-a="save">Salvar e testar</button>${hasKey(p) ? '<button class="btn mini" type="button" data-a="test">Atualizar modelos</button><button class="btn mini" type="button" data-a="remove">Remover</button>' : ''}</div>
      <a href="${i.url}" target="_blank" rel="noopener">Onde criar a chave</a></div>`;
  }).join('');
}

const OTHER = '__outro';

function choiceRow(id, name, cur, isDefault) {
  const provs = Object.keys(PROV_INFO).filter(hasKey);
  const p = cur?.provider && provs.includes(cur.provider) ? cur.provider : (isDefault ? provs[0] : '');
  const provSel = `<select data-k="p" aria-label="IA de ${esc(name)}">${isDefault ? '' : '<option value="">Usar a padrão</option>'}${provs.map((x) => `<option value="${x}"${x === p ? ' selected' : ''}>${esc(provLabel(x))}</option>`).join('')}</select>`;
  const models = p ? modelsOf(p) : [];
  // O modelo salvo continua aparecendo mesmo fora da lista, para a tela não mostrar um que não está em uso.
  const m = p && p === cur?.provider && cur.model ? cur.model : models[0];
  const off = m && !models.includes(m) ? `<option value="${esc(m)}" selected>${esc(m)} (fora da lista)</option>` : '';
  const modSel = p ? `<select data-k="m" aria-label="Modelo de ${esc(name)}">${models.map((x) => `<option${x === m ? ' selected' : ''}>${esc(x)}</option>`).join('')}${off}<option value="${OTHER}">Outro: digitar o nome…</option></select>` : '<small class="help">—</small>';
  return `<tr data-id="${id}"><td><b>${esc(name)}</b>${isDefault ? '<br><small class="help">Padrão</small>' : ''}</td><td>${provSel}</td><td>${modSel}</td></tr>`;
}

function drawAssign() {
  const ai = aiState.ai;
  $('abody').innerHTML = choiceRow('default', HUB.name, ai.default, true) + AGENTS.map((a) => choiceRow(a.id, a.name, ai.agents?.[a.id], false)).join('');
}

async function loadAI() {
  aiState = await api.adminCall('ai.get');
  aiState.ai = aiState.ai || {};
  drawProviders(); drawAssign();
}

function readAssign() {
  const out = { default: null, agents: {} };
  $('abody').querySelectorAll('tr').forEach((tr) => {
    const p = tr.querySelector('[data-k="p"]')?.value, m = tr.querySelector('[data-k="m"]')?.value.trim();
    const c = p && m ? { provider: p, model: m } : null;
    if (tr.dataset.id === 'default') out.default = c; else if (c) out.agents[tr.dataset.id] = c;
  });
  return out;
}

/* ---------- voz da conversa ---------- */
async function loadVoice() {
  const s = await api.vozCall('ver');
  $('vstatus').textContent = s.hint ? `Voz natural ligada (${s.hint}). Usado neste mês: ${Number(s.used).toLocaleString('pt-BR')} de ${Number(s.limit).toLocaleString('pt-BR')} letras grátis.` : 'Usando a voz do navegador.';
  $('vstatus').className = `status ${s.hint ? 'on' : 'off'}`;
  $('vvoice').innerHTML = s.voices.map((v) => `<option value="${esc(v.id)}"${v.id === s.voice ? ' selected' : ''}>${esc(v.name)} (${esc(v.about)})</option>`).join('');
  $('vrem').hidden = !s.hint;
}

/* ---------- status das integrações ---------- */
async function loadStatus() {
  const s = await api.adminCall('settings.get');
  const i = $('istatus'), im = s.imap || {};
  if (im.host) {
    i.textContent = `Conectado a ${im.user} em ${im.host}. Caixa de entrada: ${im.messages ?? 0} mensagens, ${im.unseen ?? 0} não lidas (teste em ${when(im.checked_at)}).`;
    i.className = 'status on';
    $('ih').value = im.host; $('ipt').value = im.port || 993; $('iu').value = im.user; $('itls').checked = im.tls !== false;
  } else { i.textContent = 'Webmail não configurado.'; i.className = 'status off'; }

  const g = $('gstatus'), gg = s.google || {};
  if (gg.connected_email && gg.scopes && !gg.scopes.includes('drive')) { g.textContent = `Conectada como ${gg.connected_email}, mas SEM permissão para o Drive. Clique em Conectar conta Google de novo e marque a caixa do Google Drive.`; g.className = 'status off'; }
  else if (gg.connected_email) { g.textContent = `Conectada como ${gg.connected_email} desde ${when(gg.connected_at)}. ${gg.scopes?.includes('auth/spreadsheets') ? 'Pode editar planilhas.' : 'Só leitura: para editar as cartas de crédito pelo hub, clique em Conectar conta Google e autorize as planilhas.'}`; g.className = 'status on'; }
  else if (gg.client_id) { g.textContent = 'Credenciais salvas. Falta clicar em Conectar conta Google.'; g.className = 'status off'; }
  else { g.textContent = 'Conta Google não conectada.'; g.className = 'status off'; }
  if (gg.client_id) $('gid').value = gg.client_id;
  const f = $('fstatus');
  f.textContent = gg.folder_id ? `Pasta escolhida: ${gg.folder_name || gg.folder_id}.` : 'Nenhuma pasta escolhida: o agente busca no Drive inteiro da conta conectada.';
  f.className = gg.folder_id ? 'status on' : 'status off';
  $('ffolder').value = gg.folder_id ? `https://drive.google.com/drive/folders/${gg.folder_id}` : '';
}

export async function openSettings() {
  try { await Promise.all([loadUsers(), loadStatus(), loadAI(), loadVoice()]); }
  catch (e) { flash(e.message, false); }
}

export function initSettings(profile) {
  me = profile;
  $('gredir').textContent = `${api.FUNCTIONS_URL}/google-callback`;

  $('stabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) tab(b.dataset.t); });

  $('uform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await run(e.submitter, () => api.adminCall('users.create', {
      name: $('un').value, email: $('ue').value, password: $('up').value, role: $('ur').value, agents: $('ur').value === 'admin' ? null : readChecks($('uag')),
    }), 'Usuário criado. Passe o email e a senha inicial para a pessoa.');
    if (r) { e.target.reset(); $('uagf').hidden = false; loadUsers(); }
  });
  $('uag').innerHTML = agentChecks(null);
  $('uag').addEventListener('change', syncChecks);
  $('ur').addEventListener('change', () => { $('uagf').hidden = $('ur').value === 'admin'; }); // administrador usa todos
  $('ubody').addEventListener('change', syncChecks);

  $('ubody').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-act="role"]'); if (!sel) return;
    const tr = sel.closest('tr');
    const r = await run(sel, () => api.adminCall('users.update', { id: tr.dataset.id, role: sel.value }), 'Papel atualizado.');
    if (r) loadUsers(); else sel.value = tr._u.role;
  });

  $('ubody').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (b.dataset.act === 'agsave') {
      const row = b.closest('tr'), agents = readChecks(row.querySelector('.agpick'));
      const r = await run(b, () => api.adminCall('users.update', { id: row.dataset.for, agents }), 'Agentes liberados atualizados. Vale na hora; a pessoa vê a tela nova quando recarregar a página.');
      if (r) loadUsers();
      return;
    }
    const tr = b.closest('tr'), u = tr._u;
    if (b.dataset.act === 'agents') {
      const open = tr.nextElementSibling?.dataset.for === u.id;
      $('ubody').querySelectorAll('tr[data-for]').forEach((x) => x.remove());
      $('ubody').querySelectorAll('[data-act="agents"]').forEach((x) => { x.setAttribute('aria-expanded', 'false'); x.textContent = 'Escolher'; });
      if (open) return;
      b.setAttribute('aria-expanded', 'true'); b.textContent = 'Fechar';
      tr.insertAdjacentHTML('afterend', `<tr data-for="${esc(u.id)}"><td colspan="7"><div class="agrow"><fieldset class="agpick"><legend>Agentes que ${esc(u.name || u.email)} pode usar</legend>${agentChecks(u.agents)}</fieldset>
        <button class="btn pri mini" type="button" data-act="agsave">Salvar agentes</button></div></td></tr>`);
      return;
    }
    if (b.dataset.act === 'active') {
      const r = await run(b, () => api.adminCall('users.update', { id: u.id, active: !u.active }), u.active ? 'Acesso desativado.' : 'Acesso reativado.');
      if (r) loadUsers();
    } else if (b.dataset.act === 'pw') {
      const input = tr.querySelector('.pwf input');
      const r = await run(b, () => api.adminCall('users.password', { id: u.id, password: input.value }), 'Senha trocada.');
      if (r) input.value = '';
    }
  });

  $('provs').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const box = b.closest('.prov'), p = box.dataset.p, label = PROV_INFO[p].label;
    const act = b.dataset.a;
    const r = await run(b, () => act === 'save' ? api.adminCall('ai.key.save', { provider: p, key: box.querySelector('input[type="password"]').value, base: box.querySelector('[data-f="base"]')?.value || '' })
      : act === 'test' ? api.adminCall('ai.key.test', { provider: p })
      : api.adminCall('ai.key.remove', { provider: p }),
      (x) => act === 'remove' ? `Chave da ${label} removida.` : `${label}: lista atualizada, ${x.models} modelos disponíveis. Escolha o modelo na tabela abaixo e clique em Salvar escolhas.`);
    if (r) loadAI();
  });
  // Ao trocar a IA de uma linha, recarrega a lista de modelos dela.
  $('abody').addEventListener('change', (e) => {
    // "Outro": troca a lista por um campo para digitar o nome exato do modelo.
    if (e.target.dataset.k === 'm' && e.target.value === OTHER) {
      const inp = document.createElement('input');
      inp.type = 'text'; inp.dataset.k = 'm'; inp.required = true; inp.maxLength = 120; inp.autocomplete = 'off';
      inp.placeholder = 'nome exato do modelo'; inp.setAttribute('aria-label', e.target.getAttribute('aria-label'));
      e.target.replaceWith(inp); inp.focus();
      return;
    }
    if (e.target.dataset.k !== 'p') return;
    const pick = readAssign();
    const tr = e.target.closest('tr'), p = e.target.value;
    const c = p ? { provider: p, model: modelsOf(p)[0] } : undefined;
    if (tr.dataset.id === 'default') pick.default = c; else if (c) pick.agents[tr.dataset.id] = c; else delete pick.agents[tr.dataset.id];
    aiState.ai = { ...aiState.ai, default: pick.default, agents: pick.agents };
    drawAssign();
  });
  $('aform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pick = readAssign();
    if (!pick.default) { flash('Cadastre pelo menos uma chave e escolha a IA padrão.', false); return; }
    const r = await run(e.submitter, () => api.adminCall('ai.assign', pick), 'Escolhas salvas. As próximas mensagens já usam essas IAs.');
    if (r) loadAI();
  });

  $('vform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const blob = await run(e.submitter, () => api.vozCall('salvar', { key: $('vkey').value.trim(), voice: $('vvoice').value }), 'Voz salva. Ouça a amostra.');
    if (!blob) return;
    $('vkey').value = '';
    new Audio(URL.createObjectURL(blob)).play().catch(() => { /* navegador bloqueou o som: a voz já está salva */ });
    loadVoice().catch((err) => flash(err.message, false));
  });
  $('vrem').addEventListener('click', async (e) => {
    if (await run(e.currentTarget, () => api.vozCall('remover'), 'Chave removida. O hub volta a usar a voz do navegador.')) loadVoice().catch((err) => flash(err.message, false));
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
  $('fform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await run(e.submitter, () => api.adminCall('google.folder', { folder: $('ffolder').value }),
      (x) => x.name ? `Pasta "${x.name}" salva. O agente Docs já pode ler.` : 'Pasta removida: o agente busca no Drive inteiro.');
    if (r) loadStatus();
  });
  $('gdisc').addEventListener('click', async (e) => {
    const r = await run(e.currentTarget, () => api.adminCall('google.disconnect'), 'Conta Google desconectada.');
    if (r) loadStatus();
  });
  $('gcopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('gredir').textContent); flash('Endereço copiado.'); } catch { flash('Copie o endereço manualmente.', false); }
  });
}
