import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine } from '../src/engine/gameEngine.js';
import {
  canViewPlayerPlayCard,
  canViewPlayerPlayCombo,
  getViewPlayerComboPartners,
  sanitizeEventsForPlayer,
} from '../src/engine/rules.js';
import {
  PeerRoom,
  generateRoomCode,
  normalizeRoomCode,
  roomCodeToPeerId,
} from '../src/net/peerRoom.js';

function createMockBroker() {
  const peers = new Map();

  class Emitter {
    constructor() {
      this._handlers = new Map();
    }
    on(event, fn) {
      if (!this._handlers.has(event)) this._handlers.set(event, []);
      this._handlers.get(event).push(fn);
    }
    emit(event, ...args) {
      for (const fn of this._handlers.get(event) || []) {
        fn(...args);
      }
    }
  }

  class MockConn extends Emitter {
    constructor() {
      super();
      this.open = false;
      this.remote = null;
    }
    send(data) {
      if (!this.open || !this.remote || !this.remote.open) return;
      const cloned = structuredClone(data);
      queueMicrotask(() => {
        if (this.remote && this.remote.open) {
          this.remote.emit('data', cloned);
        }
      });
    }
    close() {
      if (!this.open) return;
      this.open = false;
      this.emit('close');
      if (this.remote && this.remote.open) {
        this.remote.open = false;
        const r = this.remote;
        queueMicrotask(() => r.emit('close'));
      }
    }
  }

  class MockPeer extends Emitter {
    constructor(id) {
      super();
      this.id = id || `peer_${Math.random().toString(36).slice(2, 8)}`;
      this.open = false;
      this.destroyed = false;
      setTimeout(() => {
        if (this.destroyed) return;
        if (peers.has(this.id)) {
          const err = new Error('ID unavailable');
          err.type = 'unavailable-id';
          this.emit('error', err);
          return;
        }
        peers.set(this.id, this);
        this.open = true;
        this.emit('open', this.id);
      }, 0);
    }
    connect(targetId) {
      const clientConn = new MockConn();
      queueMicrotask(() => {
        const target = peers.get(targetId);
        if (!target || target.destroyed) {
          const err = new Error('Peer unavailable');
          err.type = 'peer-unavailable';
          this.emit('error', err);
          return;
        }
        const hostConn = new MockConn();
        clientConn.remote = hostConn;
        hostConn.remote = clientConn;
        clientConn.open = true;
        hostConn.open = true;
        target.emit('connection', hostConn);
        queueMicrotask(() => {
          if (clientConn.open) clientConn.emit('open');
        });
      });
      return clientConn;
    }
    destroy() {
      this.destroyed = true;
      if (peers.get(this.id) === this) {
        peers.delete(this.id);
      }
    }
  }

  return {
    createPeer: async (id) => new MockPeer(id),
  };
}

function flushMicrotasks(turns = 12) {
  return new Promise((resolve) => {
    let i = 0;
    const step = () => {
      i += 1;
      if (i >= turns) resolve();
      else setTimeout(step, 4);
    };
    step();
  });
}

test('normalizeRoomCode extrai código de texto livre e de links ?sala=XXXX', () => {
  assert.equal(normalizeRoomCode('  k7m9p '), 'K7M9P');
  assert.equal(
    normalizeRoomCode('https://rsupernal.github.io/uno-caos/?sala=ab34z'),
    'AB34Z'
  );
  assert.equal(roomCodeToPeerId('k7m9p'), 'unocaos-room-K7M9P');
  const code = generateRoomCode(() => 0.5);
  assert.equal(code.length, 5);
});

