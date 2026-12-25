import { COLORS } from '../engine/constants.js';

export class BotMemory {
  constructor(playerCount = 2) {
    this.playerCount = playerCount;
    this.reset(playerCount);
  }

  reset(playerCount = this.playerCount) {
    this.playerCount = playerCount;
    this.voidColorsByPlayer = Array.from({ length: playerCount }, () => new Set());
    this.seenCounts = {
      shield: 0,
      wild4: 0,
      wild: 0,
      bomb: 0,
      storm: 0,
      vortex: 0,
      gift: 0,
      lock: 0,
      mirror: 0,
      draw2: 0,
      skip: 0,
      reverse: 0,
      defuseByColor: {
        red: 0,
        yellow: 0,
        green: 0,
        blue: 0,
      },
    };
    this.totalCardsPlayed = 0;
  }

  observeEvent(event) {
    if (!event || !event.type) return;

    if (event.type === 'round_started') {
      this.reset(this.playerCount);
      if (event.topCard) {
        this._recordSeenCard(event.topCard);
      }
      return;
    }

    if (event.type === 'card_played') {
      const { playerIndex, card } = event;
      if (card) {
        this._recordSeenCard(card);
        if (
          COLORS.includes(card.color) &&
          typeof playerIndex === 'number' &&
          this.voidColorsByPlayer[playerIndex]
        ) {
          this.voidColorsByPlayer[playerIndex].delete(card.color);
        }
      }
      return;
    }

    if (event.type === 'cards_drawn') {
      if (
        event.reason === 'continuous' &&
        typeof event.playerIndex === 'number' &&
        COLORS.includes(event.activeColor) &&
        this.voidColorsByPlayer[event.playerIndex]
      ) {
        this.voidColorsByPlayer[event.playerIndex].add(event.activeColor);
      }
      return;
    }

    if (event.type === 'vortex_triggered') {
      for (const set of this.voidColorsByPlayer) {
        set.clear();
      }
    }
  }

  _recordSeenCard(card) {
    this.totalCardsPlayed += 1;
    if (card.type in this.seenCounts) {
      this.seenCounts[card.type] += 1;
    }
    if (
      card.type === 'number' &&
      COLORS.includes(card.color) &&
      (card.value === 7 || card.value === 8 || card.value === 9)
    ) {
      this.seenCounts.defuseByColor[card.color] += 1;
    }
  }

  hasVoidColor(playerIndex, color) {
    if (!this.voidColorsByPlayer[playerIndex]) return false;
    return this.voidColorsByPlayer[playerIndex].has(color);
  }

  getVoidColors(playerIndex) {
    if (!this.voidColorsByPlayer[playerIndex]) return [];
    return [...this.voidColorsByPlayer[playerIndex]];
  }

  remainingDefuseCardsInColor(color) {
    if (!COLORS.includes(color)) return 0;
    const seen = this.seenCounts.defuseByColor[color] || 0;
    return Math.max(0, 6 - seen);
  }

  remainingShieldsEstimate(hand = []) {
    const inHand = hand.filter((c) => c.type === 'shield').length;
    return Math.max(0, 4 - this.seenCounts.shield - inHand);
  }

  remainingWildsEstimate(hand = []) {
    const inHand = hand.filter((c) => c.isWild).length;
    const seenWilds =
      this.seenCounts.wild +
      this.seenCounts.wild4 +
      this.seenCounts.shield +
      this.seenCounts.vortex +
      this.seenCounts.gift +
      this.seenCounts.lock +
      this.seenCounts.mirror;
    return Math.max(0, 19 - seenWilds - inHand);
  }
}
