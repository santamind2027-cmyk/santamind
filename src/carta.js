// Documento da carta de crédito, no modelo do hotel (papel timbrado do Word), preenchido com uma linha da planilha.
// Abre em uma janela para conferir, ajustar o texto se precisar e imprimir ou salvar em PDF. Não usa IA.
import { caixas, separar } from './condicoes.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const ATE19 = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CENTENAS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
function ate999(n) {
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100;
  return [CENTENAS[c], r < 20 ? ATE19[r] : [DEZENAS[Math.floor(r / 10)], ATE19[r % 10]].filter(Boolean).join(' e ')].filter(Boolean).join(' e ');
}
function inteiro(n) {
  const mil = Math.floor(n / 1000), r = n % 1000;
  if (!mil) return ate999(r);
  return `${ate999(mil)} mil${r ? (r < 100 || r % 100 === 0 ? ' e ' : ' ') + ate999(r) : ''}`;
}
// 1213.7 vira "um mil duzentos e treze reais e setenta centavos". Vale até 999.999,99.
export function porExtenso(valor) {
  const cents = Math.round(valor * 100), r = Math.floor(cents / 100), c = cents % 100;
  return [r && `${inteiro(r)} ${r === 1 ? 'real' : 'reais'}`, c && `${ate999(c)} ${c === 1 ? 'centavo' : 'centavos'}`].filter(Boolean).join(' e ');
}

// O que falta na planilha para a carta poder ser gerada (vazio quando está completa).
export function cartaFalta(c) {
  return [!c.numero && 'o número da carta', !c.emissao && 'a data de emissão', !c.valor && 'o valor ou as diárias', !c.validade && 'a validade'].filter(Boolean);
}

function credito(c) {
  if (c.reais > 0) return `possui um crédito no valor de <b>R$ ${c.reais.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${porExtenso(c.reais).toUpperCase()})</b>`;
  const pct = c.valor.match(/\d+(?:,\d+)?\s*%/);
  return pct ? `possui um desconto de <b>${esc(pct[0])}</b>` : `possui um crédito de <b>${esc(c.valor.toUpperCase())}</b>`;
}

// Restrições escritas à mão na OBSERVAÇÃO, sem usar as condições cadastradas. O resto dela (reserva, autorização, marcas do hub) é interno e não vai para o hóspede.
const RESTRICAO = /nao valid|exceto|feriado|alta temporada|comemorativ|pacote|durante a semana/;
export function restricoes(obs) {
  const semAcento = (t) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  return separar(obs).resto.split('|').filter((t) => RESTRICAO.test(semAcento(t)) && !/^\s*(CANCELADA|UTILIZADA) em \d/.test(t))
    .map((t) => t.replace(/\s+/g, ' ').trim().replace(/n+[ãa]o v[áa]lid[oa]s?/gi, 'não válida').replace(/\.?$/, '.'))
    .map((t) => t[0].toUpperCase() + t.slice(1)).join(' ');
}
// Texto das letras pequenas: as condições escolhidas e, se houver, a restrição escrita à mão.
export function condicoes(escolhidas, obs) {
  const texto = [escolhidas.length ? `${escolhidas.join('; ')}.` : '', restricoes(obs)].filter(Boolean).join(' ');
  return texto ? `<b>Condições de uso:</b> ${esc(texto)}` : '';
}

