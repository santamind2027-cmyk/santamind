// Rede neural viva da página de entrada e do painel: um cérebro em 3D feito de neurônios ligados entre si.
// Na entrada a medula se liga aos cartões; no painel sai uma linha para cada agente que a pessoa pode usar.
// Cada neurônio que dispara manda sinais aos vizinhos, que podem disparar também, então o movimento nunca se repete.
// Ela respira, acompanha o mouse e reage quando alguém digita ou entra. Só enfeite: não lê o que foi digitado e não usa IA.
const TAU = Math.PI * 2;
const COLORS = {
  escuro: { cold: '112,150,196', warm: '190,225,35', hot: '236,255,150', spark: '240,132,22', dim: 1 },
  claro: { cold: '92,118,150', warm: '75,130,20', hot: '63,112,16', spark: '208,104,0', dim: 1.35 },
};
const LEVELS = 5; // faixas de profundidade: as linhas de cada faixa são desenhadas de uma vez

/* ---------- forma do cérebro (x: frente − / trás +, y: cima − / baixo +, z: lados) ---------- */
const PARTS = [
  { c: [0, -0.1, 0.25], r: [1, 0.68, 0.44], n: 5 },
  { c: [0, -0.1, -0.25], r: [1, 0.68, 0.44], n: 5 },
  { c: [-0.2, 0.34, 0.36], r: [0.56, 0.25, 0.26], n: 1.4 },
  { c: [-0.2, 0.34, -0.36], r: [0.56, 0.25, 0.26], n: 1.4 },
  { c: [0.62, 0.46, 0], r: [0.36, 0.25, 0.44], n: 1.5 },
];
const STEM = [[0.2, 0.42], [0.3, 0.75], [0.36, 1.08]];
const fold = (x, y, z) => Math.sin(7 * x + 2.6 * Math.sin(4.2 * y + 1.5) + 2 * Math.sin(3.5 * z)) * Math.cos(5 * y + 1.8 * Math.sin(3.4 * x));

function buildBrain(count) {
  const nodes = [], total = PARTS.reduce((s, p) => s + p.n, 0);
  const add = (x, y, z, f, gap) => {
    for (const n of nodes) if ((n.x - x) ** 2 + (n.y - y) ** 2 + (n.z - z) ** 2 < gap * gap) return;
    nodes.push({ x, y, z, f, e: 0, rest: 0, ph: Math.random() * TAU, links: [] });
  };
  const gap = 1.9 / Math.sqrt(count);
  for (let i = 0; i < count * 14 && nodes.length < count; i++) {
    let k = Math.random() * total, pi = 0;
    while ((k -= PARTS[pi].n) > 0) pi++;
    const p = PARTS[pi], u = Math.random() * 2 - 1, a = Math.random() * TAU, s = Math.sqrt(1 - u * u);
    let d = [s * Math.cos(a), u, s * Math.sin(a)];
    if (pi < 2 && d[1] > 0) d = [d[0], d[1] * 0.72, d[2]]; // base mais plana
    const x = p.c[0] + d[0] * p.r[0], y = p.c[1] + d[1] * p.r[1], z = p.c[2] + d[2] * p.r[2];
    const inside = PARTS.some((q, j) => j !== pi && ((x - q.c[0]) / q.r[0]) ** 2 + ((y - q.c[1]) / q.r[1]) ** 2 + ((z - q.c[2]) / q.r[2]) ** 2 < 0.93);
    if (inside) continue;
    const f = fold(x, y, z), g = 1 + 0.035 * f;
    add(x * g, y * g, z * g, f, gap);
  }
  for (let i = 0; i < 40; i++) { // tronco
    const t = i / 39, j = t < 0.5 ? 0 : 1, m = t * 2 - j, a = i * 2.4, r = 0.13 - 0.07 * t;
    const cx = STEM[j][0] + (STEM[j + 1][0] - STEM[j][0]) * m, cy = STEM[j][1] + (STEM[j + 1][1] - STEM[j][1]) * m;
    add(cx + Math.cos(a) * r, cy, Math.sin(a) * r, 0.4, 0.02);
  }
  const links = [];
  nodes.forEach((n, i) => {
    nodes.map((m, j) => [j, (m.x - n.x) ** 2 + (m.y - n.y) ** 2 + (m.z - n.z) ** 2])
      .filter(([j, d]) => j !== i && d < 0.06).sort((a, b) => a[1] - b[1]).slice(0, 4)
      .forEach(([j]) => {
        if (n.links.some((l) => l.a === j || l.b === j)) return;
        const l = { a: i, b: j, warm: n.f + nodes[j].f > 0.35 };
        links.push(l); n.links.push(l); nodes[j].links.push(l);
      });
  });
  return { nodes, links };
}

