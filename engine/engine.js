'use strict';
// Monster's Den rules engine. Pure state transitions, no I/O.
const ROSTER = require('../data/roster.json');
const DECK = require('../data/deck.json');
const TYPES = require('../data/types.json');

const RULES = {
  startEnergy: 3, energyGain: 2, energyCap: 8,
  handStart: 5, drawPerRound: 2, handLimit: 7,
  koToWin: 3, teamSize: 5,
  teamSeconds: 90, pickSeconds: 30, turnSeconds: 45,
};
const MON = Object.fromEntries(ROSTER.map(m => [m.key, m]));
const CARD = Object.fromEntries(DECK.map(c => [c.key, c]));

const typeMod = (a, d) => (TYPES.chart[a] && TYPES.chart[a][d]) || 0;
const other = s => 1 - s;

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function log(state, text) {
  if (state._silent) return;
  state.log.push({ r: state.round, t: text });
  if (state.log.length > 120) state.log.shift();
}

// ---------- setup ----------
function newGame(names, cpuFlags = [false, false]) {
  return {
    phase: 'team', round: 0, uid: 1,
    players: names.map((name, i) => ({
      name, isCpu: !!cpuFlags[i], teamKeys: null, team: [], deck: [], hand: [], discard: [],
      energy: 0, active: null, lockedPick: null, lastPick: null,
      kitsuneUsed: false, discardUsed: false, sphinxSees: false, sanctuary: 0,
    })),
    turn: null, passes: 0, stack: [], storm: 0, initiative: 0,
    winner: null, endReason: null, log: [], deadline: null,
  };
}

function makeMonster(key) {
  const m = MON[key];
  return {
    key, name: m.name, type: m.type, icon: m.icon, atk: m.atk, spd: m.spd, maxHp: m.hp, hp: m.hp,
    defeated: false, phoenixUsed: false, hydra: 0, slow: 0, burn: 0, curse: 0,
  };
}

function draw(state, side, n) {
  const p = state.players[side];
  for (let i = 0; i < n; i++) {
    if (p.hand.length >= RULES.handLimit) break;
    if (!p.deck.length) {
      if (!p.discard.length) break;
      p.deck = shuffle(p.discard);
      p.discard = [];
      log(state, `${p.name} reshuffles their discard pile into their deck.`);
    }
    p.hand.push({ uid: state.uid++, key: p.deck.pop() });
  }
}

function lockTeam(state, side, keys) {
  if (state.phase !== 'team') return err('Not in team select.');
  const p = state.players[side];
  if (p.teamKeys) return err('Team already locked.');
  if (!Array.isArray(keys) || keys.length !== RULES.teamSize) return err(`Pick exactly ${RULES.teamSize} monsters.`);
  if (new Set(keys).size !== keys.length) return err('Each monster can only appear once on a team.');
  if (keys.some(k => !MON[k])) return err('Unknown monster.');
  p.teamKeys = keys.slice();
  log(state, `${p.name} locked in their team.`);
  if (state.players.every(pl => pl.teamKeys)) startMatch(state);
  return ok();
}

function startMatch(state) {
  for (let s = 0; s < 2; s++) {
    const p = state.players[s];
    p.team = p.teamKeys.map(makeMonster);
    p.deck = shuffle(DECK.flatMap(c => Array(c.copies).fill(c.key)));
    p.hand = []; p.discard = [];
    p.energy = RULES.startEnergy;
    draw(state, s, RULES.handStart);
  }
  log(state, 'Both rosters revealed!');
  state.initiative = Math.random() < 0.5 ? 0 : 1;
  log(state, `Coin flip: ${state.players[state.initiative].name} takes the first ability turn.`);
  startRound(state);
}

function startRound(state) {
  state.round++;
  state.phase = 'pick';
  state.stack = []; state.passes = 0; state.turn = null;
  for (const p of state.players) {
    p.lockedPick = null; p.active = null; p.discardUsed = false; p.sphinxSees = false;
  }
  log(state, `— Round ${state.round} —`);
}

// ---------- pick ----------
function validPicks(state, side) {
  const p = state.players[side];
  const alive = p.team.map((m, i) => (m.defeated ? -1 : i)).filter(i => i >= 0);
  const filtered = alive.filter(i => !(p.team[i].key === 'minotaur' && p.lastPick === i));
  return filtered.length ? filtered : alive;
}

