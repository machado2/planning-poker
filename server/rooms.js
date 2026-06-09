'use strict';

const { resolveDeck } = require('./decks');

const GRACE_DISCONNECT_MS = 10 * 60 * 1000; // remove jogador após 10 min offline
const RECENT_DISCONNECT_MS = 15 * 1000; // janela de F5/reconexão: ainda conta como ativo
const EMPTY_ROOM_TTL_MS = 90 * 60 * 1000; // apaga sala após 90 min sem ninguém conectado
const SWEEP_INTERVAL_MS = 60 * 1000;
const MAX_ROOMS = 2000;
const MAX_PLAYERS = 40;
const MAX_HISTORY = 50;
const NAME_MAX = 24;
const TOPIC_MAX = 200;
const MIN_TIMER_S = 10;
const MAX_TIMER_S = 3600;

class RoomError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

const cleanStr = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanName = (v) => cleanStr(v, NAME_MAX);
const cleanTopic = (v) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, TOPIC_MAX);

class RoomManager {
  constructor({ onChange } = {}) {
    this.rooms = new Map();
    this.onChange = onChange || (() => {});
    this._sweeper = null;
  }

  startSweeper() {
    if (this._sweeper) return;
    this._sweeper = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this._sweeper.unref?.();
  }

  stopSweeper() {
    clearInterval(this._sweeper);
    this._sweeper = null;
  }

  get(code) {
    return this.rooms.get(String(code));
  }

  create({ deckId = 'fibonacci', customCards = null } = {}) {
    if (this.rooms.size >= MAX_ROOMS) throw new RoomError('server_full', 'Limite de salas atingido');
    const deck = this._deck(deckId, customCards);
    const code = this._newCode();
    const room = {
      code,
      createdAt: Date.now(),
      topic: '',
      revealed: false,
      round: 1,
      deckId,
      deck: deck.cards,
      customCards: deck.custom,
      autoReveal: true,
      revealPolicy: 'anyone', // 'anyone' | 'host'
      hostId: null,
      players: new Map(),
      history: [],
      timer: null,
      timerHandle: null,
      emptySince: Date.now(),
    };
    this.rooms.set(code, room);
    return room;
  }

  join(code, { playerId, name, spectator = false, socketId = null }) {
    const room = this.get(code);
    if (!room) throw new RoomError('not_found', 'Sala não encontrada — ela pode ter expirado');
    playerId = cleanStr(playerId, 64);
    name = cleanName(name);
    if (!playerId) throw new RoomError('bad_request', 'Identificação inválida');
    if (!name) throw new RoomError('bad_name', 'Informe um nome');

    let player = room.players.get(playerId);
    const rejoined = !!player;
    if (!player) {
      if (room.players.size >= MAX_PLAYERS) throw new RoomError('room_full', 'A sala está cheia');
      player = { id: playerId, name, spectator: !!spectator, vote: null, sockets: new Set(), disconnectedAt: null };
      room.players.set(playerId, player);
    } else {
      player.name = name;
    }
    if (socketId) player.sockets.add(socketId);
    player.disconnectedAt = null;
    room.emptySince = null;
    if (!room.hostId || !room.players.has(room.hostId)) room.hostId = playerId;
    this._emit(room, rejoined ? [] : [{ kind: 'join', name: player.name }]);
    return { room, player, rejoined };
  }

  disconnectSocket(code, playerId, socketId) {
    const room = this.get(code);
    const p = room?.players.get(playerId);
    if (!p) return;
    p.sockets.delete(socketId);
    if (p.sockets.size === 0 && !p.disconnectedAt) p.disconnectedAt = Date.now();
    this._updateEmpty(room);
    this._emit(room, []);
  }

  leave(code, playerId) {
    const room = this.get(code);
    const p = room?.players.get(playerId);
    if (!p) return null;
    room.players.delete(playerId);
    this._afterRemoval(room, p, 'leave');
    return p;
  }

  vote(room, playerId, value) {
    const p = this._player(room, playerId);
    if (p.spectator) throw new RoomError('spectator', 'Espectadores não votam');
    if (room.revealed) throw new RoomError('revealed', 'As cartas já foram reveladas — inicie uma nova rodada');
    if (value == null || value === '') {
      p.vote = null;
    } else {
      value = String(value);
      if (!room.deck.includes(value)) throw new RoomError('bad_vote', 'Carta inválida');
      p.vote = value;
    }
    this._emit(room, []);
    this._maybeAutoReveal(room);
  }

