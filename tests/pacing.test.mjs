import assert from 'node:assert/strict';
import test from 'node:test';

import {
  bellRandom,
  computeBotDelay,
  computeDrawCardStagger,
  computeInterTurnBeat,
  getEffectiveSpeedScale,
  isReducedMotion,
  scaleAnimDuration,
} from '../src/ui/pacing.js';

function createSeededPacingRng(seed = 101) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function stats(values) {
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    mean,
    stddev: Math.sqrt(variance),
    distinct: new Set(values).size,
  };
}

test('pacing.js é seguro em Node sem window/DOM', () => {
  assert.equal(isReducedMotion(), false);
  assert.equal(getEffectiveSpeedScale(), 1.0);
  assert.equal(scaleAnimDuration(400, 1.0), 400);
  assert.equal(scaleAnimDuration(400, 0.5), 200);
  assert.equal(scaleAnimDuration(0, 1.0), 0);
});

test('bellRandom respeita limites, é determinístico com RNG e produz distribuição variada', () => {
  const rng1 = createSeededPacingRng(42);
  const rng2 = createSeededPacingRng(42);
  const s1 = Array.from({ length: 120 }, () => bellRandom(900, 1600, rng1));
  const s2 = Array.from({ length: 120 }, () => bellRandom(900, 1600, rng2));

  assert.deepEqual(s1, s2);
  const st = stats(s1);
  assert.ok(st.min >= 900 && st.max <= 1600, `Limites violados: ${st.min}..${st.max}`);
  assert.ok(st.stddev > 80, `Esperava variância natural (>80ms), obteve ${st.stddev.toFixed(1)}`);
  assert.ok(st.distinct > 50, `Esperava muitos valores distintos, obteve ${st.distinct}`);
  assert.equal(bellRandom(500, 500, rng1), 500);
});

test('computeBotDelay gera intervalos variados e dentro dos limites em todas as fases', () => {
  const phases = [
    { phase: 'AWAITING_TURN', min: 720, max: 2150 },
    { phase: 'AWAITING_DRAWN_DECISION', min: 580, max: 1380 },
    { phase: 'AWAITING_COLOR', min: 580, max: 1320 },
    { phase: 'AWAITING_GIFT_SELECTION', min: 760, max: 1620 },
    { phase: 'AWAITING_SHIELD_REACTION', min: 680, max: 1500 },
  ];

  for (const spec of phases) {
    const rng = createSeededPacingRng(300 + spec.phase.length);
    const samples = Array.from({ length: 100 }, () =>
      computeBotDelay(
        {
          phase: spec.phase,
          difficulty: 'medium',
          handCount: 5,
          pendingDraw: 0,
          bombCount: null,
          minOpponentHand: 5,
          botIndex: 2,
          speedScale: 1.0,
        },
        rng
      )
    );
    const st = stats(samples);
    assert.ok(
      st.min >= spec.min && st.max <= spec.max,
      `Fase ${spec.phase} fora do clamp [${spec.min}, ${spec.max}]: obteve [${st.min}, ${st.max}]`
    );
    assert.ok(
      st.stddev > 55,
      `Fase ${spec.phase} com pouca variação (stddev=${st.stddev.toFixed(1)})`
    );
    assert.ok(
      st.distinct >= 30,
      `Fase ${spec.phase} pouco variada (${st.distinct} valores distintos)`
    );
  }
});