function lockPick(state, side, index) {
  if (state.phase !== 'pick') return err('Not in the pick phase.');
  const p = state.players[side];
  if (p.lockedPick !== null) return err('Already locked in.');
  if (!validPicks(state, side).includes(index)) return err("You can't pick that monster this round.");
  p.lockedPick = index;
  log(state, `${p.name} locked in a monster.`);
  if (state.players.every(pl => pl.lockedPick !== null)) reveal(state);
  return ok();
}

function reveal(state) {
  for (const p of state.players) {
    p.active = p.lockedPick;
    p.lastPick = p.lockedPick;
  }
  log(state, `${state.players[0].name} sends out ${activeOf(state, 0).name}; ${state.players[1].name} sends out ${activeOf(state, 1).name}.`);
  for (const p of state.players) p.energy = Math.min(RULES.energyCap, p.energy + RULES.energyGain);
  for (let s = 0; s < 2; s++) {
    const m = activeOf(state, s), p = state.players[s], o = state.players[other(s)];
    if (m.key === 'banshee' && o.energy > 0) { o.energy -= 1; log(state, `Banshee wails: ${o.name} loses 1 energy.`); }
    if (m.key === 'unicorn') {
      m.curse = 0; m.slow = 0; m.burn = 0;
      heal(m, 2);
      log(state, 'Unicorn cleanses itself and heals 2 HP.');
    }
    if (m.key === 'sphinx') { p.sphinxSees = true; log(state, `Sphinx reveals ${o.name}'s hand to ${p.name}.`); }
  }
  state.phase = 'ability';
  state.turn = state.initiative;
  state.passes = 0;
}

// ---------- helpers ----------
function activeOf(state, side) {
  const p = state.players[side];
  return p.active === null ? null : p.team[p.active];
}
function on(state, side, key, mods) {
  const m = activeOf(state, side);
  return !!m && m.key === key && !(mods && mods[side].silenced);
}
const immune = (state, side, mods) => on(state, side, 'golem', mods);
const defeatedCount = (state, side) => state.players[side].team.filter(m => m.defeated).length;
function heal(m, n) { if (!m.defeated) m.hp = Math.min(m.maxHp, m.hp + n); }

function emptyMods() {
  return { atk: 0, spd: 0, shield: 0, expose: 0, silenced: false, frenzy: 0, mend: [], siphon: 0,
    retreatTo: null, cursed: 0, storm: 0, sanctuary: 0 };
}

// Work out the round's modifiers from the stack, honoring Counterspells and Silence.
function evalStack(state) {
  const countered = new Set();
  for (let i = state.stack.length - 1; i >= 0; i--) {
    const e = state.stack[i];
    if (countered.has(e.uid)) continue;
    if (e.key === 'counterspell' && e.target != null) countered.add(e.target);
  }
  const live = state.stack.filter(e => !countered.has(e.uid) && e.key !== 'counterspell');
  const mods = [emptyMods(), emptyMods()];
  for (const e of live) if (e.key === 'silence') mods[other(e.side)].silenced = true;
  for (const e of live) {
    const me = mods[e.side], o = other(e.side), them = mods[o];
    const imm = immune(state, o, mods);
    switch (e.key) {
      case 'sharpen': me.atk += 2; break;
      case 'haste': me.spd += 2; break;
      case 'ironhide': me.shield += 3; break;
      case 'mend': me.mend.push(e.target); break;
      case 'frenzy': me.atk += 4; me.frenzy += 1; break;
      case 'slow': if (!imm) them.spd -= 3; break;
      case 'weaken': if (!imm) them.atk -= 2; break;
      case 'expose': if (!imm) them.expose += 2; break;
      case 'curse': if (!imm) them.cursed += 1; break;
      case 'siphon': me.siphon += 2; break;
      case 'retreat': me.retreatTo = e.target; break;
      case 'storm': me.storm += 1; break;
      case 'sanctuary': me.sanctuary += 1; break;
    }
  }
  return { mods, countered };
}

function cardCost(state, side, key, mods) {
  if (!mods) mods = evalStack(state).mods;
  return CARD[key].cost + (on(state, other(side), 'kraken', mods) ? 1 : 0);
}