test('GameEngine suporta playerRoster multi-humano com viewerIndex isolado e setSeatControl', () => {
  const engine = new GameEngine({
    difficulty: 'medium',
    mode: 'single',
    combos: true,
    playerRoster: [
      { id: 'p_host', name: 'Rafa', isHuman: true },
      { id: 'p_guest_1', name: 'Ana', isHuman: true },
      { id: 'p_bot_1', name: 'Robô 1', isHuman: false, difficulty: 'hard' },
    ],
  });

  assert.equal(engine.players.length, 3);
  assert.equal(engine.players[0].isHuman, true);
  assert.equal(engine.players[1].isHuman, true);
  assert.equal(engine.players[2].isHuman, false);
  assert.equal(engine.players[2].difficulty, 'hard');

  const viewHost = engine.getPublicView(0);
  const viewGuest = engine.getPublicView(1);
  assert.equal(viewHost.viewerIndex, 0);
  assert.equal(viewGuest.viewerIndex, 1);

  const hostIds = new Set(viewHost.myHand.map((c) => c.id));
  const guestIds = new Set(viewGuest.myHand.map((c) => c.id));
  for (const id of hostIds) {
    assert.equal(guestIds.has(id), false, 'Visão do convidado não pode conter cartas do anfitrião');
  }

  // Test pure view-based playability helpers for seat 1 (Guest without local engine)
  engine.state.currentPlayerIndex = 1;
  engine.state.phase = 'AWAITING_TURN';
  engine.state.activeColor = 'blue';
  engine.state.discardPile = [{ id: 'top_b5', color: 'blue', type: 'number', value: 5, isWild: false }];
  engine.players[1].hand = [
    { id: 'g_b7', color: 'blue', type: 'number', value: 7, isWild: false },
    { id: 'g_r7', color: 'red', type: 'number', value: 7, isWild: false },
    { id: 'g_y2', color: 'yellow', type: 'number', value: 2, isWild: false },
  ];
  const guestTurnView = engine.getPublicView(1);
  assert.equal(canViewPlayerPlayCard(guestTurnView, 'g_b7'), true);
  assert.equal(canViewPlayerPlayCard(guestTurnView, 'g_y2'), false);
  assert.equal(canViewPlayerPlayCombo(guestTurnView, ['g_b7', 'g_r7']), true);
  assert.equal(getViewPlayerComboPartners(guestTurnView, 'g_b7').length, 1);

  // Test dynamic disconnect -> bot takeover and reconnect -> human restore
  engine.setSeatControl(1, { isHuman: false, name: 'Robô (Ana)', difficulty: 'master' });
  assert.equal(engine.players[1].isHuman, false);
  assert.equal(engine.players[1].name, 'Robô (Ana)');
  assert.equal(engine.players[1].difficulty, 'master');

  engine.setSeatControl(1, { isHuman: true, name: 'Ana' });
  assert.equal(engine.players[1].isHuman, true);
  assert.equal(engine.players[1].name, 'Ana');
  assert.equal(engine.players[1].difficulty, null);
});

test('sanitizeEventsForPlayer oculta cartas compradas e enviadas por outros jogadores (anti-trapaça)', () => {
  const rawEvents = [
    {
      type: 'cards_drawn',
      playerIndex: 0,
      count: 2,
      cards: [
        { id: 'c1', color: 'red', type: 'wild4', isWild: true },
        { id: 'c2', color: 'blue', type: 'number', value: 9, isWild: false },
      ],
    },
    {
      type: 'gift_sent',
      fromIndex: 0,
      toIndex: 1,
      count: 1,
      cards: [{ id: 'c3', color: 'green', type: 'skip', isWild: false }],
    },
  ];

  const forHost = sanitizeEventsForPlayer(rawEvents, 0);
  assert.equal(forHost[0].cards[0].type, 'wild4');
  assert.equal(forHost[1].cards[0].type, 'skip');

  const forGuest = sanitizeEventsForPlayer(rawEvents, 1);
  assert.equal(forGuest[0].cards.length, 2);
  assert.equal(forGuest[0].cards[0].hidden, true);
  assert.equal(forGuest[0].cards[0].type, undefined);
  assert.equal(forGuest[1].cards[0].hidden, true);
  assert.equal(forGuest[1].cards[0].type, undefined);
});

