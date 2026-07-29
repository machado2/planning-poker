'use strict';

const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager, RoomError } = require('./rooms');
const { DECKS } = require('./decks');

function createServer() {
  const app = express();
  app.disable('x-powered-by');

  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub));
  app.get('/api/decks', (req, res) => res.json(DECKS));
  app.get('/api/health', (req, res) => res.json({ ok: true, rooms: manager.rooms.size }));
  // Links diretos para salas: /123456
  app.get(/^\/\d{4,9}$/, (req, res) => res.sendFile(path.join(pub, 'index.html')));

  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 1e5,
    perMessageDeflate: false,
  });

  const manager = new RoomManager({ onChange: broadcast });

  function broadcast(room, events = []) {
    for (const player of room.players.values()) {
      if (player.sockets.size === 0) continue;
      const state = manager.serialize(room, player.id);
      for (const sid of player.sockets) {
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        s.emit('room:state', state);
        if (events.length) s.emit('room:events', events);
      }
    }
  }

  io.on('connection', (socket) => {
    socket.data.code = null;
    socket.data.playerId = null;

    const fail = (err, cb) => {
      const known = err instanceof RoomError;
      if (!known) console.error(err);
      const payload = {
        ok: false,
        error: known ? err.code : 'internal',
        message: known ? err.message : 'Erro interno no servidor',
      };
      if (typeof cb === 'function') cb(payload);
      else socket.emit('room:error', payload);
    };

    const enter = (room, player) => {
      socket.data.code = room.code;
      socket.data.playerId = player.id;
    };

    // Sair da sala anterior ao entrar/criar outra com o mesmo socket
    const leavePrevious = (nextCode) => {
      const { code, playerId } = socket.data;
      if (code && playerId && code !== nextCode) {
        manager.leave(code, playerId);
        socket.data.code = null;
        socket.data.playerId = null;
      }
    };

    socket.on('room:create', (payload = {}, cb) => {
      try {
        leavePrevious(null);
        const room = manager.create({ deckId: payload.deckId, customCards: payload.customCards });
        const { player } = manager.join(room.code, {
          playerId: payload.playerId,
          name: payload.name,
          spectator: payload.spectator,
          socketId: socket.id,
        });
        enter(room, player);
        cb?.({ ok: true, code: room.code, state: manager.serialize(room, player.id) });
      } catch (e) {
        fail(e, cb);
      }
    });

    socket.on('room:join', (payload = {}, cb) => {
      try {
        const code = String(payload.code ?? '').replace(/\D/g, '');
        leavePrevious(code);
        const { room, player } = manager.join(code, {
          playerId: payload.playerId,
          name: payload.name,
          spectator: payload.spectator,
          socketId: socket.id,
        });
        enter(room, player);
        cb?.({ ok: true, code: room.code, state: manager.serialize(room, player.id) });
      } catch (e) {
        fail(e, cb);
      }
    });

    const inRoom = (fn) => (payload = {}, cb) => {
      try {
        const { code, playerId } = socket.data;
        const room = code ? manager.get(code) : null;
        if (!room || !room.players.has(playerId)) throw new RoomError('not_in_room', 'Você não está em uma sala');
        fn(room, playerId, payload);
        cb?.({ ok: true });
      } catch (e) {
        fail(e, cb);
      }
    };

    socket.on('player:vote', inRoom((room, pid, p) => manager.vote(room, pid, p.value ?? null)));
    socket.on('player:spectator', inRoom((room, pid, p) => manager.setSpectator(room, pid, !!p.spectator)));
    socket.on('player:name', inRoom((room, pid, p) => manager.rename(room, pid, p.name)));
    socket.on('room:reveal', inRoom((room, pid) => manager.reveal(room, pid)));
    socket.on('room:reset', inRoom((room, pid) => manager.reset(room, pid)));
    socket.on('room:topic', inRoom((room, pid, p) => manager.setTopic(room, pid, p.topic)));
    socket.on('room:deck', inRoom((room, pid, p) => manager.setDeck(room, pid, p.deckId, p.customCards)));
    socket.on('room:settings', inRoom((room, pid, p) => manager.setSettings(room, pid, p)));
    socket.on('room:transferHost', inRoom((room, pid, p) => manager.transferHost(room, pid, String(p.playerId || ''))));
    socket.on('room:claimHost', inRoom((room, pid) => manager.claimHost(room, pid)));
    socket.on('room:timer', inRoom((room, pid, p) => {
      if (p.seconds) manager.startTimer(room, pid, p.seconds);
      else manager.cancelTimer(room, pid);
    }));

    socket.on('room:kick', inRoom((room, pid, p) => {
      const res = manager.kick(room, pid, String(p.playerId || ''));
      if (!res) return;
      for (const sid of res.socketIds) {
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        s.emit('room:kicked');
        s.data.code = null;
        s.data.playerId = null;
      }
    }));

    socket.on('room:leave', () => {
      const { code, playerId } = socket.data;
      if (code && playerId) manager.leave(code, playerId);
      socket.data.code = null;
      socket.data.playerId = null;
    });

    socket.on('disconnect', () => {
      const { code, playerId } = socket.data;
      if (code && playerId) manager.disconnectSocket(code, playerId, socket.id);
    });
  });

  manager.startSweeper();
  return { app, server, io, manager };
}

if (require.main === module) {
  const { server } = createServer();
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => {
    console.log(`♠ Planning Poker rodando em http://localhost:${port}`);
  });
}

module.exports = { createServer };
