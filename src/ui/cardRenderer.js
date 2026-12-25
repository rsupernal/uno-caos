import {
  CARD_LABELS_PT,
  CARD_SHORT_PT,
  COLOR_LABELS_PT,
} from '../engine/constants.js';

function getIconSvg(type, color = 'red') {
  const accent =
    color === 'yellow'
      ? '#d18e00'
      : color === 'red'
        ? '#e52521'
        : color === 'green'
          ? '#1fa84f'
          : color === 'blue'
            ? '#1c6dd0'
            : '#f5c542';

  switch (type) {
    case 'skip':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <circle cx="32" cy="32" r="24" stroke="${accent}" stroke-width="8"/>
        <line x1="15" y1="49" x2="49" y2="15" stroke="${accent}" stroke-width="8" stroke-linecap="round"/>
      </svg>`;

    case 'reverse':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <path d="M16 24H46L37 14" stroke="${accent}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M48 40H18L27 50" stroke="${accent}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;

    case 'draw2':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect x="13" y="18" width="22" height="32" rx="4" fill="#fff" stroke="${accent}" stroke-width="5"/>
        <rect x="27" y="11" width="22" height="32" rx="4" fill="${accent}" stroke="#fff" stroke-width="3"/>
        <text x="38" y="34" text-anchor="middle" fill="#fff" font-family="Trebuchet MS,sans-serif" font-weight="900" font-size="16">+2</text>
      </svg>`;

    case 'wild':
      return `<svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="26" fill="#fff"/>
        <path d="M32 32 L32 8 A24 24 0 0 1 56 32 Z" fill="#e52521"/>
        <path d="M32 32 L56 32 A24 24 0 0 1 32 56 Z" fill="#f5b700"/>
        <path d="M32 32 L32 56 A24 24 0 0 1 8 32 Z" fill="#1fa84f"/>
        <path d="M32 32 L8 32 A24 24 0 0 1 32 8 Z" fill="#1c6dd0"/>
        <circle cx="32" cy="32" r="8" fill="#181a20" stroke="#fff" stroke-width="2.5"/>
      </svg>`;

    case 'wild4':
      return `<svg viewBox="0 0 64 64" aria-hidden="true">
        <rect x="9" y="24" width="18" height="27" rx="3.5" fill="#e52521" stroke="#fff" stroke-width="2.5" transform="rotate(-14 18 37)"/>
        <rect x="20" y="15" width="18" height="27" rx="3.5" fill="#1c6dd0" stroke="#fff" stroke-width="2.5" transform="rotate(-4 29 28)"/>
        <rect x="30" y="16" width="18" height="27" rx="3.5" fill="#1fa84f" stroke="#fff" stroke-width="2.5" transform="rotate(8 39 29)"/>
        <rect x="37" y="24" width="18" height="27" rx="3.5" fill="#f5b700" stroke="#fff" stroke-width="2.5" transform="rotate(18 46 37)"/>
      </svg>`;

    case 'shield':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <path d="M32 7L53 15V31C53 45 43.8 54.4 32 58C20.2 54.4 11 45 11 31V15L32 7Z" fill="#2c84ef" stroke="#ffe28a" stroke-width="4.5" stroke-linejoin="round"/>
        <path d="M23 32L31 24M23 32L31 40M23 32H43" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;

    case 'bomb':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <path d="M39 14C42 9 48 8 52 10" stroke="#222" stroke-width="4" stroke-linecap="round"/>
        <path d="M51 5L53 10L58 11L53 14L51 19L49 14L44 12L49 10L51 5Z" fill="#ff7b00"/>
        <circle cx="30" cy="36" r="19" fill="#1b1f27" stroke="${accent}" stroke-width="4"/>
        <text x="30" y="42" text-anchor="middle" fill="#ffe066" font-family="Trebuchet MS,sans-serif" font-weight="900" font-size="16">+6</text>
      </svg>`;

    case 'storm':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <path d="M12 24C20 14 40 14 48 24C52 29 52 34 45 34H17C11 34 9 29 12 24Z" fill="${accent}" stroke="#fff" stroke-width="2.5"/>
        <path d="M35 28L23 44H33L27 57L44 39H33L39 28H35Z" fill="#ffd13b" stroke="#181a20" stroke-width="2.5" stroke-linejoin="round"/>
      </svg>`;

    case 'vortex':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <path d="M32 10C44 10 54 20 54 32C54 45 43 54 31 54C21 54 14 47 14 38C14 30 20 24 28 24C34 24 39 28 39 34C39 39 35 42 31 42" stroke="#2ecc66" stroke-width="5.5" stroke-linecap="round"/>
        <path d="M32 54C20 54 10 44 10 32C10 19 21 10 33 10" stroke="#e52521" stroke-width="4" stroke-linecap="round" stroke-dasharray="6 5"/>
        <circle cx="31" cy="34" r="5" fill="#ffd13b"/>
      </svg>`;

    case 'gift':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect x="12" y="26" width="40" height="28" rx="4" fill="#e52521" stroke="#fff" stroke-width="2.5"/>
        <rect x="9" y="19" width="46" height="9" rx="3" fill="#ff544f" stroke="#fff" stroke-width="2.5"/>
        <rect x="28" y="19" width="8" height="35" fill="#ffd13b"/>
        <path d="M32 19C26 10 16 11 19 18C21 21 28 19 32 19Z" fill="#ffd13b" stroke="#fff" stroke-width="1.5"/>
        <path d="M32 19C38 10 48 11 45 18C43 21 36 19 32 19Z" fill="#ffd13b" stroke="#fff" stroke-width="1.5"/>
      </svg>`;

    case 'lock':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <path d="M20 28V20C20 13.4 25.4 8 32 8C38.6 8 44 13.4 44 20V28" stroke="#ffe28a" stroke-width="6" stroke-linecap="round"/>
        <rect x="14" y="27" width="36" height="29" rx="6" fill="#f5b700" stroke="#fff" stroke-width="2.5"/>
        <circle cx="32" cy="40" r="4.5" fill="#181a20"/>
        <rect x="29.8" y="42" width="4.4" height="8" rx="2" fill="#181a20"/>
      </svg>`;

    case 'mirror':
      return `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect x="14" y="9" width="36" height="46" rx="14" fill="#63b5ff" stroke="#ffe28a" stroke-width="4.5"/>
        <path d="M20 26L34 12M20 40L44 16M30 48L44 34" stroke="rgba(255,255,255,0.85)" stroke-width="4" stroke-linecap="round"/>
      </svg>`;

    default:
      return '';
  }
}

function getCornerContent(card) {
  if (card.type === 'number') return String(card.value);
  if (card.type === 'draw2') return '+2';
  if (card.type === 'wild4') return '+4';
  if (card.type === 'wild') return '★';
  if (card.type === 'skip') return '⊘';
  if (card.type === 'reverse') return '⇄';
  if (card.type === 'shield') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5l8-3z"/></svg>`;
  }
  if (card.type === 'bomb') return '+6';
  if (card.type === 'storm') {
    return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>`;
  }
  if (card.type === 'vortex') return '◎';
  if (card.type === 'gift') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><rect x="3" y="10" width="18" height="11" rx="2"/><path d="M12 10v11M3 10h18M12 10c-2-5-6-5-6-2s4 2 6 2zm0 0c2-5 6-5 6-2s-4 2-6 2z"/></svg>`;
  }
  if (card.type === 'lock') {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
  }
  if (card.type === 'mirror') return '◈';
  return '?';
}

