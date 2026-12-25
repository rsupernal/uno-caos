import assert from 'node:assert/strict';
import test from 'node:test';

import { buildBotComboForCard, chooseTurnAction } from '../src/ai/botAI.js';
import { BotMemory } from '../src/ai/botMemory.js';
import { makeCard } from '../src/engine/deck.js';
import { GameEngine } from '../src/engine/gameEngine.js';
import { canComboCards, canPlayCombo, getComboPartners } from '../src/engine/rules.js';

function createSeededRng(seed = 99) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function setupState(engine, overrides) {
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

test('Combo de números iguais: última carta define a cor ativa e emite eventos combo_played + card_played', () => {
  const engine = new GameEngine({ botCount: 1, combos: true }, createSeededRng(101));
  const r7 = makeCard('red', 'number', 7);
  const b7 = makeCard('blue', 'number', 7);
  const g7 = makeCard('green', 'number', 7);
  const leftover = makeCard('yellow', 'number', 2);

  engine.players[0].hand = [r7, b7, g7, leftover];
  engine.players[1].hand = [makeCard('green', 'number', 1), makeCard('blue', 'number', 3)];
  setupState(engine, {
    discardPile: [makeCard('red', 'number', 4)],
    activeColor: 'red',
  });

  const events = [];
  engine.subscribe((ev) => events.push(ev));

  assert.equal(engine.canPlayerPlayCombo(0, [r7.id, b7.id, g7.id]), true);
  const res = engine.playCombo(0, [r7.id, b7.id, g7.id]);
  assert.equal(res.ok, true);
  assert.equal(res.comboCount, 3);
  assert.equal(engine.state.activeColor, 'green');
  assert.equal(engine.getTopCard().id, g7.id);
  assert.equal(engine.players[0].hand.length, 1);

  const comboEv = events.find((e) => e.type === 'combo_played');
  assert.ok(comboEv);
  assert.equal(comboEv.count, 3);

  const playedEvs = events.filter((e) => e.type === 'card_played');
  assert.equal(playedEvs.length, 3);
  assert.deepEqual(
    playedEvs.map((e) => [e.comboIndex, e.comboTotal]),
    [
      [0, 3],
      [1, 3],
      [2, 3],
    ]
  );
  assert.ok(events.some((e) => e.type === 'uno_alert' && e.playerIndex === 0));
});

test('Combo de +2 acumula +4 direto e empilha múltiplos +2 sobre ataque pendente', () => {
  const engine = new GameEngine({ botCount: 1, combos: true, stacking: true }, createSeededRng(102));
  const d2r = makeCard('red', 'draw2');
  const d2b = makeCard('blue', 'draw2');
  const d2g = makeCard('green', 'draw2');
  const d2y = makeCard('yellow', 'draw2');

  engine.players[0].hand = [d2r, d2b, makeCard('yellow', 'number', 1)];
  engine.players[1].hand = [d2g, d2y, makeCard('red', 'number', 2)];
  setupState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
  });

  // Humano joga combo 2x +2 -> pendingDraw = 4
  assert.equal(engine.playCombo(0, [d2r.id, d2b.id]).ok, true);
  assert.equal(engine.state.pendingDraw, 4);
  assert.equal(engine.state.activeColor, 'blue');
  assert.equal(engine.state.currentPlayerIndex, 1);

  // Robô empilha combo 2x +2 -> pendingDraw = 8
  assert.equal(engine.playCombo(1, [d2g.id, d2y.id]).ok, true);
  assert.equal(engine.state.pendingDraw, 8);
  assert.equal(engine.state.activeColor, 'yellow');
  assert.equal(engine.state.currentPlayerIndex, 0);
});

test('Combo de +4 acumula +8 e abre escolha de cor uma única vez', () => {
  const engine = new GameEngine({ botCount: 1, combos: true }, createSeededRng(103));
  const w4a = makeCard('wild', 'wild4', null, true);
  const w4b = makeCard('wild', 'wild4', null, true);
  engine.players[0].hand = [w4a, w4b, makeCard('blue', 'number', 4)];
  setupState(engine, {
    discardPile: [makeCard('red', 'number', 3)],
    activeColor: 'red',
  });

  assert.equal(engine.playCombo(0, [w4a.id, w4b.id]).ok, true);
  assert.equal(engine.state.pendingDraw, 8);
  assert.equal(engine.state.pendingDrawType, 'wild4');
  assert.equal(engine.state.phase, 'AWAITING_COLOR');
  assert.equal(engine.chooseColor(0, 'blue').ok, true);
  assert.equal(engine.state.activeColor, 'blue');
  assert.equal(engine.state.currentPlayerIndex, 1);
});

test('Combo de Pular em 3 jogadores pula os 2 adversários e devolve a vez ao jogador', () => {
  const engine = new GameEngine({ botCount: 2, combos: true }, createSeededRng(104));
  const sk1 = makeCard('red', 'skip');
  const sk2 = makeCard('blue', 'skip');
  engine.players[0].hand = [sk1, sk2, makeCard('blue', 'number', 9)];
  setupState(engine, {
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
  });

  const skipped = [];
  engine.subscribe((e) => {
    if (e.type === 'player_skipped') skipped.push(e.skippedIndex);
  });

  assert.equal(engine.playCombo(0, [sk1.id, sk2.id]).ok, true);
  assert.deepEqual(skipped, [1, 2]);
  assert.equal(engine.state.currentPlayerIndex, 0);
  assert.equal(engine.state.activeColor, 'blue');
});

