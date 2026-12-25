import {
  buildBotComboForCard,
  chooseColor,
  chooseDrawnDecision,
  chooseGiftPayload,
  chooseShieldReaction,
  chooseTurnAction,
} from '../ai/botAI.js';
import { BotMemory } from '../ai/botMemory.js';
import { soundEngine } from '../audio/soundEngine.js';
import {
  CARD_GUIDE_META,
  CARD_SHORT_PT,
  COLOR_HEX,
  COLOR_LABELS_PT,
  DEFAULT_CONFIG,
  DEFAULT_ENABLED_SPECIALS,
  DIFFICULTIES,
  GAME_MODES,
} from '../engine/constants.js';
import { GameEngine } from '../engine/gameEngine.js';
import {
  canViewPlayerPlayCard,
  canViewPlayerPlayCombo,
  getViewPlayerComboPartners,
  isActiveSpecialType,
} from '../engine/rules.js';
import {
  PeerRoom,
  buildInviteUrl,
  clearRoomCodeFromUrl,
  getOrCreateClientId,
  getRoomCodeFromUrl,
  loadSavedPlayerName,
  normalizeRoomCode,
  sanitizeNickname,
  savePlayerName,
} from '../net/peerRoom.js';
import { recordMatch } from '../storage/statsStore.js';
import { CardAnimator } from './animator.js';
import {
  describeCard,
  escapeHtml,
  renderCardBackHTML,
  renderCardHTML,
} from './cardRenderer.js';
import {
  applyPreset,
  countEnabledSpecials,
  renderColorPickerBody,
  renderEndModalBody,
  renderGiftModalBody,
  renderGuideModalBody,
  renderOnlineModalBody,
  renderSetupModalBody,
  renderShieldReactionBody,
  renderStatsModalBody,
  resetStats,
} from './modals.js';
import {
  computeBotDelay,
  computeInterTurnBeat,
  isReducedMotion,
  scaleAnimDuration,
} from './pacing.js';

const CARD_SUMMARY_BY_TYPE = Object.fromEntries(
  CARD_GUIDE_META.map((m) => [m.type, m.summary])
);

const ARENA_COLOR_GLOW = {
  red: 'rgba(229, 37, 33, 0.24)',
  yellow: 'rgba(245, 183, 0, 0.24)',
  green: 'rgba(31, 168, 79, 0.24)',
  blue: 'rgba(28, 109, 208, 0.25)',
  wild: 'rgba(245, 197, 66, 0.22)',
  neutral: 'rgba(255, 255, 255, 0.12)',
};

const appState = {
  draftConfig: {
    ...DEFAULT_CONFIG,
    enabledSpecials: { ...DEFAULT_ENABLED_SPECIALS },
  },
  engine: null,
  remoteView: null,
  mySeatIndex: 0,
  memory: null,
  sessionToken: 0,
  lastActionText: 'Configure a mesa para começar!',
  pendingDealBannerText: null,
  guideTab: 'new',
  giftDraft: null,
  selectedCardIds: [],
  inspectedCardId: null,
  matchRecorded: false,
  overlayModal: null, // 'setup' | 'online' | 'guide' | 'stats' | null
  setupReturnTarget: null, // 'online' when customizing rules from P2P modal
  isAnimating: false,
  isDealing: false,
  thinkingBotIndex: null,
  lastActorWasBot: false,
  awaitingRemoteAck: false,
  remoteAckTimer: null,
  activeTimers: new Set(),
  pendingWaiters: new Set(),
  pendingBotCancel: null,
  toastTimers: new Set(),
  pulseCleanups: new Map(),
  captureBuffer: null,
  discardTopCardId: null,
  discardUnderlayCard: null,
  discardLastSpecial: null,
  lastActiveColor: null,
  lastBombCount: null,
  drawPileInitialized: false,
  currentModalKey: null,
  animator: null,
  mp: {
    room: null,
    role: null, // 'host' | 'guest' | null
    phase: 'entry', // 'entry' | 'connecting' | 'lobby'
    tab: 'create', // 'create' | 'join'
    nickname: loadSavedPlayerName(),
    joinCode: '',
    maxPlayers: 4,
    fillWithBots: true,
    errorText: '',
    infoText: '',
    lobby: null,
    myClientId: getOrCreateClientId(),
    actionSeq: 0,
    remoteActionQueue: [],
    drainingRemoteActions: false,
    guestQueue: [],
    drainingGuestQueue: false,
  },
};

const els = {
  tableStage: document.getElementById('table-stage'),
  oppTop: document.getElementById('opp-slot-top'),
  oppLeft: document.getElementById('opp-slot-left'),
  oppRight: document.getElementById('opp-slot-right'),
  statusPills: document.getElementById('status-pills'),
  pileArena: document.getElementById('pile-arena'),
  directionRing: document.getElementById('direction-ring'),
  drawBtn: document.getElementById('draw-pile-btn'),
  drawCount: document.getElementById('draw-count'),
  discardWrap: document.getElementById('discard-wrap'),
  actionBanner: document.getElementById('action-banner'),
  playerToolbar: document.getElementById('player-toolbar'),
  selectionTray: document.getElementById('selection-tray'),
  handScroll: document.getElementById('hand-scroll'),
  handFan: document.getElementById('hand-fan'),
  fxFlightLayer: document.getElementById('fx-flight-layer'),
  fxLayer: document.getElementById('fx-toast-layer'),
  subtitle: document.getElementById('brand-subtitle'),
  btnOnline: document.getElementById('btn-online'),
  btnOnlineLabel: document.getElementById('btn-online-label'),
  btnNew: document.getElementById('btn-new-game'),
  btnGuide: document.getElementById('btn-guide'),
  btnStats: document.getElementById('btn-stats'),
  btnMute: document.getElementById('btn-mute'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalCard: document.getElementById('modal-card'),
  modalTitle: document.getElementById('modal-title'),
  modalClose: document.getElementById('modal-close'),
  modalBody: document.getElementById('modal-body'),
  modalFooter: document.getElementById('modal-footer'),
};

appState.animator = new CardAnimator(els.fxFlightLayer, {
  getCardSize: () => getCanonicalCardSize(),
});

function getMySeatIndex() {
  return typeof appState.mySeatIndex === 'number' ? appState.mySeatIndex : 0;
}

function isOnlineMode() {
  return Boolean(appState.mp.room && !appState.mp.room.destroyed && appState.mp.room.status !== 'closed');
}

function isOnlineHost() {
  return isOnlineMode() && appState.mp.role === 'host';
}

function isOnlineGuest() {
  return isOnlineMode() && appState.mp.role === 'guest';
}

function hasActiveMatch() {
  return Boolean(appState.engine || appState.remoteView);
}

function getActiveView() {
  if (appState.engine) {
    return appState.engine.getPublicView(getMySeatIndex());
  }
  return appState.remoteView;
}

function updateOnlineButton() {
  if (!els.btnOnline) return;
  const connected = isOnlineMode();
  els.btnOnline.classList.toggle('is-connected', connected);
  if (els.btnOnlineLabel) {
    els.btnOnlineLabel.textContent =
      connected && appState.mp.room?.roomCode
        ? `Sala ${appState.mp.room.roomCode}`
        : 'Online';
  }
}

function trackToastTimeout(fn, delayMs) {
  const tid = setTimeout(() => {
    appState.toastTimers.delete(tid);
    fn();
  }, Math.max(0, Math.round(delayMs)));
  appState.toastTimers.add(tid);
  return tid;
}

function cancelPendingBotTimer() {
  if (typeof appState.pendingBotCancel === 'function') {
    const cancel = appState.pendingBotCancel;
    appState.pendingBotCancel = null;
    try {
      cancel();
    } catch {
      // ignore
    }
  }
}

function sleep(ms, token = appState.sessionToken) {
  if (token !== appState.sessionToken) return Promise.resolve(false);
  const delay = Math.max(0, Math.round(Number(ms) || 0));
  if (delay === 0) return Promise.resolve(token === appState.sessionToken);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      appState.activeTimers.delete(tid);
      appState.pendingWaiters.delete(cancel);
      resolve(ok);
    };
    const cancel = () => {
      clearTimeout(tid);
      finish(false);
    };
    const tid = setTimeout(() => finish(token === appState.sessionToken), delay);
    appState.activeTimers.add(tid);
    appState.pendingWaiters.add(cancel);
  });
}

function cancelAllAsyncWork({ bumpSession = true, clearToasts = true } = {}) {
  if (bumpSession) {
    appState.sessionToken += 1;
  }

  cancelPendingBotTimer();

  if (appState.animator) {
    appState.animator.cancelAll();
  }

  for (const tid of appState.activeTimers) {
    clearTimeout(tid);
  }
  appState.activeTimers.clear();

  const waiters = Array.from(appState.pendingWaiters);
  appState.pendingWaiters.clear();
  for (const cancel of waiters) {
    try {
      cancel();
    } catch {
      // ignore
    }
  }

  // Immediately clear all active transient pulse classes and their timers
  const pulseEntries = [];
  for (const perEl of appState.pulseCleanups.values()) {
    for (const entry of perEl.values()) {
      pulseEntries.push(entry);
    }
  }
  appState.pulseCleanups.clear();
  for (const entry of pulseEntries) {
    clearTimeout(entry.timerId);
    try {
      entry.cleanup();
    } catch {
      // ignore
    }
  }

  appState.isAnimating = false;
  appState.isDealing = false;
  appState.pendingDealBannerText = null;
  appState.thinkingBotIndex = null;
  appState.captureBuffer = null;
  appState.selectedCardIds = [];
  appState.inspectedCardId = null;

  if (els.tableStage) {
    els.tableStage.classList.remove('is-shaking');
  }
  if (els.handFan) {
    els.handFan.classList.remove('is-locked');
  }

  if (clearToasts) {
    for (const tid of appState.toastTimers) {
      clearTimeout(tid);
    }
    appState.toastTimers.clear();
    if (els.fxLayer) {
      els.fxLayer.innerHTML = '';
    }
  }
}

function showToast(text, variant = '', baseLifetimeMs = 1900) {
  if (!els.fxLayer || !text) return;

  const isCompact = typeof window !== 'undefined' && window.innerWidth <= 820;
  const maxVisible = isCompact ? 1 : 2;
  const existing = els.fxLayer.querySelectorAll('.fx-toast:not(.is-exiting)');
  for (let i = 0; i <= existing.length - maxVisible; i++) {
    const oldest = existing[i];
    oldest.classList.add('is-exiting');
    trackToastTimeout(() => {
      if (oldest.parentNode) oldest.parentNode.removeChild(oldest);
    }, 220);
  }

  const toast = document.createElement('div');
  toast.className = `fx-toast ${variant}`.trim();
  toast.textContent = text;
  els.fxLayer.appendChild(toast);

  const scaled = scaleAnimDuration(baseLifetimeMs);
  const lifetime = Math.max(450, isCompact ? Math.min(scaled, 1450) : scaled);
  trackToastTimeout(() => {
    toast.classList.add('is-exiting');
    trackToastTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 230);
  }, lifetime);
}

function recordPacingDiagnostic(entry) {
  if (typeof window === 'undefined') return;
  if (!Array.isArray(window.__UNO_PACING_LOG__)) {
    window.__UNO_PACING_LOG__ = [];
  }
  window.__UNO_PACING_LOG__.push(entry);
  if (window.__UNO_PACING_LOG__.length > 100) {
    window.__UNO_PACING_LOG__.shift();
  }
}

function clonePublicView(view) {
  if (!view) return null;
  return {
    ...view,
    players: (view.players || []).map((p) => ({ ...p })),
    myHand: (view.myHand || []).map((c) => ({ ...c })),
    topCard: view.topCard ? { ...view.topCard } : null,
    bomb: view.bomb ? { ...view.bomb } : null,
    colorLock: view.colorLock ? { ...view.colorLock } : null,
    pendingAction: view.pendingAction ? { ...view.pendingAction } : null,
    pendingAttack: view.pendingAttack ? { ...view.pendingAttack } : null,
    config: view.config
      ? {
          ...view.config,
          enabledSpecials: { ...(view.config.enabledSpecials || {}) },
        }
      : null,
  };
}

