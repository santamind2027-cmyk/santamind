// Aba Contratos: contrato de grupo em papel timbrado, preenchido por formulário (sem IA, não gasta crédito).
// As cláusulas seguem o modelo do hotel; só os dados do grupo mudam. O contrato sai em uma janela pronta para imprimir ou salvar em PDF.
import * as api from './api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (v) => { const s = String(v ?? '').trim().replace(/[R$\s]/g, ''); if (!s) return 0; return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s) || 0; };
const dbr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS = ['DOMINGO', 'SEGUNDA-FEIRA', 'TERÇA-FEIRA', 'QUARTA-FEIRA', 'QUINTA-FEIRA', 'SEXTA-FEIRA', 'SÁBADO'];
const extenso = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const addMonths = (iso, k) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + k, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10); };
const weekday = (iso) => DIAS[new Date(iso + 'T12:00:00Z').getUTCDay()];

const INCLUI = 'Pensão Completa (Três Refeições diárias + Lanche), Recreação, Campo de Futebol, Quadra Poliesportiva, Salão de Jogos, Piscina, Sauna, Cachoeira, Caminhada.';
const ROOMS = [['DUPLO STANDART', ''], ['DUPLO SUÍTE MATA', ''], ['DUPLO SUÍTE COM AR', '']];

let types = ROOMS.map(([t]) => t), ready = false, hotel = {}, isAdmin = false, editingId = null, rooms = [];
const msg = (t) => { $('ktmsg').textContent = t || ''; };

/* ---------- formulário ---------- */
const F = ['ktipo', 'knome', 'kend', 'kcep', 'kdoc', 'kfone', 'kcel', 'kmail', 'kresp', 'kin', 'kout', 'khin', 'khout', 'kadultos', 'kcriancas', 'khospedes',
  'kreserva', 'kpor', 'kinclui', 'kextraA', 'kextraC', 'ksinal', 'ksinalAte', 'kforma', 'kparcelas', 'kprimeira', 'kprazo', 'kdata'];

function drawRooms() {
  $('krooms').innerHTML = rooms.map((r, i) => `<div class="krow" data-i="${i}">
    <label>Tipo de apartamento<input data-k="tipo" list="ktypes" value="${esc(r.tipo)}"></label>
    <label>Quantidade<input data-k="qtd" inputmode="numeric" value="${esc(r.qtd)}"></label>
    <label>Valor combinado (por apto)<input data-k="preco" inputmode="decimal" value="${esc(r.preco)}" placeholder="0,00"></label>
    <span class="ksub">${brl(num(r.qtd) * num(r.preco))}</span>
    <button type="button" class="btn mini" data-del="${i}" aria-label="Remover ${esc(r.tipo || 'apartamento')}">✕</button></div>`).join('');
  calc();
}

function totals() {
  const lines = rooms.filter((r) => num(r.qtd) > 0);
  const total = lines.reduce((s, r) => s + num(r.qtd) * num(r.preco), 0);
  const aptos = lines.reduce((s, r) => s + num(r.qtd), 0);
  const n = Math.max(1, Math.round(num($('kparcelas').value)) || 1);
  // Parcelas iguais arredondadas para baixo; a última acerta os centavos.
  const parcela = Math.floor((total / n) * 100) / 100;
  return { lines, total, aptos, n, parcela, ultima: Math.round((total - parcela * (n - 1)) * 100) / 100 };
}

function calc() {
  const t = totals();
  const parc = $('kforma').value === 'parcelado';
  $('kparcBox').hidden = !parc;
  $('ktotal').innerHTML = `<b>${t.aptos}</b> apartamentos · Total <b>${brl(t.total)}</b>${parc ? ` · ${t.n} x ${brl(t.parcela)}` : ''}`;
}

