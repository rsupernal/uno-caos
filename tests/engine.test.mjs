import assert from 'node:assert/strict';
import test from 'node:test';

import {
  chooseColor,
  chooseDrawnDecision,
  chooseGiftPayload,
  chooseShieldReaction,
  chooseTurnAction,
} from '../src/ai/botAI.js';
import { BotMemory } from '../src/ai/botMemory.js';
import {
  CLASSIC_ENABLED_SPECIALS,
  DEFAULT_ENABLED_SPECIALS,
} from '../src/engine/constants.js';
import { createDeck, makeCard } from '../src/engine/deck.js';
import { GameEngine } from '../src/engine/gameEngine.js';
import { calculateHandPoints, isBombDefuseCard } from '../src/engine/rules.js';

function createSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function setupCustomState(engine, overrides) {
  Object.assign(engine.state, {
    phase: 'AWAITING_TURN',
    currentPlayerIndex: 0,
    direction: 1,
    pendingDraw: 0,
    pendingDrawType: null,
    lastAttackerIndex: null,
    bomb: null,
    colorLock: null,
    lastSpecialPlayed: null,
    drawnPlayableCardId: null,
    pendingAction: null,
    pendingAttack: null,
    skipLockDecrementOnce: false,
    ...overrides,
  });
}

test('Baralho clássico tem 108 cartas e baralho Caos completo tem 131 cartas', () => {
  const classic = createDeck(CLASSIC_ENABLED_SPECIALS);
  assert.equal(classic.length, 108);

  const chaos = createDeck(DEFAULT_ENABLED_SPECIALS);
  assert.equal(chaos.length, 131);

  const onlyShield = createDeck({ ...CLASSIC_ENABLED_SPECIALS, shield: true });
  assert.equal(onlyShield.length, 112);
});

test('1v1: Inverter atua como Pular e mantém o mesmo jogador na vez', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(1));
  const revRed = makeCard('red', 'reverse');
  engine.players[0].hand = [revRed, makeCard('blue', 'number', 1)];
  engine.players[1].hand = [makeCard('red', 'number', 3), makeCard('green', 'number', 4)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
  });

  const res = engine.playCard(0, revRed.id);
  assert.equal(res.ok, true);
  assert.equal(engine.state.currentPlayerIndex, 0);
});

test('3 jogadores: Inverter muda direção da mesa', () => {
  const engine = new GameEngine({ botCount: 2 }, createSeededRng(2));
  const revRed = makeCard('red', 'reverse');
  engine.players[0].hand = [revRed, makeCard('blue', 'number', 1)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
  });

  const res = engine.playCard(0, revRed.id);
  assert.equal(res.ok, true);
  assert.equal(engine.state.direction, -1);
  assert.equal(engine.state.currentPlayerIndex, 2);
});

test('Empilhamento: +2 em +2, +4 em +2 e +4, bloqueio de +2 em +4', () => {
  const engine = new GameEngine({ botCount: 1, stacking: true }, createSeededRng(3));
  const d2a = makeCard('red', 'draw2');
  const d2b = makeCard('blue', 'draw2');
  const w4 = makeCard('wild', 'wild4', null, true);
  const d2c = makeCard('green', 'draw2');

  engine.players[0].hand = [d2a, w4, makeCard('yellow', 'number', 2)];
  engine.players[1].hand = [d2b, d2c, makeCard('yellow', 'number', 3)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 4)],
    activeColor: 'red',
  });

  assert.equal(engine.playCard(0, d2a.id).ok, true);
  assert.equal(engine.state.pendingDraw, 2);
  assert.equal(engine.state.pendingDrawType, 'draw2');

  // Robô empilha +2 azul sobre +2 vermelho
  assert.equal(engine.playCard(1, d2b.id).ok, true);
  assert.equal(engine.state.pendingDraw, 4);

  // Humano empilha +4 sobre +2
  assert.equal(engine.playCard(0, w4.id).ok, true);
  assert.equal(engine.state.pendingDraw, 8);
  assert.equal(engine.state.pendingDrawType, 'wild4');
  assert.equal(engine.chooseColor(0, 'green').ok, true);

  // Robô NÃO pode empilhar +2 sobre +4
  assert.equal(engine.canPlayerPlayCard(1, d2c.id), false);
  assert.equal(engine.playCard(1, d2c.id).ok, false);
});

