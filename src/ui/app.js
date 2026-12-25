import {
  chooseColor,
  chooseDrawnDecision,
  chooseGiftPayload,
  chooseShieldReaction,
  chooseTurnAction,
} from '../ai/botAI.js';
import { BotMemory } from '../ai/botMemory.js';
import { soundEngine } from '../audio/soundEngine.js';
import {
  CARD_SHORT_PT,
  COLOR_HEX,
  COLOR_LABELS_PT,
  DEFAULT_CONFIG,
  DEFAULT_ENABLED_SPECIALS,
  DIFFICULTIES,
  GAME_MODES,
} from '../engine/constants.js';
import { GameEngine } from '../engine/gameEngine.js';
import { recordMatch } from '../storage/statsStore.js';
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
  renderSetupModalBody,
  renderShieldReactionBody,
  renderStatsModalBody,
  resetStats,
} from './modals.js';

const BOT_TURN_DELAY_MS = 780;
const BOT_REACTION_DELAY_MS = 650;

const appState = {
  draftConfig: {
    ...DEFAULT_CONFIG,
    enabledSpecials: { ...DEFAULT_ENABLED_SPECIALS },
  },
  engine: null,
  memory: null,
  sessionToken: 0,
  lastActionText: 'Configure a mesa para começar!',
  guideTab: 'new',
  giftDraft: null,
  toastTimer: null,
  botTimer: null,
  lastDiscardCount: 0,
  matchRecorded: false,
  overlayModal: null, // 'setup' | 'guide' | 'stats' | null
};

