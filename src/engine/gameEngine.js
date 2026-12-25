import {
  COLORS,
  DEFAULT_CONFIG,
  DEFAULT_ENABLED_SPECIALS,
  GAME_MODES,
} from './constants.js';
import { createDeck, drawCardFromState, shuffle } from './deck.js';
import {
  calculateHandPoints,
  canPlayCard,
  canPlayCombo,
  getComboPartners,
  isActiveSpecialType,
  isBombDefuseCard,
} from './rules.js';

function normalizeRoster(roster, defaultDifficulty) {
  if (!Array.isArray(roster) || roster.length < 2) return null;
  const clamped = roster.slice(0, 4);
  return clamped.map((entry, idx) => {
    const isHuman = Boolean(entry && entry.isHuman);
    const rawName = String((entry && entry.name) || '').trim();
    const fallbackName = isHuman
      ? idx === 0
        ? 'Anfitrião'
        : `Jogador ${idx + 1}`
      : `Robô ${idx}`;
    const diff = ['easy', 'medium', 'hard', 'master'].includes(entry?.difficulty)
      ? entry.difficulty
      : defaultDifficulty;
    return {
      id: String(entry?.id || (isHuman ? `p_human_${idx}` : `p_bot_${idx}`)),
      name: rawName.slice(0, 18) || fallbackName,
      isHuman,
      difficulty: isHuman ? null : diff,
    };
  });
}

function normalizeConfig(config = {}) {
  const botCount = Math.min(3, Math.max(1, Number(config.botCount) || 1));
  const difficulty = ['easy', 'medium', 'hard', 'master'].includes(
    config.difficulty
  )
    ? config.difficulty
    : DEFAULT_CONFIG.difficulty;
  const mode = GAME_MODES[config.mode] ? config.mode : DEFAULT_CONFIG.mode;
  const stacking =
    typeof config.stacking === 'boolean'
      ? config.stacking
      : DEFAULT_CONFIG.stacking;
  const combos =
    typeof config.combos === 'boolean'
      ? config.combos
      : DEFAULT_CONFIG.combos;
  const enabledSpecials = {
    ...DEFAULT_ENABLED_SPECIALS,
    ...(config.enabledSpecials || {}),
  };
  const playerRoster = normalizeRoster(config.playerRoster, difficulty);
  return {
    botCount,
    difficulty,
    mode,
    stacking,
    combos,
    enabledSpecials,
    playerRoster,
  };
}

export class GameEngine {
  constructor(config = {}, rng = Math.random) {
    this.rng = rng;
    this.config = normalizeConfig(config);
    this.listeners = new Set();
    this.roundNumber = 0;
    this.players = this._createPlayers();
    this.state = null;
    this.lastRoundSummary = null;
    this.matchWinnerIndex = null;
    this.startRound();
  }

  _createPlayers() {
    if (Array.isArray(this.config.playerRoster) && this.config.playerRoster.length >= 2) {
      return this.config.playerRoster.map((entry, idx) => ({
        id: entry.id,
        index: idx,
        name: entry.name,
        isHuman: entry.isHuman,
        difficulty: entry.isHuman ? null : entry.difficulty || this.config.difficulty,
        hand: [],
        score: 0,
      }));
    }

    const players = [
      {
        id: 'p_human',
        index: 0,
        name: 'Você',
        isHuman: true,
        difficulty: null,
        hand: [],
        score: 0,
      },
    ];
    for (let i = 1; i <= this.config.botCount; i++) {
      players.push({
        id: `p_bot_${i}`,
        index: i,
        name: `Robô ${i}`,
        isHuman: false,
        difficulty: this.config.difficulty,
        hand: [],
        score: 0,
      });
    }
    return players;
  }