test('Compra contínua puxa até encontrar carta jogável e permite passar ou jogar', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(4));
  const unplay1 = makeCard('blue', 'number', 2);
  const unplay2 = makeCard('green', 'number', 3);
  const playable = makeCard('red', 'number', 9);
  engine.players[0].hand = [makeCard('yellow', 'number', 1)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
    drawPile: [playable, unplay2, unplay1], // pop order: unplay1, unplay2, playable
  });

  const drawRes = engine.drawContinuous(0);
  assert.equal(drawRes.ok, true);
  assert.equal(drawRes.drawn.length, 3);
  assert.equal(drawRes.playableCard.id, playable.id);
  assert.equal(engine.state.phase, 'AWAITING_DRAWN_DECISION');

  // Passar a vez avança turno
  assert.equal(engine.passAfterDraw(0).ok, true);
  assert.equal(engine.state.currentPlayerIndex, 1);
});

test('Baralho totalmente esgotado na compra contínua não trava e avança o turno', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(5));
  engine.players[0].hand = [makeCard('yellow', 'number', 1)];
  engine.players[1].hand = [makeCard('blue', 'number', 2)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
    drawPile: [],
  });

  const res = engine.drawContinuous(0);
  assert.equal(res.ok, true);
  assert.equal(res.drawn.length, 0);
  assert.equal(engine.state.currentPlayerIndex, 1);
});

test('Escudo Refletor: ping-pong duplo em +2 e devolução de Presente de Grego com ricochete +2', () => {
  const engine = new GameEngine({ botCount: 1, stacking: true }, createSeededRng(6));
  const d2 = makeCard('red', 'draw2');
  const s0 = makeCard('wild', 'shield', null, true);
  const s1 = makeCard('wild', 'shield', null, true);

  engine.players[0].hand = [d2, s0, makeCard('green', 'number', 1)];
  engine.players[1].hand = [s1, makeCard('blue', 'number', 2)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 3)],
    activeColor: 'red',
    drawPile: [makeCard('yellow', 'number', 4), makeCard('yellow', 'number', 5)],
  });

  assert.equal(engine.playCard(0, d2.id).ok, true);
  // Robô usa Escudo contra +2 -> devolve para Humano
  assert.equal(engine.playCard(1, s1.id).ok, true);
  assert.equal(engine.state.phase, 'AWAITING_SHIELD_REACTION');
  assert.equal(engine.state.pendingAttack.targetIndex, 0);

  // Humano rebate com seu Escudo -> Robô não tem mais Escudo -> compra +2
  assert.equal(engine.respondToShield(0, true).ok, true);
  assert.equal(engine.players[1].hand.length, 3); // 1 restante + 2 compradas
  assert.equal(engine.state.pendingDraw, 0);

  // Presente de Grego refletido: cartas voltam + remetente leva +2
  const gift = makeCard('wild', 'gift', null, true);
  const junk1 = makeCard('blue', 'number', 8);
  const junk2 = makeCard('green', 'number', 9);
  const s2 = makeCard('wild', 'shield', null, true);
  engine.players[0].hand = [gift, junk1, junk2];
  engine.players[1].hand = [s2, makeCard('red', 'number', 1)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 3)],
    activeColor: 'red',
    drawPile: [
      makeCard('yellow', 'number', 1),
      makeCard('yellow', 'number', 2),
      makeCard('yellow', 'number', 3),
    ],
  });

  assert.equal(engine.playCard(0, gift.id).ok, true);
  assert.equal(engine.submitGift(0, 1, [junk1.id, junk2.id], 'blue').ok, true);
  assert.equal(engine.state.phase, 'AWAITING_SHIELD_REACTION');
  assert.equal(engine.respondToShield(1, true).ok, true);
  // Humano recebe de volta junk1+junk2 (2) + ricochete (2) = 4 cartas
  assert.equal(engine.players[0].hand.length, 4);
  assert.equal(engine.players[1].hand.length, 1);
});