function updateMuteButton() {
  const muted = soundEngine.isMuted();
  els.btnMute.classList.toggle('is-muted', muted);
  els.btnMute.innerHTML = muted
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg><span class="btn-label">Mudo</span>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg><span class="btn-label">Som</span>`;
}

function handleEngineEvent(event) {
  if (appState.memory) {
    appState.memory.observeEvent(event);
  }

  // Record solo bot match stats once when match ends
  if (
    event.type === 'match_ended' &&
    !appState.matchRecorded &&
    appState.engine &&
    !isOnlineMode()
  ) {
    appState.matchRecorded = true;
    const summary = event.summary;
    const humanStanding = summary.standings.find((p) => p.index === 0);
    recordMatch({
      difficulty: appState.engine.config.difficulty,
      botCount: appState.engine.config.botCount,
      mode: appState.engine.config.mode,
      won: event.winnerIndex === 0,
      playerScore: humanStanding ? humanStanding.score : 0,
      winnerName: summary.winnerName,
      rounds: summary.roundNumber,
    });
  }

  // When running inside the async sequencer, buffer events for synchronized visual/audio playback
  if (Array.isArray(appState.captureBuffer)) {
    appState.captureBuffer.push(event);
  }
}

/* ---------- Geometry & DOM Query Helpers ---------- */
function getCanonicalCardSize() {
  if (els.discardWrap && els.discardWrap.offsetWidth > 0 && els.discardWrap.offsetHeight > 0) {
    return {
      width: els.discardWrap.offsetWidth,
      height: els.discardWrap.offsetHeight,
    };
  }
  if (els.drawBtn && els.drawBtn.offsetWidth > 0 && els.drawBtn.offsetHeight > 0) {
    return {
      width: els.drawBtn.offsetWidth,
      height: els.drawBtn.offsetHeight,
    };
  }
  if (typeof window !== 'undefined' && typeof getComputedStyle === 'function') {
    const rootStyle = getComputedStyle(document.documentElement);
    const w = parseFloat(rootStyle.getPropertyValue('--card-w'));
    const h = parseFloat(rootStyle.getPropertyValue('--card-h'));
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      return { width: w, height: h };
    }
  }
  const isCompact = typeof window !== 'undefined' && window.innerWidth <= 860;
  return isCompact ? { width: 74, height: 110 } : { width: 92, height: 136 };
}

function getDeckRect() {
  return els.drawBtn ? els.drawBtn.getBoundingClientRect() : null;
}

function getDiscardRect() {
  return els.discardWrap ? els.discardWrap.getBoundingClientRect() : null;
}

function getHumanDrawTargetRect() {
  const buttons = els.handFan
    ? els.handFan.querySelectorAll('[data-play-card]')
    : [];
  const { width: cardW, height: cardH } = getCanonicalCardSize();

  if (buttons.length > 0) {
    const lastRect = buttons[buttons.length - 1].getBoundingClientRect();
    const scrollRect = els.handScroll
      ? els.handScroll.getBoundingClientRect()
      : null;
    const targetLeft = scrollRect
      ? Math.min(lastRect.left + 36, scrollRect.right - cardW - 12)
      : lastRect.left + 36;
    return {
      left: targetLeft,
      top: lastRect.top,
      width: lastRect.width || cardW,
      height: lastRect.height || cardH,
    };
  }

  const fanRect = els.handFan ? els.handFan.getBoundingClientRect() : null;
  if (fanRect && fanRect.width > 0) {
    return {
      left: fanRect.left + fanRect.width / 2 - cardW / 2,
      top: fanRect.top + Math.max(0, fanRect.height - cardH),
      width: cardW,
      height: cardH,
    };
  }
  return null;
}

function getSeatCardRect(playerIndex) {
  if (playerIndex === getMySeatIndex()) {
    return getHumanDrawTargetRect();
  }
  const pod = document.getElementById(`opp-pod-${playerIndex}`);
  if (!pod) return null;
  const fan = pod.querySelector('.opp-fan');
  return (fan || pod).getBoundingClientRect();
}

function getSeatPodRect(playerIndex) {
  if (playerIndex === getMySeatIndex()) {
    return els.playerToolbar ? els.playerToolbar.getBoundingClientRect() : null;
  }
  const pod = document.getElementById(`opp-pod-${playerIndex}`);
  return pod ? pod.getBoundingClientRect() : null;
}

function captureHandRects() {
  const map = new Map();
  if (!els.handFan) return map;
  const buttons = els.handFan.querySelectorAll('[data-play-card]');
  for (const btn of buttons) {
    const id = btn.getAttribute('data-play-card');
    if (id) {
      map.set(id, btn.getBoundingClientRect());
    }
  }
  return map;
}

function scrollHandToRight() {
  if (!els.handScroll) return;
  const maxScroll = els.handScroll.scrollWidth - els.handScroll.clientWidth;
  if (maxScroll <= 0) return;
  try {
    els.handScroll.scrollTo({
      left: els.handScroll.scrollWidth,
      behavior: isReducedMotion() ? 'auto' : 'smooth',
    });
  } catch {
    els.handScroll.scrollLeft = els.handScroll.scrollWidth;
  }
}

function clearElementPulse(el, className) {
  if (!el) return;
  const perEl = appState.pulseCleanups.get(el);
  if (perEl && perEl.has(className)) {
    const entry = perEl.get(className);
    clearTimeout(entry.timerId);
    perEl.delete(className);
    if (perEl.size === 0) {
      appState.pulseCleanups.delete(el);
    }
  }
  el.classList.remove(className);
}

function triggerElementPulse(el, className, durationMs = 340) {
  if (!el) return;
  clearElementPulse(el, className);
  void el.offsetWidth;
  el.classList.add(className);

  let perEl = appState.pulseCleanups.get(el);
  if (!perEl) {
    perEl = new Map();
    appState.pulseCleanups.set(el, perEl);
  }
  const cleanup = () => {
    clearTimeout(timerId);
    el.classList.remove(className);
    const map = appState.pulseCleanups.get(el);
    if (map && map.get(className)?.timerId === timerId) {
      map.delete(className);
      if (map.size === 0) {
        appState.pulseCleanups.delete(el);
      }
    }
  };
  const timerId = setTimeout(cleanup, Math.max(0, Math.round(durationMs)));
  perEl.set(className, { timerId, cleanup });
}

/* ---------- Differential DOM Patching ---------- */
function getOpponentAvatarText(player) {
  if (!player) return 'J';
  if (!player.isHuman) {
    const numMatch = String(player.name || '').match(/(\d+)/);
    return `R${numMatch ? numMatch[1] : player.index}`;
  }
  const clean = String(player.name || 'J').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function getOpponentRoleLabel(player) {
  if (!player) return '';
  if (player.isHuman) return 'Online';
  return player.difficulty ? DIFFICULTIES[player.difficulty]?.short || 'Robô' : 'Robô';
}

function createOpponentPodEl(player, targetScore) {
  const roleLabel = getOpponentRoleLabel(player);
  const avatarText = getOpponentAvatarText(player);
  const pod = document.createElement('div');
  pod.className = 'opponent-pod';
  pod.id = `opp-pod-${player.index}`;
  pod.dataset.playerIndex = String(player.index);
  pod.innerHTML = `
    <div class="opp-header">
      <div class="opp-avatar">${escapeHtml(avatarText)}</div>
      <div class="opp-meta">
        <div class="opp-name">
          <span class="opp-name-text">${escapeHtml(player.name)}</span>
          <span class="uno-tag ${appState.isDealing || player.handCount !== 1 ? 'is-hidden' : ''}">UNO!</span>
        </div>
        <div class="opp-sub">
          <span class="opp-sub-text">${escapeHtml(roleLabel)}${targetScore ? ` • ${player.score} pts` : ''}</span>
          <span class="opp-thinking-dots" aria-hidden="true"><span></span><span></span><span></span></span>
        </div>
      </div>
    </div>
    <div class="opp-fan">
      <div class="opp-fan-cards"></div>
      <span class="opp-count-badge">${player.handCount}</span>
    </div>
  `;
  return pod;
}

function syncOpponentSlot(slotEl, player, isActive, isThinking, targetScore) {
  if (!slotEl) return;
  if (!player) {
    if (slotEl.firstChild) slotEl.innerHTML = '';
    return;
  }

  let pod = slotEl.querySelector(`#opp-pod-${player.index}`);
  if (!pod) {
    slotEl.innerHTML = '';
    pod = createOpponentPodEl(player, targetScore);
    slotEl.appendChild(pod);
  }

  pod.classList.toggle('is-active', Boolean(isActive));
  pod.classList.toggle('is-thinking', Boolean(isThinking));

  const avatarEl = pod.querySelector('.opp-avatar');
  const expectedAvatar = getOpponentAvatarText(player);
  if (avatarEl && avatarEl.textContent !== expectedAvatar) {
    avatarEl.textContent = expectedAvatar;
  }

  const nameText = pod.querySelector('.opp-name-text');
  if (nameText && nameText.textContent !== player.name) {
    nameText.textContent = player.name;
  }

  const unoTag = pod.querySelector('.uno-tag');
  if (unoTag) {
    unoTag.classList.toggle('is-hidden', appState.isDealing || player.handCount !== 1);
  }

  const roleLabel = getOpponentRoleLabel(player);
  const subExpected = `${roleLabel}${targetScore ? ` • ${player.score} pts` : ''}`;
  const subText = pod.querySelector('.opp-sub-text');
  if (subText && subText.textContent !== subExpected) {
    subText.textContent = subExpected;
  }

  const fanCards = pod.querySelector('.opp-fan-cards');
  const visibleBacks = Math.max(0, Math.min(player.handCount, 6));
  if (fanCards) {
    while (fanCards.children.length < visibleBacks) {
      const mini = document.createElement('div');
      mini.className = 'opp-back-mini';
      fanCards.appendChild(mini);
    }
    while (fanCards.children.length > visibleBacks) {
      fanCards.removeChild(fanCards.lastElementChild);
    }
  }

  const badge = pod.querySelector('.opp-count-badge');
  if (badge) {
    const nextText = String(player.handCount);
    if (badge.textContent !== nextText) {
      badge.textContent = nextText;
      triggerElementPulse(badge, 'is-bumped', 240);
    }
  }
}

function syncOpponents(view) {
  const n = view.players.length;
  const mySeat = getMySeatIndex();
  const opponents = [];
  for (let offset = 1; offset < n; offset++) {
    const seat = (mySeat + offset) % n;
    if (view.players[seat]) opponents.push(view.players[seat]);
  }
  const targetScore = view.targetScore;
  const activeIdx =
    view.phase === 'AWAITING_SHIELD_REACTION' && view.pendingAttack
      ? view.pendingAttack.targetIndex
      : view.currentPlayerIndex;

  let topBot = null;
  let leftBot = null;
  let rightBot = null;

  if (opponents.length === 1) {
    topBot = opponents[0];
  } else if (opponents.length === 2) {
    leftBot = opponents[0];
    rightBot = opponents[1];
  } else if (opponents.length >= 3) {
    leftBot = opponents[0];
    topBot = opponents[1];
    rightBot = opponents[2];
  }

  syncOpponentSlot(
    els.oppTop,
    topBot,
    topBot && activeIdx === topBot.index,
    topBot && appState.thinkingBotIndex === topBot.index,
    targetScore
  );
  syncOpponentSlot(
    els.oppLeft,
    leftBot,
    leftBot && activeIdx === leftBot.index,
    leftBot && appState.thinkingBotIndex === leftBot.index,
    targetScore
  );
  syncOpponentSlot(
    els.oppRight,
    rightBot,
    rightBot && activeIdx === rightBot.index,
    rightBot && appState.thinkingBotIndex === rightBot.index,
    targetScore
  );
}

function syncStatusPills(view) {
  const container = els.statusPills;
  if (!container) return;

  const ensureChip = (id, className) => {
    let chip = document.getElementById(id);
    if (!chip) {
      chip = document.createElement('div');
      chip.id = id;
      chip.className = className;
      container.appendChild(chip);
    } else if (chip.className !== className && !chip.classList.contains('is-popped')) {
      chip.className = className;
    }
    return chip;
  };

  const removeChip = (id) => {
    const chip = document.getElementById(id);
    if (chip && chip.parentNode) chip.parentNode.removeChild(chip);
  };

  // Active color chip
  const colorChip = ensureChip('hud-active-color', 'status-chip color-chip');
  let dot = colorChip.querySelector('.color-dot');
  let label = colorChip.querySelector('.color-label');
  if (!dot || !label) {
    colorChip.innerHTML = `<span class="color-dot"></span><span class="color-label"></span>`;
    dot = colorChip.querySelector('.color-dot');
    label = colorChip.querySelector('.color-label');
  }
  const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 480;
  const hasColor = Boolean(view.activeColor);
  const colorHex = hasColor ? COLOR_HEX[view.activeColor] || '#fff' : '#9ab3a6';
  const colorName = hasColor ? COLOR_LABELS_PT[view.activeColor] || view.activeColor : '...';
  const colorText = isNarrow ? colorName : `Cor: ${colorName}`;
  dot.style.background = colorHex;
  if (label.textContent !== colorText) {
    label.textContent = colorText;
  }
  if (hasColor && appState.lastActiveColor && appState.lastActiveColor !== view.activeColor) {
    triggerElementPulse(colorChip, 'is-popped', 320);
  }
  appState.lastActiveColor = hasColor ? view.activeColor : null;

  // Pending draw penalty chip
  if (view.pendingDraw > 0) {
    const penChip = ensureChip('hud-penalty', 'status-chip penalty-chip');
    const penText = isNarrow
      ? `⚠ +${view.pendingDraw} cartas`
      : `⚠ Compra acumulada: +${view.pendingDraw}`;
    if (penChip.textContent !== penText) penChip.textContent = penText;
  } else {
    removeChip('hud-penalty');
  }

  // Bomb chip
  if (view.bomb && view.bomb.active) {
    const isCrit = view.bomb.count <= 1;
    const bombChip = ensureChip(
      'hud-bomb',
      `status-chip bomb-chip${isCrit ? ' is-critical' : ''}`
    );
    bombChip.classList.toggle('is-critical', isCrit);
    const bombHtml = isNarrow
      ? `Bomba +6: <strong>${view.bomb.count}</strong> • 7/8/9 ${COLOR_LABELS_PT[view.activeColor]}/Curinga`
      : `Bomba +6: <strong>${view.bomb.count}</strong> • Desarme: 7/8/9 ${COLOR_LABELS_PT[view.activeColor]} ou Curinga`;
    if (bombChip.innerHTML !== bombHtml) {
      bombChip.innerHTML = bombHtml;
    }
    if (appState.lastBombCount !== null && appState.lastBombCount !== view.bomb.count) {
      triggerElementPulse(bombChip, 'is-popped', 340);
    }
    appState.lastBombCount = view.bomb.count;
  } else {
    removeChip('hud-bomb');
    appState.lastBombCount = null;
  }

  // Color Lock chip
  if (view.colorLock && view.colorLock.turnsRemaining > 0) {
    const lockChip = ensureChip('hud-lock', 'status-chip lock-chip');
    const lockText = isNarrow
      ? `Trancado: ${COLOR_LABELS_PT[view.colorLock.color]} (${view.colorLock.turnsRemaining}t)`
      : `Trancado: ${COLOR_LABELS_PT[view.colorLock.color]} (${view.colorLock.turnsRemaining} turno(s))`;
    if (lockChip.textContent !== lockText) lockChip.textContent = lockText;
  } else {
    removeChip('hud-lock');
  }

  // Mirror chip
  if (view.config?.enabledSpecials?.mirror) {
    const mirrorChip = ensureChip('hud-mirror', 'status-chip mirror-chip');
    const mirrorLabel = view.lastSpecialPlayed
      ? CARD_SHORT_PT[view.lastSpecialPlayed] || view.lastSpecialPlayed
      : 'Curinga';
    const mirrorText = `Espelho → ${mirrorLabel}`;
    if (mirrorChip.textContent !== mirrorText) mirrorChip.textContent = mirrorText;
  } else {
    removeChip('hud-mirror');
  }
}

function syncPileArena(view) {
  if (!els.pileArena) return;
  const glow = view.activeColor
    ? ARENA_COLOR_GLOW[view.activeColor] || ARENA_COLOR_GLOW.wild
    : ARENA_COLOR_GLOW.neutral;
  els.pileArena.style.setProperty('--arena-color', glow);
  els.pileArena.classList.toggle(
    'is-locked-arena',
    Boolean(view.colorLock && view.colorLock.turnsRemaining > 0)
  );
}

function syncDirectionRing(view) {
  if (!els.directionRing) return;
  // Clean SVG arrows inside index.html: toggling .ccw flips CW <-> CCW without double-flip bug
  els.directionRing.classList.toggle('ccw', view.direction === -1);
}

function syncDrawPile(view, hasPlayable) {
  if (!els.drawBtn) return;
  if (!appState.drawPileInitialized) {
    els.drawBtn.innerHTML = `<div class="stack-depth">${renderCardBackHTML()}</div>`;
    appState.drawPileInitialized = true;
  }

  const mySeat = getMySeatIndex();
  els.drawCount.textContent = `Monte (${view.drawPileCount})`;
  const canDrawNow =
    view.currentPlayerIndex === mySeat &&
    view.phase === 'AWAITING_TURN' &&
    !appState.overlayModal &&
    !appState.isAnimating &&
    !appState.awaitingRemoteAck;

  els.drawBtn.disabled = !canDrawNow;
  els.drawBtn.classList.toggle(
    'is-pulsing',
    canDrawNow && (!hasPlayable || view.pendingDraw > 0)
  );
  els.drawBtn.classList.toggle('is-empty', view.drawPileCount === 0);
}

function syncDiscardPile(view, { discardUnderlay = undefined, triggerDiscardLand = false } = {}) {
  if (!els.discardWrap) return;

  let underlayLayer = els.discardWrap.querySelector('.discard-card-layer.is-underlay');
  let topLayer = els.discardWrap.querySelector('.discard-card-layer.is-top');

  if (!underlayLayer || !topLayer) {
    els.discardWrap.innerHTML = `
      <div class="discard-card-layer is-underlay"></div>
      <div class="discard-card-layer is-top"></div>
    `;
    underlayLayer = els.discardWrap.querySelector('.discard-card-layer.is-underlay');
    topLayer = els.discardWrap.querySelector('.discard-card-layer.is-top');
  }

  if (discardUnderlay !== undefined) {
    appState.discardUnderlayCard = discardUnderlay;
  } else if (view.discardPileCount <= 1) {
    appState.discardUnderlayCard = null;
  }

  const underlayCard = appState.discardUnderlayCard;
  const underlayId = underlayCard ? underlayCard.id : '';
  if (underlayLayer.dataset.cardId !== underlayId) {
    underlayLayer.dataset.cardId = underlayId;
    underlayLayer.innerHTML = underlayCard
      ? renderCardHTML(underlayCard, { lastSpecialPlayed: view.lastSpecialPlayed })
      : '';
  }

  const topCard = view.topCard;
  const topId = topCard ? topCard.id : '';
  const mirrorKey =
    topCard && topCard.type === 'mirror' ? String(view.lastSpecialPlayed || '') : '';
  const topChanged =
    topId !== appState.discardTopCardId || mirrorKey !== appState.discardLastSpecial;

  if (topChanged) {
    appState.discardTopCardId = topId;
    appState.discardLastSpecial = mirrorKey;
    topLayer.dataset.cardId = topId;
    topLayer.innerHTML = topCard
      ? renderCardHTML(topCard, { lastSpecialPlayed: view.lastSpecialPlayed })
      : '';
  }

  if (triggerDiscardLand) {
    triggerElementPulse(els.discardWrap, 'is-landing', 240);
  }
}

function syncPlayerToolbar(view, hasPlayable) {
  if (!els.playerToolbar) return;
  const mySeat = getMySeatIndex();
  const isMyTurn = view.currentPlayerIndex === mySeat;
  const myScore = view.players[mySeat]?.score || 0;
  const scoreTag = view.targetScore ? ` • ${myScore} pts` : '';
  const handCount = view.myHand.length;
  const cardCountLabel = `${handCount} ${handCount === 1 ? 'carta' : 'cartas'}`;
  const lockedAttr = appState.isAnimating || appState.awaitingRemoteAck ? 'disabled' : '';
  const parts = [];

  if (appState.isDealing) {
    parts.push(
      `<div class="turn-badge" id="hud-turn-badge">Distribuindo cartas... (${cardCountLabel}${scoreTag})</div>`
    );
  } else if (isMyTurn && view.phase === 'AWAITING_TURN') {
    parts.push(
      `<div class="turn-badge is-your-turn" id="hud-turn-badge">Sua vez (${cardCountLabel}${scoreTag})</div>`
    );
    if (view.pendingDraw > 0) {
      parts.push(
        `<button type="button" class="btn-action primary" id="btn-accept-draw" ${lockedAttr}>Comprar +${view.pendingDraw} cartas</button>`
      );
    } else if (!hasPlayable && !appState.isAnimating && !appState.awaitingRemoteAck) {
      parts.push(
        `<button type="button" class="btn-action gold" id="btn-draw-continuous" ${lockedAttr}>Comprar até jogar</button>`
      );
    }
  } else if (isMyTurn && view.phase === 'AWAITING_DRAWN_DECISION') {
    parts.push(
      `<div class="turn-badge is-your-turn" id="hud-turn-badge">Carta jogável comprada!</div>`
    );
    parts.push(
      `<button type="button" class="btn-action gold" id="btn-play-drawn" ${lockedAttr}>Jogar agora</button>`
    );
    parts.push(
      `<button type="button" class="btn-action secondary" id="btn-pass-drawn" ${lockedAttr}>Guardar e passar</button>`
    );
  } else if (
    view.phase === 'AWAITING_SHIELD_REACTION' &&
    view.pendingAttack &&
    view.pendingAttack.targetIndex !== mySeat
  ) {
    const defenderName = view.players[view.pendingAttack.targetIndex]?.name || 'Adversário';
    parts.push(
      `<div class="turn-badge" id="hud-turn-badge">${escapeHtml(defenderName)} reagindo ao ataque... (${cardCountLabel}${scoreTag})</div>`
    );
  } else if (appState.thinkingBotIndex !== null) {
    const botName = view.players[appState.thinkingBotIndex]?.name || 'Robô';
    parts.push(
      `<div class="turn-badge" id="hud-turn-badge">${escapeHtml(botName)} está pensando... (${cardCountLabel}${scoreTag})</div>`
    );
  } else {
    const activeName = view.players[view.currentPlayerIndex]?.name || '';
    parts.push(
      `<div class="turn-badge" id="hud-turn-badge">Vez de ${escapeHtml(activeName)} (${cardCountLabel}${scoreTag})</div>`
    );
  }

  const nextHtml = parts.join('');
  if (els.playerToolbar.dataset.rendered !== nextHtml) {
    els.playerToolbar.dataset.rendered = nextHtml;
    els.playerToolbar.innerHTML = nextHtml;
  }
}

