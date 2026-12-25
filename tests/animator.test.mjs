import assert from 'node:assert/strict';
import test from 'node:test';

import { CardAnimator } from '../src/ui/animator.js';

function createMockElement(tagName, { withAnimate = true } = {}) {
  const el = {
    tagName: tagName.toUpperCase(),
    className: '',
    innerHTML: '',
    children: [],
    parentNode: null,
    style: {
      props: {},
      setProperty(k, v) {
        this.props[k] = v;
      },
    },
    classList: {
      _set: new Set(),
      add(...cls) {
        cls.forEach((c) => this._set.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => this._set.delete(c));
      },
      contains(c) {
        return this._set.has(c);
      },
    },
    get firstChild() {
      return this.children[0] || null;
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    getBoundingClientRect() {
      return { left: 100, top: 100, width: 96, height: 142 };
    },
  };

  if (withAnimate) {
    el.animate = (_keyframes, opts = {}) => {
      const dur = Math.max(5, Math.min(opts.duration || 20, 40));
      let rejectFn;
      let timerId;
      const finished = new Promise((resolve, reject) => {
        rejectFn = reject;
        timerId = setTimeout(() => resolve(anim), dur);
      });
      const anim = {
        cancelled: false,
        finished,
        cancel() {
          this.cancelled = true;
          clearTimeout(timerId);
          rejectFn(new Error('AbortError'));
        },
      };
      return anim;
    };
  }

  return el;
}

function createMockDoc(options = {}) {
  return {
    createElement(tag) {
      return createMockElement(tag, options);
    },
  };
}

const RECT_A = { left: 40, top: 420, width: 96, height: 142 };
const RECT_B = { left: 320, top: 200, width: 96, height: 142 };

test('CardAnimator.flyCard anima voo 3D, chama callbacks em ordem e limpa o layer', async () => {
  const doc = createMockDoc({ withAnimate: true });
  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 0.1,
    isReduced: () => false,
  });

  const order = [];
  const ok = await animator.flyCard({
    card: { id: 'c_1', color: 'red', type: 'number', value: 7, isWild: false },
    fromRect: RECT_A,
    toRect: RECT_B,
    startFace: 'back',
    endFace: 'front',
    duration: 200,
    onStart: () => order.push('start'),
    onMidFlip: () => order.push('flip'),
    onLand: () => order.push('land'),
  });

  assert.equal(ok, true);
  assert.deepEqual(order, ['start', 'flip', 'land']);
  assert.equal(layer.children.length, 0);
  assert.equal(animator.activeAnimations.size, 0);
  assert.equal(animator.activeTimers.size, 0);
});

test('CardAnimator.flyCard faz fallback limpo quando rects são 0x0 ou ausentes', async () => {
  const doc = createMockDoc({ withAnimate: true });
  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, { doc, getSpeedScale: () => 1 });

  let landed = 0;
  const okZero = await animator.flyCard({
    fromRect: { left: 0, top: 0, width: 0, height: 0 },
    toRect: RECT_B,
    onLand: () => {
      landed += 1;
    },
  });
  const okNull = await animator.flyCard({
    fromRect: null,
    toRect: null,
    onLand: () => {
      landed += 1;
    },
  });

  assert.equal(okZero, true);
  assert.equal(okNull, true);
  assert.equal(landed, 2);
  assert.equal(layer.children.length, 0);
});

test('CardAnimator funciona graciosamente quando Element.animate não existe (reduced/fallback)', async () => {
  const doc = createMockDoc({ withAnimate: false });
  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 0.5,
    isReduced: () => true,
  });

  let landed = false;
  const ok = await animator.flyCard({
    card: { id: 'c_2', color: 'blue', type: 'skip', value: null, isWild: false },
    fromRect: RECT_A,
    toRect: RECT_B,
    duration: 180,
    onLand: () => {
      landed = true;
    },
  });

  assert.equal(ok, true);
  assert.equal(landed, true);
  assert.equal(layer.children.length, 0);
});

test('CardAnimator.cancelAll interrompe voos em andamento, limpa DOM e impede callbacks obsoletos', async () => {
  const doc = createMockDoc({ withAnimate: true });
  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 1.0,
    isReduced: () => false,
  });

  let landedAfterCancel = false;
  const flightPromise = animator.flyCard({
    card: { id: 'c_3', color: 'green', type: 'draw2', value: null, isWild: false },
    fromRect: RECT_A,
    toRect: RECT_B,
    startFace: 'back',
    endFace: 'front',
    duration: 600,
    onLand: () => {
      landedAfterCancel = true;
    },
  });

  assert.equal(layer.children.length, 1);
  animator.cancelAll();

  const result = await flightPromise;
  assert.equal(result, false);
  assert.equal(landedAfterCancel, false);
  assert.equal(layer.children.length, 0);
  assert.equal(animator.activeAnimations.size, 0);
  assert.equal(animator.activeTimers.size, 0);
});

test('CardAnimator.animateDrawSequence anima carta a carta e dispara reshuffle no índice exato', async () => {
  const doc = createMockDoc({ withAnimate: true });
  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 0.1,
    isReduced: () => false,
  });

  const timeline = [];
  const cards = [
    { id: 'd1', color: 'red', type: 'number', value: 1, isWild: false },
    { id: 'd2', color: 'yellow', type: 'number', value: 2, isWild: false },
    { id: 'd3', color: 'green', type: 'number', value: 3, isWild: false },
  ];

  const ok = await animator.animateDrawSequence({
    cards,
    isHuman: true,
    reshuffledAt: [{ index: 1, recycledCount: 12 }],
    getDeckRect: () => RECT_A,
    getTargetRect: () => RECT_B,
    getDiscardRect: () => RECT_B,
    onReshuffle: (cnt) => timeline.push(`reshuffle:${cnt}`),
    onCardLaunch: (c) => timeline.push(`launch:${c.id}`),
    onCardLand: (c) => timeline.push(`land:${c.id}`),
  });

  assert.equal(ok, true);
  assert.ok(timeline.includes('reshuffle:12'));
  assert.ok(timeline.indexOf('land:d1') < timeline.indexOf('reshuffle:12'));
  assert.ok(timeline.indexOf('reshuffle:12') < timeline.indexOf('launch:d2'));
  assert.ok(timeline.includes('land:d3'));
  assert.equal(layer.children.length, 0);
});

