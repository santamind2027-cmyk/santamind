// Santa Mind: tela inicial, escritório animado e chat com os agentes.
import { AGENTS as AG, HUB, DEMO_ROUTE } from './agents.js';
import { head, body } from './chars.js';
import { scene } from './scene.js';
import * as api from './api.js';
import { initSettings, openSettings } from './settings.js';
import { openDrive } from './drive.js';
import { openMail } from './mail.js';
import { openInsta } from './insta.js';
import { openContrato } from './contrato.js';
import { openConsulta } from './consulta.js';
import { openDisponibilidade } from './disponibilidade.js';
import { openConferencia } from './conferencia.js';
import { GESTAO, openGestao } from './gestao.js';
import { ESTADA, openEstada } from './estada.js';
import { initNeural, initAgentBrain } from './neural.js';
import { initTheme, loadTheme } from './tema.js';
import { hasTasks, initTasks, loadTasks, mailOpened, menuItems, openTasks, pending, seeTask, taskItems } from './tarefas.js';
import { initQueue, setQueue } from './fila.js';
import { initVoice } from './voz.js';
import { closePonte, openPonte } from './ponte.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const DEMO = !api.configured;
// Layout profissional (padrão, sem personagens). ?layout=classico volta ao escritório com personagens.
const qLayout = new URLSearchParams(location.search).get('layout');
// O layout profissional é o único no menu; quem tinha o clássico salvo volta para ele.
localStorage.removeItem('sm-layout');
const PRO = qLayout !== 'classico';
document.documentElement.classList.toggle('pro', PRO);
const ICON = {
  hub: '<path d="M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4z"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  social: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  grupos: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14c2.4.2 4 1.7 4.5 4.5"/>',
  dayuse: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  reservas: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h3"/>',
  gestao: '<path d="M4 7h11M19 7h1M4 17h1M9 17h11"/><circle cx="17" cy="7" r="2"/><circle cx="7" cy="17" r="2"/>',
  estada: '<path d="M4 17a8 8 0 0 1 16 0zM2.5 20h19M12 9V6M10 6h4"/>',
  // telas e ações dentro da janela do agente
  instagram: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><circle cx="12" cy="12" r="3.6"/><path d="M16.6 7.4h.01"/>',
  contratos: '<path d="M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z"/><path d="M12 11v6M9 14h6"/>',
  'gestao-contratos': '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  consulta: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  disponibilidade: '<path d="M3 18v-8M3 15h18M21 18v-3a3 3 0 0 0-3-3H3M6.5 12v-2h4v2"/>',
  pagamentos: '<path d="M12 3l7.5 3v5.5c0 4.5-3 8-7.5 9.5-4.5-1.5-7.5-5-7.5-9.5V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  cartas: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 14.5h4"/>',
  remarcacoes: '<path d="M4 9h14l-3.5-3.5M20 15H6l3.5 3.5"/>',
  estornos: '<path d="M8 5L4 9l4 4"/><path d="M4 9h10a5.5 5.5 0 0 1 0 11H9"/>',
  chegadas: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M4 12h11M11 8l4 4-4 4"/>',
  bolos: '<path d="M4 20h16M5 20v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M12 11V7M12 4.2v.1M5 15.5c1.8 1.6 3 1.6 4.7 0 1.6 1.6 3 1.6 4.6 0 1.7 1.6 2.9 1.6 4.7 0"/>',
  ornamentacoes: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  drive: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  relogio: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  docs: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
};
const lineIcon = (id) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[id] || ICON.hub}</svg>`;
const ico = (id, size) => `<span class="av ico" style="width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" width="${Math.round(size * .55)}" height="${Math.round(size * .55)}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[id] || ICON.hub}</svg></span>`;
const STALE_MS = 3 * 60 * 1000; // "trabalhando" sem atualização há 3 min volta a ser "jogando"

const st = { sel: 'hub', chats: {}, loaded: {}, agents: {}, sending: false, user: null };
AG.forEach((a, i) => { st.agents[a.id] = { state: DEMO && i % 2 ? 'work' : 'play', task: '', talk: false }; });

/* ---------- agentes liberados para a pessoa ---------- */
// st.allowed: null = todos; lista = só esses. O servidor confere de novo em cada pedido.
const can = (...ids) => DEMO || st.isAdmin || !st.allowed || ids.some((id) => st.allowed.includes(id));
const mine = () => AG.filter((a) => can(a.id));
// Agentes que dão acesso a cada tela (basta um deles).
const NEEDS = { drive: ['docs'], email: ['email'], consulta: ['dayuse', 'reservas', 'docs', 'estada'], disponibilidade: ['reservas'], instagram: ['social'], contratos: ['grupos'], 'gestao-contratos': ['grupos'], pagamentos: ['reservas'], ...Object.fromEntries(Object.keys(GESTAO).map((k) => [k, ['gestao']])), ...Object.fromEntries(Object.keys(ESTADA).map((k) => [k, ['estada']])) };
const canSee = (h) => !NEEDS[h] || can(...NEEDS[h]);
// Menu com todas as telas: só administradores. A equipe chega às telas clicando nos agentes e tem só Voltar e Sair no topo.
function setMenu(admin) {
  const on = admin || DEMO;
  document.documentElement.classList.toggle('nomenu', !on);
  $('themeBtn').hidden = admin; // administradores mudam o estilo em Configurações
  $('goOffice').textContent = !on ? 'Voltar aos agentes' : PRO ? 'Agentes' : 'Escritório';
}
function setAccess(profile) {
  st.isAdmin = profile?.role === 'admin';
  setMenu(st.isAdmin);
  st.allowed = st.isAdmin ? null : profile?.agents ?? null;
  AG.forEach((a) => { const g = $('p-' + a.id); if (g) g.style.display = can(a.id) ? '' : 'none'; });
  if (st.sel !== 'hub' && !can(st.sel)) st.sel = 'hub';
}