function glow(rgb) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, `rgba(${rgb},.9)`); r.addColorStop(0.25, `rgba(${rgb},.35)`); r.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return c;
}

/* ---------- movimento ---------- */
// Muitos PCs têm as animações do Windows desligadas, e o navegador avisa a página (prefers-reduced-motion).
// Nesses a rede fica no modo calmo: os sinais correm e os neurônios acendem, mas o cérebro não gira nem segue o mouse.
// Quem quiser liga o movimento completo no botão da entrada; a escolha vale para este navegador.
const MOVE = 'sm-movimento', less = matchMedia('(prefers-reduced-motion: reduce)');
let full = false;
try { full = localStorage.getItem(MOVE) === 'completo'; } catch { /* navegador sem armazenamento */ }
const calm = () => less.matches && !full;
const onMove = []; // redesenhar quando o modo muda
function setMove(v) {
  full = v;
  try { if (v) localStorage.setItem(MOVE, 'completo'); else localStorage.removeItem(MOVE); } catch { /* vale até fechar */ }
  onMove.forEach((f) => f());
}
less.addEventListener('change', () => onMove.forEach((f) => f()));

/* ---------- vida ---------- */
// host: área desenhada; spot: lugar do cérebro; route(g): lista de fios { el, busy, at(tip, t, o, time) }, com t de 0 (cérebro) a 1 (cartão).
// gap: tempo mínimo entre quadros, em ms (0 = todos os que a tela mostrar).
function brain({ host: home, canvas, spot, count, dusts, gap = 0, shift, route }) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const { nodes, links } = buildBrain(count);
  const dust = Array.from({ length: dusts }, () => ({ x: Math.random(), y: Math.random(), a: Math.random() * TAU, v: 4 + Math.random() * 7 }));
  let col, art, W = 0, H = 0, ratio = 1, cx = 0, cy = 0, R = 0, wires = [];
  let pulses = [], cord = [], raf = 0, last = 0, time = 0, pose = 0, nextFire = 0, nextIdea = 1.5, nextCord = 1, excite = 0, slow = 0;
  const look = { x: 0, y: 0, tx: 0, ty: 0 }, mouse = { x: -1e4, y: -1e4 };

  function paint() {
    col = COLORS[document.documentElement.classList.contains('light') ? 'claro' : 'escuro'];
    art = { warm: glow(col.warm), spark: glow(col.spark) };
  }

  function measure() {
    const h = home.getBoundingClientRect();
    W = h.width; H = h.height;
    if (!W) return;
    const s = spot.getBoundingClientRect();
    const w = Math.round(W * ratio), k = Math.round(H * ratio);
    if (canvas.width !== w || canvas.height !== k) { canvas.width = w; canvas.height = k; } // mudar o tamanho apaga o desenho
    R = Math.min(s.width / 2.5, s.height / 2.05);
    cx = s.left - h.left + s.width / 2 - R * shift(); cy = s.top - h.top + s.height * 0.46;
    wires = route({ left: h.left, top: h.top, cx: s.left - h.left + s.width / 2 });
    cord = cord.filter((p) => p.i < wires.length);
  }
  // Agente trabalhando recebe mais sinais que agente livre.
  function pick() {
    let k = Math.random() * wires.reduce((n, w) => n + (w.busy ? 4 : 1), 0), i = 0;
    while (i < wires.length - 1 && (k -= wires[i].busy ? 4 : 1) > 0) i++;
    return i;
  }

  function fire(i, force = 1, spark = false) {
    const n = nodes[i];
    if (n.rest > time) return;
    n.e = Math.max(n.e, force); n.rest = time + 0.9;
    for (const l of n.links) {
      if (pulses.length > 260 || Math.random() > 0.62) continue;
      pulses.push({ from: i, to: l.a === i ? l.b : l.a, t: 0, v: 2.2 + Math.random() * 2.2, force: force * 0.9, spark });
    }
  }
  // Uma "ideia": uma região inteira dispara e a onda se espalha.
  function idea(spark = Math.random() < 0.3) {
    const c = nodes[Math.random() * nodes.length | 0];
    nodes.forEach((n, i) => { if ((n.x - c.x) ** 2 + (n.y - c.y) ** 2 + (n.z - c.z) ** 2 < 0.05) fire(i, 1, spark); });
  }

  function step(dt) {
    const quiet = calm();
    if (quiet) dt *= 0.6; else pose += dt; // time: sinais; pose: giro, respiração e balanço dos fios
    time += dt;
    excite = Math.max(0, excite - dt * 0.5);
    if (!quiet) look.x += (look.tx - look.x) * Math.min(1, dt * 2.5); if (!quiet) look.y += (look.ty - look.y) * Math.min(1, dt * 2.5);
    if (time > nextFire) { fire(Math.random() * nodes.length | 0); nextFire = time + (0.05 + Math.random() * 0.22) / (1 + excite * 3); }
    if (time > nextIdea) { idea(); nextIdea = time + (2.2 + Math.random() * 3) / (1 + excite * 4); }
    if (wires.length && time > nextCord) { cord.push({ i: pick(), t: 0 }); nextCord = time + (0.7 + Math.random() * 1.3) / (1 + excite * 3); }
    for (const n of nodes) n.e *= Math.exp(-dt * 2.4);
    const live = [];
    for (const p of pulses) {
      p.t += dt * p.v;
      if (p.t < 1) live.push(p);
      else { nodes[p.to].e = Math.max(nodes[p.to].e, p.force * 0.6); if (p.force > 0.35 && Math.random() < 0.5) { pulses = live; fire(p.to, p.force * 0.88, p.spark); } }
    }
    pulses = live;
    cord = cord.filter((p) => {
      p.t += dt * 0.75;
      if (p.t < 1) return true;
      const c = wires[p.i].el; c.classList.add('lit'); setTimeout(() => c.classList.remove('lit'), 500);
      return false;
    });
    if (!quiet) for (const d of dust) {
      d.a += (Math.random() - 0.5) * dt * 1.5;
      d.x = (d.x + Math.cos(d.a) * d.v * dt / W + 1) % 1; d.y = (d.y + Math.sin(d.a) * d.v * dt / H + 1) % 1;
    }
  }

  function project() {
    const yaw = 0.42 + Math.sin(pose * 0.23) * 0.42 + look.x * 0.45, tilt = -0.08 + Math.sin(pose * 0.31) * 0.07 + look.y * 0.25;
    const ca = Math.cos(yaw), sa = Math.sin(yaw), cb = Math.cos(tilt), sb = Math.sin(tilt);
    const breath = 1 + Math.sin(pose * 1.25) * 0.018, reach = R * 0.55;
    const place = (o, x, y, z) => {
      const x1 = x * ca - z * sa, z1 = x * sa + z * ca, y1 = y * cb - z1 * sb, z2 = y * sb + z1 * cb;
      const k = 3.6 / (3.6 + z2);
      o.sx = cx + x1 * k * R; o.sy = cy + y1 * k * R; o.d = Math.min(1, Math.max(0, 0.5 - z2 * 0.55)); // d: 1 perto, 0 longe
    };
    for (const n of nodes) {
      const w = breath + Math.sin(pose * 1.7 + n.ph) * 0.008 + (calm() ? 0 : n.e * 0.02);
      place(n, n.x * w, n.y * w, n.z * w);
      const m = Math.hypot(n.sx - mouse.x, n.sy - mouse.y);
      n.near = m < reach ? (1 - m / reach) * 0.55 : 0;
    }
    const tip = {}; place(tip, STEM[2][0], STEM[2][1], 0);
    return tip;
  }

  const dot = (img, x, y, r, a) => { ctx.globalAlpha = Math.min(1, a); ctx.drawImage(img, x - r, y - r, r * 2, r * 2); };

  function draw() {
    const tip = project(), p = {};
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // neurônios soltos ao fundo
    ctx.lineWidth = 1;
    ctx.strokeStyle = ctx.fillStyle = `rgb(${col.cold})`;
    dust.forEach((d, i) => {
      const x = d.x * W, y = d.y * H;
      ctx.globalAlpha = 0.3; ctx.beginPath(); ctx.arc(x, y, 1.6, 0, TAU); ctx.fill();
      for (let j = i + 1; j < dust.length; j++) {
        const ex = dust[j].x * W, ey = dust[j].y * H, m = Math.hypot(ex - x, ey - y);
        if (m < 170) { ctx.globalAlpha = (1 - m / 170) * 0.22; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke(); }
      }
    });

    // brilho em volta, que pulsa com a respiração
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.5);
    halo.addColorStop(0, `rgba(${col.warm},${(0.11 + Math.sin(time * 1.25) * 0.025 + excite * 0.07) / col.dim})`); halo.addColorStop(1, `rgba(${col.warm},0)`);
    ctx.globalAlpha = 1; ctx.fillStyle = halo; ctx.fillRect(cx - R * 1.5, cy - R * 1.5, R * 3, R * 3);

    // ligações, por cor e profundidade
    const lots = Array.from({ length: LEVELS * 2 }, () => []);
    for (const l of links) lots[Math.min(LEVELS - 1, (nodes[l.a].d + nodes[l.b].d) / 2 * LEVELS | 0) + (l.warm ? LEVELS : 0)].push(l);
    lots.forEach((lot, k) => {
      const deep = (k % LEVELS + 0.5) / LEVELS, warm = k >= LEVELS;
      ctx.strokeStyle = `rgb(${warm ? col.warm : col.cold})`;
      ctx.globalAlpha = Math.min(1, (0.06 + deep * deep * (warm ? 0.5 : 0.42)) * col.dim);
      ctx.lineWidth = 0.5 + deep * 0.7;
      ctx.beginPath();
      for (const l of lot) { ctx.moveTo(nodes[l.a].sx, nodes[l.a].sy); ctx.lineTo(nodes[l.b].sx, nodes[l.b].sy); }
      ctx.stroke();
    });

    // fios até os cartões
    ctx.strokeStyle = ctx.fillStyle = `rgb(${col.warm})`;
    for (const w of wires) {
      ctx.lineWidth = w.busy ? 1.6 : 1.2; ctx.globalAlpha = Math.min(1, (w.busy ? 0.65 : 0.4) * col.dim);
      ctx.beginPath(); ctx.moveTo(tip.sx, tip.sy);
      for (let t = 0.01; t < 1; t += 0.01) { w.at(tip, t, p, pose); ctx.lineTo(p.x, p.y); }
      w.at(tip, 1, p, pose); ctx.lineTo(p.x, p.y); ctx.stroke();
      if (w.plug) { ctx.globalAlpha = 0.9; ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, TAU); ctx.fill(); }
    }

    // neurônios
    for (const n of nodes) {
      const e = Math.min(1, n.e + n.near), r = 0.7 + n.d * 1.3 + e * 1.5;
      if (e > 0.12) dot(art.warm, n.sx, n.sy, r * 5, e * (0.25 + n.d * 0.6));
      ctx.globalAlpha = Math.min(1, 0.15 + n.d * 0.6 + e * 0.5);
      ctx.fillStyle = `rgb(${e > 0.25 ? col.hot : n.f > 0.18 ? col.warm : col.cold})`;
      ctx.beginPath(); ctx.arc(n.sx, n.sy, r, 0, TAU); ctx.fill();
    }

    // sinais correndo pelas ligações
    for (const s of pulses) {
      const a = nodes[s.from], b = nodes[s.to], near = (a.d + b.d) / 2, x = a.sx + (b.sx - a.sx) * s.t, y = a.sy + (b.sy - a.sy) * s.t;
      const back = Math.max(0, s.t - 0.45), c = s.spark ? col.spark : col.hot;
      ctx.globalAlpha = 0.25 + near * 0.7; ctx.strokeStyle = `rgb(${c})`; ctx.lineWidth = 0.8 + near * 1.3;
      ctx.beginPath(); ctx.moveTo(a.sx + (b.sx - a.sx) * back, a.sy + (b.sy - a.sy) * back); ctx.lineTo(x, y); ctx.stroke();
      dot(s.spark ? art.spark : art.warm, x, y, 4 + near * 6, 0.3 + near * 0.7);
    }
    for (const s of cord) {
      for (let k = 0; k < 7; k++) {
        const t = s.t - k * 0.014;
        if (t > 0) { wires[s.i].at(tip, t, p, pose); dot(art.warm, p.x, p.y, 10 - k, 1 - k * 0.13); }
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const gone = now - last;
    if (gone < gap - 4) return;
    last = now;
    step(Math.max(0, Math.min(0.05, gone / 1000)));
    draw();
    // Computador lento: baixa a resolução do desenho para não travar a digitação.
    slow = gone > gap + 30 && gone < 500 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 45 && ratio > 0.75) { ratio = Math.max(0.75, ratio * 0.7); slow = 0; measure(); }
  }
  function run() {
    cancelAnimationFrame(raf); raf = 0;
    if (!W || document.hidden) return;
    draw(); last = performance.now(); raf = requestAnimationFrame(frame);
  }
  const wake = (n) => { if (!raf) return; excite = Math.min(1, excite + 0.12 * n); for (let i = 0; i < n; i++) fire(Math.random() * nodes.length | 0, 1); };

  ratio = Math.min(devicePixelRatio || 1, 1.5);
  paint();
  for (let i = 0; i < 40; i++) nodes[Math.random() * nodes.length | 0].e = 0.8;
  // Também avisa quando a página de entrada some (a pessoa entrou) ou volta.
  const sizes = new ResizeObserver(() => { measure(); run(); });
  sizes.observe(home); sizes.observe(spot);
  new MutationObserver(() => { paint(); if (!raf) run(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', run);
  home.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || !W) return; // o mouse pode mexer antes de a página ser medida
    const h = home.getBoundingClientRect();
    mouse.x = e.clientX - h.left; mouse.y = e.clientY - h.top;
    look.tx = Math.max(-1, Math.min(1, (mouse.x - cx) / (W / 2))); look.ty = Math.max(-1, Math.min(1, (mouse.y - cy) / (H / 2)));
  });
  home.addEventListener('pointerleave', () => { mouse.x = mouse.y = -1e4; look.tx = look.ty = 0; });
  spot.addEventListener('pointerdown', () => { if (raf) { excite = 1; idea(false); idea(true); } });
  return { wake, idea: (spark) => { if (raf) idea(spark); }, reroute: () => { measure(); if (!raf) run(); } };
}