function collect() {
  const v = Object.fromEntries(F.map((k) => [k, $(k).value.trim()]));
  return { ...v, rooms: rooms.map((r) => ({ ...r })) };
}
function fill(d) {
  F.forEach((k) => { if (d[k] != null) $(k).value = d[k]; });
  rooms = (d.rooms?.length ? d.rooms : types.map((tipo) => ({ tipo, qtd: '', preco: '' }))).map((r) => ({ ...r }));
  drawRooms();
}
function blank() {
  editingId = null;
  $('kform').reset();
  const t = today();
  fill({ ktipo: 'GRUPO', khin: '16h', khout: '14h', kcriancas: 'EM ABERTO', khospedes: 'EM ABERTO', kreserva: t, kpor: '', kinclui: INCLUI,
    kextraA: '', kextraC: '', ksinal: '500,00', ksinalAte: '', kforma: 'parcelado', kparcelas: '1', kprimeira: '', kprazo: '', kdata: t });
  $('ksaved').textContent = '';
}

/* ---------- documento ---------- */
function letterhead() {
  const h = hotel;
  return `<div class="lh">${h.logo ? `<img src="${esc(h.logo)}" alt="">` : ''}<div><b>${esc(h.fantasia || 'HOTEL FAZENDA SANTA BÁRBARA')}</b>
    <span>${esc(h.razao || '')}${h.cnpj ? ` · CNPJ ${esc(h.cnpj)}` : ''}</span><span>${esc(h.endereco || '')}</span>${h.contato ? `<span>${esc(h.contato)}</span>` : ''}</div></div>`;
}