/* ---------- personagens no escritório ---------- */
const pos = (a) => (st.agents[a.id].state === 'work' ? a.desk : [a.play.x, a.play.y]);
function place(a, anim) {
  if (PRO) return;
  const g = $('p-' + a.id), [x, y] = pos(a);
  if (anim) { g.setAttribute('class', 'who walking'); clearTimeout(g._t); g._t = setTimeout(() => finish(a), 1800); }
  else finish(a);
  g.style.transform = `translate(${x}px,${y}px)`;
}
function finish(a) {
  if (PRO) return;
  const g = $('p-' + a.id), s = st.agents[a.id], c = ['who'];
  if (s.state === 'work') c.push('at-desk'); else { c.push('at-' + a.play.at); if (a.play.at !== 'pong') c.push('back'); }
  if (s.talk) c.push('talk');
  g.setAttribute('class', c.join(' '));
  g.querySelector('.btxt').textContent = s.state === 'work' ? (s.task || 'Trabalhando…').slice(0, 30) : 'Livre';
  const gl = $('g-' + a.id); if (gl) gl.style.opacity = s.state === 'work' ? 1 : 0.15;
  $('pong').classList.toggle('on', AG.filter((b) => b.play.at === 'pong').every((b) => st.agents[b.id].state === 'play'));
}
function setState(id, state, task = '') {
  const a = AG.find((x) => x.id === id), s = st.agents[id];
  if (!a) return;
  const moved = s.state !== state;
  s.state = state; s.task = task || '';
  if (state === 'work' && moved) s.since = Date.now();
  s.talk = state === 'work';
  if (moved) place(a, true); else finish(a);
  if (!DEMO && moved && state === 'play' && st.user && hasTasks(id)) loadTasks(); // pode ter terminado uma tarefa agendada
  render();
}

/* ---------- interface ---------- */
function avatar(a, size) {
  if (PRO) return ico(a.id, size);
  return `<span class="av" style="background:${a.shirt};width:${size}px;height:${size}px"><svg viewBox="-30 -34 60 60" width="${size}" height="${size}"><path d="M-26 30 Q-26 14 -10 12 L10 12 Q26 14 26 30Z" fill="${a.shirt}" stroke="#00142F" stroke-opacity=".25"/><rect x="-5" y="8" width="10" height="8" fill="${a.skin}"/>${head(a, false)}</svg></span>`;
}
const hubAv = `<span class="av" style="background:#00142F;border:2px solid #BEE123;width:42px;height:42px"><svg viewBox="0 0 40 40" width="28" height="28"><path d="M8 26a14 14 0 1 1 22-14" stroke="#BEE123" stroke-width="2.5" fill="none"/><circle cx="30" cy="12" r="3" fill="none" stroke="#BEE123" stroke-width="2"/><circle cx="8" cy="26" r="3" fill="none" stroke="#F08416" stroke-width="2"/><path d="M20 10l6 7h-3v9h-6v-9h-3z" fill="#fff"/></svg></span>`;
const stText = (s) => (PRO ? (s === 'work' ? 'Em atividade' : 'Disponível') : (s === 'work' ? 'Trabalhando' : 'Jogando'));
const agentName = (id) => (id === 'hub' ? HUB.name : AG.find((a) => a.id === id)?.name || id);

