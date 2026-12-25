const PACING_PHASE_PROFILES = {
  AWAITING_TURN: { min: 950, max: 1650, hardMin: 720, hardMax: 2150 },
  AWAITING_DRAWN_DECISION: { min: 680, max: 1180, hardMin: 580, hardMax: 1380 },
  AWAITING_COLOR: { min: 680, max: 1150, hardMin: 580, hardMax: 1320 },
  AWAITING_GIFT_SELECTION: { min: 880, max: 1420, hardMin: 760, hardMax: 1620 },
  AWAITING_SHIELD_REACTION: { min: 780, max: 1320, hardMin: 680, hardMax: 1500 },
};

const PACING_BOT_PERSONALITY_OFFSET = {
  1: -65,
  2: 35,
  3: 110,
};

function clampPacing(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function bellRandom(min, max, rng = Math.random) {
  const safeMin = Number.isFinite(Number(min)) ? Number(min) : 0;
  const safeMax = Number.isFinite(Number(max)) ? Number(max) : safeMin;
  const lo = Math.min(safeMin, safeMax);
  const hi = Math.max(safeMin, safeMax);
  if (lo === hi) return Math.round(lo);
  const safeRng = typeof rng === 'function' ? rng : Math.random;
  const raw1 = Number(safeRng());
  const raw2 = Number(safeRng());
  const u1 = clampPacing(Number.isFinite(raw1) ? raw1 : 0.5, 0, 1);
  const u2 = clampPacing(Number.isFinite(raw2) ? raw2 : 0.5, 0, 1);
  const t = (u1 + u2) / 2;
  return Math.round(lo + t * (hi - lo));
}

export function isReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export function getEffectiveSpeedScale() {
  if (
    typeof window !== 'undefined' &&
    typeof window.__UNO_SPEED__ === 'number' &&
    Number.isFinite(window.__UNO_SPEED__)
  ) {
    return clampPacing(window.__UNO_SPEED__, 0.05, 2.0);
  }
  if (isReducedMotion()) {
    return 0.5;
  }
  return 1.0;
}

export function computeBotDelay(context = {}, rng = Math.random) {
  const {
    phase = 'AWAITING_TURN',
    difficulty = 'medium',
    handCount = 5,
    pendingDraw = 0,
    bombCount = null,
    minOpponentHand = 5,
    botIndex = 1,
    isConsecutiveBot = false,
    speedScale = null,
  } = context || {};

  const profile = Object.hasOwn(PACING_PHASE_PROFILES, phase)
    ? PACING_PHASE_PROFILES[phase]
    : PACING_PHASE_PROFILES.AWAITING_TURN;

  let delay = bellRandom(profile.min, profile.max, rng);

  // Subtle per-bot personality offset so bots don't share identical rhythm
  delay += Object.hasOwn(PACING_BOT_PERSONALITY_OFFSET, botIndex)
    ? PACING_BOT_PERSONALITY_OFFSET[botIndex]
    : 0;

  if (phase === 'AWAITING_TURN') {
    if (handCount === 1) {
      delay -= bellRandom(120, 210, rng);
    } else if (handCount >= 7) {
      delay += bellRandom(130, 260, rng);
    }

    const highTension =
      pendingDraw > 0 ||
      (bombCount !== null && bombCount !== undefined && bombCount <= 2) ||
      (minOpponentHand !== null && minOpponentHand !== undefined && minOpponentHand <= 2);

    if (highTension) {
      delay += bellRandom(160, 310, rng);
    }

    if (difficulty === 'easy') {
      delay += bellRandom(-120, 140, rng);
    } else if (
      (difficulty === 'hard' || difficulty === 'master') &&
      (handCount >= 4 || highTension)
    ) {
      delay += bellRandom(75, 160, rng);
    }

    if (isConsecutiveBot) {
      delay += bellRandom(40, 110, rng);
    }
  } else if (phase === 'AWAITING_SHIELD_REACTION' && pendingDraw >= 4) {
    delay += bellRandom(80, 160, rng);
  } else if (phase === 'AWAITING_GIFT_SELECTION' && handCount >= 6) {
    delay += bellRandom(60, 140, rng);
  }

  const clamped = clampPacing(Math.round(delay), profile.hardMin, profile.hardMax);

  let effectiveScale;
  if (typeof speedScale === 'number' && Number.isFinite(speedScale)) {
    effectiveScale = clampPacing(speedScale, 0.05, 2.0);
  } else if (
    typeof window !== 'undefined' &&
    typeof window.__UNO_SPEED__ === 'number' &&
    Number.isFinite(window.__UNO_SPEED__)
  ) {
    effectiveScale = clampPacing(window.__UNO_SPEED__, 0.05, 2.0);
  } else {
    // Keep bot thinking readable even under reduced-motion preferences
    effectiveScale = isReducedMotion() ? 0.78 : 1.0;
  }

  return Math.max(40, Math.round(clamped * effectiveScale));
}

export function computeInterTurnBeat(wasBot, nextIsBot, rng = Math.random, speedScale = null) {
  const base =
    wasBot && nextIsBot
      ? bellRandom(260, 420, rng)
      : !wasBot && nextIsBot
        ? bellRandom(200, 310, rng)
        : bellRandom(160, 260, rng);

  const scale =
    typeof speedScale === 'number' && Number.isFinite(speedScale)
      ? clampPacing(speedScale, 0.05, 2.0)
      : getEffectiveSpeedScale();

  return Math.max(30, Math.round(base * scale));
}

export function computeDrawCardStagger(totalCards, speedScale = null) {
  const count = Math.max(1, Number(totalCards) || 1);
  let base;
  if (count <= 3) {
    base = 210;
  } else if (count <= 5) {
    base = 170;
  } else if (count <= 8) {
    base = 135;
  } else {
    base = 105;
  }

  const scale =
    typeof speedScale === 'number' && Number.isFinite(speedScale)
      ? clampPacing(speedScale, 0.05, 2.0)
      : getEffectiveSpeedScale();

  return Math.max(25, Math.round(base * scale));
}

export function scaleAnimDuration(baseMs, speedScale = null) {
  const numericBase = Number(baseMs);
  if (!Number.isFinite(numericBase) || numericBase <= 0) return 0;
  const scale =
    typeof speedScale === 'number' && Number.isFinite(speedScale)
      ? clampPacing(speedScale, 0.05, 2.0)
      : getEffectiveSpeedScale();
  return Math.max(30, Math.round(numericBase * scale));
}
