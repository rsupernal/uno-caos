import { COLORS, DEFAULT_ENABLED_SPECIALS } from './constants.js';

let nextCardUid = 1;

export function makeCard(color, type, value = null, isWild = false) {
  return {
    id: `c_${nextCardUid++}`,
    color,
    type,
    value,
    isWild,
  };
}

export function resetCardUidCounter() {
  nextCardUid = 1;
}

export function createDeck(enabledSpecials = DEFAULT_ENABLED_SPECIALS) {
  const specials = { ...DEFAULT_ENABLED_SPECIALS, ...(enabledSpecials || {}) };
  const deck = [];

  for (const color of COLORS) {
    deck.push(makeCard(color, 'number', 0, false));
    for (let n = 1; n <= 9; n++) {
      deck.push(makeCard(color, 'number', n, false));
      deck.push(makeCard(color, 'number', n, false));
    }
    for (let i = 0; i < 2; i++) {
      deck.push(makeCard(color, 'skip', null, false));
      deck.push(makeCard(color, 'reverse', null, false));
      deck.push(makeCard(color, 'draw2', null, false));
    }
  }

  for (let i = 0; i < 4; i++) {
    deck.push(makeCard('wild', 'wild', null, true));
    deck.push(makeCard('wild', 'wild4', null, true));
  }

  if (specials.shield) {
    for (let i = 0; i < 4; i++) {
      deck.push(makeCard('wild', 'shield', null, true));
    }
  }

  if (specials.bomb) {
    for (const color of COLORS) {
      deck.push(makeCard(color, 'bomb', null, false));
    }
  }

  if (specials.storm) {
    for (const color of COLORS) {
      deck.push(makeCard(color, 'storm', null, false));
    }
  }

  if (specials.vortex) {
    for (let i = 0; i < 2; i++) {
      deck.push(makeCard('wild', 'vortex', null, true));
    }
  }

  if (specials.gift) {
    for (let i = 0; i < 3; i++) {
      deck.push(makeCard('wild', 'gift', null, true));
    }
  }

  if (specials.lock) {
    for (let i = 0; i < 3; i++) {
      deck.push(makeCard('wild', 'lock', null, true));
    }
  }

  if (specials.mirror) {
    for (let i = 0; i < 3; i++) {
      deck.push(makeCard('wild', 'mirror', null, true));
    }
  }

  return deck;
}

export function shuffle(cards, rng = Math.random) {
  const arr = cards.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function drawCardFromState(state, rng = Math.random, onReshuffle = null) {
  if (state.drawPile.length === 0) {
    if (state.discardPile.length <= 1) {
      return null;
    }
    const topCard = state.discardPile[state.discardPile.length - 1];
    const recyclable = state.discardPile.slice(0, -1);
    state.drawPile = shuffle(recyclable, rng);
    state.discardPile = [topCard];
    if (typeof onReshuffle === 'function') {
      onReshuffle(state.drawPile.length);
    }
  }
  return state.drawPile.pop() || null;
}
