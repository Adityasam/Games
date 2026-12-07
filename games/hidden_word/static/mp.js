// Versus: create/join with a code, ready check, live race on the same word, leaderboards.
// The server (multiplayer.py) keeps the clock, the answer and the scores; this page polls it every second.
// UI: board, keyboard, animations and dialogs shared by game.js.
export function initVersus(UI) {
  const { rows, L, T } = UI;
  const $ = s => document.querySelector(s);
  const SESSION = 'versus', NAME = 'versus-name';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = sec => { sec = Math.max(0, Math.floor(sec)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
  const MEDAL = ['🥇', '🥈', '🥉'];
  // only touch the DOM when something changed, so buttons aren't replaced under the user's finger
  const setHTML = (el, html) => { if (el.innerHTML !== html) el.innerHTML = html; };

  let session = UI.store.get(SESSION, null);  // { code, token }
  let st = null;              // last state from the server
  let offset = 0;             // server clock - local clock (ms)
  let pollTimer = null, inflight = false;
  let current = '', busy = false;
  let mine = [];              // my guesses this word; only ever grows (a slow poll can't take guesses back)
  let roundShown = 0;         // round whose board is on screen
  let resultsShownFor = '';   // "round:state" whose leaderboard was opened automatically
  let lobbyDismissed = false;
  const serverNow = () => (Date.now() + offset) / 1000;

  async function api(path, opts = {}) {
    const res = await fetch(UI.api + path, {
      method: opts.body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty */ }
    return { ok: res.ok, status: res.status, data };
  }

  // ---------------- setup: name + create / join ----------------
  function openSetup(code = '') {
    $('#mp-name').value = UI.store.get(NAME, '') || '';
    if (code) $('#mp-code').value = code.toUpperCase();
    $('#mp-error').textContent = '';
    UI.openModal('#modal-mp');
    setTimeout(() => ($('#mp-name').value ? (code ? $('#mp-join') : $('#mp-create')) : $('#mp-name')).focus(), 50);
  }
  function nameOrError() {
    const name = $('#mp-name').value.trim().replace(/\s+/g, ' ');
    if (!name) { $('#mp-error').textContent = 'Enter your name first.'; $('#mp-name').focus(); return null; }
    UI.store.set(NAME, name);   // remembered, but always shown so it can be changed
    return name;
  }
  async function create() {
    const name = nameOrError(); if (!name) return;
    $('#mp-create').disabled = true;
    const r = await api('/create', { body: { name, rounds: +$('#mp-rounds').value } }).catch(() => ({ ok: false, data: {} }));
    $('#mp-create').disabled = false;
    if (!r.ok) { $('#mp-error').textContent = r.data.error || 'Could not create the game. Try again.'; return; }
    start({ code: r.data.code, token: r.data.token });
  }
  async function join() {
    const name = nameOrError(); if (!name) return;
    const code = $('#mp-code').value.trim().toUpperCase();
    if (code.length !== 4) { $('#mp-error').textContent = 'The game code has 4 characters.'; $('#mp-code').focus(); return; }
    $('#mp-join').disabled = true;
    const r = await api('/join', { body: { name, code } }).catch(() => ({ ok: false, data: {} }));
    $('#mp-join').disabled = false;
    if (!r.ok) { $('#mp-error').textContent = r.data.error || 'Could not join. Check the code.'; return; }
    start({ code: r.data.code, token: r.data.token });
  }

  // ---------------- session lifecycle ----------------
  function start(s) {
    session = s;
    UI.store.set(SESSION, s);
    $('#mp-bar').hidden = false;
    UI.setInputHandler(onKey);
    UI.clearToasts();
    UI.closeModals();
    roundShown = 0; resultsShownFor = ''; lobbyDismissed = false; st = null;
    clearBoard();
    if (history.replaceState && location.search) history.replaceState(null, '', location.pathname);
    refresh();
    clearInterval(pollTimer);
    pollTimer = setInterval(refresh, 1000);
  }

  function exit(message) {
    clearInterval(pollTimer);
    UI.store.set(SESSION, null);
    session = null; st = null;
    $('#mp-bar').hidden = true;
    $('#mp-countdown').hidden = true;
    UI.setInputHandler(null);
    UI.closeModals();
    UI.clearToasts();
    UI.renderSolo();
    if (message) UI.toast(message, 2500);
  }

  async function leave() {
    if (st && st.state === 'round' && !confirm('Leave this game? You will not be ranked for the rest of it.')) return;
    if (session) api(`/${session.code}/leave`, { body: { token: session.token } }).catch(() => {});
    exit('You left the game');
  }

  async function refresh() {
    if (!session || inflight) return;
    inflight = true;
    try {
      const r = await api(`/${session.code}?token=${encodeURIComponent(session.token)}`);
      if (!session) return;
      if (r.status === 404) return exit('That game is no longer available');
      if (!r.ok) return;
      st = r.data;
      offset = st.now * 1000 - Date.now();
      render();
    } catch (e) {
      /* offline for a moment: keep the last state, try again next second */
    } finally {
      inflight = false;
    }
  }

  // ---------------- board ----------------
  function clearBoard() {
    current = '';
    rows.forEach(row => [...row.children].forEach(t => UI.setTile(t, '', 'empty')));
    UI.clearKeys();
  }
  function paintGuesses(list, keepTyping = false) {
    const typing = keepTyping ? current : '';
    clearBoard();
    list.forEach((g, r) => {
      [...rows[r].children].forEach((t, i) => UI.setTile(t, g.word[i], g.result[i]));
      UI.colourKeys(g.word, g.result);
    });
    current = list.length < T ? typing : '';
    [...current].forEach((ch, i) => UI.setTile(rows[list.length].children[i], ch, 'tbd'));
  }
  // take the server's list only if it knows more than we do (e.g. after a reload); never go backwards
  function syncMine(fromServer, newWord) {
    if (newWord) { mine = fromServer.slice(); return true; }
    if (fromServer.length > mine.length) { mine = fromServer.slice(); return true; }
    return false;
  }
  const myGuesses = () => mine;
  const meDone = () => {
    const g = myGuesses();
    return g.length >= T || (g.length && g[g.length - 1].result.every(x => x === 'correct'));
  };
  const canType = () => st && st.state === 'round' && serverNow() >= st.round_info.started && !meDone() && !busy;

  function onKey(key) {
    if (!canType()) return;
    const r = myGuesses().length;
    if (key === 'backspace') {
      if (!current.length) return;
      current = current.slice(0, -1);
      UI.setTile(rows[r].children[current.length], '', 'empty');
    } else if (key === 'enter') {
      submit();
    } else if (/^[a-z]$/.test(key) && current.length < L) {
      current += key;
      const t = rows[r].children[current.length - 1];
      UI.setTile(t, key, 'tbd');
      UI.animate(t, 'pop');
    }
  }

  async function submit() {
    const r = myGuesses().length;
    if (current.length < L) { UI.animate(rows[r], 'shake'); return UI.toast('Not enough letters'); }
    busy = true;
    const word = current;
    let res;
    try {
      res = await api(`/${session.code}/guess`, { body: { token: session.token, guess: word } });
    } catch (e) {
      busy = false; return UI.toast('Connection problem, try again', 2000);
    }
    if (res.status === 422) { busy = false; UI.animate(rows[r], 'shake'); return UI.toast(res.data.error); }
    if (!res.ok) { busy = false; UI.toast(res.data.error || 'Something went wrong', 2000); return refresh(); }
    await UI.revealRow(r, res.data.result);
    UI.colourKeys(word, res.data.result);
    mine = [...mine, { word, result: res.data.result }];
    current = '';
    busy = false;
    if (res.data.solved) {
      UI.bounceRow(r);
      UI.toast(`Solved in ${r + 1}! Waiting for the others…`, 2500);
    } else if (r + 1 >= T) {
      UI.toast('Out of rows. Waiting for the others…', 2500);
    }
    refresh();
  }

  // ---------------- rendering from server state ----------------
  function render() {
    $('#mp-bar-code').textContent = st.code;
    $('#mp-bar-word').textContent = st.state === 'lobby' ? 'Lobby' : `Word ${st.round} of ${st.rounds}`;
    $('#mp-bar-open').textContent = st.state === 'lobby' ? 'Lobby' : (st.state === 'round' ? 'Standings' : 'Results');
    renderChips();
    if (st.state === 'lobby') {
      renderLobby();
      if (!lobbyDismissed && !$('#modal-lobby').open && !document.querySelector('dialog[open]')) UI.openModal('#modal-lobby');
    } else if (st.state === 'round') {
      if (st.round !== roundShown) {           // a new word has started for everyone
        roundShown = st.round;
        UI.closeModals();
        UI.clearToasts();
        syncMine(st.my_guesses || [], true);
        paintGuesses(mine);
      } else if (!busy && syncMine(st.my_guesses || [], false)) {
        paintGuesses(mine, true);              // e.g. after a page reload; keeps what is being typed
      }
      if ($('#modal-round').open) renderResults();
    } else {
      if (roundShown !== st.round) { roundShown = st.round; syncMine(st.my_guesses || [], true); paintGuesses(mine); }
      else if (!busy && syncMine(st.my_guesses || [], false)) paintGuesses(mine);
      const key = `${st.round}:${st.state}`;
      if (resultsShownFor !== key) {           // word finished: show the leaderboard once, automatically
        resultsShownFor = key;
        current = '';
        renderResults();
        UI.openModal('#modal-round');
      } else if ($('#modal-round').open) {
        renderResults();                        // keep ready ticks live
      }
    }
    tickClock();
  }

  function renderChips() {
    const playing = st.state === 'round';
    setHTML($('#mp-chips'), st.players.map(p => {
      const mark = playing ? (p.solved ? '✓' : p.done ? '✗' : '') : (st.state !== 'finished' && p.ready ? '✓' : '');
      const dots = playing ? `<span class="dots">${Array.from({ length: T }, (_, i) => `<i class="${i < p.rows ? 'on' : ''}"></i>`).join('')}</span>` : '';
      return `<span class="chip${p.id === st.me ? ' me' : ''}${p.away ? ' away' : ''}${p.solved ? ' solved' : ''}">${esc(p.name)}${dots}${mark ? ` <b>${mark}</b>` : ''}</span>`;
    }).join(''));
  }

  function renderLobby() {
    $('#lobby-code').textContent = st.code;
    $('#lobby-info').textContent = `${st.rounds} word${st.rounds === 1 ? '' : 's'} · up to ${st.max_players} players`;
    setHTML($('#lobby-players'), st.players.map(p =>
      `<li class="${p.ready ? 'ready' : ''}${p.away ? ' away' : ''}"><span>${esc(p.name)}${p.id === st.me ? ' <em>(you)</em>' : ''}</span>` +
      `<b>${p.away ? 'away' : p.ready ? 'Ready ✓' : 'Not ready'}</b></li>`).join(''));
    const me = st.players.find(p => p.id === st.me);
    const btn = $('#lobby-ready');
    btn.textContent = me && me.ready ? 'Not ready' : "I'm ready";
    btn.classList.toggle('btn-primary', !(me && me.ready));
    btn.classList.toggle('btn-ghost', !!(me && me.ready));
    const active = st.players.filter(p => !p.away);
    $('#lobby-note').textContent = active.length < 2
      ? 'Waiting for at least one more player. Share the code or invite link.'
      : active.every(p => p.ready) ? 'Starting…' : `The game starts when everyone is ready (${active.filter(p => p.ready).length}/${active.length}).`;
  }

  function resultLine(r) {
    if (r.solved) return `${r.tries} ${r.tries === 1 ? 'guess' : 'guesses'} · ${fmt(r.time)} → <b>${fmt(r.total)}</b>`;
    if (!r.guesses) return 'No guesses';
    return `<b>${r.points} pts</b> · ${r.greens} green, ${r.oranges} orange`;
  }
  const grid = g => `<span class="mini">${g.map(row => `<span>${row.map(s => `<i class="${s}"></i>`).join('')}</span>`).join('')}</span>`;

  function renderResults() {
    const finished = st.state === 'finished';
    const live = st.state === 'round';
    $('#round-title').textContent = finished ? 'Final scoreboard' : live ? (st.round > 1 ? `Standings after word ${st.round - 1}` : 'Standings') : `Word ${st.round} of ${st.rounds}`;
    $('#round-answer').innerHTML = !live && st.answer
      ? st.answer.split('').map(ch => `<span class="tile" data-state="correct">${esc(ch)}</span>`).join('') : '';
    $('#round-sub').hidden = $('#round-list').hidden = live || !st.results;
    if (st.results && !live) {
      setHTML($('#round-list'), st.results.map(r =>
        `<li class="${r.id === st.me ? 'me' : ''}"><span class="place">${MEDAL[r.place - 1] || r.place}</span>` +
        `<span class="who">${esc(r.name)}${r.left ? ' <em>(left)</em>' : ''}<small>${resultLine(r)}</small></span>` +
        `${grid(r.grid)}<span class="pts">+${r.round_points}</span></li>`).join(''));
    }
    const standings = st.standings || [];
    setHTML($('#standings'), standings.map(t =>
      `<li class="${t.id === st.me ? 'me' : ''}"><span class="place">${MEDAL[t.place - 1] || t.place}</span>` +
      `<span class="who">${esc(t.name)}${t.left ? ' <em>(left)</em>' : ''}</span><span class="wins">${t.wins} win${t.wins === 1 ? '' : 's'}</span>` +
      `<span class="pts">${t.points} pts</span></li>`).join(''));
    $('#standings-title').textContent = finished ? 'Final standings' : 'Session standings';
    $('#round-sub').textContent = finished ? `Last word (${st.round} of ${st.rounds})` : 'This word';

    const final = $('#round-final');
    if (finished && standings.length) {
      const winners = standings.filter(t => t.place === 1);
      setHTML(final, `<div class="trophy">🏆</div><p class="winner">${winners.map(w => esc(w.name)).join(' & ')} ${winners.length > 1 ? 'share the win' : 'wins'}!</p>` +
        `<p class="mp-note">${winners[0].points} points over ${st.rounds} word${st.rounds === 1 ? '' : 's'}</p>`);
    } else {
      setHTML(final, '');
    }

    const actions = $('#round-actions');
    const me = st.players.find(p => p.id === st.me);
    if (finished) {
      $('#round-note').textContent = '';
      setHTML(actions, '<button class="btn btn-primary" type="button" data-act="again">New game</button><button class="btn btn-ghost" type="button" data-act="solo">Back to solo</button>');
    } else if (live) {
      $('#round-note').textContent = st.round > 1 ? '' : 'No word finished yet. Scores appear after the first word.';
      setHTML(actions, '<button class="btn btn-primary" type="button" data-act="close">Back to the board</button>');
    } else {
      const waiting = st.players.filter(p => !p.away && !p.ready).map(p => p.name);
      $('#round-note').textContent = waiting.length ? `Next word starts when everyone is ready. Waiting for: ${waiting.join(', ')}` : 'Starting…';
      setHTML(actions, `<button class="btn ${me && me.ready ? 'btn-ghost' : 'btn-primary'}" type="button" data-act="ready">${me && me.ready ? 'Not ready' : 'Ready for next word'}</button>` +
        '<button class="btn btn-ghost" type="button" data-act="leave">Leave</button>');
    }
  }

  function tickClock() {
    const clock = $('#mp-clock'), cd = $('#mp-countdown');
    if (!st || st.state !== 'round') { clock.textContent = ''; clock.classList.remove('hurry'); cd.hidden = true; return; }
    const now = serverNow(), info = st.round_info;
    if (now < info.started) {
      cd.hidden = false;
      cd.firstElementChild.textContent = Math.ceil(info.started - now);
      clock.textContent = 'Get ready…';
      return;
    }
    if (!cd.hidden) { cd.hidden = true; UI.toast('Go!', 800); }
    if (info.first_solver) {
      clock.textContent = `${info.first_solver} solved it! ${fmt(info.deadline - now)} left`;
      clock.classList.add('hurry');
    } else {
      clock.textContent = `⏱ ${fmt(now - info.started)}`;
      clock.classList.remove('hurry');
    }
  }
  setInterval(tickClock, 250);

  async function setReady(ready) {
    await api(`/${session.code}/ready`, { body: { token: session.token, ready } }).catch(() => {});
    refresh();
  }

  // ---------------- wiring ----------------
  $('#btn-mp').addEventListener('click', () => (session ? (st && st.state === 'lobby' ? UI.openModal('#modal-lobby') : (renderResults(), UI.openModal('#modal-round'))) : openSetup()));
  $('#mp-create').addEventListener('click', create);
  $('#mp-join').addEventListener('click', join);
  $('#mp-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  ['#mp-name', '#mp-code'].forEach(sel => $(sel).addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); ($('#mp-code').value.trim().length === 4 ? join : create)(); }
  }));
  $('#lobby-ready').addEventListener('click', () => {
    const me = st && st.players.find(p => p.id === st.me);
    setReady(!(me && me.ready));
  });
  $('#lobby-leave').addEventListener('click', leave);
  $('#lobby-invite').addEventListener('click', async () => {
    const url = `${UI.shareUrl}?join=${st.code}`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text: `Join my Hidden Word game: ${url}` });
      else { await navigator.clipboard.writeText(url); UI.toast('Invite link copied', 1500); }
    } catch (e) { /* cancelled */ }
  });
  $('#modal-lobby').addEventListener('close', () => { lobbyDismissed = true; });
  $('#mp-bar-open').addEventListener('click', () => {
    if (!st) return;
    if (st.state === 'lobby') { lobbyDismissed = false; renderLobby(); UI.openModal('#modal-lobby'); }
    else { renderResults(); UI.openModal('#modal-round'); }
  });
  $('#mp-bar-leave').addEventListener('click', leave);
  $('#round-actions').addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const a = act.dataset.act;
    if (a === 'ready') { const me = st.players.find(p => p.id === st.me); setReady(!(me && me.ready)); }
    else if (a === 'leave') leave();
    else if (a === 'close') UI.closeModals();
    else if (a === 'solo') exit();
    else if (a === 'again') { exit(); openSetup(); }
  });

  // ---------------- start ----------------
  const joinCode = new URLSearchParams(location.search).get('join');
  if (session && session.code) start(session);          // resume after a reload
  else if (joinCode) openSetup(joinCode);

  return { active: () => !!session };
}