function isTouchOrCompactViewport() {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth <= 820) return true;
  if (typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

function clearCardSelection() {
  appState.selectedCardIds = [];
  appState.inspectedCardId = null;
}

function pruneCardSelection(view) {
  if (!view || !hasActiveMatch() || appState.isAnimating || appState.overlayModal) {
    appState.selectedCardIds = [];
    appState.inspectedCardId = null;
    return;
  }
  const handIds = new Set(view.myHand.map((c) => c.id));
  if (appState.inspectedCardId && !handIds.has(appState.inspectedCardId)) {
    appState.inspectedCardId = null;
  }
  if (appState.selectedCardIds.length > 0) {
    const filtered = appState.selectedCardIds.filter((id) => handIds.has(id));
    if (
      filtered.length === 0 ||
      !canViewPlayerPlayCombo(view, filtered)
    ) {
      appState.selectedCardIds = [];
    } else {
      appState.selectedCardIds = filtered;
    }
  }
}

function getActiveComboPartnerIds(view) {
  const partnerIds = new Set();
  if (
    !view ||
    !hasActiveMatch() ||
    appState.isAnimating ||
    appState.awaitingRemoteAck ||
    appState.overlayModal ||
    view.config?.combos === false ||
    appState.selectedCardIds.length === 0
  ) {
    return partnerIds;
  }
  const firstId = appState.selectedCardIds[0];
  const partners = getViewPlayerComboPartners(view, firstId);
  const selectedSet = new Set(appState.selectedCardIds);
  for (const p of partners) {
    if (!selectedSet.has(p.id)) {
      partnerIds.add(p.id);
    }
  }
  return partnerIds;
}

function getUnplayableReason(card, view) {
  if (!card || !view) return 'Não jogável agora.';
  const mySeat = getMySeatIndex();
  if (view.currentPlayerIndex !== mySeat) {
    const who = view.players[view.currentPlayerIndex]?.name || 'o adversário';
    return `Aguarde a vez de ${who}.`;
  }
  if (view.phase === 'AWAITING_DRAWN_DECISION') {
    return 'Jogue a carta destacada (ou combine iguais) ou passe a vez.';
  }
  if (view.pendingDraw > 0) {
    return view.config?.stacking
      ? `Ataque +${view.pendingDraw} ativo: só empilhe ${view.pendingDrawType === 'wild4' ? '+4' : '+2/+4'}, use Escudo ou compre.`
      : `Compra +${view.pendingDraw} pendente: use Escudo ou aceite a compra.`;
  }
  if (view.colorLock && view.colorLock.turnsRemaining > 0) {
    return `Mesa trancada em ${COLOR_LABELS_PT[view.colorLock.color]} — só cartas dessa cor ou Curingas.`;
  }
  return `Combine com a cor ${COLOR_LABELS_PT[view.activeColor]} ou com o símbolo da carta do topo.`;
}

function describeComboEffect(cards) {
  if (!cards || cards.length < 2) return '';
  const type = cards[0].type;
  const n = cards.length;
  const last = cards[cards.length - 1];
  const colorHint =
    !last.isWild && COLOR_LABELS_PT[last.color]
      ? `Cor final: ${COLOR_LABELS_PT[last.color]}`
      : 'Você escolhe a cor';
  if (type === 'draw2') return `Acumula +${2 * n} cartas! • ${colorHint}`;
  if (type === 'wild4') return `Acumula +${4 * n} cartas! • ${colorHint}`;
  if (type === 'skip') return `Pula ${n} turno(s)! • ${colorHint}`;
  if (type === 'reverse') return `Inverte ${n}x! • ${colorHint}`;
  if (type === 'storm') return `Limpa todas as cores das Tormentas juntas!`;
  if (type === 'bomb') return `Arma Bomba +6! • ${colorHint}`;
  return `Descarta ${n} cartas iguais de uma vez • ${colorHint}`;
}

function syncSelectionTray(view, isStaged, comboPartnerIds) {
  if (!els.selectionTray) return;
  const playerZone = els.selectionTray.parentElement;
  const setTrayHidden = () => {
    els.selectionTray.className = 'selection-tray is-hidden';
    if (els.selectionTray.dataset.rendered) {
      els.selectionTray.dataset.rendered = '';
      els.selectionTray.innerHTML = '';
    }
    if (playerZone) playerZone.classList.remove('has-selection');
  };

  if (
    isStaged ||
    appState.isAnimating ||
    appState.awaitingRemoteAck ||
    appState.isDealing ||
    appState.overlayModal
  ) {
    setTrayHidden();
    return;
  }

  if (appState.selectedCardIds.length > 0) {
    const selectedCards = appState.selectedCardIds
      .map((id) => view.myHand.find((c) => c.id === id))
      .filter(Boolean);

    if (selectedCards.length === 0) {
      setTrayHidden();
      return;
    }

    const isCombo = selectedCards.length >= 2;
    const hasMorePartners = comboPartnerIds.size > 0;
    const first = selectedCards[0];

    let titleHtml = '';
    let subText = '';
    let playBtnLabel = '';
    let playBtnClass = 'gold';

    if (isCombo) {
      const seqLabel = selectedCards
        .map((c) => describeCard(c, view.lastSpecialPlayed))
        .join(' → ');
      titleHtml = `<span class="combo-pill">COMBO ×${selectedCards.length}</span>${escapeHtml(seqLabel)}`;
      subText = hasMorePartners
        ? `${describeComboEffect(selectedCards)} • Toque nas cartas verdes (+) para ampliar!`
        : describeComboEffect(selectedCards);
      playBtnLabel = `Jogar Combo (×${selectedCards.length})`;
      playBtnClass = 'emerald';
    } else {
      titleHtml = escapeHtml(describeCard(first, view.lastSpecialPlayed));
      const baseSummary =
        CARD_SUMMARY_BY_TYPE[first.type] ||
        `Carta ${first.value} (${COLOR_LABELS_PT[first.color]}).`;
      subText = hasMorePartners
        ? `${baseSummary} • Toque nas cartas em verde (+) para fazer Combo!`
        : `${baseSummary} • Toque de novo ou em Jogar.`;
      playBtnLabel = 'Jogar';
    }

    const addComboBtn = hasMorePartners
      ? `<button type="button" class="btn-action secondary btn-combo-add" id="btn-add-combo-partners">+ Combar (+${comboPartnerIds.size})</button>`
      : '';

    const html = `
      <div class="selection-copy">
        <div class="selection-title">${titleHtml}</div>
        <div class="selection-sub">${escapeHtml(subText)}</div>
      </div>
      <div class="selection-actions">
        ${addComboBtn}
        <button type="button" class="btn-action ${playBtnClass}" id="btn-play-selected">${escapeHtml(playBtnLabel)}</button>
        <button type="button" class="btn-tray-clear" id="btn-clear-selection" aria-label="Cancelar seleção" title="Cancelar seleção">×</button>
      </div>
    `;

    els.selectionTray.className = `selection-tray${isCombo ? ' is-combo-ready' : ''}`;
    if (playerZone) playerZone.classList.add('has-selection');
    if (els.selectionTray.dataset.rendered !== html) {
      els.selectionTray.dataset.rendered = html;
      els.selectionTray.innerHTML = html;
    }
    return;
  }

  if (appState.inspectedCardId) {
    const card = view.myHand.find((c) => c.id === appState.inspectedCardId);
    if (card) {
      const summary = CARD_SUMMARY_BY_TYPE[card.type]
        ? `${CARD_SUMMARY_BY_TYPE[card.type]} `
        : '';
      const reason = getUnplayableReason(card, view);
      const html = `
        <div class="selection-copy">
          <div class="selection-title">${escapeHtml(describeCard(card, view.lastSpecialPlayed))}</div>
          <div class="selection-sub">${escapeHtml(`${summary}${reason}`)}</div>
        </div>
        <div class="selection-actions">
          <button type="button" class="btn-tray-clear" id="btn-clear-selection" aria-label="Fechar dica" title="Fechar">×</button>
        </div>
      `;
      els.selectionTray.className = 'selection-tray is-info-only';
      if (playerZone) playerZone.classList.add('has-selection');
      if (els.selectionTray.dataset.rendered !== html) {
        els.selectionTray.dataset.rendered = html;
        els.selectionTray.innerHTML = html;
      }
      return;
    }
  }

  setTrayHidden();
}

function syncHandFan(
  view,
  {
    hiddenCardIds = null,
    flipHand = false,
    oldHandRects = null,
    useAuthoritativePlayability = true,
    comboPartnerIds = new Set(),
  } = {}
) {
  if (!els.handFan) return;
  const densityClass =
    view.myHand.length >= 16
      ? 'is-very-dense'
      : view.myHand.length >= 10
        ? 'is-dense'
        : '';
  els.handFan.className = `hand-fan ${densityClass} ${
    appState.isAnimating || appState.awaitingRemoteAck ? 'is-locked' : ''
  }`.trim();

  const existingById = new Map();
  for (const child of Array.from(els.handFan.children)) {
    const id = child.getAttribute('data-play-card');
    if (id) existingById.set(id, child);
  }

  const targetIds = new Set(view.myHand.map((c) => c.id));
  for (const [id, node] of existingById) {
    if (!targetIds.has(id)) {
      els.handFan.removeChild(node);
      existingById.delete(id);
    }
  }

  const selectedOrderMap = new Map();
  appState.selectedCardIds.forEach((id, idx) => selectedOrderMap.set(id, idx + 1));

  view.myHand.forEach((card, index) => {
    const playable =
      useAuthoritativePlayability &&
      !appState.overlayModal &&
      !appState.isAnimating &&
      !appState.awaitingRemoteAck &&
      canViewPlayerPlayCard(view, card.id);
    const isDrawnHighlight =
      view.currentPlayerIndex === getMySeatIndex() &&
      view.phase === 'AWAITING_DRAWN_DECISION' &&
      card.id === view.drawnPlayableCardId;
    const isHidden = Boolean(hiddenCardIds && hiddenCardIds.has(card.id));
    const selectedOrder = selectedOrderMap.get(card.id) || 0;
    const isSelected = selectedOrder > 0;
    const isComboPartner = !isSelected && comboPartnerIds.has(card.id);
    const isInspected = !isSelected && appState.inspectedCardId === card.id;

    let btn = existingById.get(card.id);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-play-card', card.id);
      btn.innerHTML = renderCardHTML(card, {
        lastSpecialPlayed: view.lastSpecialPlayed,
      });
      btn.dataset.mirrorSpecial =
        card.type === 'mirror' ? String(view.lastSpecialPlayed || '') : '';
    } else if (
      card.type === 'mirror' &&
      btn.dataset.mirrorSpecial !== String(view.lastSpecialPlayed || '')
    ) {
      btn.innerHTML = renderCardHTML(card, {
        lastSpecialPlayed: view.lastSpecialPlayed,
      });
      btn.dataset.mirrorSpecial = String(view.lastSpecialPlayed || '');
    }

    btn.classList.toggle('hand-card-btn', true);
    btn.classList.toggle('is-playable', Boolean(playable || isDrawnHighlight || isComboPartner));
    btn.classList.toggle('is-drawn-highlight', Boolean(isDrawnHighlight && !isSelected));
    btn.classList.toggle('is-selected', isSelected);
    btn.classList.toggle('is-combo-partner', isComboPartner);
    btn.classList.toggle('is-inspected', isInspected);
    btn.classList.toggle(
      'is-dimmed',
      !playable && !isDrawnHighlight && !isComboPartner && !isSelected && !isInspected
    );
    btn.classList.toggle('is-flight-hidden', isHidden);

    let orderBadge = btn.querySelector('.combo-order-badge');
    if (isSelected && (appState.selectedCardIds.length >= 2 || comboPartnerIds.size > 0)) {
      if (!orderBadge) {
        orderBadge = document.createElement('span');
        orderBadge.className = 'combo-order-badge';
        btn.appendChild(orderBadge);
      }
      orderBadge.textContent = String(selectedOrder);
    } else if (orderBadge) {
      orderBadge.remove();
    }

    let partnerBadge = btn.querySelector('.combo-partner-badge');
    if (isComboPartner) {
      if (!partnerBadge) {
        partnerBadge = document.createElement('span');
        partnerBadge.className = 'combo-partner-badge';
        partnerBadge.textContent = '+';
        btn.appendChild(partnerBadge);
      }
    } else if (partnerBadge) {
      partnerBadge.remove();
    }

    if (playable || isComboPartner) {
      btn.removeAttribute('aria-disabled');
    } else {
      btn.setAttribute('aria-disabled', 'true');
    }

    const currentAtIdx = els.handFan.children[index];
    if (currentAtIdx !== btn) {
      els.handFan.insertBefore(btn, currentAtIdx || null);
    }
  });

  if (flipHand && oldHandRects && oldHandRects.size > 0) {
    appState.animator.animateFlipHand(els.handFan, oldHandRects);
  }
}

function renderAll(viewOverride = null, options = {}) {
  const baseView = viewOverride || getActiveView();
  if (!baseView) return;
  const isStaged = Boolean(viewOverride);
  const view = baseView;
  const totalPlayers = view.players.length;

  if (!isStaged) {
    pruneCardSelection(view);
  }

  const modeClass =
    totalPlayers === 2 ? 'mode-1v1' : totalPlayers === 3 ? 'mode-3p' : 'mode-4p';
  const wasShaking = els.tableStage.classList.contains('is-shaking');
  els.tableStage.className = `table-stage ${modeClass}${wasShaking ? ' is-shaking' : ''}`;

  const diffShort = DIFFICULTIES[view.config.difficulty]?.short || '';
  const modeLabel = GAME_MODES[view.config.mode]?.label || '';
  const specialCount = countEnabledSpecials(view.config);
  const onlinePrefix =
    isOnlineMode() && appState.mp.room?.roomCode
      ? `Online (${appState.mp.room.roomCode}) • `
      : '';
  els.subtitle.textContent = `${onlinePrefix}${totalPlayers === 2 ? '1v1' : `${totalPlayers} jog.`} • ${diffShort} • ${modeLabel} • ${
    specialCount === 0 ? 'Clássico Puro' : `${specialCount} especiais`
  }`;

  const hasPlayable =
    !isStaged &&
    view.phase === 'AWAITING_TURN' &&
    view.myHand.some((c) => canViewPlayerPlayCard(view, c.id));

  const comboPartnerIds = isStaged ? new Set() : getActiveComboPartnerIds(view);

  syncOpponents(view);
  syncStatusPills(view);
  syncPileArena(view);
  syncDirectionRing(view);
  syncDrawPile(view, hasPlayable);
  syncDiscardPile(view, {
    discardUnderlay: options.discardUnderlay,
    triggerDiscardLand: Boolean(options.triggerDiscardLand),
  });

  if (els.actionBanner.textContent !== appState.lastActionText) {
    els.actionBanner.textContent = appState.lastActionText;
  }

  syncPlayerToolbar(view, hasPlayable);
  syncSelectionTray(view, isStaged, comboPartnerIds);
  syncHandFan(view, {
    hiddenCardIds: options.hiddenCardIds || null,
    flipHand: Boolean(options.flipHand),
    oldHandRects: options.oldHandRects || null,
    useAuthoritativePlayability: !isStaged,
    comboPartnerIds,
  });

  if (!options.suppressModals) {
    renderCurrentModal();
  }
}

/* ---------- Modal Helpers (with Scroll Preservation) ---------- */
function closeModal() {
  appState.currentModalKey = null;
  els.modalBackdrop.classList.add('is-hidden');
}