/* ---------- fila de tarefas ---------- */
// Junta o que o hub já sabe: agentes respondendo agora, tarefas agendadas, e-mails não lidos e contratos sem assinatura.
function queueItems(working) {
  const go = (hash) => () => { location.hash = hash; };
  const tasks = DEMO ? [] : taskItems(), busy = new Set(tasks.filter((x) => x.status === 'andamento').map((x) => x.agent));
  const list = working.filter((a) => !busy.has(a.id)).map((a) => ({ id: `work:${a.id}`, title: st.agents[a.id].task || 'Respondendo', sub: `Desde ${new Date(st.agents[a.id].since || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
    agent: a.id, prio: 'media', status: 'andamento', open: () => openMenu(a.id), acts: [['Abrir agente', () => openMenu(a.id)]] }));
  if (!DEMO && can('email') && st.unseen) list.push({ id: 'mail', title: `${st.unseen} ${st.unseen === 1 ? 'e-mail não lido' : 'e-mails não lidos'}`, sub: 'Na sua caixa de entrada', agent: 'email', prio: 'media', status: 'pendente', open: go('email'), acts: [['Abrir E-mail', go('email')]] });
  if (!DEMO && can('grupos')) (st.contracts || []).forEach((c) => {
    const days = c.checkin ? Math.round((Date.parse(c.checkin) - Date.parse(todayBr())) / 86400000) : null;
    const open = () => { st.openFind = c.client; location.hash = 'gestao-contratos'; };
    list.push({ id: `contrato:${c.id}`, title: c.status === 'enviado' ? 'Contrato aguardando assinatura' : 'Contrato em rascunho', sub: `${c.client || 'Sem nome'}, ${c.checkin ? `check-in em ${c.checkin.split('-').reverse().join('/')}` : 'sem data de check-in'}`,
      agent: 'grupos', prio: days == null || days > 30 ? 'baixa' : days > 7 ? 'media' : 'alta', status: 'pendente', order: c.checkin || '9', open, acts: [['Abrir contrato', open]] });
  });
  return [...list, ...tasks];
}
const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
async function loadContracts() {
  const who = st.user?.id;
  if (!can('grupos')) { st.contracts = []; return; }
  try { const list = await api.openContracts(todayBr()); if (st.user?.id === who) { st.contracts = list; render(); } } catch (e) { console.error(e); /* a fila funciona sem isto */ }
}

function render() {
  const team = mine();
  const w = team.filter((a) => st.agents[a.id].state === 'work');
  $('nWork').textContent = `${w.length} trabalhando`;
  $('nPlay').textContent = `${team.length - w.length} em pausa`;
  if (PRO) $('kpis').innerHTML = [
    ['Em atividade', w.length, 'agentes trabalhando agora'],
    ['Disponíveis', team.length - w.length, 'agentes livres'],
    ...(can('email') ? [['E-mails não lidos', DEMO ? '—' : (st.unseen ?? '—'), 'na sua caixa de entrada', 'email']] : []),
    ['Agentes de IA', team.length, st.allowed ? 'liberados para você' : 'na equipe'],
  ].map(([t, n, d, go]) => `<${go ? 'a href="#' + go + '"' : 'div'} class="kpi"><span>${t}</span><b>${n}</b><small>${d}</small></${go ? 'a' : 'div'}>`).join('');
  $('roster').innerHTML = team.map((a) => {
    const s = st.agents[a.id].state;
    const badge = a.id === 'email' && st.unseen ? `<span class="mbadge" title="${st.unseen} e-mail(s) não lido(s)">✉ ${st.unseen > 99 ? '99+' : st.unseen}</span>` : '';
    return `<button type="button" class="ag" data-id="${a.id}" title="Funções de ${esc(a.name)}">${avatar(a, 34)}${!DEMO && pending(a.id) ? '<i class="bang" role="img" aria-label="Tem tarefa para ver" title="Tem tarefa para ver">!</i>' : ''}${badge}<span><b>${esc(a.name)}</b><small class="role">${esc(a.role)}</small><small class="st-${s}">● ${stText(s)}</small></span></button>`;
  }).join('');
  setQueue(queueItems(w));
  const cur = st.sel === 'hub' ? HUB : AG.find((a) => a.id === st.sel);
  const cs = st.sel === 'hub' ? null : st.agents[st.sel].state;
  const direct = $('chat').classList.contains('direct');
  $('chead').innerHTML = `${st.sel === 'hub' ? (PRO ? ico('hub', 42) : hubAv) : avatar(cur, direct ? 64 : 42)}<div class="cwho">${direct ? '<span class="kicker">Conversa direta</span>' : ''}<h3>${esc(cur.name)}${DEMO ? '<span class="demo">Demonstração</span>' : ''}</h3><small class="${cs ? 'st-' + cs : 'st-work'}">${cs ? stText(cs) + ' · ' : ''}${esc(cur.role)}</small></div>
    <div class="cacts">${st.sel === 'grupos' && !DEMO ? '<a class="btn mini pri" href="#contratos" id="toContrato">Criar contrato</a>' : ''}${st.sel === 'reservas' && st.isAdmin && !DEMO ? '<a class="btn mini pri" href="#pagamentos">Conferir pagamentos</a>' : ''}<button type="button" class="btn mini" id="closeDirect" aria-label="Fechar conversa direta">✕</button></div>`;
  $('sugs').innerHTML = cur.sugs.filter((t) => { const to = st.sel === 'hub' && DEMO_ROUTE.find(([re]) => re.test(t))?.[1]; return !to || can(to); }).map((t) => `<button type="button">${esc(t)}</button>`).join('');
  $('q').placeholder = `Escreva para ${cur.name}…`;
  drawMsgs();
}

function greeting(id) {
  const h = new Date().getHours();
  const hi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  return id === 'hub'
    ? `${hi}! Sou a Santa Mind. Diga o que precisa e eu encaminho para o agente certo.`
    : `${hi}! Eu sou ${agentName(id)} (${AG.find((a) => a.id === id)?.role || 'Santa Mind'}). Em que posso ajudar?`;
}
const chat = (id) => st.chats[id] || (st.chats[id] = []);

function drawMsgs() {
  const m = [{ r: 'bot', t: greeting(st.sel) }, ...chat(st.sel)];
  $('msgs').innerHTML = m.map((x) => {
    if (x.r === 'typing') return '<div class="m bot"><span class="typing"><i></i><i></i><i></i></span></div>';
    const from = st.sel === 'hub' && x.r === 'bot' && x.from && x.from !== 'hub' ? `<span class="from">${esc(agentName(x.from))}</span>` : '';
    return `<div class="m ${x.r}">${from}${x.r === 'bot' ? fmt(x.t) : esc(x.t)}</div>`;
  }).join('');
  $('msgs').scrollTop = 1e9;
}

/* ---------- aviso de e-mail não lido (sem IA) ---------- */
// Confere a caixa da pessoa ao entrar e a cada 5 minutos; mostra o número no agente Email.
function showUnseen(n) {
  st.unseen = n || 0;
  const g = document.getElementById('p-email');
  let b = document.getElementById('mailBadge');
  if (g && !b) {
    b = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    b.id = 'mailBadge'; b.setAttribute('class', 'mailbadge'); b.setAttribute('transform', 'translate(34 -158) scale(1.4)');
    b.innerHTML = '<title>E-mails não lidos: abrir a caixa</title><circle r="17" fill="#F08416" stroke="#00142F" stroke-width="3"/><rect x="-9" y="-11" width="18" height="12" rx="2" fill="#fff"/><path d="M-9 -10l9 6 9-6" stroke="#F08416" stroke-width="1.8" fill="none"/><text y="12" text-anchor="middle" fill="#fff" style="font:800 10px Inter,sans-serif"></text>';
    b.addEventListener('click', (e) => { e.stopPropagation(); location.hash = 'email'; });
    g.appendChild(b);
  }
  if (b) { b.style.display = st.unseen ? '' : 'none'; b.querySelector('text').textContent = st.unseen > 99 ? '99+' : st.unseen; }
  $('goMail').textContent = st.unseen ? `E-mail (${st.unseen > 99 ? '99+' : st.unseen})` : 'E-mail';
  $('goMail').classList.toggle('hasnew', !!st.unseen);
  render();
}
async function checkMail() {
  if (DEMO || !st.user || document.hidden || !can('email')) return;
  try { const r = await api.mailCall('unseen'); showUnseen(r.unseen); } catch { /* sem e-mail conectado ou servidor fora: sem selo */ }
}
addEventListener('mail-unseen', (e) => showUnseen(e.detail));
setInterval(checkMail, 5 * 60 * 1000);

/* ---------- tarefas agendadas ---------- */
initQueue({ name: agentName, icon: lineIcon, canSchedule: () => !DEMO });
if (!DEMO) {
  initTasks({ can, isAdmin: () => st.isAdmin, name: agentName, onChange: render, open: (screen, day, view) => { st.openDay = day; st.openView = view; location.hash = screen; } });
  const refresh = () => { if (st.user && !document.hidden) { loadTasks(); loadContracts(); } };
  setInterval(refresh, 60 * 1000);
  document.addEventListener('visibilitychange', refresh);
}

/* ---------- conversa por voz ---------- */
// Pergunta para a central, que escolhe o agente. Só responde, não executa nada.
function askByVoice(text, onEvent) {
  if (!DEMO) return api.sendChat('hub', text, onEvent, { voice: true });
  const a = AG.find((x) => x.id === DEMO_ROUTE.find(([re]) => re.test(text))?.[1]);
  onEvent({ type: 'route', agent: a?.id || 'hub' });
  onEvent({ type: 'delta', text: a?.demo || 'Ainda não sei qual agente atende isso. Pode me dar mais detalhes?' });
  return Promise.resolve();
}
initVoice({ ask: askByVoice, name: agentName, natural: DEMO ? null : api.vozCall });

/* ---------- conversa direta, nome e função ---------- */
// Clicar no personagem abre a conversa só com ele, em destaque.
/* ---------- menu de funções de cada agente ---------- */
// Clicar no agente abre as funções dele; conversar é uma das opções.
// Cada linha: endereço da tela, nome, resumo de poucas palavras e, se for o caso, só para administradores.
const FUNCS = {
  email: [['email', 'Caixa de e-mail', 'Ler e responder']],
  social: [['instagram', 'Comentários do Instagram', 'Ver e responder']],
  grupos: [['contratos', 'Criar contrato', 'Novo contrato de grupo'], ['gestao-contratos', 'Gerenciar contratos', 'Buscar, editar e imprimir']],
  dayuse: [['consulta', 'Consulta rápida', 'Chegadas e saídas do dia']],
  reservas: [['disponibilidade', 'Disponibilidade', 'Quartos e tarifas à venda'], ['pagamentos', 'Conferir pagamentos', 'Rooming list com o TOTVS', 'admin'], ['consulta', 'Consulta rápida', 'Chegadas e saídas do dia']],
  gestao: Object.entries(GESTAO).map(([hash, g]) => [hash, g.title, g.menu]),
  estada: Object.entries(ESTADA).map(([hash, e]) => [hash, e.title, e.menu]).concat([['consulta', 'Consulta rápida', 'Buscar hóspede ou apto']]),
  docs: [['consulta', 'Consulta rápida', 'Buscar hóspede ou apto'], ['drive', 'Google Drive', 'Arquivos do hotel']],
};
// A janela tem três partes: as telas do agente, uma pergunta para ele e, no rodapé, os horários agendados.
function openMenu(id) {
  const a = AG.find((x) => x.id === id);
  if (!a) return openDirect(id);
  if (!can(id)) return;
  const opts = (FUNCS[id] || []).filter((f) => (f[3] !== 'admin' || st.isAdmin) && !DEMO), news = DEMO ? [] : menuItems(id);
  $('agMenu').innerHTML = `<div class="amhead">${avatar(a, 48)}<div><h3 id="amTitle">${esc(a.name)}</h3><small>${esc(a.role)}</small></div><button type="button" class="btn mini" data-m="close" aria-label="Fechar">✕</button></div>
    ${news.map((x) => `<button type="button" class="amnew" data-m="see" data-kind="${x.kind}"><span><b>${esc(x.title)}</b><small>${esc(x.text)}</small></span><i aria-hidden="true">›</i></button>`).join('')}
    ${opts.length ? `<ul class="amlist">${opts.map(([h, t, d]) => `<li><a href="#${h}" data-m="go">${lineIcon(h)}<span><b>${esc(t)}</b><small>${esc(d)}</small></span></a></li>`).join('')}</ul>` : ''}
    <form class="amask" id="amAsk"><div class="amaskhead"><label for="amq">Perguntar ao agente</label><button type="button" class="amlink" data-m="chat">Ver conversa</button></div>
      <div class="amfield"><input id="amq" autocomplete="off" maxlength="4000" placeholder="Escreva sua pergunta…"><button class="btn pri" type="submit">Enviar</button></div>
      ${a.sugs?.length ? `<div class="amsugs">${a.sugs.map((q) => `<button type="button" data-m="ask">${esc(q)}</button>`).join('')}</div>` : ''}</form>
    ${!DEMO && hasTasks(id) ? `<div class="amfoot"><button type="button" class="amlink" data-m="tasks">${lineIcon('relogio')}Agendar tarefas</button></div>` : ''}`;
  $('agMenu').dataset.id = id;
  $('agMenu').hidden = false; $('chatBack').hidden = false; document.body.classList.add('modal');
  $('agMenu').querySelector('.amnew, .amlist a, #amq')?.focus();
}
// Abre a conversa e envia. Espera o histórico carregar, senão ele apagaria a pergunta da tela.
async function askDirect(id, text) {
  const ready = openDirect(id);
  $('q').value = text;
  await ready;
  if (st.sending || st.sel !== id || $('q').value !== text || !$('chat').classList.contains('direct')) return;
  $('q').value = ''; send(text);
}
function closeMenu() { $('agMenu').hidden = true; if (!$('chat').classList.contains('direct')) { $('chatBack').hidden = true; document.body.classList.remove('modal'); } }

function openDirect(id) {
  $('agMenu').hidden = true;
  $('chat').classList.add('direct'); $('chatBack').hidden = false; document.body.classList.add('modal');
  setTimeout(() => $('q').focus(), 50);
  return select(id);
}
function closeDirect() {
  $('chat').classList.remove('direct'); $('chatBack').hidden = true; document.body.classList.remove('modal');
  render();
}
// Configurações › Agentes: nome, função e instruções de cada agente (só administradores).
function drawAgentSettings() {
  $('agSettings').innerHTML = [HUB, ...AG].map((a) => `<form class="sform agset" data-id="${a.id}">
    <div class="agsethead">${a.id === 'hub' ? (PRO ? ico('hub', 40) : hubAv) : avatar(a, 40)}<b>${esc(a.name)}</b>${a.id === 'hub' ? '<small>Central que encaminha para o agente certo</small>' : ''}</div>
    <div class="frow"><label>Nome<input name="name" maxlength="40" required value="${esc(a.name)}"></label><label>Função<input name="role" maxlength="120" required value="${esc(a.role)}"></label></div>
    <label>Instruções: o que ele faz e como deve responder<textarea name="instructions" rows="3" maxlength="4000">${esc(a.instructions || '')}</textarea></label>
    <div class="brow"><button class="btn pri mini" type="submit">Salvar</button><span class="help" aria-live="polite"></span></div>
  </form>`).join('');
}
// Aplica nome e função vindos do banco nos personagens, nas abas e no escritório.
function applyAgent(row) {
  const a = row.id === 'hub' ? HUB : AG.find((x) => x.id === row.id);
  if (!a) return;
  a.name = row.name || a.name; a.role = row.role || a.role; a.instructions = row.instructions || '';
  const label = document.querySelector(`#p-${row.id} .tagg text`), bg = document.querySelector(`#p-${row.id} .lbg`);
  if (label) {
    label.textContent = a.name;
    const w = Math.max(68, a.name.length * 7.5 + 20);
    bg?.setAttribute('width', w); bg?.setAttribute('x', -w / 2);
  }
}

async function select(id) {
  st.sel = id; render();
  if (!DEMO && !st.loaded[id]) {
    st.loaded[id] = true;
    try {
      const rows = await api.loadHistory(id);
      st.chats[id] = rows.map((r) => ({ r: r.role === 'user' ? 'me' : 'bot', t: r.content, from: r.agent_id }));
      if (st.sel === id) drawMsgs();
    } catch (e) { st.loaded[id] = false; }
  }
}

async function send(text) {
  text = text.trim();
  if (!text || st.sending) return;
  const id = st.sel, m = chat(id);
  m.push({ r: 'me', t: text });
  const typing = { r: 'typing' };
  m.push(typing); drawMsgs();
  st.sending = true;

  if (DEMO) {
    const target = id === 'hub' ? DEMO_ROUTE.find(([re]) => re.test(text))?.[1] : id;
    if (target) setState(target, 'work', text);
    setTimeout(() => {
      m.splice(m.indexOf(typing), 1);
      const a = AG.find((x) => x.id === target);
      if (id === 'hub' && a) m.push({ r: 'sys', t: `Encaminhado para ${a.name}` });
      m.push(a ? { r: 'bot', t: a.demo, from: a.id } : { r: 'bot', t: 'Ainda não sei qual agente atende isso. Pode me dar mais detalhes?', from: 'hub' });
      if (target) setState(target, 'play');
      st.sending = false; render();
    }, 2200);
    return;
  }

  let reply = null;
  try {
    await api.sendChat(id, text, (ev) => {
      if (ev.type === 'route') {
        if (id === 'hub' && ev.agent !== 'hub') m.splice(m.indexOf(typing), 0, { r: 'sys', t: `Encaminhado para ${agentName(ev.agent)}` });
        reply = { r: 'bot', t: '', from: ev.agent };
      } else if (ev.type === 'delta') {
        if (!reply) reply = { r: 'bot', t: '', from: id };
        if (!m.includes(reply)) m.splice(m.indexOf(typing), 1, reply);
        reply.t += ev.text;
      } else if (ev.type === 'error') {
        throw new Error(ev.message);
      }
      if (st.sel === id) drawMsgs();
    });
  } catch (e) {
    m.push({ r: 'err', t: `Não consegui responder agora. ${e.message || ''}`.trim() });
  } finally {
    const i = m.indexOf(typing); if (i >= 0) m.splice(i, 1);
    st.sending = false;
    if (st.sel === id) drawMsgs();
  }
}

/* ---------- tela inicial ---------- */
function homeArt() {

  const W=[[175,440,1.15,'docs',0],[380,425,1.15,'grupos',1],[585,440,1.15,'dayuse',0],[260,565,1.4,'email',1],[380,585,1.4,'social',0],[500,565,1.4,'reservas',1]];
  let s=`<defs><linearGradient id="hs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a2b55"/><stop offset="1" stop-color="#0d3d73"/></linearGradient></defs>
  <circle cx="380" cy="300" r="290" fill="url(#hs)"/>
  <path d="M120 360A270 270 0 0 1 560 90" stroke="#BEE123" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="560" cy="90" r="12" fill="#00142F" stroke="#BEE123" stroke-width="4"/><circle cx="120" cy="360" r="12" fill="#00142F" stroke="#BEE123" stroke-width="4"/>
  <path d="M640 420A270 270 0 0 1 600 160" stroke="#F08416" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="600" cy="160" r="10" fill="#00142F" stroke="#F08416" stroke-width="4"/>
  <circle cx="600" cy="110" r="0"/>
  <g transform="translate(380 330)" fill="#fff"><rect x="-34" y="0" width="68" height="70"/><path d="M-44 4L0 -50L44 4Z"/><rect x="-14" y="-92" width="28" height="44"/><path d="M-20 -88L0 -120L20 -88Z"/><rect x="-2.5" y="-142" width="5" height="24"/><rect x="-10" y="-134" width="20" height="5"/><path d="M-12 70V44a12 12 0 0 1 24 0V70Z" fill="#00142F"/><path d="M-5 -60v-14a5 5 0 0 1 10 0v14Z" fill="#00142F"/></g>
  <clipPath id="hc"><circle cx="380" cy="300" r="290"/></clipPath><g clip-path="url(#hc)"><path d="M40 420Q380 330 720 420V600H40Z" fill="#61A11F"/><path d="M40 470Q300 410 720 490V600H40Z" fill="#4a8a17"/></g>
  <g fill="#61A11F"><circle cx="250" cy="395" r="34"/><circle cx="520" cy="392" r="38"/></g><g fill="#7cbf2a"><circle cx="236" cy="385" r="18"/><circle cx="530" cy="378" r="20"/></g>`;
  s+=W.map(([x,y,k,id,w])=>{const a=AG.find(b=>b.id===id);return `<g transform="translate(${x} ${y})"><ellipse rx="${24*k}" ry="${6*k}" fill="#000" opacity=".25"/><g transform="scale(${k})" class="${w?'wave':'hop'}" style="animation-delay:${x%7/10}s">${body(a)}</g><rect x="-36" y="10" width="72" height="22" rx="11" fill="#00142F" opacity=".9"/><text y="25" text-anchor="middle" class="label">${a.name}</text></g>`}).join('');
  $('homeArt').innerHTML=s;
  $('strip').innerHTML=AG.map(a=>`<div>${avatar(a,40)}<p style="margin:0"><b>${a.name}</b><span>${esc(a.role)}</span></p></div>`).join('');

}

function route() {
  const h = location.hash.slice(1);
  const logged = DEMO || st.user;
  if (logged && !canSee(h)) { location.hash = 'escritorio'; return; }
  const settings = h === 'configuracoes' && st.isAdmin;
  const drive = h === 'drive' && canSee(h) && !DEMO;
  const mail = h === 'email' && canSee(h) && !DEMO;
  const cons = h === 'consulta' && canSee(h) && !DEMO;
  const disp = h === 'disponibilidade' && canSee(h) && !DEMO;
  const insta = h === 'instagram' && canSee(h) && !DEMO;
  const contr = (h === 'contratos' || h === 'gestao-contratos') && canSee(h) && !DEMO;
  const conf = h === 'pagamentos' && canSee(h) && !DEMO && st.isAdmin;
  const gest = h in GESTAO && canSee(h) && !DEMO;
  const est = h in ESTADA && canSee(h) && !DEMO;
  const vps = h === 'teste-vps' && st.vps && !DEMO;
  const inApp = logged && (h === 'escritorio' || settings || drive || mail || cons || disp || insta || contr || conf || gest || est || vps);
  $('home').hidden = !!inApp; $('app').hidden = !inApp;
  $('officeView').hidden = settings || drive || mail || cons || disp || insta || contr || conf || gest || est || vps; $('vpsView').hidden = !vps; $('gestaoView').hidden = !gest; $('estadaView').hidden = !est; $('instaView').hidden = !insta; $('contratoView').hidden = !contr; $('confView').hidden = !conf; $('settingsView').hidden = !settings; $('driveView').hidden = !drive; $('mailView').hidden = !mail; $('consultaView').hidden = !cons; $('dispView').hidden = !disp;
  $('goSettings').hidden = !st.isAdmin || settings; $('goOffice').hidden = !(settings || drive || mail || cons || disp || insta || contr || conf || gest || est || vps); $('goInsta').hidden = DEMO || insta; $('goContrato').hidden = DEMO || contr; $('goConf').hidden = DEMO || !st.isAdmin || conf; $('goDrive').hidden = DEMO || drive; $('goMail').hidden = DEMO || mail; $('goConsulta').hidden = DEMO || cons; $('goDisp').hidden = DEMO || disp; $('goGestao').hidden = DEMO || gest; $('goEstada').hidden = DEMO || est; $('goVps').hidden = !st.vps || vps;
  if (PRO) {
    const on = settings ? 'goSettings' : drive ? 'goDrive' : mail ? 'goMail' : cons ? 'goConsulta' : disp ? 'goDisp' : insta ? 'goInsta' : contr ? 'goContrato' : conf ? 'goConf' : gest ? 'goGestao' : est ? 'goEstada' : vps ? 'goVps' : 'goOffice';
    ['goOffice', 'goConsulta', 'goDisp', 'goMail', 'goInsta', 'goContrato', 'goConf', 'goGestao', 'goEstada', 'goDrive', 'goVps', 'goSettings'].forEach((k) => {
      const el = $(k);
      el.hidden = k === 'goSettings' || k === 'goConf' ? !st.isAdmin || DEMO : k !== 'goOffice' && DEMO;
      if (k === 'goVps') el.hidden = !st.vps;
      el.classList.toggle('on', k === on);
      if (k === on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    });
  }
  Object.entries({ goConsulta: 'consulta', goDisp: 'disponibilidade', goMail: 'email', goInsta: 'instagram', goContrato: 'contratos', goGestao: 'cartas', goEstada: 'chegadas', goDrive: 'drive' }).forEach(([k, scr]) => { if (!canSee(scr)) $(k).hidden = true; });
  $('goOffice').classList.toggle('here', h === 'escritorio');
  if (settings) { openSettings(); drawAgentSettings(); }
  if (drive) openDrive(st.isAdmin);
  const day = st.openDay, view = st.openView; st.openDay = st.openView = null; // dia vindo de uma tarefa agendada
  if (mail) { openMail(); mailOpened(); }
  if (cons) openConsulta();
  if (disp) openDisponibilidade();
  if (insta) openInsta();
  if (contr && st.openFind) { $('kq').value = st.openFind; $('kst').value = 'abertos'; }
  st.openFind = null;
  if (contr) openContrato(st.isAdmin, h === 'gestao-contratos' ? 'list' : 'form');
  if (conf) openConferencia(day, view);
  if (gest) openGestao(h);
  if (est) openEstada(h, day);
  if (vps) openPonte(); else closePonte();
  if (!inApp || settings || drive || mail || cons || disp || insta || contr || conf || gest || est || vps) { $('agMenu').hidden = true; $('chat').classList.remove('direct'); $('chatBack').hidden = true; document.body.classList.remove('modal'); }
  window.scrollTo(0, 0);
}

async function enterApp(user) {
  st.user = user;
  $('me').textContent = user?.email || '';
  $('logout').hidden = DEMO;
  if (!DEMO) {
    loadTheme();
    try {
      const { profile } = await api.adminCall('me');
      setAccess(profile);
      localStorage.setItem('sm-access', JSON.stringify({ id: profile.id, role: profile.role, agents: st.allowed }));
      // Teste do Claude da VPS: o banco só mostra a fila ao dono dela, então o menu só aparece para ele.
      st.vps = st.isAdmin && Boolean(await api.vpsUltimo().catch(() => null));
      if (st.isAdmin && !st.settingsReady) { initSettings(profile); st.settingsReady = true; }
    } catch (e) {
      if (/desativado/i.test(e.message)) { await api.signOut(); st.user = null; throw e; }
    }
    (await api.loadAgents().catch(() => [])).forEach(applyAgent);
    const rows = await api.loadStatus().catch(() => []);
    rows.forEach(applyStatus);
    api.watchStatus(applyStatus);
    checkMail();
    $('tkOpen').hidden = false;
    loadTasks(); loadContracts();
  }
  AG.forEach((a) => place(a, false));
  const h = location.hash.slice(1), adminOnly = h === 'configuracoes' || h === 'pagamentos';
  if (!((h === 'teste-vps' ? st.vps : adminOnly ? st.isAdmin : h in NEEDS) && canSee(h))) location.hash = 'escritorio';
  route();
  render();
}

function applyStatus(row) {
  if (!row || !st.agents[row.agent_id]) return;
  const fresh = Date.now() - new Date(row.updated_at).getTime() < STALE_MS;
  setState(row.agent_id, row.state === 'work' && fresh ? 'work' : 'play', row.task);
}

/* ---------- eventos ---------- */
$('roster').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) openMenu(b.dataset.id); });
$('agMenu').addEventListener('click', (e) => {
  const t = e.target.closest('[data-m]'); if (!t) return;
  const id = $('agMenu').dataset.id, m = t.dataset.m;
  if (m === 'close') return closeMenu();
  if (m === 'go') { $('agMenu').hidden = true; $('chatBack').hidden = true; document.body.classList.remove('modal'); return; }
  if (m === 'see') { closeMenu(); return seeTask(t.dataset.kind); }
  if (m === 'tasks') { closeMenu(); return openTasks(id); }
  if (m === 'chat') return openDirect(id);
  if (m === 'ask') { $('amq').value = t.textContent; $('amq').focus(); } // só preenche: enviar usa IA, a pessoa decide
});
$('agMenu').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('amq').value.trim();
  if (text) askDirect($('agMenu').dataset.id, text); else $('amq').focus();
});
$('chead').addEventListener('click', (e) => {
  if (e.target.closest('#closeDirect')) closeDirect();
});
$('chatBack').addEventListener('click', () => { if (!$('agMenu').hidden) closeMenu(); else closeDirect(); });
addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (!$('agMenu').hidden) closeMenu(); else if ($('chat').classList.contains('direct')) closeDirect(); });
$('agSettings').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, btn = e.submitter, note = f.querySelector('.help');
  const v = (k) => f.elements.namedItem(k).value.trim();
  const patch = { name: v('name').slice(0, 40), role: v('role').slice(0, 120), instructions: v('instructions').slice(0, 4000) };
  if (!patch.name || !patch.role) { note.textContent = 'Preencha o nome e a função.'; return; }
  btn.disabled = true; note.textContent = 'Salvando…';
  try { applyAgent(await api.saveAgent(f.dataset.id, patch)); render(); f.querySelector('.agsethead b').textContent = patch.name; note.textContent = 'Salvo.'; }
  catch (err) { note.textContent = err.message; }
  finally { btn.disabled = false; }
});
$('sugs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) send(b.textContent); });
$('f').addEventListener('submit', (e) => { e.preventDefault(); send($('q').value); $('q').value = ''; });
$('allWork').addEventListener('click', () => AG.forEach((a, i) => setTimeout(() => setState(a.id, 'work', 'Tarefa de demonstração'), i * 150)));
$('allPlay').addEventListener('click', () => AG.forEach((a, i) => setTimeout(() => setState(a.id, 'play'), i * 150)));
// Cada tela guarda dados na memória da página (e-mail aberto, conversas, listas). Recarregar apaga tudo,
// para a próxima pessoa que entrar neste navegador não ver nada de quem saiu.
function clearScreens() {
  history.replaceState(null, '', location.pathname + location.search);
  location.reload();
}
$('logout').addEventListener('click', async () => { st.user = null; localStorage.removeItem('sm-access'); await api.signOut(); clearScreens(); });
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('lerr'); err.hidden = true;
  const btn = e.submitter; if (btn) btn.disabled = true;
  try {
    const user = DEMO ? { email: '' } : await api.signIn($('lemail').value.trim(), $('lpass').value);
    $('lpass').value = '';
    await enterApp(user);
  } catch (ex) {
    err.textContent = /invalid/i.test(ex.message) ? 'Email ou senha incorretos.' : `Não foi possível entrar: ${ex.message}`;
    err.hidden = false;
  } finally { if (btn) btn.disabled = false; }
});
addEventListener('hashchange', route);
function tick() {
  const d = new Date();
  $('hand')?.setAttribute('transform', `rotate(${d.getMinutes() * 6})`);
  $('hand2')?.setAttribute('transform', `rotate(${(d.getHours() % 12) * 30 + d.getMinutes() / 2})`);
  // agentes "presos" trabalhando sem atualização voltam a jogar
  if (!DEMO) AG.forEach((a) => { const s = st.agents[a.id]; if (s.state === 'work' && s.since && Date.now() - s.since > STALE_MS) setState(a.id, 'play'); });
}
setInterval(tick, 10000);

