import { sanitizeEventsForPlayer } from '../engine/rules.js';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'unocaos-room-';
const CLIENT_ID_STORAGE_KEY = 'uno_caos_client_id_v1';
const PLAYER_NAME_STORAGE_KEY = 'uno_caos_player_name_v1';
const PEERJS_CDN_URLS = [
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
];

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

let peerSdkPromise = null;

export function generateRoomCode(rng = Math.random, length = 5) {
  let out = '';
  for (let i = 0; i < length; i++) {
    const idx = Math.floor(rng() * ROOM_ALPHABET.length) % ROOM_ALPHABET.length;
    out += ROOM_ALPHABET[idx];
  }
  return out;
}

export function normalizeRoomCode(rawInput) {
  const str = String(rawInput || '').trim();
  if (!str) return '';
  // Allow pasting a full invite URL containing ?sala=XXXX or #sala=XXXX
  const urlMatch = str.match(/[?&#]sala=([a-zA-Z0-9]+)/i);
  const candidate = urlMatch ? urlMatch[1] : str;
  return candidate
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function roomCodeToPeerId(code) {
  const clean = normalizeRoomCode(code);
  return clean ? `${PEER_PREFIX}${clean}` : '';
}

export function sanitizeNickname(rawName, fallback = 'Jogador') {
  const clean = String(rawName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return clean || fallback;
}

export function buildInviteUrl(roomCode) {
  const clean = normalizeRoomCode(roomCode);
  if (!clean || typeof window === 'undefined' || !window.location) return '';
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') return '';
  try {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('sala', clean);
    return url.toString();
  } catch {
    return '';
  }
}

export function getRoomCodeFromUrl() {
  if (typeof window === 'undefined' || !window.location) return '';
  try {
    const params = new URLSearchParams(window.location.search || '');
    const fromQuery = normalizeRoomCode(params.get('sala'));
    if (fromQuery) return fromQuery;
    const hash = String(window.location.hash || '');
    const hashMatch = hash.match(/sala=([a-zA-Z0-9]+)/i);
    return hashMatch ? normalizeRoomCode(hashMatch[1]) : '';
  } catch {
    return '';
  }
}

export function clearRoomCodeFromUrl() {
  if (typeof window === 'undefined' || !window.history || !window.location) return;
  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
    return;
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('sala')) {
      url.searchParams.delete('sala');
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // ignore
  }
}

export function getOrCreateClientId() {
  const fallbackId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  if (typeof window === 'undefined') return fallbackId;
  try {
    const existing = window.sessionStorage?.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing) return existing;
    window.sessionStorage?.setItem(CLIENT_ID_STORAGE_KEY, fallbackId);
    return fallbackId;
  } catch {
    return fallbackId;
  }
}

export function loadSavedPlayerName() {
  if (typeof window === 'undefined') return '';
  try {
    return sanitizeNickname(window.localStorage?.getItem(PLAYER_NAME_STORAGE_KEY) || '', '');
  } catch {
    return '';
  }
}

export function savePlayerName(name) {
  if (typeof window === 'undefined') return;
  try {
    const clean = sanitizeNickname(name, '');
    if (clean) {
      window.localStorage?.setItem(PLAYER_NAME_STORAGE_KEY, clean);
    }
  } catch {
    // ignore
  }
}

function loadScriptWithTimeout(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Ambiente sem DOM para carregar PeerJS.'));
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      script.remove();
      reject(new Error('Tempo esgotado ao carregar PeerJS.'));
    }, timeoutMs);

    script.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (typeof window !== 'undefined' && typeof window.Peer === 'function') {
        resolve(window.Peer);
      } else {
        reject(new Error('PeerJS carregado sem construtor global.'));
      }
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.remove();
      reject(new Error(`Falha ao carregar ${url}`));
    };
    document.head.appendChild(script);
  });
}

