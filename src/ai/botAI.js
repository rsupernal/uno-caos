import { COLORS } from '../engine/constants.js';
import {
  canPlayCard,
  getCardPoints,
  getComboPartners,
  isBombDefuseCard,
} from '../engine/rules.js';

function pickRandom(items, rng = Math.random) {
  if (!items || items.length === 0) return null;
  return items[Math.floor(rng() * items.length)];
}

function getColorCounts(hand) {
  const counts = { red: 0, yellow: 0, green: 0, blue: 0 };
  for (const c of hand) {
    if (COLORS.includes(c.color) && !c.isWild) {
      counts[c.color] += 1;
    }
  }
  return counts;
}

function getDominantColor(hand, rng = Math.random) {
  const counts = getColorCounts(hand);
  let bestCount = -1;
  let bestColors = [];
  for (const color of COLORS) {
    if (counts[color] > bestCount) {
      bestCount = counts[color];
      bestColors = [color];
    } else if (counts[color] === bestCount) {
      bestColors.push(color);
    }
  }
  return pickRandom(bestColors, rng) || 'red';
}

function getOpponents(publicState, myIndex) {
  return publicState.players.filter((p) => p.index !== myIndex);
}

function getLeaderOpponent(publicState, myIndex) {
  const opps = getOpponents(publicState, myIndex);
  opps.sort((a, b) => a.handCount - b.handCount);
  return opps[0] || null;
}

function getNextPlayerIndex(publicState, fromIndex, steps = 1) {
  const n = publicState.players.length;
  return (((fromIndex + steps * publicState.direction) % n) + n) % n;
}

function getEffectiveType(card, publicState) {
  if (card.type === 'mirror') {
    return publicState.lastSpecialPlayed || 'wild';
  }
  return card.type;
}

function getBombRiskForNext(publicState, myIndex) {
  if (!publicState.bomb || !publicState.bomb.active) return false;
  return publicState.bomb.count <= 1;
}