function combatStats(state, side, mods) {
  const m = activeOf(state, side), foe = activeOf(state, other(side));
  const md = mods[side];
  const tmod = foe ? typeMod(m.type, foe.type) : 0;
  let atk = m.atk + md.atk + tmod;
  if (on(state, side, 'hydra', mods)) atk += m.hydra;
  if (on(state, side, 'wendigo', mods)) atk += defeatedCount(state, side);
  const spd = m.spd - m.slow + md.spd;
  return { atk: Math.max(0, atk), spd: Math.max(0, spd), typeMod: tmod, shield: md.shield, expose: md.expose,
    hits: on(state, side, 'cerberus', mods) ? 2 : 1 };
}

// ---------- abilities ----------
function playCard(state, side, uid, target) {
  if (state.phase !== 'ability') return err('Not in the ability phase.');
  if (state.turn !== side) return err('Not your turn.');
  const p = state.players[side];
  const hi = p.hand.findIndex(h => h.uid === uid);
  if (hi < 0) return err('That card is not in your hand.');
  const key = p.hand[hi].key, c = CARD[key];
  const { mods } = evalStack(state);
  const cost = cardCost(state, side, key, mods);
  if (p.energy < cost) return err(`Not enough energy (${cost} needed).`);
  let tgt = null;
  if (c.target === 'ally') {
    if (!Number.isInteger(target) || !p.team[target] || p.team[target].defeated) return err('Pick one of your monsters to heal.');
    tgt = target;
  } else if (c.target === 'bench') {
    if (!Number.isInteger(target) || !p.team[target] || p.team[target].defeated || target === p.active) return err('Pick a benched monster to swap in.');
    tgt = target;
  } else if (key === 'counterspell') {
    const last = [...state.stack].reverse().find(e => e.side !== side);
    if (!last) return err('There is nothing to counter.');
    tgt = last.uid;
  }
  p.energy -= cost;
  p.hand.splice(hi, 1);
  state.stack.push({ uid, key, side, target: tgt });
  let extra = '';
  if (c.target === 'ally' || c.target === 'bench') extra = ` on ${p.team[tgt].name}`;
  if (key === 'counterspell') extra = `, cancelling ${CARD[state.stack.find(e => e.uid === tgt).key].name}`;
  log(state, `${p.name} plays ${c.name}${extra} (${cost} energy).`);
  state.passes = 0;
  state.turn = other(side);
  return ok();
}

function pass(state, side) {
  if (state.phase !== 'ability') return err('Not in the ability phase.');
  if (state.turn !== side) return err('Not your turn.');
  state.passes++;
  log(state, `${state.players[side].name} passes.`);
  if (state.passes >= 2) resolveRound(state);
  else state.turn = other(side);
  return ok();
}

function discardForEnergy(state, side, uid) {
  if (state.phase !== 'ability') return err('Not in the ability phase.');
  if (state.turn !== side) return err('Not your turn.');
  const p = state.players[side];
  if (p.discardUsed) return err('You already discarded for energy this round.');
  const hi = p.hand.findIndex(h => h.uid === uid);
  if (hi < 0) return err('That card is not in your hand.');
  const [card] = p.hand.splice(hi, 1);
  p.discard.push(card.key);
  p.energy = Math.min(RULES.energyCap, p.energy + 1);
  p.discardUsed = true;
  log(state, `${p.name} discards a card for +1 energy.`);
  return ok();
}

function kitsuneSwap(state, side, target) {
  if (state.phase !== 'ability') return err('Not in the ability phase.');
  if (state.turn !== side) return err('Not your turn.');
  const p = state.players[side];
  const { mods } = evalStack(state);
  if (!on(state, side, 'kitsune', mods)) return err('Kitsune is not active (or is silenced).');
  if (p.kitsuneUsed) return err('Kitsune already used its swap this game.');
  if (!Number.isInteger(target) || !p.team[target] || p.team[target].defeated || target === p.active) return err('Pick a benched monster.');
  p.active = target; p.lastPick = target; p.kitsuneUsed = true;
  log(state, `Kitsune vanishes! ${p.name} swaps in ${p.team[target].name}.`);
  return ok();
}

// ---------- resolution ----------
function damage(state, side, idx, amount, mods, src) {
  const m = state.players[side].team[idx];
  if (m.defeated || amount <= 0) return 0;
  m.hp -= amount;
  if (src) log(state, src.replace('{n}', amount));
  if (m.hp <= 0) knockOut(state, side, idx, mods);
  return amount;
}