test('CardAnimator.flyCard preserva proporção canônica da carta mesmo com rects largos de .opp-fan (145x52)', async () => {
  const doc = createMockDoc({ withAnimate: true });
  const layer = doc.createElement('div');
  const capturedSizes = [];

  const origAppend = layer.appendChild.bind(layer);
  layer.appendChild = (child) => {
    if (child.className && child.className.includes('flying-card-wrap')) {
      capturedSizes.push({
        w: parseFloat(child.style.width),
        h: parseFloat(child.style.height),
      });
    }
    return origAppend(child);
  };

  const oppFanA = { left: 40, top: 80, width: 145, height: 52 };
  const oppFanB = { left: 420, top: 80, width: 145, height: 52 };
  const discardRect = { left: 320, top: 200, width: 92, height: 136 };

  // Sem getCardSize explícito: Bot -> Descarte e Bot -> Bot Gift
  const animatorDefault = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 0.1,
    isReduced: () => false,
  });

  await animatorDefault.flyCard({
    card: { id: 'b1', color: 'blue', type: 'number', value: 5, isWild: false },
    fromRect: oppFanA,
    toRect: discardRect,
    startFace: 'back',
    endFace: 'front',
    duration: 180,
  });

  await animatorDefault.flyCard({
    card: null,
    fromRect: oppFanA,
    toRect: oppFanB,
    startFace: 'back',
    endFace: 'back',
    duration: 180,
  });

  // Com getCardSize mobile (74x110): Bot -> Bot Gift
  const animatorMobile = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 0.1,
    isReduced: () => false,
    getCardSize: () => ({ width: 74, height: 110 }),
  });

  await animatorMobile.flyCard({
    card: null,
    fromRect: { left: 10, top: 40, width: 113, height: 38 },
    toRect: { left: 200, top: 40, width: 113, height: 38 },
    startFace: 'back',
    endFace: 'back',
    duration: 180,
  });

  assert.equal(capturedSizes.length, 3);
  for (const { w, h } of capturedSizes) {
    const ratio = w / h;
    assert.ok(w <= 100, `Largura distorcida detectada: ${w}px`);
    assert.ok(
      ratio >= 0.62 && ratio <= 0.74,
      `Proporção fora da faixa 0.62..0.74: ${w}x${h} (ratio=${ratio.toFixed(3)})`
    );
  }
  assert.deepEqual(capturedSizes[2], { w: 74, h: 110 });
  assert.equal(layer.children.length, 0);
});

test('CardAnimator.animateDrawSequence (>12 cartas) mantém ordem estrita 0..14 em onCardLand e chama onDeckKick 15 vezes', async () => {
  const doc = createMockDoc({ withAnimate: true });
  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 0.1,
    isReduced: () => false,
  });

  const cards = Array.from({ length: 15 }, (_, idx) => ({
    id: `ov_${idx}`,
    color: 'red',
    type: 'number',
    value: idx % 10,
    isWild: false,
  }));

  const kicked = [];
  const landed = [];

  const ok = await animator.animateDrawSequence({
    cards,
    isHuman: true,
    getDeckRect: () => RECT_A,
    getTargetRect: () => RECT_B,
    getDiscardRect: () => RECT_B,
    onDeckKick: (idx) => kicked.push(idx),
    onCardLand: (_card, idx) => landed.push(idx),
  });

  const expectedOrder = Array.from({ length: 15 }, (_, idx) => idx);
  assert.equal(ok, true);
  assert.deepEqual(kicked, expectedOrder);
  assert.deepEqual(landed, expectedOrder);
  assert.equal(layer.children.length, 0);
});

test('CardAnimator.animateStorm aguarda o ripple radial e resolve sem nós ativos remanescentes', async () => {
  const doc = createMockDoc({ withAnimate: true });
  // Preserva duração proporcional no mock para garantir que 560ms > 380ms
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    el.animate = (_keyframes, opts = {}) => {
      const dur = Math.max(5, Math.round((opts.duration || 20) * 0.15));
      let rejectFn;
      let timerId;
      const finished = new Promise((resolve, reject) => {
        rejectFn = reject;
        timerId = setTimeout(() => resolve(anim), dur);
      });
      const anim = {
        cancelled: false,
        finished,
        cancel() {
          this.cancelled = true;
          clearTimeout(timerId);
          rejectFn(new Error('AbortError'));
        },
      };
      return anim;
    };
    return el;
  };

  const layer = doc.createElement('div');
  const animator = new CardAnimator(layer, {
    doc,
    getSpeedScale: () => 1.0,
    isReduced: () => false,
  });

  const ok = await animator.animateStorm({
    cards: [{ id: 's1', color: 'green', type: 'number', value: 4, isWild: false }],
    color: 'green',
    fromRect: RECT_A,
    toRect: RECT_B,
    fromHuman: true,
  });

  assert.equal(ok, true);
  assert.equal(layer.children.length, 0);
  assert.equal(animator.activeAnimations.size, 0);
  assert.equal(animator.activeElements.size, 0);
});