  reveal(room, playerId) {
    this._requirePolicy(room, playerId);
    if (room.revealed) return;
    if (![...room.players.values()].some((p) => p.vote != null)) {
      throw new RoomError('no_votes', 'Ninguém votou ainda');
    }
    this._doReveal(room, playerId, 'manual');
  }

  reset(room, playerId) {
    this._requirePolicy(room, playerId);
    if (room.revealed) room.round += 1;
    room.revealed = false;
    for (const p of room.players.values()) p.vote = null;
    this._clearTimer(room);
    this._emit(room, [{ kind: 'reset', name: room.players.get(playerId)?.name }]);
  }

  setTopic(room, playerId, topic) {
    this._player(room, playerId);
    const t = cleanTopic(topic);
    if (t === room.topic) return;
    room.topic = t;
    this._emit(room, []);
  }

  setDeck(room, playerId, deckId, customCards) {
    this._requireHost(room, playerId);
    const deck = this._deck(deckId, customCards);
    room.deckId = deckId;
    room.deck = deck.cards;
    room.customCards = deck.custom;
    for (const p of room.players.values()) {
      if (p.vote != null && !room.deck.includes(p.vote)) p.vote = null;
    }
    this._emit(room, [{ kind: 'deck', name: room.players.get(playerId).name }]);
  }

  setSettings(room, playerId, { autoReveal, revealPolicy } = {}) {
    this._requireHost(room, playerId);
    if (typeof autoReveal === 'boolean') room.autoReveal = autoReveal;
    if (revealPolicy === 'anyone' || revealPolicy === 'host') room.revealPolicy = revealPolicy;
    this._emit(room, []);
    this._maybeAutoReveal(room);
  }

  setSpectator(room, playerId, spectator) {
    const p = this._player(room, playerId);
    if (p.spectator === !!spectator) return;
    p.spectator = !!spectator;
    if (p.spectator) p.vote = null;
    this._emit(room, []);
    this._maybeAutoReveal(room);
  }

  rename(room, playerId, name) {
    const p = this._player(room, playerId);
    const n = cleanName(name);
    if (!n) throw new RoomError('bad_name', 'Informe um nome');
    if (n === p.name) return;
    p.name = n;
    this._emit(room, []);
  }

  kick(room, playerId, targetId) {
    this._requireHost(room, playerId);
    if (targetId === playerId) throw new RoomError('bad_request', 'Você não pode remover a si mesmo');
    const t = room.players.get(targetId);
    if (!t) return null;
    const socketIds = [...t.sockets];
    room.players.delete(targetId);
    this._afterRemoval(room, t, 'kick');
    return { player: t, socketIds };
  }

  transferHost(room, playerId, targetId) {
    this._requireHost(room, playerId);
    const t = this._player(room, targetId);
    if (room.hostId === t.id) return;
    room.hostId = t.id;
    this._emit(room, [{ kind: 'host', name: t.name }]);
  }

  claimHost(room, playerId) {
    const p = this._player(room, playerId);
    const host = room.players.get(room.hostId);
    if (host && host.sockets.size > 0) throw new RoomError('host_online', 'O moderador atual está online');
    if (room.hostId === p.id) return;
    room.hostId = p.id;
    this._emit(room, [{ kind: 'host', name: p.name }]);
  }

  startTimer(room, playerId, seconds) {
    this._requirePolicy(room, playerId);
    if (room.revealed) throw new RoomError('revealed', 'As cartas já foram reveladas');
    seconds = Math.max(MIN_TIMER_S, Math.min(MAX_TIMER_S, Math.floor(Number(seconds) || 0)));
    this._clearTimer(room);
    room.timer = { endsAt: Date.now() + seconds * 1000, seconds };
    room.timerHandle = setTimeout(() => this._onTimerEnd(room), seconds * 1000);
    room.timerHandle.unref?.();
    this._emit(room, [{ kind: 'timer', name: room.players.get(playerId)?.name, seconds }]);
  }

  cancelTimer(room, playerId) {
    this._requirePolicy(room, playerId);
    if (!room.timer) return;
    this._clearTimer(room);
    this._emit(room, [{ kind: 'timer_cancel' }]);
  }

  sweep(now = Date.now()) {
    for (const room of [...this.rooms.values()]) {
      let changed = false;
      for (const p of [...room.players.values()]) {
        if (p.sockets.size === 0 && p.disconnectedAt && now - p.disconnectedAt > GRACE_DISCONNECT_MS) {
          room.players.delete(p.id);
          changed = true;
          if (room.hostId === p.id) room.hostId = this._pickHost(room);
        }
      }
      this._updateEmpty(room);
      if (room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL_MS) {
        this._clearTimer(room);
        this.rooms.delete(room.code);
        continue;
      }
      if (changed) this._emit(room, []);
      this._maybeAutoReveal(room, now);
    }
  }