/* ---------- página de entrada ---------- */
export function initNeural() {
  const home = document.getElementById('home'), spot = document.getElementById('brainSpot'), form = document.getElementById('login');
  const cards = [...home.querySelectorAll('.hpro li')], small = innerWidth < 900;
  // Com os cartões em duas colunas logo abaixo do cérebro, a medula desce entre elas e se liga a cada cartão.
  const two = () => {
    const b = cards.map((c) => c.getBoundingClientRect());
    return b.length === 4 && b[1].left > b[0].right && Math.abs(b[0].top - spot.getBoundingClientRect().bottom) < 60;
  };
  const route = (g) => {
    if (!two()) return [];
    const boxes = cards.map((c) => c.getBoundingClientRect()), top = boxes[0].top - g.top, trunk = (boxes[0].right + boxes[1].left) / 2 - g.left;
    return boxes.map((b, i) => {
      const end = { x: (i % 2 ? b.left : b.right) - g.left, y: b.top - g.top + b.height / 2 };
      return { el: cards[i], at: (tip, t, o, time) => cordAt(tip, end, trunk, top, t, o, time) };
    });
  };
  const b = brain({ host: home, canvas: document.getElementById('neural'), spot, count: small ? 480 : 820, dusts: small ? 22 : 46, shift: () => (two() ? 0.2 : 0), route }); // o desvio deixa o tronco perto do vão entre os cartões
  if (!b) return;
  const btn = document.getElementById('moveBtn');
  const label = () => { btn.hidden = !less.matches; btn.textContent = full ? 'Reduzir movimento' : 'Ligar movimento completo'; };
  btn.addEventListener('click', () => setMove(!full));
  onMove.push(label); label();
  form.addEventListener('input', () => b.wake(3));
  form.addEventListener('submit', () => { b.wake(8); b.idea(false); b.idea(false); b.idea(true); });
}

