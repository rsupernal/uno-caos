export const COLORS = ['red', 'yellow', 'green', 'blue'];

export const COLOR_LABELS_PT = {
  red: 'Vermelho',
  yellow: 'Amarelo',
  green: 'Verde',
  blue: 'Azul',
  wild: 'Curinga',
};

export const COLOR_HEX = {
  red: '#E52521',
  yellow: '#F5B700',
  green: '#1FA84F',
  blue: '#1C6DD0',
  wild: '#181A20',
};

export const SPECIAL_TYPES = [
  'shield',
  'bomb',
  'storm',
  'vortex',
  'gift',
  'lock',
  'mirror',
];

export const ACTIVE_SPECIAL_TYPES = [
  'skip',
  'reverse',
  'draw2',
  'wild4',
  'bomb',
  'storm',
  'vortex',
  'gift',
  'lock',
];

export const DEFAULT_ENABLED_SPECIALS = {
  shield: true,
  bomb: true,
  storm: true,
  vortex: true,
  gift: true,
  lock: true,
  mirror: true,
};

export const CLASSIC_ENABLED_SPECIALS = {
  shield: false,
  bomb: false,
  storm: false,
  vortex: false,
  gift: false,
  lock: false,
  mirror: false,
};

export const DIFFICULTIES = {
  easy: {
    id: 'easy',
    label: 'Fácil',
    short: 'Fácil',
    desc: 'Jogadas casuais e quase aleatórias.',
  },
  medium: {
    id: 'medium',
    label: 'Médio',
    short: 'Médio',
    desc: 'Descarta pontos altos e defende ataques.',
  },
  hard: {
    id: 'hard',
    label: 'Difícil',
    short: 'Difícil',
    desc: 'Usa combos, poupa curingas e foca o líder.',
  },
  master: {
    id: 'master',
    label: 'Impossível / Mestre',
    short: 'Mestre',
    desc: '100% justo: lê cores vazias, conta cartas e calcula bombas.',
  },
};

export const DIFFICULTY_ORDER = ['easy', 'medium', 'hard', 'master'];

export const GAME_MODES = {
  single: {
    id: 'single',
    label: 'Partida Única',
    targetScore: null,
  },
  tournament300: {
    id: 'tournament300',
    label: 'Torneio 300 pts',
    targetScore: 300,
  },
  tournament500: {
    id: 'tournament500',
    label: 'Torneio 500 pts',
    targetScore: 500,
  },
};

export const CARD_POINTS = {
  skip: 20,
  reverse: 20,
  draw2: 20,
  wild: 50,
  wild4: 50,
  shield: 40,
  bomb: 40,
  storm: 40,
  vortex: 60,
  gift: 60,
  lock: 60,
  mirror: 60,
};

export const CARD_LABELS_PT = {
  skip: 'Pular',
  reverse: 'Inverter',
  draw2: '+2',
  wild: 'Curinga',
  wild4: '+4',
  shield: 'Escudo Refletor',
  bomb: 'Bomba Relógio',
  storm: 'Tormenta de Cor',
  vortex: 'Vórtice',
  gift: 'Presente de Grego',
  lock: 'Cadeado de Cor',
  mirror: 'Espelho',
};

export const CARD_SHORT_PT = {
  skip: 'Pular',
  reverse: 'Inverter',
  draw2: '+2',
  wild: 'Curinga',
  wild4: '+4',
  shield: 'Escudo',
  bomb: 'Bomba',
  storm: 'Tormenta',
  vortex: 'Vórtice',
  gift: 'Presente',
  lock: 'Cadeado',
  mirror: 'Espelho',
};