  setSeatControl(playerIndex, { isHuman, name, difficulty } = {}) {
    const player = this.players[playerIndex];
    if (!player) return false;
    if (typeof isHuman === 'boolean') {
      player.isHuman = isHuman;
      player.difficulty = isHuman ? null : difficulty || this.config.difficulty;
    }
    if (typeof name === 'string' && name.trim()) {
      player.name = name.trim().slice(0, 18);
    }
    return true;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _emit(type, payload = {}) {
    const event = { type, ...payload, timestamp: Date.now() };
    if (this.state) {
      this.state.eventLog.push(event);
      if (this.state.eventLog.length > 60) {
        this.state.eventLog.shift();
      }
    }
    for (const listener of this.listeners) {
      listener(event);
    }
    return event;
  }

  _nextIndex(fromIndex, steps = 1) {
    const n = this.players.length;
    return (((fromIndex + steps * this.state.direction) % n) + n) % n;
  }

  _isColorLocked() {
    return Boolean(this.state.colorLock && this.state.colorLock.turnsRemaining > 0);
  }

  _getTargetScore() {
    return GAME_MODES[this.config.mode]?.targetScore || null;
  }

  startRound() {
    this.roundNumber += 1;
    this.lastRoundSummary = null;

    const fullDeck = shuffle(
      createDeck(this.config.enabledSpecials),
      this.rng
    );

    for (const p of this.players) {
      p.hand = [];
    }

    for (let r = 0; r < 7; r++) {
      for (const p of this.players) {
        p.hand.push(fullDeck.pop());
      }
    }

    let firstCardIdx = fullDeck.findIndex((c) => c.type === 'number');
    if (firstCardIdx === -1) {
      firstCardIdx = fullDeck.findIndex((c) => !c.isWild);
    }
    if (firstCardIdx === -1) firstCardIdx = 0;
    const [firstCard] = fullDeck.splice(firstCardIdx, 1);

    const starter =
      this.roundNumber === 1
        ? 0
        : (this.roundNumber - 1) % this.players.length;

    this.state = {
      phase: 'AWAITING_TURN',
      currentPlayerIndex: starter,
      direction: 1,
      drawPile: fullDeck,
      discardPile: [firstCard],
      activeColor: COLORS.includes(firstCard.color) ? firstCard.color : 'red',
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
      eventLog: [],
    };

    this._emit('round_started', {
      roundNumber: this.roundNumber,
      starterIndex: starter,
      topCard: firstCard,
      activeColor: this.state.activeColor,
    });
    return this.getPublicView(0);
  }

  resetMatch(newConfig = null) {
    if (newConfig) {
      this.config = normalizeConfig(newConfig);
    }
    this.roundNumber = 0;
    this.matchWinnerIndex = null;
    this.lastRoundSummary = null;
    this.players = this._createPlayers();
    return this.startRound();
  }

  getTopCard() {
    if (!this.state || this.state.discardPile.length === 0) return null;
    return this.state.discardPile[this.state.discardPile.length - 1];
  }

  getPublicView(forPlayerIndex = 0) {
    const s = this.state;
    const topCard = this.getTopCard();
    const myPlayer = this.players[forPlayerIndex];
    return {
      viewerIndex: forPlayerIndex,
      config: {
        ...this.config,
        enabledSpecials: { ...this.config.enabledSpecials },
      },
      roundNumber: this.roundNumber,
      targetScore: this._getTargetScore(),
      phase: s.phase,
      currentPlayerIndex: s.currentPlayerIndex,
      direction: s.direction,
      drawPileCount: s.drawPile.length,
      discardPileCount: s.discardPile.length,
      topCard: topCard ? { ...topCard } : null,
      activeColor: s.activeColor,
      pendingDraw: s.pendingDraw,
      pendingDrawType: s.pendingDrawType,
      lastAttackerIndex: s.lastAttackerIndex,
      bomb: s.bomb ? { ...s.bomb } : null,
      colorLock: s.colorLock ? { ...s.colorLock } : null,
      lastSpecialPlayed: s.lastSpecialPlayed,
      drawnPlayableCardId: s.drawnPlayableCardId,
      pendingAction: s.pendingAction ? { ...s.pendingAction } : null,
      pendingAttack: s.pendingAttack
        ? {
            kind: s.pendingAttack.kind,
            amount: s.pendingAttack.amount,
            fromIndex: s.pendingAttack.fromIndex,
            targetIndex: s.pendingAttack.targetIndex,
            giftCount: s.pendingAttack.giftCards
              ? s.pendingAttack.giftCards.length
              : 0,
            originalFromIndex: s.pendingAttack.originalFromIndex,
          }
        : null,
      players: this.players.map((p) => ({
        id: p.id,
        index: p.index,
        name: p.name,
        isHuman: p.isHuman,
        difficulty: p.difficulty,
        handCount: p.hand.length,
        score: p.score,
      })),
      myHand: myPlayer ? myPlayer.hand.map((c) => ({ ...c })) : [],
      lastRoundSummary: this.lastRoundSummary,
      matchWinnerIndex: this.matchWinnerIndex,
    };
  }

  canPlayerPlayCard(playerIndex, cardId) {
    const player = this.players[playerIndex];
    if (!player) return false;
    if (this.state.currentPlayerIndex !== playerIndex) return false;
    const card = player.hand.find((c) => c.id === cardId);
    if (!card) return false;
    if (this.state.phase === 'AWAITING_DRAWN_DECISION') {
      return (
        card.id === this.state.drawnPlayableCardId &&
        canPlayCard(card, this._getRuleContext())
      );
    }
    if (this.state.phase !== 'AWAITING_TURN') return false;
    return canPlayCard(card, this._getRuleContext());
  }

  canPlayerPlayCombo(playerIndex, cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length === 0) return false;
    if (cardIds.length === 1) return this.canPlayerPlayCard(playerIndex, cardIds[0]);
    if (!this.config.combos) return false;
    const player = this.players[playerIndex];
    if (!player || this.state.currentPlayerIndex !== playerIndex) return false;
    if (
      this.state.phase !== 'AWAITING_TURN' &&
      this.state.phase !== 'AWAITING_DRAWN_DECISION'
    ) {
      return false;
    }
    if (
      this.state.phase === 'AWAITING_DRAWN_DECISION' &&
      cardIds[0] !== this.state.drawnPlayableCardId
    ) {
      return false;
    }
    const cards = [];
    const seen = new Set();
    for (const id of cardIds) {
      if (seen.has(id)) return false;
      seen.add(id);
      const found = player.hand.find((c) => c.id === id);
      if (!found) return false;
      cards.push(found);
    }
    return canPlayCombo(cards, this._getRuleContext());
  }

  getPlayerComboPartners(playerIndex, firstCardId) {
    if (!this.config.combos) return [];
    if (!this.canPlayerPlayCard(playerIndex, firstCardId)) return [];
    const player = this.players[playerIndex];
    const firstCard = player.hand.find((c) => c.id === firstCardId);
    if (!firstCard) return [];
    return getComboPartners(firstCard, player.hand, this._getRuleContext());
  }

  _getRuleContext() {
    return {
      config: this.config,
      pendingDraw: this.state.pendingDraw,
      pendingDrawType: this.state.pendingDrawType,
      colorLock: this.state.colorLock,
      topCard: this.getTopCard(),
      discardPile: this.state.discardPile,
      activeColor: this.state.activeColor,
      lastSpecialPlayed: this.state.lastSpecialPlayed,
    };
  }

  _hasShield(playerIndex) {
    return this.players[playerIndex].hand.some((c) => c.type === 'shield');
  }

  _decrementColorLockIfNeeded() {
    if (this.state.skipLockDecrementOnce) {
      this.state.skipLockDecrementOnce = false;
      return;
    }
    if (this.state.colorLock && this.state.colorLock.turnsRemaining > 0) {
      this.state.colorLock.turnsRemaining -= 1;
      if (this.state.colorLock.turnsRemaining <= 0) {
        const expiredColor = this.state.colorLock.color;
        this.state.colorLock = null;
        this._emit('lock_expired', { color: expiredColor });
      }
    }
  }

  _checkUnoAlert(playerIndex) {
    const player = this.players[playerIndex];
    if (player && player.hand.length === 1) {
      this._emit('uno_alert', {
        playerIndex,
        playerName: player.name,
      });
    }
  }

