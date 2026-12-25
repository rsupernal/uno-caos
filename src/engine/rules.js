import { ACTIVE_SPECIAL_TYPES, CARD_POINTS, COMBOABLE_TYPES } from './constants.js';

export function isActiveSpecialType(type) {
  return ACTIVE_SPECIAL_TYPES.includes(type);
}

export function isComboableType(type) {
  return COMBOABLE_TYPES.includes(type);
}

export function isBombDefuseCard(card, activeColor) {
  if (!card) return false;
  if (card.isWild) return true;
  return (
    card.color === activeColor &&
    card.type === 'number' &&
    (card.value === 7 || card.value === 8 || card.value === 9)
  );
}

export function getCardPoints(card) {
  if (!card) return 0;
  if (card.type === 'number') return card.value || 0;
  return CARD_POINTS[card.type] || 0;
}

export function calculateHandPoints(hand) {
  if (!Array.isArray(hand)) return 0;
  return hand.reduce((sum, card) => sum + getCardPoints(card), 0);
}

export function canPlayCard(card, state) {
  if (!card || !state) return false;

  if (state.pendingDraw > 0) {
    if (card.type === 'shield') return true;
    if (!state.config.stacking) return false;

    const effectiveMirrorType =
      card.type === 'mirror' ? state.lastSpecialPlayed : card.type;

    if (state.pendingDrawType === 'draw2') {
      return effectiveMirrorType === 'draw2' || effectiveMirrorType === 'wild4';
    }
    if (state.pendingDrawType === 'wild4') {
      return effectiveMirrorType === 'wild4';
    }
    return false;
  }

  if (card.isWild) return true;

  if (state.colorLock && state.colorLock.turnsRemaining > 0) {
    return card.color === state.colorLock.color;
  }

  const topCard = state.topCard
    ? state.topCard
    : state.discardPile && state.discardPile.length > 0
      ? state.discardPile[state.discardPile.length - 1]
      : null;

  if (!topCard) return true;

  if (card.color === state.activeColor) return true;
  if (
    card.type === 'number' &&
    topCard.type === 'number' &&
    card.value === topCard.value
  ) {
    return true;
  }
  if (card.type !== 'number' && card.type === topCard.type) {
    return true;
  }
  return false;
}

export function canComboCards(firstCard, nextCard, state) {
  if (!firstCard || !nextCard || !state) return false;
  if (state.config && state.config.combos === false) return false;
  if (firstCard.id === nextCard.id) return false;
  if (!isComboableType(firstCard.type)) return false;
  if (firstCard.type !== nextCard.type) return false;

  if (firstCard.type === 'number' && firstCard.value !== nextCard.value) {
    return false;
  }

  if (state.pendingDraw > 0) {
    if (!state.config?.stacking) return false;
    if (firstCard.type !== 'draw2' && firstCard.type !== 'wild4') {
      return false;
    }
  }

  if (
    state.colorLock &&
    state.colorLock.turnsRemaining > 0 &&
    !nextCard.isWild &&
    nextCard.color !== state.colorLock.color
  ) {
    return false;
  }

  return true;
}

export function canPlayCombo(cards, state) {
  if (!Array.isArray(cards) || cards.length === 0 || !state) return false;
  if (cards.length === 1) {
    return canPlayCard(cards[0], state);
  }
  if (state.config && state.config.combos === false) return false;

  const seen = new Set();
  for (const c of cards) {
    if (!c || !c.id || seen.has(c.id)) return false;
    seen.add(c.id);
  }

  if (!canPlayCard(cards[0], state)) return false;
  for (let i = 1; i < cards.length; i++) {
    if (!canComboCards(cards[0], cards[i], state)) return false;
  }
  return true;
}

export function getComboPartners(firstCard, hand, state) {
  if (!firstCard || !Array.isArray(hand) || !state) return [];
  if (state.config && state.config.combos === false) return [];
  if (!canPlayCard(firstCard, state)) return [];
  return hand.filter((c) => canComboCards(firstCard, c, state));
}