function scoreMove(card, publicState, hand, memory, difficulty, rng) {
  const myIndex = publicState.currentPlayerIndex;
  const effType = getEffectiveType(card, publicState);
  const leader = getLeaderOpponent(publicState, myIndex);
  const leaderClose = leader && leader.handCount <= 2;
  const nextIdx = getNextPlayerIndex(publicState, myIndex, 1);
  const nextPlayer = publicState.players[nextIdx];
  const colorCounts = getColorCounts(hand);
  const isLocked = Boolean(
    publicState.colorLock && publicState.colorLock.turnsRemaining > 0
  );
  const otherCards = hand.filter((c) => c.id !== card.id);
  const hasShieldInHand = hand.some((c) => c.type === 'shield');
  const minOppCount = leader ? leader.handCount : 7;

  if (otherCards.length === 0) {
    return 10000;
  }

  let score = 0;

  if (effType === 'storm') {
    const targetColor = card.isWild
      ? getDominantColor(otherCards, rng)
      : card.color;
    const sameColorCount = otherCards.filter(
      (c) => c.color === targetColor && !c.isWild
    ).length;
    if (sameColorCount === otherCards.length) {
      return 10000;
    }
    score += 18 + sameColorCount * 38;
    if (difficulty === 'master' && sameColorCount >= 2) {
      score += 16;
    }
    if (sameColorCount === 0) {
      score -= 12;
    }
  } else if (effType === 'gift') {
    if (otherCards.length <= 2 && !leaderClose) {
      score += 240;
    } else if (leaderClose) {
      score += 110;
    } else if (hand.length >= 4) {
      score += 65;
    } else {
      score += 25;
    }
    if (difficulty === 'hard' || difficulty === 'master') {
      if (otherCards.length === 1 && !leaderClose) {
        score += 300;
      }
      if (difficulty === 'master' && leader && leader.handCount === 1) {
        score += 130;
      }
    }
  } else if (effType === 'vortex') {
    const diff = hand.length - minOppCount;
    if (diff >= 3) {
      score += 140 + diff * 18;
    } else if (leaderClose && hand.length >= 3) {
      score += 120;
    } else if (diff <= 0) {
      score -= 180;
    } else {
      score -= 35;
    }
  } else if (effType === 'wild4') {
    if (publicState.pendingDraw > 0) {
      score += 110;
    } else if (leaderClose && nextPlayer && nextPlayer.index === leader.index) {
      score += 125;
    } else if (hand.length <= 3) {
      score += 65;
    } else {
      score -= 18;
    }
  } else if (effType === 'draw2') {
    if (publicState.pendingDraw > 0) {
      score += 145;
    } else if (nextPlayer && leader && nextPlayer.index === leader.index) {
      score += 75;
    } else {
      score += 38;
    }
  } else if (effType === 'skip' || (effType === 'reverse' && publicState.players.length === 2)) {
    score += 48;
    if (hand.length === 2) {
      score += 150;
    }
    if (nextPlayer && leader && nextPlayer.index === leader.index && leaderClose) {
      score += 80;
    }
    if (difficulty === 'master' && hand.length === 2) {
      const remaining = otherCards[0];
      if (remaining && (remaining.isWild || remaining.color === card.color)) {
        score += 220;
      }
    }
  } else if (effType === 'reverse') {
    score += 28;
    if (nextPlayer && leader && nextPlayer.index === leader.index) {
      score += 22;
    }
  } else if (effType === 'lock') {
    const domColor = getDominantColor(otherCards, rng);
    const domCount = colorCounts[domColor] || 0;
    score += 24 + domCount * 14;
    if (isLocked) {
      score -= 20;
    }
    if (difficulty === 'master' && leader && memory) {
      const voidMatch = COLORS.some(
        (c) => memory.hasVoidColor(leader.index, c) && colorCounts[c] >= 1
      );
      if (voidMatch) score += 95;
    }
  } else if (effType === 'bomb') {
    score += 55;
    if (leaderClose) score += 40;
    if (difficulty === 'master' && memory && !card.isWild) {
      const defusesLeft = memory.remainingDefuseCardsInColor(card.color);
      score += (6 - defusesLeft) * 6;
    }
  } else if (effType === 'shield') {
    if (publicState.pendingDraw > 0) {
      if (difficulty === 'master') {
        if (publicState.pendingDraw >= 4 || hand.length <= 3) {
          score += 130;
        } else {
          score += 35;
        }
      } else {
        score += 120;
      }
    } else {
      score -= 90;
    }
  } else if (effType === 'wild') {
    score += 5;
    if (otherCards.some((c) => !c.isWild && c.color === publicState.activeColor)) {
      score -= 25;
    }
    if (difficulty === 'master' && leader && memory) {
      const voidColors = memory.getVoidColors(leader.index);
      if (voidColors.some((c) => colorCounts[c] > 0)) {
        score += 35;
      }
    }
  } else if (card.type === 'number') {
    score += 30 + (card.value || 0) * 1.6;
    score += (colorCounts[card.color] || 0) * 6;
  }

  if (publicState.bomb && publicState.bomb.active) {
    const canDefuse = isBombDefuseCard(card, publicState.activeColor);
    const bombCount = publicState.bomb.count;

    if (bombCount === 1) {
      if (canDefuse) {
        score += hasShieldInHand ? 40 : 280;
      } else if (effType !== 'bomb') {
        score -= hasShieldInHand ? 80 : 400;
      }
    } else if (bombCount === 2) {
      if (difficulty === 'master' && leader && nextPlayer && nextPlayer.index === leader.index) {
        if (!canDefuse && effType !== 'bomb') {
          score += 35;
        } else if (canDefuse && card.isWild) {
          score -= 35;
        }
      } else if (canDefuse && !card.isWild) {
        score += 12;
      }
    } else if (canDefuse && card.isWild) {
      score -= 22;
    }
  }

  if (card.type === 'mirror' && !publicState.lastSpecialPlayed) {
    score -= 30;
  }

  if (!card.isWild && COLORS.includes(card.color)) {
    const remainingSameColor = otherCards.filter((c) => c.color === card.color).length;
    if (difficulty === 'master' && leader && memory && memory.hasVoidColor(leader.index, card.color)) {
      score += 42;
    }
    if (remainingSameColor > 0) {
      score += 8;
    }
  }

  if (publicState.config?.combos !== false) {
    const partners = getComboPartners(card, hand, publicState);
    if (partners.length > 0) {
      const groupSize = 1 + partners.length;
      if (groupSize >= hand.length) {
        return 10000;
      }
      if (card.type === 'number') {
        score += partners.length * (difficulty === 'master' ? 46 : 36);
      } else if (card.type === 'draw2') {
        score += partners.length * 52;
      } else if (card.type === 'skip') {
        score += partners.length * 40;
      } else if (card.type === 'storm') {
        const extraColors = new Set(partners.map((p) => p.color));
        const extraClears = otherCards.filter(
          (c) => !c.isWild && extraColors.has(c.color) && !partners.some((p) => p.id === c.id)
        ).length;
        score += partners.length * 25 + extraClears * 32;
      } else if (card.type === 'wild4' && leaderClose) {
        score += partners.length * 45;
      }
    }
  }

  score += getCardPoints(card) * 0.25;
  score += rng() * (difficulty === 'hard' ? 6 : 2);
  return score;
}