function knockOut(state, side, idx, mods) {
  const p = state.players[side], m = p.team[idx];
  const silenced = mods && idx === p.active && mods[side].silenced;
  if (m.key === 'phoenix' && !m.phoenixUsed && !silenced) {
    m.phoenixUsed = true; m.hp = 2;
    log(state, `Phoenix falls... and rises from the ashes at 2 HP!`);
    return 'revived';
  }
  m.hp = 0; m.defeated = true;
  log(state, `${p.name}'s ${m.name} is defeated!`);
  return 'ko';
}

// Runs everything up to and including the clash and its after-effects. Returns a summary.
function runClash(state) {
  let { mods } = evalStack(state);
  for (let s = 0; s < 2; s++) {
    const t = mods[s].retreatTo, p = state.players[s];
    if (t !== null && p.team[t] && !p.team[t].defeated && t !== p.active) {
      log(state, `${p.name} retreats ${activeOf(state, s).name} and sends in ${p.team[t].name}.`);
      p.active = t; p.lastPick = t;
    }
  }
  ({ mods } = evalStack(state));

  // Instant effects
  for (let s = 0; s < 2; s++) {
    const p = state.players[s], o = state.players[other(s)], md = mods[s];
    for (const t of md.mend) if (p.team[t] && !p.team[t].defeated) { heal(p.team[t], 3); log(state, `${p.team[t].name} is mended for 3 HP.`); }
    if (md.siphon) {
      const take = Math.min(md.siphon, o.energy);
      o.energy -= take; p.energy = Math.min(RULES.energyCap, p.energy + take);
      log(state, `${p.name} siphons ${take} energy.`);
    }
    if (md.cursed) { activeOf(state, s).curse += 3 * md.cursed; log(state, `${activeOf(state, s).name} is cursed.`); }
    if (md.storm) { state.storm += 2 * md.storm; log(state, 'A storm rolls in.'); }
    if (md.sanctuary) { p.sanctuary += 3 * md.sanctuary; log(state, `${p.name} raises a Sanctuary.`); }
  }

  const before = [0, 1].map(s => activeOf(state, s).hp);
  const actIdx = [0, 1].map(s => state.players[s].active);
  const down = [false, false];
  const isDown = s => down[s] || activeOf(state, s).defeated;

  if (state.storm > 0) {
    for (let s = 0; s < 2; s++) {
      const m = activeOf(state, s), hpB = m.hp, usedB = m.phoenixUsed;
      damage(state, s, actIdx[s], 1, mods, `The storm strikes ${m.name} for {n}.`);
      if (m.defeated || (!usedB && m.phoenixUsed && hpB <= 1)) down[s] = true;
    }
    state.storm--;
  }

  const st = [combatStats(state, 0, mods), combatStats(state, 1, mods)];
  const shield = [st[0].shield, st[1].shield];

  const strike = (a, ignoreAttackerDown) => {
    const d = other(a);
    if ((!ignoreAttackerDown && isDown(a)) || isDown(d)) return;
    const attacker = activeOf(state, a), target = activeOf(state, d);
    for (let h = 0; h < st[a].hits; h++) {
      if (isDown(d)) break;
      let dmg = st[a].atk + st[d].expose - (on(state, d, 'jormungandr', mods) ? 1 : 0);
      dmg = Math.max(0, dmg);
      const absorbed = Math.min(shield[d], dmg);
      shield[d] -= absorbed; dmg -= absorbed;
      if (dmg > 0) {
        target.hp -= dmg;
        log(state, `${attacker.name} hits ${target.name} for ${dmg}${absorbed ? ` (${absorbed} blocked)` : ''}.`);
        if (on(state, a, 'salamander', mods) && !immune(state, d, mods)) target.burn = Math.max(target.burn, 1);
        if (on(state, a, 'basilisk', mods) && !immune(state, d, mods)) { target.slow += 1; }
        if (target.hp <= 0) {
          knockOut(state, d, actIdx[d], mods);
          down[d] = true;
        }
      } else {
        log(state, `${attacker.name} hits ${target.name} but deals no damage${absorbed ? ` (${absorbed} blocked)` : ''}.`);
      }
    }
  };

  let first = null;
  if (st[0].spd > st[1].spd) first = 0; else if (st[1].spd > st[0].spd) first = 1;
  if (first !== null) {
    strike(first);
    strike(other(first));
  } else {
    // Simultaneous: both strike even if one falls during the exchange.
    const downBefore = down.slice();
    strike(0, false);
    strike(1, !downBefore[1]);
  }

  // After-clash effects
  for (let s = 0; s < 2; s++) {
    const m = activeOf(state, s), p = state.players[s];
    if (m.defeated || down[s]) continue;
    if (on(state, s, 'griffin', mods) && first === s) { p.energy = Math.min(RULES.energyCap, p.energy + 1); log(state, 'Griffin strikes first and gains 1 energy.'); }
    if (on(state, s, 'hydra', mods) && m.hydra < 3) { m.hydra++; log(state, `Hydra grows a head (+${m.hydra} ATK).`); }
  }
  for (let s = 0; s < 2; s++) {
    const m = activeOf(state, s);
    if (mods[s].frenzy && !m.defeated) damage(state, s, actIdx[s], 2 * mods[s].frenzy, mods, `${m.name} takes {n} from Frenzy.`);
  }
  for (let s = 0; s < 2; s++) {
    const m = activeOf(state, s), p = state.players[s];
    if (on(state, s, 'nymph', mods) && !m.defeated && !down[s]) {
      const bench = p.team.filter((x, i) => i !== p.active && !x.defeated && x.hp < x.maxHp)
        .sort((a, b) => (a.hp - a.maxHp) - (b.hp - b.maxHp));
      if (bench.length) { heal(bench[0], 2); log(state, `Nymph heals ${bench[0].name} for 2.`); }
    }
  }

  const taken = [0, 1].map(s => Math.max(0, before[s] - activeOf(state, s).hp) + (activeOf(state, s).defeated ? 100 : 0));
  let loser = null;
  if (taken[0] > taken[1]) loser = 0; else if (taken[1] > taken[0]) loser = 1;
  return { first, loser, taken, mods };
}

