// Aparência e posição de cada agente no escritório.
// O comportamento (prompt de sistema) fica no banco, tabela public.agents.
export const AGENTS = [
  { id: 'email', name: 'Email', role: 'Lê e prioriza o webmail', hs: 'short', acc: 'none', pants: '#1f2d44',
    shirt: '#2c6bd6', hair: '#2a1a10', skin: '#f1c7a3', desk: [150, 420], play: { at: 'pong', x: 852, y: 650 },
    sugs: ['Como priorizar a caixa de entrada?', 'Escreva uma resposta para um pedido de orçamento'],
    demo: 'Identifiquei 5 mensagens que precisam de revisão hoje. Duas são pedidos de orçamento e uma é reclamação de check-in. Deixei rascunhos prontos para você revisar.' },
  { id: 'social', name: 'Social', role: 'Comentários e mensagens das redes', hs: 'bob', acc: 'none', pants: '#2b2b3a',
    shirt: '#d94c8a', hair: '#f0c04a', skin: '#e7b48c', desk: [390, 420], play: { at: 'pong', x: 1168, y: 650 },
    sugs: ['Sugira uma resposta para um comentário negativo', 'Ideias de post para o fim de semana'],
    demo: 'Há 3 comentários novos e 1 mensagem direta pedindo valores de Day Use. Preparei sugestões de resposta prontas para revisão. Nada foi publicado.' },
  { id: 'grupos', name: 'Grupos', role: 'Orçamentos, listas e prazos de grupos', hs: 'bun', acc: 'earring', pants: '#3a2a1f',
    shirt: '#F08416', hair: '#1a1a1a', skin: '#c98d63', desk: [630, 420], play: { at: 'sofa', x: 895, y: 430 },
    sugs: ['Monte um roteiro de orçamento para 40 pessoas', 'Checklist para receber um retiro'],
    demo: 'Encontrei 2 oportunidades abertas: um retiro para 40 pessoas e um casamento para 80. O sinal do retiro vence amanhã; vale confirmar com o cliente.' },
  { id: 'dayuse', name: 'Day Use', role: 'Consultas, agenda e disponibilidade', hs: 'curly', acc: 'flower', pants: '#1f3d5a',
    shirt: '#61A11F', hair: '#6b3b1f', skin: '#f3d0b0', desk: [150, 640], play: { at: 'arc', x: 1110, y: 430 },
    sugs: ['Escreva uma mensagem explicando o Day Use', 'Como organizar a agenda do sábado?'],
    demo: 'Para sábado há 18 vagas de Day Use. Tenho 4 contatos aguardando retorno; separei os telefones e uma sugestão de mensagem.' },
  { id: 'reservas', name: 'Reservas', role: 'Reservas e pagamentos', hs: 'pony', acc: 'headset', pants: '#26223a',
    shirt: '#8a5cf0', hair: '#3a2a1a', skin: '#a86e48', desk: [390, 640], play: { at: 'sofa', x: 970, y: 430 },
    sugs: ['Como conferir pagamento x reserva?', 'Mensagem para hóspede com pagamento pendente'],
    demo: 'Pagamento não localizado para a reserva 4821. Confira o extrato antes de confirmar. As outras 12 reservas de hoje batem com os registros.' },
  { id: 'docs', name: 'Docs', role: 'Busca no Google Drive', hs: 'side', acc: 'glasses', pants: '#3b3f46',
    shirt: '#e8e8e8', hair: '#9a9a9a', skin: '#f1c7a3', desk: [630, 640], play: { at: 'arc', x: 1200, y: 430 },
    sugs: ['Escreva uma política de cancelamento', 'Modelo de contrato de eventos'],
    demo: 'Localizei a Política de Day Use (Drive › Operação › Políticas). O horário é das 9h às 17h e crianças até 5 anos não pagam.' },
  { id: 'gestao', name: 'Gerenciamento', role: 'Estornos, remarcações e cartas de crédito', hs: 'short', acc: 'glasses', pants: '#1f2d44',
    shirt: '#1f8a8a', hair: '#5a3a22', skin: '#e7b48c', desk: [785, 420], play: { at: 'sofa', x: 1045, y: 430 },
    sugs: ['Quais cartas de crédito vencem nos próximos 60 dias?', 'Quais reservas foram remarcadas este mês?'],
    demo: 'Há 12 cartas de crédito em aberto e 2 vencem nos próximos 60 dias. Confira na planilha antes de avisar os hóspedes.' },
  { id: 'estada', name: 'Estada', role: 'Chegadas, bolos e ornamentações', hs: 'bun', acc: 'flower', pants: '#3b3f46',
    shirt: '#b8862b', hair: '#3a2a1a', skin: '#c98d63', desk: [785, 640], play: { at: 'sofa', x: 1110, y: 520 },
    sugs: ['Quem chega hoje?', 'Quais bolos temos nesta semana?', 'Tem ornamentação para amanhã?', 'Como está o caixa atual?'],
    demo: 'Hoje chegam 14 quartos. Na semana há 3 bolos e 1 ornamentação anotados. Confirme sabor e horário com a cozinha.' },
];

export const HUB = {
  id: 'hub', name: 'Santa Mind', role: 'Central que encaminha para o agente certo',
  sugs: ['Quero orçamento para um grupo de 30 pessoas', 'Responda um comentário no Instagram', 'Como explicar o Day Use para um cliente?'],
};

// Assunto → agente: modo demonstração (sem Supabase) e filtro das sugestões da central.
export const DEMO_ROUTE = [
  [/estorn|remarca|cartas? de cr[eé]dito/i, 'gestao'],
  [/fechamento de caixa|\bo caixa\b|\bbolos?\b|ornamenta|decora[cç]|chegada/i, 'estada'],
  [/pag|reserv|extrat|pix/i, 'reservas'], [/grupo|orçament|evento|casament|retiro/i, 'grupos'],
  [/day ?use|vaga|piscina/i, 'dayuse'], [/insta|rede|coment|direct|face/i, 'social'],
  [/email|e-mail|caixa|mensage/i, 'email'], [/document|drive|polític|contrat|arquivo/i, 'docs'],
];
