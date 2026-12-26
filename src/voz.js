// Conversa por voz: a pessoa aperta uma vez e fica conversando. O hub ouve, responde falando e volta a ouvir sozinho.
// Só tira dúvidas. Ouvir é do próprio navegador, sem custo. Falar usa a voz natural do Google, se ligada em
// Configurações, ou a voz do navegador.
const $ = (id) => document.getElementById(id);
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
const synth = window.speechSynthesis;
const PAUSE_MS = 1500;       // silêncio depois da fala que encerra a pergunta
const IDLE_MS = 90 * 1000;   // sem ninguém falar: pausa, para o microfone não ficar aberto à toa
const ECHO_MS = 300;         // espera depois de falar, para não ouvir a própria voz
// O Android repete trechos no modo contínuo; nele, o próprio navegador encerra a frase.
const CONTINUOUS = !/Android/i.test(navigator.userAgent);

const TEXT = {
  ouvindo: ['Estou ouvindo', 'Pode falar. Quando você parar, eu respondo.', 'Pausar'],
  pensando: ['Pensando…', 'Toque para cancelar e perguntar outra coisa.', 'Cancelar pergunta'],
  falando: ['Respondendo', 'Toque para interromper e falar.', 'Interromper e falar'],
  pausado: ['Pausado', 'O microfone está desligado. Toque para continuar.', 'Continuar'],
};

let opt, state = 'pausado', turn = 0, rec = null, timers = [], heardAt = 0, quick = 0;
let queue = [], speaking = false, streamed = true;

const later = (fn, ms) => { const mine = turn; timers.push(setTimeout(() => { if (mine === turn) fn(); }, ms)); };

// Cada etapa nova invalida a anterior: respostas, falas e escutas atrasadas são ignoradas.
function next() {
  turn += 1;
  timers.forEach(clearTimeout); timers = [];
  queue = []; speaking = false; streamed = true;
  synth?.cancel(); player.onended = player.onerror = null; player.pause();
  if (rec) { const r = rec; rec = null; r.onresult = r.onend = r.onerror = null; try { r.abort(); } catch { /* já parou */ } }
  return turn;
}

function show(s, problem = '') {
  state = s;
  const [title, hint, action] = TEXT[s];
  $('vzDialog').dataset.state = s;
  $('vzState').textContent = title;
  $('vzHint').textContent = problem || hint;
  $('vzHint').classList.toggle('pwarn', !!problem);
  $('vzOrb').setAttribute('aria-label', action);
  $('vzOrb').title = action;
}

function line(who, text, from = '') {
  const p = document.createElement('p'), b = document.createElement('b'), s = document.createElement('span');
  p.className = who; b.textContent = who === 'me' ? 'Você' : from || opt.name('hub'); s.textContent = text;
  p.append(b, s); $('vzLog').append(p); $('vzLog').scrollTop = $('vzLog').scrollHeight;
  $('vzSugs').hidden = true;
  return s;
}

/* ---------- ouvir ---------- */
const PROBLEM = {
  'not-allowed': 'O microfone está bloqueado. Libere no cadeado ao lado do endereço do site e toque para continuar.',
  'service-not-allowed': 'Este navegador não liberou o reconhecimento de voz. Use o Chrome ou o Edge.',
  'audio-capture': 'Não encontrei um microfone neste aparelho.',
  network: 'O reconhecimento de voz do navegador não respondeu. Confira a internet ou use o Chrome ou o Edge.',
};
const pause = (problem) => { next(); show('pausado', problem); };

function listen(fresh = true) {
  const mine = next(), started = Date.now();
  if (fresh) heardAt = started;
  show('ouvindo');
  const r = new Rec();
  let text = '', silence = 0, problem = '';
  rec = r;
  r.lang = 'pt-BR'; r.interimResults = true; r.continuous = CONTINUOUS;
  r.onresult = (e) => {
    text = [...e.results].map((x) => x[0].transcript.trim()).join(' ').trim();
    if (!text) return;
    heardAt = Date.now(); quick = 0;
    $('vzHint').textContent = text;
    clearTimeout(silence);
    silence = setTimeout(() => { if (mine === turn) r.stop(); }, PAUSE_MS);
    timers.push(silence);
  };
  r.onerror = (e) => { if (PROBLEM[e.error]) problem = PROBLEM[e.error]; };
  r.onend = () => {
    if (mine !== turn) return;
    rec = null;
    if (problem) return pause(problem);
    if (text.length > 1) return ask(text);
    if (Date.now() - heardAt > IDLE_MS) return pause();
    // O navegador encerra a escuta de tempos em tempos: recomeça. Se fechar na hora várias vezes, algo está errado.
    quick = Date.now() - started < 500 ? quick + 1 : 0;
    if (quick > 4) { quick = 0; return pause('O navegador não está conseguindo usar o microfone. Feche outros programas que o usam e toque para continuar.'); }
    later(() => listen(false), 200);
  };
  try { r.start(); } catch { pause(PROBLEM.network); }
}