  _finishRound(winnerIndex, winningCard = null) {
    const winner = this.players[winnerIndex];
    const handDetails = [];
    let roundPoints = 0;

    for (const p of this.players) {
      const pts = p.index === winnerIndex ? 0 : calculateHandPoints(p.hand);
      roundPoints += pts;
      handDetails.push({
        index: p.index,
        name: p.name,
        isHuman: p.isHuman,
        remainingCount: p.hand.length,
        pointsGiven: pts,
        remainingCards: p.hand.map((c) => ({ ...c })),
      });
    }

    winner.score += roundPoints;

    const targetScore = this._getTargetScore();
    const isMatchOver = !targetScore || winner.score >= targetScore;

    this.lastRoundSummary = {
      roundNumber: this.roundNumber,
      winnerIndex,
      winnerName: winner.name,
      winningCard: winningCard ? { ...winningCard } : null,
      roundPoints,
      targetScore,
      isMatchOver,
      standings: this.players
        .map((p) => ({
          index: p.index,
          name: p.name,
          isHuman: p.isHuman,
          score: p.score,
          handCount: p.hand.length,
        }))
        .sort((a, b) => b.score - a.score),
      handDetails,
    };

    if (isMatchOver) {
      this.state.phase = 'MATCH_OVER';
      this.matchWinnerIndex = winnerIndex;
      this._emit('match_ended', {
        winnerIndex,
        winnerName: winner.name,
        summary: this.lastRoundSummary,
      });
    } else {
      this.state.phase = 'ROUND_OVER';
      this._emit('round_ended', {
        winnerIndex,
        winnerName: winner.name,
        summary: this.lastRoundSummary,
      });
    }
  }

  _advanceTurn(fromIndex, steps = 1) {
    this._decrementColorLockIfNeeded();
    this.state.drawnPlayableCardId = null;
    this.state.pendingAction = null;
    this.state.currentPlayerIndex = this._nextIndex(fromIndex, steps);
    this.state.phase = 'AWAITING_TURN';
  }