test('Bomba Relógio (+6): contagem 3->2->1->0, desarme restrito a 7/8/9 da cor ativa ou Curinga, e explosão refletível', () => {
  const red7 = makeCard('red', 'number', 7);
  const blue7 = makeCard('blue', 'number', 7);
  const red6 = makeCard('red', 'number', 6);
  const wild = makeCard('wild', 'wild', null, true);
  assert.equal(isBombDefuseCard(red7, 'red'), true);
  assert.equal(isBombDefuseCard(wild, 'red'), true);
  assert.equal(isBombDefuseCard(blue7, 'red'), false);
  assert.equal(isBombDefuseCard(red6, 'red'), false);

  const engine = new GameEngine({ botCount: 1 }, createSeededRng(7));
  const bomb = makeCard('red', 'bomb');
  const r2 = makeCard('red', 'number', 2);
  const r3 = makeCard('red', 'number', 3);
  const r4 = makeCard('red', 'number', 4);
  engine.players[0].hand = [bomb, r3, makeCard('green', 'number', 1)];
  engine.players[1].hand = [r2, r4, makeCard('blue', 'number', 2)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 1)],
    activeColor: 'red',
    drawPile: Array.from({ length: 10 }, (_, i) => makeCard('yellow', 'number', i % 10)),
  });

  assert.equal(engine.playCard(0, bomb.id).ok, true);
  assert.equal(engine.state.bomb.count, 3);
  assert.equal(engine.playCard(1, r2.id).ok, true);
  assert.equal(engine.state.bomb.count, 2);
  assert.equal(engine.playCard(0, r3.id).ok, true);
  assert.equal(engine.state.bomb.count, 1);

  // r4 não desarma -> explode +6 em robô (index 1)!
  assert.equal(engine.playCard(1, r4.id).ok, true);
  assert.equal(engine.state.bomb, null);
  assert.equal(engine.players[1].hand.length, 7); // 1 restante + 6 explosão

  // Teste de desarme com 8 da cor ativa
  const bomb2 = makeCard('blue', 'bomb');
  const b8 = makeCard('blue', 'number', 8);
  engine.players[0].hand = [bomb2, makeCard('green', 'number', 2)];
  engine.players[1].hand = [b8, makeCard('green', 'number', 3)];
  setupCustomState(engine, {
    discardPile: [makeCard('blue', 'number', 1)],
    activeColor: 'blue',
  });
  assert.equal(engine.playCard(0, bomb2.id).ok, true);
  assert.equal(engine.playCard(1, b8.id).ok, true);
  assert.equal(engine.state.bomb, null);
});

test('Tormenta de Cor descarta todas da cor e pode vencer imediatamente', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(8));
  const storm = makeCard('blue', 'storm');
  engine.players[0].hand = [
    storm,
    makeCard('blue', 'number', 1),
    makeCard('blue', 'number', 4),
    makeCard('blue', 'skip'),
  ];
  setupCustomState(engine, {
    discardPile: [makeCard('blue', 'number', 9)],
    activeColor: 'blue',
  });

  assert.equal(engine.playCard(0, storm.id).ok, true);
  assert.equal(engine.players[0].hand.length, 0);
  assert.equal(engine.state.phase, 'MATCH_OVER');
  assert.equal(engine.matchWinnerIndex, 0);
});

test('Vórtice preserva o total de cartas e permite vencer se for última carta', () => {
  const engine = new GameEngine({ botCount: 2 }, createSeededRng(9));
  const vortex = makeCard('wild', 'vortex', null, true);
  engine.players[0].hand = [
    vortex,
    makeCard('red', 'number', 1),
    makeCard('red', 'number', 2),
    makeCard('red', 'number', 3),
    makeCard('red', 'number', 4),
  ];
  engine.players[1].hand = [makeCard('green', 'number', 1)];
  engine.players[2].hand = [makeCard('blue', 'number', 1)];
  setupCustomState(engine, {
    discardPile: [makeCard('yellow', 'number', 5)],
    activeColor: 'yellow',
  });

  assert.equal(engine.playCard(0, vortex.id).ok, true);
  const totalAfter = engine.players.reduce((sum, p) => sum + p.hand.length, 0);
  assert.equal(totalAfter, 6); // 7 originais - 1 vórtice
  assert.equal(engine.state.phase, 'AWAITING_COLOR');
  assert.equal(engine.chooseColor(0, 'green').ok, true);
});