export function getPlayableCards(hand, state) {
  return hand.filter((card) => canPlayCard(card, state));
}

export function needsColorSelection(type) {
  return (
    type === 'wild' ||
    type === 'wild4' ||
    type === 'vortex' ||
    type === 'lock' ||
    type === 'gift' ||
    type === 'storm' ||
    type === 'bomb'
  );
}

export function getRuleContextFromView(view) {
  if (!view) return null;
  return {
    config: view.config,
    topCard: view.topCard,
    activeColor: view.activeColor,
    pendingDraw: view.pendingDraw,
    pendingDrawType: view.pendingDrawType,
    colorLock: view.colorLock,
    lastSpecialPlayed: view.lastSpecialPlayed,
  };
}

export function canViewPlayerPlayCard(view, cardId) {
  if (!view || !cardId) return false;
  const viewerIndex = typeof view.viewerIndex === 'number' ? view.viewerIndex : 0;
  if (view.currentPlayerIndex !== viewerIndex) return false;
  const card = (view.myHand || []).find((c) => c.id === cardId);
  if (!card) return false;
  const ctx = getRuleContextFromView(view);
  if (view.phase === 'AWAITING_DRAWN_DECISION') {
    return card.id === view.drawnPlayableCardId && canPlayCard(card, ctx);
  }
  if (view.phase !== 'AWAITING_TURN') return false;
  return canPlayCard(card, ctx);
}

export function canViewPlayerPlayCombo(view, cardIds) {
  if (!view || !Array.isArray(cardIds) || cardIds.length === 0) return false;
  if (cardIds.length === 1) return canViewPlayerPlayCard(view, cardIds[0]);
  if (view.config && view.config.combos === false) return false;
  const viewerIndex = typeof view.viewerIndex === 'number' ? view.viewerIndex : 0;
  if (view.currentPlayerIndex !== viewerIndex) return false;
  if (view.phase !== 'AWAITING_TURN' && view.phase !== 'AWAITING_DRAWN_DECISION') {
    return false;
  }
  if (
    view.phase === 'AWAITING_DRAWN_DECISION' &&
    cardIds[0] !== view.drawnPlayableCardId
  ) {
    return false;
  }
  const cards = [];
  const seen = new Set();
  for (const id of cardIds) {
    if (seen.has(id)) return false;
    seen.add(id);
    const found = (view.myHand || []).find((c) => c.id === id);
    if (!found) return false;
    cards.push(found);
  }
  return canPlayCombo(cards, getRuleContextFromView(view));
}

export function getViewPlayerComboPartners(view, firstCardId) {
  if (!view || !firstCardId) return [];
  if (view.config && view.config.combos === false) return [];
  if (!canViewPlayerPlayCard(view, firstCardId)) return [];
  const firstCard = (view.myHand || []).find((c) => c.id === firstCardId);
  if (!firstCard) return [];
  return getComboPartners(firstCard, view.myHand || [], getRuleContextFromView(view));
}

export function sanitizeEventsForPlayer(events, forPlayerIndex) {
  if (!Array.isArray(events)) return [];
  return events.map((ev) => {
    if (!ev || typeof ev !== 'object') return ev;
    if (
      ev.type === 'cards_drawn' &&
      ev.playerIndex !== forPlayerIndex &&
      Array.isArray(ev.cards)
    ) {
      return {
        ...ev,
        cards: ev.cards.map((_, i) => ({ id: `hidden_draw_${i}`, hidden: true })),
      };
    }
    if (
      ev.type === 'gift_sent' &&
      ev.fromIndex !== forPlayerIndex &&
      Array.isArray(ev.cards)
    ) {
      return {
        ...ev,
        cards: ev.cards.map((_, i) => ({ id: `hidden_gift_${i}`, hidden: true })),
      };
    }
    return { ...ev };
  });
}
