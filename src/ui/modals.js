import {
  CARD_GUIDE_META,
  CLASSIC_ENABLED_SPECIALS,
  COLORS,
  COLOR_HEX,
  COLOR_LABELS_PT,
  DEFAULT_ENABLED_SPECIALS,
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  GAME_MODES,
  SPECIAL_TYPES,
} from '../engine/constants.js';
import { getOverallStats, loadStats, resetStats } from '../storage/statsStore.js';
import { escapeHtml, renderCardHTML } from './cardRenderer.js';

export function renderSetupModalBody(draftConfig) {
  const newCardsMeta = CARD_GUIDE_META.filter((m) => m.category === 'new');
  const combosOn = draftConfig.combos !== false;

  return `
    <div class="setup-hero">
      <div>
        <h3 style="margin:0;font-family:var(--font-display);font-size:1.2rem;line-height:1.25;">Monte sua mesa e escolha o nível dos robôs</h3>
        <p>Compra contínua • Combo de cartas iguais • IA 100% justa • 7 cartas inéditas configuráveis.</p>
      </div>
      <div class="setup-hero-cards">
        ${renderCardHTML({ color: 'wild', type: 'shield', value: null, isWild: true }, { size: 'sm' })}
        ${renderCardHTML({ color: 'red', type: 'bomb', value: null, isWild: false }, { size: 'sm' })}
      </div>
    </div>

    <div class="field-group">
      <div class="field-label"><span>Adversários (Robôs)</span></div>
      <div class="seg-row seg-row-bots">
        ${[1, 2, 3]
          .map(
            (n) => `
          <button type="button" class="seg-btn ${draftConfig.botCount === n ? 'is-selected' : ''}" data-set-bots="${n}" id="setup-bots-${n}">
            <strong>${n === 1 ? '1v1' : `${n + 1} Jogadores`}</strong>
            <span>${n === 1 ? '1 robô (duelo)' : `${n} robôs`}</span>
          </button>`
          )
          .join('')}
      </div>
    </div>

    <div class="field-group">
      <div class="field-label"><span>Dificuldade da IA</span></div>
      <div class="seg-row seg-row-diff">
        ${DIFFICULTY_ORDER.map((id) => {
          const d = DIFFICULTIES[id];
          return `
            <button type="button" class="seg-btn ${draftConfig.difficulty === id ? 'is-selected' : ''}" data-set-diff="${id}" id="setup-diff-${id}">
              <strong>${escapeHtml(d.short)}</strong>
              <span>${escapeHtml(d.desc)}</span>
            </button>`;
        }).join('')}
      </div>
    </div>

    <div class="field-group">
      <div class="field-label"><span>Modo de Jogo</span></div>
      <div class="seg-row seg-row-mode">
        ${Object.values(GAME_MODES)
          .map(
            (m) => `
          <button type="button" class="seg-btn ${draftConfig.mode === m.id ? 'is-selected' : ''}" data-set-mode="${m.id}" id="setup-mode-${m.id}">
            <strong>${escapeHtml(m.label)}</strong>
            <span>${m.targetScore ? `Meta: ${m.targetScore} pts` : 'Vence quem zerar a mão'}</span>
          </button>`
          )
          .join('')}
      </div>
    </div>

    <div class="field-group">
      <div class="field-label">
        <span>Arsenal Especial & Regras</span>
        <span class="preset-row">
          <button type="button" class="mini-btn" id="preset-chaos-btn">Caos Completo</button>
          <button type="button" class="mini-btn" id="preset-classic-btn">Uno Clássico Puro</button>
        </span>
      </div>

      <button type="button" class="toggle-chip ${combosOn ? 'is-on' : ''}" id="toggle-combos">
        <span class="toggle-box">${combosOn ? '✓' : ''}</span>
        <span class="toggle-info">
          <strong>Combo de Cartas (mesmo número ou ação)</strong>
          <small>Jogue 2 ou mais cartas iguais juntas no mesmo turno (ex.: dois 7, dois +2, duas Tormentas). A última define a cor.</small>
        </span>
      </button>

      <button type="button" class="toggle-chip ${draftConfig.stacking ? 'is-on' : ''}" id="toggle-stacking">
        <span class="toggle-box">${draftConfig.stacking ? '✓' : ''}</span>
        <span class="toggle-info">
          <strong>Empilhamento (+2 sobre +2 / +4 sobre +2 ou +4)</strong>
          <small>Acumula a compra para o próximo jogador até alguém aceitar ou refletir.</small>
        </span>
      </button>

      <div class="specials-grid">
        ${newCardsMeta
          .map((meta) => {
            const on = Boolean(draftConfig.enabledSpecials[meta.type]);
            return `
              <button type="button" class="toggle-chip ${on ? 'is-on' : ''}" data-toggle-special="${meta.type}" id="toggle-special-${meta.type}">
                <span class="toggle-box">${on ? '✓' : ''}</span>
                <span class="toggle-info">
                  <strong>${escapeHtml(meta.title)}</strong>
                  <small>${escapeHtml(meta.copies)} • ${meta.points} pts</small>
                </span>
              </button>`;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function applyPreset(draftConfig, preset) {
  if (preset === 'chaos') {
    draftConfig.enabledSpecials = { ...DEFAULT_ENABLED_SPECIALS };
    draftConfig.stacking = true;
    draftConfig.combos = true;
  } else if (preset === 'classic') {
    draftConfig.enabledSpecials = { ...CLASSIC_ENABLED_SPECIALS };
  }
}

export function countEnabledSpecials(draftConfig) {
  return SPECIAL_TYPES.filter((t) => Boolean(draftConfig.enabledSpecials[t])).length;
}

export function renderColorPickerBody(reason = 'wild') {
  const headingMap = {
    lock: 'Escolha a cor para TRANCAR a mesa por 2 rodadas completas:',
    vortex: 'Vórtice redistribuiu as mãos! Escolha a nova cor ativa:',
    bomb_mirror: 'Espelho copiou a Bomba! Escolha a cor da nova Bomba (+6):',
    storm_mirror: 'Espelho copiou a Tormenta! Escolha a cor para descartar da sua mão:',
    wild4: 'Escolha a nova cor para o +4:',
    wild: 'Escolha a próxima cor da mesa:',
  };
  const label = headingMap[reason] || headingMap.wild;
  return `
    <p style="margin:0;color:var(--text-muted);font-size:0.9rem;text-align:center;">${escapeHtml(label)}</p>
    <div class="color-quad-grid">
      ${COLORS.map(
        (c) => `
        <button type="button" class="color-quad q-${c}" data-pick-color="${c}" id="pick-color-${c}">
          ${COLOR_LABELS_PT[c]}
        </button>`
      ).join('')}
    </div>
  `;
}

export function renderShieldReactionBody(attack, players, humanHand) {
  const attackerName = players[attack.fromIndex]?.name || 'Adversário';
  let desc = '';
  if (attack.kind === 'draw') {
    desc = `${attackerName} jogou/devolveu um ataque acumulado de <strong>+${attack.amount} cartas</strong> contra você!`;
  } else if (attack.kind === 'bomb') {
    desc = `A <strong>Bomba Relógio (+6)</strong> explodiu na sua vez! Você pode refletir as 6 cartas para ${attackerName}!`;
  } else if (attack.kind === 'gift') {
    desc = `${attackerName} está tentando despejar <strong>${attack.giftCount} carta(s)</strong> na sua mão com Presente de Grego!`;
  } else if (attack.kind === 'gift_ricochet') {
    desc = `${attackerName} refletiu o Presente de Grego e te mandou um ricochete de <strong>+2 cartas</strong>!`;
  }

  const shieldCount = humanHand.filter((c) => c.type === 'shield').length;

  return `
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;justify-content:center;">
      ${renderCardHTML({ color: 'wild', type: 'shield', value: null, isWild: true }, { size: 'md' })}
      <div style="flex:1;min-width:200px;">
        <p style="margin:0 0 8px;font-size:0.95rem;line-height:1.45;">${desc}</p>
        <p style="margin:0;font-size:0.8rem;color:var(--uno-yellow);font-weight:700;">
          Você tem ${shieldCount} Escudo(s) Refletor(es) na mão.
          ${attack.kind === 'gift' ? ' Ao refletir, as cartas voltam para o atacante + ricochete de +2!' : ''}
        </p>
      </div>
    </div>
  `;
}

export function renderGiftModalBody(view, giftState) {
  const opponents = view.players.filter((p) => p.index !== 0);
  const maxSelect = Math.min(2, view.myHand.length);
  const isLocked = Boolean(view.colorLock && view.colorLock.turnsRemaining > 0);

  return `
    <p style="margin:0;font-size:0.88rem;color:var(--text-muted);">
      Escolha <strong>1 ou ${maxSelect} carta(s)</strong> da sua mão para despejar na mão de um adversário.
    </p>

    ${
      opponents.length > 1
        ? `
      <div class="field-group">
        <div class="field-label"><span>Alvo do Presente</span></div>
        <div class="seg-row">
          ${opponents
            .map(
              (opp) => `
            <button type="button" class="seg-btn ${giftState.targetIndex === opp.index ? 'is-selected' : ''}" data-gift-target="${opp.index}" id="gift-target-${opp.index}">
              <strong>${escapeHtml(opp.name)}</strong>
              <span>${opp.handCount} carta(s) na mão</span>
            </button>`
            )
            .join('')}
        </div>
      </div>`
        : `<div style="font-size:0.85rem;font-weight:700;color:var(--uno-yellow);">Alvo: ${escapeHtml(opponents[0].name)} (${opponents[0].handCount} cartas)</div>`
    }

    <div class="field-group">
      <div class="field-label">
        <span>Selecione as cartas (${giftState.selectedIds.length}/${maxSelect})</span>
      </div>
      <div class="gift-hand-grid">
        ${view.myHand
          .map((card) => {
            const isSel = giftState.selectedIds.includes(card.id);
            return `
              <button type="button" class="gift-card-btn ${isSel ? 'is-selected' : ''}" data-gift-card="${card.id}">
                ${renderCardHTML(card, { size: 'sm', lastSpecialPlayed: view.lastSpecialPlayed })}
              </button>`;
          })
          .join('')}
      </div>
    </div>

    ${
      !isLocked
        ? `
      <div class="field-group">
        <div class="field-label"><span>Nova cor da mesa</span></div>
        <div class="inline-color-row">
          ${COLORS.map(
            (c) => `
            <button type="button" class="color-pill-btn ${giftState.chosenColor === c ? 'is-selected' : ''}" data-gift-color="${c}">
              <span class="swatch" style="background:${COLOR_HEX[c]}"></span>
              ${COLOR_LABELS_PT[c]}
            </button>`
          ).join('')}
        </div>
      </div>`
        : `<p style="margin:0;font-size:0.8rem;color:var(--uno-yellow);">🔒 Mesa trancada em ${COLOR_LABELS_PT[view.colorLock.color]} — a cor será mantida.</p>`
    }
  `;
}

export function renderGuideModalBody(activeTab = 'new', lastSpecialPlayed = null) {
  const tabs = `
    <div class="tabs-bar">
      <button type="button" class="tab-btn ${activeTab === 'new' ? 'is-active' : ''}" data-guide-tab="new" id="guide-tab-new">7 Inéditas</button>
      <button type="button" class="tab-btn ${activeTab === 'classic' ? 'is-active' : ''}" data-guide-tab="classic" id="guide-tab-classic">Clássicas</button>
      <button type="button" class="tab-btn ${activeTab === 'rules' ? 'is-active' : ''}" data-guide-tab="rules" id="guide-tab-rules">Regras</button>
    </div>
  `;

  if (activeTab === 'new' || activeTab === 'classic') {
    const items = CARD_GUIDE_META.filter((m) => m.category === activeTab);
    return `
      ${tabs}
      <div class="guide-list">
        ${items
          .map((meta) => {
            const sampleCard = {
              color: meta.sampleColor,
              type: meta.type,
              value: null,
              isWild: meta.sampleColor === 'wild',
            };
            return `
              <div class="guide-item">
                ${renderCardHTML(sampleCard, { size: 'sm', lastSpecialPlayed })}
                <div class="guide-item-copy">
                  <h4>${escapeHtml(meta.title)}</h4>
                  <div class="guide-meta">${escapeHtml(meta.subtitle)} • ${escapeHtml(meta.copies)} • ${meta.points} pts</div>
                  <p>${escapeHtml(meta.detail)}</p>
                </div>
              </div>`;
          })
          .join('')}
      </div>
    `;
  }

  return `
    ${tabs}
    <div class="rules-prose">
      <div><strong>Combo de Cartas:</strong> quando ligado, você pode jogar <strong>2 ou mais cartas iguais juntas</strong> no mesmo turno — mesmo número (ex.: <code>7 Vermelho + 7 Azul</code>) ou mesma ação (<code>+2</code>, <code>Pular</code>, <code>Inverter</code>, <code>Tormenta</code>, <code>Bomba</code>, <code>+4</code>). Toque na primeira carta jogável e depois nas parceiras destacadas (a ordem <code>1, 2, 3</code> define qual cor fica por cima!).</div>
      <div><strong>Compra Contínua:</strong> se você não tiver jogada válida (ou clicar no monte), puxa cartas em sequência até sair uma carta jogável. Ela fica destacada para você decidir jogar na hora (ou combar!) ou guardar e passar a vez.</div>
      <div><strong>Empilhamento:</strong> quando ligado, <code>+2</code> empilha sobre <code>+2</code>, e <code>+4</code> empilha sobre <code>+2</code> ou <code>+4</code> (inclusive em combo!). Quem não empilhar nem refletir com Escudo compra o total acumulado.</div>
      <div><strong>Desarme da Bomba Relógio (+6):</strong> apenas cartas <strong>7, 8 ou 9 da cor ativa</strong> ou <strong>qualquer Curinga</strong> desarmam. Outra Bomba reinicia o contador para 3. Se zerar, explode +6 (refletível com Escudo).</div>
      <div><strong>Cadeado de Cor vs. Curingas:</strong> durante as 2 rodadas de tranca, cartas coloridas de outras cores ficam bloqueadas. Curingas continuam jogáveis, mas mantêm a cor trancada. Apenas outro Cadeado troca a cor.</div>
      <div><strong>IA 100% Justa:</strong> nenhum robô acessa sua mão. O nível <em>Impossível / Mestre</em> usa memória pública para contar cartas descartadas, rastrear cores que você comprou e calcular o risco da Bomba.</div>
      <div class="table-scroll">
        <table class="rules-table">
          <thead><tr><th>Tipo de Carta</th><th>Pontos (Torneio)</th></tr></thead>
          <tbody>
            <tr><td>Números 0 a 9</td><td>Valor da carta (0–9 pts)</td></tr>
            <tr><td>Pular, Inverter, +2</td><td>20 pts</td></tr>
            <tr><td>Escudo Refletor, Bomba Relógio, Tormenta de Cor</td><td>40 pts</td></tr>
            <tr><td>Curinga, +4</td><td>50 pts</td></tr>
            <tr><td>Vórtice, Presente de Grego, Cadeado de Cor, Espelho</td><td>60 pts</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function renderStatsModalBody() {
  const stats = loadStats();
  const overall = getOverallStats(stats);

  return `
    <div class="kpi-grid">
      <div class="kpi-box"><strong>${overall.played}</strong><span>Partidas</span></div>
      <div class="kpi-box"><strong>${overall.wins}</strong><span>Vitórias</span></div>
      <div class="kpi-box"><strong>${overall.winRate}%</strong><span>Taxa de Vitória</span></div>
      <div class="kpi-box"><strong>${overall.bestStreak}</strong><span>Melhor Sequência</span></div>
      <div class="kpi-box"><strong>${overall.tournamentWins}</strong><span>Torneios Vencidos</span></div>
    </div>

    <div class="field-group">
      <div class="field-label"><span>Desempenho por Dificuldade</span></div>
      <div class="table-scroll">
        <table class="rules-table">
          <thead>
            <tr><th>Nível</th><th>Jogos</th><th>Vitórias</th><th>Derrotas</th><th>Aproveit.</th><th>Sequência</th></tr>
          </thead>
          <tbody>
            ${DIFFICULTY_ORDER.map((id) => {
              const b = stats.byDifficulty[id];
              const rate = b.played > 0 ? Math.round((b.wins / b.played) * 100) : 0;
              return `
                <tr>
                  <td><strong>${escapeHtml(DIFFICULTIES[id].short)}</strong></td>
                  <td>${b.played}</td>
                  <td class="badge-win">${b.wins}</td>
                  <td class="badge-loss">${b.losses}</td>
                  <td>${rate}%</td>
                  <td>${b.currentStreak} (máx. ${b.bestStreak})</td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="field-group">
      <div class="field-label"><span>Últimas Partidas</span></div>
      ${
        stats.recentMatches.length === 0
          ? `<p style="margin:0;font-size:0.86rem;color:var(--text-muted);line-height:1.45;">Nenhuma partida concluída ainda. Jogue sua primeira rodada!</p>`
          : `<div class="table-scroll">
              <table class="rules-table">
                <thead><tr><th>Resultado</th><th>Nível</th><th>Mesa</th><th>Modo</th><th>Placar</th></tr></thead>
                <tbody>
                  ${stats.recentMatches
                    .map(
                      (m) => `
                    <tr>
                      <td class="${m.won ? 'badge-win' : 'badge-loss'}">${m.won ? 'Vitória' : 'Derrota'}</td>
                      <td>${escapeHtml(DIFFICULTIES[m.difficulty]?.short || m.difficulty)}</td>
                      <td>${m.botCount === 1 ? '1v1' : `${m.botCount + 1} jog.`}</td>
                      <td>${escapeHtml(GAME_MODES[m.mode]?.label || m.mode)}</td>
                      <td>${m.playerScore} pts (${escapeHtml(m.winnerName)})</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </div>
  `;
}

export function renderEndModalBody(summary) {
  const isHumanWin = summary.winnerIndex === 0;
  const target = summary.targetScore;
  const headline = summary.isMatchOver
    ? isHumanWin
      ? 'Vitória!'
      : `${summary.winnerName} venceu a partida`
    : `${summary.winnerName} venceu a Rodada ${summary.roundNumber}!`;

  return `
    <div style="text-align:center;">
      <div style="font-family:var(--font-display);font-size:1.65rem;font-weight:900;color:${isHumanWin ? '#ffe066' : '#ff8e8a'};line-height:1.2;">
        ${escapeHtml(headline)}
      </div>
      <p style="margin:6px 0 0;font-size:0.88rem;color:var(--text-muted);line-height:1.45;">
        ${summary.roundPoints > 0 ? `+${summary.roundPoints} pontos somados das mãos adversárias.` : 'Mãos adversárias zeradas.'}
      </p>
    </div>

    ${
      target
        ? `
      <div class="field-group">
        <div class="field-label"><span>Placar do Torneio (Meta: ${target} pts)</span></div>
        ${summary.standings
          .map((p) => {
            const pct = Math.min(100, Math.round((p.score / target) * 100));
            return `
              <div>
                <div style="display:flex;justify-content:space-between;gap:8px;font-size:0.86rem;font-weight:700;">
                  <span>${escapeHtml(p.name)}</span>
                  <span style="color:var(--uno-yellow);white-space:nowrap;">${p.score} / ${target} pts</span>
                </div>
                <div class="score-bar-track"><div class="score-bar-fill" style="width:${pct}%"></div></div>
              </div>`;
          })
          .join('')}
      </div>`
        : ''
    }

    <div class="field-group">
      <div class="field-label"><span>Cartas Restantes na Rodada</span></div>
      <div class="table-scroll">
        <table class="rules-table">
          <thead><tr><th>Jogador</th><th>Restantes</th><th>Pontos Cedidos</th></tr></thead>
          <tbody>
            ${summary.handDetails
              .map(
                (h) => `
              <tr>
                <td><strong>${escapeHtml(h.name)}</strong>${h.index === summary.winnerIndex ? ' ★' : ''}</td>
                <td>${h.remainingCount} carta(s)</td>
                <td>${h.pointsGiven} pts</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export { resetStats };