export function cartaHTML(c) {
  const [y, m, d] = c.emissao.split('-').map(Number);
  const numero = c.numero.replace(/^\s*(\d+)\s*\//, (_, n) => `${n.padStart(3, '0')}/`);
  const prazo = /^\d+[/.-]\d+/.test(c.validade) ? `até ${esc(c.validade)}` : `em até ${esc(c.validade.toLowerCase())} após a geração da mesma`;
  return `<h1>CARTA DE CRÉDITO</h1>
    <p class="r">Sacra Família, ${d} de ${MESES[m - 1]} de ${y}.<br><b>Carta ${esc(numero)}</b></p>
    <p class="j t1">Informamos que <span id="art">o(a)</span> <b><span id="trat">Sr(a).</span> ${esc(c.hospede.toUpperCase())}${c.cpf ? ` <span id="port">portador(a)</span> do CPF ${esc(c.cpf)}` : ''}</b> ${credito(c)}, a ser utilizado ${prazo}. Para utilização do crédito, favor entrar em contato com nossa central de reservas no tel.: (24) 2107-3880 (WhatsApp) ou contato@hfsb.com.br.</p>
    <p class="j"><b>A cópia original desta deverá ser enviada para a central de reservas com pelo menos 5 dias de antecedência da data desejada.</b></p>
    <p class="j obs" id="obs">${condicoes(separar(c.obs).escolhidas, c.obs)}</p>
    <p class="t2">Por ser a expressão da verdade,</p>
    <p class="t3">Subscrevemos</p>
    <p class="sig">Empreendimentos Turísticos Sacra Família Ltda. Me<br>CNPJ: 07.322.686/0001-86</p>`;
}

// Medidas do modelo em Word: A4, margens laterais de 1 cm, cabeçalho a 1 cm do topo.
const CSS = `@page{size:A4;margin:0}*{box-sizing:border-box}
body{margin:0;background:#e6e8ec;font:12pt/1.18 "Times New Roman",Times,serif;color:#000}
.bar{position:sticky;top:0;z-index:1;display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:12px 16px;background:#00142F;color:#fff;font:15px/1.4 Inter,Arial,sans-serif}
.bar select,.bar button{font:inherit;min-height:40px;cursor:pointer;padding:0 14px;border-radius:10px;border:1px solid #52617a;background:#fff;color:#00142F}
.bar button{background:#BEE123;border-color:#BEE123;font-weight:700;cursor:pointer}
.bar details{flex-basis:100%}.bar summary{cursor:pointer;padding:6px 0}.bar #conds{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:4px 16px}.bar #conds label{display:flex;gap:8px;align-items:center;min-height:32px}
.pg{position:relative;width:210mm;height:296.5mm;margin:16px auto;padding:37.5mm 10mm 40mm;background:#fff;overflow:hidden}
.pg>img{position:absolute;top:10mm}.logo{left:10mm;width:20mm;height:20mm}.topo{right:10mm;width:122.4mm;height:19.8mm}
.pg>img.rod{top:auto;right:0;bottom:10mm;width:2mm;height:20mm}
.site{position:absolute;left:12mm;bottom:16mm;font-size:15pt;font-weight:700}
.end{position:absolute;right:12.5mm;bottom:12mm;text-align:right;color:#404040;font:9pt/1.35 Calibri,Carlito,Arial,sans-serif}
#txt:focus{outline:2px dashed #9aa7bd;outline-offset:6px}
h1{font-size:30pt;line-height:1.15;text-align:center;margin:5mm 0 12mm}
p{margin:0 0 5mm}.r{font-size:14pt;text-align:right}.j{text-align:justify}.t1{margin-top:15mm}.obs{font-size:9pt;min-height:4mm}.t2{margin-top:13mm}.t3{font-size:14pt;margin-top:11mm}
.sig{margin-top:14mm;border-top:1.5pt solid #000;padding-top:1mm;text-align:center}
.canc{border:3px solid #b00000;color:#b00000;font:700 16pt Arial,sans-serif;text-align:center;padding:6px;margin:0}
@media print{body{background:#fff}.bar{display:none}.pg{margin:0}#txt:focus{outline:0}}`;

const TRAT = { x: ['o(a)', 'Sr(a).', 'portador(a)'], f: ['a', 'Sra.', 'portadora'], m: ['o', 'Sr.', 'portador'] };

// lista: textos das condições cadastradas. Devolve false se o navegador bloqueou a janela.
export function abrirCarta(c, lista) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const img = (nome, cls) => `<img class="${cls}" src="${location.origin}/carta-${nome}.jpg" alt="">`;
  const aviso = { cancelada: 'CARTA CANCELADA', utilizada: 'CARTA JÁ UTILIZADA', vencida: 'CARTA VENCIDA' }[c.situacao];
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Carta de crédito ${esc(c.numero.replace('/', '-'))} ${esc(c.hospede)}</title><style>${CSS}</style></head><body>
    <div class="bar"><label>Tratamento <select id="sel"><option value="x">Sr(a).</option><option value="f">Sra.</option><option value="m">Sr.</option></select></label>
      <button type="button" id="imp">Imprimir ou salvar em PDF</button><span>Clique no texto para ajustar. O que você muda aqui vale só para esta impressão.</span>
      <details open><summary>Condições de uso nesta carta</summary><div id="conds"></div></details></div>
    <div class="pg">${img('logo', 'logo')}${img('topo', 'topo')}${img('rodape', 'rod')}
      ${aviso ? `<p class="canc">${aviso}</p>` : ''}<div id="txt" contenteditable="true" spellcheck="false" role="textbox" aria-multiline="true" aria-label="Texto da carta">${cartaHTML(c)}</div>
      <div class="site">www.hfsbarbara.com.br</div>
      <div class="end">Empreendimentos Turísticos Sacra Família<br>CNPJ: 07.322.686/0001-86<br>Est. De Sacra Família, Km 12, s/n<br>Sacra Família – Eng. Paulo de Frontin - RJ</div></div></body></html>`);
  w.document.close();
  const $ = (id) => w.document.getElementById(id);
  $('sel').addEventListener('change', (e) => ['art', 'trat', 'port'].forEach((id, i) => { if ($(id)) $(id).textContent = TRAT[e.target.value][i]; }));
  caixas(w.document, $('conds'), lista, separar(c.obs).escolhidas, (m) => { if ($('obs')) $('obs').innerHTML = condicoes(m, c.obs); });
  $('imp').addEventListener('click', () => w.print());
  return true;
}