function showModal({ key = '', title, body, footer, sizeClass = '', closable = true }) {
  const isSameOpenModal =
    !els.modalBackdrop.classList.contains('is-hidden') &&
    appState.currentModalKey === key;
  const savedScrollTop = isSameOpenModal ? els.modalBody.scrollTop : 0;

  appState.currentModalKey = key;
  els.modalCard.className = `modal-card ${sizeClass}`.trim();
  els.modalTitle.textContent = title;
  els.modalBody.innerHTML = body;
  els.modalFooter.innerHTML = footer || '';
  els.modalClose.style.display = closable ? 'grid' : 'none';
  els.modalBackdrop.classList.remove('is-hidden');

  if (isSameOpenModal) {
    els.modalBody.scrollTop = savedScrollTop;
  } else {
    els.modalBody.scrollTop = 0;
  }
}

function renderCurrentModal() {
  if (appState.overlayModal === 'setup') {
    const returningOnline = appState.setupReturnTarget === 'online';
    showModal({
      key: 'setup',
      title: returningOnline
        ? 'Regras da Sala Online'
        : 'UNO Caos — Configurar Partida',
      body: renderSetupModalBody(appState.draftConfig),
      footer: returningOnline
        ? `<button type="button" class="btn-action gold" id="btn-save-online-rules">Salvar Regras e Voltar à Sala</button>`
        : `
        ${
          hasActiveMatch()
            ? `<button type="button" class="btn-action secondary" id="btn-cancel-setup">Voltar ao jogo</button>`
            : ''
        }
        <button type="button" class="btn-action gold" id="btn-start-match">Iniciar Partida</button>
      `,
      sizeClass: '',
      closable: Boolean(hasActiveMatch() || returningOnline),
    });
    return;
  }

  if (appState.overlayModal === 'online') {
    const mp = appState.mp;
    const room = mp.room;
    const isHost = mp.role === 'host';
    const inLobby = mp.phase === 'lobby' && room && !room.destroyed;
    const inActiveMatch = Boolean(inLobby && room.status === 'playing' && hasActiveMatch());
    const roomCode = room?.roomCode || mp.lobby?.roomCode || '';
    const inviteUrl = roomCode ? buildInviteUrl(roomCode) : '';
    const canNativeShare =
      typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    let footer = '';
    if (mp.phase === 'connecting') {
      footer = `<button type="button" class="btn-action secondary" id="btn-mp-cancel-connect">Cancelar</button>`;
    } else if (inLobby) {
      if (inActiveMatch) {
        footer = `
          <button type="button" class="btn-action secondary" id="btn-mp-leave-room">Sair da Sala</button>
          <button type="button" class="btn-action gold" id="btn-close-overlay">Voltar à Mesa</button>
        `;
      } else if (isHost) {
        const canStart = room.canStartMatch();
        footer = `
          <button type="button" class="btn-action secondary" id="btn-mp-leave-room">Encerrar Sala</button>
          <button type="button" class="btn-action gold" id="btn-mp-start-match" ${
            canStart ? '' : 'disabled style="opacity:0.5;cursor:not-allowed;"'
          }>${canStart ? 'Iniciar Partida Online' : 'Aguardando amigo...'}</button>
        `;
      } else {
        footer = `<button type="button" class="btn-action secondary" id="btn-mp-leave-room">Sair da Sala</button>`;
      }
    } else {
      footer = `
        ${
          hasActiveMatch()
            ? `<button type="button" class="btn-action secondary" id="btn-close-overlay">Voltar ao jogo</button>`
            : `<button type="button" class="btn-action secondary" id="btn-mp-back-solo">Jogar Solo</button>`
        }
        ${
          mp.tab === 'create'
            ? `<button type="button" class="btn-action gold" id="btn-mp-create-room">Criar Sala Online</button>`
            : `<button type="button" class="btn-action emerald" id="btn-mp-join-room">Entrar na Sala</button>`
        }
      `;
    }

    showModal({
      key: `online:${mp.phase}:${mp.tab}`,
      title: inLobby
        ? `Sala Online — ${roomCode}`
        : 'UNO Caos — Multiplayer Online (P2P)',
      body: renderOnlineModalBody(
        {
          phase: mp.phase,
          tab: mp.tab,
          nickname: mp.nickname,
          joinCode: mp.joinCode,
          maxPlayers: mp.maxPlayers,
          fillWithBots: mp.fillWithBots,
          errorText: mp.errorText,
          infoText: mp.infoText,
          role: mp.role,
          roomCode,
          inviteUrl,
          canNativeShare,
          myClientId: mp.myClientId,
          lobby: mp.lobby,
          inActiveMatch,
        },
        appState.draftConfig
      ),
      footer,
      sizeClass: '',
      closable: Boolean(hasActiveMatch() || mp.phase === 'entry'),
    });
    return;
  }

  if (appState.overlayModal === 'guide') {
    const activeView = getActiveView();
    showModal({
      key: `guide:${appState.guideTab}`,
      title: 'Guia Interativo das Cartas',
      body: renderGuideModalBody(
        appState.guideTab,
        activeView?.lastSpecialPlayed || null
      ),
      footer: `<button type="button" class="btn-action gold" id="btn-close-overlay">Fechar Guia</button>`,
      sizeClass: 'is-wide',
      closable: true,
    });
    return;
  }

  if (appState.overlayModal === 'stats') {
    showModal({
      key: 'stats',
      title: 'Estatísticas Locais',
      body: renderStatsModalBody(),
      footer: `
        <button type="button" class="btn-action secondary" id="btn-reset-stats">Zerar Estatísticas</button>
        <button type="button" class="btn-action gold" id="btn-close-overlay">Fechar</button>
      `,
      sizeClass: 'is-wide',
      closable: true,
    });
    return;
  }

  const view = getActiveView();
  if (!view || appState.isAnimating) {
    closeModal();
    return;
  }

  const mySeat = getMySeatIndex();

  if (
    view.phase === 'AWAITING_COLOR' &&
    view.pendingAction?.actorIndex === mySeat &&
    !appState.awaitingRemoteAck
  ) {
    showModal({
      key: 'color',
      title: 'Escolha uma Cor',
      body: renderColorPickerBody(view.pendingAction.reason),
      footer: '',
      sizeClass: 'is-narrow',
      closable: false,
    });
    return;
  }

  if (
    view.phase === 'AWAITING_GIFT_SELECTION' &&
    view.pendingAction?.actorIndex === mySeat &&
    !appState.awaitingRemoteAck
  ) {
    if (!appState.giftDraft) {
      const firstOpp = view.players.find((p) => p.index !== mySeat);
      appState.giftDraft = {
        targetIndex: firstOpp ? firstOpp.index : 0,
        selectedIds: [],
        chosenColor: view.activeColor || 'red',
      };
    }
    const valid = appState.giftDraft.selectedIds.length >= 1;
    showModal({
      key: 'gift',
      title: 'Presente de Grego',
      body: renderGiftModalBody(view, appState.giftDraft),
      footer: `<button type="button" class="btn-action gold" id="btn-confirm-gift" ${
        valid ? '' : 'disabled style="opacity:0.5;cursor:not-allowed;"'
      }>Enviar Presente (${appState.giftDraft.selectedIds.length})</button>`,
      sizeClass: '',
      closable: false,
    });
    return;
  }

  if (
    view.phase === 'AWAITING_SHIELD_REACTION' &&
    view.pendingAttack?.targetIndex === mySeat &&
    !appState.awaitingRemoteAck
  ) {
    showModal({
      key: 'shield',
      title: 'Ativar Escudo Refletor?',
      body: renderShieldReactionBody(view.pendingAttack, view.players, view.myHand),
      footer: `
        <button type="button" class="btn-action secondary" id="btn-shield-decline">Aceitar ataque</button>
        <button type="button" class="btn-action gold" id="btn-shield-reflect">Usar Escudo Refletor!</button>
      `,
      sizeClass: 'is-narrow',
      closable: false,
    });
    return;
  }

  if (view.phase === 'ROUND_OVER' && view.lastRoundSummary) {
    const guestWaiting = isOnlineGuest();
    showModal({
      key: `round_over:${view.lastRoundSummary.roundNumber}`,
      title: `Fim da Rodada ${view.lastRoundSummary.roundNumber}`,
      body: renderEndModalBody(view.lastRoundSummary, mySeat),
      footer: guestWaiting
        ? `
          <button type="button" class="btn-action secondary" id="btn-mp-leave-room">Sair da Sala</button>
          <span class="mp-seat-label" style="align-self:center;">Aguardando anfitrião...</span>
        `
        : isOnlineHost()
          ? `
          <button type="button" class="btn-action secondary" id="btn-mp-return-lobby">Voltar ao Lobby</button>
          <button type="button" class="btn-action gold" id="btn-next-round">Próxima Rodada</button>
        `
          : `
          <button type="button" class="btn-action secondary" id="btn-open-setup-end">Configurar Mesa</button>
          <button type="button" class="btn-action gold" id="btn-next-round">Próxima Rodada</button>
        `,
      sizeClass: 'is-narrow',
      closable: false,
    });
    return;
  }

  if (view.phase === 'MATCH_OVER' && view.lastRoundSummary) {
    const guestWaiting = isOnlineGuest();
    showModal({
      key: 'match_over',
      title:
        view.lastRoundSummary.winnerIndex === mySeat
          ? 'Fim de Jogo — Vitória!'
          : 'Fim de Jogo',
      body: renderEndModalBody(view.lastRoundSummary, mySeat),
      footer: guestWaiting
        ? `
          <button type="button" class="btn-action secondary" id="btn-mp-leave-room">Sair da Sala</button>
          <span class="mp-seat-label" style="align-self:center;">Aguardando anfitrião...</span>
        `
        : isOnlineHost()
          ? `
          <button type="button" class="btn-action secondary" id="btn-mp-return-lobby">Voltar ao Lobby</button>
          <button type="button" class="btn-action gold" id="btn-rematch">Jogar Novamente</button>
        `
          : `
          <button type="button" class="btn-action secondary" id="btn-open-setup-end">Configurar Mesa</button>
          <button type="button" class="btn-action gold" id="btn-rematch">Jogar Novamente</button>
        `,
      sizeClass: 'is-narrow',
      closable: false,
    });
    return;
  }

  closeModal();
}

function pauseForOverlayModal(modalName) {
  if (appState.engine && !isOnlineMode()) {
    const wasDealing = appState.isDealing;
    const pendingBanner = appState.pendingDealBannerText;
    cancelAllAsyncWork({ bumpSession: true, clearToasts: false });
    if (wasDealing && pendingBanner) {
      appState.lastActionText = pendingBanner;
    }
    renderAll(null, { suppressModals: true });
  }
  appState.overlayModal = modalName;
  renderCurrentModal();
}

function openSetupModal(returnTarget = null) {
  appState.setupReturnTarget = returnTarget;
  pauseForOverlayModal('setup');
}

function openOnlineModal(tabOverride = null) {
  if (tabOverride && appState.mp.phase === 'entry') {
    appState.mp.tab = tabOverride;
  }
  appState.setupReturnTarget = null;
  appState.mp.errorText = '';
  pauseForOverlayModal('online');
}

function openGuideModal(tab = null) {
  if (tab) appState.guideTab = tab;
  pauseForOverlayModal('guide');
}

function openStatsModal() {
  pauseForOverlayModal('stats');
}

function closeOverlayModal() {
  if (!appState.overlayModal) return;
  const wasSetupForOnline =
    appState.overlayModal === 'setup' && appState.setupReturnTarget === 'online';
  appState.overlayModal = null;
  appState.setupReturnTarget = null;

  if (wasSetupForOnline) {
    if (isOnlineHost() && appState.mp.room?.status === 'lobby') {
      appState.mp.room.updateLobbyConfig({ gameConfig: appState.draftConfig });
    }
    openOnlineModal();
    return;
  }

  if (hasActiveMatch()) {
    renderAll();
    scheduleBotIfNeeded();
  } else {
    renderCurrentModal();
  }
}

/* ---------- Initial Deal Animation ---------- */
async function runInitialDealFromView(postView, token, initialBannerText) {
  if (!postView || token !== appState.sessionToken) return;
  const mySeat = getMySeatIndex();
  const playerCount = postView.players.length;
  const cardsPerPlayer = postView.myHand.length;

  appState.isAnimating = true;
  appState.isDealing = true;
  appState.pendingDealBannerText = initialBannerText;
  appState.discardTopCardId = null;
  appState.discardUnderlayCard = null;
  appState.lastActiveColor = null;
  appState.lastBombCount = null;
  appState.lastActionText = 'Embaralhando e distribuindo as cartas...';

  const staged = clonePublicView(postView);
  staged.myHand = [];
  staged.topCard = null;
  staged.activeColor = null;
  staged.drawPileCount = postView.drawPileCount + playerCount * cardsPerPlayer + 1;
  staged.players.forEach((p) => {
    p.handCount = 0;
  });

  renderAll(staged, { suppressModals: true, discardUnderlay: null });
  soundEngine.shuffle();

  try {
    // Allow one layout frame so #draw-pile-btn, #discard-wrap, and pods have valid DOMRects
    const ready = await sleep(30, token);
    if (!ready) return;

    await appState.animator.animateDeal({
      playerCount,
      cardsPerPlayer,
      firstCard: postView.topCard,
      lastSpecialPlayed: postView.lastSpecialPlayed,
      getDeckRect,
      getPlayerRect: (seat) => getSeatCardRect(seat),
      getDiscardRect,
      onCardLaunch: (_seat, _round, stepIdx) => {
        if (token !== appState.sessionToken) return;
        staged.drawPileCount = Math.max(0, staged.drawPileCount - 1);
        triggerElementPulse(els.drawBtn, 'is-recoiling', 160);
        els.drawCount.textContent = `Monte (${staged.drawPileCount})`;
        soundEngine.dealCard(stepIdx);
      },
      onCardDealt: (seat, round) => {
        if (token !== appState.sessionToken) return;
        if (seat === mySeat && postView.myHand[round]) {
          staged.myHand.push({ ...postView.myHand[round] });
          staged.players[mySeat].handCount = staged.myHand.length;
        } else if (staged.players[seat]) {
          staged.players[seat].handCount += 1;
        }
        renderAll(staged, { suppressModals: true });
      },
      onFirstCardLand: () => {
        if (token !== appState.sessionToken) return;
        staged.drawPileCount = postView.drawPileCount;
        staged.topCard = postView.topCard ? { ...postView.topCard } : null;
        staged.activeColor = postView.activeColor;
        appState.pendingDealBannerText = null;
        appState.lastActionText = initialBannerText;
        soundEngine.cardFlip();
        renderAll(staged, {
          suppressModals: true,
          discardUnderlay: null,
          triggerDiscardLand: true,
        });
      },
    });
  } finally {
    if (token === appState.sessionToken) {
      appState.isAnimating = false;
      appState.isDealing = false;
      appState.pendingDealBannerText = null;
      appState.lastActionText = initialBannerText;
      renderAll();
      scheduleBotIfNeeded();
    }
  }
}

async function runInitialDeal(token, initialBannerText) {
  if (!appState.engine || token !== appState.sessionToken) return;
  const postView = appState.engine.getPublicView(getMySeatIndex());
  return runInitialDealFromView(postView, token, initialBannerText);
}

function clearRemoteAckGuard() {
  appState.awaitingRemoteAck = false;
  if (appState.remoteAckTimer) {
    clearTimeout(appState.remoteAckTimer);
    appState.remoteAckTimer = null;
  }
}

function teardownOnlineSession({ silent = false, reason = '' } = {}) {
  clearRemoteAckGuard();
  const room = appState.mp.room;
  appState.mp.room = null;
  appState.mp.role = null;
  appState.mp.phase = 'entry';
  appState.mp.lobby = null;
  appState.mp.remoteActionQueue = [];
  appState.mp.drainingRemoteActions = false;
  appState.mp.guestQueue = [];
  appState.mp.drainingGuestQueue = false;
  appState.mp.infoText = '';
  if (room && !room.destroyed) {
    room.destroy(reason);
  }
  if (!silent) {
    clearRoomCodeFromUrl();
  }
  updateOnlineButton();
}

function startNewMatch() {
  if (isOnlineHost()) {
    startOnlineMatch();
    return;
  }
  if (isOnlineMode()) {
    teardownOnlineSession();
  }

  cancelAllAsyncWork({ bumpSession: true, clearToasts: true });
  const token = appState.sessionToken;
  appState.mySeatIndex = 0;
  appState.remoteView = null;
  appState.matchRecorded = false;
  appState.giftDraft = null;
  appState.overlayModal = null;
  appState.setupReturnTarget = null;
  appState.lastActorWasBot = false;

  appState.engine = new GameEngine(appState.draftConfig);
  appState.memory = new BotMemory(appState.engine.players.length);
  appState.engine.subscribe(handleEngineEvent);

  const initialTop = appState.engine.getTopCard();
  if (initialTop) {
    appState.memory.observeEvent({
      type: 'round_started',
      topCard: initialTop,
    });
  }

  closeModal();
  const starter = appState.engine.players[appState.engine.state.currentPlayerIndex];
  const starterLabel =
    starter?.index === 0 ? 'Sua vez' : `Vez de ${starter?.name || 'Robô'}`;
  const banner = `Partida iniciada! ${starterLabel} — cor ativa: ${COLOR_LABELS_PT[appState.engine.state.activeColor]}.`;
  runInitialDeal(token, banner);
}