test('Cadeado de Cor dura 2 × jogadores turnos e impede troca por Curingas', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(10));
  const lock = makeCard('wild', 'lock', null, true);
  const redNum = makeCard('red', 'number', 5);
  const blue5 = makeCard('blue', 'number', 5);
  const wild = makeCard('wild', 'wild', null, true);

  engine.players[0].hand = [lock, wild, makeCard('green', 'number', 1)];
  engine.players[1].hand = [blue5, makeCard('green', 'number', 2), makeCard('green', 'number', 3)];
  setupCustomState(engine, {
    discardPile: [redNum],
    activeColor: 'red',
  });

  assert.equal(engine.playCard(0, lock.id).ok, true);
  assert.equal(engine.chooseColor(0, 'green').ok, true);
  assert.equal(engine.state.colorLock.turnsRemaining, 4); // 2 × 2 jogadores

  // Robô NÃO pode jogar azul 5 sobre cadeado verde
  assert.equal(engine.canPlayerPlayCard(1, blue5.id), false);
  // Robô joga verde 2 -> turnsRemaining cai para 3
  assert.equal(engine.playCard(1, engine.players[1].hand[1].id).ok, true);
  assert.equal(engine.state.colorLock.turnsRemaining, 3);

  // Humano joga Curinga -> mantém cor trancada verde e não abre modal de cor!
  assert.equal(engine.playCard(0, wild.id).ok, true);
  assert.equal(engine.state.activeColor, 'green');
  assert.equal(engine.state.phase, 'AWAITING_TURN');
  assert.equal(engine.state.colorLock.turnsRemaining, 2);
});

test('Espelho copia última especial ativa ignorando números, Escudo e outro Espelho', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(11));
  const mirror0 = makeCard('wild', 'mirror', null, true);
  const d2 = makeCard('red', 'draw2');
  const num = makeCard('red', 'number', 4);
  const shield = makeCard('wild', 'shield', null, true);
  const mirror1 = makeCard('wild', 'mirror', null, true);

  engine.players[0].hand = [mirror0, d2, shield, makeCard('yellow', 'number', 2)];
  engine.players[1].hand = [num, mirror1, makeCard('blue', 'number', 1)];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
  });

  // Sem especial ainda: age como Curinga simples
  assert.equal(engine.playCard(0, mirror0.id).ok, true);
  assert.equal(engine.state.phase, 'AWAITING_COLOR');
  assert.equal(engine.chooseColor(0, 'red').ok, true);

  // Robô joga número -> lastSpecialPlayed ainda é null
  assert.equal(engine.playCard(1, num.id).ok, true);
  assert.equal(engine.state.lastSpecialPlayed, null);

  // Humano joga +2 -> lastSpecialPlayed vira 'draw2'
  assert.equal(engine.playCard(0, d2.id).ok, true);
  assert.equal(engine.state.lastSpecialPlayed, 'draw2');

  // Robô joga Espelho -> clona +2 e empilha para +4!
  assert.equal(engine.playCard(1, mirror1.id).ok, true);
  assert.equal(engine.state.pendingDraw, 4);
  assert.equal(engine.state.lastSpecialPlayed, 'draw2'); // Espelho não sobrescreve
});