export function buildBotComboForCard(
  firstCard,
  publicState,
  hand,
  memory,
  difficulty = 'medium',
  rng = Math.random
) {
  if (!firstCard || publicState.config?.combos === false) {
    return firstCard ? [firstCard.id] : [];
  }
  const partners = getComboPartners(firstCard, hand, publicState);
  if (partners.length === 0) {
    return [firstCard.id];
  }

  const allGroup = [firstCard, ...partners];
  const emptiesHand = allGroup.length >= hand.length;

  if (difficulty === 'easy') {
    if (emptiesHand) return allGroup.map((c) => c.id);
    if (rng() > 0.22) return [firstCard.id];
    return [firstCard.id, partners[0].id];
  }

  let selectedPartners = [];
  if (emptiesHand) {
    selectedPartners = partners;
  } else if (firstCard.type === 'wild') {
    selectedPartners = [];
  } else if (firstCard.type === 'wild4') {
    const leader = getLeaderOpponent(publicState, publicState.currentPlayerIndex);
    if ((difficulty === 'hard' || difficulty === 'master') && leader && leader.handCount <= 2) {
      selectedPartners = partners;
    } else {
      selectedPartners = [];
    }
  } else if (firstCard.type === 'bomb') {
    selectedPartners = hand.length <= 3 ? partners : [];
  } else if (firstCard.type === 'reverse' && publicState.players.length > 2) {
    selectedPartners = hand.length <= 4 ? partners : [partners[0]];
  } else {
    selectedPartners = partners;
  }

  if (selectedPartners.length === 0) {
    return [firstCard.id];
  }

  const chosen = [firstCard, ...selectedPartners];
  if (chosen.length <= 1) return chosen.map((c) => c.id);

  // Order the remaining cards so the LAST card sets the best active color
  if (difficulty === 'hard' || difficulty === 'master') {
    const chosenIds = new Set(chosen.map((c) => c.id));
    const remainingHand = hand.filter((c) => !chosenIds.has(c.id));
    const counts = getColorCounts(remainingHand);
    const leader = getLeaderOpponent(publicState, publicState.currentPlayerIndex);

    const rest = chosen.slice(1);
    const scoreFinalColor = (c) => {
      if (c.isWild || !COLORS.includes(c.color)) return 0;
      let s = (counts[c.color] || 0) * 12;
      if (difficulty === 'master' && leader && memory && memory.hasVoidColor(leader.index, c.color)) {
        s += 35;
      }
      return s;
    };

    // Keep chosen[0] first (guaranteed playable), sort tail so highest-scoring color is LAST
    rest.sort((a, b) => scoreFinalColor(a) - scoreFinalColor(b));
    return [chosen[0].id, ...rest.map((c) => c.id)];
  }

  return chosen.map((c) => c.id);
}