function startNextRound() {
  if (!appState.engine) return;
  cancelAllAsyncWork({ bumpSession: true, clearToasts: true });
  const token = appState.sessionToken;
  appState.giftDraft = null;
  appState.overlayModal = null;
  appState.lastActorWasBot = false;

  appState.captureBuffer = [];
  appState.engine.startRound();
  const roundEvents = appState.captureBuffer || [];
  appState.captureBuffer = null;

  if (isOnlineHost()) {
    appState.mp.room.broadcastMatchStart(
      (seat) => appState.engine.getPublicView(seat),
      roundEvents
    );
  }

  closeModal();
  const banner = `Rodada ${appState.engine.roundNumber} iniciada! Cor inicial: ${COLOR_LABELS_PT[appState.engine.state.activeColor]}.`;
  runInitialDeal(token, banner);
}

/* ---------- Online P2P Room Orchestration ---------- */
async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function createConfiguredPeerRoom() {
  return new PeerRoom({
    clientId: appState.mp.myClientId,
    onLobbyUpdate: (lobby) => {
      appState.mp.lobby = lobby;
      if (appState.mp.role === 'guest' && lobby?.status === 'lobby') {
        appState.mp.phase = 'lobby';
        if (appState.remoteView) {
          cancelAllAsyncWork({ bumpSession: true, clearToasts: false });
          appState.remoteView = null;
          appState.overlayModal = 'online';
        }
      }
      updateOnlineButton();
      if (appState.overlayModal === 'online') {
        renderCurrentModal();
      }
    },
    onMatchStarted: (packet) => {
      enqueueGuestPacket({ kind: 'match_started', ...packet });
    },
    onStateUpdate: (packet) => {
      enqueueGuestPacket({ kind: 'state_update', ...packet });
    },
    onStateSync: (packet) => {
      enqueueGuestPacket({ kind: 'state_sync', ...packet });
    },
    onRemoteAction: (action) => {
      handleHostIncomingAction(action);
    },
    onMemberDisconnected: (member) => {
      handleHostMemberDisconnected(member);
    },
    onMemberReconnected: (member) => {
      handleHostMemberReconnected(member);
    },
    onRoomClosed: (reason) => {
      cancelAllAsyncWork({ bumpSession: true, clearToasts: false });
      const wasPlaying = hasActiveMatch();
      appState.engine = null;
      appState.remoteView = null;
      appState.mySeatIndex = 0;
      teardownOnlineSession();
      appState.mp.errorText = reason || 'A sala online foi encerrada.';
      appState.overlayModal = 'online';
      showToast('Sala encerrada', 'is-bomb', 1800);
      if (wasPlaying) {
        els.handFan.innerHTML = '';
        els.playerToolbar.innerHTML = '';
      }
      renderCurrentModal();
    },
    onError: (msg) => {
      clearRemoteAckGuard();
      if (appState.overlayModal === 'online') {
        appState.mp.errorText = msg;
        renderCurrentModal();
      } else {
        showToast(msg, 'is-bomb', 1800);
        renderAll();
      }
    },
  });
}

async function createOnlineRoom() {
  const nickInput = document.getElementById('mp-nickname-input');
  const rawName = nickInput ? nickInput.value : appState.mp.nickname;
  const hostName = sanitizeNickname(rawName, 'Anfitrião');
  appState.mp.nickname = hostName;
  savePlayerName(hostName);

  teardownOnlineSession({ silent: true });
  const room = createConfiguredPeerRoom();
  appState.mp.room = room;
  appState.mp.role = 'host';
  appState.mp.phase = 'connecting';
  appState.mp.errorText = '';
  appState.mp.infoText = '';
  renderCurrentModal();

  try {
    const lobby = await room.createRoom({
      hostName,
      maxPlayers: appState.mp.maxPlayers,
      fillWithBots: appState.mp.fillWithBots,
      gameConfig: appState.draftConfig,
    });
    if (appState.mp.room !== room) return;
    appState.mp.phase = 'lobby';
    appState.mp.lobby = lobby;
    updateOnlineButton();
    renderCurrentModal();
  } catch (err) {
    if (appState.mp.room !== room) return;
    teardownOnlineSession({ silent: true });
    appState.mp.errorText =
      (err && err.message) || 'Não foi possível criar a sala online.';
    renderCurrentModal();
  }
}

async function joinOnlineRoom() {
  const nickInput = document.getElementById('mp-nickname-input');
  const codeInput = document.getElementById('mp-code-input');
  const rawName = nickInput ? nickInput.value : appState.mp.nickname;
  const rawCode = codeInput ? codeInput.value : appState.mp.joinCode;
  const cleanCode = normalizeRoomCode(rawCode);
  const playerName = sanitizeNickname(rawName, 'Jogador');

  appState.mp.nickname = playerName;
  appState.mp.joinCode = cleanCode;
  savePlayerName(playerName);

  if (!cleanCode || cleanCode.length < 4) {
    appState.mp.errorText = 'Digite o código da sala (ex.: K7M9P) ou cole o link de convite.';
    renderCurrentModal();
    return;
  }

  teardownOnlineSession({ silent: true });
  const room = createConfiguredPeerRoom();
  appState.mp.room = room;
  appState.mp.role = 'guest';
  appState.mp.phase = 'connecting';
  appState.mp.errorText = '';
  appState.mp.infoText = '';
  renderCurrentModal();

  try {
    const joined = await room.joinRoom({ roomCode: cleanCode, playerName });
    if (appState.mp.room !== room) return;
    appState.mySeatIndex = joined.seatIndex;
    appState.mp.phase = 'lobby';
    if (joined.lobby) appState.mp.lobby = joined.lobby;
    updateOnlineButton();
    if (joined.mode === 'lobby') {
      renderCurrentModal();
    }
  } catch (err) {
    if (appState.mp.room !== room) return;
    teardownOnlineSession({ silent: true });
    appState.mp.tab = 'join';
    appState.mp.errorText =
      (err && err.message) || 'Não foi possível entrar na sala.';
    renderCurrentModal();
  }
}

function leaveOnlineRoom() {
  cancelAllAsyncWork({ bumpSession: true, clearToasts: true });
  appState.engine = null;
  appState.remoteView = null;
  appState.mySeatIndex = 0;
  teardownOnlineSession();
  appState.mp.errorText = '';
  appState.mp.infoText = '';
  els.handFan.innerHTML = '';
  els.playerToolbar.innerHTML = '';
  openSetupModal();
}

function startOnlineMatch() {
  if (!isOnlineHost()) return;
  const room = appState.mp.room;
  if (!room.canStartMatch()) {
    appState.mp.errorText = 'Aguarde pelo menos 1 amigo entrar ou ative "Completar com Robôs".';
    renderCurrentModal();
    return;
  }

  cancelAllAsyncWork({ bumpSession: true, clearToasts: true });
  const token = appState.sessionToken;
  appState.mySeatIndex = 0;
  appState.remoteView = null;
  appState.matchRecorded = false;
  appState.giftDraft = null;
  appState.overlayModal = null;
  appState.setupReturnTarget = null;
  appState.lastActorWasBot = false;
  appState.mp.remoteActionQueue = [];
  appState.mp.drainingRemoteActions = false;

  const roster = room.buildMatchRoster(appState.draftConfig.difficulty);
  const matchConfig = {
    ...appState.draftConfig,
    botCount: Math.max(1, roster.length - 1),
    playerRoster: roster,
  };

  appState.captureBuffer = [];
  appState.engine = new GameEngine(matchConfig);
  const startEvents = appState.captureBuffer || [];
  appState.captureBuffer = null;

  appState.memory = new BotMemory(appState.engine.players.length);
  appState.engine.subscribe(handleEngineEvent);

  const initialTop = appState.engine.getTopCard();
  if (initialTop) {
    appState.memory.observeEvent({
      type: 'round_started',
      topCard: initialTop,
    });
  }

  room.broadcastMatchStart(
    (seat) => appState.engine.getPublicView(seat),
    startEvents
  );
  appState.mp.lobby = room.getLobbyState();
  updateOnlineButton();

  closeModal();
  const starter = appState.engine.players[appState.engine.state.currentPlayerIndex];
  const starterLabel =
    starter?.index === 0 ? 'Sua vez' : `Vez de ${starter?.name || 'Jogador'}`;
  const banner = `Partida online iniciada! ${starterLabel} — cor ativa: ${COLOR_LABELS_PT[appState.engine.state.activeColor]}.`;
  runInitialDeal(token, banner);
}

function handleHostMemberDisconnected(member) {
  if (!isOnlineHost() || !appState.engine) return;
  const seat = member.seatIndex;
  const player = appState.engine.players[seat];
  if (!player) return;
  const botName = `Robô (${member.name.slice(0, 10)})`;
  appState.engine.setSeatControl(seat, {
    isHuman: false,
    name: botName,
    difficulty: appState.engine.config.difficulty,
  });
  const notice = `${member.name} desconectou — Robô assumiu o lugar!`;
  appState.lastActionText = notice;
  showToast(`${member.name} caiu (Robô assumiu)`, 'is-shield', 1800);
  appState.mp.room.broadcastSyncSnapshot(
    (s) => appState.engine.getPublicView(s),
    notice
  );
  if (!appState.isAnimating) {
    renderAll();
    scheduleBotIfNeeded();
  }
}

function handleHostMemberReconnected(member) {
  if (!isOnlineHost() || !appState.engine) return;
  const seat = member.seatIndex;
  const player = appState.engine.players[seat];
  if (!player) return;
  appState.engine.setSeatControl(seat, {
    isHuman: true,
    name: member.name,
  });
  const notice = `${member.name} reconectou à partida!`;
  appState.lastActionText = notice;
  showToast(`${member.name} voltou!`, 'is-combo', 1600);
  appState.mp.room.sendResyncToClient(
    member.clientId,
    appState.engine.getPublicView(seat),
    notice
  );
  appState.mp.room.broadcastSyncSnapshot(
    (s) => appState.engine.getPublicView(s),
    notice
  );
  if (!appState.isAnimating) {
    renderAll();
  }
}

function executeActionOnEngine(seatIndex, actionType, payload = {}) {
  const engine = appState.engine;
  if (!engine) return { ok: false, error: 'Nenhuma partida ativa.' };
  if (actionType === 'play_card') {
    return engine.playCard(seatIndex, payload.cardId);
  }
  if (actionType === 'play_combo') {
    return engine.playCombo(seatIndex, payload.cardIds);
  }
  if (actionType === 'draw_card') {
    return engine.drawContinuous(seatIndex);
  }
  if (actionType === 'accept_draw') {
    return engine.acceptPendingDraw(seatIndex);
  }
  if (actionType === 'pass_after_draw') {
    return engine.passAfterDraw(seatIndex);
  }
  if (actionType === 'choose_color') {
    return engine.chooseColor(seatIndex, payload.color);
  }
  if (actionType === 'choose_gift') {
    return engine.submitGift(
      seatIndex,
      payload.targetIndex,
      payload.cardIds,
      payload.chosenColor
    );
  }
  if (actionType === 'shield_reaction') {
    return engine.respondToShield(seatIndex, Boolean(payload.useShield));
  }
  return { ok: false, error: 'Ação desconhecida.' };
}

function handleHostIncomingAction(action) {
  if (!isOnlineHost() || !appState.engine) return;
  appState.mp.remoteActionQueue.push(action);
  drainHostRemoteActions();
}

async function drainHostRemoteActions() {
  if (appState.mp.drainingRemoteActions) return;
  appState.mp.drainingRemoteActions = true;
  try {
    while (appState.mp.remoteActionQueue.length > 0) {
      if (!isOnlineHost() || !appState.engine) break;
      if (appState.isAnimating) {
        const ok = await sleep(60, appState.sessionToken);
        if (!ok) break;
        continue;
      }
      const action = appState.mp.remoteActionQueue.shift();
      if (!action) continue;
      const res = await runEngineAction(
        () => executeActionOnEngine(action.seatIndex, action.actionType, action.payload),
        { fromRemoteSeat: action.seatIndex }
      );
      if ((!res || !res.ok) && isOnlineHost() && action.clientId) {
        appState.mp.room.sendErrorToClient(
          action.clientId,
          (res && res.error) || 'Jogada não permitida agora.'
        );
      }
    }
  } finally {
    appState.mp.drainingRemoteActions = false;
  }
}

function enqueueGuestPacket(packet) {
  appState.mp.guestQueue.push(packet);
  drainGuestQueue();
}

async function drainGuestQueue() {
  if (appState.mp.drainingGuestQueue) return;
  appState.mp.drainingGuestQueue = true;
  try {
    while (appState.mp.guestQueue.length > 0) {
      if (!isOnlineGuest()) break;
      const packet = appState.mp.guestQueue.shift();
      if (!packet) continue;

      clearRemoteAckGuard();
      appState.mySeatIndex =
        typeof packet.seatIndex === 'number'
          ? packet.seatIndex
          : packet.view?.viewerIndex ?? appState.mySeatIndex;

      if (packet.kind === 'match_started') {
        cancelAllAsyncWork({ bumpSession: true, clearToasts: true });
        const token = appState.sessionToken;
        appState.engine = null;
        appState.remoteView = packet.view;
        appState.giftDraft = null;
        appState.overlayModal = null;
        appState.lastActorWasBot = false;
        closeModal();
        const starter = packet.view.players[packet.view.currentPlayerIndex];
        const starterLabel =
          starter?.index === appState.mySeatIndex
            ? 'Sua vez'
            : `Vez de ${starter?.name || 'Jogador'}`;
        const banner = `Partida online iniciada! ${starterLabel} — cor ativa: ${COLOR_LABELS_PT[packet.view.activeColor]}.`;
        await runInitialDealFromView(packet.view, token, banner);
        continue;
      }

      if (packet.kind === 'state_sync') {
        appState.remoteView = packet.view;
        if (packet.noticeText) {
          appState.lastActionText = packet.noticeText;
          showToast(packet.noticeText, 'is-shield', 1650);
        }
        if (appState.overlayModal === 'online') {
          appState.overlayModal = null;
          closeModal();
        }
        renderAll();
        continue;
      }

      if (packet.kind === 'state_update') {
        const token = appState.sessionToken;
        const preView = packet.preView || appState.remoteView || packet.view;
        appState.remoteView = packet.view;
        clearCardSelection();
        appState.thinkingBotIndex = null;
        appState.isAnimating = true;
        if (!appState.overlayModal) {
          closeModal();
        }
        try {
          await playEventSequence(
            preView,
            packet.view,
            packet.events || [],
            { fromBot: false },
            token
          );
        } finally {
          if (token === appState.sessionToken) {
            appState.isAnimating = false;
            renderAll();
          }
        }
      }
    }
  } finally {
    appState.mp.drainingGuestQueue = false;
  }
}

function dispatchLocalAction(actionType, payload = {}, uiCtx = {}) {
  if (appState.overlayModal || appState.isAnimating || appState.awaitingRemoteAck) {
    return;
  }
  if (isOnlineGuest()) {
    const ok = appState.mp.room.sendAction(actionType, payload);
    if (!ok) {
      showToast('Sem conexão com o anfitrião.', 'is-bomb', 1600);
      return;
    }
    clearCardSelection();
    if (
      actionType === 'choose_color' ||
      actionType === 'choose_gift' ||
      actionType === 'shield_reaction'
    ) {
      appState.giftDraft = null;
      closeModal();
    }
    appState.awaitingRemoteAck = true;
    if (appState.remoteAckTimer) clearTimeout(appState.remoteAckTimer);
    appState.remoteAckTimer = setTimeout(() => {
      if (appState.awaitingRemoteAck) {
        clearRemoteAckGuard();
        renderAll();
      }
    }, 4500);
    renderAll();
    return;
  }

  if (!appState.engine) return;
  const seat = getMySeatIndex();
  runEngineAction(() => {
    const res = executeActionOnEngine(seat, actionType, payload);
    if (res && res.ok && actionType === 'choose_gift') {
      appState.giftDraft = null;
    }
    if (res && res.ok && actionType === 'pass_after_draw') {
      appState.lastActionText = 'Você passou a vez após comprar.';
    }
    return res;
  }, uiCtx);
}

