/* global io */
(() => {
  'use strict';

  // ===== Constantes =====
  const DECKS = [
    { id: 'fibonacci', name: 'Fibonacci (0, 1, 2, 3, 5, 8…)' },
    { id: 'fib-mod', name: 'Fibonacci modificado (½, 1, 2, 3, 5…)' },
    { id: 'tshirt', name: 'Camisetas (PP, P, M, G, GG, XG)' },
    { id: 'powers2', name: 'Potências de 2 (1, 2, 4, 8, 16…)' },
    { id: 'custom', name: 'Personalizado…' },
  ];
  const REPO_URL = 'https://github.com/machado2/planning-poker';

  // ===== Helpers =====
  const $ = (sel) => document.querySelector(sel);
  const LS = {
    get(k, d) {
      try { return JSON.parse(localStorage.getItem('pp:' + k)) ?? d; } catch { return d; }
    },
    set(k, v) {
      try { localStorage.setItem('pp:' + k, JSON.stringify(v)); } catch { /* sem storage */ }
    },
  };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const debounce = (fn, ms) => {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };
  const fmtCode = (c) => String(c).replace(/^(\d{3})(\d+)$/, '$1 $2');
  const fmtClock = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const fmtDur = (s) => (s < 60 ? `${s}s` : `${Math.round(s / 60)}min`);
  const fmtNum = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

  const PID = (() => {
    let id = LS.get('playerId', null);
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      LS.set('playerId', id);
    }
    return id;
  })();

  // ===== Elementos =====
  const els = {
    theme: $('#btn-theme'),
    home: $('#screen-home'),
    room: $('#screen-room'),
    inpName: $('#inp-name'),
    formJoin: $('#form-join'),
    inpCode: $('#inp-code'),
    btnJoin: $('#btn-join'),
    btnRejoin: $('#btn-rejoin'),
    rejoinCode: $('#rejoin-code'),
    formCreate: $('#form-create'),
    selDeck: $('#sel-deck'),
    customWrap: $('#custom-wrap'),
    inpCustom: $('#inp-custom'),
    btnCreate: $('#btn-create'),
    btnCode: $('#btn-code'),
    menuTimer: $('#menu-timer'),
    btnTimerCancel: $('#btn-timer-cancel'),
    btnPanel: $('#btn-panel'),
    btnLeave: $('#btn-leave'),
    connBanner: $('#conn-banner'),
    inpTopic: $('#inp-topic'),
    playersTop: $('#players-top'),
    playersBottom: $('#players-bottom'),
    table: $('#table'),
    tableContent: $('#table-content'),
    spectNote: $('#spect-note'),
    btnJoinVote: $('#btn-join-vote'),
    handWrap: $('#hand-wrap'),
    handLabel: $('#hand-label'),
    btnSpectate: $('#btn-spectate'),
    hand: $('#hand'),
    panel: $('#panel'),
    panelBackdrop: $('#panel-backdrop'),
    panelCode: $('#panel-code'),
    panelContent: $('#panel-content'),
    btnPanelClose: $('#btn-panel-close'),
    toasts: $('#toasts'),
    confetti: $('#confetti'),
    dlgConfirm: $('#dlg-confirm'),
    dlgConfirmText: $('#dlg-confirm-text'),
    dlgConfirmOk: $('#dlg-confirm-ok'),
    dlgConfirmCancel: $('#dlg-confirm-cancel'),
    dlgName: $('#dlg-name'),
    formRename: $('#form-rename'),
    dlgNameInput: $('#dlg-name-input'),
    dlgNameCancel: $('#dlg-name-cancel'),
  };

  // ===== Estado =====
  const store = {
    screen: 'home',
    name: LS.get('name', ''),
    code: null,
    room: null,
    everInRoom: false,
    connected: false,
    joining: false,
    panelOpen: false,
    confettiKey: null,
    timerSync: null, // { remaining, at } para corrigir diferença de relógio
  };
  let socket = null;

  const me = () => store.room?.players.find((p) => p.id === store.room.you) || null;
  const canControl = () => {
    const m = me();
    return !!store.room && (store.room.revealPolicy === 'anyone' || (m && m.isHost));
  };

  // ===== Toasts =====
  function toast(text, type = '') {
    const t = el('div', `toast ${type}`, text);
    els.toasts.appendChild(t);
    while (els.toasts.children.length > 4) els.toasts.firstChild.remove();
    setTimeout(() => t.classList.add('fade'), 3200);
    setTimeout(() => t.remove(), 3700);
  }

  const EVENT_TEXT = {
    join: (e) => `${e.name} entrou`,
    leave: (e) => `${e.name} saiu`,
    kick: (e) => `${e.name} foi removido da sala`,
    reveal: (e) =>
      e.how === 'auto' ? 'Todos votaram — cartas reveladas!'
      : e.how === 'timer' ? '⏱ Tempo esgotado — cartas reveladas'
      : `Cartas reveladas por ${e.name}`,
    reset: (e) => (e.name ? `Nova rodada iniciada por ${e.name}` : 'Nova rodada iniciada'),
    host: (e) => `👑 ${e.name} agora é quem modera`,
    deck: (e) => `${e.name} trocou o baralho`,
    timer: (e) => `⏱ Timer de ${fmtDur(e.seconds)} iniciado${e.name ? ` por ${e.name}` : ''}`,
    timer_cancel: () => 'Timer cancelado',
    timeout: () => '⏱ Tempo esgotado — ninguém votou',
  };

  // ===== Tema =====
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    LS.set('theme', t);
  }
  applyTheme(LS.get('theme', null) || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  els.theme.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  // ===== Clipboard =====
  async function copyText(text, msg) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = el('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast(msg);
  }
  const roomLink = () => `${location.origin}/${store.code}`;
  const copyLink = () => copyText(roomLink(), 'Link da sala copiado!');

  // ===== Socket =====
  function sock() {
    if (socket) return socket;
    socket = io();

    socket.on('connect', () => {
      store.connected = true;
      if (store.code && store.everInRoom) {
        const spec = me()?.spectator ?? false;
        socket.emit('room:join', { code: store.code, name: store.name, playerId: PID, spectator: spec }, (res) => {
          if (!res?.ok) {
            toast(res?.message || 'A sala não existe mais', 'err');
            goHome(false);
          }
        });
      }
      renderConn();
    });

    socket.on('disconnect', () => {
      store.connected = false;
      renderConn();
    });

    socket.on('room:state', (state) => {
      if (!store.code || state.code !== store.code) return;
      store.room = state;
      store.timerSync = state.timer ? { remaining: state.timer.remaining, at: Date.now() } : null;
      if (topicPending != null && (state.topic === cleanTopic(topicPending) || Date.now() - topicPendingAt > 3000)) {
        topicPending = null;
      }
      if (store.screen !== 'room') store.screen = 'room';
      render();
    });

    socket.on('room:events', (events) => {
      const myName = store.name;
      for (const e of events || []) {
        if (e.kind === 'join' && e.name === myName) continue;
        const fn = EVENT_TEXT[e.kind];
        if (fn) toast(fn(e));
      }
    });

    socket.on('room:kicked', () => {
      toast('Você foi removido da sala', 'err');
      goHome(false);
    });

    socket.on('room:error', (e) => toast(e?.message || 'Algo deu errado', 'err'));

    return socket;
  }

  // ===== Navegação =====
  function ensureName() {
    const name = els.inpName.value.replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!name) {
      toast('Primeiro diga seu nome 🙂', 'err');
      els.inpName.focus();
      return null;
    }
    store.name = name;
    LS.set('name', name);
    return name;
  }

  function setJoining(v) {
    store.joining = v;
    els.btnJoin.disabled = v;
    els.btnCreate.disabled = v;
    els.btnCreate.textContent = v ? 'Entrando…' : 'Criar sala';
  }

  function enterRoom(code, state) {
    store.code = code;
    store.room = state;
    store.everInRoom = true;
    store.screen = 'room';
    store.timerSync = state.timer ? { remaining: state.timer.remaining, at: Date.now() } : null;
    LS.set('lastCode', code);
    if (location.pathname !== `/${code}`) history.pushState({}, '', `/${code}`);
    render();
  }

  function joinRoom(code) {
    if (store.joining) return;
    if (!ensureName()) return;
    code = String(code).replace(/\D/g, '');
    if (code.length < 4) {
      toast('Código de sala inválido', 'err');
      els.inpCode.focus();
      return;
    }
    setJoining(true);
    sock().emit('room:join', { code, name: store.name, playerId: PID }, (res) => {
      setJoining(false);
      if (!res?.ok) {
        toast(res?.message || 'Não foi possível entrar', 'err');
        return;
      }
      enterRoom(res.code, res.state);
    });
  }

  function createRoom() {
    if (store.joining) return;
    if (!ensureName()) return;
    const deckId = els.selDeck.value;
    let customCards;
    if (deckId === 'custom') {
      customCards = els.inpCustom.value.split(',').map((s) => s.trim()).filter(Boolean);
      if (customCards.length < 2) {
        toast('Informe pelo menos 2 cartas separadas por vírgula', 'err');
        els.inpCustom.focus();
        return;
      }
    }
    setJoining(true);
    sock().emit('room:create', { name: store.name, playerId: PID, deckId, customCards }, (res) => {
      setJoining(false);
      if (!res?.ok) {
        toast(res?.message || 'Não foi possível criar a sala', 'err');
        return;
      }
      enterRoom(res.code, res.state);
      toast('Sala criada! Compartilhe o link com o time.');
    });
  }

  function goHome(emitLeave = true, push = true) {
    if (emitLeave && socket && store.code) socket.emit('room:leave');
    store.code = null;
    store.room = null;
    store.everInRoom = false;
    store.screen = 'home';
    store.panelOpen = false;
    if (push && location.pathname !== '/') history.pushState({}, '', '/');
    render();
  }

  // ===== Render raiz =====
  function render() {
    els.home.hidden = store.screen !== 'home';
    els.room.hidden = store.screen !== 'room';
    if (store.screen === 'home') renderHome();
    else if (store.room) renderRoom();
    renderConn();
  }

  function renderConn() {
    els.connBanner.hidden = store.connected || store.screen !== 'room' || !socket;
  }

  function renderHome() {
    document.title = 'Planning Poker';
    els.inpName.value ||= store.name;
    const last = LS.get('lastCode', null);
    els.btnRejoin.hidden = !last;
    if (last) els.rejoinCode.textContent = fmtCode(last);
  }

  // ===== Render da sala =====
  function renderRoom() {
    const st = store.room;
    const m = me();
    document.title = `Sala ${st.code} · Planning Poker`;
    els.btnCode.textContent = `⧉ ${fmtCode(st.code)}`;
    els.panelCode.textContent = fmtCode(st.code);
    if (document.activeElement !== els.inpTopic && topicPending == null) els.inpTopic.value = st.topic;
    els.btnTimerCancel.hidden = !st.timer;
    renderPlayers(st, m);
    renderCenter(st, m);
    renderHand(st, m);
    renderPanel(st, m);
    els.panel.classList.toggle('open', store.panelOpen);
    els.panelBackdrop.hidden = !store.panelOpen;
  }

  // --- Jogadores (atualização com chave para preservar animações) ---
  const playerEls = new Map();

  function buildPlayerEl(id) {
    const root = el('div', 'player');
    const slot = el('div', 'slot');
    const flip = el('div', 'flip');
    flip.append(el('div', 'face face-front'), el('div', 'face face-back'));
    slot.append(flip);
    const pname = el('div', 'pname');
    const nm = el('span', 'nm');
    nm.addEventListener('click', () => {
      if (root.dataset.you === '1') openRename();
    });
    pname.append(el('span', 'dot'), nm, el('span', 'badges'), el('span', 'you-tag'));
    root.append(slot, pname);
    playerEls.set(id, root);
    return root;
  }

  function renderPlayers(st, m) {
    const ids = new Set(st.players.map((p) => p.id));
    for (const [id, elx] of playerEls) {
      if (!ids.has(id)) {
        elx.remove();
        playerEls.delete(id);
      }
    }
    const topOrder = [];
    const bottomOrder = [];
    st.players.forEach((p, i) => {
      const root = playerEls.get(p.id) || buildPlayerEl(p.id);
      const isYou = p.id === st.you;
      root.dataset.you = isYou ? '1' : '0';
      root.classList.toggle('offline', !p.connected);
      root.title = p.connected ? '' : `${p.name} está desconectado`;

      const slot = root.querySelector('.slot');
      const flip = root.querySelector('.flip');
      slot.classList.toggle('spec-slot', p.spectator);
      slot.classList.toggle('voted', !p.spectator && p.hasVoted);
      const flipped = st.revealed && !p.spectator;
      slot.classList.toggle('flipped', flipped);
      slot.classList.toggle('novote', st.revealed && !p.hasVoted);
      flip.style.transitionDelay = flipped ? `${Math.min(i, 12) * 70}ms` : '0ms';
      root.querySelector('.face-front').textContent = p.spectator ? '👁' : '';
      root.querySelector('.face-back').textContent = p.spectator ? '' : p.vote ?? '—';

      const nm = root.querySelector('.nm');
      nm.textContent = p.name;
      nm.classList.toggle('is-you', isYou);
      nm.title = isYou ? 'Clique para mudar seu nome' : p.name;
      root.querySelector('.badges').textContent = `${p.isHost ? '👑' : ''}${p.spectator ? '👁' : ''}`;
      root.querySelector('.you-tag').textContent = isYou ? '(você)' : '';

      (i % 2 === 0 ? topOrder : bottomOrder).push(root);
    });
    orderRow(els.playersTop, topOrder);
    orderRow(els.playersBottom, bottomOrder);
  }

  // Move nós apenas quando a posição muda, para não reiniciar transições CSS
  function orderRow(row, desired) {
    desired.forEach((node, i) => {
      if (row.children[i] !== node) row.insertBefore(node, row.children[i] || null);
    });
    while (row.children.length > desired.length) row.lastChild.remove();
  }

  // --- Centro da mesa ---
  let centerKey = '';

  function renderCenter(st, m) {
    const voters = st.players.filter((p) => !p.spectator && p.connected);
    const votedActive = voters.filter((p) => p.hasVoted);
    const totalVotes = st.players.filter((p) => !p.spectator && p.hasVoted).length;
    const missing = voters.filter((p) => !p.hasVoted).map((p) => p.name);
    const ctrl = canControl();

    const key = JSON.stringify([
      st.revealed, st.round, st.autoReveal, ctrl, st.players.length,
      voters.length, votedActive.length, totalVotes, st.timer?.endsAt ?? 0,
      st.revealed ? st.players.map((p) => `${p.id}:${p.vote}`) : null,
    ]);
    if (key === centerKey) return;
    centerKey = key;

    const c = els.tableContent;
    c.textContent = '';
    let consensusNow = false;

    if (st.revealed) {
      const votes = st.players.filter((p) => p.vote != null).map((p) => p.vote);
      const stats = computeStats(votes);
      consensusNow = stats.consensus;

      if (stats.consensus) c.append(el('div', 'consensus', '🎉 Consenso!'));

      const row = el('div', 'stats');
      if (stats.avg != null) {
        row.append(stat('Média', fmtNum(stats.avg), true), stat('Mediana', fmtNum(stats.median)));
      } else if (stats.mode != null) {
        row.append(stat('Mais votado', stats.mode, true));
      }
      if (votes.length >= 2) row.append(stat('Concordância', `${Math.round(stats.agreement * 100)}%`));
      row.append(stat('Votos', String(votes.length)));
      c.append(row);

      if (stats.dist.length) {
        const dist = el('div', 'dist');
        for (const [value, count] of stats.dist) {
          const item = el('div', 'dist-item');
          item.append(el('div', 'mini-card', value), el('div', 'dist-count', `×${count}`));
          dist.append(item);
        }
        c.append(dist);
      }

      if (ctrl) {
        const btn = el('button', 'btn', 'Nova rodada');
        btn.addEventListener('click', () => socket.emit('room:reset', {}));
        c.append(btn);
      } else {
        c.append(el('div', 'waiting-host', 'Esperando quem modera iniciar a nova rodada…'));
      }
    } else if (st.players.length === 1) {
      const inv = el('div', 'invite');
      inv.append(el('p', null, 'Convide o time para começar 👇'));
      const btn = el('button', 'ghost-btn', '⧉ Copiar link da sala');
      btn.addEventListener('click', copyLink);
      inv.append(btn);
      c.append(inv);
    } else {
      const prog = el('div', 'progress', `${votedActive.length}/${voters.length} votaram`);
      if (missing.length) prog.title = `Faltam: ${missing.join(', ')}`;
      c.append(prog);
      if (st.autoReveal && voters.length >= 2) {
        c.append(el('div', 'auto-hint', 'as cartas viram sozinhas quando todos votarem'));
      }

      if (st.timer) {
        const chip = el('div', 'timer-chip');
        const txt = el('span', null, '–:––');
        txt.id = 'timer-text';
        chip.append('⏱ ', txt);
        if (ctrl) {
          const cancel = el('button', null, '✕');
          cancel.title = 'Cancelar timer';
          cancel.addEventListener('click', () => socket.emit('room:timer', { seconds: null }));
          chip.append(cancel);
        }
        c.append(chip);
        tickTimer();
      }

      if (ctrl) {
        const btn = el('button', 'btn btn-big', 'Revelar cartas');
        btn.disabled = totalVotes === 0;
        btn.title = totalVotes === 0 ? 'Ninguém votou ainda' : '';
        btn.addEventListener('click', () => socket.emit('room:reveal', {}));
        c.append(btn);
      } else {
        c.append(el('div', 'waiting-host', 'Quem modera revela as cartas'));
      }
    }

    els.table.classList.toggle('consensus-glow', st.revealed && consensusNow);
    const ckey = `${st.code}:${st.round}`;
    if (st.revealed && consensusNow && store.confettiKey !== ckey) {
      store.confettiKey = ckey;
      setTimeout(confettiBurst, 650); // espera as cartas virarem
    }
  }

  function stat(label, value, main = false) {
    const s = el('div', `stat${main ? ' main' : ''}`);
    s.append(el('small', null, label), el('span', 'stat-val', value));
    return s;
  }

  // --- Mão ---
  let handKey = '';

  function renderHand(st, m) {
    const spectator = !!m?.spectator;
    els.spectNote.hidden = !spectator;
    els.handWrap.hidden = spectator;
    if (spectator) return;

    const key = st.deck.join('¦');
    if (key !== handKey) {
      handKey = key;
      els.hand.textContent = '';
      for (const v of st.deck) {
        const btn = el('button', 'card');
        btn.type = 'button';
        btn.dataset.v = v;
        btn.setAttribute('role', 'option');
        const center = el('span', null, v);
        const c1 = el('span', 'corner', v);
        const c2 = el('span', 'corner br', v);
        btn.append(c1, center, c2);
        btn.addEventListener('click', () => onCardClick(v));
        els.hand.appendChild(btn);
      }
    }
    for (const btn of els.hand.children) {
      const selected = m?.vote != null && btn.dataset.v === m.vote;
      btn.classList.toggle('selected', selected);
      btn.classList.toggle('muted', st.revealed);
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    els.handLabel.textContent = st.revealed
      ? 'Cartas reveladas'
      : m?.vote != null
        ? `Seu voto: ${m.vote} — clique de novo para limpar`
        : 'Escolha sua carta';
  }

  function onCardClick(v) {
    const st = store.room;
    const m = me();
    if (!st || !m || m.spectator) return;
    if (st.revealed) {
      toast('Inicie uma nova rodada para votar de novo');
      return;
    }
    const value = m.vote === v ? null : v;
    m.vote = value;
    m.hasVoted = value != null;
    render(); // otimista; o servidor confirma em seguida
    socket.emit('player:vote', { value });
  }

  // --- Painel lateral ---
  let panelKey = '';

  function renderPanel(st, m) {
    const ae = document.activeElement;
    if (els.panel.contains(ae) && (ae.tagName === 'SELECT' || (ae.tagName === 'INPUT' && ae.type === 'text'))) {
      return; // não recriar enquanto o usuário edita campos do painel
    }
    const isHost = !!m?.isHost;
    const host = st.players.find((p) => p.isHost);
    const hostOffline = !host || !host.connected;
    const key = JSON.stringify([
      isHost, hostOffline, st.deckId, st.customCards, st.autoReveal, st.revealPolicy, st.history.length,
      st.players.map((p) => [p.id, p.name, p.connected, p.spectator, p.isHost]),
    ]);
    if (key === panelKey) return;
    panelKey = key;

    const c = els.panelContent;
    c.textContent = '';

    // Convite
    {
      const sec = el('section', 'p-section');
      sec.append(el('h3', 'p-title', 'Convide o time'));
      const row = el('div', 'copy-row');
      const b1 = el('button', 'btn', '⧉ Copiar link da sala');
      b1.addEventListener('click', copyLink);
      const b2 = el('button', 'ghost-btn', `Copiar código · ${fmtCode(st.code)}`);
      b2.addEventListener('click', () => copyText(st.code, 'Código copiado!'));
      row.append(b1, b2);
      sec.append(row);
      c.append(sec);
    }

    // Configurações
    {
      const sec = el('section', 'p-section');
      sec.append(el('h3', 'p-title', 'Configurações'));

      const deckField = el('label', 'field');
      deckField.append(el('span', null, 'Baralho'));
      const sel = el('select');
      for (const d of DECKS) {
        const opt = el('option', null, d.name);
        opt.value = d.id;
        sel.append(opt);
      }
      sel.value = st.deckId;
      sel.disabled = !isHost;
      sel.addEventListener('change', () => {
        if (sel.value === 'custom') {
          panelKey = '';
          renderCustomEditor(sec, st, true);
        } else {
          socket.emit('room:deck', { deckId: sel.value });
        }
      });
      deckField.append(sel);
      sec.append(deckField);

      if (st.deckId === 'custom') renderCustomEditor(sec, st, isHost);

      sec.append(
        switchRow('Revelar sozinho quando todos votarem', st.autoReveal, !isHost, (v) =>
          socket.emit('room:settings', { autoReveal: v })
        ),
        switchRow('Só quem modera revela e reinicia', st.revealPolicy === 'host', !isHost, (v) =>
          socket.emit('room:settings', { revealPolicy: v ? 'host' : 'anyone' })
        )
      );
      if (!isHost) sec.append(el('p', 'p-hint', 'Somente quem modera (👑) altera as configurações.'));
      c.append(sec);
    }

    // Participantes
    {
      const sec = el('section', 'p-section');
      sec.append(el('h3', 'p-title', `Participantes (${st.players.length})`));

      if (hostOffline && m) {
        const claim = el('button', 'btn btn-small', '👑 Assumir moderação');
        claim.style.marginBottom = '8px';
        claim.addEventListener('click', () => socket.emit('room:claimHost', {}));
        sec.append(claim, el('p', 'p-hint', 'Quem modera está offline.'));
      }

      for (const p of st.players) {
        const row = el('div', `p-player-row${p.connected ? '' : ' offline'}`);
        row.append(el('span', 'dot'));
        const nm = el('span', 'nm', `${p.name}${p.id === st.you ? ' (você)' : ''}`);
        row.append(nm, el('span', 'badges', `${p.isHost ? '👑' : ''}${p.spectator ? '👁' : ''}`));
        const actions = el('div', 'row-actions');
        if (p.id === st.you) {
          const edit = el('button', null, '✏️');
          edit.title = 'Mudar meu nome';
          edit.addEventListener('click', openRename);
          actions.append(edit);
        } else if (isHost) {
          const crown = el('button', null, '👑');
          crown.title = `Passar a moderação para ${p.name}`;
          crown.addEventListener('click', async () => {
            if (await confirmDlg(`Passar a moderação para ${p.name}?`, 'Transferir')) {
              socket.emit('room:transferHost', { playerId: p.id });
            }
          });
          const kick = el('button', 'danger', '✕');
          kick.title = `Remover ${p.name} da sala`;
          kick.addEventListener('click', async () => {
            if (await confirmDlg(`Remover ${p.name} da sala?`, 'Remover')) {
              socket.emit('room:kick', { playerId: p.id });
            }
          });
          actions.append(crown, kick);
        }
        row.append(actions);
        sec.append(row);
      }
      c.append(sec);
    }

    // Histórico
    {
      const sec = el('section', 'p-section');
      sec.append(el('h3', 'p-title', `Histórico (${st.history.length})`));
      if (!st.history.length) {
        sec.append(el('p', 'p-hint', 'As rodadas reveladas aparecem aqui.'));
      } else {
        for (const h of [...st.history].reverse()) {
          const item = el('details', 'hist-item');
          const sum = el('summary');
          sum.append(el('span', 'hist-round', `#${h.round}`));
          sum.append(el('span', `hist-topic${h.topic ? '' : ' none'}`, h.topic || 'sem descrição'));
          const stats = computeStats(h.votes.map((v) => v.vote));
          sum.append(el('span', 'hist-avg', stats.avg != null ? `média ${fmtNum(stats.avg)}` : stats.mode ?? ''));
          item.append(sum);
          item.append(el('div', 'hist-votes', h.votes.map((v) => `${v.name}: ${v.vote}`).join(' · ') || '—'));
          sec.append(item);
        }
      }
      c.append(sec);
    }

    // Sobre
    {
      const sec = el('section', 'p-section');
      sec.append(
        el('h3', 'p-title', 'Sobre'),
        el('p', 'p-hint', 'Planning Poker é gratuito e de código aberto.')
      );
      const source = el('a', 'source-link', 'Ver código no GitHub ↗');
      source.href = REPO_URL;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.setAttribute('aria-label', 'Ver código no GitHub (abre em nova aba)');
      sec.append(source);
      c.append(sec);
    }
  }

  function renderCustomEditor(sec, st, editable) {
    const row = el('div', 'apply-row');
    const inp = el('input');
    inp.placeholder = 'ex.: 1, 2, 3, 5, 8';
    inp.value = (st.customCards || []).join(', ');
    inp.maxLength = 200;
    inp.disabled = !editable;
    const apply = el('button', 'btn btn-small', 'Aplicar');
    apply.disabled = !editable;
    apply.addEventListener('click', () => {
      const cards = inp.value.split(',').map((s) => s.trim()).filter(Boolean);
      if (cards.length < 2) {
        toast('Informe pelo menos 2 cartas', 'err');
        return;
      }
      socket.emit('room:deck', { deckId: 'custom', customCards: cards });
    });
    row.append(inp, apply);
    sec.append(row);
  }

  function switchRow(label, checked, disabled, onChange) {
    const row = el('label', 'switch-row');
    row.append(el('span', null, label));
    const input = el('input', 'switch');
    input.type = 'checkbox';
    input.checked = checked;
    input.disabled = disabled;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(input);
    return row;
  }

  // ===== Timer =====
  setInterval(() => {
    const st = store.room;
    if (!st?.timer || !store.timerSync || store.screen !== 'room') return;
    const remaining = store.timerSync.remaining - (Date.now() - store.timerSync.at);
    const txt = $('#timer-text');
    if (txt) txt.textContent = fmtClock(remaining);
    const chip = els.tableContent.querySelector('.timer-chip');
    if (chip) chip.classList.toggle('urgent', remaining < 10500 && remaining > 0);
  }, 300);

  function tickTimer() {
    const st = store.room;
    if (!st?.timer || !store.timerSync) return;
    const remaining = store.timerSync.remaining - (Date.now() - store.timerSync.at);
    const txt = $('#timer-text');
    if (txt) txt.textContent = fmtClock(remaining);
  }

  // ===== Estatísticas =====
  function numVal(v) {
    if (v === '½') return 0.5;
    const n = parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(n) && /^[\d.,]+$/.test(String(v)) ? n : null;
  }

  function computeStats(votes) {
    const nums = votes.map(numVal).filter((n) => n != null);
    const counts = new Map();
    for (const v of votes) counts.set(v, (counts.get(v) || 0) + 1);
    let mode = null;
    let modeCount = 0;
    for (const [v, c] of counts) {
      if (c > modeCount) { mode = v; modeCount = c; }
    }
    let avg = null;
    let median = null;
    if (nums.length) {
      avg = nums.reduce((a, b) => a + b, 0) / nums.length;
      const sorted = [...nums].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
    const dist = [...counts.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      const na = numVal(a[0]);
      const nb = numVal(b[0]);
      if (na != null && nb != null) return na - nb;
      return String(a[0]).localeCompare(String(b[0]));
    });
    return {
      avg,
      median,
      mode,
      agreement: votes.length ? modeCount / votes.length : 0,
      consensus: votes.length >= 2 && counts.size === 1,
      dist,
    };
  }

  // ===== Confete =====
  function confettiBurst() {
    const canvas = els.confetti;
    const ctx = canvas.getContext('2d');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const colors = ['#2cc488', '#e6b422', '#e74c3c', '#3498db', '#ffffff', '#9b59b6'];
    const parts = Array.from({ length: 160 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.4,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 2.4,
      vy: 2.2 + Math.random() * 3.4,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.25,
      color: colors[(Math.random() * colors.length) | 0],
    }));
    const start = performance.now();
    function frame(now) {
      const t = now - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, Math.min(1, (3000 - t) / 800));
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (t < 3000) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(frame);
  }

  // ===== Diálogos =====
  function confirmDlg(text, okLabel = 'Confirmar') {
    els.dlgConfirmText.textContent = text;
    els.dlgConfirmOk.textContent = okLabel;
    els.dlgConfirm.showModal();
    return new Promise((resolve) => {
      const done = (v) => {
        els.dlgConfirm.close();
        els.dlgConfirmOk.onclick = els.dlgConfirmCancel.onclick = null;
        resolve(v);
      };
      els.dlgConfirmOk.onclick = () => done(true);
      els.dlgConfirmCancel.onclick = () => done(false);
      els.dlgConfirm.oncancel = () => done(false);
    });
  }

  function openRename() {
    els.dlgNameInput.value = store.name;
    els.dlgName.showModal();
    els.dlgNameInput.select();
  }

  els.formRename.addEventListener('submit', () => {
    const name = els.dlgNameInput.value.replace(/\s+/g, ' ').trim().slice(0, 24);
    if (!name) return;
    store.name = name;
    LS.set('name', name);
    els.inpName.value = name;
    if (socket && store.code) socket.emit('player:name', { name });
  });
  els.dlgNameCancel.addEventListener('click', () => els.dlgName.close());

  // ===== Ligações de eventos =====
  els.formJoin.addEventListener('submit', (e) => {
    e.preventDefault();
    joinRoom(els.inpCode.value);
  });
  els.formCreate.addEventListener('submit', (e) => {
    e.preventDefault();
    createRoom();
  });
  els.inpCode.addEventListener('input', () => {
    els.inpCode.value = els.inpCode.value.replace(/[^\d\s]/g, '').slice(0, 9);
  });
  els.inpName.addEventListener('change', () => {
    const n = els.inpName.value.replace(/\s+/g, ' ').trim().slice(0, 24);
    if (n) {
      store.name = n;
      LS.set('name', n);
    }
  });
  els.selDeck.addEventListener('change', () => {
    els.customWrap.hidden = els.selDeck.value !== 'custom';
  });
  els.btnRejoin.addEventListener('click', () => {
    const last = LS.get('lastCode', null);
    if (last) joinRoom(last);
  });

  els.btnCode.addEventListener('click', copyLink);
  els.btnLeave.addEventListener('click', () => goHome(true));
  els.btnPanel.addEventListener('click', () => {
    store.panelOpen = !store.panelOpen;
    render();
  });
  els.btnPanelClose.addEventListener('click', () => {
    store.panelOpen = false;
    render();
  });
  els.panelBackdrop.addEventListener('click', () => {
    store.panelOpen = false;
    render();
  });
  els.panel.addEventListener('focusout', () => {
    setTimeout(() => {
      if (store.screen === 'room' && store.room) {
        panelKey = '';
        renderPanel(store.room, me());
      }
    }, 50);
  });

  els.btnSpectate.addEventListener('click', () => socket?.emit('player:spectator', { spectator: true }));
  els.btnJoinVote.addEventListener('click', () => socket?.emit('player:spectator', { spectator: false }));

  // O texto digitado fica "pendente" até o servidor confirmar, para que um
  // estado que chegue durante o debounce não apague o que o usuário escreveu.
  let topicPending = null;
  let topicPendingAt = 0;
  const cleanTopic = (s) => String(s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);
  const emitTopic = debounce(() => {
    if (topicPending != null && socket && store.code) socket.emit('room:topic', { topic: topicPending });
  }, 350);
  els.inpTopic.addEventListener('input', () => {
    topicPending = els.inpTopic.value;
    topicPendingAt = Date.now();
    emitTopic();
  });

  els.menuTimer.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-seconds]');
    if (!btn) return;
    els.menuTimer.removeAttribute('open');
    if (!socket || !store.code) return;
    const s = Number(btn.dataset.seconds);
    socket.emit('room:timer', { seconds: s > 0 ? s : null });
  });

  document.addEventListener('click', (e) => {
    if (els.menuTimer.hasAttribute('open') && !els.menuTimer.contains(e.target)) {
      els.menuTimer.removeAttribute('open');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.menuTimer.removeAttribute('open');
      if (store.panelOpen) {
        store.panelOpen = false;
        render();
      }
    }
  });

  window.addEventListener('popstate', () => {
    const m = location.pathname.match(/^\/(\d{4,9})$/);
    if (store.screen === 'room') {
      if (!m || m[1] !== store.code) goHome(true, false);
    } else if (m && store.name) {
      joinRoom(m[1]);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && socket && !socket.connected) socket.connect();
  });

  // ===== Inicialização =====
  function init() {
    for (const d of DECKS) {
      const opt = el('option', null, d.name);
      opt.value = d.id;
      els.selDeck.append(opt);
    }
    els.inpName.value = store.name;

    const m = location.pathname.match(/^\/(\d{4,9})$/);
    if (m) {
      els.inpCode.value = m[1];
      if (store.name) {
        joinRoom(m[1]);
      } else {
        toast(`Diga seu nome para entrar na sala ${fmtCode(m[1])}`);
        els.inpName.focus();
      }
    } else {
      (store.name ? els.inpCode : els.inpName).focus();
    }
    render();
  }

  init();
})();
