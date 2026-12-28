// Conexão com o Supabase: login, histórico, status dos agentes e chat com a Claude.
import { createClient } from '@supabase/supabase-js';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(URL && KEY);
export const sb = configured ? createClient(URL, KEY) : null;

export async function currentUser() {
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.user ?? null;
}

// Avisa quando a sessão termina (saída ou login vencido), para voltar à tela de login.
export function onSignedOut(fn) {
  if (sb) sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') fn(); });
}

// Avisa quando outra pessoa entra neste navegador, nesta aba ou em outra.
export function onUserChanged(fn) {
  let last = null;
  if (sb) sb.auth.onAuthStateChange((ev, session) => {
    const id = session?.user?.id;
    if (!id) return;
    if (last && last !== id) fn();
    last = id;
  });
}

export async function signIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}

// Estilo da tela (claro ou escuro), guardado na conta da pessoa. Vazio = nunca escolheu.
export async function loadTheme() {
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser();
  if (error) throw error;
  return data.user.user_metadata?.tema ?? '';
}
export async function saveTheme(tema) {
  if (!sb) return;
  const { error } = await sb.auth.updateUser({ data: { tema } });
  if (error) throw error;
}

export const signOut = () => sb?.auth.signOut();

// Histórico da conversa do usuário com um agente (ou com a central, id "hub").
export async function loadHistory(agentId) {
  const { data: conv } = await sb.from('conversations').select('id').eq('agent_id', agentId).maybeSingle();
  if (!conv) return [];
  const { data, error } = await sb.from('messages')
    .select('role, content, agent_id, created_at')
    .eq('conversation_id', conv.id)
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) throw error;
  return data;
}

export async function loadStatus() {
  const { data, error } = await sb.from('agent_status').select('*');
  if (error) throw error;
  return data;
}

// Cada entrada no hub abre um canal novo e fecha o anterior: o Supabase recusa ouvir de novo um canal já aberto,
// e isso impedia entrar outra vez sem recarregar a página.
let statusChannel = null, statusTurn = 0;
export function watchStatus(onChange) {
  if (statusChannel) sb.removeChannel(statusChannel);
  statusChannel = sb.channel(`agent_status_${++statusTurn}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'agent_status' }, (p) => onChange(p.new))
    .subscribe();
}

// Envia a mensagem para a função "chat" e recebe a resposta aos poucos (SSE).
// onEvent recebe {type:'route'|'delta'|'done'|'error', ...}
export async function sendChat(agentId, message, onEvent, { voice = false } = {}) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.session?.access_token}`,
      apikey: KEY,
    },
    body: JSON.stringify({ agent_id: agentId, message, ...(voice ? { voice } : {}) }),
  });
  if (!res.ok || !res.body) {
    const t = await res.text().catch(() => '');
    let msg = t;
    try { msg = JSON.parse(t).error || t; } catch { /* texto simples */ }
    throw new Error(msg || `Erro ${res.status}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      const line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (line) onEvent(JSON.parse(line.slice(6)));
    }
  }
}

// Chama a função "admin" (tela de Configurações). Lança erro com a mensagem do servidor.
export async function adminCall(action, payload = {}) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/admin`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${data.session?.access_token}`,
      apikey: KEY,
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

export const FUNCTIONS_URL = URL ? `${URL}/functions/v1` : '';

// Aba Drive: navegação direta no Google Drive (não usa IA).
export async function driveCall(action, payload = {}) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/drive`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}`, apikey: KEY },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

// Aba E-mail: a caixa de entrada de cada pessoa, direto pelo IMAP (não usa IA).
const fnCall = (fn) => async (action, payload = {}) => {
  const { data } = await sb.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}`, apikey: KEY },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}`);
  return body;
};

// Conversa por voz: devolve o áudio (Blob) quando a função fala, ou os dados quando não.
export async function vozCall(action, payload = {}) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/voz`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}`, apikey: KEY },
    body: JSON.stringify({ action, ...payload }),
  });
  if (res.ok && res.headers.get('content-type')?.includes('audio')) return res.blob();
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

// Quartos e tarifas à venda no motor de reservas do site (sem IA).
export const motorCall = (stay) => fnCall('motor')('disponibilidade', stay);

// Instagram do hotel: posts, comentários e respostas escritas pela equipe (sem IA).
export const igCall = fnCall('instagram');

export async function mailCall(action, payload = {}) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(`${URL}/functions/v1/mail`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token}`, apikey: KEY },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