/* ---------- Async Event Sequencer (Snapshot-Before-Mutate) ---------- */
async function playEventSequence(preView, postView, events, uiCtx, token) {
  const mySeat = getMySeatIndex();
  const staged = clonePublicView(preView);
  const hasDrawEvent = events.some((ev) => ev.type === 'cards_drawn');
  let pendingMirrorLabel = null;
  let playedCardText = null;

  const getFutureHumanDrawnIds = (fromIdx) => {
    const ids = new Set();
    for (let j = fromIdx + 1; j < events.length; j++) {
      const ev = events[j];
      if (
        ev.type === 'cards_drawn' &&
        ev.playerIndex === mySeat &&
        Array.isArray(ev.cards)
      ) {
        for (const c of ev.cards) {
          if (c && c.id) ids.add(c.id);
        }
      }
    }
    return ids;
  };

  for (let idx = 0; idx < events.length; idx++) {
    const event = events[idx];
    if (token !== appState.sessionToken) return;

    switch (event.type) {
      case 'mirror_cloned': {
        pendingMirrorLabel =
          CARD_SHORT_PT[event.clonedType] || event.clonedType;
        break;
      }

      case 'combo_played': {
        showToast(`COMBO ×${event.count}!`, 'is-combo', 1750);
        appState.lastActionText = `${event.playerName} mandou um COMBO ×${event.count}!`;
        renderAll(staged, { suppressModals: true });
        appState.animator.animateSkipCallout({
          targetRect: getDiscardRect(),
          label: `★ COMBO ×${event.count}!`,
          variant: 'is-reverse',
        });
        await sleep(scaleAnimDuration(140), token);
        break;
      }

      case 'card_played': {
        const isMe = event.playerIndex === mySeat;
        const isComboCard = Number(event.comboTotal) > 1;
        const previousTop = staged.topCard ? { ...staged.topCard } : null;
        const oldHandRects = isMe ? captureHandRects() : null;
        const sourceRect = isMe
          ? (uiCtx.clickedCardRects && uiCtx.clickedCardRects.get(event.card.id)) ||
            (!isComboCard && uiCtx.clickedCardRect) ||
            (oldHandRects && oldHandRects.get(event.card.id)) ||
            getSeatCardRect(mySeat)
          : getSeatCardRect(event.playerIndex);
        const targetRect = getDiscardRect();

        // Update staged hand before flight so card visibly departs from seat
        if (isMe) {
          staged.myHand = staged.myHand.filter((c) => c.id !== event.card.id);
          if (staged.players[mySeat]) {
            staged.players[mySeat].handCount = staged.myHand.length;
          }
        } else if (staged.players[event.playerIndex]) {
          staged.players[event.playerIndex].handCount = Math.max(
            0,
            staged.players[event.playerIndex].handCount - 1
          );
        }

        const desc = describeCard(event.card, staged.lastSpecialPlayed);
        playedCardText = pendingMirrorLabel
          ? `${event.playerName} jogou Espelho → clonou ${pendingMirrorLabel}!`
          : isComboCard
            ? `${event.playerName} jogou COMBO (${event.comboIndex + 1}/${event.comboTotal}): ${desc}!`
            : `${event.playerName} jogou ${desc}.`;
        appState.lastActionText = playedCardText;

        // Keep previous discard card visible underneath while new card flies!
        renderAll(staged, {
          suppressModals: true,
          discardUnderlay: previousTop,
          flipHand: isMe,
          oldHandRects,
        });

        const baseAngle = ((event.card.id.charCodeAt(event.card.id.length - 1) % 9) - 4) * 1.1;
        const landingAngle = isComboCard
          ? baseAngle + (event.comboIndex - (event.comboTotal - 1) / 2) * 5.5
          : baseAngle;

        await appState.animator.flyCard({
          card: event.card,
          fromRect: sourceRect,
          toRect: targetRect,
          startFace: isMe ? 'front' : 'back',
          endFace: 'front',
          startScale: isMe ? 1 : 0.44,
          endScale: 1,
          apexScale: isMe ? 1.12 : 1.09,
          endRotation: landingAngle,
          arcHeight: isComboCard ? (isMe ? 42 : 50) : isMe ? 48 : 56,
          duration: isComboCard ? (isMe ? 340 : 420) : isMe ? 430 : 560,
          lastSpecialPlayed: staged.lastSpecialPlayed,
          shimmer: Boolean(pendingMirrorLabel),
          onStart: () => {
            if (!event.wasReactive) {
              if (isComboCard) {
                soundEngine.comboPlay(event.comboIndex || 0, event.comboTotal);
              } else {
                soundEngine.playCard();
              }
            }
          },
          onMidFlip: () => {
            if (!isMe) soundEngine.cardFlip();
          },
          onLand: () => {
            if (token !== appState.sessionToken) return;
            staged.topCard = { ...event.card };
            staged.discardPileCount += 1;
            if (
              !staged.colorLock?.turnsRemaining &&
              !event.card.isWild &&
              event.card.color &&
              event.card.color !== 'wild'
            ) {
              staged.activeColor = event.card.color;
            } else {
              staged.activeColor = event.activeColor;
            }
            if (isActiveSpecialType(event.card.type)) {
              staged.lastSpecialPlayed = event.card.type;
            }
            if (!event.wasReactive) {
              const effType = event.effectiveType || event.card.type;
              if (effType === 'draw2') {
                staged.pendingDraw = (staged.pendingDraw || 0) + 2;
              } else if (effType === 'wild4') {
                staged.pendingDraw = (staged.pendingDraw || 0) + 4;
              }
            }
            renderAll(staged, {
              suppressModals: true,
              discardUnderlay: previousTop,
              triggerDiscardLand: true,
            });
          },
        });

        if (token !== appState.sessionToken) return;

        if (isComboCard && event.comboIndex < event.comboTotal - 1) {
          await sleep(scaleAnimDuration(70), token);
        }

        if (pendingMirrorLabel) {
          const mirrorCallout = `◈ CLONOU: ${pendingMirrorLabel.toUpperCase()}`;
          pendingMirrorLabel = null;
          appState.animator.animateSkipCallout({
            targetRect: getDiscardRect(),
            label: mirrorCallout,
            variant: 'is-mirror',
          });
          await sleep(scaleAnimDuration(260), token);
        }
        break;
      }

      case 'direction_reversed': {
        staged.direction = event.direction;
        appState.lastActionText =
          event.direction === 1
            ? 'Sentido da mesa: horário!'
            : 'Sentido da mesa invertido: anti-horário!';
        soundEngine.reverse();
        renderAll(staged, { suppressModals: true });
        const nextSpinClass =
          event.direction === 1 ? 'is-spinning-cw' : 'is-spinning-ccw';
        const prevSpinClass =
          event.direction === 1 ? 'is-spinning-ccw' : 'is-spinning-cw';
        clearElementPulse(els.directionRing, prevSpinClass);
        triggerElementPulse(els.directionRing, nextSpinClass, 540);
        await sleep(scaleAnimDuration(340), token);
        break;
      }

      case 'player_skipped': {
        if (event.viaReverse) {
          soundEngine.reverse();
          triggerElementPulse(els.directionRing, 'is-bouncing', 440);
          appState.lastActionText = `${event.skippedName} perdeu a vez (Inverter 1v1)!`;
          appState.animator.animateSkipCallout({
            targetRect: getSeatPodRect(event.byIndex),
            label: '⇄ JOGUE DE NOVO!',
            variant: 'is-reverse',
          });
        } else {
          soundEngine.skip();
          appState.lastActionText = `${event.skippedName} foi pulado!`;
          appState.animator.animateSkipCallout({
            targetRect: getSeatPodRect(event.skippedIndex),
            label: '⊘ PULADO!',
            variant: 'is-skip',
          });
        }
        renderAll(staged, { suppressModals: true });
        await sleep(scaleAnimDuration(300), token);
        break;
      }

      case 'color_chosen': {
        staged.activeColor = event.color;
        appState.lastActionText = `${event.playerName} escolheu a cor ${COLOR_LABELS_PT[event.color]}.`;
        soundEngine.colorChime(event.color);
        renderAll(staged, { suppressModals: true });
        await appState.animator.animateColorRipple({
          color: event.color,
          arenaEl: els.pileArena,
        });
        await sleep(scaleAnimDuration(160), token);
        break;
      }

      case 'bomb_armed': {
        staged.activeColor = event.color;
        staged.bomb = {
          active: true,
          count: event.count,
          color: event.color,
          armedByIndex: event.playerIndex,
        };
        appState.lastActionText = `Bomba Relógio armada em ${COLOR_LABELS_PT[event.color]}! Contador: ${event.count}.`;
        soundEngine.bombTick(3);
        showToast('BOMBA ARMADA! (+6)', 'is-bomb');
        renderAll(staged, { suppressModals: true });
        appState.animator.animateColorRipple({
          color: event.color,
          arenaEl: els.pileArena,
        });
        await sleep(scaleAnimDuration(260), token);
        break;
      }

      case 'bomb_tick': {
        staged.bomb = {
          ...(staged.bomb || { active: true }),
          count: event.count,
          color: event.color,
        };
        soundEngine.bombTick(event.count);
        appState.lastActionText = playedCardText
          ? `${playedCardText} • Bomba: ${event.count}!`
          : `Tique-taque! Bomba caiu para ${event.count}.`;
        renderAll(staged, { suppressModals: true });
        await sleep(scaleAnimDuration(190), token);
        break;
      }

      case 'bomb_defused': {
        staged.bomb = null;
        soundEngine.bombDefuse();
        appState.lastActionText = `${event.playerName} desarmou a Bomba Relógio!`;
        showToast('BOMBA DESARMADA!', 'is-shield');
        renderAll(staged, { suppressModals: true });
        appState.animator.animateColorRipple({
          color: 'green',
          arenaEl: els.pileArena,
        });
        await sleep(scaleAnimDuration(280), token);
        break;
      }

      case 'bomb_exploded': {
        staged.bomb = null;
        soundEngine.bombExplode();
        appState.lastActionText = `BUM! A Bomba Relógio explodiu em ${event.victimName}! (+6)`;
        showToast('BUM! +6 CARTAS!', 'is-bomb');
        renderAll(staged, { suppressModals: true });
        await appState.animator.animateBombExplosion({
          centerRect: getDiscardRect(),
          stageEl: els.tableStage,
        });
        await sleep(scaleAnimDuration(320), token);
        break;
      }

      case 'lock_activated': {
        staged.activeColor = event.color;
        staged.colorLock = {
          color: event.color,
          turnsRemaining: event.turnsRemaining,
        };
        soundEngine.lock();
        appState.lastActionText = `${event.playerName} trancou a mesa em ${COLOR_LABELS_PT[event.color]}!`;
        showToast(
          `COR TRANCADA: ${COLOR_LABELS_PT[event.color].toUpperCase()}`,
          'is-shield'
        );
        renderAll(staged, { suppressModals: true });
        await appState.animator.animateLockRing({
          color: event.color,
          arenaEl: els.pileArena,
        });
        await sleep(scaleAnimDuration(200), token);
        break;
      }

      case 'lock_expired': {
        staged.colorLock = null;
        appState.lastActionText = 'O Cadeado de Cor expirou! Mesa liberada.';
        showToast('CADEADO EXPIROU!', 'is-shield', 1600);
        renderAll(staged, { suppressModals: true });
        await sleep(scaleAnimDuration(220), token);
        break;
      }

      case 'storm_triggered': {
        const isMe = event.playerIndex === mySeat;
        const tossed = Array.isArray(event.cards) ? event.cards : [];
        if (event.color) {
          staged.activeColor = event.color;
        }
        soundEngine.storm();
        appState.lastActionText = `${event.playerName} desencadeou Tormenta ${COLOR_LABELS_PT[event.color]} (-${event.count} carta(s))!`;
        showToast(`TORMENTA (-${event.count})!`, '');

        const cardRects = isMe ? captureHandRects() : new Map();
        const seatRect = getSeatCardRect(event.playerIndex);
        const discardRect = getDiscardRect();

        if (tossed.length > 0) {
          const tossedIds = new Set(tossed.map((c) => c.id));
          if (isMe) {
            staged.myHand = staged.myHand.filter((c) => !tossedIds.has(c.id));
            if (staged.players[mySeat]) {
              staged.players[mySeat].handCount = staged.myHand.length;
            }
          }
          renderAll(staged, {
            suppressModals: true,
            flipHand: isMe,
            oldHandRects: isMe ? cardRects : null,
          });

          await appState.animator.animateStorm({
            cards: tossed,
            color: event.color,
            fromRect: seatRect,
            toRect: discardRect,
            fromHuman: isMe,
            lastSpecialPlayed: staged.lastSpecialPlayed,
            getCardRect: (card) => cardRects.get(card.id) || seatRect,
            onEachLaunch: () => {
              if (!isMe && staged.players[event.playerIndex]) {
                staged.players[event.playerIndex].handCount = Math.max(
                  0,
                  staged.players[event.playerIndex].handCount - 1
                );
                renderAll(staged, { suppressModals: true });
              }
            },
            onEachLand: () => {
              staged.discardPileCount += 1;
              triggerElementPulse(els.discardWrap, 'is-landing', 180);
            },
          });
        } else {
          renderAll(staged, { suppressModals: true });
          await sleep(scaleAnimDuration(260), token);
        }
        break;
      }

      case 'vortex_triggered': {
        soundEngine.vortex();
        appState.lastActionText = `${event.playerName} ativou o Vórtice! Todas as mãos foram embaralhadas!`;
        showToast('VÓRTICE: CAOS TOTAL!', 'is-shield');
        renderAll(staged, { suppressModals: true });

        const playerRects = staged.players.map((p) => getSeatCardRect(p.index));
        const futureHumanDrawnIds = getFutureHumanDrawnIds(idx);
        await appState.animator.animateVortex({
          playerRects,
          centerRect: getDiscardRect(),
          onMidSwap: () => {
            if (token !== appState.sessionToken) return;
            staged.myHand = postView.myHand
              .filter((c) => !futureHumanDrawnIds.has(c.id))
              .map((c) => ({ ...c }));
            (event.counts || []).forEach((cnt, pIdx) => {
              if (staged.players[pIdx]) staged.players[pIdx].handCount = cnt;
            });
            if (staged.players[mySeat]) {
              staged.players[mySeat].handCount = staged.myHand.length;
            }
            renderAll(staged, { suppressModals: true });
          },
        });
        break;
      }

      case 'gift_sent': {
        const isMeSender = event.fromIndex === mySeat;
        const giftCards = Array.isArray(event.cards) ? event.cards : [];
        soundEngine.gift();
        appState.lastActionText = `${event.fromName} enviou ${event.count} carta(s) para ${event.toName}!`;
        staged.activeColor = event.activeColor;

        const oldHandRects = isMeSender ? captureHandRects() : null;
        if (isMeSender) {
          const giftIds = new Set(giftCards.map((c) => c.id));
          staged.myHand = staged.myHand.filter((c) => !giftIds.has(c.id));
          if (staged.players[mySeat]) {
            staged.players[mySeat].handCount = staged.myHand.length;
          }
        } else if (staged.players[event.fromIndex]) {
          staged.players[event.fromIndex].handCount = Math.max(
            0,
            staged.players[event.fromIndex].handCount - event.count
          );
        }

        renderAll(staged, {
          suppressModals: true,
          flipHand: isMeSender,
          oldHandRects,
        });

        await appState.animator.animateGift({
          cards: giftCards.length > 0 ? giftCards : Array.from({ length: event.count }, () => null),
          faceUp: isMeSender,
          fromRect: getSeatCardRect(event.fromIndex),
          toRect: getSeatCardRect(event.toIndex),
          startScale: isMeSender ? 0.85 : 0.5,
          endScale: event.toIndex === mySeat ? 0.85 : 0.5,
          lastSpecialPlayed: staged.lastSpecialPlayed,
        });
        break;
      }

      case 'gift_delivered': {
        if (event.toIndex === mySeat) {
          const futureHumanDrawnIds = getFutureHumanDrawnIds(idx);
          staged.myHand = postView.myHand
            .filter((c) => !futureHumanDrawnIds.has(c.id))
            .map((c) => ({ ...c }));
          if (staged.players[mySeat]) {
            staged.players[mySeat].handCount = staged.myHand.length;
          }
          renderAll(staged, { suppressModals: true });
          scrollHandToRight();
        } else if (staged.players[event.toIndex]) {
          staged.players[event.toIndex].handCount += event.count;
          renderAll(staged, { suppressModals: true });
        }
        break;
      }

      case 'shield_reflected': {
        soundEngine.shield();
        appState.lastActionText = `${event.byName} ativou o Escudo Refletor e devolveu para ${event.toName}!`;
        showToast('ESCUDO REFLETOR!', 'is-shield');
        renderAll(staged, { suppressModals: true });

        await appState.animator.animateShieldReflect({
          fromRect: getSeatCardRect(event.byIndex),
          toRect: getSeatCardRect(event.toIndex),
        });

        if (event.returnedGiftCount && event.returnedGiftCount > 0) {
          await appState.animator.animateGift({
            cards: Array.from({ length: event.returnedGiftCount }, () => null),
            faceUp: false,
            fromRect: getSeatCardRect(event.byIndex),
            toRect: getSeatCardRect(event.toIndex),
            startScale: 0.52,
            endScale: event.toIndex === mySeat ? 0.8 : 0.5,
          });
          if (event.toIndex === mySeat) {
            const futureHumanDrawnIds = getFutureHumanDrawnIds(idx);
            staged.myHand = postView.myHand
              .filter((c) => !futureHumanDrawnIds.has(c.id))
              .map((c) => ({ ...c }));
            if (staged.players[mySeat]) {
              staged.players[mySeat].handCount = staged.myHand.length;
            }
          } else if (staged.players[event.toIndex]) {
            staged.players[event.toIndex].handCount += event.returnedGiftCount;
          }
          renderAll(staged, { suppressModals: true });
        }
        break;
      }

      case 'deck_reshuffled': {
        if (!hasDrawEvent) {
          soundEngine.shuffle();
          appState.lastActionText = 'Reembaralhando o descarte no monte...';
          staged.discardPileCount = 1;
          renderAll(staged, { suppressModals: true, discardUnderlay: null });
          await appState.animator.animateDeckReshuffle({
            fromRect: getDiscardRect(),
            toRect: getDeckRect(),
          });
        }
        break;
      }

      case 'cards_drawn': {
        const isMe = event.playerIndex === mySeat;
        const drawnCards = Array.isArray(event.cards) ? event.cards : [];
        const isPenalty = event.reason !== 'continuous';
        if (event.reason === 'penalty' || event.reason === 'reflected_draw') {
          staged.pendingDraw = 0;
        }

        if (isPenalty && !isMe) {
          const victimPod = document.getElementById(`opp-pod-${event.playerIndex}`);
          triggerElementPulse(victimPod, 'is-warn-pulse', 420);
          await sleep(scaleAnimDuration(160), token);
          if (token !== appState.sessionToken) return;
        }

        if (event.reason === 'continuous') {
          appState.lastActionText = event.foundPlayable
            ? `${event.playerName} comprou ${event.count} carta(s) até encontrar uma jogável.`
            : `${event.playerName} comprou ${event.count} carta(s) (baralho esgotado).`;
        } else {
          appState.lastActionText = `${event.playerName} comprou ${event.count} carta(s).`;
        }
        renderAll(staged, { suppressModals: true });

        await appState.animator.animateDrawSequence({
          cards: drawnCards,
          isHuman: isMe,
          reshuffledAt: event.reshuffledAt || [],
          lastSpecialPlayed: staged.lastSpecialPlayed,
          getDeckRect,
          getTargetRect: () => getSeatCardRect(event.playerIndex),
          getDiscardRect,
          onReshuffle: (recycledCount) => {
            if (token !== appState.sessionToken) return;
            soundEngine.shuffle();
            appState.lastActionText = 'Reembaralhando o descarte no monte...';
            staged.drawPileCount = recycledCount;
            staged.discardPileCount = 1;
            renderAll(staged, { suppressModals: true, discardUnderlay: null });
          },
          onDeckKick: () => {
            if (token !== appState.sessionToken) return;
            staged.drawPileCount = Math.max(0, staged.drawPileCount - 1);
            triggerElementPulse(els.drawBtn, 'is-recoiling', 200);
            els.drawCount.textContent = `Monte (${staged.drawPileCount})`;
          },
          onCardLaunch: (_card, stepIdx) => {
            if (token !== appState.sessionToken) return;
            soundEngine.drawCard(stepIdx);
          },
          onCardLand: (card) => {
            if (token !== appState.sessionToken) return;
            if (isMe) {
              if (card && !card.hidden && !staged.myHand.some((c) => c.id === card.id)) {
                staged.myHand.push({ ...card });
              }
              if (staged.players[mySeat]) {
                staged.players[mySeat].handCount = staged.myHand.length;
              }
              renderAll(staged, { suppressModals: true });
              scrollHandToRight();
            } else if (staged.players[event.playerIndex]) {
              staged.players[event.playerIndex].handCount += 1;
              renderAll(staged, { suppressModals: true });
            }
          },
        });

        if (token !== appState.sessionToken) return;

        if (isMe && event.reason === 'continuous' && event.foundPlayable) {
          staged.phase = 'AWAITING_DRAWN_DECISION';
          staged.drawnPlayableCardId = postView.drawnPlayableCardId;
          renderAll(staged, { suppressModals: true });
          scrollHandToRight();
          await sleep(scaleAnimDuration(200), token);
        }
        break;
      }

      case 'turn_passed': {
        appState.lastActionText = `${event.playerName || 'Jogador'} passou a vez após comprar.`;
        renderAll(staged, { suppressModals: true });
        await sleep(scaleAnimDuration(180), token);
        break;
      }

      case 'uno_alert': {
        soundEngine.uno();
        showToast(`UNO! (${event.playerName})`, 'is-uno');
        appState.animator.animateUnoBurst({
          targetRect: getSeatPodRect(event.playerIndex),
        });
        await sleep(scaleAnimDuration(240), token);
        break;
      }

      case 'deck_exhausted': {
        appState.lastActionText = 'O baralho acabou completamente — vez passada.';
        renderAll(staged, { suppressModals: true });
        await sleep(scaleAnimDuration(240), token);
        break;
      }

      case 'round_ended':
      case 'match_ended': {
        const humanWon = event.winnerIndex === mySeat;
        if (humanWon) {
          soundEngine.victory();
          appState.animator.animateVictoryBurst({
            centerRect: getDiscardRect(),
          });
        } else {
          soundEngine.defeat();
        }
        appState.lastActionText = humanWon
          ? 'Você venceu!'
          : `${postView.lastRoundSummary?.winnerName || 'Adversário'} venceu!`;
        renderAll(staged, { suppressModals: true });
        await sleep(scaleAnimDuration(620), token);
        break;
      }

      default:
        break;
    }
  }

  // Readable dramatic pause before opening human Shield Reaction modal
  if (
    token === appState.sessionToken &&
    postView.phase === 'AWAITING_SHIELD_REACTION' &&
    postView.pendingAttack?.targetIndex === mySeat
  ) {
    await sleep(scaleAnimDuration(260), token);
  }
}