function contractHTML(d) {
  const t = totals(), h = hotel, B = (s) => `<b>${esc(s)}</b>`;
  const sinal = brl(num(d.ksinal)).replace('R$ ', 'R$');
  const per = d.kin && d.kout ? `${weekday(d.kin)} À ${weekday(d.kout)}` : '';
  const parcelado = d.kforma === 'parcelado';
  const parcelas = parcelado && d.kprimeira ? Array.from({ length: t.n }, (_, i) => `${i + 1}ª PARCELA até ${dbr(addMonths(d.kprimeira, i))}${t.ultima !== t.parcela ? ` · ${brl(i === t.n - 1 ? t.ultima : t.parcela)}` : ''}`) : [];
  const priceCells = [...t.lines.map((r) => [r.tipo, brl(num(r.preco))]), ...(num(d.kextraA) ? [['ADULTO EXTRA (A PARTIR DA 3ª PESSOA)', brl(num(d.kextraA))]] : []), ...(num(d.kextraC) ? [['CRIANÇA EXTRA (C+)', brl(num(d.kextraC))]] : [])];
  const rowsOf = (arr, k) => Array.from({ length: Math.ceil(arr.length / k) }, (_, i) => arr.slice(i * k, i * k + k));
  const nome = d.knome || '________________', doc = d.kdoc || '________________';
  return `
  <h1>SOLICITAÇÃO DE RESERVA PARA EXCURSÃO ESCOLAR/GRUPOS</h1>
  <h2>DADOS DO CLIENTE</h2>
  <p class="c">( ${d.ktipo === 'ESCOLA' ? 'X' : '&nbsp;&nbsp;'} ) ESCOLA &nbsp;&nbsp;&nbsp;&nbsp; ( ${d.ktipo === 'GRUPO' ? 'X' : '&nbsp;&nbsp;'} ) GRUPO</p>
  <dl>
    <dt>NOME:</dt><dd>${esc(d.knome)}</dd><dt>ENDEREÇO:</dt><dd>${esc(d.kend)}</dd><dt>CEP:</dt><dd>${esc(d.kcep)}</dd>
    <dt>CNPJ/CPF:</dt><dd>${esc(d.kdoc)}</dd><dt>FONES:</dt><dd>${esc(d.kfone)}</dd><dt>CEL.:</dt><dd>${esc(d.kcel)}</dd>
    <dt>E-MAIL:</dt><dd>${esc(d.kmail)}</dd><dt>RESPONSÁVEL:</dt><dd>${esc(d.kresp)}</dd>
  </dl>
  <h2>PERÍODO DA RESERVA</h2>
  <dl>
    <dt>DATA DA EXCURSÃO:</dt><dd>${dbr(d.kin)} a ${dbr(d.kout)}</dd><dt>PERÍODO:</dt><dd>${per}</dd>
    <dt>HORÁRIO DE CHEGADA:</dt><dd>${esc(d.khin)} &nbsp; <b>HORÁRIO DE SAÍDA:</b> ${esc(d.khout)}</dd>
    <dt>APARTAMENTOS:</dt><dd>${t.lines.map((r) => `${esc(r.tipo)} ${String(num(r.qtd)).padStart(2, '0')}`).join(' · ')}</dd>
    <dt>TOTAL DE APARTAMENTOS:</dt><dd>${t.aptos}</dd><dt>QUANTIDADE DE ADULTOS:</dt><dd>${esc(d.kadultos)}</dd>
    <dt>QUANTIDADE DE CRIANÇAS:</dt><dd>${esc(d.kcriancas)}</dd><dt>TOTAL DE HÓSPEDES:</dt><dd>${esc(d.khospedes)}</dd>
  </dl>
  <h2>FORMA DE PAGAMENTO</h2>
  <p><b>RESERVA EFETUADA EM:</b> ${dbr(d.kreserva)} &nbsp; <b>POR:</b> ${esc(d.kpor)}</p>
  <p><b>ESTÁ INCLUINDO:</b> ${esc(d.kinclui)}</p>
  <h2>PREÇO COMBINADO</h2>
  <table class="grid">${rowsOf(priceCells, 3).map((r) => `<tr>${r.map(([a, b]) => `<td><b>${esc(a)}</b><br><span class="v">${b}</span></td>`).join('')}${'<td></td>'.repeat(3 - r.length)}</tr>`).join('')}</table>
  <table class="sum">${t.lines.map((r) => `<tr><td>${String(num(r.qtd)).padStart(2, '0')} ${esc(r.tipo)}</td><td>${brl(num(r.qtd) * num(r.preco))}</td></tr>`).join('')}<tr class="tot"><td>TOTAL</td><td>${brl(t.total)}</td></tr></table>
  ${d.ksinalAte ? `<p class="v"><b>Pagamento do sinal (${sinal}) até ${dbr(d.ksinalAte)}</b></p>` : ''}
  <p><b>À VISTA</b> ( ${parcelado ? '&nbsp;&nbsp;' : 'X'} ) &nbsp; <b>PARCELADO</b> ( ${parcelado ? 'X' : '&nbsp;&nbsp;'} ) ${parcelado ? `<span class="v">${t.n} x ${brl(t.parcela)}</span>` : ''}</p>
  ${parcelas.length ? `<ul class="parc">${parcelas.map((p) => `<li>${p}</li>`).join('')}</ul>` : ''}
  ${d.kprazo ? `<p>PRAZO PARA PAGAMENTO TOTAL ATÉ: ${dbr(d.kprazo)}</p>` : ''}
  <h2>DADOS PARA PAGAMENTO</h2>
  <p class="c"><b>${esc(h.pix || '')}</b><br><b>${esc(h.favorecido || '')}</b><br><b>${esc(h.banco || '')}</b></p>

  <h1 class="brk">CONTRATO DE ACORDO DE SOLICITAÇÃO DE RESERVA PARA GRUPO</h1>
  <p class="j">Por este instrumento particular de contrato de reserva para excursão escolar/grupos, e na melhor forma de direito, de um lado, como CONTRATANTE: ${B(nome)}, inscrito no CNPJ/CPF sob o número ${B(doc)}, ${d.kend ? `com endereço à ${B(d.kend)}, ` : ''}responsável pelo grupo/escola, e, de outro lado, como CONTRATADOS, ${B(h.razao || '')}, nome fantasia ${B(h.fantasia || '')}, sociedade empresária limitada, inscrita no CNPJ sob nº ${esc(h.cnpj || '')}, com sede à ${esc(h.endereco || '')}, representada por seu sócio administrador ${esc(h.representante || '')}, têm entre si, justo e contratado, o que mutuamente aceitam e outorgam, mediante as cláusulas e condições:</p>
  <p class="j"><b>OBJETO DO CONTRATO:</b> O presente contrato tem por objeto a formalização da estadia de hóspedes advindos de escolas ou grupos nas dependências do hotel pelo prazo a ser estabelecido na presente minuta.</p>
  <p class="j"><b>CLÁUSULA PRIMEIRA:</b> Será considerado GRUPO, quando tiver 20 pessoas PAGANTES ADULTAS, no mínimo.</p>
  <p class="j"><b>CLÁUSULA SEGUNDA:</b> Fica estabelecido estritamente a responsabilidade jurídica entre o Hotel Fazenda Santa Bárbara e o(a) representante legal do GRUPO, Sr.(a) ${B(d.kresp || nome)}, que abaixo subscreve.</p>
  <p class="j"><b>CLÁUSULA TERCEIRA:</b> Para bloqueio da data e dos apartamentos, é exigido um depósito de ${sinal}. Esse valor será abatido do valor total do grupo. Porém, em caso de cancelamento, esse depósito será considerado taxa de cancelamento e não será devolvido, independentemente de qualquer outra requisição.</p>
  <p class="j"><b>CLÁUSULA QUARTA – DAS CORTESIAS:</b></p>
  <ol class="al"><li>Será dada a cortesia do guia. Caso o motorista fique hospedado, será abatido da cota da cortesia do organizador.</li><li>A cada 20 pessoas adultas pagantes será dado uma cortesia;</li><li>A cada 10 crianças pagantes será dada uma cortesia de criança;</li><li>As cortesias serão calculadas no valor da terceira pessoa (pessoa adicional no quarto). Caso em nenhum quarto haja pessoas adicionais (grupo de casais), a cortesia será sobre o valor da metade do preço do menor valor de casal.</li></ol>
  <p class="j"><b>CLÁUSULA QUINTA:</b> O grupo deverá cumprir a seguinte forma de pagamento:</p>
  <ol class="al"><li>Se a data do check-in for posterior a 6 meses, a partir da data de depósito do sinal de ${sinal}:<br>I - Pagamento de, pelo menos, 10% do valor do grupo até 30 dias após o sinal;<br>II - Pagamento de 90%, quitado mensalmente em parcelas iguais até o dia anterior do check-in;</li>
  <li>Se o check-in for antes de 6 meses, a partir da data de depósito do sinal de ${sinal}:<br>I - Pagamento de, pelo menos, 30% do valor do grupo até 30 dias após o sinal;<br>II - Pagamento de 50%, quitado mensalmente em parcelas iguais até 60 dias antes do check-in;<br>III - Pagamento do saldo, quitado mensalmente em parcelas iguais até o dia anterior do check-in.</li>
  <li>Se o check-in for antes de 30 dias, a partir da data de depósito do sinal de ${sinal}:<br>IV - O pagamento integral deve ser realizado em até 7 dias antes do check-in.</li></ol>
  <p class="j"><b>CLÁUSULA SEXTA:</b> Para eventos que exijam exclusividade do Hotel Fazenda Santa Bárbara:</p>
  <ol class="al"><li>Será cotado um valor mínimo baseado em 144 pessoas. Esse valor estará presente na proposta enviada e aprovada. Caso compareçam mais pessoas, será cobrado o valor proporcional estabelecido na proposta de acordo com a quantidade de pessoas presentes no evento;</li><li>O organizador deverá quitar toda hospedagem antes do check-in.</li></ol>
  <p class="j"><b>CLÁUSULA SÉTIMA – DA POLÍTICA DE CANCELAMENTO:</b></p>
  <ol class="al"><li>Para cancelamento até 60 dias do check-in será cobrado apenas o sinal de ${sinal} como taxa de cancelamento;</li><li>Para cancelamento com prazo inferior a 60 dias do check-in será cobrada uma taxa de 20% do valor total do grupo. Esse valor será baseado no total entre o preço de casal vezes a quantidade de apartamentos reservados;</li><li>Cancelamento com prazo inferior a 7 dias (check-in) será considerado NO-SHOW e não haverá ressarcimento do valor pago. O cliente pagará o valor total devido;</li><li>Caso o organizador não cumpra a política de pagamento, o Hotel Fazenda Santa Bárbara reserva o direito de cancelar o grupo a qualquer momento, sem a necessidade de comunicação ou aceite pela outra parte, inclusive, aplicando a taxa de cancelamento de ${sinal}. Qualquer situação diferente é mera tolerância.</li></ol>
  <p class="j"><b>CLÁUSULA OITAVA – DAS DISPOSIÇÕES GERAIS:</b></p>
  <ol class="al"><li>Caso no dia do check-in algum quarto não compareça, será considerado NO-SHOW (não haverá devolução);</li><li>Caso acresça a quantidade de pessoas, aumentará seu preço no check-in;</li><li>É considerada crianças aqueles elencados o art. 2º do ECA; e adolescentes entre 12 e 18 anos de idade;</li><li>São consideradas crianças pagantes todas aquelas entre 05 e 12 anos com base na data do check-in;</li><li>No caso de cancelamento, a comunicação deverá ser formalizada por e-mail com o pedido de estorno junto dos dados bancários. Os valores recebidos pelo Hotel serão devolvidos no prazo de 120 dias a partir da solicitação do cancelamento.</li><li>O Hotel Fazenda Santa Bárbara se responsabiliza apenas pelos valores comprovadamente recebidos do responsável legal do GRUPO;</li><li>O Hotel Fazenda Santa Bárbara se exime de qualquer responsabilidade jurídica, criminal, cível e trabalhista na relação entre terceiros e o responsável legal do GRUPO;</li></ol>
  <p class="j"><b>CLÁUSULA NONA:</b> Fica autorizado pelo(s) CONTRATANTE(S) a transferência e permanência dos arquivos/documentos pessoais, eventualmente em nuvem de dados. Igualmente, cientifica-se o(s) CONTRATANTE(S) sob a ciência de cópias eletrônicas de documentos exclusivamente para o fim do(s) CONTRATADO(S) exercerem a atividade para o qual coloca(m) o seu mister (prestação de serviços), sendo os dados tratados com base nas normas legais, limitando-se ao uso de dados essenciais para alcançar a finalidade inicial.</p>
  <p class="j"><b>CLÁUSULA DÉCIMA:</b> Elegem o foro da Comarca de ${esc(h.foro || 'Miguel Pereira')}, para dirimir possíveis dúvidas oriundas do presente documento, renunciando, expressamente, a qualquer outro por mais privilegiado que seja.</p>
  <p class="j">E, por estarem justos e mansamente contratados, assinam o presente instrumento em 2 (duas) vias de igual teor e forma, para um só efeito, na presença das testemunhas arroladas.</p>
  <div class="sign">
    <p class="c">${esc(h.cidade || 'Miguel Pereira')}, ${extenso(d.kdata || today())}.</p>
    <div><span></span><b>${esc(nome)}</b><small>CNPJ/CPF: ${esc(doc)}</small></div>
    <div><span></span><b>${esc(h.fantasia || 'HOTEL FAZENDA SANTA BÁRBARA')}</b><small>CNPJ: ${esc(h.cnpj || '')}</small></div>
    <div class="tw"><div><span></span><small>Testemunha 1 · CPF:</small></div><div><span></span><small>Testemunha 2 · CPF:</small></div></div>
  </div>`;
}

