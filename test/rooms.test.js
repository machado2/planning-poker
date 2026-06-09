'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RoomManager, RoomError, GRACE_DISCONNECT_MS, EMPTY_ROOM_TTL_MS, RECENT_DISCONNECT_MS } = require('../server/rooms');

function setup({ players = 2, deckId = 'fibonacci' } = {}) {
  const events = [];
  const m = new RoomManager({ onChange: (room, evs) => events.push(...evs) });
  const room = m.create({ deckId });
  const ids = [];
  for (let i = 1; i <= players; i++) {
    const id = `p${i}`;
    m.join(room.code, { playerId: id, name: `Jogador ${i}`, socketId: `s${i}` });
    ids.push(id);
  }
  return { m, room, ids, events };
}

test('cria sala com código de 6 dígitos e baralho com cartas especiais', () => {
  const { room } = setup({ players: 0 });
  assert.match(room.code, /^\d{6}$/);
  assert.ok(room.deck.includes('?'));
  assert.ok(room.deck.includes('☕'));
  assert.ok(room.deck.includes('13'));
});

test('primeiro a entrar vira moderador', () => {
  const { room } = setup();
  assert.equal(room.hostId, 'p1');
});

test('votos ficam ocultos para os outros até a revelação', () => {
  const { m, room } = setup();
  m.vote(room, 'p1', '5');

  const viewP2 = m.serialize(room, 'p2');
  const p1FromP2 = viewP2.players.find((p) => p.id === 'p1');
  assert.equal(p1FromP2.hasVoted, true);
  assert.equal(p1FromP2.vote, null);

  const viewP1 = m.serialize(room, 'p1');
  assert.equal(viewP1.players.find((p) => p.id === 'p1').vote, '5');
});

test('revelação automática quando todos os ativos votaram', () => {
  const { m, room } = setup();
  m.vote(room, 'p1', '5');
  assert.equal(room.revealed, false);
  m.vote(room, 'p2', '8');
  assert.equal(room.revealed, true);

  const view = m.serialize(room, 'p2');
  assert.equal(view.players.find((p) => p.id === 'p1').vote, '5');
});

test('revelação automática não dispara com apenas 1 votante', () => {
  const { m, room } = setup({ players: 1 });
  m.vote(room, 'p1', '5');
  assert.equal(room.revealed, false);
});

test('revelação automática ignora espectadores', () => {
  const { m, room } = setup({ players: 3 });
  m.setSpectator(room, 'p3', true);
  m.vote(room, 'p1', '5');
  m.vote(room, 'p2', '5');
  assert.equal(room.revealed, true);
});

test('revelação automática pode ser desligada', () => {
  const { m, room } = setup();
  m.setSettings(room, 'p1', { autoReveal: false });
  m.vote(room, 'p1', '5');
  m.vote(room, 'p2', '8');
  assert.equal(room.revealed, false);
  m.reveal(room, 'p2');
  assert.equal(room.revealed, true);
});

test('desconexão recente (F5) ainda conta como ativo e segura a revelação', () => {
  const { m, room } = setup({ players: 3 });
  m.vote(room, 'p1', '5');
  m.vote(room, 'p2', '5');
  m.disconnectSocket(room.code, 'p3', 's3');
  assert.equal(room.revealed, false, 'não revela durante um refresh');

  room.players.get('p3').disconnectedAt = Date.now() - RECENT_DISCONNECT_MS - 1000;
  m.sweep();
  assert.equal(room.revealed, true, 'revela quando a desconexão deixa de ser recente');
});

test('revelar grava histórico e bloqueia novos votos', () => {
  const { m, room } = setup();
  m.setTopic(room, 'p1', 'História X');
  m.vote(room, 'p1', '5');
  m.vote(room, 'p2', '8');
  assert.equal(room.history.length, 1);
  assert.equal(room.history[0].topic, 'História X');
  assert.deepEqual(
    room.history[0].votes.map((v) => v.vote).sort(),
    ['5', '8']
  );
  assert.throws(() => m.vote(room, 'p1', '3'), (e) => e.code === 'revealed');
});

test('nova rodada limpa votos, mantém o tópico e incrementa a rodada', () => {
  const { m, room } = setup();
  m.setTopic(room, 'p1', 'História X');
  m.vote(room, 'p1', '5');
  m.vote(room, 'p2', '8');
  m.reset(room, 'p1');
  assert.equal(room.revealed, false);
  assert.equal(room.round, 2);
  assert.equal(room.topic, 'História X');
  assert.ok([...room.players.values()].every((p) => p.vote === null));
});

test('voto inválido e voto de espectador são rejeitados', () => {
  const { m, room } = setup();
  assert.throws(() => m.vote(room, 'p1', '99'), (e) => e.code === 'bad_vote');
  m.setSpectator(room, 'p1', true);
  assert.throws(() => m.vote(room, 'p1', '5'), (e) => e.code === 'spectator');
});

test('virar espectador limpa o próprio voto', () => {
  const { m, room } = setup({ players: 3 });
  m.vote(room, 'p1', '5');
  m.setSpectator(room, 'p1', true);
  assert.equal(room.players.get('p1').vote, null);
});

test('revelar sem nenhum voto é rejeitado', () => {
  const { m, room } = setup();
  assert.throws(() => m.reveal(room, 'p1'), (e) => e.code === 'no_votes');
});

