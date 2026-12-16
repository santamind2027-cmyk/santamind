// Desenho dos personagens (SVG). Cada agente tem cabelo, pele, roupa e acessório.
/* ---------- characters ---------- */
export const HAIR={
 short:{b:'',f:'<path d="M-23 -2C-27 -30 22 -36 24 -4C21 -15 10 -20 0 -19C-8 -18 -17 -13 -23 -2Z"/><path d="M-23 -4 Q-24 6 -21 10 L-19 -2Z"/>'},
 bob:{b:'<path d="M-27 -2C-31 -36 31 -36 27 -2L29 22Q16 28 10 18L-10 18Q-16 28 -29 22Z"/>',f:'<path d="M-24 -4C-24 -30 24 -32 24 -4C16 -14 4 -10 -2 -20C-8 -11 -17 -10 -24 -4Z"/>'},
 bun:{b:'<circle cx="0" cy="-27" r="11"/>',f:'<path d="M-23 -3C-25 -29 25 -29 23 -3C17 -15 -17 -15 -23 -3Z"/>'},
 curly:{b:'<circle cx="-20" cy="4" r="8"/><circle cx="20" cy="4" r="8"/>',f:[[-18,-10],[-10,-19],[0,-22],[10,-19],[18,-10],[-22,0],[22,0]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="9"/>`).join('')},
 pony:{b:'<path d="M12 -16C42 -16 40 22 22 30C30 12 24 -2 10 -6Z"/>',f:'<path d="M-23 -1C-27 -30 24 -33 23 -4C11 -19 -6 -9 -23 -1Z"/>'},
 side:{b:'',f:'<path d="M-23 -1C-25 -27 21 -31 23 -6C13 -13 -2 -16 -23 -1Z"/><path d="M-23 -2 Q-25 6 -22 9 L-20 -1Z"/><path d="M22 -6 Q25 2 22 8 L20 -4Z"/>'}
};
export function head(a,back){
 const h=HAIR[a.hs]||HAIR.short,sk=a.skin,hc=a.hair;
 const acc={
  glasses:'<g class="acc-f" fill="none" stroke="#00142F" stroke-width="1.8"><rect x="-15" y="-3" width="12" height="10" rx="4"/><rect x="3" y="-3" width="12" height="10" rx="4"/><path d="M-3 1h6"/></g>',
  headset:'<path d="M-24 2C-26 -34 26 -34 24 2" fill="none" stroke="#1a1a1a" stroke-width="3.5"/><rect x="-28" y="-4" width="8" height="13" rx="4" fill="#1a1a1a"/><rect x="20" y="-4" width="8" height="13" rx="4" fill="#1a1a1a"/><path class="acc-f" d="M-24 8Q-22 18 -8 16" fill="none" stroke="#1a1a1a" stroke-width="2"/><circle class="acc-f" cx="-7" cy="16" r="2.5" fill="#BEE123"/>',
  flower:'<g transform="translate(16 -18)"><circle r="4" cx="0" cy="-5" fill="#F08416"/><circle r="4" cx="5" cy="0" fill="#F08416"/><circle r="4" cx="0" cy="5" fill="#F08416"/><circle r="4" cx="-5" cy="0" fill="#F08416"/><circle r="3" fill="#fff6c8"/></g>',
  earring:'<circle cx="-22" cy="11" r="2.5" fill="#BEE123"/><circle cx="22" cy="11" r="2.5" fill="#BEE123"/>',
  none:''}[a.acc||'none'];
 return `<g fill="${hc}">${h.b}</g>
 <circle cx="-22" cy="2" r="5.5" fill="${sk}"/><circle cx="22" cy="2" r="5.5" fill="${sk}"/>
 <circle r="23" fill="${sk}"/>
 <path d="M8 -21A23 23 0 0 1 8 21A28 28 0 0 0 8 -21Z" fill="#000" opacity=".08"/>
 <g class="face">
  <path d="M-12 -7q4 -3 8 0M4 -7q4 -3 8 0" stroke="${hc}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  <g class="eyes"><ellipse cx="-8" cy="2" rx="3" ry="3.8" fill="#00142F"/><ellipse cx="8" cy="2" rx="3" ry="3.8" fill="#00142F"/><circle cx="-7" cy="0.5" r="1.2" fill="#fff"/><circle cx="9" cy="0.5" r="1.2" fill="#fff"/></g>
  <circle cx="-14" cy="9" r="3.8" fill="#ff7b7b" opacity=".35"/><circle cx="14" cy="9" r="3.8" fill="#ff7b7b" opacity=".35"/>
  <path d="M-5 11Q0 16 5 11" stroke="#7a2e1f" stroke-width="2" fill="none" stroke-linecap="round"/>
 </g>
 <g class="hfront" fill="${hc}">${h.f}</g>
 <g class="hairb" fill="${hc}"><circle r="24"/>${h.f}${a.hs==='bob'?'<path d="M-26 0H26L28 22Q0 30 -28 22Z"/>':''}</g>
 ${acc}`;
}
export function body(a){
 const sh=a.shirt,sk=a.skin,pt=a.pants;
 return `<g class="legs"><g class="l1"><rect x="-13" y="-32" width="11" height="28" rx="5" fill="${pt}"/><ellipse cx="-8" cy="-3" rx="8" ry="4" fill="#161616"/></g><g class="l2"><rect x="2" y="-32" width="11" height="28" rx="5" fill="${pt}"/><ellipse cx="8" cy="-3" rx="8" ry="4" fill="#161616"/></g></g>
 <g class="bodyg">
  <g class="arms">
   <g class="arm-l"><rect x="-28" y="-68" width="11" height="30" rx="5.5" fill="${sh}"/><rect x="-28" y="-68" width="11" height="30" rx="5.5" fill="#000" opacity=".1"/><circle cx="-22.5" cy="-37" r="5.5" fill="${sk}"/></g>
   <g class="arm-r"><rect x="17" y="-68" width="11" height="30" rx="5.5" fill="${sh}"/><rect x="17" y="-68" width="11" height="30" rx="5.5" fill="#000" opacity=".18"/><circle cx="22.5" cy="-37" r="5.5" fill="${sk}"/><g class="paddle"><rect x="21" y="-36" width="3" height="9" fill="#6d5238"/><circle cx="22.5" cy="-23" r="8" fill="#AC3341"/></g></g>
  </g>
  <path d="M-18 -30L-20 -58Q-20 -71 -8 -73L8 -73Q20 -71 20 -58L18 -30Q0 -26 -18 -30Z" fill="${sh}"/>
  <path d="M5 -73L8 -73Q20 -71 20 -58L18 -30Q11 -28 5 -28Z" fill="#000" opacity=".12"/>
  <rect x="-5" y="-80" width="10" height="9" fill="${sk}"/><rect x="-5" y="-80" width="10" height="4" fill="#000" opacity=".12"/>
  <path d="M-8 -73L0 -63L8 -73" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2" stroke-linejoin="round" class="face"/>
  <path d="M-6 -72L-2 -52M6 -72L2 -52" stroke="#BEE123" stroke-width="1.6" class="face"/>
  <g class="face"><rect x="-6" y="-53" width="12" height="14" rx="2" fill="#fff"/><rect x="-6" y="-53" width="12" height="4" rx="2" fill="#BEE123"/></g>
  <g transform="translate(0 -100)">${head(a)}</g>
 </g>`;
}
