// Condições de uso das cartas de crédito. As escolhidas ficam na OBSERVAÇÃO da planilha, em um trecho próprio:
// "Condições de uso: A; B | outra anotação". Assim a carta não depende da lista cadastrada.
const PREFIXO = 'Condições de uso:';
const semAcento = (t) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();

export function separar(obs) {
  const partes = String(obs ?? '').split('|').map((t) => t.trim()).filter(Boolean);
  const nossa = (t) => semAcento(t).startsWith(semAcento(PREFIXO));
  return {
    escolhidas: partes.filter(nossa).flatMap((t) => t.slice(t.indexOf(':') + 1).split(';')).map((t) => t.trim()).filter(Boolean),
    resto: partes.filter((t) => !nossa(t)).join(' | '),
  };
}
export const juntar = (escolhidas, resto) => [escolhidas.length ? `${PREFIXO} ${escolhidas.join('; ')}` : '', resto.trim()].filter(Boolean).join(' | ');

// "|" e ";" separam os trechos na planilha, então não podem fazer parte do texto da condição.
export const limpar = (t) => t.replace(/[|;]/g, ',').replace(/\s+/g, ' ').trim().replace(/\.$/, '');

const semNao = (t) => semAcento(t).replace(/^nao /, '');
const opostas = (a, b) => semAcento(a) !== semAcento(b) && semNao(a) === semNao(b);

// Caixas de seleção: as cadastradas e as que a carta já tem. Marcar uma desmarca a oposta ("Válida..." e "Não válida...").
export function caixas(doc, onde, lista, escolhidas, mudou = () => {}) {
  const tem = new Set(escolhidas.map(semAcento));
  const todas = [...lista, ...escolhidas.filter((e) => !lista.some((l) => semAcento(l) === semAcento(e)))];
  onde.replaceChildren(...todas.map((t) => {
    const label = doc.createElement('label'), box = doc.createElement('input');
    box.type = 'checkbox'; box.value = t; box.checked = tem.has(semAcento(t));
    label.append(box, ` ${t}`);
    return label;
  }));
  onde.onchange = (e) => {
    if (e.target.checked) onde.querySelectorAll('input:checked').forEach((b) => { if (opostas(b.value, e.target.value)) b.checked = false; });
    mudou(marcadas(onde));
  };
}
export const marcadas = (onde) => [...onde.querySelectorAll('input:checked')].map((b) => b.value);
