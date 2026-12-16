// Cenário do escritório: parede, janela com a capela, área de jogos, mesas e personagens.
import { body } from './chars.js';
const NS='http://www.w3.org/2000/svg';

const deskFront=`<rect x="-66" y="-44" width="132" height="10" rx="3" fill="#8b6a4a"/><rect x="-62" y="-34" width="124" height="34" rx="3" fill="#6d5238"/><rect x="-62" y="-34" width="124" height="5" fill="#5a432d"/>`;
const laptopOpen=`<path d="M-24 -44 L24 -44 L20 -70 L-20 -70Z" fill="#c9d3df"/><circle cx="0" cy="-57" r="4" fill="#BEE123"/>`;
const sofaBack=`<rect x="-42" y="-50" width="84" height="40" rx="10" fill="#c55f12"/><rect x="-42" y="-50" width="84" height="8" rx="4" fill="#F08416"/><rect x="-42" y="-12" width="84" height="12" fill="#8f430c"/>`;
export function scene(svg,AG,logoSrc,onClick){
  let s=`<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d3b74"/><stop offset="1" stop-color="#2d77b8"/></linearGradient>
  <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a2547"/><stop offset="1" stop-color="#0c2d56"/></linearGradient>
  <pattern id="fl" width="80" height="40" patternUnits="userSpaceOnUse"><rect width="80" height="40" fill="#0e2240"/><path d="M0 39.5H80M40 0V40" stroke="#14305a" stroke-width="1"/></pattern></defs>
  <rect width="1280" height="250" fill="url(#wall)"/><rect y="250" width="1280" height="470" fill="url(#fl)"/><rect y="244" width="1280" height="8" fill="#163a66"/>`;
  // circuit lines on wall
  s+=`<path d="M20 40H200l30 30H330" stroke="#BEE123" stroke-width="2" fill="none" opacity=".35"/><circle cx="330" cy="70" r="5" fill="none" stroke="#BEE123" stroke-width="2" opacity=".5"/><path d="M1260 30H1100l-25 25H990" stroke="#BEE123" stroke-width="2" fill="none" opacity=".35"/><circle cx="990" cy="55" r="5" fill="none" stroke="#BEE123" stroke-width="2" opacity=".5"/>`;
  // big window with chapel on hill
  s+=`<g transform="translate(60 80)"><rect width="300" height="140" rx="8" fill="#163a66"/><rect x="8" y="8" width="284" height="124" rx="4" fill="url(#sky)"/>
  <circle cx="240" cy="40" r="14" fill="#fff6c8"/><path d="M8 132 Q120 80 292 112 V132Z" fill="#61A11F"/><path d="M8 132 Q90 105 200 132Z" fill="#4a8a17"/>
  <g transform="translate(130 64)"><rect x="-14" y="20" width="28" height="30" fill="#fff"/><path d="M-18 22 L0 0 L18 22Z" fill="#fff"/><rect x="-1.5" y="-12" width="3" height="14" fill="#fff"/><rect x="-6" y="-8" width="12" height="3" fill="#fff"/><path d="M-6 50V38a6 6 0 0 1 12 0V50Z" fill="#00142F"/></g>
  <rect x="148" y="8" width="4" height="124" fill="#163a66"/></g>`;
  // logo frame on wall
  s+=`<g transform="translate(420 70)"><rect width="300" height="110" rx="10" fill="#00142F" stroke="#1b3a63" stroke-width="3"/><image href="${logoSrc}" x="12" y="12" width="276" height="86" preserveAspectRatio="xMidYMid meet"/></g>`;
  // clock
  s+=`<g transform="translate(780 110)"><circle r="28" fill="#fff"/><circle r="24" fill="none" stroke="#00142F" stroke-width="2"/><path id="hand" d="M0 0V-17" stroke="#00142F" stroke-width="3" stroke-linecap="round"/><path id="hand2" d="M0 0V-11" stroke="#F08416" stroke-width="3" stroke-linecap="round"/></g>`;
  // lounge rug
  s+=`<ellipse cx="1050" cy="560" rx="220" ry="150" fill="#13355f"/><ellipse cx="1050" cy="560" rx="200" ry="134" fill="none" stroke="#BEE123" stroke-width="2" opacity=".25" stroke-dasharray="6 10"/>`;
  // TV
  s+=`<g transform="translate(970 120)"><rect x="-80" y="-10" width="160" height="96" rx="6" fill="#111"/><rect class="tvs" x="-72" y="-2" width="144" height="80" rx="2" fill="#2c6bd6"/><path d="M-30 60l14-20 12 12 16-26 20 34Z" fill="#00142F" opacity=".35"/><rect x="-6" y="86" width="12" height="14" fill="#111"/></g>`;
  // static sofa
  s+=`<g transform="translate(970 430)"><rect x="-110" y="-60" width="220" height="60" rx="14" fill="#a8500f"/>${''}<rect x="-118" y="-50" width="24" height="52" rx="8" fill="#c55f12"/><rect x="94" y="-50" width="24" height="52" rx="8" fill="#c55f12"/></g>`;
  // arcade cabinets
  [1110,1200].forEach((x,i)=>{s+=`<g transform="translate(${x} 410)"><rect x="-36" y="-170" width="72" height="170" rx="6" fill="${i?'#BEE123':'#F08416'}"/><rect x="-30" y="-160" width="60" height="18" rx="3" fill="#00142F"/><rect class="arcs" x="-26" y="-134" width="52" height="46" rx="3" fill="#2c6bd6" style="animation-delay:${i*.4}s"/><rect x="-36" y="-84" width="72" height="18" fill="#0b1e38"/><circle cx="-12" cy="-75" r="4" fill="#AC3341"/><circle cx="10" cy="-75" r="4" fill="#fff"/><rect x="-36" y="-10" width="72" height="10" fill="#0b1e38"/></g>`});
  // plants
  [[40,300],[760,300],[1250,700]].forEach(([x,y])=>{s+=`<g transform="translate(${x} ${y})"><path d="M-14 0h28l-4 26h-20Z" fill="#F08416"/><path d="M0 0C-30-20-26-50-6-56C-4-40 2-30 0 0Z" fill="#61A11F"/><path d="M0 0C24-14 30-46 10-58C4-40 0-26 0 0Z" fill="#4a8a17"/><path d="M0 0C-8-30 6-60 0-74C14-50 10-26 0 0Z" fill="#BEE123"/></g>`});
  // desks (static: chair + desk + closed laptop + name plate)
  AG.forEach(a=>{const [x,y]=a.desk;s+=`<g transform="translate(${x} ${y})"><rect x="-26" y="-92" width="52" height="56" rx="10" fill="#1d4a80"/><rect x="-4" y="-36" width="8" height="30" fill="#14305a"/>${deskFront}<rect x="-22" y="-48" width="44" height="4" rx="2" fill="#9aa8b8"/><rect x="-30" y="-24" width="60" height="16" rx="3" fill="#00142F"/><text x="0" y="-12" text-anchor="middle" class="label" style="font-size:11px">${a.name}</text><rect class="glow" x="34" y="-60" width="22" height="16" rx="2" fill="#BEE123" id="g-${a.id}"/></g>`});
  // ping-pong table
  s+=`<g class="pong" id="pong" transform="translate(1010 610)"><rect x="-120" y="-40" width="240" height="50" rx="4" fill="#28643D"/><rect x="-120" y="-40" width="240" height="50" rx="4" fill="none" stroke="#fff" stroke-width="2"/><path d="M0 -40V10" stroke="#fff" stroke-width="2"/><rect x="-3" y="-58" width="6" height="22" fill="#ddd"/><rect x="-110" y="10" width="8" height="40" fill="#163a66"/><rect x="102" y="10" width="8" height="40" fill="#163a66"/><circle class="ball" cx="-115" cy="-55" r="6" fill="#fff"/></g>`;
  s+=`<g id="people"></g>`;
  svg.innerHTML=s;
  const pg=svg.querySelector('#people');
  AG.forEach(a=>{
    const g=document.createElementNS(NS,'g');g.setAttribute('class','who');g.id='p-'+a.id;
    g.innerHTML=`<ellipse cx="0" cy="2" rx="26" ry="7" fill="#000" opacity=".28"/>
    <g transform="scale(1.2)">${body(a)}</g>
    <g class="ov ov-desk">${deskFront}${laptopOpen}</g>
    <g class="ov ov-sofa">${sofaBack}</g>
    <g class="bub"><rect x="-92" y="-196" width="184" height="34" rx="10" fill="#fff"/><path d="M-6 -162l6 8 6-8z" fill="#fff"/><text x="0" y="-174" text-anchor="middle" style="font:600 12px Inter,sans-serif" fill="#00142F" class="btxt"></text></g>
    <g class="tagg"><rect class="lbg" x="-34" y="10" width="68" height="20" rx="10"/><text x="0" y="24" text-anchor="middle" class="label" style="font-size:12px">${a.name}</text></g>`;
    g.style.cursor='pointer';
    g.addEventListener('click',()=>onClick(a.id));
    pg.appendChild(g);
  });
}