// Nome, função e instruções de cada agente (a equipe lê; só administradores alteram).
export async function loadAgents() {
  const { data, error } = await sb.from('agents').select('id, name, role, instructions');
  if (error) throw error;
  return data;
}
export async function saveAgent(id, patch) {
  const { data, error } = await sb.from('agents').update(patch).eq('id', id).select('id, name, role, instructions');
  if (error) throw error;
  if (!data?.length) throw new Error('Só administradores podem alterar os agentes.');
  return data[0];
}

// Consulta rápida do rooming list (sem IA).
export const roomingCall = (payload) => driveCall('rooming', payload);
// Todas as reservas dos meses que o período toca, com datas completas (conferência de pagamentos).
export const roomingPeriod = (from, to) => driveCall('rooming.period', { from, to });

// Estada: chegadas, bolos e ornamentações do período, lidos do rooming list (sem IA).
export const estadaCall = (from, to) => driveCall('estada', { from, to });

// Fechamento de caixa: lê e grava na planilha do Drive e devolve o caixa já relido (sem IA).
export const caixaCall = (what = '', payload = {}) => driveCall(what ? `caixa.${what}` : 'caixa', payload);

// Gerenciamento: cartas de crédito, remarcações e estornos, lidos das planilhas (sem IA).
export const gestaoCall = (kind, payload = {}) => driveCall('gestao', { kind, ...payload });
// Cria as colunas numa planilha de remarcações ou estornos em branco e devolve a planilha relida.
export const createColumns = (kind) => driveCall('gestao.colunas', { kind });
// Remarcações: grava o pedido na planilha e devolve a lista relida. Sem "alvo", cria um pedido.
export const saveRebook = (pedido, alvo) => driveCall('remarcacoes.salvar', { pedido, alvo });

// Cartas de crédito: grava na planilha e devolve a lista já relida. Sem "alvo", cria uma carta.
export const saveCard = (carta, alvo) => driveCall('cartas.salvar', { carta, alvo });
export const restoreCard = (id) => driveCall('cartas.reativar', { id });
export const markCard = (alvo, marca, motivo) => driveCall('cartas.marcar', { alvo, marca, motivo });