const PRINT_CSS = `@page{size:A4;margin:14mm 16mm}
body{font:11pt/1.45 Arial,Helvetica,sans-serif;color:#111;margin:0}
.page{width:100%;border-collapse:collapse}.page>thead td,.page>tfoot td{padding:0}
.lh{display:flex;align-items:center;gap:14px;border-bottom:2px solid #00142F;padding-bottom:8px;margin-bottom:14px}
.lh img{height:72px;width:auto}.lh b{display:block;font-size:13pt;color:#00142F;letter-spacing:.02em}.lh span{display:block;font-size:8.5pt;color:#444}
.ft{border-top:1px solid #bbb;margin-top:10px;padding-top:4px;font-size:8pt;color:#666;text-align:center}
h1{font-size:12pt;text-align:center;text-decoration:underline;margin:4px 0 12px}h1.brk{break-before:page}
h2{font-size:10.5pt;text-align:center;text-decoration:underline;margin:14px 0 8px}
p{margin:0 0 8px}.c{text-align:center}.j{text-align:justify}.v{color:#b00000}
dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 8px;margin:0 0 6px}dt{font-weight:700}dd{margin:0}
table.grid{width:100%;border-collapse:collapse;margin:6px 0 10px}table.grid td{border:1px solid #111;padding:8px;width:33%;vertical-align:top;font-size:10pt}
table.sum{border-collapse:collapse;margin:0 0 10px}table.sum td{padding:2px 16px 2px 0;font-weight:700;font-size:10pt}table.sum .tot td{border-top:1px solid #111;padding-top:4px}
ul.parc{columns:2;margin:0 0 8px;padding-left:18px;font-size:10pt}
ol.al{list-style:lower-alpha;margin:0 0 10px 28px;padding:0;text-align:justify}ol.al li{margin-bottom:6px}
.sign{break-inside:avoid;margin-top:24px}.sign>div{width:70%;margin:44px auto 0;text-align:center}.sign span{display:block;border-top:1px solid #111;margin-bottom:4px}.sign b,.sign small{display:block}
.canc{border:3px solid #b00000;color:#b00000;font:700 16pt Arial;text-align:center;padding:6px;margin:0 0 12px}
.sign .tw{display:flex;gap:24px;width:100%}.sign .tw>div{flex:1;margin-top:40px;text-align:center}`;