export const CARD_GUIDE_META = [
  {
    type: 'shield',
    category: 'new',
    title: 'Escudo Refletor',
    subtitle: 'Reação / Curinga',
    copies: '4 cartas',
    points: 40,
    sampleColor: 'wild',
    summary: 'Anula e devolve +2/+4, Bomba (+6) ou Presente de Grego!',
    detail:
      'Pode ser ativado na hora quando você sofre um ataque (+2/+4 acumulado, explosão de Bomba +6 ou Presente de Grego), devolvendo o ataque ao remetente — com direito a ping-pong se ambos tiverem Escudo! Contra Presente de Grego, as cartas voltam para quem enviou e ele ainda leva +2 de ricochete. Também pode ser descartado no seu turno sem mudar a cor.',
  },
  {
    type: 'bomb',
    category: 'new',
    title: 'Bomba Relógio (+6)',
    subtitle: 'Colorida (1 por cor)',
    copies: '4 cartas',
    points: 40,
    sampleColor: 'red',
    summary: 'Contador de 3 turnos. Se zerar, explode +6 cartas!',
    detail:
      'Arma uma bomba com contador 3 na mesa. Cada jogada ou passagem que não desarme reduz o contador em 1 (3 → 2 → 1 → 0). Para desarmar: jogue 7, 8 ou 9 da cor ativa, ou qualquer Curinga. Outra Bomba reinicia o contador para 3 na nova cor. Se chegar em 0, explode +6 em quem não desarmou (refletível com Escudo).',
  },
  {
    type: 'storm',
    category: 'new',
    title: 'Tormenta de Cor',
    subtitle: 'Colorida (1 por cor)',
    copies: '4 cartas',
    points: 40,
    sampleColor: 'blue',
    summary: 'Descarta todas as cartas daquela cor da sua mão.',
    detail:
      'Ao jogar a Tormenta, você descarta instantaneamente todas as outras cartas da sua mão que tenham a mesma cor. Excelente para virar o jogo ou bater direto se todas as cartas restantes forem daquela cor!',
  },
  {
    type: 'vortex',
    category: 'new',
    title: 'Vórtice (Caos Total)',
    subtitle: 'Curinga Especial',
    copies: '2 cartas',
    points: 60,
    sampleColor: 'wild',
    summary: 'Recolhe, embaralha e redistribui todas as mãos!',
    detail:
      'Junta as cartas das mãos de todos os jogadores na mesa, embaralha tudo e redistribui igualmente (cartas excedentes vão 1 a 1 a partir do próximo jogador). Depois você escolhe a cor ativa (exceto se houver Cadeado de Cor). Se for sua última carta, vitória imediata!',
  },
  {
    type: 'gift',
    category: 'new',
    title: 'Presente de Grego',
    subtitle: 'Curinga Especial',
    copies: '3 cartas',
    points: 60,
    sampleColor: 'wild',
    summary: 'Despeja 1 ou 2 cartas da sua mão em um rival.',
    detail:
      'Escolha um adversário (automático no 1v1) e transfira 1 ou 2 cartas da sua mão para a mão dele, além de escolher a nova cor (se não houver Cadeado). O alvo pode usar Escudo Refletor para devolver as cartas e te punir com +2 de ricochete! Vale vencer se zerar a mão.',
  },
  {
    type: 'lock',
    category: 'new',
    title: 'Cadeado de Cor',
    subtitle: 'Curinga Especial',
    copies: '3 cartas',
    points: 60,
    sampleColor: 'wild',
    summary: 'Tranca a mesa em uma cor por 2 rodadas completas.',
    detail:
      'Escolhe uma cor e tranca a mesa nela por 2 × nº de jogadores turnos. Enquanto trancada, cartas coloridas de outras cores ficam bloqueadas e outros Curingas mantêm a cor trancada. Apenas outro Cadeado de Cor pode substituir a tranca.',
  },
  {
    type: 'mirror',
    category: 'new',
    title: 'Espelho (Clonar)',
    subtitle: 'Curinga Especial',
    copies: '3 cartas',
    points: 60,
    sampleColor: 'wild',
    summary: 'Copia o efeito da última carta especial ativa da rodada.',
    detail:
      'Clona o poder da última carta especial ativa jogada (Pular, Inverter, +2, +4, Bomba, Tormenta, Vórtice, Presente ou Cadeado), mesmo que números tenham sido jogados depois. Ignora Escudo e outro Espelho. Se nenhuma especial tiver sido jogada ainda, age como Curinga simples.',
  },
  {
    type: 'skip',
    category: 'classic',
    title: 'Pular',
    subtitle: 'Colorida (2 por cor)',
    copies: '8 cartas',
    points: 20,
    sampleColor: 'green',
    summary: 'Pula a vez do próximo jogador.',
    detail: 'O próximo jogador na ordem da mesa perde o turno imediatamente.',
  },
  {
    type: 'reverse',
    category: 'classic',
    title: 'Inverter',
    subtitle: 'Colorida (2 por cor)',
    copies: '8 cartas',
    points: 20,
    sampleColor: 'yellow',
    summary: 'Inverte o sentido (no 1v1, age como Pular).',
    detail:
      'Com 3 ou 4 jogadores, inverte a direção horária/anti-horária. No duelo 1v1, pula o robô e você joga novamente.',
  },
  {
    type: 'draw2',
    category: 'classic',
    title: 'Comprar +2',
    subtitle: 'Colorida (2 por cor)',
    copies: '8 cartas',
    points: 20,
    sampleColor: 'red',
    summary: 'Próximo compra 2 cartas (empilhável com +2 ou +4).',
    detail:
      'Se o empilhamento estiver ativo, o alvo pode jogar outro +2 ou +4 para acumular a penalidade, usar Escudo Refletor ou comprar o total e perder a vez.',
  },
  {
    type: 'wild',
    category: 'classic',
    title: 'Curinga',
    subtitle: 'Curinga Clássico',
    copies: '4 cartas',
    points: 50,
    sampleColor: 'wild',
    summary: 'Muda a cor ativa (salvo com Cadeado de Cor).',
    detail: 'Pode ser jogado sobre qualquer carta normal e também desarma a Bomba Relógio.',
  },
  {
    type: 'wild4',
    category: 'classic',
    title: 'Curinga +4',
    subtitle: 'Curinga Clássico',
    copies: '4 cartas',
    points: 50,
    sampleColor: 'wild',
    summary: 'Troca a cor e força +4 cartas (empilhável com +4).',
    detail:
      'Empilha sobre +2 ou outro +4 quando o empilhamento estiver ativo. Também desarma a Bomba Relógio e pode ser devolvido por Escudo Refletor.',
  },
];

export const COMBOABLE_TYPES = [
  'number',
  'skip',
  'reverse',
  'draw2',
  'wild',
  'wild4',
  'bomb',
  'storm',
];

export const DEFAULT_CONFIG = {
  botCount: 1,
  difficulty: 'medium',
  mode: 'single',
  stacking: true,
  combos: true,
  enabledSpecials: { ...DEFAULT_ENABLED_SPECIALS },
};
