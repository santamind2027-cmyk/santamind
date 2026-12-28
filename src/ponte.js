// Teste do Claude da VPS: grava um pedido na fila (sm_root_pedidos) e espera a ponte, que roda na VPS, responder.
// Piloto de uma pessoa só, com dados fictícios. Quem pode ler e criar pedidos é decidido no banco (RLS), não aqui.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const EVERY = 3000, LIMIT = 180000;
const active = (row) => row?.estado === 'fila' || row?.estado === 'processando';

let ready = false, watch = 0, timer = null, row = null, sending = false;

const say = (text) => { $('vpmsg').textContent = text; };
function draw() {
  const wait = sending || active(row);
  $('vpsend').disabled = wait;
  $('vpsend').textContent = wait ? 'Aguardando…' : 'Gerar rascunho';
  $('vpout').hidden = row?.estado !== 'pronto';
}
function show(next) {
  const fresh = next?.id !== row?.id || row?.estado !== 'pronto'; // não apaga o que a pessoa editou no rascunho
  row = next;
  if (row?.estado === 'pronto') { if (fresh) $('vptext').value = row.resposta || ''; say('Rascunho pronto. Revise antes de usar.'); }
  else if (row?.estado === 'erro') say(row.resposta || 'O pedido não deu certo. Tente de novo.');
  else if (row?.estado === 'processando') say('O Claude da VPS está escrevendo…');
  else if (row?.estado === 'fila') say('Pedido na fila, esperando a VPS…');
  else say('');
  draw();
}

function stop() { watch++; clearTimeout(timer); $('vpagain').hidden = true; }
function follow() {
  stop();
  const mine = watch, id = row.id, end = Date.now() + LIMIT;
  const step = async () => {
    let next = null;
    try { next = await api.vpsPedido(id); } catch { /* falha de rede: tenta de novo até o limite */ }
    if (mine !== watch) return;
    if (next) show({ ...row, ...next });
    if (!active(row)) return;
    if (Date.now() < end) { timer = setTimeout(step, EVERY); return; }
    say(row.estado === 'fila'
      ? 'A VPS ainda não pegou o pedido. Confira se a ponte está rodando nela (comando com --loop) e clique em Verificar de novo.'
      : 'A resposta não chegou em 3 minutos. Veja a janela da ponte na VPS e clique em Verificar de novo.');
    $('vpagain').hidden = false;
  };
  timer = setTimeout(step, EVERY);
}

// Recupera o último pedido, para não perder a resposta ao sair da tela ou recarregar.
async function restore(replace) {
  stop();
  const mine = watch;
  try {
    const last = await api.vpsUltimo();
    if (mine !== watch) return;
    if (last && (replace || !$('vpq').value.trim())) $('vpq').value = last.mensagem;
    count(); show(last);
    if (active(last)) follow();
  } catch { if (mine === watch) say('Não consegui abrir o último pedido. Confira a internet e abra a tela de novo.'); }
}

const count = () => { $('vpcount').textContent = `${$('vpq').value.length} de 5000 caracteres`; };

async function submit(e) {
  e.preventDefault();
  const text = $('vpq').value.trim();
  if (sending || active(row)) return;
  if (!text) { say('Escreva o pedido primeiro.'); $('vpq').focus(); return; }
  stop();
  const mine = watch;
  sending = true; draw(); say('Enviando…');
  try {
    const { id } = await api.vpsCriar(text);
    sending = false;
    if (mine !== watch) { if (!$('vpsView').hidden) restore(false); return; } // saiu da tela e talvez já tenha voltado
    show({ id, estado: 'fila' }); follow();
  } catch (err) {
    sending = false;
    if (mine !== watch) { draw(); return; }
    if (err.code === '23505') return restore(true); // já existe um pedido em andamento
    draw(); say('Não consegui enviar o pedido. Tente de novo.');
  }
}

export const closePonte = stop;
export function openPonte() {
  if (!ready) {
    ready = true;
    $('vpform').addEventListener('submit', submit);
    $('vpq').addEventListener('input', count);
    $('vpagain').addEventListener('click', () => { show(row); follow(); });
    $('vpcopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('vptext').value); say('Rascunho copiado.'); }
      catch { $('vptext').select(); say('O navegador não deixou copiar. O texto está selecionado: use Ctrl+C.'); }
    });
  }
  restore(false);
}