// Contratos de grupo e dados do hotel para o papel timbrado.
export async function loadHotel() {
  const { data, error } = await sb.from('hotel_profile').select('data').eq('id', 1).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.data || {};
}
export async function saveHotel(d) {
  const { data, error } = await sb.from('hotel_profile').upsert({ id: 1, data: d, updated_at: new Date().toISOString() }).select('id');
  if (error || !data?.length) throw new Error('Só administradores alteram os dados do hotel.');
}
export async function listContracts() {
  const { data, error } = await sb.from('contracts').select('id, client, checkin, total, data, status, prev_status, cancel_reason, cancelled_at, created_at, updated_at').order('updated_at', { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  return data;
}
export async function setContractStatus(id, status, reason, prev) {
  const { data: u } = await sb.auth.getUser();
  const patch = status === 'cancelado'
    ? { status, prev_status: prev || null, cancel_reason: reason || null, cancelled_at: new Date().toISOString() }
    : { status, cancel_reason: null, cancelled_at: null };
  const { error } = await sb.from('contracts').update({ ...patch, updated_by: u.user?.id, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
}
export async function saveContract(id, row) {
  const q = id ? sb.from('contracts').update({ ...row, updated_at: new Date().toISOString() }).eq('id', id) : sb.from('contracts').insert(row);
  const { data, error } = await q.select('id').single();
  if (error) throw new Error(error.message);
  return data;
}
// Contratos ainda não assinados, com check-in de hoje em diante (ou sem data), para a fila de tarefas.
export async function openContracts(today) {
  const { data, error } = await sb.from('contracts').select('id, client, checkin, status').in('status', ['rascunho', 'enviado'])
    .or(`checkin.gte.${today},checkin.is.null`).order('checkin').limit(50);
  if (error) throw new Error(error.message);
  return data;
}
export async function loadRoomTypes() {
  const { data, error } = await sb.from('room_types').select('name').order('created_at');
  if (error) throw new Error(error.message);
  return data.map((r) => r.name);
}
export async function addRoomTypes(names) {
  if (!names.length) return;
  const { error } = await sb.from('room_types').upsert(names.map((name) => ({ name })), { onConflict: 'name', ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

// Garantias de reservas vindas do TOTVS PMS (só administradores leem).
async function loadReport(table) {
  const { data: sync, error } = await sb.from(`${table}_sync`).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  const rows = [], size = 1000; // a API devolve no máximo 1000 linhas por vez
  for (let from = 0; ; from += size) {
    const { data, error: e } = await sb.from(table).select('*').order('id').range(from, from + size - 1);
    if (e) throw new Error(e.message);
    rows.push(...data);
    if (data.length < size) return { rows, sync };
  }
}
// Valor pago (garantias) e valor da reserva (receita de hospedagem) que o script trouxe do TOTVS.
export const loadGuarantees = () => loadReport('guarantees');
export const loadRevenue = () => loadReport('lodging_revenue');
export async function createPmsKey() {
  const { data, error } = await sb.rpc('pms_key_create');
  if (error) throw new Error(error.message);
  return data;
}

// Condições de uso das cartas de crédito, cadastradas pela equipe.
const condError = (e) => new Error(e.code === '23505' ? 'Essa condição já está cadastrada.' : e.code === '23514' ? 'Escreva a condição com 3 a 200 letras.' : e.message);
export async function loadConditions() {
  const { data, error } = await sb.from('card_conditions').select('id, text').order('id');
  if (error) throw condError(error);
  return data;
}
export async function saveCondition(id, text) {
  const { error } = await (id ? sb.from('card_conditions').update({ text }).eq('id', id) : sb.from('card_conditions').insert({ text }));
  if (error) throw condError(error);
}
export async function deleteCondition(id) {
  const { error } = await sb.from('card_conditions').delete().eq('id', id);
  if (error) throw condError(error);
}

// Tarefas agendadas dos agentes (sem IA) e a varredura de e-mail da pessoa, por tipo: { pagamentos, chegadas, email }.
export async function loadTasks() {
  const [tasks, mail] = await Promise.all([sb.from('agent_tasks').select('*'), sb.rpc('my_mail_task')]);
  const error = tasks.error || mail.error;
  if (error) throw new Error(error.message);
  return Object.fromEntries([...tasks.data.map((t) => [t.kind, t]), ...mail.data.map((m) => ['email', m])]);
}
// Agendamento da verificação de e-mails da pessoa (o mesmo registro que o painel mostra).
export async function mailSchedule() {
  const { data, error } = await sb.rpc('my_mail_task');
  if (error) throw new Error(error.message);
  return data[0] ?? { enabled: false, times: [], weekdays: [0, 1, 2, 3, 4, 5, 6], dates: [], drafts: true, last_run_at: null, last_result: null };
}
export async function saveMailSchedule({ enabled, times, weekdays, dates, drafts }) {
  const { error } = await sb.rpc('save_mail_schedule', { p_enabled: enabled, p_times: times, p_weekdays: weekdays, p_dates: dates, p_drafts: drafts });
  if (error) throw new Error(error.message);
  return mailSchedule();
}
export async function saveTask(kind, { enabled, times, day, dow, weekdays }) {
  const { error } = await sb.rpc('save_agent_task', { p_kind: kind, p_enabled: enabled, p_times: times, p_day: day, p_dow: dow, p_weekdays: weekdays });
  if (error) throw new Error(error.message);
}
export async function seeTask(kind, run) {
  const { error } = await sb.rpc('mark_task_seen', { p_kind: kind, p_run: run });
  if (error) throw new Error(error.message);
}
export const runTask = (kind, day, dow) => fnCall('tasks')('run', { kind, day, dow });

/* ---------- teste do Claude da VPS (só o dono da fila) ---------- */
const pedidos = () => sb.from('sm_root_pedidos');
export async function vpsUltimo() {
  const { data, error } = await pedidos().select('id,mensagem,estado,resposta').order('criado', { ascending: false }).limit(1);
  if (error) throw error;
  return data[0] ?? null;
}
export async function vpsCriar(mensagem) {
  const { data, error } = await pedidos().insert({ mensagem }).select('id').single();
  if (error) throw error;
  return data;
}
export async function vpsPedido(id) {
  const { data, error } = await pedidos().select('estado,resposta').eq('id', id).single();
  if (error) throw error;
  return data;
}