test('PeerRoom: fluxo completo Host + Convidados + Robô, ações, rejeição de sala cheia, reconexão e encerramento', async () => {
  const broker = createMockBroker();
  const receivedActions = [];
  const disconnectedMembers = [];
  const reconnectedMembers = [];

  const hostRoom = new PeerRoom({
    createPeer: broker.createPeer,
    clientId: 'cid_host',
    heartbeatIntervalMs: 0,
    onRemoteAction: (a) => receivedActions.push(a),
    onMemberDisconnected: (m) => disconnectedMembers.push(m),
    onMemberReconnected: (m) => reconnectedMembers.push(m),
  });

  const lobby = await hostRoom.createRoom({
    hostName: 'Rafa',
    maxPlayers: 3,
    fillWithBots: true,
    roomCode: 'TEST9',
  });
  assert.equal(lobby.roomCode, 'TEST9');
  assert.equal(lobby.members.length, 1);

  const guest1Starts = [];
  const guest1Updates = [];
  const guest1Closed = [];
  const guest1 = new PeerRoom({
    createPeer: broker.createPeer,
    clientId: 'cid_ana',
    heartbeatIntervalMs: 0,
    onMatchStarted: (p) => guest1Starts.push(p),
    onStateUpdate: (p) => guest1Updates.push(p),
    onRoomClosed: (r) => guest1Closed.push(r),
  });

  const join1 = await guest1.joinRoom({ roomCode: 'test9', playerName: 'Ana' });
  assert.equal(join1.seatIndex, 1);

  const guest2 = new PeerRoom({
    createPeer: broker.createPeer,
    clientId: 'cid_joao',
    heartbeatIntervalMs: 0,
  });
  // Test duplicate name deduplication
  const join2 = await guest2.joinRoom({ roomCode: 'TEST9', playerName: 'Ana' });
  assert.equal(join2.seatIndex, 2);
  assert.equal(hostRoom.members[2].name, 'Ana 2');

  // Room is now 3/3 full -> 4th guest must be rejected with room_full
  const guest3 = new PeerRoom({
    createPeer: broker.createPeer,
    clientId: 'cid_extra',
    heartbeatIntervalMs: 0,
  });
  await assert.rejects(
    () => guest3.joinRoom({ roomCode: 'TEST9', playerName: 'Extra' }),
    /limite de 3 jogadores/
  );

  // Start match on Host and broadcast isolated views
  const roster = hostRoom.buildMatchRoster('medium');
  assert.equal(roster.length, 3);
  const engine = new GameEngine({ playerRoster: roster, difficulty: 'medium' });
  hostRoom.broadcastMatchStart((seat) => engine.getPublicView(seat), []);
  await flushMicrotasks();

  assert.equal(guest1Starts.length, 1);
  assert.equal(guest1Starts[0].seatIndex, 1);
  assert.equal(guest1Starts[0].view.viewerIndex, 1);
  assert.equal(guest1Starts[0].view.myHand.length, 7);

  // Guest 1 sends action -> Host receives authoritative seatIndex=1
  guest1.sendAction('draw_card', {});
  await flushMicrotasks();
  assert.equal(receivedActions.length, 1);
  assert.equal(receivedActions[0].seatIndex, 1);
  assert.equal(receivedActions[0].actionType, 'draw_card');

  // Host broadcasts state update with hidden cards for seat 1 when seat 0 draws
  const pre0 = engine.getPublicView(1);
  hostRoom.broadcastStateUpdate({
    actionId: 1,
    getPreViewForSeat: () => pre0,
    getPostViewForSeat: (s) => engine.getPublicView(s),
    rawEvents: [
      {
        type: 'cards_drawn',
        playerIndex: 0,
        count: 1,
        cards: [{ id: 'secret_card', color: 'red', type: 'wild4', isWild: true }],
      },
    ],
  });
  await flushMicrotasks();
  assert.equal(guest1Updates.length, 1);
  assert.equal(guest1Updates[0].events[0].cards[0].hidden, true);
  assert.equal(guest1Updates[0].events[0].cards[0].type, undefined);

  // Guest 2 drops mid-match -> Host notified -> Guest 2 reconnects with same clientId
  guest2.hostConn.close();
  await flushMicrotasks();
  assert.equal(disconnectedMembers.length, 1);
  assert.equal(disconnectedMembers[0].clientId, 'cid_joao');

  const guest2Syncs = [];
  const guest2Reconnected = new PeerRoom({
    createPeer: broker.createPeer,
    clientId: 'cid_joao',
    heartbeatIntervalMs: 0,
    onStateSync: (p) => guest2Syncs.push(p),
  });
  const rejoinPromise = guest2Reconnected.joinRoom({
    roomCode: 'TEST9',
    playerName: 'Ana 2',
  });
  await flushMicrotasks();
  assert.equal(reconnectedMembers.length, 1);
  hostRoom.sendResyncToClient('cid_joao', engine.getPublicView(2), 'Reconectado!');
  const rejoined = await rejoinPromise;
  assert.equal(rejoined.seatIndex, 2);
  assert.equal(guest2Syncs.length, 1);

  // Host closes room -> Guest 1 receives onRoomClosed
  hostRoom.destroy('Anfitrião saiu.');
  await flushMicrotasks();
  assert.equal(guest1Closed.length, 1);
  assert.match(guest1Closed[0], /Anfitrião saiu/);

  guest1.destroy();
  guest2.destroy();
  guest2Reconnected.destroy();
});