/* ---------- responder ---------- */
async function ask(text) {
  const mine = next();
  show('pensando');
  line('me', text);
  streamed = false;
  let out = null, full = '', said = 0, from = 'hub';
  const add = (last) => {
    // Fala frase por frase, sem esperar a resposta inteira.
    const rest = full.slice(said);
    const end = last ? rest.length : Math.max(...[...rest.matchAll(/[.!?…:](?=\s)|\n/g)].map((m) => m.index + 1), 0);
    if (end) { said += end; say(rest.slice(0, end)); }
  };
  try {
    await opt.ask(text, (ev) => {
      if (ev.type === 'error') throw new Error(ev.message);
      if (mine !== turn) return;
      if (ev.type === 'route') from = ev.agent;
      if (ev.type !== 'delta') return;
      full += ev.text;
      out ??= line('bot', '', opt.name(from));
      out.textContent = plain(full); $('vzLog').scrollTop = $('vzLog').scrollHeight;
      add(false);
    });
    if (mine !== turn) return;
    if (!full.trim()) throw new Error('A resposta veio vazia. Pergunte de novo.');
    add(true);
  } catch (e) {
    if (mine !== turn) return;
    line('err', `Não consegui responder agora. ${e.message || ''}`.trim());
    say('Não consegui responder agora. Veja o motivo na tela.');
  }
  streamed = true;
  speakNext();
}

/* ---------- falar ---------- */
// Tira marcação, links e emojis, que não fazem sentido em voz alta.
const plain = (s) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/^\s*(#+|[-*•])\s+/gm, '').replace(/\*\*|__|`/g, '').replace(/\p{Extended_Pictographic}|\uFE0F/gu, '');
function voice() {
  const br = (synth?.getVoices() ?? []).filter((v) => /^pt[-_]BR/i.test(v.lang));
  return br.find((v) => /natural|premium|enhanced/i.test(v.name)) || br.find((v) => /google/i.test(v.name)) || br[0];
}
// Voz natural (função "voz"): cada frase vira um áudio. A próxima já é pedida enquanto a atual toca, para não ter buraco.
// Se o serviço falhar, a conversa segue com a voz do navegador.
const player = new Audio();
// Silêncio curto: tocado no clique que abre a conversa, libera o som no iPhone.
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
let natural = Promise.resolve(false), playing = '', warned = false;
function prepare(item) {
  if (!item || item.audio) return;
  item.audio = natural.then((on) => (on ? opt.natural('falar', { text: item.text }) : null)).catch((e) => {
    natural = Promise.resolve(false);
    if (warned) return null; // duas frases pedidas juntas falham juntas: um aviso basta
    warned = true;
    line('err', `A voz natural falhou. ${e.message} Vou seguir com a voz do navegador.`);
    return null;
  });
}
function say(text) {
  const t = plain(text).trim();
  if (!t) return;
  queue.push({ text: t });
  if (speaking) prepare(queue[0]); else speakNext();
}
function speakNext() {
  if (speaking) return;
  const item = queue.shift();
  if (!item) {
    if (streamed) later(listen, ECHO_MS); // terminou: volta a ouvir sem a pessoa apertar nada
    else if (state === 'falando') show('pensando');
    return;
  }
  speaking = true;
  const mine = turn;
  let ended = false;
  const done = () => { if (ended || mine !== turn) return; ended = true; speaking = false; speakNext(); };
  prepare(item);
  item.audio.then((blob) => {
    if (mine !== turn) return;
    show('falando');
    if (blob) play(blob, item.text, done); else speakLocal(item.text, done);
    prepare(queue[0]);
  });
}
function play(blob, text, done) {
  URL.revokeObjectURL(playing);
  playing = URL.createObjectURL(blob);
  player.onended = done;
  player.onerror = () => speakLocal(text, done);
  player.src = playing;
  player.play().catch((e) => { if (e.name === 'NotAllowedError') speakLocal(text, done); });
  later(done, 15000 + text.length * 130);
}
function speakLocal(text, done) {
  if (!synth) return later(done, 0);
  const u = new SpeechSynthesisUtterance(text), v = voice();
  u.lang = 'pt-BR'; if (v) u.voice = v;
  u.rate = 1.08; u.onend = u.onerror = done;
  synth.speak(u);
  // Alguns navegadores não avisam que terminaram de falar; sem isto a conversa travaria.
  later(done, 6000 + text.length * 130);
}

/* ---------- janela ---------- */
function open() {
  $('vzLog').replaceChildren(); $('vzSugs').hidden = false; quick = 0;
  $('vzDialog').showModal();
  $('vzOrb').disabled = !Rec;
  if (!Rec) { show('pausado', 'Este navegador não reconhece voz. Abra o hub no Chrome ou no Edge para conversar falando.'); $('vzSugs').hidden = true; return; }
  // No iPhone, a página só pode falar depois de um toque: esta fala vazia libera a voz.
  if (synth) synth.speak(new SpeechSynthesisUtterance(''));
  warned = false;
  player.src = SILENCE; player.play().catch(() => { /* sem som liberado: usa a voz do navegador */ });
  natural = opt.natural ? opt.natural('ligada').then((r) => r.on).catch(() => false) : Promise.resolve(false);
  listen();
}

export function initVoice(o) {
  opt = o;
  synth?.getVoices(); // o navegador carrega a lista de vozes na primeira chamada
  $('vzOpen').addEventListener('click', open);
  $('vzClose').addEventListener('click', () => $('vzDialog').close());
  $('vzEnd').addEventListener('click', () => $('vzDialog').close());
  $('vzDialog').addEventListener('close', () => { next(); state = 'pausado'; });
  $('vzOrb').addEventListener('click', () => (state === 'ouvindo' ? pause() : listen()));
  $('vzSugs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && $('vzDialog').open) pause(); });
  addEventListener('hashchange', () => { if ($('vzDialog').open) $('vzDialog').close(); });
}
