'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: ioc } = require('socket.io-client');
const { createServer } = require('../server/index');

const emit = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

const waitFor = (socket, event, pred = () => true, timeoutMs = 5000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout esperando ${event}`));
    }, timeoutMs);
    function handler(data) {
      if (!pred(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    }
    socket.on(event, handler);
  });

test('fluxo completo: criar, entrar, votar, auto-revelar, nova rodada, kick', async (t) => {
  const { server, io, manager } = createServer();
  server.listen(0);
  await once(server, 'listening');
  const url = `http://localhost:${server.address().port}`;

  const ana = ioc(url, { transports: ['websocket'] });
  const bob = ioc(url, { transports: ['websocket'] });
  t.after(() => {
    ana.close();
    bob.close();
    manager.stopSweeper();
    io.close();
  });

  // Ana cria a sala
  const created = await emit(ana, 'room:create', { name: 'Ana', playerId: 'id-ana', deckId: 'fibonacci' });
  assert.equal(created.ok, true);
  assert.match(created.code, /^\d{6}$/);
  assert.equal(created.state.players[0].isHost, true);

  // Bob entra
  const joined = await emit(bob, 'room:join', { code: created.code, name: 'Bob', playerId: 'id-bob' });
  assert.equal(joined.ok, true);
  assert.equal(joined.state.players.length, 2);

  // Ana vota; Bob vê que ela votou mas não vê o valor
  const bobSawVote = waitFor(
    bob,
    'room:state',
    (s) => s.players.find((p) => p.id === 'id-ana')?.hasVoted
  );
  await emit(ana, 'player:vote', { value: '5' });
  const stateForBob = await bobSawVote;
  assert.equal(stateForBob.players.find((p) => p.id === 'id-ana').vote, null);
  assert.equal(stateForBob.revealed, false);

  // Bob vota: todos votaram -> revelação automática com os valores visíveis
  const revealedState = waitFor(bob, 'room:state', (s) => s.revealed);
  await emit(bob, 'player:vote', { value: '8' });
  const revealed = await revealedState;
  assert.equal(revealed.players.find((p) => p.id === 'id-ana').vote, '5');
  assert.equal(revealed.players.find((p) => p.id === 'id-bob').vote, '8');
  assert.equal(revealed.history.length, 1);

  // Nova rodada
  const cleared = waitFor(bob, 'room:state', (s) => !s.revealed);
  await emit(ana, 'room:reset', {});
  const fresh = await cleared;
  assert.ok(fresh.players.every((p) => !p.hasVoted));
  assert.equal(fresh.round, 2);

  // Ana (moderadora) remove Bob
  const kicked = waitFor(bob, 'room:kicked');
  await emit(ana, 'room:kick', { playerId: 'id-bob' });
  await kicked;
  const room = manager.get(created.code);
  assert.equal(room.players.has('id-bob'), false);
});

test('reconexão: mesmo playerId reaproveita o jogador e mantém o voto', async (t) => {
  const { server, io, manager } = createServer();
  server.listen(0);
  await once(server, 'listening');
  const url = `http://localhost:${server.address().port}`;

  const a = ioc(url, { transports: ['websocket'] });
  const b1 = ioc(url, { transports: ['websocket'] });
  t.after(() => {
    a.close();
    manager.stopSweeper();
    io.close();
  });

  const created = await emit(a, 'room:create', { name: 'Ana', playerId: 'id-a' });
  await emit(b1, 'room:join', { code: created.code, name: 'Bob', playerId: 'id-b' });
  await emit(b1, 'player:vote', { value: '13' });
  b1.close();

  const b2 = ioc(url, { transports: ['websocket'] });
  t.after(() => b2.close());
  const rejoined = await emit(b2, 'room:join', { code: created.code, name: 'Bob', playerId: 'id-b' });
  assert.equal(rejoined.ok, true);
  assert.equal(rejoined.state.players.length, 2);
  assert.equal(rejoined.state.players.find((p) => p.id === 'id-b').vote, '13');
});

test('entrar em sala inexistente devolve erro amigável', async (t) => {
  const { server, io, manager } = createServer();
  server.listen(0);
  await once(server, 'listening');
  const url = `http://localhost:${server.address().port}`;

  const a = ioc(url, { transports: ['websocket'] });
  t.after(() => {
    a.close();
    manager.stopSweeper();
    io.close();
  });

  const res = await emit(a, 'room:join', { code: '000001', name: 'Ana', playerId: 'id-a' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'not_found');
});