export async function loadPeerJsSdk() {
  if (typeof window !== 'undefined' && typeof window.Peer === 'function') {
    return window.Peer;
  }
  if (!peerSdkPromise) {
    peerSdkPromise = (async () => {
      let lastErr = null;
      for (const url of PEERJS_CDN_URLS) {
        try {
          return await loadScriptWithTimeout(url);
        } catch (err) {
          lastErr = err;
        }
      }
      peerSdkPromise = null;
      throw (
        lastErr ||
        new Error('Não foi possível conectar ao servidor P2P. Verifique sua internet.')
      );
    })();
  }
  return peerSdkPromise;
}

function defaultPeerFactory(peerId) {
  return loadPeerJsSdk().then(
    (PeerCtor) =>
      new PeerCtor(peerId || undefined, {
        debug: 0,
        config: {
          iceServers: DEFAULT_ICE_SERVERS,
        },
      })
  );
}

export class PeerRoom {
  constructor(options = {}) {
    this.createPeer = options.createPeer || defaultPeerFactory;
    this.rng = options.rng || Math.random;
    this.clientId = options.clientId || getOrCreateClientId();
    this.connectTimeoutMs = options.connectTimeoutMs || 12000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs || 12000;

    this.role = null; // 'host' | 'guest'
    this.roomCode = '';
    this.status = 'idle'; // 'idle' | 'connecting' | 'lobby' | 'playing' | 'closed'
    this.peer = null;
    this.destroyed = false;

    // Host state
    this.maxPlayers = 4;
    this.fillWithBots = true;
    this.gameConfig = null;
    this.members = []; // [{ clientId, name, isHost, connected, seatIndex }]
    this.connections = new Map(); // clientId -> DataConnection
    this.connToClientId = new Map(); // DataConnection -> clientId

    // Guest state
    this.hostConn = null;
    this.seatIndex = 0;
    this.lobbyState = null;
    this.seq = 0;
    this.heartbeatTimer = null;

    // Callbacks
    this.onLobbyUpdate = options.onLobbyUpdate || (() => {});
    this.onMatchStarted = options.onMatchStarted || (() => {});
    this.onStateUpdate = options.onStateUpdate || (() => {});
    this.onStateSync = options.onStateSync || (() => {});
    this.onRemoteAction = options.onRemoteAction || (() => {});
    this.onMemberDisconnected = options.onMemberDisconnected || (() => {});
    this.onMemberReconnected = options.onMemberReconnected || (() => {});
    this.onRoomClosed = options.onRoomClosed || (() => {});
    this.onError = options.onError || (() => {});
  }

  getLobbyState() {
    if (this.role === 'guest') {
      return this.lobbyState ? { ...this.lobbyState } : null;
    }
    return {
      roomCode: this.roomCode,
      maxPlayers: this.maxPlayers,
      fillWithBots: this.fillWithBots,
      status: this.status,
      gameConfig: this.gameConfig
        ? {
            ...this.gameConfig,
            enabledSpecials: { ...(this.gameConfig.enabledSpecials || {}) },
          }
        : null,
      members: this.members.map((m) => ({
        clientId: m.clientId,
        name: m.name,
        isHost: m.isHost,
        connected: m.connected,
        seatIndex: m.seatIndex,
      })),
    };
  }