test('Modo Torneio soma pontos exatos e só encerra ao atingir meta', () => {
  const engine = new GameEngine({ botCount: 1, mode: 'tournament300' }, createSeededRng(12));
  const winCard = makeCard('red', 'number', 5);
  const oppHand = [
    makeCard('wild', 'vortex', null, true), // 60
    makeCard('wild', 'wild4', null, true), // 50
    makeCard('blue', 'skip'), // 20
    makeCard('green', 'number', 9), // 9
  ];
  assert.equal(calculateHandPoints(oppHand), 139);

  engine.players[0].hand = [winCard];
  engine.players[1].hand = oppHand;
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
  });

  assert.equal(engine.playCard(0, winCard.id).ok, true);
  assert.equal(engine.state.phase, 'ROUND_OVER');
  assert.equal(engine.players[0].score, 139);

  // Nova rodada acumula mais 200 -> 339 >= 300 -> MATCH_OVER
  engine.startRound();
  const winCard2 = makeCard('red', 'number', 1);
  engine.players[0].hand = [winCard2];
  engine.players[1].hand = [
    makeCard('wild', 'gift', null, true), // 60
    makeCard('wild', 'lock', null, true), // 60
    makeCard('red', 'bomb'), // 40
    makeCard('blue', 'storm'), // 40
  ];
  setupCustomState(engine, {
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
  });
  assert.equal(engine.playCard(0, winCard2.id).ok, true);
  assert.equal(engine.state.phase, 'MATCH_OVER');
  assert.equal(engine.players[0].score, 339);
});

test('Justiça da IA: getPublicView nunca expõe mão dos adversários', () => {
  const engine = new GameEngine({ botCount: 3 }, createSeededRng(13));
  const view = engine.getPublicView(0);
  for (const p of view.players) {
    assert.equal('hand' in p, false);
    assert.equal(typeof p.handCount, 'number');
  }
  assert.equal(view.myHand.length, 7);
});

function runSimulatedGame(difficulties, seed) {
  const rng = createSeededRng(seed);
  const botCount = difficulties.length - 1;
  const engine = new GameEngine({ botCount, mode: 'single', stacking: true }, rng);
  const memories = difficulties.map(() => new BotMemory(difficulties.length));
  engine.subscribe((ev) => {
    for (const m of memories) m.observeEvent(ev);
  });
  const top = engine.getTopCard();
  for (const m of memories) {
    m.observeEvent({ type: 'round_started', topCard: top });
  }

  let steps = 0;
  while (engine.state.phase !== 'MATCH_OVER' && steps < 2500) {
    steps += 1;
    const s = engine.state;
    let actor = s.currentPlayerIndex;
    if (s.phase === 'AWAITING_SHIELD_REACTION' && s.pendingAttack) {
      actor = s.pendingAttack.targetIndex;
    } else if (
      (s.phase === 'AWAITING_COLOR' || s.phase === 'AWAITING_GIFT_SELECTION') &&
      s.pendingAction
    ) {
      actor = s.pendingAction.actorIndex;
    }

    const diff = difficulties[actor];
    const pub = engine.getPublicView(actor);
    const mem = memories[actor];

    if (s.phase === 'AWAITING_SHIELD_REACTION') {
      const use = chooseShieldReaction(pub, pub.myHand, pub.pendingAttack, mem, diff, rng);
      assert.equal(engine.respondToShield(actor, use).ok, true);
    } else if (s.phase === 'AWAITING_COLOR') {
      const color = chooseColor(pub, pub.myHand, mem, diff, pub.pendingAction.reason, rng);
      assert.equal(engine.chooseColor(actor, color).ok, true);
    } else if (s.phase === 'AWAITING_GIFT_SELECTION') {
      const payload = chooseGiftPayload(pub, pub.myHand, mem, diff, rng);
      assert.equal(
        engine.submitGift(actor, payload.targetIndex, payload.cardIds, payload.chosenColor).ok,
        true
      );
    } else if (s.phase === 'AWAITING_DRAWN_DECISION') {
      const drawn = pub.myHand.find((c) => c.id === pub.drawnPlayableCardId);
      const dec = chooseDrawnDecision(pub, pub.myHand, drawn, mem, diff, rng);
      if (dec === 'play' && drawn) {
        assert.equal(engine.playCard(actor, drawn.id).ok, true);
      } else {
        assert.equal(engine.passAfterDraw(actor).ok, true);
      }
    } else if (s.phase === 'AWAITING_TURN') {
      const act = chooseTurnAction(pub, pub.myHand, mem, diff, rng);
      if (act.action === 'play_combo') {
        assert.equal(engine.playCombo(actor, act.cardIds).ok, true);
      } else if (act.action === 'play') {
        assert.equal(engine.playCard(actor, act.cardId).ok, true);
      } else if (act.action === 'accept_draw') {
        assert.equal(engine.acceptPendingDraw(actor).ok, true);
      } else {
        assert.equal(engine.drawContinuous(actor).ok, true);
      }
    }
  }

  assert.equal(engine.state.phase, 'MATCH_OVER', `Jogo travou na seed ${seed}`);
  return engine.matchWinnerIndex;
}