// Tipos novos digitados no contrato ficam salvos para os próximos (só o nome; o valor é combinado em cada grupo).
async function rememberTypes() {
  const novos = [...new Set(rooms.map((r) => r.tipo.trim().toUpperCase()).filter((t) => t && !types.includes(t)))];
  if (!novos.length) return;
  try { await api.addRoomTypes(novos); types = types.concat(novos); drawTypes(); } catch { /* sem permissão ou fora do ar: segue sem salvar o tipo */ }
}
function drawTypes() { $('ktypes').innerHTML = types.map((t) => `<option value="${esc(t)}">`).join(''); }

function openDoc(cancelado = false) {
  const d = collect();
  rememberTypes();
  if (!d.knome) { msg('Preencha pelo menos o nome do cliente.'); $('knome').focus(); return; }
  const w = window.open('', '_blank');
  if (!w) { msg('O navegador bloqueou a janela. Libere pop-ups para o hub e tente de novo.'); return; }
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Contrato ${esc(d.knome)}</title><style>${PRINT_CSS}</style></head><body>
    <table class="page"><thead><tr><td>${letterhead()}</td></tr></thead><tfoot><tr><td><div class="ft">${esc(hotel.fantasia || '')}${hotel.cnpj ? ` · CNPJ ${esc(hotel.cnpj)}` : ''}</div></td></tr></tfoot>
    <tbody><tr><td>${cancelado ? '<p class="canc">CONTRATO CANCELADO</p>' : ''}${contractHTML(d)}</td></tr></tbody></table>
    <script>addEventListener('load',()=>setTimeout(()=>print(),300))<\/script></body></html>`);
  w.document.close();
}

/* ---------- salvar e listar ---------- */
async function save() {
  const d = collect();
  rememberTypes();
  if (!d.knome) { msg('Preencha pelo menos o nome do cliente.'); return; }
  const t = totals();
  try {
    const r = await api.saveContract(editingId, { client: d.knome, checkin: d.kin || null, total: t.total, data: d });
    editingId = r.id; $('ksaved').textContent = 'Salvo.'; msg('');
    list();
  } catch (e) { msg(e.message); }
}
/* ---------- gestão de contratos ---------- */
let all = [];
const STEPS = [['rascunho', 'Rascunho'], ['enviado', 'Enviado'], ['assinado', 'Assinado']];
const fold = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
async function list() {
  $('klmsg').textContent = 'Carregando contratos…';
  try { all = await api.listContracts(); $('klmsg').textContent = ''; drawList(); }
  catch (e) { $('klmsg').textContent = e.message; }
}
function drawList() {
  const q = fold($('kq').value.trim()), stf = $('kst').value;
  const rows = all.filter((r) => (!stf || (stf === 'abertos' ? r.status !== 'cancelado' : r.status === stf)) && (!q || fold([r.client, r.data?.kdoc, r.data?.kresp, r.data?.kmail].join(' ')).includes(q)));
  const aptos = (r) => (r.data?.rooms || []).reduce((n, x) => n + num(x.qtd), 0);
  $('klist').innerHTML = rows.length ? rows.map((r) => {
    const canc = r.status === 'cancelado';
    return `<tr class="${canc ? 'kcanc' : ''}" data-id="${r.id}">
      <td><b>${esc(r.client)}</b>${r.data?.kresp ? `<br><small>${esc(r.data.kresp)}</small>` : ''}</td>
      <td>${r.data?.kin ? `${dbr(r.data.kin)} a ${dbr(r.data.kout)}` : '—'}</td>
      <td>${aptos(r) || '—'}</td>
      <td>${r.total != null ? brl(r.total) : '—'}</td>
      <td>${canc ? `<span class="kst off">Cancelado</span>${r.cancel_reason ? `<br><small>${esc(r.cancel_reason)}</small>` : ''}` : `<select class="kstsel kst-${r.status}" data-a="status" aria-label="Situação do contrato de ${esc(r.client)}">${STEPS.map(([v, t]) => `<option value="${v}"${v === r.status ? ' selected' : ''}>${t}</option>`).join('')}</select>`}</td>
      <td>${new Date(r.updated_at || r.created_at).toLocaleDateString('pt-BR')}</td>
      <td class="kacts"><button type="button" class="btn mini" data-a="edit">Editar</button><button type="button" class="btn mini" data-a="print">Imprimir</button><button type="button" class="btn mini" data-a="dup">Duplicar</button>${canc ? '<button type="button" class="btn mini" data-a="react">Reativar</button>' : '<button type="button" class="btn mini kdanger" data-a="cancel">Cancelar</button>'}</td></tr>`;
  }).join('') : `<tr><td colspan="7" class="help">${all.length ? 'Nenhum contrato encontrado com esse filtro.' : 'Nenhum contrato salvo ainda.'}</td></tr>`;
  $('ktabList').textContent = `Gerenciar contratos (${all.filter((r) => r.status !== 'cancelado').length})`;
}
async function listAction(a, r) {
  if (a === 'edit') { fill(r.data); editingId = r.id; $('ksaved').textContent = `Editando o contrato de ${r.client}${r.status === 'cancelado' ? ' (cancelado)' : ''}.`; location.hash = 'contratos'; return; }
  if (a === 'dup') { fill(r.data); editingId = null; $('ksaved').textContent = `Cópia do contrato de ${r.client}. Ajuste os dados e salve como um contrato novo.`; location.hash = 'contratos'; return; }
  if (a === 'print') { fill(r.data); editingId = r.id; openDoc(r.status === 'cancelado'); return; }
  if (a === 'cancel') {
    const why = prompt(`Cancelar o contrato de ${r.client}?\nEle continua na lista como cancelado e pode ser reativado.\n\nMotivo (opcional):`);
    if (why === null) return;
    try { await api.setContractStatus(r.id, 'cancelado', why.trim(), r.status); $('klmsg').textContent = `Contrato de ${r.client} cancelado.`; list(); } catch (e) { $('klmsg').textContent = e.message; }
    return;
  }
  if (a === 'react') {
    try { await api.setContractStatus(r.id, r.prev_status || 'rascunho'); $('klmsg').textContent = `Contrato de ${r.client} reativado.`; list(); } catch (e) { $('klmsg').textContent = e.message; }
  }
}

/* ---------- dados do hotel (papel timbrado) ---------- */
const H = [['hfantasia', 'fantasia'], ['hrazao', 'razao'], ['hcnpj', 'cnpj'], ['hend', 'endereco'], ['hcontato', 'contato'], ['hrep', 'representante'], ['hcidade', 'cidade'], ['hforo', 'foro'], ['hpix', 'pix'], ['hfav', 'favorecido'], ['hbanco', 'banco']];
function fillHotel() { H.forEach(([id, k]) => { $(id).value = hotel[k] || ''; }); $('hlogoPrev').innerHTML = hotel.logo ? `<img src="${esc(hotel.logo)}" alt="Logo do papel timbrado">` : '<span class="help">Sem logo ainda.</span>'; }

function wire() {
  $('kadd').addEventListener('click', () => { rooms.push({ tipo: '', qtd: '', preco: '' }); drawRooms(); });
  $('krooms').addEventListener('input', (e) => { const row = e.target.closest('.krow'); if (!row) return; rooms[row.dataset.i][e.target.dataset.k] = e.target.value; row.querySelector('.ksub').textContent = brl(num(rooms[row.dataset.i].qtd) * num(rooms[row.dataset.i].preco)); calc(); });
  $('krooms').addEventListener('click', (e) => { const i = e.target.dataset.del; if (i != null) { rooms.splice(Number(i), 1); drawRooms(); } });
  ['kforma', 'kparcelas'].forEach((id) => $(id).addEventListener('input', calc));
  // Prazo para pagamento total: 7 dias antes do check-in, como no modelo (dá para mudar).
  $('kin').addEventListener('change', () => { if (!$('kprazo').value && $('kin').value) { const t = new Date($('kin').value + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 7); $('kprazo').value = t.toISOString().slice(0, 10); } });
  $('kform').addEventListener('submit', (e) => { e.preventDefault(); openDoc(); });
  $('ksave').addEventListener('click', save);
  $('knew').addEventListener('click', () => { blank(); msg('Formulário limpo para um novo contrato.'); });
  $('klist').addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const r = all.find((x) => x.id === b.closest('tr').dataset.id); if (r) listAction(b.dataset.a, r);
  });
  $('klist').addEventListener('change', async (e) => {
    if (e.target.dataset.a !== 'status') return;
    const r = all.find((x) => x.id === e.target.closest('tr').dataset.id); if (!r) return;
    const v = e.target.value, label = STEPS.find(([k]) => k === v)?.[1];
    try { await api.setContractStatus(r.id, v); r.status = v; $('klmsg').textContent = `Contrato de ${r.client}: ${label}.`; e.target.className = `kstsel kst-${v}`; }
    catch (x) { $('klmsg').textContent = x.message; e.target.value = r.status; }
  });
  $('kfilter').addEventListener('submit', (e) => e.preventDefault());
  $('kq').addEventListener('input', drawList);
  $('kst').addEventListener('change', drawList);
  $('khotel').addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = { ...hotel }; H.forEach(([id, k]) => { next[k] = $(id).value.trim(); });
    try { await api.saveHotel(next); hotel = next; $('hmsg').textContent = 'Dados do hotel salvos.'; } catch (x) { $('hmsg').textContent = x.message; }
  });
  $('hlogo').addEventListener('change', () => {
    const f = $('hlogo').files[0]; if (!f) return;
    if (f.size > 400 * 1024) { $('hmsg').textContent = 'A imagem passa de 400 KB. Use uma versão menor do logo.'; return; }
    const rd = new FileReader();
    rd.onload = () => { hotel = { ...hotel, logo: rd.result }; fillHotel(); $('hmsg').textContent = 'Logo carregado. Clique em Salvar dados do hotel.'; };
    rd.readAsDataURL(f);
  });
  $('hlogoDel').addEventListener('click', () => { hotel = { ...hotel, logo: '' }; fillHotel(); $('hmsg').textContent = 'Logo removido. Clique em Salvar dados do hotel.'; });
}

export async function openContrato(admin, mode = 'form') {
  isAdmin = admin;
  $('kFormBox').hidden = mode !== 'form'; $('kListBox').hidden = mode !== 'list';
  $('ktabNew').classList.toggle('on', mode === 'form'); $('ktabList').classList.toggle('on', mode === 'list');
  document.querySelector('#contratoView .shead h2').textContent = mode === 'list' ? 'Gerenciar contratos' : 'Contrato de grupo';
  document.querySelector('#contratoView .shead p').textContent = mode === 'list'
    ? 'Todos os contratos de grupo salvos. Busque, edite, reimprima, duplique ou cancele. Um contrato cancelado continua na lista e pode ser reativado.'
    : 'Preencha os dados do grupo e gere o contrato no papel timbrado do hotel, pronto para imprimir ou salvar em PDF. As cláusulas seguem o modelo do hotel. Esta tela não usa IA.';
  if (!ready) {
    ready = true; wire();
    try { const t = await api.loadRoomTypes(); if (t.length) types = t; } catch { /* usa os tipos padrão */ }
    drawTypes(); blank();
  }
  $('khotel').hidden = !isAdmin || mode !== 'form';
  try { hotel = await api.loadHotel(); fillHotel(); } catch (e) { msg(e.message); }
  list();
}
