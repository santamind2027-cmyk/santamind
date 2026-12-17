// Aba Drive: navegação e busca no Google Drive do hotel, sem IA.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FOLDER = 'application/vnd.google-apps.folder';
const KIND = {
  [FOLDER]: ['Pasta', '📁'],
  'application/vnd.google-apps.document': ['Documento', '📄'],
  'application/vnd.google-apps.spreadsheet': ['Planilha', '📊'],
  'application/vnd.google-apps.presentation': ['Apresentação', '📽️'],
  'application/pdf': ['PDF', '📕'],
};
const kind = (m) => KIND[m] || (m?.startsWith('image/') ? ['Imagem', '🖼️'] : ['Arquivo', '📎']);
const when = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '');

let ready = false, cur = '', next = null, items = [], busy = false, admin = false, curPath = [];

function draw(append = false) {
  const rows = items.map((f) => {
    const [label, icon] = kind(f.mimeType);
    const isDir = f.mimeType === FOLDER;
    const name = isDir
      ? `<button type="button" class="dname" data-folder="${esc(f.id)}">${esc(f.name)}</button>`
      : `<a class="dname" href="${esc(f.webViewLink)}" target="_blank" rel="noopener">${esc(f.name)}</a>`;
    return `<li><span class="dicon" aria-hidden="true">${icon}</span>${name}<span class="dmeta">${label}${f.modifiedTime ? ` · ${when(f.modifiedTime)}` : ''}</span></li>`;
  }).join('');
  $('dlist').innerHTML = rows;
  $('dmsg').textContent = items.length ? '' : 'Nenhum arquivo aqui.';
  $('dmore').hidden = !next;
}

async function load(folder = '', append = false) {
  if (busy) return; busy = true;
  $('dmsg').textContent = 'Carregando…';
  try {
    const r = await api.driveCall('browse', { folder, page: append ? next : '' });
    cur = folder; next = r.next;
    const top = r.path[0]?.id;
    curPath = r.path;
    // Administrador pode fixar a pasta aberta como a única que o hub usa (só aparece quando o hub ainda vê o Drive inteiro).
    $('dpin').hidden = !admin || !(r.roots || []).length || r.path.length < 2;
    $('droots').innerHTML = (r.roots || []).map((x) => `<button type="button" class="btn mini${x.id === top ? ' pri' : ''}" data-folder="${esc(x.id)}">${esc(x.name)}</button>`).join('');
    items = append ? items.concat(r.items) : r.items;
    $('dpath').innerHTML = r.path.map((p, i) => i === r.path.length - 1
      ? `<span aria-current="page">${esc(p.name)}</span>`
      : `<button type="button" data-folder="${esc(p.id)}">${esc(p.name)}</button><span aria-hidden="true">›</span>`).join('');
    $('dclear').hidden = true;
    draw();
  } catch (e) {
    items = []; $('dlist').innerHTML = ''; $('dmsg').textContent = e.message; $('dmore').hidden = true;
  } finally { busy = false; }
}

async function find(text) {
  if (!text.trim()) return load(cur);
  if (busy) return; busy = true;
  $('dmsg').textContent = 'Buscando…';
  try {
    const r = await api.driveCall('search', { q: text });
    items = r.items; next = null;
    $('dpath').innerHTML = `<span>Resultados para “${esc(text)}”</span>`;
    $('dclear').hidden = false;
    draw();
    if (!items.length) $('dmsg').textContent = 'Nada encontrado.';
  } catch (e) { $('dmsg').textContent = e.message; }
  finally { busy = false; }
}

export function openDrive(isAdmin = false) {
  admin = isAdmin;
  if (!ready) {
    ready = true;
    const go = (e) => { const b = e.target.closest('[data-folder]'); if (b) load(b.dataset.folder); };
    $('dlist').addEventListener('click', go);
    $('dpath').addEventListener('click', go);
    $('droots').addEventListener('click', go);
    $('dsearch').addEventListener('submit', (e) => { e.preventDefault(); find($('dq').value); });
    $('dclear').addEventListener('click', () => { $('dq').value = ''; load(cur); });
    $('dmore').addEventListener('click', () => load(cur, true));
    $('dpinbtn').addEventListener('click', async (e) => {
      const f = curPath[curPath.length - 1];
      if (!f || !confirm(`Usar só a pasta "${f.name}" no hub? A equipe e o agente Docs vão ver apenas ela e as subpastas.`)) return;
      e.currentTarget.disabled = true;
      try { const r = await api.adminCall('google.folder', { folder: f.id }); cur = ''; await load(''); $('dmsg').textContent = `Pronto: o hub agora usa só a pasta "${r.name}".`; }
      catch (err) { $('dmsg').textContent = err.message; }
      finally { e.currentTarget.disabled = false; }
    });
  }
  load(cur);
}