test('política "somente moderador" bloqueia revelar/resetar de outros', () => {
  const { m, room } = setup();
  m.setSettings(room, 'p1', { revealPolicy: 'host' });
  m.vote(room, 'p2', '5');
  assert.throws(() => m.reveal(room, 'p2'), (e) => e.code === 'forbidden');
  assert.throws(() => m.reset(room, 'p2'), (e) => e.code === 'forbidden');
  m.reveal(room, 'p1');
  assert.equal(room.revealed, true);
});

test('apenas moderador altera configurações, baralho e remove pessoas', () => {
  const { m, room } = setup();
  assert.throws(() => m.setSettings(room, 'p2', { autoReveal: false }), (e) => e.code === 'forbidden');
  assert.throws(() => m.setDeck(room, 'p2', 'tshirt'), (e) => e.code === 'forbidden');
  assert.throws(() => m.kick(room, 'p2', 'p1'), (e) => e.code === 'forbidden');
});

test('trocar baralho limpa votos que não existem no novo baralho', () => {
  const { m, room } = setup();
  m.setSettings(room, 'p1', { autoReveal: false });
  m.vote(room, 'p1', '13');
  m.vote(room, 'p2', '?');
  m.setDeck(room, 'p1', 'tshirt');
  assert.equal(room.players.get('p1').vote, null);
  assert.equal(room.players.get('p2').vote, '?', 'cartas especiais existem em todos os baralhos');
});

test('baralho personalizado: limpa, deduplica e valida', () => {
  const { m } = setup({ players: 0 });
  const room = m.create({ deckId: 'custom', customCards: [' 1 ', '2', '2', '', 'XGGGGGGGGGG'] });
  assert.deepEqual(room.deck, ['1', '2', 'XGGGGGGG', '?', '☕']);
  assert.throws(() => m.create({ deckId: 'custom', customCards: ['1'] }), (e) => e.code === 'bad_deck');
});

test('kick remove o jogador e devolve seus sockets', () => {
  const { m, room } = setup();
  const res = m.kick(room, 'p1', 'p2');
  assert.deepEqual(res.socketIds, ['s2']);
  assert.equal(room.players.has('p2'), false);
});

test('saída do moderador transfere para um jogador conectado', () => {
  const { m, room } = setup({ players: 3 });
  m.disconnectSocket(room.code, 'p2', 's2');
  m.leave(room.code, 'p1');
  assert.equal(room.hostId, 'p3', 'pula o desconectado e escolhe o conectado');
});

test('assumir moderação só funciona com o moderador offline', () => {
  const { m, room } = setup();
  assert.throws(() => m.claimHost(room, 'p2'), (e) => e.code === 'host_online');
  m.disconnectSocket(room.code, 'p1', 's1');
  m.claimHost(room, 'p2');
  assert.equal(room.hostId, 'p2');
});

test('transferir moderação', () => {
  const { m, room } = setup();
  m.transferHost(room, 'p1', 'p2');
  assert.equal(room.hostId, 'p2');
});

test('timer revela quando expira se houver votos', () => {
  const { m, room } = setup();
  m.vote(room, 'p1', '5');
  m.startTimer(room, 'p1', 60);
  assert.ok(room.timer);
  assert.ok(room.timer.endsAt > Date.now());
  m._onTimerEnd(room);
  assert.equal(room.revealed, true);
  assert.equal(room.timer, null);
});

test('timer sem votos apenas expira sem revelar', () => {
  const { m, room } = setup();
  m.startTimer(room, 'p1', 60);
  m._onTimerEnd(room);
  assert.equal(room.revealed, false);
});

test('cancelar timer', () => {
  const { m, room } = setup();
  m.startTimer(room, 'p1', 60);
  m.cancelTimer(room, 'p1');
  assert.equal(room.timer, null);
});

test('sweep remove jogadores offline após o período de tolerância', () => {
  const { m, room } = setup({ players: 3 });
  m.disconnectSocket(room.code, 'p3', 's3');
  m.sweep(Date.now() + GRACE_DISCONNECT_MS + 1000);
  assert.equal(room.players.has('p3'), false);
  assert.equal(room.players.size, 2);
});

test('sweep apaga sala vazia depois do TTL', () => {
  const { m, room } = setup();
  m.disconnectSocket(room.code, 'p1', 's1');
  m.disconnectSocket(room.code, 'p2', 's2');
  m.sweep(Date.now() + GRACE_DISCONNECT_MS + 1000);
  assert.equal(room.players.size, 0);
  m.sweep(Date.now() + EMPTY_ROOM_TTL_MS + 1000);
  assert.equal(m.rooms.has(room.code), false);
});

test('reconexão preserva voto e identidade', () => {
  const { m, room } = setup();
  m.vote(room, 'p1', '5');
  m.disconnectSocket(room.code, 'p1', 's1');
  const { rejoined, player } = m.join(room.code, { playerId: 'p1', name: 'Jogador 1', socketId: 's1b' });
  assert.equal(rejoined, true);
  assert.equal(player.vote, '5');
  assert.equal(room.players.size, 2);
});

test('nomes e tópicos são higienizados', () => {
  const { m, room } = setup({ players: 0 });
  const { player } = m.join(room.code, { playerId: 'x', name: '  Ana   Maria  ', socketId: 's' });
  assert.equal(player.name, 'Ana Maria');
  assert.throws(
    () => m.join(room.code, { playerId: 'y', name: '   ', socketId: 's2' }),
    (e) => e.code === 'bad_name'
  );
  m.setTopic(room, 'x', 'a'.repeat(500));
  assert.equal(room.topic.length, 200);
});

test('sala inexistente', () => {
  const { m } = setup({ players: 0 });
  assert.throws(() => m.join('000000', { playerId: 'x', name: 'Ana' }), (e) => e.code === 'not_found');
});