/* ---------- início ---------- */
(async () => {
  if (PRO) {
    document.querySelector('.otop h2').textContent = 'Agentes';
    document.querySelector('.otop p').textContent = 'A equipe de agentes de IA do hotel. Clique em um agente para abrir as telas dele ou conversar.';
    document.querySelector('.hero h1').textContent = 'Central de inteligência do Hotel Santa Bárbara.';
    document.querySelector('.hero .lead').textContent = 'Agentes de IA, consulta do rooming list, e-mail, Instagram e Drive em um só painel. A IA sugere, a equipe revisa e decide.';
    initNeural();
    initAgentBrain((id) => st.agents[id]?.state === 'work');
  } else {
    scene($('scene'), AG, import.meta.env.BASE_URL + 'logo.jpg', openMenu);
    homeArt();
  }
  tick();
  initTheme();
  setMenu(false);
  if (DEMO) {
    $('demoActs').hidden = false;
    $('lhint').textContent = 'Modo demonstração: o Supabase ainda não foi configurado. Qualquer email entra.';
    $('note').textContent = 'Modo demonstração com respostas prontas. Configure o Supabase para usar a Claude.';
  }
  render();
  // Ao recarregar com sessão ativa, entra direto no hub (na mesma tela); o login só aparece sem sessão.
  const user = await api.currentUser();
  if (user) {
    st.user = user;
    if (!location.hash || location.hash === '#') location.hash = 'escritorio';
    // Telas só de administrador esperam a confirmação do perfil; as outras aparecem na hora.
    // Sem saber ainda quais agentes a pessoa usa (primeira vez neste navegador), espera também.
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('sm-access')); } catch { /* sem registro */ }
    if (saved?.id === user.id) st.allowed = saved.role === 'admin' ? null : saved.agents ?? null; else saved = null;
    setMenu(saved?.role === 'admin');
    if (saved && !['#configuracoes', '#pagamentos', '#teste-vps'].includes(location.hash)) { try { route(); } catch (e) { console.error(e); } }
    await enterApp(user).catch((e) => { console.error(e); if (!st.user) { location.hash = ''; route(); } });
  } else { if (location.hash !== '') location.hash = ''; route(); }
  if (!DEMO) api.onUserChanged(clearScreens);
  api.onSignedOut(() => { if (!st.user) return; st.user = null; localStorage.removeItem('sm-access'); clearScreens(); });
})();