export function renderCardHTML(card, { size = 'md', lastSpecialPlayed = null } = {}) {
  const sizeClass = size === 'sm' ? 'is-sm' : size === 'lg' ? 'is-lg' : '';
  const colorClass = card.isWild ? 'c-wild' : `c-${card.color}`;
  const corner = getCornerContent(card);

  let centerHTML = '';
  if (card.type === 'number') {
    centerHTML = `<div class="card-number">${card.value}</div>`;
  } else {
    const tag = CARD_SHORT_PT[card.type] || card.type;
    centerHTML = `
      <div class="card-emblem">${getIconSvg(card.type, card.color)}</div>
      <div class="card-tag">${tag}</div>
    `;
  }

  let mirrorBadge = '';
  if (card.type === 'mirror') {
    const clonedLabel = lastSpecialPlayed
      ? CARD_SHORT_PT[lastSpecialPlayed] || lastSpecialPlayed
      : 'Curinga';
    mirrorBadge = `<div class="mirror-badge">→ ${clonedLabel}</div>`;
  }

  const label = describeCard(card, lastSpecialPlayed);

  return `
    <div class="uno-card ${colorClass} ${sizeClass}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
      <div class="uno-card-inner">
        <span class="card-corner tl">${corner}</span>
        <div class="card-oval">
          <div class="card-center">${centerHTML}</div>
        </div>
        <span class="card-corner br">${corner}</span>
        ${mirrorBadge}
      </div>
    </div>
  `;
}

export function renderCardBackHTML({ size = 'md' } = {}) {
  const sizeClass = size === 'sm' ? 'is-sm' : size === 'lg' ? 'is-lg' : '';
  return `
    <div class="uno-card is-back ${sizeClass}" aria-label="Baralho UNO Caos">
      <div class="uno-card-inner">
        <div class="card-oval">
          <div class="uno-back-logo">
            <span class="logo-main">UNO</span>
            <span class="logo-sub">CAOS</span>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function describeCard(card, lastSpecialPlayed = null) {
  if (!card) return '';
  if (card.type === 'number') {
    return `${card.value} ${COLOR_LABELS_PT[card.color]}`;
  }
  const base = CARD_LABELS_PT[card.type] || card.type;
  if (card.isWild) {
    if (card.type === 'mirror') {
      const target = lastSpecialPlayed
        ? CARD_LABELS_PT[lastSpecialPlayed] || lastSpecialPlayed
        : 'Curinga simples';
      return `${base} (clona: ${target})`;
    }
    return base;
  }
  return `${base} ${COLOR_LABELS_PT[card.color]}`;
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