function cleanup(state, res) {
  for (let s = 0; s < 2; s++) {
    const p = state.players[s];
    p.team.forEach((m, i) => {
      if (m.defeated) return;
      if (m.burn > 0) { const b = m.burn; m.burn = 0; damage(state, s, i, b, null, `${m.name} burns for {n}.`); }
      if (!m.defeated && m.curse > 0) { m.curse--; damage(state, s, i, 1, null, `The curse drains 1 HP from ${m.name}.`); }
    });
    if (p.sanctuary > 0) {
      p.team.forEach(m => heal(m, 1));
      p.sanctuary--;
      log(state, `${p.name}'s Sanctuary heals their monsters by 1.`);
    }
  }
  for (const e of state.stack) state.players[e.side].discard.push(e.key);
  state.stack = [];

  const kos = [defeatedCount(state, 0), defeatedCount(state, 1)];
  const lost = kos.map(k => k >= RULES.koToWin);
  if (lost[0] || lost[1]) {
    if (lost[0] && lost[1]) {
      const hp = [0, 1].map(s => state.players[s].team.reduce((a, m) => a + (m.defeated ? 0 : m.hp), 0));
      if (hp[0] !== hp[1]) state.winner = hp[0] > hp[1] ? 0 : 1;
      else if (state.players[0].energy !== state.players[1].energy) state.winner = state.players[0].energy > state.players[1].energy ? 0 : 1;
      else state.winner = -1;
      state.endReason = 'Both sides lost their third monster at once — tiebreaker.';
    } else {
      state.winner = lost[0] ? 1 : 0;
      state.endReason = `${state.players[state.winner].name} defeated ${RULES.koToWin} monsters.`;
    }
    state.phase = 'over';
    state.turn = null;
    log(state, state.winner === -1 ? 'The match is a draw!' : `${state.players[state.winner].name} wins!`);
    return;
  }
  for (let s = 0; s < 2; s++) draw(state, s, RULES.drawPerRound);
  if (res.loser !== null) state.initiative = res.loser;
  startRound(state);
}

function resolveRound(state) {
  state.phase = 'clash';
  const res = runClash(state);
  cleanup(state, res);
}

// Preview the clash on a throwaway copy (used for the UI and the CPU).
function previewClash(state) {
  const copy = structuredClone(state);
  copy._silent = true;
  const res = runClash(copy);
  return {
    hp: [0, 1].map(s => activeOf(copy, s).hp),
    defeated: [0, 1].map(s => activeOf(copy, s).defeated),
    active: [0, 1].map(s => copy.players[s].active),
    first: res.first,
  };
}

// ---------- dispatch ----------
function ok() { return { ok: true }; }
function err(error) { return { ok: false, error }; }