function wrapBotPlay(firstCard, publicState, hand, memory, difficulty, rng) {
  const cardIds = buildBotComboForCard(
    firstCard,
    publicState,
    hand,
    memory,
    difficulty,
    rng
  );
  if (cardIds.length >= 2) {
    return { action: 'play_combo', cardIds, cardId: cardIds[0] };
  }
  return { action: 'play', cardId: firstCard.id };
}

export function chooseTurnAction(
  publicState,
  hand,
  memory,
  difficulty = 'medium',
  rng = Math.random
) {
  const playable = hand.filter((c) => canPlayCard(c, publicState));

  if (publicState.pendingDraw > 0) {
    const stackable = playable.filter((c) => c.type !== 'shield');
    const shieldCard = playable.find((c) => c.type === 'shield');

    if (difficulty === 'easy') {
      if (playable.length > 0 && rng() < 0.55) {
        const picked = pickRandom(playable, rng);
        return { action: 'play', cardId: picked.id };
      }
      return { action: 'accept_draw' };
    }

    if (difficulty === 'medium') {
      if (stackable.length > 0) {
        stackable.sort((a, b) => (a.type === 'draw2' ? -1 : b.type === 'draw2' ? 1 : 0));
        return wrapBotPlay(stackable[0], publicState, hand, memory, difficulty, rng);
      }
      if (shieldCard) {
        return { action: 'play', cardId: shieldCard.id };
      }
      return { action: 'accept_draw' };
    }

    if (difficulty === 'hard') {
      if (stackable.length > 0) {
        const nonWild = stackable.find((c) => c.type === 'draw2');
        return wrapBotPlay(nonWild || stackable[0], publicState, hand, memory, difficulty, rng);
      }
      if (shieldCard) {
        return { action: 'play', cardId: shieldCard.id };
      }
      return { action: 'accept_draw' };
    }

    if (stackable.length > 0) {
      const draw2 = stackable.find((c) => c.type === 'draw2');
      const mirror = stackable.find((c) => c.type === 'mirror');
      const wild4 = stackable.find((c) => c.type === 'wild4');
      return wrapBotPlay(draw2 || mirror || wild4 || stackable[0], publicState, hand, memory, difficulty, rng);
    }
    if (shieldCard) {
      if (publicState.pendingDraw >= 4 || hand.length <= 4 || publicState.pendingDraw >= 6) {
        return { action: 'play', cardId: shieldCard.id };
      }
      const nextOpp = getLeaderOpponent(publicState, publicState.currentPlayerIndex);
      if (nextOpp && nextOpp.handCount <= 2) {
        return { action: 'play', cardId: shieldCard.id };
      }
      return { action: 'accept_draw' };
    }
    return { action: 'accept_draw' };
  }

  if (playable.length === 0) {
    return { action: 'draw' };
  }

  if (difficulty === 'easy') {
    if (rng() < 0.08 && hand.length > 2) {
      return { action: 'draw' };
    }
    const picked = pickRandom(playable, rng);
    return wrapBotPlay(picked, publicState, hand, memory, difficulty, rng);
  }

  if (difficulty === 'medium') {
    const scored = playable.map((card) => {
      let s = getCardPoints(card);
      if (card.isWild && playable.some((c) => !c.isWild)) {
        s -= 35;
      }
      if (card.type === 'shield') {
        s -= 80;
      }
      if (card.type === 'vortex') {
        const leader = getLeaderOpponent(publicState, publicState.currentPlayerIndex);
        if (leader && hand.length <= leader.handCount + 1) s -= 60;
      }
      if (
        publicState.bomb &&
        publicState.bomb.active &&
        publicState.bomb.count <= 2 &&
        isBombDefuseCard(card, publicState.activeColor)
      ) {
        s += 120;
      }
      if (card.type === 'storm') {
        const others = hand.filter((c) => c.id !== card.id && c.color === card.color && !c.isWild).length;
        s += others * 25;
      }
      if (publicState.config?.combos !== false) {
        const partners = getComboPartners(card, hand, publicState);
        if (partners.length > 0 && (card.type === 'number' || card.type === 'draw2' || card.type === 'skip')) {
          s += partners.length * 28;
        }
      }
      if (hand.length === 1) s += 500;
      return { card, s: s + rng() * 8 };
    });
    scored.sort((a, b) => b.s - a.s);
    return wrapBotPlay(scored[0].card, publicState, hand, memory, difficulty, rng);
  }

  const scored = playable.map((card) => ({
    card,
    s: scoreMove(card, publicState, hand, memory, difficulty, rng),
  }));
  scored.sort((a, b) => b.s - a.s);
  return wrapBotPlay(scored[0].card, publicState, hand, memory, difficulty, rng);
}