  async _openPeer(peerId) {
    const peer = await this.createPeer(peerId);
    if (peer && peer.open) {
      return peer;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          peer.destroy();
        } catch {
          // ignore
        }
        reject(new Error('Tempo esgotado ao conectar ao servidor P2P.'));
      }, this.connectTimeoutMs);

      peer.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(peer);
      });

      peer.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          peer.destroy();
        } catch {
          // ignore
        }
        reject(err || new Error('Erro ao abrir conexão P2P.'));
      });
    });
  }

  async createRoom({
    hostName = 'Anfitrião',
    maxPlayers = 4,
    fillWithBots = true,
    gameConfig = null,
    roomCode = '',
  } = {}) {
    if (this.destroyed) throw new Error('Sala já foi encerrada.');
    this.role = 'host';
    this.status = 'connecting';
    this.maxPlayers = Math.min(4, Math.max(2, Number(maxPlayers) || 4));
    this.fillWithBots = Boolean(fillWithBots);
    this.gameConfig = gameConfig
      ? {
          ...gameConfig,
          enabledSpecials: { ...(gameConfig.enabledSpecials || {}) },
        }
      : null;

    const cleanHostName = sanitizeNickname(hostName, 'Anfitrião');
    let peer = null;
    let chosenCode = normalizeRoomCode(roomCode);
    let lastError = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      const code = chosenCode && attempt === 0 ? chosenCode : generateRoomCode(this.rng);
      const peerId = roomCodeToPeerId(code);
      try {
        peer = await this._openPeer(peerId);
        chosenCode = code;
        break;
      } catch (err) {
        lastError = err;
        if (err && err.type === 'unavailable-id') {
          chosenCode = '';
          continue;
        }
        break;
      }
    }

    if (!peer) {
      this.status = 'closed';
      throw lastError || new Error('Não foi possível criar a sala online.');
    }

    if (this.destroyed) {
      try {
        peer.destroy();
      } catch {
        // ignore
      }
      throw new Error('Criação da sala cancelada.');
    }

    this.peer = peer;
    this.roomCode = chosenCode;
    this.status = 'lobby';
    this.seatIndex = 0;
    this.members = [
      {
        clientId: this.clientId,
        name: cleanHostName,
        isHost: true,
        connected: true,
        seatIndex: 0,
      },
    ];

    this.peer.on('connection', (conn) => this._handleHostIncomingConnection(conn));
    this.peer.on('disconnected', () => {
      if (!this.destroyed && this.peer && typeof this.peer.reconnect === 'function') {
        try {
          this.peer.reconnect();
        } catch {
          // ignore
        }
      }
    });
    this.peer.on('error', (err) => {
      if (this.destroyed) return;
      this.onError(this._formatPeerError(err));
    });

    const state = this.getLobbyState();
    this.onLobbyUpdate(state);
    return state;
  }

  _handleHostIncomingConnection(conn) {
    if (!conn || this.destroyed) return;

    conn.on('data', (msg) => {
      if (this.destroyed || !msg || typeof msg !== 'object') return;
      this._handleHostData(conn, msg);
    });

    const handleClose = () => {
      const clientId = this.connToClientId.get(conn);
      if (!clientId) return;
      this.connToClientId.delete(conn);
      if (this.connections.get(clientId) === conn) {
        this.connections.delete(clientId);
      } else {
        return; // already replaced by newer reconnected connection
      }
      this._handleMemberLeft(clientId);
    };

    conn.on('close', handleClose);
    conn.on('error', handleClose);
  }

  _handleHostData(conn, msg) {
    if (msg.type === 'ping') {
      this._safeSend(conn, { type: 'pong', t: msg.t || Date.now() });
      return;
    }

    if (msg.type === 'hello') {
      const clientId = String(msg.clientId || '').trim() || `guest_${Date.now()}`;
      const requestedName = sanitizeNickname(msg.name, `Jogador ${this.members.length + 1}`);

      // Check reconnection for existing member
      const existing = this.members.find((m) => !m.isHost && m.clientId === clientId);
      if (existing) {
        const prevConn = this.connections.get(clientId);
        if (prevConn && prevConn !== conn) {
          this.connToClientId.delete(prevConn);
          try {
            prevConn.close();
          } catch {
            // ignore
          }
        }
        this.connections.set(clientId, conn);
        this.connToClientId.set(conn, clientId);
        existing.connected = true;
        if (this.status === 'lobby') {
          existing.name = this._makeUniqueName(requestedName, clientId);
          this._broadcastLobbyState();
        } else {
          this.onMemberReconnected({ ...existing });
        }
        return;
      }

      if (this.status === 'playing') {
        this._safeSend(conn, {
          type: 'error',
          code: 'match_in_progress',
          message: 'Esta partida já está em andamento.',
        });
        setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 120);
        return;
      }

      if (this.members.length >= this.maxPlayers) {
        this._safeSend(conn, {
          type: 'error',
          code: 'room_full',
          message: `A sala já atingiu o limite de ${this.maxPlayers} jogadores.`,
        });
        setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 120);
        return;
      }

      const member = {
        clientId,
        name: this._makeUniqueName(requestedName, clientId),
        isHost: false,
        connected: true,
        seatIndex: this.members.length,
      };
      this.members.push(member);
      this.connections.set(clientId, conn);
      this.connToClientId.set(conn, clientId);
      this._broadcastLobbyState();
      return;
    }

    const clientId = this.connToClientId.get(conn);
    if (!clientId) return;

    if (msg.type === 'leave') {
      this.connToClientId.delete(conn);
      if (this.connections.get(clientId) === conn) {
        this.connections.delete(clientId);
      }
      try {
        conn.close();
      } catch {
        // ignore
      }
      this._handleMemberLeft(clientId);
      return;
    }

    if (msg.type === 'action' && this.status === 'playing') {
      const member = this.members.find((m) => m.clientId === clientId);
      if (!member || !member.connected) return;
      this.onRemoteAction({
        seatIndex: member.seatIndex,
        clientId,
        seq: Number(msg.seq) || 0,
        actionType: String(msg.actionType || ''),
        payload: msg.payload && typeof msg.payload === 'object' ? msg.payload : {},
      });
    }
  }

  _makeUniqueName(baseName, selfClientId) {
    const taken = new Set(
      this.members
        .filter((m) => m.clientId !== selfClientId)
        .map((m) => m.name.toLowerCase())
    );
    if (!taken.has(baseName.toLowerCase())) return baseName;
    for (let n = 2; n <= 9; n++) {
      const candidate = `${baseName.slice(0, 14)} ${n}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return baseName;
  }

  _handleMemberLeft(clientId) {
    const idx = this.members.findIndex((m) => !m.isHost && m.clientId === clientId);
    if (idx === -1) return;
    if (this.status === 'lobby') {
      this.members.splice(idx, 1);
      this.members.forEach((m, i) => {
        m.seatIndex = i;
      });
      this._broadcastLobbyState();
    } else if (this.status === 'playing') {
      const member = this.members[idx];
      if (!member.connected) return;
      member.connected = false;
      this.onMemberDisconnected({ ...member });
    }
  }

  updateLobbyConfig({ maxPlayers, fillWithBots, gameConfig, hostName } = {}) {
    if (this.role !== 'host' || this.status !== 'lobby') return;
    if (typeof maxPlayers === 'number') {
      const minNeeded = Math.max(2, this.members.length);
      this.maxPlayers = Math.min(4, Math.max(minNeeded, maxPlayers));
    }
    if (typeof fillWithBots === 'boolean') {
      this.fillWithBots = fillWithBots;
    }
    if (gameConfig) {
      this.gameConfig = {
        ...gameConfig,
        enabledSpecials: { ...(gameConfig.enabledSpecials || {}) },
      };
    }
    if (typeof hostName === 'string' && this.members[0]) {
      this.members[0].name = sanitizeNickname(hostName, 'Anfitrião');
    }
    this._broadcastLobbyState();
  }

  kickMember(clientId) {
    if (this.role !== 'host' || this.status !== 'lobby') return;
    const member = this.members.find((m) => !m.isHost && m.clientId === clientId);
    if (!member) return;
    const conn = this.connections.get(clientId);
    if (conn) {
      this._safeSend(conn, {
        type: 'error',
        code: 'kicked',
        message: 'Você foi removido da sala pelo anfitrião.',
      });
      this.connToClientId.delete(conn);
      this.connections.delete(clientId);
      setTimeout(() => {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }, 120);
    }
    this.members = this.members.filter((m) => m.clientId !== clientId);
    this.members.forEach((m, i) => {
      m.seatIndex = i;
    });
    this._broadcastLobbyState();
  }

  canStartMatch() {
    if (this.role !== 'host') return false;
    const humanCount = this.members.filter((m) => m.connected).length;
    if (this.fillWithBots) {
      return this.maxPlayers >= 2 && humanCount >= 1;
    }
    return humanCount >= 2;
  }

  buildMatchRoster(botDifficulty = 'medium') {
    const roster = [];
    let seat = 0;
    for (const m of this.members) {
      if (!m.connected && !m.isHost) continue;
      m.seatIndex = seat;
      roster.push({
        id: m.isHost ? 'p_host' : `p_guest_${seat}`,
        clientId: m.clientId,
        name: m.name,
        isHuman: true,
        difficulty: null,
      });
      seat += 1;
    }
    if (this.fillWithBots) {
      let botNum = 1;
      while (roster.length < this.maxPlayers) {
        roster.push({
          id: `p_bot_${botNum}`,
          clientId: null,
          name: `Robô ${botNum}`,
          isHuman: false,
          difficulty: botDifficulty,
        });
        botNum += 1;
      }
    }
    return roster;
  }

  _broadcastLobbyState() {
    const state = this.getLobbyState();
    for (const m of this.members) {
      if (m.isHost || !m.connected) continue;
      const conn = this.connections.get(m.clientId);
      if (conn) {
        this._safeSend(conn, {
          type: 'lobby_state',
          seatIndex: m.seatIndex,
          lobby: state,
        });
      }
    }
    this.onLobbyUpdate(state);
  }

  returnToLobby() {
    if (this.role !== 'host') return;
    this.status = 'lobby';
    // Prune disconnected guests when returning to lobby
    this.members = this.members.filter((m) => m.isHost || m.connected);
    this.members.forEach((m, i) => {
      m.seatIndex = i;
    });
    this._broadcastLobbyState();
  }

  broadcastMatchStart(getViewForSeat, rawEvents = []) {
    if (this.role !== 'host') return;
    this.status = 'playing';
    const lobby = this.getLobbyState();
    for (const m of this.members) {
      if (m.isHost || !m.connected) continue;
      const conn = this.connections.get(m.clientId);
      if (!conn) continue;
      this._safeSend(conn, {
        type: 'match_started',
        seatIndex: m.seatIndex,
        view: getViewForSeat(m.seatIndex),
        events: sanitizeEventsForPlayer(rawEvents, m.seatIndex),
        lobby,
      });
    }
  }

  broadcastStateUpdate({ actionId, getPreViewForSeat, getPostViewForSeat, rawEvents = [] }) {
    if (this.role !== 'host') return;
    for (const m of this.members) {
      if (m.isHost || !m.connected) continue;
      const conn = this.connections.get(m.clientId);
      if (!conn) continue;
      this._safeSend(conn, {
        type: 'state_update',
        seatIndex: m.seatIndex,
        actionId,
        preView: getPreViewForSeat(m.seatIndex),
        view: getPostViewForSeat(m.seatIndex),
        events: sanitizeEventsForPlayer(rawEvents, m.seatIndex),
      });
    }
  }

  broadcastSyncSnapshot(getViewForSeat, noticeText = '') {
    if (this.role !== 'host') return;
    for (const m of this.members) {
      if (m.isHost || !m.connected) continue;
      const conn = this.connections.get(m.clientId);
      if (!conn) continue;
      this._safeSend(conn, {
        type: 'state_sync',
        seatIndex: m.seatIndex,
        view: getViewForSeat(m.seatIndex),
        noticeText,
      });
    }
  }

  sendResyncToClient(clientId, view, noticeText = '') {
    if (this.role !== 'host') return;
    const member = this.members.find((m) => m.clientId === clientId);
    const conn = this.connections.get(clientId);
    if (!member || !conn) return;
    this._safeSend(conn, {
      type: 'state_sync',
      seatIndex: member.seatIndex,
      view,
      noticeText,
      lobby: this.getLobbyState(),
    });
  }

  sendErrorToClient(clientId, message, code = 'invalid_action') {
    if (this.role !== 'host') return;
    const conn = this.connections.get(clientId);
    if (!conn) return;
    this._safeSend(conn, { type: 'error', code, message });
  }

  async joinRoom({ roomCode, playerName = 'Jogador' } = {}) {
    if (this.destroyed) throw new Error('Conexão encerrada.');
    const cleanCode = normalizeRoomCode(roomCode);
    if (!cleanCode || cleanCode.length < 4) {
      throw new Error('Informe um código de sala válido.');
    }

    this.role = 'guest';
    this.roomCode = cleanCode;
    this.status = 'connecting';
    const cleanName = sanitizeNickname(playerName, 'Jogador');
    const hostPeerId = roomCodeToPeerId(cleanCode);

    const peer = await this._openPeer();
    if (this.destroyed) {
      try {
        peer.destroy();
      } catch {
        // ignore
      }
      throw new Error('Conexão cancelada.');
    }
    this.peer = peer;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.destroy();
        reject(
          new Error(
            'Não foi possível encontrar a sala. Verifique o código ou se o anfitrião ainda está online.'
          )
        );
      }, this.connectTimeoutMs);

      const failJoin = (errMsg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.destroy();
        reject(new Error(errMsg));
      };

      peer.on('error', (err) => {
        const msg = this._formatPeerError(err);
        if (!settled) {
          failJoin(msg);
        } else if (!this.destroyed) {
          this.onError(msg);
        }
      });

      const conn = peer.connect(hostPeerId, { reliable: true });
      this.hostConn = conn;

      conn.on('open', () => {
        if (this.destroyed) return;
        this._safeSend(conn, {
          type: 'hello',
          name: cleanName,
          clientId: this.clientId,
        });
        this._startHeartbeat();
      });

      conn.on('data', (msg) => {
        if (this.destroyed || !msg || typeof msg !== 'object') return;
        if (msg.type === 'pong') return;

        if (msg.type === 'error') {
          if (!settled) {
            failJoin(msg.message || 'Não foi possível entrar na sala.');
          } else {
            if (msg.code === 'kicked') {
              this.status = 'closed';
              this.onRoomClosed(msg.message || 'Você foi removido da sala.');
              this.destroy();
            } else {
              this.onError(msg.message || 'Jogada recusada pelo anfitrião.');
            }
          }
          return;
        }

        if (msg.type === 'lobby_state') {
          this.seatIndex = typeof msg.seatIndex === 'number' ? msg.seatIndex : this.seatIndex;
          this.lobbyState = msg.lobby || null;
          this.status = 'lobby';
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ mode: 'lobby', seatIndex: this.seatIndex, lobby: this.lobbyState });
          }
          this.onLobbyUpdate(this.lobbyState);
          return;
        }

        if (msg.type === 'match_started') {
          this.seatIndex = typeof msg.seatIndex === 'number' ? msg.seatIndex : this.seatIndex;
          if (msg.lobby) this.lobbyState = msg.lobby;
          this.status = 'playing';
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ mode: 'playing', seatIndex: this.seatIndex, view: msg.view });
          }
          this.onMatchStarted({
            seatIndex: this.seatIndex,
            view: msg.view,
            events: msg.events || [],
          });
          return;
        }

        if (msg.type === 'state_update') {
          this.seatIndex = typeof msg.seatIndex === 'number' ? msg.seatIndex : this.seatIndex;
          this.status = 'playing';
          this.onStateUpdate({
            seatIndex: this.seatIndex,
            actionId: msg.actionId,
            preView: msg.preView,
            view: msg.view,
            events: msg.events || [],
          });
          return;
        }

        if (msg.type === 'state_sync') {
          this.seatIndex = typeof msg.seatIndex === 'number' ? msg.seatIndex : this.seatIndex;
          if (msg.lobby) this.lobbyState = msg.lobby;
          this.status = 'playing';
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ mode: 'playing', seatIndex: this.seatIndex, view: msg.view });
          }
          this.onStateSync({
            seatIndex: this.seatIndex,
            view: msg.view,
            noticeText: msg.noticeText || '',
          });
          return;
        }

        if (msg.type === 'host_closed') {
          const reason = msg.reason || 'O anfitrião encerrou a sala.';
          if (!settled) {
            failJoin(reason);
          } else {
            this.status = 'closed';
            this.onRoomClosed(reason);
            this.destroy();
          }
        }
      });

      const onDrop = () => {
        if (this.destroyed) return;
        if (!settled) {
          failJoin('Conexão com o anfitrião foi encerrada.');
        } else if (this.status !== 'closed') {
          this.status = 'closed';
          this.onRoomClosed('Conexão perdida com o anfitrião.');
          this.destroy();
        }
      };

      conn.on('close', onDrop);
      conn.on('error', onDrop);
    });
  }

  sendAction(actionType, payload = {}) {
    if (this.role !== 'guest' || !this.hostConn || this.destroyed) return false;
    this.seq += 1;
    return this._safeSend(this.hostConn, {
      type: 'action',
      seq: this.seq,
      actionType,
      payload,
    });
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    if (!this.heartbeatIntervalMs || this.heartbeatIntervalMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (this.destroyed || !this.hostConn) return;
      this._safeSend(this.hostConn, { type: 'ping', t: Date.now() });
    }, this.heartbeatIntervalMs);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _safeSend(conn, data) {
    if (!conn || typeof conn.send !== 'function') return false;
    if (conn.open === false) return false;
    try {
      conn.send(data);
      return true;
    } catch {
      return false;
    }
  }

  _formatPeerError(err) {
    const type = err && err.type ? String(err.type) : '';
    if (type === 'peer-unavailable') {
      return 'Sala não encontrada. Confira o código com o anfitrião.';
    }
    if (type === 'network' || type === 'server-error' || type === 'socket-error') {
      return 'Sem conexão com o servidor P2P. Verifique sua internet e tente novamente.';
    }
    if (type === 'browser-incompatible') {
      return 'Este navegador não suporta WebRTC para multiplayer P2P.';
    }
    return (err && err.message) || 'Erro na conexão P2P.';
  }

  destroy(reason = '', { immediate = false } = {}) {
    if (this.destroyed) return;
    this.destroyed = true;
    this._stopHeartbeat();

    const connsToClose = [];
    if (this.role === 'host') {
      for (const conn of this.connections.values()) {
        this._safeSend(conn, {
          type: 'host_closed',
          reason: reason || 'O anfitrião encerrou a sala.',
        });
        connsToClose.push(conn);
      }
      this.connections.clear();
      this.connToClientId.clear();
    } else if (this.role === 'guest' && this.hostConn) {
      this._safeSend(this.hostConn, { type: 'leave' });
      connsToClose.push(this.hostConn);
      this.hostConn = null;
    }

    const peerToDestroy = this.peer;
    this.peer = null;
    this.status = 'closed';

    const finalize = () => {
      for (const conn of connsToClose) {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }
      if (peerToDestroy) {
        try {
          peerToDestroy.destroy();
        } catch {
          // ignore
        }
      }
    };

    if (immediate || connsToClose.length === 0) {
      finalize();
    } else {
      const tid = setTimeout(finalize, 60);
      if (tid && typeof tid.unref === 'function') tid.unref();
    }
  }
}