  serialize(room, viewerId) {
    return {
      code: room.code,
      topic: room.topic,
      revealed: room.revealed,
      round: room.round,
      deckId: room.deckId,
      deck: room.deck,
      customCards: room.customCards,
      autoReveal: room.autoReveal,
      revealPolicy: room.revealPolicy,
      hostId: room.hostId,
      you: viewerId,
      timer: room.timer
        ? { endsAt: room.timer.endsAt, seconds: room.timer.seconds, remaining: Math.max(0, room.timer.endsAt - Date.now()) }
        : null,
      players: [...room.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        spectator: p.spectator,
        connected: p.sockets.size > 0,
        hasVoted: p.vote != null,
        isHost: p.id === room.hostId,
        vote: room.revealed || p.id === viewerId ? p.vote : null,
      })),
      history: room.history,
    };
  }

  // --- internos ---

  _deck(deckId, customCards) {
    try {
      return resolveDeck(deckId, customCards);
    } catch (e) {
      throw new RoomError('bad_deck', e.message);
    }
  }

  _onTimerEnd(room) {
    if (!room.timer) return;
    this._clearTimer(room);
    const any = [...room.players.values()].some((p) => p.vote != null);
    if (any && !room.revealed) this._doReveal(room, null, 'timer');
    else this._emit(room, [{ kind: 'timeout' }]);
  }

  _doReveal(room, byId, how) {
    room.revealed = true;
    this._clearTimer(room);
    const votes = [...room.players.values()]
      .filter((p) => p.vote != null)
      .map((p) => ({ name: p.name, vote: p.vote }));
    room.history.push({ round: room.round, topic: room.topic, when: Date.now(), votes });
    if (room.history.length > MAX_HISTORY) room.history.shift();
    this._emit(room, [{ kind: 'reveal', name: byId ? room.players.get(byId)?.name : null, how }]);
  }

  _maybeAutoReveal(room, now = Date.now()) {
    if (!room.autoReveal || room.revealed) return;
    const active = [...room.players.values()].filter((p) => !p.spectator && this._isActive(p, now));
    if (active.length >= 2 && active.every((p) => p.vote != null)) {
      this._doReveal(room, null, 'auto');
    }
  }

  // Desconexões recentes (F5, troca de rede) ainda contam como ativos para
  // não revelar as cartas no meio de um refresh de quem ainda não votou.
  _isActive(p, now) {
    if (p.sockets.size > 0) return true;
    return p.disconnectedAt != null && now - p.disconnectedAt < RECENT_DISCONNECT_MS;
  }

  _afterRemoval(room, player, kind) {
    const events = [{ kind, name: player.name }];
    if (room.hostId === player.id) {
      room.hostId = this._pickHost(room);
      const newHost = room.players.get(room.hostId);
      if (newHost) events.push({ kind: 'host', name: newHost.name });
    }
    this._updateEmpty(room);
    this._emit(room, events);
    this._maybeAutoReveal(room);
  }

  _pickHost(room) {
    let first = null;
    for (const p of room.players.values()) {
      first ??= p;
      if (p.sockets.size > 0) return p.id;
    }
    return first ? first.id : null;
  }

  _updateEmpty(room) {
    const anyConnected = [...room.players.values()].some((p) => p.sockets.size > 0);
    room.emptySince = anyConnected ? null : room.emptySince ?? Date.now();
  }

  _clearTimer(room) {
    if (room.timerHandle) clearTimeout(room.timerHandle);
    room.timerHandle = null;
    room.timer = null;
  }

  _player(room, playerId) {
    const p = room.players.get(playerId);
    if (!p) throw new RoomError('not_in_room', 'Você não está nesta sala');
    return p;
  }

  _requireHost(room, playerId) {
    this._player(room, playerId);
    if (room.hostId !== playerId) throw new RoomError('forbidden', 'Apenas o moderador pode fazer isso');
  }

  _requirePolicy(room, playerId) {
    this._player(room, playerId);
    if (room.revealPolicy === 'host' && room.hostId !== playerId) {
      throw new RoomError('forbidden', 'Apenas o moderador pode fazer isso');
    }
  }

  _emit(room, events) {
    this.onChange(room, events);
  }

  _newCode() {
    for (let i = 0; i < 100; i++) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      if (!this.rooms.has(code)) return code;
    }
    throw new RoomError('server_full', 'Não foi possível criar a sala');
  }
}

module.exports = { RoomManager, RoomError, GRACE_DISCONNECT_MS, EMPTY_ROOM_TTL_MS, RECENT_DISCONNECT_MS };