  _drawMany(playerIndex, count, reason) {
    const drawn = [];
    const reshuffledAt = [];
    for (let i = 0; i < count; i++) {
      const card = drawCardFromState(this.state, this.rng, (recycledCount) => {
        reshuffledAt.push({ index: drawn.length, recycledCount });
        this._emit('deck_reshuffled', { recycledCount });
      });
      if (!card) break;
      this.players[playerIndex].hand.push(card);
      drawn.push(card);
    }
    this._emit('cards_drawn', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      count: drawn.length,
      cards: drawn.map((c) => ({ ...c })),
      reason,
      activeColor: this.state.activeColor,
      reshuffledAt,
    });
    return drawn;
  }

  _evaluateBombTickOrDefuse(playerIndex, card, effectiveType, prevActiveColor) {
    if (!this.state.bomb || !this.state.bomb.active) {
      return { exploded: false, defused: false, rearmed: false };
    }
    if (effectiveType === 'bomb') {
      return { exploded: false, defused: false, rearmed: true };
    }
    if (card && isBombDefuseCard(card, prevActiveColor)) {
      const oldColor = this.state.bomb.color;
      this.state.bomb = null;
      this._emit('bomb_defused', {
        playerIndex,
        playerName: this.players[playerIndex].name,
        color: oldColor,
        card: { ...card },
      });
      return { exploded: false, defused: true, rearmed: false };
    }

    this.state.bomb.count -= 1;
    if (this.state.bomb.count <= 0) {
      return { exploded: true, defused: false, rearmed: false };
    }
    this._emit('bomb_tick', {
      count: this.state.bomb.count,
      color: this.state.bomb.color,
      playerIndex,
    });
    return { exploded: false, defused: false, rearmed: false };
  }

  _triggerBombExplosion(victimIndex, resumeInfo) {
    const armedBy =
      this.state.bomb && this.state.bomb.armedByIndex !== undefined
        ? this.state.bomb.armedByIndex
        : this._nextIndex(victimIndex, -1);

    const bombColor = this.state.bomb ? this.state.bomb.color : this.state.activeColor;
    this.state.bomb = null;

    this._emit('bomb_exploded', {
      victimIndex,
      victimName: this.players[victimIndex].name,
      armedByIndex: armedBy,
      color: bombColor,
      amount: 6,
    });

    if (this._hasShield(victimIndex)) {
      this.state.pendingAttack = {
        kind: 'bomb',
        amount: 6,
        fromIndex: armedBy,
        targetIndex: victimIndex,
        originalFromIndex: armedBy,
        resumeInfo,
      };
      this.state.phase = 'AWAITING_SHIELD_REACTION';
      this._emit('shield_prompt', {
        kind: 'bomb',
        amount: 6,
        fromIndex: armedBy,
        targetIndex: victimIndex,
      });
      return true;
    }

    this._drawMany(victimIndex, 6, 'bomb');
    return false;
  }

  _resumeAfterAttackResolution(attack, penalizedIndex) {
    if (attack.kind === 'draw') {
      this.state.pendingDraw = 0;
      this.state.pendingDrawType = null;
      this.state.lastAttackerIndex = null;
      this.state.pendingAttack = null;
      this._advanceTurn(penalizedIndex, 1);
      return;
    }

    const resume = attack.resumeInfo;
    this.state.pendingAttack = null;

    if (resume) {
      if (resume.winnerPendingCheck !== null && resume.winnerPendingCheck !== undefined) {
        if (this.players[resume.winnerPendingCheck].hand.length === 0) {
          this._finishRound(resume.winnerPendingCheck, resume.winningCard);
          return;
        }
      }
      if (resume.type === 'pending_color') {
        this.state.pendingAction = resume.pendingAction;
        this.state.phase = 'AWAITING_COLOR';
        return;
      }
      if (resume.type === 'pending_gift') {
        this.state.pendingAction = resume.pendingAction;
        this.state.phase = 'AWAITING_GIFT_SELECTION';
        return;
      }
      if (resume.type === 'advance') {
        this._checkUnoAlert(resume.actorIndex);
        this._advanceTurn(resume.actorIndex, resume.steps || 1);
        return;
      }
    }

    this._advanceTurn(penalizedIndex, 1);
  }

  playCard(playerIndex, cardId) {
    const s = this.state;
    if (s.currentPlayerIndex !== playerIndex) {
      return { ok: false, error: 'Não é o seu turno.' };
    }
    if (s.phase !== 'AWAITING_TURN' && s.phase !== 'AWAITING_DRAWN_DECISION') {
      return { ok: false, error: 'Ação inválida nesta etapa.' };
    }

    const player = this.players[playerIndex];
    const cardIdx = player.hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) {
      return { ok: false, error: 'Carta não encontrada na mão.' };
    }
    const card = player.hand[cardIdx];

    if (s.phase === 'AWAITING_DRAWN_DECISION' && card.id !== s.drawnPlayableCardId) {
      return { ok: false, error: 'Você só pode jogar a carta recém-comprada ou passar.' };
    }
    if (!canPlayCard(card, this._getRuleContext())) {
      return { ok: false, error: 'Esta carta não pode ser jogada agora.' };
    }

    if (s.pendingDraw > 0 && card.type === 'shield') {
      player.hand.splice(cardIdx, 1);
      s.discardPile.push(card);
      this._emit('card_played', {
        playerIndex,
        playerName: player.name,
        card: { ...card },
        effectiveType: 'shield',
        activeColor: s.activeColor,
        wasReactive: true,
      });

      if (player.hand.length === 0) {
        this._finishRound(playerIndex, card);
        return { ok: true };
      }

      const rawTarget =
        s.lastAttackerIndex !== null && s.lastAttackerIndex !== playerIndex
          ? s.lastAttackerIndex
          : this._nextIndex(playerIndex, 1);

      this._emit('shield_reflected', {
        byIndex: playerIndex,
        byName: player.name,
        toIndex: rawTarget,
        toName: this.players[rawTarget].name,
        kind: 'draw',
        amount: s.pendingDraw,
      });

      this._checkUnoAlert(playerIndex);

      if (this._hasShield(rawTarget)) {
        s.pendingAttack = {
          kind: 'draw',
          amount: s.pendingDraw,
          fromIndex: playerIndex,
          targetIndex: rawTarget,
          originalFromIndex: playerIndex,
        };
        s.phase = 'AWAITING_SHIELD_REACTION';
        this._emit('shield_prompt', {
          kind: 'draw',
          amount: s.pendingDraw,
          fromIndex: playerIndex,
          targetIndex: rawTarget,
        });
        return { ok: true };
      }

      this._drawMany(rawTarget, s.pendingDraw, 'reflected_draw');
      s.pendingDraw = 0;
      s.pendingDrawType = null;
      s.lastAttackerIndex = null;
      this._advanceTurn(rawTarget, 1);
      return { ok: true };
    }

    player.hand.splice(cardIdx, 1);
    s.discardPile.push(card);

    const prevActiveColor = s.activeColor;
    const isMirror = card.type === 'mirror';
    const effectiveType = isMirror
      ? s.lastSpecialPlayed || 'wild'
      : card.type;

    if (isMirror && s.lastSpecialPlayed) {
      this._emit('mirror_cloned', {
        playerIndex,
        playerName: player.name,
        clonedType: s.lastSpecialPlayed,
      });
    }

    this._emit('card_played', {
      playerIndex,
      playerName: player.name,
      card: { ...card },
      effectiveType,
      activeColor: s.activeColor,
    });

    if (isActiveSpecialType(card.type)) {
      s.lastSpecialPlayed = card.type;
    }

    const bombResult =
      s.pendingDraw === 0
        ? this._evaluateBombTickOrDefuse(
            playerIndex,
            card,
            effectiveType,
            prevActiveColor
          )
        : { exploded: false, defused: false, rearmed: false };

    if (player.hand.length === 0) {
      if (effectiveType === 'gift') {
        this._finishRound(playerIndex, card);
        return { ok: true };
      }
      if (effectiveType !== 'storm' && effectiveType !== 'vortex') {
        this._finishRound(playerIndex, card);
        return { ok: true };
      }
      this._finishRound(playerIndex, card);
      return { ok: true };
    }

    const finishOrResume = (nextStep) => {
      if (bombResult.exploded) {
        const paused = this._triggerBombExplosion(playerIndex, nextStep);
        if (paused) return true;
      }
      return false;
    };

    if (effectiveType === 'number') {
      if (!this._isColorLocked()) {
        s.activeColor = card.color;
      }
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true };
    }

    if (effectiveType === 'shield') {
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true };
    }

    if (effectiveType === 'skip') {
      if (!this._isColorLocked() && !isMirror) {
        s.activeColor = card.color;
      }
      const skippedIndex = this._nextIndex(playerIndex, 1);
      this._emit('player_skipped', {
        byIndex: playerIndex,
        skippedIndex,
        skippedName: this.players[skippedIndex].name,
        viaReverse: false,
      });
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 2 })) {
        return { ok: true };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 2);
      return { ok: true };
    }

    if (effectiveType === 'reverse') {
      if (!this._isColorLocked() && !isMirror) {
        s.activeColor = card.color;
      }
      let steps = 1;
      if (this.players.length === 2) {
        steps = 2;
        const skippedIndex = this._nextIndex(playerIndex, 1);
        this._emit('player_skipped', {
          byIndex: playerIndex,
          skippedIndex,
          skippedName: this.players[skippedIndex].name,
          viaReverse: true,
        });
      } else {
        s.direction *= -1;
        this._emit('direction_reversed', { direction: s.direction });
      }
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps })) {
        return { ok: true };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, steps);
      return { ok: true };
    }

    if (effectiveType === 'draw2') {
      if (!this._isColorLocked() && !isMirror) {
        s.activeColor = card.color;
      }
      s.pendingDraw += 2;
      s.pendingDrawType = 'draw2';
      s.lastAttackerIndex = playerIndex;
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true };
    }

    if (effectiveType === 'wild') {
      if (this._isColorLocked()) {
        if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
          return { ok: true };
        }
        this._checkUnoAlert(playerIndex);
        this._advanceTurn(playerIndex, 1);
        return { ok: true };
      }
      const pendingAction = {
        type: 'color',
        reason: 'wild',
        actorIndex: playerIndex,
      };
      if (finishOrResume({ type: 'pending_color', pendingAction })) {
        return { ok: true };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_COLOR';
      return { ok: true };
    }

    if (effectiveType === 'wild4') {
      s.pendingDraw += 4;
      s.pendingDrawType = 'wild4';
      s.lastAttackerIndex = playerIndex;
      if (this._isColorLocked()) {
        if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
          return { ok: true };
        }
        this._checkUnoAlert(playerIndex);
        this._advanceTurn(playerIndex, 1);
        return { ok: true };
      }
      const pendingAction = {
        type: 'color',
        reason: 'wild4',
        actorIndex: playerIndex,
      };
      if (finishOrResume({ type: 'pending_color', pendingAction })) {
        return { ok: true };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_COLOR';
      return { ok: true };
    }

    if (effectiveType === 'bomb') {
      if (isMirror && !this._isColorLocked()) {
        const pendingAction = {
          type: 'color',
          reason: 'bomb_mirror',
          actorIndex: playerIndex,
        };
        s.pendingAction = pendingAction;
        s.phase = 'AWAITING_COLOR';
        return { ok: true };
      }
      const bombColor = this._isColorLocked()
        ? s.colorLock.color
        : isMirror
          ? s.activeColor
          : card.color;
      s.activeColor = bombColor;
      s.bomb = {
        active: true,
        count: 3,
        color: bombColor,
        armedByIndex: playerIndex,
      };
      this._emit('bomb_armed', {
        playerIndex,
        playerName: player.name,
        color: bombColor,
        count: 3,
      });
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true };
    }

    if (effectiveType === 'storm') {
      if (isMirror && !this._isColorLocked()) {
        const pendingAction = {
          type: 'color',
          reason: 'storm_mirror',
          actorIndex: playerIndex,
          card: { ...card },
        };
        if (finishOrResume({ type: 'pending_color', pendingAction })) {
          return { ok: true };
        }
        s.pendingAction = pendingAction;
        s.phase = 'AWAITING_COLOR';
        return { ok: true };
      }
      const stormColor = this._isColorLocked()
        ? s.colorLock.color
        : isMirror
          ? s.activeColor
          : card.color;
      s.activeColor = stormColor;
      const tossed = this._executeStorm(playerIndex, stormColor, card);
      if (player.hand.length === 0) {
        this._finishRound(playerIndex, card);
        return { ok: true };
      }
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true };
    }

    if (effectiveType === 'vortex') {
      this._executeVortex(playerIndex);
      if (this._isColorLocked()) {
        if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
          return { ok: true };
        }
        this._checkUnoAlert(playerIndex);
        this._advanceTurn(playerIndex, 1);
        return { ok: true };
      }
      const pendingAction = {
        type: 'color',
        reason: 'vortex',
        actorIndex: playerIndex,
      };
      if (finishOrResume({ type: 'pending_color', pendingAction })) {
        return { ok: true };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_COLOR';
      return { ok: true };
    }

    if (effectiveType === 'gift') {
      const pendingAction = {
        type: 'gift',
        actorIndex: playerIndex,
        card: { ...card },
        needsColor: !this._isColorLocked(),
      };
      if (finishOrResume({ type: 'pending_gift', pendingAction })) {
        return { ok: true };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_GIFT_SELECTION';
      return { ok: true };
    }

    if (effectiveType === 'lock') {
      const pendingAction = {
        type: 'color',
        reason: 'lock',
        actorIndex: playerIndex,
      };
      if (finishOrResume({ type: 'pending_color', pendingAction })) {
        return { ok: true };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_COLOR';
      return { ok: true };
    }

    return { ok: false, error: `Tipo de carta desconhecido: ${effectiveType}` };
  }

  playCombo(playerIndex, cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length === 0) {
      return { ok: false, error: 'Selecione ao menos uma carta.' };
    }
    if (cardIds.length === 1) {
      return this.playCard(playerIndex, cardIds[0]);
    }

    const s = this.state;
    if (!this.config.combos) {
      return { ok: false, error: 'Combos estão desativados nesta partida.' };
    }
    if (!this.canPlayerPlayCombo(playerIndex, cardIds)) {
      return { ok: false, error: 'Essas cartas não formam um combo válido agora.' };
    }

    const player = this.players[playerIndex];
    const cards = [];
    for (const id of cardIds) {
      const idx = player.hand.findIndex((c) => c.id === id);
      if (idx === -1) {
        return { ok: false, error: 'Carta do combo não encontrada na mão.' };
      }
      cards.push(player.hand[idx]);
    }

    const idSet = new Set(cardIds);
    player.hand = player.hand.filter((c) => !idSet.has(c.id));

    const prevActiveColor = s.activeColor;
    const firstCard = cards[0];
    const lastCard = cards[cards.length - 1];
    const effectiveType = firstCard.type;
    const count = cards.length;

    let projectedColor = prevActiveColor;
    if (!this._isColorLocked() && !lastCard.isWild && COLORS.includes(lastCard.color)) {
      projectedColor = lastCard.color;
    }

    this._emit('combo_played', {
      playerIndex,
      playerName: player.name,
      cards: cards.map((c) => ({ ...c })),
      count,
      effectiveType,
      activeColor: projectedColor,
    });

    cards.forEach((card, i) => {
      s.discardPile.push(card);
      const stepColor =
        !this._isColorLocked() && !card.isWild && COLORS.includes(card.color)
          ? card.color
          : s.activeColor;
      this._emit('card_played', {
        playerIndex,
        playerName: player.name,
        card: { ...card },
        effectiveType,
        activeColor: stepColor,
        comboIndex: i,
        comboTotal: count,
      });
    });

    if (isActiveSpecialType(effectiveType)) {
      s.lastSpecialPlayed = effectiveType;
    }

    let bombResult = { exploded: false, defused: false, rearmed: false };
    if (s.pendingDraw === 0 && s.bomb && s.bomb.active) {
      if (effectiveType === 'bomb') {
        bombResult = { exploded: false, defused: false, rearmed: true };
      } else {
        const defuser = cards.find((c) => isBombDefuseCard(c, prevActiveColor));
        if (defuser) {
          const oldColor = s.bomb.color;
          s.bomb = null;
          this._emit('bomb_defused', {
            playerIndex,
            playerName: player.name,
            color: oldColor,
            card: { ...defuser },
          });
          bombResult = { exploded: false, defused: true, rearmed: false };
        } else {
          bombResult = this._evaluateBombTickOrDefuse(
            playerIndex,
            null,
            effectiveType,
            prevActiveColor
          );
        }
      }
    }

    if (player.hand.length === 0) {
      this._finishRound(playerIndex, lastCard);
      return { ok: true, comboCount: count };
    }

    const finishOrResume = (nextStep) => {
      if (bombResult.exploded) {
        const paused = this._triggerBombExplosion(playerIndex, nextStep);
        if (paused) return true;
      }
      return false;
    };

    if (effectiveType === 'number') {
      if (!this._isColorLocked()) {
        s.activeColor = lastCard.color;
      }
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true, comboCount: count };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'skip') {
      if (!this._isColorLocked()) {
        s.activeColor = lastCard.color;
      }
      const skipCount =
        this.players.length === 2
          ? 1
          : Math.min(count, this.players.length - 1);
      for (let step = 1; step <= skipCount; step++) {
        const skippedIndex = this._nextIndex(playerIndex, step);
        this._emit('player_skipped', {
          byIndex: playerIndex,
          skippedIndex,
          skippedName: this.players[skippedIndex].name,
          viaReverse: false,
        });
      }
      const steps = skipCount + 1;
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps })) {
        return { ok: true, comboCount: count };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, steps);
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'reverse') {
      if (!this._isColorLocked()) {
        s.activeColor = lastCard.color;
      }
      let steps = 1;
      if (this.players.length === 2) {
        steps = 2;
        const skippedIndex = this._nextIndex(playerIndex, 1);
        this._emit('player_skipped', {
          byIndex: playerIndex,
          skippedIndex,
          skippedName: this.players[skippedIndex].name,
          viaReverse: true,
        });
      } else {
        if (count % 2 === 1) {
          s.direction *= -1;
        }
        this._emit('direction_reversed', {
          direction: s.direction,
          comboCount: count,
        });
      }
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps })) {
        return { ok: true, comboCount: count };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, steps);
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'draw2') {
      if (!this._isColorLocked()) {
        s.activeColor = lastCard.color;
      }
      s.pendingDraw += 2 * count;
      s.pendingDrawType = 'draw2';
      s.lastAttackerIndex = playerIndex;
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true, comboCount: count };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'wild') {
      if (this._isColorLocked()) {
        if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
          return { ok: true, comboCount: count };
        }
        this._checkUnoAlert(playerIndex);
        this._advanceTurn(playerIndex, 1);
        return { ok: true, comboCount: count };
      }
      const pendingAction = {
        type: 'color',
        reason: 'wild',
        actorIndex: playerIndex,
      };
      if (finishOrResume({ type: 'pending_color', pendingAction })) {
        return { ok: true, comboCount: count };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_COLOR';
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'wild4') {
      s.pendingDraw += 4 * count;
      s.pendingDrawType = 'wild4';
      s.lastAttackerIndex = playerIndex;
      if (this._isColorLocked()) {
        if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
          return { ok: true, comboCount: count };
        }
        this._checkUnoAlert(playerIndex);
        this._advanceTurn(playerIndex, 1);
        return { ok: true, comboCount: count };
      }
      const pendingAction = {
        type: 'color',
        reason: 'wild4',
        actorIndex: playerIndex,
      };
      if (finishOrResume({ type: 'pending_color', pendingAction })) {
        return { ok: true, comboCount: count };
      }
      s.pendingAction = pendingAction;
      s.phase = 'AWAITING_COLOR';
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'bomb') {
      const bombColor = this._isColorLocked()
        ? s.colorLock.color
        : lastCard.color;
      s.activeColor = bombColor;
      s.bomb = {
        active: true,
        count: 3,
        color: bombColor,
        armedByIndex: playerIndex,
      };
      this._emit('bomb_armed', {
        playerIndex,
        playerName: player.name,
        color: bombColor,
        count: 3,
      });
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true, comboCount: count };
    }

    if (effectiveType === 'storm') {
      const targetColors = this._isColorLocked()
        ? [s.colorLock.color]
        : [...new Set(cards.map((c) => c.color).filter((c) => COLORS.includes(c)))];
      const finalColor = this._isColorLocked()
        ? s.colorLock.color
        : lastCard.color;
      s.activeColor = finalColor;

      const remaining = [];
      const tossed = [];
      for (const c of player.hand) {
        if (!c.isWild && targetColors.includes(c.color)) {
          tossed.push(c);
        } else {
          remaining.push(c);
        }
      }
      player.hand = remaining;

      if (tossed.length > 0) {
        const top = s.discardPile.pop();
        for (const c of tossed) {
          s.discardPile.push(c);
        }
        s.discardPile.push(top || lastCard);
      }

      this._emit('storm_triggered', {
        playerIndex,
        playerName: player.name,
        color: finalColor,
        colors: targetColors,
        count: tossed.length,
        cards: tossed.map((c) => ({ ...c })),
      });

      if (player.hand.length === 0) {
        this._finishRound(playerIndex, lastCard);
        return { ok: true, comboCount: count };
      }
      if (finishOrResume({ type: 'advance', actorIndex: playerIndex, steps: 1 })) {
        return { ok: true, comboCount: count };
      }
      this._checkUnoAlert(playerIndex);
      this._advanceTurn(playerIndex, 1);
      return { ok: true, comboCount: count };
    }

    return { ok: false, error: `Combo não suportado para: ${effectiveType}` };
  }

  _executeStorm(playerIndex, color, stormCard) {
    const player = this.players[playerIndex];
    const remaining = [];
    const tossed = [];
    for (const c of player.hand) {
      if (c.color === color && !c.isWild) {
        tossed.push(c);
      } else {
        remaining.push(c);
      }
    }
    player.hand = remaining;

    if (tossed.length > 0) {
      const top = this.state.discardPile.pop();
      for (const c of tossed) {
        this.state.discardPile.push(c);
      }
      this.state.discardPile.push(top || stormCard);
    }

    this._emit('storm_triggered', {
      playerIndex,
      playerName: player.name,
      color,
      count: tossed.length,
      cards: tossed.map((c) => ({ ...c })),
    });
    return tossed.length;
  }

  _executeVortex(playerIndex) {
    const pool = [];
    for (const p of this.players) {
      while (p.hand.length > 0) {
        pool.push(p.hand.pop());
      }
    }
    const shuffled = shuffle(pool, this.rng);
    let cursor = this._nextIndex(playerIndex, 1);
    while (shuffled.length > 0) {
      this.players[cursor].hand.push(shuffled.pop());
      cursor = this._nextIndex(cursor, 1);
    }
    this._emit('vortex_triggered', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      counts: this.players.map((p) => p.hand.length),
    });
  }

  chooseColor(playerIndex, color) {
    const s = this.state;
    if (s.phase !== 'AWAITING_COLOR' || !s.pendingAction) {
      return { ok: false, error: 'Não está aguardando escolha de cor.' };
    }
    if (s.pendingAction.actorIndex !== playerIndex) {
      return { ok: false, error: 'Não é a sua escolha de cor.' };
    }
    if (!COLORS.includes(color)) {
      return { ok: false, error: 'Cor inválida.' };
    }

    const reason = s.pendingAction.reason;
    const card = s.pendingAction.card || this.getTopCard();
    s.activeColor = color;
    s.pendingAction = null;

    if (reason === 'lock') {
      s.colorLock = {
        color,
        turnsRemaining: 2 * this.players.length,
      };
      s.skipLockDecrementOnce = true;
      this._emit('lock_activated', {
        playerIndex,
        playerName: this.players[playerIndex].name,
        color,
        turnsRemaining: s.colorLock.turnsRemaining,
      });
    } else if (reason === 'bomb_mirror') {
      s.bomb = {
        active: true,
        count: 3,
        color,
        armedByIndex: playerIndex,
      };
      this._emit('bomb_armed', {
        playerIndex,
        playerName: this.players[playerIndex].name,
        color,
        count: 3,
      });
    } else if (reason === 'storm_mirror') {
      this._executeStorm(playerIndex, color, card);
      if (this.players[playerIndex].hand.length === 0) {
        this._finishRound(playerIndex, card);
        return { ok: true };
      }
    } else {
      this._emit('color_chosen', {
        playerIndex,
        playerName: this.players[playerIndex].name,
        color,
        reason,
      });
    }

    this._checkUnoAlert(playerIndex);
    this._advanceTurn(playerIndex, 1);
    return { ok: true };
  }

  submitGift(playerIndex, targetIndex, cardIds, chosenColor = null) {
    const s = this.state;
    if (s.phase !== 'AWAITING_GIFT_SELECTION' || !s.pendingAction) {
      return { ok: false, error: 'Não está aguardando seleção de Presente de Grego.' };
    }
    if (s.pendingAction.actorIndex !== playerIndex) {
      return { ok: false, error: 'Não é o seu turno de escolher presente.' };
    }
    if (
      targetIndex === playerIndex ||
      targetIndex < 0 ||
      targetIndex >= this.players.length
    ) {
      return { ok: false, error: 'Alvo inválido.' };
    }

    const sender = this.players[playerIndex];
    const uniqueIds = [...new Set(cardIds || [])];
    const maxAllowed = Math.min(2, sender.hand.length);
    if (uniqueIds.length < 1 || uniqueIds.length > maxAllowed) {
      return { ok: false, error: `Selecione entre 1 e ${maxAllowed} carta(s).` };
    }

    const giftCards = [];
    for (const id of uniqueIds) {
      const found = sender.hand.find((c) => c.id === id);
      if (!found) return { ok: false, error: 'Carta inválida para presente.' };
      giftCards.push(found);
    }

    sender.hand = sender.hand.filter((c) => !uniqueIds.includes(c.id));

    if (!this._isColorLocked()) {
      const safeColor = COLORS.includes(chosenColor)
        ? chosenColor
        : s.activeColor;
      s.activeColor = safeColor;
    }

    const giftCardObj = s.pendingAction.card || this.getTopCard();
    s.pendingAction = null;

    this._emit('gift_sent', {
      fromIndex: playerIndex,
      fromName: sender.name,
      toIndex: targetIndex,
      toName: this.players[targetIndex].name,
      count: giftCards.length,
      cards: giftCards.map((c) => ({ ...c })),
      activeColor: s.activeColor,
    });

    if (this._hasShield(targetIndex)) {
      s.pendingAttack = {
        kind: 'gift',
        amount: 2,
        fromIndex: playerIndex,
        targetIndex,
        originalFromIndex: playerIndex,
        giftCards,
        resumeInfo: {
          type: 'advance',
          actorIndex: playerIndex,
          steps: 1,
          winnerPendingCheck: playerIndex,
          winningCard: giftCardObj,
        },
      };
      s.phase = 'AWAITING_SHIELD_REACTION';
      this._emit('shield_prompt', {
        kind: 'gift',
        amount: giftCards.length,
        fromIndex: playerIndex,
        targetIndex,
      });
      return { ok: true };
    }

    for (const c of giftCards) {
      this.players[targetIndex].hand.push(c);
    }

    this._emit('gift_delivered', {
      fromIndex: playerIndex,
      toIndex: targetIndex,
      count: giftCards.length,
    });

    if (sender.hand.length === 0) {
      this._finishRound(playerIndex, giftCardObj);
      return { ok: true };
    }

    this._checkUnoAlert(playerIndex);
    this._advanceTurn(playerIndex, 1);
    return { ok: true };
  }

  respondToShield(playerIndex, useShield) {
    const s = this.state;
    if (s.phase !== 'AWAITING_SHIELD_REACTION' || !s.pendingAttack) {
      return { ok: false, error: 'Nenhum ataque aguardando reação.' };
    }
    const attack = s.pendingAttack;
    if (attack.targetIndex !== playerIndex) {
      return { ok: false, error: 'Não é você quem deve reagir ao ataque.' };
    }

    const defender = this.players[playerIndex];

    if (useShield) {
      const shieldIdx = defender.hand.findIndex((c) => c.type === 'shield');
      if (shieldIdx === -1) {
        return { ok: false, error: 'Você não possui Escudo Refletor.' };
      }
      const [shieldCard] = defender.hand.splice(shieldIdx, 1);
      s.discardPile.push(shieldCard);

      this._emit('card_played', {
        playerIndex,
        playerName: defender.name,
        card: { ...shieldCard },
        effectiveType: 'shield',
        activeColor: s.activeColor,
        wasReactive: true,
      });

      let newTarget = attack.fromIndex;
      if (newTarget === playerIndex) {
        newTarget = this._nextIndex(playerIndex, 1);
      }

      let returnedGiftCount = 0;
      if (attack.kind === 'gift') {
        const returned = attack.giftCards || [];
        returnedGiftCount = returned.length;
        for (const c of returned) {
          this.players[attack.originalFromIndex].hand.push(c);
        }
        attack.giftCards = [];
        attack.kind = 'gift_ricochet';
        attack.amount = 2;
      }

      const reflectPayload = {
        byIndex: playerIndex,
        byName: defender.name,
        toIndex: newTarget,
        toName: this.players[newTarget].name,
        kind: attack.kind,
        amount: attack.amount,
      };
      if (returnedGiftCount > 0) {
        reflectPayload.returnedGiftCount = returnedGiftCount;
      }
      this._emit('shield_reflected', reflectPayload);

      if (defender.hand.length === 0) {
        s.pendingDraw = 0;
        s.pendingDrawType = null;
        s.lastAttackerIndex = null;
        s.pendingAttack = null;
        this._finishRound(playerIndex, shieldCard);
        return { ok: true };
      }

      this._checkUnoAlert(playerIndex);

      attack.fromIndex = playerIndex;
      attack.targetIndex = newTarget;

      if (this._hasShield(newTarget)) {
        this._emit('shield_prompt', {
          kind: attack.kind,
          amount: attack.amount,
          fromIndex: playerIndex,
          targetIndex: newTarget,
        });
        return { ok: true };
      }

      this._drawMany(newTarget, attack.amount, `reflected_${attack.kind}`);
      this._resumeAfterAttackResolution(attack, newTarget);
      return { ok: true };
    }

    if (attack.kind === 'gift') {
      const delivered = attack.giftCards || [];
      for (const c of delivered) {
        defender.hand.push(c);
      }
      attack.giftCards = [];
      this._emit('gift_delivered', {
        fromIndex: attack.fromIndex,
        toIndex: playerIndex,
        count: delivered.length,
      });
      this._resumeAfterAttackResolution(attack, playerIndex);
      return { ok: true };
    }

    this._drawMany(playerIndex, attack.amount, attack.kind);
    this._resumeAfterAttackResolution(attack, playerIndex);
    return { ok: true };
  }

  acceptPendingDraw(playerIndex) {
    const s = this.state;
    if (s.phase !== 'AWAITING_TURN' || s.currentPlayerIndex !== playerIndex) {
      return { ok: false, error: 'Ação inválida agora.' };
    }
    if (s.pendingDraw <= 0) {
      return { ok: false, error: 'Não há compra acumulada pendente.' };
    }
    const amount = s.pendingDraw;
    this._drawMany(playerIndex, amount, 'penalty');
    s.pendingDraw = 0;
    s.pendingDrawType = null;
    s.lastAttackerIndex = null;
    this._advanceTurn(playerIndex, 1);
    return { ok: true };
  }

  drawContinuous(playerIndex) {
    const s = this.state;
    if (s.phase !== 'AWAITING_TURN' || s.currentPlayerIndex !== playerIndex) {
      return { ok: false, error: 'Não é possível comprar agora.' };
    }
    if (s.pendingDraw > 0) {
      return this.acceptPendingDraw(playerIndex);
    }

    const drawn = [];
    const reshuffledAt = [];
    let playableCard = null;
    const ruleCtx = this._getRuleContext();

    while (true) {
      const card = drawCardFromState(s, this.rng, (recycledCount) => {
        reshuffledAt.push({ index: drawn.length, recycledCount });
        this._emit('deck_reshuffled', { recycledCount });
      });
      if (!card) break;
      this.players[playerIndex].hand.push(card);
      drawn.push(card);
      if (canPlayCard(card, ruleCtx)) {
        playableCard = card;
        break;
      }
    }

    this._emit('cards_drawn', {
      playerIndex,
      playerName: this.players[playerIndex].name,
      count: drawn.length,
      cards: drawn.map((c) => ({ ...c })),
      reason: 'continuous',
      activeColor: s.activeColor,
      foundPlayable: Boolean(playableCard),
      reshuffledAt,
    });

    if (playableCard) {
      s.drawnPlayableCardId = playableCard.id;
      s.phase = 'AWAITING_DRAWN_DECISION';
      return { ok: true, drawn, playableCard: { ...playableCard } };
    }

    this._emit('deck_exhausted', { playerIndex });
    const bombResult = this._evaluateBombTickOrDefuse(
      playerIndex,
      null,
      null,
      s.activeColor
    );
    if (bombResult.exploded) {
      const paused = this._triggerBombExplosion(playerIndex, {
        type: 'advance',
        actorIndex: playerIndex,
        steps: 1,
      });
      if (paused) return { ok: true, drawn, playableCard: null };
    }
    this._advanceTurn(playerIndex, 1);
    return { ok: true, drawn, playableCard: null };
  }

  passAfterDraw(playerIndex) {
    const s = this.state;
    if (
      s.phase !== 'AWAITING_DRAWN_DECISION' ||
      s.currentPlayerIndex !== playerIndex
    ) {
      return { ok: false, error: 'Você não pode passar a vez agora.' };
    }
    s.drawnPlayableCardId = null;
    const bombResult = this._evaluateBombTickOrDefuse(
      playerIndex,
      null,
      null,
      s.activeColor
    );
    if (bombResult.exploded) {
      const paused = this._triggerBombExplosion(playerIndex, {
        type: 'advance',
        actorIndex: playerIndex,
        steps: 1,
      });
      if (paused) return { ok: true };
    }
    this._emit('turn_passed', {
      playerIndex,
      playerName: this.players[playerIndex]?.name || '',
    });
    this._advanceTurn(playerIndex, 1);
    return { ok: true };
  }
}