const els = {
  tableStage: document.getElementById('table-stage'),
  oppTop: document.getElementById('opp-slot-top'),
  oppLeft: document.getElementById('opp-slot-left'),
  oppRight: document.getElementById('opp-slot-right'),
  statusPills: document.getElementById('status-pills'),
  directionRing: document.getElementById('direction-ring'),
  drawBtn: document.getElementById('draw-pile-btn'),
  drawCount: document.getElementById('draw-count'),
  discardWrap: document.getElementById('discard-wrap'),
  actionBanner: document.getElementById('action-banner'),
  playerToolbar: document.getElementById('player-toolbar'),
  handFan: document.getElementById('hand-fan'),
  fxLayer: document.getElementById('fx-toast-layer'),
  subtitle: document.getElementById('brand-subtitle'),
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

function clearTimers() {
  if (appState.botTimer) {
    clearTimeout(appState.botTimer);
    appState.botTimer = null;
  }
}

function showToast(text, variant = '') {
  if (!els.fxLayer) return;
  if (appState.toastTimer) clearTimeout(appState.toastTimer);
  els.fxLayer.innerHTML = `<div class="fx-toast ${variant}">${escapeHtml(text)}</div>`;
  appState.toastTimer = setTimeout(() => {
    els.fxLayer.innerHTML = '';
  }, 1500);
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

  switch (event.type) {
    case 'round_started':
      appState.lastActionText = `Rodada ${event.roundNumber} iniciada! Cor inicial: ${COLOR_LABELS_PT[event.activeColor]}.`;
      appState.lastDiscardCount = 1;
      soundEngine.shuffle();
      break;

    case 'card_played': {
      const desc = describeCard(event.card, appState.engine?.state?.lastSpecialPlayed);
      appState.lastActionText = `${event.playerName} jogou ${desc}.`;
      if (event.card.type !== 'shield' && event.card.type !== 'bomb' && event.card.type !== 'storm' && event.card.type !== 'vortex') {
        soundEngine.playCard();
      }
      break;
    }

    case 'cards_drawn':
      if (event.reason === 'continuous') {
        appState.lastActionText = event.foundPlayable
          ? `${event.playerName} comprou ${event.count} carta(s) até encontrar uma jogável.`
          : `${event.playerName} comprou ${event.count} carta(s) (baralho esgotado).`;
      } else {
        appState.lastActionText = `${event.playerName} comprou ${event.count} carta(s).`;
      }
      soundEngine.drawCard();
      break;

    case 'direction_reversed':
      appState.lastActionText =
        event.direction === 1
          ? 'Sentido da mesa: horário.'
          : 'Sentido da mesa invertido: anti-horário!';
      break;

    case 'color_chosen':
      appState.lastActionText = `${event.playerName} escolheu a cor ${COLOR_LABELS_PT[event.color]}.`;
      break;

    case 'bomb_armed':
      appState.lastActionText = `Bomba Relógio armada em ${COLOR_LABELS_PT[event.color]}! Contador: 3 (desarme com 7/8/9 ou Curinga).`;
      soundEngine.bombTick(3);
      showToast('BOMBA ARMADA! (+6)', 'is-bomb');
      break;

    case 'bomb_tick':
      soundEngine.bombTick(event.count);
      appState.lastActionText = `Tique-taque! Bomba caiu para ${event.count}.`;
      break;

    case 'bomb_defused':
      soundEngine.bombDefuse();
      appState.lastActionText = `${event.playerName} desarmou a Bomba Relógio!`;
      showToast('BOMBA DESARMADA!', 'is-shield');
      break;

    case 'bomb_exploded':
      soundEngine.bombExplode();
      appState.lastActionText = `BUM! A Bomba Relógio explodiu em ${event.victimName}! (+6)`;
      showToast('BUM! +6 CARTAS!', 'is-bomb');
      break;

    case 'shield_reflected':
      soundEngine.shield();
      appState.lastActionText = `${event.byName} ativou o Escudo Refletor e devolveu para ${event.toName}!`;
      showToast('ESCUDO REFLETOR!', 'is-shield');
      break;

    case 'storm_triggered':
      soundEngine.storm();
      appState.lastActionText = `${event.playerName} desencadeou Tormenta ${COLOR_LABELS_PT[event.color]} (-${event.count} carta(s))!`;
      showToast(`TORMENTA (-${event.count})!`, '');
      break;

    case 'vortex_triggered':
      soundEngine.vortex();
      appState.lastActionText = `${event.playerName} ativou o Vórtice! Todas as mãos foram embaralhadas!`;
      showToast('VÓRTICE: CAOS TOTAL!', 'is-shield');
      break;

    case 'gift_sent':
      soundEngine.gift();
      appState.lastActionText = `${event.fromName} enviou ${event.count} carta(s) para ${event.toName}!`;
      break;

    case 'lock_activated':
      soundEngine.lock();
      appState.lastActionText = `${event.playerName} trancou a mesa em ${COLOR_LABELS_PT[event.color]}!`;
      showToast(`COR TRANCADA: ${COLOR_LABELS_PT[event.color].toUpperCase()}`, 'is-shield');
      break;

    case 'lock_expired':
      appState.lastActionText = 'O Cadeado de Cor expirou! Mesa liberada.';
      break;

    case 'mirror_cloned':
      appState.lastActionText = `${event.playerName} clonou ${CARD_SHORT_PT[event.clonedType] || event.clonedType} com o Espelho!`;
      break;

    case 'uno_alert':
      soundEngine.uno();
      showToast(`UNO! (${event.playerName})`, 'is-uno');
      break;

    case 'deck_exhausted':
      appState.lastActionText = 'O baralho acabou completamente — vez passada.';
      break;

    case 'round_ended':
      if (event.winnerIndex === 0) soundEngine.victory();
      else soundEngine.defeat();
      break;

    case 'match_ended':
      if (event.winnerIndex === 0) soundEngine.victory();
      else soundEngine.defeat();
      if (!appState.matchRecorded && appState.engine) {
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
      break;

    default:
      break;
  }
}

function startNewMatch() {
  clearTimers();
  appState.sessionToken += 1;
  appState.matchRecorded = false;
  appState.giftDraft = null;
  appState.overlayModal = null;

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

  appState.lastActionText = `Partida iniciada! Sua vez — cor ativa: ${COLOR_LABELS_PT[appState.engine.state.activeColor]}.`;
  soundEngine.shuffle();
  closeModal();
  renderAll();
  scheduleBotIfNeeded();
}

function startNextRound() {
  if (!appState.engine) return;
  clearTimers();
  appState.sessionToken += 1;
  appState.giftDraft = null;
  appState.overlayModal = null;
  appState.engine.startRound();
  closeModal();
  renderAll();
  scheduleBotIfNeeded();
}

function openSetupModal() {
  appState.overlayModal = 'setup';
  renderCurrentModal();
}

function openGuideModal(tab = null) {
  if (tab) appState.guideTab = tab;
  appState.overlayModal = 'guide';
  renderCurrentModal();
}

function openStatsModal() {
  appState.overlayModal = 'stats';
  renderCurrentModal();
}

function closeOverlayModal() {
  appState.overlayModal = null;
  renderCurrentModal();
  scheduleBotIfNeeded();
}

function closeModal() {
  els.modalBackdrop.classList.add('is-hidden');
  els.modalBody.innerHTML = '';
  els.modalFooter.innerHTML = '';
}

function showModal({ title, body, footer, sizeClass = '', closable = true }) {
  els.modalCard.className = `modal-card ${sizeClass}`.trim();
  els.modalTitle.textContent = title;
  els.modalBody.innerHTML = body;
  els.modalFooter.innerHTML = footer || '';
  els.modalClose.style.display = closable ? 'grid' : 'none';
  els.modalBackdrop.classList.remove('is-hidden');
}

function renderOpponentHTML(player, isActive) {
  const diffLabel = player.difficulty ? DIFFICULTIES[player.difficulty]?.short || '' : '';
  const visibleBacks = Math.min(player.handCount, 6);
  const backs = Array.from({ length: visibleBacks }, () => '<div class="opp-back-mini"></div>').join('');
  const targetScore = appState.engine?.getPublicView(0)?.targetScore;

  return `
    <div class="opponent-pod ${isActive ? 'is-active' : ''}" id="opp-pod-${player.index}">
      <div class="opp-header">
        <div class="opp-avatar">R${player.index}</div>
        <div class="opp-meta">
          <div class="opp-name">
            ${escapeHtml(player.name)}
            ${player.handCount === 1 ? '<span class="uno-tag">UNO!</span>' : ''}
          </div>
          <div class="opp-sub">
            ${escapeHtml(diffLabel)}${targetScore ? ` • ${player.score} pts` : ''}
          </div>
        </div>
      </div>
      <div class="opp-fan">
        ${backs}
        <span class="opp-count-badge">${player.handCount}</span>
      </div>
    </div>
  `;
}

function renderAll() {
  if (!appState.engine) return;
  const view = appState.engine.getPublicView(0);
  const totalPlayers = view.players.length;

  els.tableStage.className = `table-stage ${
    totalPlayers === 2 ? 'mode-1v1' : totalPlayers === 3 ? 'mode-3p' : 'mode-4p'
  }`;

  const diffShort = DIFFICULTIES[view.config.difficulty]?.short || '';
  const modeLabel = GAME_MODES[view.config.mode]?.label || '';
  const specialCount = countEnabledSpecials(view.config);
  els.subtitle.textContent = `${totalPlayers === 2 ? '1v1' : `${totalPlayers} jog.`} • ${diffShort} • ${modeLabel} • ${
    specialCount === 0 ? 'Clássico Puro' : `${specialCount} especiais`
  }`;

  // Opponents placement
  els.oppTop.innerHTML = '';
  els.oppLeft.innerHTML = '';
  els.oppRight.innerHTML = '';

  const bots = view.players.filter((p) => !p.isHuman);
  if (bots.length === 1) {
    els.oppTop.innerHTML = renderOpponentHTML(bots[0], view.currentPlayerIndex === bots[0].index);
  } else if (bots.length === 2) {
    els.oppLeft.innerHTML = renderOpponentHTML(bots[0], view.currentPlayerIndex === bots[0].index);
    els.oppRight.innerHTML = renderOpponentHTML(bots[1], view.currentPlayerIndex === bots[1].index);
  } else if (bots.length === 3) {
    els.oppLeft.innerHTML = renderOpponentHTML(bots[0], view.currentPlayerIndex === bots[0].index);
    els.oppTop.innerHTML = renderOpponentHTML(bots[1], view.currentPlayerIndex === bots[1].index);
    els.oppRight.innerHTML = renderOpponentHTML(bots[2], view.currentPlayerIndex === bots[2].index);
  }

  // Center Status Pills
  const pills = [];
  pills.push(`
    <div class="status-chip color-chip" id="hud-active-color">
      <span class="color-dot" style="background:${COLOR_HEX[view.activeColor] || '#fff'}"></span>
      <span>Cor: ${COLOR_LABELS_PT[view.activeColor] || view.activeColor}</span>
    </div>
  `);

  if (view.pendingDraw > 0) {
    pills.push(
      `<div class="status-chip penalty-chip" id="hud-penalty">⚠ Compra acumulada: +${view.pendingDraw}</div>`
    );
  }

  if (view.bomb && view.bomb.active) {
    pills.push(
      `<div class="status-chip bomb-chip ${view.bomb.count <= 1 ? 'is-critical' : ''}" id="hud-bomb">
        Bomba +6: <strong>${view.bomb.count}</strong> • Desarme: 7/8/9 ${COLOR_LABELS_PT[view.activeColor]} ou Curinga
      </div>`
    );
  }

  if (view.colorLock && view.colorLock.turnsRemaining > 0) {
    pills.push(
      `<div class="status-chip lock-chip" id="hud-lock">
        Trancado: ${COLOR_LABELS_PT[view.colorLock.color]} (${view.colorLock.turnsRemaining} turno(s))
      </div>`
    );
  }

  if (view.config.enabledSpecials.mirror) {
    const mirrorLabel = view.lastSpecialPlayed
      ? CARD_SHORT_PT[view.lastSpecialPlayed] || view.lastSpecialPlayed
      : 'Curinga';
    pills.push(
      `<div class="status-chip mirror-chip" id="hud-mirror">Espelho → ${escapeHtml(mirrorLabel)}</div>`
    );
  }

  els.statusPills.innerHTML = pills.join('');

  // Direction Ring
  els.directionRing.classList.toggle('ccw', view.direction === -1);
  const arrowChar = view.direction === 1 ? '↻' : '↺';
  els.directionRing.innerHTML = `<span class="dir-arrow">${arrowChar}</span><span class="dir-arrow">${arrowChar}</span>`;

  // Draw & Discard piles
  els.drawCount.textContent = `Monte (${view.drawPileCount})`;
  const canDrawNow = view.currentPlayerIndex === 0 && view.phase === 'AWAITING_TURN' && !appState.overlayModal;
  const hasPlayable =
    view.phase === 'AWAITING_TURN' &&
    view.myHand.some((c) => appState.engine.canPlayerPlayCard(0, c.id));

  els.drawBtn.disabled = !canDrawNow;
  els.drawBtn.classList.toggle('is-pulsing', canDrawNow && (!hasPlayable || view.pendingDraw > 0));
  els.drawBtn.innerHTML = `<div class="stack-depth">${renderCardBackHTML()}</div>`;

  const discardChanged = view.discardPileCount !== appState.lastDiscardCount;
  appState.lastDiscardCount = view.discardPileCount;
  els.discardWrap.innerHTML = view.topCard
    ? renderCardHTML(view.topCard, { lastSpecialPlayed: view.lastSpecialPlayed })
    : '';
  if (discardChanged) {
    els.discardWrap.classList.remove('pop-in');
    void els.discardWrap.offsetWidth;
    els.discardWrap.classList.add('pop-in');
  }

  els.actionBanner.textContent = appState.lastActionText;

  // Player Toolbar
  const isHumanTurn = view.currentPlayerIndex === 0;
  const toolbarParts = [];
  const scoreTag = view.targetScore ? ` • ${view.players[0].score} pts` : '';

  if (isHumanTurn && view.phase === 'AWAITING_TURN') {
    toolbarParts.push(
      `<div class="turn-badge is-your-turn" id="hud-turn-badge">Sua vez (${view.myHand.length} cartas${scoreTag})</div>`
    );
    if (view.pendingDraw > 0) {
      toolbarParts.push(
        `<button type="button" class="btn-action primary" id="btn-accept-draw">Comprar +${view.pendingDraw} cartas</button>`
      );
    } else if (!hasPlayable) {
      toolbarParts.push(
        `<button type="button" class="btn-action gold" id="btn-draw-continuous">Comprar até jogar</button>`
      );
    }
  } else if (isHumanTurn && view.phase === 'AWAITING_DRAWN_DECISION') {
    toolbarParts.push(
      `<div class="turn-badge is-your-turn" id="hud-turn-badge">Carta jogável comprada!</div>`
    );
    toolbarParts.push(
      `<button type="button" class="btn-action gold" id="btn-play-drawn">Jogar agora</button>`
    );
    toolbarParts.push(
      `<button type="button" class="btn-action secondary" id="btn-pass-drawn">Guardar e passar</button>`
    );
  } else {
    const activeName = view.players[view.currentPlayerIndex]?.name || '';
    toolbarParts.push(
      `<div class="turn-badge" id="hud-turn-badge">Vez de ${escapeHtml(activeName)} (${view.myHand.length} cartas${scoreTag})</div>`
    );
  }

  els.playerToolbar.innerHTML = toolbarParts.join('');

  // Player Hand Fan
  const densityClass =
    view.myHand.length >= 16
      ? 'is-very-dense'
      : view.myHand.length >= 10
        ? 'is-dense'
        : '';
  els.handFan.className = `hand-fan ${densityClass}`.trim();

  els.handFan.innerHTML = view.myHand
    .map((card) => {
      const playable =
        !appState.overlayModal && appState.engine.canPlayerPlayCard(0, card.id);
      const isDrawnHighlight =
        view.phase === 'AWAITING_DRAWN_DECISION' &&
        card.id === view.drawnPlayableCardId;
      const cls = isDrawnHighlight
        ? 'is-playable is-drawn-highlight'
        : playable
          ? 'is-playable'
          : 'is-dimmed';
      return `
        <button type="button" class="hand-card-btn ${cls}" data-play-card="${card.id}" ${
          playable ? '' : 'aria-disabled="true"'
        }>
          ${renderCardHTML(card, { lastSpecialPlayed: view.lastSpecialPlayed })}
        </button>`;
    })
    .join('');

  renderCurrentModal();
}

function renderCurrentModal() {
  if (appState.overlayModal === 'setup') {
    showModal({
      title: 'UNO Caos — Configurar Partida',
      body: renderSetupModalBody(appState.draftConfig),
      footer: `
        ${
          appState.engine
            ? `<button type="button" class="btn-action secondary" id="btn-cancel-setup">Voltar ao jogo</button>`
            : ''
        }
        <button type="button" class="btn-action gold" id="btn-start-match">Iniciar Partida</button>
      `,
      sizeClass: '',
      closable: Boolean(appState.engine),
    });
    return;
  }

  if (appState.overlayModal === 'guide') {
    showModal({
      title: 'Guia Interativo das Cartas',
      body: renderGuideModalBody(
        appState.guideTab,
        appState.engine?.state?.lastSpecialPlayed || null
      ),
      footer: `<button type="button" class="btn-action gold" id="btn-close-overlay">Fechar Guia</button>`,
      sizeClass: 'is-wide',
      closable: true,
    });
    return;
  }

  if (appState.overlayModal === 'stats') {
    showModal({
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

  if (!appState.engine) {
    closeModal();
    return;
  }

  const view = appState.engine.getPublicView(0);

  if (view.phase === 'AWAITING_COLOR' && view.pendingAction?.actorIndex === 0) {
    showModal({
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
    view.pendingAction?.actorIndex === 0
  ) {
    if (!appState.giftDraft) {
      const firstOpp = view.players.find((p) => p.index !== 0);
      appState.giftDraft = {
        targetIndex: firstOpp ? firstOpp.index : 1,
        selectedIds: [],
        chosenColor: view.activeColor || 'red',
      };
    }
    const valid = appState.giftDraft.selectedIds.length >= 1;
    showModal({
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
    view.pendingAttack?.targetIndex === 0
  ) {
    showModal({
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
    showModal({
      title: `Fim da Rodada ${view.lastRoundSummary.roundNumber}`,
      body: renderEndModalBody(view.lastRoundSummary),
      footer: `
        <button type="button" class="btn-action secondary" id="btn-open-setup-end">Configurar Mesa</button>
        <button type="button" class="btn-action gold" id="btn-next-round">Próxima Rodada</button>
      `,
      sizeClass: 'is-narrow',
      closable: false,
    });
    return;
  }

  if (view.phase === 'MATCH_OVER' && view.lastRoundSummary) {
    showModal({
      title: view.lastRoundSummary.winnerIndex === 0 ? 'Fim de Jogo — Vitória!' : 'Fim de Jogo',
      body: renderEndModalBody(view.lastRoundSummary),
      footer: `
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

function scheduleBotIfNeeded() {
  clearTimers();
  if (!appState.engine || appState.overlayModal) return;

  const view = appState.engine.getPublicView(0);
  const { phase, currentPlayerIndex, pendingAction, pendingAttack } = view;

  let actor = null;
  let delay = BOT_TURN_DELAY_MS;

  if (phase === 'AWAITING_SHIELD_REACTION' && pendingAttack && pendingAttack.targetIndex !== 0) {
    actor = pendingAttack.targetIndex;
    delay = BOT_REACTION_DELAY_MS;
  } else if (phase === 'AWAITING_COLOR' && pendingAction && pendingAction.actorIndex !== 0) {
    actor = pendingAction.actorIndex;
    delay = 520;
  } else if (phase === 'AWAITING_GIFT_SELECTION' && pendingAction && pendingAction.actorIndex !== 0) {
    actor = pendingAction.actorIndex;
    delay = 650;
  } else if (
    (phase === 'AWAITING_TURN' || phase === 'AWAITING_DRAWN_DECISION') &&
    currentPlayerIndex !== 0
  ) {
    actor = currentPlayerIndex;
  }

  if (actor === null) return;

  const token = appState.sessionToken;
  appState.botTimer = setTimeout(() => {
    if (token !== appState.sessionToken || !appState.engine || appState.overlayModal) {
      return;
    }
    executeBotStep(actor);
  }, delay);
}

function executeBotStep(botIndex) {
  const engine = appState.engine;
  const botView = engine.getPublicView(botIndex);
  const diff = engine.players[botIndex].difficulty || engine.config.difficulty;

  if (botView.phase === 'AWAITING_SHIELD_REACTION' && botView.pendingAttack?.targetIndex === botIndex) {
    const useShield = chooseShieldReaction(
      botView,
      botView.myHand,
      botView.pendingAttack,
      appState.memory,
      diff
    );
    engine.respondToShield(botIndex, useShield);
  } else if (botView.phase === 'AWAITING_COLOR' && botView.pendingAction?.actorIndex === botIndex) {
    const color = chooseColor(
      botView,
      botView.myHand,
      appState.memory,
      diff,
      botView.pendingAction.reason
    );
    engine.chooseColor(botIndex, color);
  } else if (botView.phase === 'AWAITING_GIFT_SELECTION' && botView.pendingAction?.actorIndex === botIndex) {
    const payload = chooseGiftPayload(
      botView,
      botView.myHand,
      appState.memory,
      diff
    );
    engine.submitGift(
      botIndex,
      payload.targetIndex,
      payload.cardIds,
      payload.chosenColor
    );
  } else if (botView.phase === 'AWAITING_DRAWN_DECISION' && botView.currentPlayerIndex === botIndex) {
    const drawn = botView.myHand.find((c) => c.id === botView.drawnPlayableCardId);
    const decision = chooseDrawnDecision(
      botView,
      botView.myHand,
      drawn,
      appState.memory,
      diff
    );
    if (decision === 'play' && drawn) {
      engine.playCard(botIndex, drawn.id);
    } else {
      engine.passAfterDraw(botIndex);
    }
  } else if (botView.phase === 'AWAITING_TURN' && botView.currentPlayerIndex === botIndex) {
    const choice = chooseTurnAction(
      botView,
      botView.myHand,
      appState.memory,
      diff
    );
    if (choice.action === 'play') {
      engine.playCard(botIndex, choice.cardId);
    } else if (choice.action === 'accept_draw') {
      engine.acceptPendingDraw(botIndex);
    } else {
      engine.drawContinuous(botIndex);
    }
  }

  renderAll();
  scheduleBotIfNeeded();
}

function bindEvents() {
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
    if (!appState.engine || appState.overlayModal) return;
    appState.engine.drawContinuous(0);
    renderAll();
    scheduleBotIfNeeded();
  });

  els.handFan.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-play-card]');
    if (!btn || !appState.engine || appState.overlayModal) return;
    const cardId = btn.getAttribute('data-play-card');
    if (!appState.engine.canPlayerPlayCard(0, cardId)) return;
    const res = appState.engine.playCard(0, cardId);
    if (res.ok) {
      renderAll();
      scheduleBotIfNeeded();
    }
  });

  els.playerToolbar.addEventListener('click', (e) => {
    if (!appState.engine || appState.overlayModal) return;
    if (e.target.closest('#btn-accept-draw')) {
      appState.engine.acceptPendingDraw(0);
      renderAll();
      scheduleBotIfNeeded();
    } else if (e.target.closest('#btn-draw-continuous')) {
      appState.engine.drawContinuous(0);
      renderAll();
      scheduleBotIfNeeded();
    } else if (e.target.closest('#btn-play-drawn')) {
      const drawnId = appState.engine.state.drawnPlayableCardId;
      if (drawnId) appState.engine.playCard(0, drawnId);
      renderAll();
      scheduleBotIfNeeded();
    } else if (e.target.closest('#btn-pass-drawn')) {
      appState.engine.passAfterDraw(0);
      renderAll();
      scheduleBotIfNeeded();
    }
  });

  els.modalBackdrop.addEventListener('click', (e) => {
    const t = e.target;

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
    if (colorBtn && appState.engine) {
      soundEngine.click();
      const color = colorBtn.getAttribute('data-pick-color');
      appState.engine.chooseColor(0, color);
      renderAll();
      scheduleBotIfNeeded();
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
    if (giftCardBtn && appState.giftDraft && appState.engine) {
      soundEngine.click();
      const cid = giftCardBtn.getAttribute('data-gift-card');
      const idx = appState.giftDraft.selectedIds.indexOf(cid);
      if (idx !== -1) {
        appState.giftDraft.selectedIds.splice(idx, 1);
      } else {
        const maxSelect = Math.min(2, appState.engine.players[0].hand.length);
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

    if (t.closest('#btn-confirm-gift') && appState.giftDraft && appState.engine) {
      if (appState.giftDraft.selectedIds.length < 1) return;
      const draft = appState.giftDraft;
      appState.giftDraft = null;
      appState.engine.submitGift(
        0,
        draft.targetIndex,
        draft.selectedIds,
        draft.chosenColor
      );
      renderAll();
      scheduleBotIfNeeded();
      return;
    }

    if (t.closest('#btn-shield-reflect') && appState.engine) {
      appState.engine.respondToShield(0, true);
      renderAll();
      scheduleBotIfNeeded();
      return;
    }

    if (t.closest('#btn-shield-decline') && appState.engine) {
      soundEngine.click();
      appState.engine.respondToShield(0, false);
      renderAll();
      scheduleBotIfNeeded();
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
}

function init() {
  updateMuteButton();
  bindEvents();
  openSetupModal();
}

init();