async function runEngineAction(actionFn, uiCtx = {}) {
  const {
    fromBot = false,
    fromRemoteSeat = null,
    clickedCardRect = null,
    clickedCardRects = null,
  } = uiCtx;
  const isRemote = fromRemoteSeat !== null;
  if (!appState.engine) return { ok: false };
  if (!isRemote && !fromBot && appState.overlayModal) return { ok: false };
  if (!fromBot && appState.isAnimating) return { ok: false };

  const token = appState.sessionToken;
  const mySeat = getMySeatIndex();
  const preView = appState.engine.getPublicView(mySeat);

  let preViewsBySeat = null;
  if (isOnlineHost()) {
    preViewsBySeat = new Map();
    for (const m of appState.mp.room.members) {
      if (!m.isHost && m.connected) {
        preViewsBySeat.set(m.seatIndex, appState.engine.getPublicView(m.seatIndex));
      }
    }
  }

  appState.captureBuffer = [];
  let res;
  try {
    res = actionFn();
  } finally {
    var events = appState.captureBuffer || [];
    appState.captureBuffer = null;
  }

  if (!res || !res.ok) {
    return res || { ok: false };
  }

  // Broadcast authoritative state update to all connected P2P guests immediately
  if (isOnlineHost() && preViewsBySeat) {
    appState.mp.actionSeq += 1;
    appState.mp.room.broadcastStateUpdate({
      actionId: appState.mp.actionSeq,
      getPreViewForSeat: (seat) => preViewsBySeat.get(seat) || preView,
      getPostViewForSeat: (seat) => appState.engine.getPublicView(seat),
      rawEvents: events,
    });
  }

  // Cancel any stale thinking indicator / selection
  clearCardSelection();
  appState.thinkingBotIndex = null;
  appState.isAnimating = true;
  appState.lastActorWasBot = fromBot;

  // Close phase modals (color picker, gift, shield) immediately as action begins
  if (!appState.overlayModal) {
    closeModal();
  }

  const postView = appState.engine.getPublicView(mySeat);

  try {
    await playEventSequence(
      preView,
      postView,
      events,
      { fromBot, clickedCardRect, clickedCardRects },
      token
    );
  } finally {
    if (token === appState.sessionToken) {
      appState.isAnimating = false;
      renderAll();
    }
  }

  if (token !== appState.sessionToken || !appState.engine) {
    return res;
  }
  if (!isOnlineMode() && appState.overlayModal) {
    return res;
  }

  // Breathing beat between turns so transitions never feel frantic
  const nextActor = getNextBotActor(appState.engine.getPublicView(mySeat));
  if (nextActor !== null) {
    const beatMs = computeInterTurnBeat(fromBot, true);
    const okBeat = await sleep(beatMs, token);
    if (!okBeat) return res;
    if (!isOnlineMode() && appState.overlayModal) return res;
    scheduleBotIfNeeded();
  }

  return res;
}

/* ---------- Bot Scheduling & Varied Natural Pacing ---------- */
function getNextBotActor(view) {
  if (!view || !appState.engine || isOnlineGuest()) return null;
  const { phase, currentPlayerIndex, pendingAction, pendingAttack } = view;
  const isBotSeat = (idx) =>
    typeof idx === 'number' && Boolean(view.players[idx]) && !view.players[idx].isHuman;

  if (phase === 'AWAITING_SHIELD_REACTION' && pendingAttack && isBotSeat(pendingAttack.targetIndex)) {
    return pendingAttack.targetIndex;
  }
  if (phase === 'AWAITING_COLOR' && pendingAction && isBotSeat(pendingAction.actorIndex)) {
    return pendingAction.actorIndex;
  }
  if (phase === 'AWAITING_GIFT_SELECTION' && pendingAction && isBotSeat(pendingAction.actorIndex)) {
    return pendingAction.actorIndex;
  }
  if (
    (phase === 'AWAITING_TURN' || phase === 'AWAITING_DRAWN_DECISION') &&
    isBotSeat(currentPlayerIndex)
  ) {
    return currentPlayerIndex;
  }
  return null;
}

function scheduleBotIfNeeded() {
  cancelPendingBotTimer();
  if (!appState.engine || isOnlineGuest() || appState.isAnimating) return;
  if (!isOnlineMode() && appState.overlayModal) return;

  const view = appState.engine.getPublicView(getMySeatIndex());
  const actor = getNextBotActor(view);
  if (actor === null) {
    if (appState.thinkingBotIndex !== null) {
      appState.thinkingBotIndex = null;
      renderAll();
    }
    return;
  }

  const botPlayer = view.players[actor];
  const minOpponentHand = Math.min(
    ...view.players
      .filter((p) => p.index !== actor)
      .map((p) => p.handCount)
  );

  const delay = computeBotDelay({
    phase: view.phase,
    difficulty: botPlayer?.difficulty || view.config.difficulty,
    handCount: botPlayer?.handCount ?? 5,
    pendingDraw: view.pendingDraw,
    bombCount: view.bomb?.active ? view.bomb.count : null,
    minOpponentHand,
    botIndex: actor,
    isConsecutiveBot: appState.lastActorWasBot,
  });

  const token = appState.sessionToken;
  const scheduledAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  appState.thinkingBotIndex = actor;
  syncOpponents(view);
  syncPlayerToolbar(view, false);

  let settled = false;
  const finishBotWait = (ok) => {
    if (settled) return;
    settled = true;
    appState.activeTimers.delete(tid);
    appState.pendingWaiters.delete(cancelBotWait);
    if (appState.pendingBotCancel === cancelBotWait) {
      appState.pendingBotCancel = null;
    }
    if (
      !ok ||
      token !== appState.sessionToken ||
      !appState.engine ||
      (!isOnlineMode() && appState.overlayModal) ||
      appState.isAnimating
    ) {
      return;
    }
    const executedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    recordPacingDiagnostic({
      botIndex: actor,
      phase: view.phase,
      plannedDelayMs: delay,
      actualWaitMs: Math.round(executedAt - scheduledAt),
      at: Math.round(executedAt),
    });
    executeBotStep(actor);
  };
  const cancelBotWait = () => {
    clearTimeout(tid);
    finishBotWait(false);
  };
  const tid = setTimeout(
    () => finishBotWait(token === appState.sessionToken),
    Math.max(0, Math.round(delay))
  );
  appState.activeTimers.add(tid);
  appState.pendingWaiters.add(cancelBotWait);
  appState.pendingBotCancel = cancelBotWait;
}

async function executeBotStep(botIndex) {
  const engine = appState.engine;
  if (!engine || (!isOnlineMode() && appState.overlayModal) || appState.isAnimating) return;

  const hadThinking = appState.thinkingBotIndex !== null;
  appState.thinkingBotIndex = null;
  let res = null;

  const botView = engine.getPublicView(botIndex);
  const diff = engine.players[botIndex]?.difficulty || engine.config.difficulty;

  if (
    botView.phase === 'AWAITING_SHIELD_REACTION' &&
    botView.pendingAttack?.targetIndex === botIndex
  ) {
    const useShield = chooseShieldReaction(
      botView,
      botView.myHand,
      botView.pendingAttack,
      appState.memory,
      diff
    );
    res = await runEngineAction(() => engine.respondToShield(botIndex, useShield), {
      fromBot: true,
    });
  } else if (
    botView.phase === 'AWAITING_COLOR' &&
    botView.pendingAction?.actorIndex === botIndex
  ) {
    const color = chooseColor(
      botView,
      botView.myHand,
      appState.memory,
      diff,
      botView.pendingAction.reason
    );
    res = await runEngineAction(() => engine.chooseColor(botIndex, color), {
      fromBot: true,
    });
  } else if (
    botView.phase === 'AWAITING_GIFT_SELECTION' &&
    botView.pendingAction?.actorIndex === botIndex
  ) {
    const payload = chooseGiftPayload(
      botView,
      botView.myHand,
      appState.memory,
      diff
    );
    res = await runEngineAction(
      () =>
        engine.submitGift(
          botIndex,
          payload.targetIndex,
          payload.cardIds,
          payload.chosenColor
        ),
      { fromBot: true }
    );
  } else if (
    botView.phase === 'AWAITING_DRAWN_DECISION' &&
    botView.currentPlayerIndex === botIndex
  ) {
    const drawn = botView.myHand.find((c) => c.id === botView.drawnPlayableCardId);
    const decision = chooseDrawnDecision(
      botView,
      botView.myHand,
      drawn,
      appState.memory,
      diff
    );
    if (decision === 'play' && drawn) {
      const comboIds = buildBotComboForCard(
        drawn,
        botView,
        botView.myHand,
        appState.memory,
        diff
      );
      if (comboIds.length >= 2 && engine.canPlayerPlayCombo(botIndex, comboIds)) {
        res = await runEngineAction(() => engine.playCombo(botIndex, comboIds), {
          fromBot: true,
        });
      } else {
        res = await runEngineAction(() => engine.playCard(botIndex, drawn.id), {
          fromBot: true,
        });
      }
    } else {
      const botName = engine.players[botIndex]?.name || 'Robô';
      res = await runEngineAction(
        () => {
          const out = engine.passAfterDraw(botIndex);
          if (out && out.ok) {
            appState.lastActionText = `${botName} passou a vez após comprar.`;
          }
          return out;
        },
        {
          fromBot: true,
        }
      );
    }
  } else if (
    botView.phase === 'AWAITING_TURN' &&
    botView.currentPlayerIndex === botIndex
  ) {
    const choice = chooseTurnAction(
      botView,
      botView.myHand,
      appState.memory,
      diff
    );
    if (choice.action === 'play_combo' && Array.isArray(choice.cardIds)) {
      res = await runEngineAction(() => engine.playCombo(botIndex, choice.cardIds), {
        fromBot: true,
      });
    } else if (choice.action === 'play') {
      res = await runEngineAction(() => engine.playCard(botIndex, choice.cardId), {
        fromBot: true,
      });
    } else if (choice.action === 'accept_draw') {
      res = await runEngineAction(() => engine.acceptPendingDraw(botIndex), {
        fromBot: true,
      });
    } else {
      res = await runEngineAction(() => engine.drawContinuous(botIndex), {
        fromBot: true,
      });
    }
  }

  if ((!res || !res.ok) && hadThinking && appState.engine && !appState.isAnimating) {
    const view = appState.engine.getPublicView(getMySeatIndex());
    syncOpponents(view);
    syncPlayerToolbar(view, false);
  }
}

function submitSelectedCards() {
  const view = getActiveView();
  if (!view || appState.overlayModal || appState.isAnimating || appState.awaitingRemoteAck) {
    return;
  }
  const ids = appState.selectedCardIds.slice();
  if (ids.length === 0) return;
  if (!canViewPlayerPlayCombo(view, ids)) {
    clearCardSelection();
    renderAll();
    return;
  }
  const clickedCardRects = new Map();
  for (const id of ids) {
    const btn = els.handFan.querySelector(`[data-play-card="${id}"]`);
    if (btn) clickedCardRects.set(id, btn.getBoundingClientRect());
  }
  const firstRect = clickedCardRects.get(ids[0]) || null;
  if (ids.length >= 2) {
    dispatchLocalAction('play_combo', { cardIds: ids }, {
      clickedCardRect: firstRect,
      clickedCardRects,
    });
  } else {
    dispatchLocalAction('play_card', { cardId: ids[0] }, {
      clickedCardRect: firstRect,
      clickedCardRects,
    });
  }
}