test('computeBotDelay adapta o ritmo ao contexto (mão grande, alta tensão, 1 carta e personalidade do robô)', () => {
  const sampleMean = (ctx, seed) => {
    const rng = createSeededPacingRng(seed);
    const arr = Array.from({ length: 200 }, () => computeBotDelay({ speedScale: 1.0, ...ctx }, rng));
    return stats(arr).mean;
  };

  const oneCardMean = sampleMean({ phase: 'AWAITING_TURN', handCount: 1, botIndex: 2 }, 10);
  const normalMean = sampleMean({ phase: 'AWAITING_TURN', handCount: 5, botIndex: 2 }, 10);
  const tenseLargeMean = sampleMean(
    {
      phase: 'AWAITING_TURN',
      difficulty: 'master',
      handCount: 9,
      pendingDraw: 4,
      bombCount: 1,
      minOpponentHand: 1,
      botIndex: 2,
    },
    10
  );

  assert.ok(
    oneCardMean < normalMean - 80,
    `Esperava 1 carta (${oneCardMean.toFixed(0)}ms) mais rápido que turno normal (${normalMean.toFixed(0)}ms)`
  );
  assert.ok(
    tenseLargeMean > normalMean + 250,
    `Esperava mesa tensa (${tenseLargeMean.toFixed(0)}ms) mais reflexiva que normal (${normalMean.toFixed(0)}ms)`
  );

  const bot1Mean = sampleMean({ phase: 'AWAITING_TURN', handCount: 5, botIndex: 1 }, 20);
  const bot3Mean = sampleMean({ phase: 'AWAITING_TURN', handCount: 5, botIndex: 3 }, 20);
  assert.ok(
    bot3Mean > bot1Mean + 100,
    `Esperava personalidades distintas entre Robô 1 (${bot1Mean.toFixed(0)}ms) e Robô 3 (${bot3Mean.toFixed(0)}ms)`
  );

  // Speed scale clamping
  const fast = computeBotDelay({ phase: 'AWAITING_TURN', speedScale: 0.01 }, createSeededPacingRng(9));
  const slow = computeBotDelay({ phase: 'AWAITING_TURN', speedScale: 5.0 }, createSeededPacingRng(9));
  assert.ok(fast >= 40 && fast <= 150, `Fast clamp inesperado: ${fast}`);
  assert.ok(slow >= 1400 && slow <= 4300, `Slow clamp inesperado: ${slow}`);
});

test('computeInterTurnBeat e computeDrawCardStagger escalam corretamente', () => {
  const rng = createSeededPacingRng(55);
  const botToBot = Array.from({ length: 60 }, () => computeInterTurnBeat(true, true, rng, 1.0));
  const humanToBot = Array.from({ length: 60 }, () => computeInterTurnBeat(false, true, rng, 1.0));
  assert.ok(stats(botToBot).mean > stats(humanToBot).mean);
  assert.ok(stats(botToBot).stddev > 15);

  const s2 = computeDrawCardStagger(2, 1.0);
  const s5 = computeDrawCardStagger(5, 1.0);
  const s8 = computeDrawCardStagger(8, 1.0);
  const s12 = computeDrawCardStagger(12, 1.0);
  assert.ok(s2 > s5 && s5 > s8 && s8 > s12, `Esperava stagger decrescente: ${s2}, ${s5}, ${s8}, ${s12}`);
  assert.ok(computeDrawCardStagger(4, 0.2) < s5);
});

test('pacing.js resiste a entradas hostis (chaves de protótipo, RNG NaN e duração Infinity)', () => {
  const protoKeys = ['toString', 'valueOf', 'constructor', '__proto__'];
  for (const key of protoKeys) {
    const dPhase = computeBotDelay({ phase: key, speedScale: 1.0 }, createSeededPacingRng(7));
    const dBot = computeBotDelay(
      { phase: 'AWAITING_TURN', botIndex: key, speedScale: 1.0 },
      createSeededPacingRng(7)
    );
    assert.ok(Number.isFinite(dPhase) && dPhase >= 40, `phase=${key} gerou ${dPhase}`);
    assert.ok(Number.isFinite(dBot) && dBot >= 40, `botIndex=${key} gerou ${dBot}`);
  }

  const nanRng = () => NaN;
  const undefRng = () => undefined;
  assert.equal(bellRandom(500, 1000, nanRng), 750);
  assert.equal(bellRandom(500, 1000, undefRng), 750);

  const dNanRng = computeBotDelay({ phase: 'AWAITING_TURN', speedScale: 1.0 }, nanRng);
  assert.ok(Number.isFinite(dNanRng) && dNanRng >= 720 && dNanRng <= 2150);

  assert.equal(scaleAnimDuration(Infinity, 1), 0);
  assert.equal(scaleAnimDuration(-Infinity, 1), 0);
  assert.equal(scaleAnimDuration(NaN, 1), 0);
  assert.equal(scaleAnimDuration(-50, 1), 0);
});