export function chooseShieldReaction(
  publicState,
  hand,
  attackInfo,
  memory,
  difficulty = 'medium',
  rng = Math.random
) {
  const hasShield = hand.some((c) => c.type === 'shield');
  if (!hasShield) return false;

  if (difficulty === 'easy') {
    return rng() < 0.4;
  }

  if (difficulty === 'medium') {
    if (attackInfo.kind === 'gift') return true;
    return (attackInfo.amount || 0) >= 2;
  }

  if (difficulty === 'hard') {
    return true;
  }

  if (hand.length === 1) return true;
  if (attackInfo.kind === 'bomb' || attackInfo.kind === 'gift') return true;
  if ((attackInfo.amount || 0) >= 4) return true;
  const leader = getLeaderOpponent(publicState, attackInfo.targetIndex);
  if (leader && leader.handCount <= 2) return true;
  if (hand.length >= 6 && (attackInfo.amount || 0) <= 2) {
    return false;
  }
  return true;
}

export function chooseColor(
  publicState,
  hand,
  memory,
  difficulty = 'medium',
  reason = 'wild',
  rng = Math.random
) {
  if (difficulty === 'easy') {
    return pickRandom(COLORS, rng) || 'red';
  }

  const counts = getColorCounts(hand);
  const myIndex = publicState.currentPlayerIndex;
  const leader = getLeaderOpponent(publicState, myIndex);

  if (difficulty === 'medium') {
    return getDominantColor(hand, rng);
  }

  const scored = COLORS.map((color) => {
    let s = counts[color] * 12;
    const hasHigh = hand.some((c) => c.color === color && c.type === 'number' && c.value >= 7);
    if (reason === 'bomb_mirror') {
      if (difficulty === 'master' && memory) {
        s += (6 - memory.remainingDefuseCardsInColor(color)) * 14;
      }
      if (!hasHigh) s += 8;
    } else if (reason === 'storm_mirror') {
      s = counts[color] * 50;
    } else if (reason === 'lock') {
      s = counts[color] * 22;
      if (hasHigh) s += 6;
    }

    if (difficulty === 'master' && leader && memory) {
      if (memory.hasVoidColor(leader.index, color)) {
        s += reason === 'lock' ? 40 : 28;
      }
      for (const opp of getOpponents(publicState, myIndex)) {
        if (opp.index !== leader.index && memory.hasVoidColor(opp.index, color)) {
          s += 8;
        }
      }
    }

    s += rng() * 3;
    return { color, s };
  });

  scored.sort((a, b) => b.s - a.s);
  return scored[0].color;
}