// Caminho do tronco do cérebro até um cartão: desce pela medula e vira para o lado.
function cordAt(tip, end, trunk, top, t, o, time) {
  const turn = 0.72, y0 = end.y - Math.min(34, (end.y - tip.sy) * 0.4);
  if (t < turn) {
    const y = tip.sy + (y0 - tip.sy) * t / turn, q = Math.min(1, Math.max(0, (y - tip.sy) / Math.max(1, top - 4 - tip.sy)));
    o.x = tip.sx + (trunk - tip.sx) * q * q * (3 - 2 * q); o.y = y; // já está no vão quando chega à altura dos cartões
  } else {
    const q = (t - turn) / (1 - turn), r = 1 - q;
    o.x = r * r * trunk + 2 * r * q * trunk + q * q * end.x; o.y = r * r * y0 + 2 * r * q * end.y + q * q * end.y;
  }
  o.x += Math.sin(t * 9 - time * 1.4) * 3 * Math.sin(Math.PI * t);
}

/* ---------- painel dos agentes ---------- */
// busy(id): o agente está trabalhando agora? A linha dele fica mais forte e recebe mais sinais.
export function initAgentBrain(busy) {
  const host = document.getElementById('hive'), roster = document.getElementById('roster');
  const route = (g) => {
    const cards = [...roster.querySelectorAll('.ag')].map((el) => {
      const b = el.getBoundingClientRect();
      return { el, l: b.left - g.left, r: b.right - g.left, t: b.top - g.top, h: b.height };
    });
    if (!cards.length) return [];
    const row = cards.filter((c) => Math.abs(c.t - cards[0].t) < 4), many = row.length > 1;
    const half = many ? (row[1].l - row[0].r) / 2 : 9, rows = [...new Set(cards.map((c) => Math.round(c.t)))];
    return cards.map((c, i) => {
      const work = busy(c.el.dataset.id);
      // Primeira fileira: a linha chega por cima. As outras descem pelo vão do lado do centro e entram pela lateral.
      if (row.includes(c)) return { el: c.el, busy: work, plug: true, at: wire((c.l + c.r) / 2, c.t, c.t) };
      const right = many ? (c.l + c.r) / 2 < g.cx - 4 : i % 2 === 0, side = right ? c.r : c.l;
      // Quanto mais embaixo o cartão, mais longe da lateral desce a linha, para uma não cobrir a outra.
      const lane = side + (right ? 1 : -1) * half * (many ? 0.7 : 1.6) * rows.indexOf(Math.round(c.t)) / (rows.length - 1);
      return { el: c.el, busy: work, plug: true, at: wire(lane, row[0].t, c.t + c.h / 2, side) };
    });
  };
  const b = brain({ host, canvas: document.getElementById('agentNeural'), spot: document.getElementById('agentBrain'), count: 280, dusts: 0, gap: 33, shift: () => 0.2, route });
  // A lista é refeita quando um agente muda de estado ou o acesso muda.
  if (b) new MutationObserver(b.reroute).observe(roster, { childList: true });
}

// Curva do tronco até (x, top); se houver lateral, desce reto pelo vão e vira para ela na altura y.
function wire(x, top, y, side) {
  const turn = Math.min(12, y - top);
  return (tip, t, o) => {
    const a = Math.hypot(x - tip.sx, top - tip.sy), down = y - turn - top, all = side === undefined ? a : a + down + turn;
    let d = t * all;
    if (d <= a) {
      const q = d / a, r = 1 - q, my = (tip.sy + top) / 2;
      o.x = (r * r * r + 3 * r * r * q) * tip.sx + (3 * r * q * q + q * q * q) * x;
      o.y = r * r * r * tip.sy + 3 * r * q * my + q * q * q * top;
    } else if ((d -= a) < down) { o.x = x; o.y = top + d; } else {
      const q = Math.min(1, (d - down) / turn), r = 1 - q;
      o.x = (1 - q * q) * x + q * q * side; o.y = r * r * (y - turn) + (1 - r * r) * y;
    }
  };
}
