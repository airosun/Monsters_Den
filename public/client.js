/* Monster's Den client */
(() => {
  const socket = io();
  const app = document.getElementById('app');
  const modal = document.getElementById('modal');
  const toastEl = document.getElementById('toast');

  let DATA = null;                 // roster, deck, types, rules
  let session = load();            // { code, token, seat }
  let lobby = null, view = null;
  const ui = { team: [], pendingCard: null, discardMode: false, swapMode: false, name: localStorage.getItem('md_name') || '' };

  function load() { try { return JSON.parse(localStorage.getItem('md_session')) || null; } catch { return null; } }
  function save() { session ? localStorage.setItem('md_session', JSON.stringify(session)) : localStorage.removeItem('md_session'); }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MON = () => Object.fromEntries(DATA.roster.map(m => [m.key, m]));
  const CARD = () => Object.fromEntries(DATA.deck.map(c => [c.key, c]));
  const color = t => DATA.types.colors[t] || '#666';
  const typeMod = (a, d) => (DATA.types.chart[a] && DATA.types.chart[a][d]) || 0;

  function toast(msg) {
    toastEl.textContent = msg; toastEl.classList.remove('hidden');
    clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.classList.add('hidden'), 2600);
  }
  const send = a => socket.emit('action', a);

  // ---------- sockets ----------
  socket.on('connect', () => { if (session) socket.emit('rejoin', session); });
  socket.on('seat', s => { session = { code: s.code, token: s.token, seat: s.seat }; save(); });
  socket.on('rejoinFailed', () => { session = null; save(); lobby = null; view = null; render(); });
  socket.on('problem', msg => toast(msg));
  socket.on('state', s => {
    const prevPhase = view && view.phase, prevRound = view && view.round;
    lobby = s.lobby; view = s.view;
    if (!view || view.phase !== prevPhase || view.round !== prevRound) { ui.pendingCard = null; ui.discardMode = false; ui.swapMode = false; }
    if (view && view.phase !== 'team') ui.team = [];
    render();
  });

  // ---------- rendering ----------
  function render() {
    if (!DATA) { app.innerHTML = '<p style="text-align:center;margin-top:20vh">Loading…</p>'; return; }
    if (!session) return renderHome();
    if (!view) return renderWaiting();
    if (view.phase === 'team') return renderTeamSelect();
    renderBattle();
  }

  function renderHome() {
    app.innerHTML = `
      <div class="home">
        <h1>Monster's <span>Den</span></h1>
        <p class="muted">Pick 5 monsters, read your opponent, win 3 clashes.</p>
        <input id="name" placeholder="Your name" maxlength="16" value="${esc(ui.name)}" style="width:100%">
        <div class="row"><button class="primary" data-act="create">Create room</button><button data-act="cpu">Play vs CPU</button></div>
        <div class="sep">or join a friend</div>
        <div class="row"><input id="code" placeholder="ROOM CODE" maxlength="4" style="text-transform:uppercase"><button data-act="join">Join</button></div>
        <div class="sep"><a href="#" data-act="chart" style="color:var(--accent)">View the type chart</a></div>
      </div>`;
  }

  function renderWaiting() {
    const code = (lobby && lobby.code) || (session && session.code) || '';
    app.innerHTML = `
      <div class="home">
        <h1>Monster's <span>Den</span></h1>
        <p class="muted">Share this code with your opponent</p>
        <div class="code-big">${esc(code)}</div>
        <p class="muted">Waiting for a second player…</p>
        <button data-act="leave">Leave</button>
      </div>`;
  }

  function hpClass(m) { const r = m.hp / m.maxHp; return r > 0.6 ? '' : r > 0.3 ? 'mid' : 'low'; }
  function statusChips(m) {
    const s = [];
    if (m.burn) s.push('🔥 Burn');
    if (m.curse) s.push(`☠ Curse ${m.curse}`);
    if (m.slow) s.push(`🐌 −${m.slow} SPD`);
    if (m.hydra) s.push(`+${m.hydra} ATK`);
    if (m.key === 'phoenix' && m.phoenixUsed) s.push('Rebirth used');
    return s.length ? `<div class="status">${s.map(x => `<span>${x}</span>`).join('')}</div>` : '';
  }

  function monCard(m, opts = {}) {
    const base = MON()[m.key];
    const cls = ['mon', opts.mini ? 'mini' : '', opts.click ? 'click' : '', opts.selected ? 'selected' : '', opts.dim ? 'dim' : '',
      m.defeated ? 'dead' : '', opts.target ? 'target' : '', opts.isActive ? 'isActive' : ''].join(' ');
    const st = opts.stats;
    const stat = (label, baseV, cur) => cur === undefined || cur === baseV
      ? `<span><b>${label}</b>${baseV}</span>`
      : `<span><b>${label}</b>${baseV}→<span class="${cur > baseV ? 'up' : 'down'}">${cur}</span></span>`;
    const hpShown = m.hp !== undefined ? m.hp : base.hp;
    const maxHp = m.maxHp || base.hp;
    return `
      <div class="${cls}" style="--tc:${color(base.type)}" ${opts.attrs || ''}>
        <div class="head"><span class="icon">${base.icon}</span><div><div class="name">${esc(base.name)}</div><span class="badge">${base.type}</span></div></div>
        <div class="statrow">
          ${stat('ATK', base.atk, st ? st.atk : undefined)}
          <span><b>HP</b>${hpShown}/${maxHp}</span>
          ${stat('SPD', m.spd !== undefined ? Math.max(0, m.spd - (m.slow || 0)) : base.spd, st ? st.spd : undefined)}
        </div>
        ${m.hp !== undefined ? `<div class="hpbar"><div class="${hpClass(m)}" style="width:${Math.max(0, m.hp / maxHp * 100)}%"></div></div>` : ''}
        ${st ? `<div class="status">${st.typeMod ? `<span class="${st.typeMod > 0 ? 'up' : 'down'}">Type ${st.typeMod > 0 ? '+1' : '−1'} ATK</span>` : ''}${st.shield ? `<span>🛡 ${st.shield}</span>` : ''}${st.expose ? `<span>Exposed +${st.expose}</span>` : ''}${st.hits > 1 ? `<span>×${st.hits} hits</span>` : ''}</div>` : ''}
        ${m.hp !== undefined ? statusChips(m) : ''}
        <div class="effect">${esc(base.effect)}</div>
      </div>`;
  }

  function timerHtml() {
    return view && view.deadline ? `<span class="timer" id="timer"></span>` : '';
  }
  function tick() {
    const el = document.getElementById('timer');
    if (!el || !view || !view.deadline) return;
    const left = Math.max(0, Math.ceil((view.deadline - Date.now()) / 1000));
    el.textContent = `⏱ ${left}s`;
    el.classList.toggle('low', left <= 10);
  }
  setInterval(tick, 250);

  function topbar(hint) {
    const me = view.players[view.you], foe = view.players[1 - view.you];
    const score = view.phase === 'team' ? '' : `<span class="score">KOs: You ${me.kos} – ${foe.kos} ${esc(foe.name)}</span>`;
    return `<div class="topbar"><span class="title">Monster's <span>Den</span></span>
      ${view.round ? `<span class="muted">Round ${view.round}</span>` : ''}
      <span class="hint">${hint}</span>${timerHtml()}${score}
      <button data-act="chart">Type chart</button><button data-act="leave">Leave</button></div>`;
  }

  function renderTeamSelect() {
    const me = view.players[view.you], foe = view.players[1 - view.you];
    const locked = me.teamLocked;
    const chosen = locked ? me.team.map(m => m.key) : ui.team;
    const hint = locked ? `Team locked. ${foe.teamLocked ? '' : `Waiting for ${esc(foe.name)}…`}` : `Choose ${DATA.rules.teamSize} monsters (one of each max)`;
    const slots = Array.from({ length: DATA.rules.teamSize }, (_, i) => {
      const k = chosen[i];
      if (!k) return `<div class="slot muted">Empty</div>`;
      const m = MON()[k];
      return `<div class="slot filled" style="border-color:${color(m.type)}" ${locked ? '' : `data-act="unpick" data-key="${k}"`}>${m.icon} ${esc(m.name)}</div>`;
    }).join('');
    app.innerHTML = `${topbar(hint)}
      <div class="teamselect">
        <div class="slots">${slots}
          <button class="primary" data-act="lockTeam" ${locked || chosen.length !== DATA.rules.teamSize ? 'disabled' : ''}>Lock in team</button>
          <button data-act="randomTeam" ${locked ? 'disabled' : ''}>Random</button>
          <span class="muted">${esc(foe.name)}: ${foe.teamLocked ? 'locked in ✔' : 'choosing…'}</span>
        </div>
        <div class="pool">${DATA.roster.map(m => monCard({ key: m.key }, {
          click: !locked, selected: chosen.includes(m.key), dim: locked && !chosen.includes(m.key),
          attrs: locked ? '' : `data-act="pick" data-key="${m.key}"`,
        })).join('')}</div>
      </div>`;
    tick();
  }

  function pips(n) {
    return `<span class="pips">${Array.from({ length: DATA.rules.energyCap }, (_, i) => `<span class="pip ${i < n ? 'on' : ''}"></span>`).join('')}<span style="margin-left:4px;font-weight:700">${n}</span></span>`;
  }

  function renderBattle() {
    const you = view.you, me = view.players[you], foe = view.players[1 - you];
    const myTurn = view.phase === 'ability' && view.turn === you;
    const CARDS = CARD();

    let hint = '';
    if (view.phase === 'pick') hint = me.locked ? `Locked in. Waiting for ${esc(foe.name)}…` : 'Pick a monster to send in (secretly)';
    else if (view.phase === 'ability') {
      if (ui.pendingCard) hint = `Choose a monster for ${CARDS[ui.pendingCard.key].name} (click the card again to cancel)`;
      else if (ui.discardMode) hint = 'Click a card to discard it for +1 energy';
      else if (ui.swapMode) hint = 'Click a benched monster to swap Kitsune out';
      else hint = myTurn ? 'Your turn — play an ability or pass' : `${esc(foe.name)}'s turn…`;
    } else if (view.phase === 'over') hint = 'Match over';

    const myActive = me.active !== null ? me.team[me.active] : null;
    const foeActive = foe.active !== null ? foe.team[foe.active] : null;

    // Which of my monsters are clickable, and for what
    const pendingKind = ui.pendingCard ? CARDS[ui.pendingCard.key].target : null;
    const myTeam = me.team.map((m, i) => {
      let click = false, target = false, attrs = '';
      if (view.phase === 'pick' && !me.locked && view.validPicks.includes(i)) { click = true; attrs = `data-act="lockPick" data-i="${i}"`; }
      if (pendingKind === 'ally' && !m.defeated) { target = true; attrs = `data-act="target" data-i="${i}"`; }
      if ((pendingKind === 'bench' || ui.swapMode) && !m.defeated && i !== me.active) { target = true; attrs = `data-act="target" data-i="${i}"`; }
      const dim = view.phase === 'pick' && !me.locked && !view.validPicks.includes(i) && !m.defeated;
      return monCard(m, { mini: true, click, target, attrs, dim, isActive: i === me.active || (view.phase === 'pick' && i === me.lockedPick) });
    }).join('');
    const foeTeam = foe.team.map((m, i) => monCard(m, { mini: true, isActive: i === foe.active })).join('');

    // Center column
    let center = '';
    if (view.phase === 'ability' && view.stats) {
      const p = view.preview;
      let proj = '';
      if (p) {
        const mA = me.team[p.active[you]], fA = foe.team[p.active[1 - you]];
        const myAfter = p.defeated[you] ? 'defeated' : `${p.hp[you]} HP`;
        const foeAfter = p.defeated[1 - you] ? 'defeated' : `${p.hp[1 - you]} HP`;
        const first = p.first === null ? 'Same speed — both hit at once.' : p.first === you ? `${esc(mA.name)} hits first.` : `${esc(fA.name)} hits first.`;
        proj = `<div class="projection"><b>If both pass now:</b><br>${first}<br>${esc(mA.name)} → ${myAfter}<br>${esc(fA.name)} → ${foeAfter}</div>`;
      }
      const played = view.stack.length ? view.stack.map(e => `<div class="${e.side === you ? 'mine' : 'theirs'} ${e.countered ? 'countered' : ''}">${e.side === you ? 'You' : esc(foe.name)}: ${esc(CARDS[e.key].name)}${e.targetName ? ` → ${esc(e.targetName)}` : ''}</div>`).join('') : '<span class="muted">No abilities played yet.</span>';
      center = `<h4>Played this round</h4><div class="played">${played}</div>${proj}
        ${view.storm ? `<div class="muted">⛈ Storm: ${view.storm} clash(es) left</div>` : ''}
        <div class="muted">Passes in a row: ${view.passes}/2</div>`;
    } else if (view.phase === 'pick') {
      center = `<h4>Pick phase</h4><div>You: ${me.locked ? 'locked ✔' : 'choosing…'}</div><div>${esc(foe.name)}: ${foe.locked ? 'locked ✔' : 'choosing…'}</div>
        <div class="muted" style="margin-top:6px">Both monsters are revealed at the same time.</div>`;
    } else if (view.phase === 'over') {
      center = `<h4>Match over</h4>`;
    }

    const leftBig = myActive && view.stats ? monCard(myActive, { stats: view.stats[you] })
      : `<div class="slotbig">${view.phase === 'pick' && me.lockedPick !== null ? `You chose ${esc(me.team[me.lockedPick].name)}` : 'Your monster'}</div>`;
    const rightBig = foeActive && view.stats ? monCard(foeActive, { stats: view.stats[1 - you] })
      : `<div class="slotbig">${esc(foe.name)}'s monster</div>`;

    // Hands
    const hand = (me.hand || []).map(h => {
      const c = CARDS[h.key];
      const can = myTurn && me.energy >= h.cost;
      const clickable = myTurn && (ui.discardMode || can);
      const pending = ui.pendingCard && ui.pendingCard.uid === h.uid;
      return `<div class="card ${c.kind} ${clickable ? 'click' : ''} ${!can && !ui.discardMode ? 'cant' : ''} ${pending ? 'pending' : ''}" ${clickable ? `data-act="card" data-uid="${h.uid}"` : ''}>
        <div class="cost ${h.cost > c.cost ? 'raised' : ''}">${h.cost}</div>
        <div class="cn">${esc(c.name)}</div><div class="ck">${c.kind}</div><div class="ct">${esc(c.text)}</div></div>`;
    }).join('');
    const foeHand = foe.hand
      ? `<div class="hand">${foe.hand.map(h => { const c = CARDS[h.key]; return `<div class="card ${c.kind}"><div class="cost">${c.cost}</div><div class="cn">${esc(c.name)}</div><div class="ct">${esc(c.text)}</div></div>`; }).join('')}</div><div class="muted">Sphinx reveals their hand.</div>`
      : `<span class="pips">${Array.from({ length: foe.handCount }, () => '<span class="cardback"></span>').join('')}</span>`;

    const kitsuneReady = myTurn && myActive && myActive.key === 'kitsune' && !me.kitsuneUsed && !me.silenced;

    const logHtml = view.log.map(l => l.t.startsWith('—') ? `<div class="rnd">${esc(l.t)}</div>` : `<div>${esc(l.t)}</div>`).join('');

    app.innerHTML = `${topbar(hint)}
      <div class="battle">
        <div>
          <div class="side">
            <div class="who"><span class="nm">${esc(foe.name)}${foe.isCpu ? ' 🤖' : ''}</span>${pips(foe.energy)}
              <span class="muted">Hand ${foe.handCount} · Deck ${foe.deckCount}</span>
              ${foe.sanctuary ? `<span>✨ Sanctuary ${foe.sanctuary}</span>` : ''}${foe.silenced ? '<span class="down">Silenced</span>' : ''}</div>
            ${foeHand}
            <div class="teamrow" style="margin-top:8px">${foeTeam}</div>
          </div>
          <div class="arena"><div>${leftBig}</div><div class="center">${center}</div><div>${rightBig}</div></div>
          <div class="side">
            <div class="who"><span class="nm">${esc(me.name)} (you)</span>${pips(me.energy)}
              <span class="muted">Deck ${me.deckCount}</span>
              ${me.sanctuary ? `<span>✨ Sanctuary ${me.sanctuary}</span>` : ''}${me.silenced ? '<span class="down">Silenced</span>' : ''}</div>
            <div class="teamrow">${myTeam}</div>
            <div class="hand">${hand || '<span class="muted">No cards in hand.</span>'}</div>
            <div class="controls">
              <button class="primary" data-act="pass" ${myTurn && !ui.pendingCard ? '' : 'disabled'}>Pass</button>
              <button data-act="discardMode" class="${ui.discardMode ? 'active' : ''}" ${myTurn && !me.discardUsed && (me.hand || []).length ? '' : 'disabled'}>Discard for +1 energy</button>
              ${kitsuneReady ? `<button data-act="swapMode" class="${ui.swapMode ? 'active' : ''}">Kitsune swap</button>` : ''}
            </div>
          </div>
        </div>
        <div class="log" id="log">${logHtml}</div>
      </div>`;
    const logEl = document.getElementById('log');
    if (logEl) logEl.scrollTop = logEl.scrollHeight;
    tick();

    if (view.phase === 'over') showResults();
  }

  function showResults() {
    const you = view.you;
    const title = view.winner === -1 ? 'Draw!' : view.winner === you ? 'You win!' : `${esc(view.players[view.winner].name)} wins`;
    modal.innerHTML = `<div class="box"><div class="winner">${title}</div><p class="muted">${esc(view.endReason || '')}</p>
      <p>KOs: You ${view.players[you].kos} – ${view.players[1 - you].kos}</p>
      <div style="display:flex;gap:8px;justify-content:center"><button class="primary" data-act="rematch">Rematch</button><button data-act="closeModal">See board</button><button data-act="leave">Leave</button></div></div>`;
    if (!showResults.dismissed) modal.classList.remove('hidden');
  }

  function showChart() {
    const T = DATA.types.types;
    const head = T.map(t => `<th style="color:${color(t)}">${t}</th>`).join('');
    const rows = T.map(a => `<tr><th style="color:${color(a)}">${a}</th>${T.map(d => { const v = typeMod(a, d); return `<td class="${v > 0 ? 'p' : v < 0 ? 'm' : ''}">${v > 0 ? '+1' : v < 0 ? '−1' : ''}</td>`; }).join('')}</tr>`).join('');
    modal.innerHTML = `<div class="box"><h2 style="margin-top:0">Type chart</h2><p class="muted">Rows attack, columns defend. +1 / −1 ATK for that hit.</p>
      <table class="chart"><tr><th>Atk ↓ / Def →</th>${head}</tr>${rows}</table><button data-act="closeModal">Close</button></div>`;
    modal.classList.remove('hidden');
  }

  // ---------- input ----------
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (el.tagName === 'A') e.preventDefault();
    const nameInput = document.getElementById('name');
    const getName = () => { ui.name = (nameInput && nameInput.value.trim()) || ui.name || 'Player'; localStorage.setItem('md_name', ui.name); return ui.name; };

    switch (act) {
      case 'create': socket.emit('create', { name: getName() }); break;
      case 'cpu': socket.emit('create', { name: getName(), vsCpu: true }); break;
      case 'join': {
        const code = document.getElementById('code').value.trim().toUpperCase();
        if (code.length !== 4) return toast('Enter the 4-letter room code.');
        socket.emit('join', { code, name: getName() }); break;
      }
      case 'leave':
        socket.emit('leave'); session = null; save(); view = null; lobby = null;
        modal.classList.add('hidden'); showResults.dismissed = false; render(); break;
      case 'chart': showChart(); break;
      case 'closeModal': modal.classList.add('hidden'); if (view && view.phase === 'over') showResults.dismissed = true; break;
      case 'rematch': modal.classList.add('hidden'); showResults.dismissed = false; socket.emit('rematch'); break;

      case 'pick': {
        const k = el.dataset.key;
        if (ui.team.includes(k)) ui.team = ui.team.filter(x => x !== k);
        else if (ui.team.length < DATA.rules.teamSize) ui.team.push(k);
        else toast('Your team is full. Click a slot to remove one.');
        render(); break;
      }
      case 'unpick': ui.team = ui.team.filter(x => x !== el.dataset.key); render(); break;
      case 'randomTeam': ui.team = [...DATA.roster].sort(() => Math.random() - 0.5).slice(0, DATA.rules.teamSize).map(m => m.key); render(); break;
      case 'lockTeam': send({ type: 'lockTeam', keys: ui.team }); break;

      case 'lockPick': send({ type: 'lockPick', index: Number(el.dataset.i) }); break;
      case 'pass': send({ type: 'pass' }); break;
      case 'discardMode': ui.discardMode = !ui.discardMode; ui.pendingCard = null; ui.swapMode = false; render(); break;
      case 'swapMode': ui.swapMode = !ui.swapMode; ui.pendingCard = null; ui.discardMode = false; render(); break;
      case 'card': {
        const uid = Number(el.dataset.uid);
        const me = view.players[view.you];
        const h = me.hand.find(x => x.uid === uid);
        if (!h) return;
        if (ui.discardMode) { ui.discardMode = false; send({ type: 'discard', uid }); return; }
        if (ui.pendingCard && ui.pendingCard.uid === uid) { ui.pendingCard = null; render(); return; }
        const kind = CARD()[h.key].target;
        if (kind === 'none') send({ type: 'play', uid });
        else { ui.pendingCard = h; ui.swapMode = false; render(); }
        break;
      }
      case 'target': {
        const i = Number(el.dataset.i);
        if (ui.swapMode) { ui.swapMode = false; send({ type: 'kitsune', target: i }); }
        else if (ui.pendingCard) { const uid = ui.pendingCard.uid; ui.pendingCard = null; send({ type: 'play', uid, target: i }); }
        break;
      }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && document.getElementById('code') === document.activeElement) document.querySelector('[data-act="join"]').click();
    if (e.key === 'Escape') { modal.classList.add('hidden'); if (view && view.phase === 'over') showResults.dismissed = true; }
  });
  modal.addEventListener('click', e => { if (e.target === modal) { modal.classList.add('hidden'); if (view && view.phase === 'over') showResults.dismissed = true; } });

  fetch('/api/data').then(r => r.json()).then(d => { DATA = d; render(); });
  render();
})();