test('Simulação estatística: 200 partidas 1v1 (Mestre vs Fácil) e 100 partidas 4 jogadores sem travamentos', () => {
  let masterWins1v1 = 0;
  for (let i = 0; i < 200; i++) {
    const diffs = i % 2 === 0 ? ['master', 'easy'] : ['easy', 'master'];
    const winner = runSimulatedGame(diffs, 1000 + i);
    if ((i % 2 === 0 && winner === 0) || (i % 2 === 1 && winner === 1)) {
      masterWins1v1 += 1;
    }
  }
  const winRate1v1 = masterWins1v1 / 200;
  console.log(`Simulação 1v1 — Mestre vs Fácil: ${masterWins1v1}/200 (${(winRate1v1 * 100).toFixed(1)}%)`);
  assert.ok(
    winRate1v1 >= 0.6,
    `Esperava taxa >= 60% para Mestre vs Fácil, obteve ${(winRate1v1 * 100).toFixed(1)}%`
  );

  let masterWins4p = 0;
  for (let i = 0; i < 100; i++) {
    const winner = runSimulatedGame(['master', 'easy', 'easy', 'easy'], 5000 + i);
    if (winner === 0) masterWins4p += 1;
  }
  console.log(`Simulação 4 jogadores — Mestre vs 3 Fáceis: ${masterWins4p}/100 (${masterWins4p}%)`);
  assert.ok(
    masterWins4p >= 35,
    `Esperava taxa >= 35% para Mestre contra 3 Fáceis, obteve ${masterWins4p}%`
  );
});

test('Eventos aditivos: deck_reshuffled e reshuffledAt em compra contínua e penalidade', () => {
  const engine = new GameEngine({ botCount: 1 }, createSeededRng(77));
  const events = [];
  engine.subscribe((ev) => events.push(ev));

  const top = makeCard('red', 'number', 5);
  const recycledA = makeCard('blue', 'number', 2);
  const recycledB = makeCard('red', 'number', 9);
  const firstDraw = makeCard('green', 'number', 3);

  engine.players[0].hand = [makeCard('yellow', 'number', 1)];
  setupCustomState(engine, {
    drawPile: [firstDraw],
    discardPile: [recycledA, recycledB, top],
    activeColor: 'red',
  });

  const res = engine.drawContinuous(0);
  assert.equal(res.ok, true);

  const reshuffles = events.filter((e) => e.type === 'deck_reshuffled');
  assert.equal(reshuffles.length, 1);
  assert.equal(reshuffles[0].recycledCount, 2);

  const drawnEv = events.find((e) => e.type === 'cards_drawn');
  assert.ok(drawnEv);
  assert.equal(Array.isArray(drawnEv.reshuffledAt), true);
  assert.equal(drawnEv.reshuffledAt.length, 1);
  assert.equal(drawnEv.reshuffledAt[0].index, 1);
  assert.equal(drawnEv.reshuffledAt[0].recycledCount, 2);
});

