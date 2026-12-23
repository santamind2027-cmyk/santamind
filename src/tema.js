// Estilo da tela: escuro (padrão) ou claro. A escolha é de cada pessoa e fica na conta dela, então vale em qualquer
// computador. A cópia no navegador (sm-tema) só evita a tela piscar no outro estilo ao abrir; o index.html lê essa cópia.
import * as api from './api.js';

const KEY = 'sm-tema';
const $ = (id) => document.getElementById(id);
const valid = (t) => (t === 'claro' ? 'claro' : 'escuro');
let turn = 0; // uma escolha feita agora vale mais que a leitura da conta que ainda não voltou

export const theme = () => (document.documentElement.classList.contains('light') ? 'claro' : 'escuro');

function show(t) {
  document.documentElement.classList.toggle('light', t === 'claro');
  try { localStorage.setItem(KEY, t); } catch { /* navegador sem armazenamento: vale até fechar */ }
  $('themeBtn').textContent = t === 'claro' ? 'Versão escura' : 'Versão clara';
  document.querySelectorAll('input[name="tema"]').forEach((i) => { i.checked = i.value === t; });
}

async function choose(t) {
  const mine = ++turn, msg = $('themeMsg');
  show(t);
  msg.textContent = 'Salvando…';
  let text = 'Estilo salvo na sua conta.';
  try { await api.saveTheme(t); } catch { text = 'O estilo mudou só neste navegador. Não consegui salvar na sua conta; tente de novo.'; }
  if (mine === turn) msg.textContent = text;
}

// Ao entrar: aplica o estilo da conta. Quem nunca escolheu fica no escuro, mesmo que outra pessoa tenha usado o claro aqui.
export async function loadTheme() {
  const mine = ++turn;
  const t = await api.loadTheme().catch(() => null); // sem resposta do servidor: fica como está
  if (t !== null && mine === turn) show(valid(t));
}

export function initTheme() {
  show(theme());
  $('themeBtn').addEventListener('click', () => choose(theme() === 'claro' ? 'escuro' : 'claro'));
  $('themes').addEventListener('change', (e) => choose(valid(e.target.value)));
}
