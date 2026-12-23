// Tira das observações do rooming list o que fala de pagamento, para a folha impressa que vai para a equipe dos quartos.
// Trecho que mistura pagamento com orientação do quarto ("berço pago") mantém só a orientação.
const PHRASE = /\btaxa(\s+d[eo]\s+\p{L}+)?(\s+j[aá])?(\s+est[aá])?\s+paga\b|(?<!\p{L})faturad[oa]s?(?!\p{L})|(?<!\p{L})comiss?[aã]o.*$/giu;
const MONEY = /r\$|\d+\s*%|(?<!\p{L})(?:pg(?!\p{L})|pag(?:o|a|os|as|ar|ou|amento|amentos|amneto|ando|aram|ará|to)(?!\p{L})|pix|cobr(?:ar|ado|ada|an[cç]a)|valor(?:es)?|desconto|diferen[cç]a|cr[eé]dito|d[eé]bito|sinal(?!\p{L})|dep[oó]sito|boleto|estorno|reembolso|parcel|nfe?(?!\p{L})|nota fiscal|link(?!\p{L})|restante\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez))/iu;
const ROOM = /(?<!\p{L})(?:\d+\s+)?(?:ber[cç]o|camas?|bolo|ornament|decora|almo[cç]o|cheg|troca|n[aã]o trocar|banheir|pet(?!\p{L})|varanda|cadeir|libera|colocar|carta|beliche|idos|crian[cç]a|andar|apto|quarto|lua de mel|anivers)/iu;

function clean(part) {
  const t = part.replace(PHRASE, ' '), hit = t.match(MONEY);
  if (!hit) return t;
  const before = t.slice(0, hit.index), after = t.slice(hit.index + hit[0].length), room = after.search(ROOM);
  return [ROOM.test(before) ? before : '', room < 0 ? '' : clean(after.slice(room))].join(' ');
}

// Cada pedaço entre vírgulas, barras e pontos e vírgulas é visto em separado. Datas ("05/06") não são divididas.
export function semPagamento(text) {
  const parts = String(text ?? '').split(/([;,]|(?<!\d)\/|\/(?!\d))/);
  let out = '';
  for (let i = 0; i < parts.length; i += 2) {
    const t = clean(parts[i]).replace(/\s+/g, ' ').trim();
    if (t) out += out ? `${parts[i - 1] === '/' ? ' / ' : `${parts[i - 1]} `}${t}` : t;
  }
  return out;
}