export function chooseGiftPayload(
  publicState,
  hand,
  memory,
  difficulty = 'medium',
  rng = Math.random
) {
  const myIndex = publicState.currentPlayerIndex;
  const opponents = getOpponents(publicState, myIndex);

  let target = opponents[0];
  if (difficulty === 'easy') {
    target = pickRandom(opponents, rng) || target;
  } else {
    opponents.sort((a, b) => a.handCount - b.handCount);
    target = opponents[0];
  }

  const maxCards = Math.min(2, hand.length);
  let selected = [];

  if (difficulty === 'easy') {
    const shuffled = hand.slice().sort(() => rng() - 0.5);
    selected = shuffled.slice(0, maxCards === 2 && rng() < 0.5 ? 2 : 1);
  } else {
    const counts = getColorCounts(hand);
    const ranked = hand.map((c) => {
      let badness = getCardPoints(c);
      if (c.type === 'shield') badness = difficulty === 'medium' ? -20 : -500;
      else if (c.type === 'wild4') badness = difficulty === 'medium' ? -10 : -300;
      else if (c.type === 'vortex') badness = -220;
      else if (c.type === 'gift') badness = -200;
      else if (c.type === 'lock') badness = -180;
      else if (c.type === 'mirror') badness = -160;
      else if (c.type === 'wild') badness = -120;
      else if (c.type === 'bomb') badness = -60;
      else if (c.type === 'storm') badness = -50;
      else if (c.type === 'draw2') badness = -40;
      else if (c.type === 'skip' || c.type === 'reverse') badness = -30;
      else if (c.type === 'number') {
        badness = (c.value || 0) * 2 + (counts[c.color] === 1 ? 18 : 0);
      }
      if (hand.length <= 2) {
        badness = 1000;
      }
      return { card: c, badness };
    });

    ranked.sort((a, b) => b.badness - a.badness);

    if (hand.length <= 2) {
      selected = ranked.slice(0, maxCards).map((r) => r.card);
    } else if (difficulty === 'hard' || difficulty === 'master') {
      const safe = ranked.filter((r) => r.badness > -100);
      if (safe.length >= 2) {
        selected = safe.slice(0, 2).map((r) => r.card);
      } else if (safe.length === 1) {
        selected = [safe[0].card];
      } else {
        selected = [ranked[0].card];
      }
    } else {
      selected = ranked.slice(0, maxCards).map((r) => r.card);
    }
  }

  const remaining = hand.filter(
    (c) => !selected.some((s) => s.id === c.id)
  );
  const chosenColor = chooseColor(
    publicState,
    remaining.length > 0 ? remaining : hand,
    memory,
    difficulty,
    'gift',
    rng
  );

  return {
    targetIndex: target.index,
    cardIds: selected.map((c) => c.id),
    chosenColor,
  };
}

export function chooseDrawnDecision(
  publicState,
  hand,
  drawnCard,
  memory,
  difficulty = 'medium',
  rng = Math.random
) {
  if (!drawnCard) return 'pass';
  if (difficulty === 'easy') {
    return rng() < 0.7 ? 'play' : 'pass';
  }
  if (difficulty === 'medium') {
    if (drawnCard.type === 'shield' && hand.length > 1) return 'pass';
    return 'play';
  }
  if (hand.length === 1) return 'play';
  if (drawnCard.type === 'shield') return 'pass';
  if (
    publicState.bomb &&
    publicState.bomb.active &&
    publicState.bomb.count <= 1 &&
    !isBombDefuseCard(drawnCard, publicState.activeColor)
  ) {
    return 'pass';
  }
  if (drawnCard.type === 'vortex') {
    const leader = getLeaderOpponent(publicState, publicState.currentPlayerIndex);
    if (leader && hand.length <= leader.handCount + 1) return 'pass';
  }
  return 'play';
}

export function shouldBotPassRiskingBomb(publicState) {
  return getBombRiskForNext(publicState, publicState.currentPlayerIndex);
}
