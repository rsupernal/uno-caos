import { COLOR_HEX } from '../engine/constants.js';
import {
  escapeHtml,
  renderCardBackHTML,
  renderCardHTML,
} from './cardRenderer.js';
import {
  computeDrawCardStagger,
  getEffectiveSpeedScale,
  isReducedMotion,
  scaleAnimDuration,
} from './pacing.js';

const ANIMATOR_EASING_FLIGHT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ANIMATOR_EASING_DRAW = 'cubic-bezier(0.2, 0.9, 0.3, 1)';
const ANIMATOR_EASING_SETTLE = 'cubic-bezier(0.34, 1.56, 0.64, 1)';
const ANIMATOR_EASING_FLIP = 'cubic-bezier(0.4, 0, 0.2, 1)';

function isValidAnimatorRect(rect) {
  return Boolean(
    rect &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0
  );
}

function getRectCenter(rect) {
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

export class CardAnimator {
  constructor(layerEl, options = {}) {
    this.layerEl = layerEl || null;
    this.doc =
      options.doc || (typeof document !== 'undefined' ? document : null);
    this.getSpeedScale = options.getSpeedScale || getEffectiveSpeedScale;
    this.isReduced = options.isReduced || isReducedMotion;
    this.getCardSize =
      typeof options.getCardSize === 'function' ? options.getCardSize : null;
    this.activeAnimations = new Set();
    this.activeTimers = new Set();
    this.activeWaiters = new Set();
    this.activeElements = new Set();
    this.generation = 0;
  }

  _resolveCardSize(cardWidth, cardHeight, fromRect, toRect) {
    if (
      Number.isFinite(cardWidth) &&
      cardWidth > 0 &&
      Number.isFinite(cardHeight) &&
      cardHeight > 0
    ) {
      return { width: cardWidth, height: cardHeight };
    }

    if (this.getCardSize) {
      try {
        const size = this.getCardSize();
        if (
          size &&
          Number.isFinite(size.width) &&
          size.width > 0 &&
          Number.isFinite(size.height) &&
          size.height > 0
        ) {
          return { width: size.width, height: size.height };
        }
      } catch {
        // fall through to aspect-checked rect / canonical defaults
      }
    }

    const isCardShaped = (rect) => {
      if (!isValidAnimatorRect(rect)) return false;
      const ratio = rect.width / rect.height;
      return ratio >= 0.58 && ratio <= 0.78;
    };

    if (isCardShaped(toRect)) {
      return { width: toRect.width, height: toRect.height };
    }
    if (isCardShaped(fromRect)) {
      return { width: fromRect.width, height: fromRect.height };
    }

    const isCompact =
      typeof window !== 'undefined' &&
      Number.isFinite(window.innerWidth) &&
      window.innerWidth <= 860;
    return isCompact ? { width: 74, height: 110 } : { width: 92, height: 136 };
  }

  _speedScale() {
    try {
      return this.getSpeedScale();
    } catch {
      return 1.0;
    }
  }

  _reduced() {
    try {
      return Boolean(this.isReduced());
    } catch {
      return false;
    }
  }

  _dur(baseMs) {
    return scaleAnimDuration(baseMs, this._speedScale());
  }

  _wait(ms, gen = this.generation) {
    if (gen !== this.generation) return Promise.resolve(false);
    const delay = Math.max(0, Math.round(Number(ms) || 0));
    if (delay === 0) return Promise.resolve(gen === this.generation);
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        this.activeTimers.delete(tid);
        this.activeWaiters.delete(cancelCb);
        resolve(val);
      };
      const cancelCb = () => {
        clearTimeout(tid);
        done(false);
      };
      const tid = setTimeout(() => done(gen === this.generation), delay);
      this.activeTimers.add(tid);
      this.activeWaiters.add(cancelCb);
    });
  }

  _trackElement(el) {
    if (el) this.activeElements.add(el);
    return el;
  }

  _removeElement(el) {
    if (!el) return;
    this.activeElements.delete(el);
    if (el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }

  _runWaapi(el, keyframes, options, gen = this.generation) {
    if (!el || gen !== this.generation) return Promise.resolve(false);
    if (typeof el.animate !== 'function') {
      const fallbackMs = Math.min(options?.duration || 0, 80);
      return this._wait(fallbackMs, gen);
    }
    let anim;
    try {
      anim = el.animate(keyframes, options);
    } catch {
      return Promise.resolve(gen === this.generation);
    }
    this.activeAnimations.add(anim);
    return Promise.resolve(anim.finished)
      .then(() => gen === this.generation)
      .catch(() => false)
      .finally(() => {
        this.activeAnimations.delete(anim);
      });
  }

  cancelAll() {
    this.generation += 1;

    for (const anim of this.activeAnimations) {
      try {
        anim.cancel();
      } catch {
        // ignore cancelled animation
      }
    }
    this.activeAnimations.clear();

    for (const tid of this.activeTimers) {
      clearTimeout(tid);
    }
    this.activeTimers.clear();

    const waiters = Array.from(this.activeWaiters);
    this.activeWaiters.clear();
    for (const cb of waiters) {
      try {
        cb();
      } catch {
        // ignore
      }
    }

    for (const el of this.activeElements) {
      if (el && el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }
    this.activeElements.clear();

    if (this.layerEl) {
      while (this.layerEl.firstChild) {
        this.layerEl.removeChild(this.layerEl.firstChild);
      }
    }
  }

  async flyCard(opts = {}) {
    const {
      card = null,
      fromRect = null,
      toRect = null,
      startFace = 'front',
      endFace = 'front',
      startScale = 1,
      endScale = 1,
      apexScale = null,
      startRotation = 0,
      endRotation = 0,
      arcHeight = 46,
      duration = 430,
      delay = 0,
      easing = ANIMATOR_EASING_FLIGHT,
      cardWidth = null,
      cardHeight = null,
      lastSpecialPlayed = null,
      shimmer = false,
      onStart = null,
      onMidFlip = null,
      onLand = null,
    } = opts;

    const gen = this.generation;
    if (delay > 0) {
      const waited = await this._wait(delay, gen);
      if (!waited) return false;
    }

    if (
      !this.layerEl ||
      !this.doc ||
      !isValidAnimatorRect(fromRect) ||
      !isValidAnimatorRect(toRect)
    ) {
      if (gen !== this.generation) return false;
      onStart?.();
      onMidFlip?.();
      onLand?.();
      return gen === this.generation;
    }

    const reduced = this._reduced();
    const scaledDur = this._dur(duration);
    const effectiveArc = reduced ? Math.min(10, arcHeight * 0.25) : arcHeight;

    const { width: cardW, height: cardH } = this._resolveCardSize(
      cardWidth,
      cardHeight,
      fromRect,
      toRect
    );
    const fromC = getRectCenter(fromRect);
    const toC = getRectCenter(toRect);

    const startX = fromC.x - cardW / 2;
    const startY = fromC.y - cardH / 2;
    const endX = toC.x - cardW / 2;
    const endY = toC.y - cardH / 2;
    const midX = (startX + endX) / 2;
    const midY = Math.min(startY, endY) - effectiveArc;

    const computedApexScale =
      apexScale !== null
        ? apexScale
        : Math.max(startScale, endScale) * (reduced ? 1.02 : 1.09);
    const midRot = (startRotation + endRotation) / 2;

    const wrap = this.doc.createElement('div');
    wrap.className = `flying-card-wrap${shimmer ? ' is-shimmer' : ''}`;
    wrap.style.width = `${cardW}px`;
    wrap.style.height = `${cardH}px`;
    wrap.style.transform = `translate3d(${startX}px, ${startY}px, 0) scale(${startScale}) rotate(${startRotation}deg)`;

    const flipper = this.doc.createElement('div');
    flipper.className = 'flying-card-flipper';

    const frontFace = this.doc.createElement('div');
    frontFace.className = 'flying-card-face is-front';
    frontFace.innerHTML = card
      ? renderCardHTML(card, { lastSpecialPlayed })
      : renderCardBackHTML();

    const backFace = this.doc.createElement('div');
    backFace.className = 'flying-card-face is-back';
    backFace.innerHTML = renderCardBackHTML();

    flipper.appendChild(frontFace);
    flipper.appendChild(backFace);
    wrap.appendChild(flipper);

    const startAngle = startFace === 'back' ? 180 : 0;
    const endAngle = endFace === 'back' ? 180 : 0;
    flipper.style.transform = `rotateY(${startAngle}deg)`;

    this._trackElement(wrap);
    this.layerEl.appendChild(wrap);
    onStart?.();

    try {
      const flightPromise = this._runWaapi(
        wrap,
        [
          {
            transform: `translate3d(${startX}px, ${startY}px, 0) scale(${startScale}) rotate(${startRotation}deg)`,
            opacity: 0.96,
          },
          {
            transform: `translate3d(${midX}px, ${midY}px, 0) scale(${computedApexScale}) rotate(${midRot}deg)`,
            opacity: 1,
            offset: 0.52,
          },
          {
            transform: `translate3d(${endX}px, ${endY}px, 0) scale(${endScale}) rotate(${endRotation}deg)`,
            opacity: 1,
          },
        ],
        {
          duration: scaledDur,
          easing,
          fill: 'forwards',
        },
        gen
      );

      let flipPromise = Promise.resolve(true);
      if (startAngle !== endAngle) {
        const flipDelay = Math.round(scaledDur * 0.16);
        const flipDur = Math.max(40, Math.round(scaledDur * 0.56));
        flipPromise = (async () => {
          const okDelay = await this._wait(flipDelay, gen);
          if (!okDelay) return false;
          onMidFlip?.();
          return this._runWaapi(
            flipper,
            [
              { transform: `rotateY(${startAngle}deg)` },
              { transform: `rotateY(${endAngle}deg)` },
            ],
            {
              duration: flipDur,
              easing: ANIMATOR_EASING_FLIP,
              fill: 'forwards',
            },
            gen
          );
        })();
      }

      const [flightOk] = await Promise.all([flightPromise, flipPromise]);
      if (flightOk && gen === this.generation) {
        onLand?.();
        return true;
      }
      return false;
    } finally {
      this._removeElement(wrap);
    }
  }

  async animateDeal({
    playerCount = 2,
    cardsPerPlayer = 7,
    firstCard = null,
    lastSpecialPlayed = null,
    getDeckRect,
    getPlayerRect,
    getDiscardRect,
    onCardLaunch = null,
    onCardDealt = null,
    onFirstCardLand = null,
  } = {}) {
    const gen = this.generation;
    const stagger = this._dur(58);
    const flightDur = 300;
    const flights = [];
    let stepIndex = 0;

    for (let round = 0; round < cardsPerPlayer; round++) {
      for (let seat = 0; seat < playerCount; seat++) {
        if (gen !== this.generation) return false;
        const deckRect = typeof getDeckRect === 'function' ? getDeckRect() : null;
        const targetRect =
          typeof getPlayerRect === 'function' ? getPlayerRect(seat, round) : null;
        const isHuman = seat === 0;
        const currentStep = stepIndex++;
        const flight = this.flyCard({
          card: null,
          fromRect: deckRect,
          toRect: targetRect,
          startFace: 'back',
          endFace: 'back',
          startScale: 0.96,
          endScale: isHuman ? 0.9 : 0.42,
          apexScale: isHuman ? 1.02 : 0.72,
          endRotation: isHuman ? (round - 3) * 2.2 : (round - 3) * 3,
          arcHeight: isHuman ? 34 : 26,
          duration: flightDur,
          easing: ANIMATOR_EASING_DRAW,
          onStart: () => onCardLaunch?.(seat, round, currentStep),
          onLand: () => onCardDealt?.(seat, round, currentStep),
        });
        flights.push(flight);
        const ok = await this._wait(stagger, gen);
        if (!ok) return false;
      }
    }

    await Promise.all(flights);
    if (gen !== this.generation) return false;

    if (firstCard) {
      const deckRect = typeof getDeckRect === 'function' ? getDeckRect() : null;
      const discardRect =
        typeof getDiscardRect === 'function' ? getDiscardRect() : null;
      await this.flyCard({
        card: firstCard,
        fromRect: deckRect,
        toRect: discardRect,
        startFace: 'back',
        endFace: 'front',
        startScale: 1,
        endScale: 1,
        endRotation: (Math.random() - 0.5) * 6,
        arcHeight: 42,
        duration: 440,
        lastSpecialPlayed,
        onLand: () => onFirstCardLand?.(),
      });
    } else {
      onFirstCardLand?.();
    }

    return gen === this.generation;
  }

  async animateDrawSequence({
    cards = [],
    isHuman = false,
    reshuffledAt = [],
    lastSpecialPlayed = null,
    getDeckRect,
    getTargetRect,
    getDiscardRect,
    onReshuffle = null,
    onDeckKick = null,
    onCardLaunch = null,
    onMidFlip = null,
    onCardLand = null,
  } = {}) {
    const gen = this.generation;
    if (!Array.isArray(cards) || cards.length === 0) return true;

    const reshuffleMap = new Map();
    for (const entry of reshuffledAt || []) {
      if (entry && typeof entry.index === 'number') {
        reshuffleMap.set(entry.index, entry.recycledCount || 5);
      }
    }

    const maxVisualFlights = 12;
    const visualCount = Math.min(cards.length, maxVisualFlights);
    const staggerMs = computeDrawCardStagger(visualCount, this._speedScale());
    const flightDur = isHuman ? 420 : 380;
    const inFlight = [];

    for (let i = 0; i < cards.length; i++) {
      if (gen !== this.generation) return false;

      if (reshuffleMap.has(i)) {
        // Wait for current cards to settle before reshuffling the discard pile
        if (inFlight.length > 0) {
          await Promise.all(inFlight.splice(0, inFlight.length));
          if (gen !== this.generation) return false;
        }
        const recycled = reshuffleMap.get(i);
        onReshuffle?.(recycled);
        await this.animateDeckReshuffle({
          fromRect: typeof getDiscardRect === 'function' ? getDiscardRect() : null,
          toRect: typeof getDeckRect === 'function' ? getDeckRect() : null,
        });
        if (gen !== this.generation) return false;
      }

      const card = cards[i];
      if (i >= maxVisualFlights) {
        if (inFlight.length > 0) {
          await Promise.all(inFlight.splice(0, inFlight.length));
          if (gen !== this.generation) return false;
        }
        onDeckKick?.(i);
        onCardLand?.(card, i);
        continue;
      }

      const deckRect = typeof getDeckRect === 'function' ? getDeckRect() : null;
      const targetRect =
        typeof getTargetRect === 'function' ? getTargetRect(card, i) : null;

      onDeckKick?.(i);
      const flight = this.flyCard({
        card: isHuman ? card : null,
        fromRect: deckRect,
        toRect: targetRect,
        startFace: 'back',
        endFace: isHuman ? 'front' : 'back',
        startScale: 1,
        endScale: isHuman ? 1 : 0.42,
        apexScale: isHuman ? 1.08 : 0.85,
        endRotation: isHuman ? 0 : ((i % 3) - 1) * 5,
        arcHeight: isHuman ? 44 : 34,
        duration: flightDur,
        easing: ANIMATOR_EASING_DRAW,
        lastSpecialPlayed,
        onStart: () => onCardLaunch?.(card, i),
        onMidFlip: () => onMidFlip?.(card, i),
        onLand: () => onCardLand?.(card, i),
      });
      inFlight.push(flight);

      if (i < visualCount - 1) {
        const ok = await this._wait(staggerMs, gen);
        if (!ok) return false;
      }
    }

    await Promise.all(inFlight);
    return gen === this.generation;
  }

  async animateStorm({
    cards = [],
    color = 'red',
    fromRect = null,
    toRect = null,
    fromHuman = false,
    lastSpecialPlayed = null,
    getCardRect = null,
    onEachLaunch = null,
    onEachLand = null,
  } = {}) {
    const gen = this.generation;
    if (!Array.isArray(cards) || cards.length === 0) return true;

    const stagger = this._dur(92);
    const flights = [
      this._spawnRadialEffect(
        toRect,
        'fx-color-ripple',
        COLOR_HEX[color] || '#f5c542',
        560,
        gen
      ),
    ];

    for (let i = 0; i < cards.length; i++) {
      if (gen !== this.generation) return false;
      const card = cards[i];
      const srcRect =
        (typeof getCardRect === 'function' ? getCardRect(card, i) : null) || fromRect;
      const flight = this.flyCard({
        card,
        fromRect: srcRect,
        toRect,
        startFace: fromHuman ? 'front' : 'back',
        endFace: 'front',
        startScale: fromHuman ? 1 : 0.45,
        endScale: 1,
        endRotation: ((i % 5) - 2) * 5,
        arcHeight: 54 + (i % 3) * 14,
        duration: 380,
        lastSpecialPlayed,
        onStart: () => onEachLaunch?.(card, i),
        onLand: () => onEachLand?.(card, i),
      });
      flights.push(flight);
      if (i < cards.length - 1) {
        const ok = await this._wait(stagger, gen);
        if (!ok) return false;
      }
    }

    await Promise.all(flights);
    return gen === this.generation;
  }

  async animateVortex({ playerRects = [], centerRect = null, onMidSwap = null } = {}) {
    const gen = this.generation;
    const validSeats = playerRects.filter((r) => isValidAnimatorRect(r));
    if (!isValidAnimatorRect(centerRect) || validSeats.length === 0) {
      onMidSwap?.();
      return gen === this.generation;
    }

    // Swirl cards inward from every seat
    const inward = [];
    for (let s = 0; s < validSeats.length; s++) {
      for (let k = 0; k < 3; k++) {
        inward.push(
          this.flyCard({
            card: null,
            fromRect: validSeats[s],
            toRect: centerRect,
            startFace: 'back',
            endFace: 'back',
            startScale: s === 0 ? 0.85 : 0.45,
            endScale: 0.65,
            startRotation: (k - 1) * 12,
            endRotation: 180 + k * 40,
            arcHeight: 38,
            duration: 430,
            delay: this._dur(k * 55 + s * 25),
          })
        );
      }
    }
    await Promise.all(inward);
    if (gen !== this.generation) return false;

    // Vortex burst at center & swap visual state
    const burstPromise = this._spawnRadialEffect(
      centerRect,
      'fx-vortex-burst',
      '#2ecc66',
      440,
      gen
    );
    onMidSwap?.();
    const okBeat = await this._wait(this._dur(210), gen);
    if (!okBeat) return false;

    // Fan cards outward to every seat
    const outward = [burstPromise];
    for (let s = 0; s < validSeats.length; s++) {
      for (let k = 0; k < 3; k++) {
        outward.push(
          this.flyCard({
            card: null,
            fromRect: centerRect,
            toRect: validSeats[s],
            startFace: 'back',
            endFace: 'back',
            startScale: 0.65,
            endScale: s === 0 ? 0.9 : 0.45,
            startRotation: -120 + k * 35,
            endRotation: (k - 1) * 8,
            arcHeight: 36,
            duration: 400,
            delay: this._dur(k * 50 + s * 20),
            easing: ANIMATOR_EASING_DRAW,
          })
        );
      }
    }
    await Promise.all(outward);
    return gen === this.generation;
  }

  async animateGift({
    cards = [],
    faceUp = false,
    fromRect = null,
    toRect = null,
    startScale = 0.72,
    endScale = 0.62,
    lastSpecialPlayed = null,
    onEachLand = null,
  } = {}) {
    const gen = this.generation;
    const list = Array.isArray(cards) && cards.length > 0 ? cards : [null];
    const stagger = this._dur(150);
    const flights = [];

    for (let i = 0; i < list.length; i++) {
      if (gen !== this.generation) return false;
      const card = list[i];
      flights.push(
        this.flyCard({
          card: faceUp ? card : null,
          fromRect,
          toRect,
          startFace: faceUp ? 'front' : 'back',
          endFace: faceUp ? 'front' : 'back',
          startScale,
          endScale,
          endRotation: (i - (list.length - 1) / 2) * 10,
          arcHeight: 84,
          duration: 500,
          lastSpecialPlayed,
          onLand: () => onEachLand?.(card, i),
        })
      );
      if (i < list.length - 1) {
        const ok = await this._wait(stagger, gen);
        if (!ok) return false;
      }
    }

    await Promise.all(flights);
    return gen === this.generation;
  }

  async animateShieldReflect({ fromRect = null, toRect = null } = {}) {
    const gen = this.generation;
    if (!this.layerEl || !this.doc) return gen === this.generation;

    const tasks = [];

    if (isValidAnimatorRect(fromRect)) {
      tasks.push(
        this._spawnRadialEffect(fromRect, 'fx-shield-dome', '#5ec2ff', 420, gen)
      );
    }

    if (isValidAnimatorRect(fromRect) && isValidAnimatorRect(toRect)) {
      const fromC = getRectCenter(fromRect);
      const toC = getRectCenter(toRect);
      const orb = this.doc.createElement('div');
      orb.className = 'fx-shield-orb';
      orb.style.transform = `translate3d(${fromC.x - 22}px, ${fromC.y - 22}px, 0)`;
      this._trackElement(orb);
      this.layerEl.appendChild(orb);

      const midX = (fromC.x + toC.x) / 2;
      const midY = Math.min(fromC.y, toC.y) - (this._reduced() ? 12 : 64);

      const boltTask = (async () => {
        try {
          await this._runWaapi(
            orb,
            [
              {
                transform: `translate3d(${fromC.x - 22}px, ${fromC.y - 22}px, 0) scale(0.75)`,
                opacity: 0.95,
              },
              {
                transform: `translate3d(${midX - 22}px, ${midY - 22}px, 0) scale(1.25)`,
                opacity: 1,
                offset: 0.5,
              },
              {
                transform: `translate3d(${toC.x - 22}px, ${toC.y - 22}px, 0) scale(1.5)`,
                opacity: 0,
              },
            ],
            {
              duration: this._dur(430),
              easing: ANIMATOR_EASING_FLIGHT,
              fill: 'forwards',
            },
            gen
          );
        } finally {
          this._removeElement(orb);
        }
      })();
      tasks.push(boltTask);
    }

    await Promise.all(tasks);
    return gen === this.generation;
  }

  async animateBombExplosion({ centerRect = null, stageEl = null } = {}) {
    const gen = this.generation;
    const shakeDur = this._dur(380);

    if (stageEl && !this._reduced()) {
      stageEl.classList.remove('is-shaking');
      void stageEl.offsetWidth;
      stageEl.classList.add('is-shaking');
    }

    const blastPromise = isValidAnimatorRect(centerRect)
      ? this._spawnRadialEffect(centerRect, 'fx-bomb-blast', '#ff5722', 480, gen)
      : this._wait(this._dur(260), gen);

    try {
      await Promise.all([blastPromise, this._wait(shakeDur, gen)]);
    } finally {
      if (stageEl) {
        stageEl.classList.remove('is-shaking');
      }
    }

    return gen === this.generation;
  }

  async animateDeckReshuffle({ fromRect = null, toRect = null } = {}) {
    const gen = this.generation;
    if (!isValidAnimatorRect(fromRect) || !isValidAnimatorRect(toRect)) {
      return gen === this.generation;
    }

    const stagger = this._dur(68);
    const flights = [];
    for (let i = 0; i < 5; i++) {
      if (gen !== this.generation) return false;
      flights.push(
        this.flyCard({
          card: null,
          fromRect,
          toRect,
          startFace: 'back',
          endFace: 'back',
          startScale: 0.96,
          endScale: 0.96,
          startRotation: (i - 2) * 7,
          endRotation: 0,
          arcHeight: 42 + (i % 2) * 14,
          duration: 400,
          easing: ANIMATOR_EASING_DRAW,
        })
      );
      if (i < 4) {
        const ok = await this._wait(stagger, gen);
        if (!ok) return false;
      }
    }
    await Promise.all(flights);
    return gen === this.generation;
  }

  async animateColorRipple({ color = 'red', arenaEl = null } = {}) {
    const gen = this.generation;
    if (!arenaEl || typeof arenaEl.getBoundingClientRect !== 'function') {
      return gen === this.generation;
    }
    const rect = arenaEl.getBoundingClientRect();
    if (!isValidAnimatorRect(rect)) return gen === this.generation;
    return this._spawnRadialEffect(
      rect,
      'fx-color-ripple',
      COLOR_HEX[color] || '#f5c542',
      520,
      gen
    );
  }

  async animateLockRing({ color = 'yellow', arenaEl = null } = {}) {
    const gen = this.generation;
    if (!arenaEl || typeof arenaEl.getBoundingClientRect !== 'function') {
      return gen === this.generation;
    }
    const rect = arenaEl.getBoundingClientRect();
    if (!isValidAnimatorRect(rect)) return gen === this.generation;
    return this._spawnRadialEffect(
      rect,
      'fx-lock-ring',
      COLOR_HEX[color] || '#f5c542',
      480,
      gen
    );
  }

  async animateUnoBurst({ targetRect = null } = {}) {
    const gen = this.generation;
    if (!isValidAnimatorRect(targetRect)) return gen === this.generation;
    return this._spawnRadialEffect(targetRect, 'fx-uno-burst', '#ffd13b', 560, gen);
  }

  async animateSkipCallout({ targetRect = null, label = '⊘ PULADO!', variant = 'is-skip' } = {}) {
    const gen = this.generation;
    if (!this.layerEl || !this.doc || !isValidAnimatorRect(targetRect)) {
      return gen === this.generation;
    }

    const c = getRectCenter(targetRect);
    const badge = this.doc.createElement('div');
    badge.className = `fx-callout ${variant}`;
    badge.innerHTML = escapeHtml(label);
    badge.style.left = `${c.x}px`;
    badge.style.top = `${c.y}px`;
    this._trackElement(badge);
    this.layerEl.appendChild(badge);

    try {
      const ok = await this._runWaapi(
        badge,
        [
          { transform: 'translate(-50%, -35%) scale(0.65)', opacity: 0 },
          { transform: 'translate(-50%, -62%) scale(1.08)', opacity: 1, offset: 0.22 },
          { transform: 'translate(-50%, -70%) scale(1)', opacity: 1, offset: 0.72 },
          { transform: 'translate(-50%, -95%) scale(0.92)', opacity: 0 },
        ],
        {
          duration: this._dur(820),
          easing: ANIMATOR_EASING_FLIGHT,
          fill: 'forwards',
        },
        gen
      );
      return ok;
    } finally {
      this._removeElement(badge);
    }
  }

  async animateVictoryBurst({ centerRect = null } = {}) {
    const gen = this.generation;
    if (!this.layerEl || !this.doc || !isValidAnimatorRect(centerRect)) {
      return gen === this.generation;
    }

    const c = getRectCenter(centerRect);
    const palette = ['#e52521', '#f5b700', '#1fa84f', '#1c6dd0', '#fff4b8'];
    const count = this._reduced() ? 10 : 28;
    const dur = this._dur(1020);
    const tasks = [];

    for (let i = 0; i < count; i++) {
      const dot = this.doc.createElement('div');
      dot.className = 'fx-confetti-dot';
      dot.style.background = palette[i % palette.length];
      dot.style.left = `${c.x}px`;
      dot.style.top = `${c.y}px`;
      this._trackElement(dot);
      this.layerEl.appendChild(dot);

      const angle = (Math.PI * 2 * i) / count + (i % 3) * 0.14;
      const dist = (this._reduced() ? 65 : 135) + (i % 5) * 32;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist - 28;
      const rot = (i % 2 === 0 ? 1 : -1) * (180 + (i % 4) * 90);

      tasks.push(
        this._runWaapi(
          dot,
          [
            { transform: 'translate(-50%, -50%) scale(0.4) rotate(0deg)', opacity: 1 },
            {
              transform: `translate(calc(-50% + ${dx * 0.65}px), calc(-50% + ${dy * 0.65}px)) scale(1.1) rotate(${rot * 0.5}deg)`,
              opacity: 1,
              offset: 0.45,
            },
            {
              transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 42}px)) scale(0.75) rotate(${rot}deg)`,
              opacity: 0,
            },
          ],
          {
            duration: dur,
            easing: ANIMATOR_EASING_FLIGHT,
            fill: 'forwards',
          },
          gen
        ).finally(() => this._removeElement(dot))
      );
    }

    await Promise.all(tasks);
    return gen === this.generation;
  }

  animateFlipHand(handFanEl, oldRects) {
    if (!handFanEl || !oldRects || oldRects.size === 0 || this._reduced()) return;
    const gen = this.generation;
    const buttons = handFanEl.querySelectorAll('[data-play-card]');
    const dur = this._dur(240);

    for (const btn of buttons) {
      const id = btn.getAttribute('data-play-card');
      const prev = oldRects.get(id);
      if (!prev || typeof btn.getBoundingClientRect !== 'function') continue;
      const next = btn.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) continue;
      this._runWaapi(
        btn,
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: dur,
          easing: ANIMATOR_EASING_FLIGHT,
        },
        gen
      );
    }
  }

  async _spawnRadialEffect(rect, className, colorHex, durationMs, gen) {
    if (!this.layerEl || !this.doc || !isValidAnimatorRect(rect)) {
      return gen === this.generation;
    }
    const c = getRectCenter(rect);
    const ring = this.doc.createElement('div');
    ring.className = className;
    ring.style.left = `${c.x}px`;
    ring.style.top = `${c.y}px`;
    ring.style.setProperty('--fx-color', colorHex);
    this._trackElement(ring);
    this.layerEl.appendChild(ring);

    const startScale = className === 'fx-lock-ring' ? 1.5 : 0.35;
    const endScale = className === 'fx-lock-ring' ? 0.95 : 2.25;

    try {
      return await this._runWaapi(
        ring,
        [
          { transform: `translate(-50%, -50%) scale(${startScale})`, opacity: 0.92 },
          { transform: `translate(-50%, -50%) scale(${(startScale + endScale) / 2})`, opacity: 0.72, offset: 0.55 },
          { transform: `translate(-50%, -50%) scale(${endScale})`, opacity: 0 },
        ],
        {
          duration: this._dur(durationMs),
          easing: className === 'fx-lock-ring' ? ANIMATOR_EASING_SETTLE : ANIMATOR_EASING_FLIGHT,
          fill: 'forwards',
        },
        gen
      );
    } finally {
      this._removeElement(ring);
    }
  }
}