function act(state, side, a) {
  if (!a || typeof a !== 'object') return err('Bad action.');
  if (state.phase === 'over') return err('The match is over.');
  switch (a.type) {
    case 'lockTeam': return lockTeam(state, side, a.keys);
    case 'lockPick': return lockPick(state, side, a.index);
    case 'play': return playCard(state, side, a.uid, a.target);
    case 'pass': return pass(state, side);
    case 'discard': return discardForEnergy(state, side, a.uid);
    case 'kitsune': return kitsuneSwap(state, side, a.target);
    default: return err('Unknown action.');
  }
}

// Who is the engine waiting on? Used for timers.
function pendingKey(state) {
  if (state.phase === 'team') return `team`;
  if (state.phase === 'pick') return `pick:${state.round}`;
  if (state.phase === 'ability') return `ability:${state.round}:${state.stack.length}:${state.passes}:${state.turn}`;
  return null;
}
function phaseSeconds(state) {
  return { team: RULES.teamSeconds, pick: RULES.pickSeconds, ability: RULES.turnSeconds }[state.phase] || 0;
}

function randomTeam() {
  return shuffle(ROSTER.map(m => m.key)).slice(0, RULES.teamSize);
}

// Timer ran out: act for whoever is late.
function autoAct(state) {
  if (state.phase === 'team') {
    for (let s = 0; s < 2; s++) if (!state.players[s].teamKeys) { lockTeam(state, s, randomTeam()); }
  } else if (state.phase === 'pick') {
    for (let s = 0; s < 2; s++) {
      if (state.phase !== 'pick') break;
      if (state.players[s].lockedPick === null) {
        const v = validPicks(state, s);
        lockPick(state, s, v[Math.floor(Math.random() * v.length)]);
      }
    }
  } else if (state.phase === 'ability') {
    log(state, `${state.players[state.turn].name} ran out of time.`);
    pass(state, state.turn);
  }
}

// What one player is allowed to see.
function viewFor(state, side) {
  const inMatch = state.phase !== 'team';
  const { mods, countered } = inMatch && state.phase !== 'over' ? evalStack(state) : { mods: [emptyMods(), emptyMods()], countered: new Set() };
  const revealed = state.phase === 'ability';
  const players = state.players.map((p, s) => {
    const mine = s === side;
    const seeHand = mine || (state.players[side].sphinxSees && revealed);
    return {
      name: p.name, isCpu: p.isCpu,
      teamLocked: !!p.teamKeys,
      team: inMatch ? p.team : (mine && p.teamKeys ? p.teamKeys.map(makeMonster) : []),
      energy: p.energy,
      handCount: p.hand.length,
      deckCount: p.deck.length,
      hand: seeHand ? p.hand.map(h => ({ ...h, cost: mine ? cardCost(state, s, h.key, mods) : CARD[h.key].cost })) : null,
      locked: p.lockedPick !== null,
      lockedPick: mine ? p.lockedPick : null,
      active: revealed || state.phase === 'over' ? p.active : null,
      lastPick: p.lastPick,
      kos: inMatch ? defeatedCount(state, other(s)) : 0,
      kitsuneUsed: p.kitsuneUsed, discardUsed: p.discardUsed, sanctuary: p.sanctuary,
      silenced: mods[s].silenced,
    };
  });
  let stats = null, preview = null;
  if (revealed) {
    stats = [combatStats(state, 0, mods), combatStats(state, 1, mods)];
    try { preview = previewClash(state); } catch (e) { preview = null; }
  }
  return {
    you: side, phase: state.phase, round: state.round, turn: state.turn, passes: state.passes,
    initiative: state.initiative, winner: state.winner, endReason: state.endReason,
    deadline: state.deadline, storm: state.storm,
    validPicks: state.phase === 'pick' ? validPicks(state, side) : [],
    stack: state.stack.map(e => ({ key: e.key, side: e.side, countered: countered.has(e.uid),
      targetName: e.target != null && CARD[e.key].target !== 'none' ? state.players[e.side].team[e.target].name : null })),
    players, stats, preview, log: state.log.slice(-60),
  };
}

module.exports = {
  RULES, ROSTER, DECK, TYPES, MON, CARD, typeMod,
  newGame, act, autoAct, pendingKey, phaseSeconds, viewFor, evalStack, combatStats, cardCost,
  previewClash, validPicks, activeOf, randomTeam,
};