test('Combo de Tormenta de Cor descarta todas as cartas de ambas as cores e pode vencer direto', () => {
  const engine = new GameEngine({ botCount: 1, combos: true }, createSeededRng(105));
  const stR = makeCard('red', 'storm');
  const stB = makeCard('blue', 'storm');
  engine.players[0].hand = [
    stR,
    stB,
    makeCard('red', 'number', 2),
    makeCard('blue', 'number', 8),
    makeCard('blue', 'skip'),
  ];
  setupState(engine, {
    discardPile: [makeCard('red', 'number', 5)],
    activeColor: 'red',
  });

  assert.equal(engine.playCombo(0, [stR.id, stB.id]).ok, true);
  assert.equal(engine.players[0].hand.length, 0);
  assert.equal(engine.state.phase, 'MATCH_OVER');
  assert.equal(engine.matchWinnerIndex, 0);
});

test('Combo respeita Cadeado de Cor, desarme/tick único da Bomba e toggle combos: false', () => {
  const engine = new GameEngine({ botCount: 1, combos: true }, createSeededRng(106));
  const g7a = makeCard('green', 'number', 7);
  const g7b = makeCard('green', 'number', 7);
  const r7 = makeCard('red', 'number', 7);

  engine.players[0].hand = [g7a, g7b, r7, makeCard('blue', 'number', 1)];
  setupState(engine, {
    discardPile: [makeCard('green', 'number', 3)],
    activeColor: 'green',
    colorLock: { color: 'green', turnsRemaining: 4 },
    bomb: { active: true, count: 2, color: 'green', armedByIndex: 1 },
  });

  // Com cadeado verde, não pode misturar 7 vermelho no combo
  assert.equal(engine.canPlayerPlayCombo(0, [g7a.id, r7.id]), false);
  // Mas pode combar dois 7 verdes — e o 7 verde desarma a bomba!
  assert.equal(engine.canPlayerPlayCombo(0, [g7a.id, g7b.id]), true);
  assert.equal(engine.playCombo(0, [g7a.id, g7b.id]).ok, true);
  assert.equal(engine.state.bomb, null);

  // Com combos: false, combo é rejeitado
  const engineNoCombo = new GameEngine({ botCount: 1, combos: false }, createSeededRng(107));
  const n1 = makeCard('red', 'number', 5);
  const n2 = makeCard('blue', 'number', 5);
  engineNoCombo.players[0].hand = [n1, n2, makeCard('green', 'number', 1)];
  setupState(engineNoCombo, {
    discardPile: [makeCard('red', 'number', 9)],
    activeColor: 'red',
  });
  assert.equal(engineNoCombo.canPlayerPlayCombo(0, [n1.id, n2.id]), false);
  assert.equal(engineNoCombo.playCombo(0, [n1.id, n2.id]).ok, false);
});

test('Combo após compra contínua (AWAITING_DRAWN_DECISION) e rejeição de cartas não-combáveis', () => {
  const engine = new GameEngine({ botCount: 1, combos: true }, createSeededRng(108));
  const hand7 = makeCard('blue', 'number', 7);
  const drawn7 = makeCard('red', 'number', 7);
  const v1 = makeCard('wild', 'vortex', null, true);
  const v2 = makeCard('wild', 'vortex', null, true);

  engine.players[0].hand = [hand7, v1, v2];
  setupState(engine, {
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
    drawPile: [drawn7],
  });

  // Especiais de fluxo único (vortex) não são combáveis
  assert.equal(canComboCards(v1, v2, engine.getPublicView(0)), false);
  assert.equal(canPlayCombo([v1, v2], engine.getPublicView(0)), false);

  // Compra contínua puxa red 7 -> pode combar direto [drawn7, hand7]!
  const drawRes = engine.drawContinuous(0);
  assert.equal(drawRes.ok, true);
  assert.equal(engine.state.phase, 'AWAITING_DRAWN_DECISION');
  assert.equal(engine.canPlayerPlayCombo(0, [drawn7.id, hand7.id]), true);
  assert.equal(engine.playCombo(0, [drawn7.id, hand7.id]).ok, true);
  assert.equal(engine.state.activeColor, 'blue');
});

test('IA Mestre ordena combo para terminar na cor ausente do adversário e usa play_combo', () => {
  const engine = new GameEngine({ botCount: 1, combos: true, difficulty: 'master' }, createSeededRng(109));
  const r4 = makeCard('red', 'number', 4);
  const y4 = makeCard('yellow', 'number', 4);
  const b4 = makeCard('blue', 'number', 4);
  const y9 = makeCard('yellow', 'number', 9);
  engine.players[1].hand = [r4, y4, b4, y9];
  setupState(engine, {
    currentPlayerIndex: 1,
    discardPile: [makeCard('red', 'number', 2)],
    activeColor: 'red',
  });

  const mem = new BotMemory(2);
  mem.observeEvent({
    type: 'cards_drawn',
    playerIndex: 0,
    reason: 'continuous',
    activeColor: 'blue',
  });

  const pub = engine.getPublicView(1);
  const partners = getComboPartners(r4, pub.myHand, pub);
  assert.equal(partners.length, 2);

  const orderedIds = buildBotComboForCard(r4, pub, pub.myHand, mem, 'master', createSeededRng(1));
  assert.equal(orderedIds.length, 3);
  assert.equal(orderedIds[0], r4.id);
  // Blue é void color do humano (+35) > Yellow (1 carta restante = +12) -> blue fica por último!
  assert.equal(orderedIds[2], b4.id);

  const action = chooseTurnAction(pub, pub.myHand, mem, 'master', createSeededRng(2));
  assert.equal(action.action, 'play_combo');
  assert.equal(action.cardIds.length, 3);
});