/* ---------- Event Bindings ---------- */
function bindEvents() {
  if (els.btnOnline) {
    els.btnOnline.addEventListener('click', () => {
      soundEngine.click();
      openOnlineModal();
    });
  }

  els.btnNew.addEventListener('click', () => {
    soundEngine.click();
    openSetupModal();
  });

  els.btnGuide.addEventListener('click', () => {
    soundEngine.click();
    openGuideModal();
  });

  els.btnStats.addEventListener('click', () => {
    soundEngine.click();
    openStatsModal();
  });

  els.btnMute.addEventListener('click', () => {
    soundEngine.toggleMute();
    updateMuteButton();
  });

  els.modalClose.addEventListener('click', () => {
    soundEngine.click();
    if (appState.overlayModal) {
      closeOverlayModal();
    }
  });

  els.drawBtn.addEventListener('click', () => {
    if (!hasActiveMatch() || appState.overlayModal || appState.isAnimating || appState.awaitingRemoteAck) {
      return;
    }
    clearCardSelection();
    dispatchLocalAction('draw_card', {});
  });

  if (els.selectionTray) {
    els.selectionTray.addEventListener('click', (e) => {
      const view = getActiveView();
      if (!view || appState.overlayModal || appState.isAnimating || appState.awaitingRemoteAck) {
        return;
      }
      if (e.target.closest('#btn-play-selected')) {
        submitSelectedCards();
      } else if (e.target.closest('#btn-add-combo-partners')) {
        if (appState.selectedCardIds.length === 0) return;
        const firstId = appState.selectedCardIds[0];
        const partners = getViewPlayerComboPartners(view, firstId);
        const selectedSet = new Set(appState.selectedCardIds);
        const nextIds = [...appState.selectedCardIds];
        for (const p of partners) {
          if (!selectedSet.has(p.id)) {
            nextIds.push(p.id);
            selectedSet.add(p.id);
          }
        }
        if (canViewPlayerPlayCombo(view, nextIds)) {
          soundEngine.click();
          appState.selectedCardIds = nextIds;
          renderAll();
        }
      } else if (e.target.closest('#btn-clear-selection')) {
        soundEngine.click();
        clearCardSelection();
        renderAll();
      }
    });
  }

  els.handFan.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-play-card]');
    const view = getActiveView();
    if (!btn || !view || appState.overlayModal || appState.isAnimating || appState.awaitingRemoteAck) {
      return;
    }
    const cardId = btn.getAttribute('data-play-card');
    const card = view.myHand.find((c) => c.id === cardId);
    if (!card) return;

    const alreadyIdx = appState.selectedCardIds.indexOf(cardId);
    if (alreadyIdx !== -1) {
      // Second tap on the single selected card plays it immediately
      if (appState.selectedCardIds.length === 1) {
        submitSelectedCards();
        return;
      }
      // In a multi-card combo, tapping an already-selected card removes it cleanly
      soundEngine.click();
      const remaining = appState.selectedCardIds.filter((id) => id !== cardId);
      if (remaining.length > 0 && canViewPlayerPlayCombo(view, remaining)) {
        appState.selectedCardIds = remaining;
      } else {
        appState.selectedCardIds = [];
      }
      renderAll();
      return;
    }

    // Check if card can extend the active combo selection
    if (appState.selectedCardIds.length >= 1) {
      const candidate = [...appState.selectedCardIds, cardId];
      if (canViewPlayerPlayCombo(view, candidate)) {
        soundEngine.click();
        appState.inspectedCardId = null;
        appState.selectedCardIds = candidate;
        renderAll();
        try {
          btn.scrollIntoView({ behavior: isReducedMotion() ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' });
        } catch {
          // ignore
        }
        return;
      }
    }

    // Fresh tap on a playable card
    if (canViewPlayerPlayCard(view, cardId)) {
      const partners = getViewPlayerComboPartners(view, cardId);
      const shouldStage = isTouchOrCompactViewport() || partners.length > 0;
      if (shouldStage) {
        soundEngine.click();
        appState.inspectedCardId = null;
        appState.selectedCardIds = [cardId];
        renderAll();
        try {
          btn.scrollIntoView({ behavior: isReducedMotion() ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' });
        } catch {
          // ignore
        }
        return;
      }

      const clickedCardRect = btn.getBoundingClientRect();
      dispatchLocalAction('play_card', { cardId }, { clickedCardRect });
      return;
    }

    // Tapping an unplayable card inspects it so the player can read its effect/reason comfortably
    soundEngine.click();
    appState.selectedCardIds = [];
    appState.inspectedCardId = appState.inspectedCardId === cardId ? null : cardId;
    renderAll();
    if (appState.inspectedCardId) {
      try {
        btn.scrollIntoView({ behavior: isReducedMotion() ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' });
      } catch {
        // ignore
      }
    }
  });

  els.playerToolbar.addEventListener('click', (e) => {
    const view = getActiveView();
    if (!view || appState.overlayModal || appState.isAnimating || appState.awaitingRemoteAck) {
      return;
    }
    if (e.target.closest('#btn-accept-draw')) {
      clearCardSelection();
      dispatchLocalAction('accept_draw', {});
    } else if (e.target.closest('#btn-draw-continuous')) {
      clearCardSelection();
      dispatchLocalAction('draw_card', {});
    } else if (e.target.closest('#btn-play-drawn')) {
      const drawnId = view.drawnPlayableCardId;
      if (!drawnId) return;
      if (
        appState.selectedCardIds.length >= 2 &&
        appState.selectedCardIds[0] === drawnId
      ) {
        submitSelectedCards();
        return;
      }
      const btn = els.handFan.querySelector(`[data-play-card="${drawnId}"]`);
      const clickedCardRect = btn ? btn.getBoundingClientRect() : null;
      dispatchLocalAction('play_card', { cardId: drawnId }, { clickedCardRect });
    } else if (e.target.closest('#btn-pass-drawn')) {
      clearCardSelection();
      dispatchLocalAction('pass_after_draw', {});
    }
  });

  // Live input sync without re-rendering modal DOM (preserves focus & cursor!)
  els.modalBackdrop.addEventListener('input', (e) => {
    const t = e.target;
    if (t && t.id === 'mp-nickname-input') {
      appState.mp.nickname = t.value;
    } else if (t && t.id === 'mp-code-input') {
      appState.mp.joinCode = t.value;
    }
  });

  els.modalBackdrop.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const t = e.target;
    if (t && (t.id === 'mp-nickname-input' || t.id === 'mp-code-input')) {
      e.preventDefault();
      if (appState.mp.tab === 'join') {
        joinOnlineRoom();
      } else {
        createOnlineRoom();
      }
    }
  });

  els.modalBackdrop.addEventListener('click', (e) => {
    const t = e.target;

    if (t.closest('#btn-setup-open-online')) {
      soundEngine.click();
      openOnlineModal('create');
      return;
    }

    if (t.closest('#btn-save-online-rules')) {
      soundEngine.click();
      closeOverlayModal();
      return;
    }

    const mpTabBtn = t.closest('[data-mp-tab]');
    if (mpTabBtn) {
      soundEngine.click();
      appState.mp.tab = mpTabBtn.getAttribute('data-mp-tab');
      appState.mp.errorText = '';
      renderCurrentModal();
      return;
    }

    const mpMaxBtn = t.closest('[data-mp-max]');
    if (mpMaxBtn) {
      soundEngine.click();
      const nextMax = Number(mpMaxBtn.getAttribute('data-mp-max'));
      appState.mp.maxPlayers = nextMax;
      if (isOnlineHost() && appState.mp.room?.status === 'lobby') {
        appState.mp.room.updateLobbyConfig({ maxPlayers: nextMax });
      } else {
        renderCurrentModal();
      }
      return;
    }

    if (t.closest('#btn-mp-toggle-bots')) {
      soundEngine.click();
      if (isOnlineHost() && appState.mp.room?.status === 'lobby') {
        const nextFill = !appState.mp.room.fillWithBots;
        appState.mp.fillWithBots = nextFill;
        appState.mp.room.updateLobbyConfig({ fillWithBots: nextFill });
      } else {
        appState.mp.fillWithBots = !appState.mp.fillWithBots;
        renderCurrentModal();
      }
      return;
    }

    if (t.closest('#btn-mp-edit-rules')) {
      soundEngine.click();
      openSetupModal('online');
      return;
    }

    if (t.closest('#btn-mp-back-solo')) {
      soundEngine.click();
      openSetupModal();
      return;
    }

    if (t.closest('#btn-mp-create-room')) {
      soundEngine.click();
      createOnlineRoom();
      return;
    }

    if (t.closest('#btn-mp-join-room')) {
      soundEngine.click();
      joinOnlineRoom();
      return;
    }

    if (t.closest('#btn-mp-cancel-connect')) {
      soundEngine.click();
      teardownOnlineSession({ silent: true });
      appState.mp.errorText = '';
      renderCurrentModal();
      return;
    }

    if (t.closest('#btn-mp-copy-link')) {
      soundEngine.click();
      const code = appState.mp.room?.roomCode || appState.mp.lobby?.roomCode || '';
      const url = buildInviteUrl(code);
      if (url) {
        copyTextToClipboard(url).then((ok) => {
          appState.mp.infoText = ok
            ? 'Link de convite copiado! Envie para seus amigos.'
            : `Compartilhe este link: ${url}`;
          if (appState.overlayModal === 'online') renderCurrentModal();
        });
      }
      return;
    }

    if (t.closest('#btn-mp-copy-code')) {
      soundEngine.click();
      const code = appState.mp.room?.roomCode || appState.mp.lobby?.roomCode || '';
      if (code) {
        copyTextToClipboard(code).then((ok) => {
          appState.mp.infoText = ok
            ? `Código ${code} copiado!`
            : `Código da sala: ${code}`;
          if (appState.overlayModal === 'online') renderCurrentModal();
        });
      }
      return;
    }

    if (t.closest('#btn-mp-native-share')) {
      soundEngine.click();
      const code = appState.mp.room?.roomCode || appState.mp.lobby?.roomCode || '';
      const url = buildInviteUrl(code);
      if (url && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        navigator
          .share({
            title: 'UNO Caos — Sala Online',
            text: `Vem jogar UNO Caos comigo! Código da sala: ${code}`,
            url,
          })
          .catch(() => {});
      }
      return;
    }

    const kickBtn = t.closest('[data-mp-kick]');
    if (kickBtn && isOnlineHost()) {
      soundEngine.click();
      const targetId = kickBtn.getAttribute('data-mp-kick');
      appState.mp.room.kickMember(targetId);
      return;
    }

    if (t.closest('#btn-mp-start-match')) {
      soundEngine.click();
      startOnlineMatch();
      return;
    }

    if (t.closest('#btn-mp-return-lobby') && isOnlineHost()) {
      soundEngine.click();
      cancelAllAsyncWork({ bumpSession: true, clearToasts: false });
      appState.engine = null;
      appState.remoteView = null;
      appState.mp.room.returnToLobby();
      appState.mp.phase = 'lobby';
      appState.overlayModal = 'online';
      renderCurrentModal();
      return;
    }

    if (t.closest('#btn-mp-leave-room')) {
      soundEngine.click();
      leaveOnlineRoom();
      return;
    }

    const botBtn = t.closest('[data-set-bots]');
    if (botBtn) {
      soundEngine.click();
      appState.draftConfig.botCount = Number(botBtn.getAttribute('data-set-bots'));
      renderCurrentModal();
      return;
    }

    const diffBtn = t.closest('[data-set-diff]');
    if (diffBtn) {
      soundEngine.click();
      appState.draftConfig.difficulty = diffBtn.getAttribute('data-set-diff');
      renderCurrentModal();
      return;
    }

    const modeBtn = t.closest('[data-set-mode]');
    if (modeBtn) {
      soundEngine.click();
      appState.draftConfig.mode = modeBtn.getAttribute('data-set-mode');
      renderCurrentModal();
      return;
    }

    if (t.closest('#toggle-combos')) {
      soundEngine.click();
      appState.draftConfig.combos = appState.draftConfig.combos === false;
      renderCurrentModal();
      return;
    }

    if (t.closest('#toggle-stacking')) {
      soundEngine.click();
      appState.draftConfig.stacking = !appState.draftConfig.stacking;
      renderCurrentModal();
      return;
    }

    const specialBtn = t.closest('[data-toggle-special]');
    if (specialBtn) {
      soundEngine.click();
      const key = specialBtn.getAttribute('data-toggle-special');
      appState.draftConfig.enabledSpecials[key] =
        !appState.draftConfig.enabledSpecials[key];
      renderCurrentModal();
      return;
    }

    if (t.closest('#preset-chaos-btn')) {
      soundEngine.click();
      applyPreset(appState.draftConfig, 'chaos');
      renderCurrentModal();
      return;
    }

    if (t.closest('#preset-classic-btn')) {
      soundEngine.click();
      applyPreset(appState.draftConfig, 'classic');
      renderCurrentModal();
      return;
    }

    if (t.closest('#btn-start-match')) {
      startNewMatch();
      return;
    }

    if (t.closest('#btn-cancel-setup') || t.closest('#btn-close-overlay')) {
      soundEngine.click();
      closeOverlayModal();
      return;
    }

    const colorBtn = t.closest('[data-pick-color]');
    if (colorBtn && hasActiveMatch() && !appState.isAnimating && !appState.awaitingRemoteAck) {
      soundEngine.click();
      const color = colorBtn.getAttribute('data-pick-color');
      dispatchLocalAction('choose_color', { color });
      return;
    }

    const giftTargetBtn = t.closest('[data-gift-target]');
    if (giftTargetBtn && appState.giftDraft) {
      soundEngine.click();
      appState.giftDraft.targetIndex = Number(
        giftTargetBtn.getAttribute('data-gift-target')
      );
      renderCurrentModal();
      return;
    }

    const giftCardBtn = t.closest('[data-gift-card]');
    const giftView = getActiveView();
    if (giftCardBtn && appState.giftDraft && giftView) {
      soundEngine.click();
      const cid = giftCardBtn.getAttribute('data-gift-card');
      const idx = appState.giftDraft.selectedIds.indexOf(cid);
      if (idx !== -1) {
        appState.giftDraft.selectedIds.splice(idx, 1);
      } else {
        const maxSelect = Math.min(2, giftView.myHand.length);
        if (appState.giftDraft.selectedIds.length >= maxSelect) {
          appState.giftDraft.selectedIds.shift();
        }
        appState.giftDraft.selectedIds.push(cid);
      }
      renderCurrentModal();
      return;
    }

    const giftColorBtn = t.closest('[data-gift-color]');
    if (giftColorBtn && appState.giftDraft) {
      soundEngine.click();
      appState.giftDraft.chosenColor = giftColorBtn.getAttribute('data-gift-color');
      renderCurrentModal();
      return;
    }

    if (
      t.closest('#btn-confirm-gift') &&
      appState.giftDraft &&
      hasActiveMatch() &&
      !appState.isAnimating &&
      !appState.awaitingRemoteAck
    ) {
      if (appState.giftDraft.selectedIds.length < 1) return;
      const draft = appState.giftDraft;
      dispatchLocalAction('choose_gift', {
        targetIndex: draft.targetIndex,
        cardIds: draft.selectedIds.slice(),
        chosenColor: draft.chosenColor,
      });
      return;
    }

    if (
      t.closest('#btn-shield-reflect') &&
      hasActiveMatch() &&
      !appState.isAnimating &&
      !appState.awaitingRemoteAck
    ) {
      dispatchLocalAction('shield_reaction', { useShield: true });
      return;
    }

    if (
      t.closest('#btn-shield-decline') &&
      hasActiveMatch() &&
      !appState.isAnimating &&
      !appState.awaitingRemoteAck
    ) {
      soundEngine.click();
      dispatchLocalAction('shield_reaction', { useShield: false });
      return;
    }

    const guideTabBtn = t.closest('[data-guide-tab]');
    if (guideTabBtn) {
      soundEngine.click();
      appState.guideTab = guideTabBtn.getAttribute('data-guide-tab');
      renderCurrentModal();
      return;
    }

    if (t.closest('#btn-reset-stats')) {
      soundEngine.click();
      resetStats();
      renderCurrentModal();
      return;
    }

    if (t.closest('#btn-next-round')) {
      soundEngine.click();
      startNextRound();
      return;
    }

    if (t.closest('#btn-rematch')) {
      soundEngine.click();
      startNewMatch();
      return;
    }

    if (t.closest('#btn-open-setup-end')) {
      soundEngine.click();
      openSetupModal();
    }
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      if (appState.mp.room && !appState.mp.room.destroyed) {
        appState.mp.room.destroy('O anfitrião fechou a página.');
      }
    });
  }
}

function init() {
  updateMuteButton();
  updateOnlineButton();
  bindEvents();

  const urlCode = getRoomCodeFromUrl();
  if (urlCode) {
    appState.mp.joinCode = urlCode;
    appState.mp.tab = 'join';
    appState.mp.infoText = `Convite detectado para a sala ${urlCode}! Escolha seu apelido e clique em Entrar.`;
    openOnlineModal('join');
  } else {
    openSetupModal();
  }
}

init();