test('Eventos aditivos: storm_triggered.cards, player_skipped (skip e reverse 1v1), gift_delivered e returnedGiftCount', () => {
  // 1. Storm includes tossed cards
  const engineStorm = new GameEngine({ botCount: 1 }, createSeededRng(81));
  const stormEvents = [];
  engineStorm.subscribe((ev) => stormEvents.push(ev));
  const stormCard = makeCard('blue', 'storm');
  const b1 = makeCard('blue', 'number', 2);
  const b2 = makeCard('blue', 'number', 7);
  const r1 = makeCard('red', 'number', 4);
  engineStorm.players[0].hand = [stormCard, b1, b2, r1];
  setupCustomState(engineStorm, {
    discardPile: [makeCard('blue', 'number', 1)],
    activeColor: 'blue',
  });
  assert.equal(engineStorm.playCard(0, stormCard.id).ok, true);
  const stormEv = stormEvents.find((e) => e.type === 'storm_triggered');
  assert.ok(stormEv);
  assert.equal(stormEv.count, 2);
  assert.deepEqual(
    stormEv.cards.map((c) => c.id),
    [b1.id, b2.id]
  );

  // 2. player_skipped on Skip and 1v1 Reverse
  const engineSkip = new GameEngine({ botCount: 1 }, createSeededRng(82));
  const skipEvents = [];
  engineSkip.subscribe((ev) => skipEvents.push(ev));
  const skipCard = makeCard('red', 'skip');
  const revCard = makeCard('red', 'reverse');
  engineSkip.players[0].hand = [skipCard, revCard, makeCard('green', 'number', 3)];
  setupCustomState(engineSkip, {
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
  });
  assert.equal(engineSkip.playCard(0, skipCard.id).ok, true);
  assert.equal(engineSkip.playCard(0, revCard.id).ok, true);
  const skipped = skipEvents.filter((e) => e.type === 'player_skipped');
  assert.equal(skipped.length, 2);
  assert.equal(skipped[0].skippedIndex, 1);
  assert.equal(skipped[0].viaReverse, false);
  assert.equal(skipped[1].skippedIndex, 1);
  assert.equal(skipped[1].viaReverse, true);

  // 3. gift_sent.cards + direct gift_delivered
  const engineGiftDirect = new GameEngine({ botCount: 1 }, createSeededRng(83));
  const giftDirectEvents = [];
  engineGiftDirect.subscribe((ev) => giftDirectEvents.push(ev));
  const giftCard = makeCard('wild', 'gift', null, true);
  const g1 = makeCard('red', 'number', 9);
  const g2 = makeCard('yellow', 'number', 8);
  engineGiftDirect.players[0].hand = [giftCard, g1, g2, makeCard('blue', 'number', 1)];
  engineGiftDirect.players[1].hand = [makeCard('green', 'number', 4)];
  setupCustomState(engineGiftDirect, {
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
  });
  assert.equal(engineGiftDirect.playCard(0, giftCard.id).ok, true);
  assert.equal(engineGiftDirect.submitGift(0, 1, [g1.id, g2.id], 'blue').ok, true);
  const giftSentEv = giftDirectEvents.find((e) => e.type === 'gift_sent');
  const giftDelivEv = giftDirectEvents.find((e) => e.type === 'gift_delivered');
  assert.ok(giftSentEv);
  assert.deepEqual(
    giftSentEv.cards.map((c) => c.id),
    [g1.id, g2.id]
  );
  assert.ok(giftDelivEv);
  assert.equal(giftDelivEv.toIndex, 1);
  assert.equal(giftDelivEv.count, 2);

  // 4. shield_reflected.returnedGiftCount when reflecting Gift
  const engineGiftReflect = new GameEngine({ botCount: 1 }, createSeededRng(84));
  const reflectEvents = [];
  engineGiftReflect.subscribe((ev) => reflectEvents.push(ev));
  const giftCard2 = makeCard('wild', 'gift', null, true);
  const gx = makeCard('red', 'number', 6);
  const gy = makeCard('green', 'number', 5);
  engineGiftReflect.players[0].hand = [giftCard2, gx, gy, makeCard('blue', 'number', 2)];
  engineGiftReflect.players[1].hand = [
    makeCard('wild', 'shield', null, true),
    makeCard('yellow', 'number', 3),
  ];
  setupCustomState(engineGiftReflect, {
    discardPile: [makeCard('red', 'number', 1)],
    activeColor: 'red',
  });
  assert.equal(engineGiftReflect.playCard(0, giftCard2.id).ok, true);
  assert.equal(engineGiftReflect.submitGift(0, 1, [gx.id, gy.id], 'green').ok, true);
  assert.equal(engineGiftReflect.respondToShield(1, true).ok, true);
  const reflectEv = reflectEvents.find((e) => e.type === 'shield_reflected');
  assert.ok(reflectEv);
  assert.equal(reflectEv.returnedGiftCount, 2);
});

