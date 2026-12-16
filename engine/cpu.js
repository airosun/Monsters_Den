'use strict';
// Simple rules-based CPU opponent. Returns the next action for `side`, or null if it has nothing to do.
const E = require('./engine');

function scoreOutcome(state, side, preview) {
  const o = 1 - side;
  const me = E.activeOf(state, side), foe = E.activeOf(state, o);
  // Use the preview's resulting HP; compare against current HP of whoever ends up active.
  const myLoss = (state.players[side].team[preview.active[side]].hp) - preview.hp[side];
  const foeLoss = (state.players[o].team[preview.active[o]].hp) - preview.hp[o];
  void me; void foe;
  return foeLoss - myLoss + (preview.defeated[o] ? 8 : 0) - (preview.defeated[side] ? 8 : 0);
}

function pickTeam() {
  // Favor solid stat lines, keep some variety in types.
  const scored = E.ROSTER.map(m => ({ k: m.key, t: m.type, s: m.atk * 1.2 + m.spd + m.hp / 2 + Math.random() * 6 }))
    .sort((a, b) => b.s - a.s);
  const team = [], types = new Set();
  for (const m of scored) { if (team.length < 5 && !types.has(m.t)) { team.push(m.k); types.add(m.t); } }
  for (const m of scored) { if (team.length < 5 && !team.includes(m.k)) team.push(m.k); }
  return team;
}

function choosePick(state, side) {
  const me = state.players[side], foe = state.players[1 - side];
  const foes = foe.team.filter(m => !m.defeated);
  let best = null, bestScore = -Infinity;
  for (const i of E.validPicks(state, side)) {
    const m = me.team[i];
    let s = 0;
    for (const f of foes) s += E.typeMod(m.type, f.type) - E.typeMod(f.type, m.type);
    s = s / Math.max(1, foes.length) * 2;
    s += (m.hp / m.maxHp) * 3 + m.atk * 0.4 + Math.random() * 2.5;
    if (s > bestScore) { bestScore = s; best = i; }
  }
  return best;
}

function chooseAbility(state, side) {
  const p = state.players[side];
  const base = scoreOutcome(state, side, E.previewClash(state));
  let best = null, bestGain = 0.75;
  for (const h of p.hand) {
    const card = E.CARD[h.key];
    const cost = E.cardCost(state, side, h.key);
    if (cost > p.energy) continue;
    let targets = [null];
    if (card.target === 'ally') targets = p.team.map((m, i) => (!m.defeated && m.hp < m.maxHp ? i : -1)).filter(i => i >= 0);
    if (card.target === 'bench') targets = p.team.map((m, i) => (!m.defeated && i !== p.active ? i : -1)).filter(i => i >= 0);
    for (const t of targets) {
      const copy = structuredClone(state);
      copy._silent = true;
      const r = E.act(copy, side, { type: 'play', uid: h.uid, target: t });
      if (!r.ok) continue;
      let gain;
      if (h.key === 'mend') {
        const m = p.team[t];
        gain = Math.min(3, m.maxHp - m.hp) * (t === p.active ? 1.2 : 0.8);
      } else if (h.key === 'siphon') {
        gain = Math.min(2, state.players[1 - side].energy) * 0.9;
      } else if (h.key === 'curse') {
        gain = 2;
      } else if (h.key === 'sanctuary') {
        gain = p.team.filter(m => !m.defeated && m.hp < m.maxHp).length * 1.2;
      } else {
        gain = scoreOutcome(copy, side, E.previewClash(copy)) - base;
      }
      // Spending energy has a cost; banking is worth something.
      gain -= cost * 0.35;
      if (gain > bestGain) { bestGain = gain; best = { type: 'play', uid: h.uid, target: t }; }
    }
  }
  return best;
}

function decide(state, side) {
  const p = state.players[side];
  if (state.phase === 'team') return p.teamKeys ? null : { type: 'lockTeam', keys: pickTeam() };
  if (state.phase === 'pick') return p.lockedPick !== null ? null : { type: 'lockPick', index: choosePick(state, side) };
  if (state.phase === 'ability' && state.turn === side) {
    const play = chooseAbility(state, side);
    if (play) return play;
    if (!p.discardUsed && p.hand.length >= 6 && p.energy < 8) {
      const worst = [...p.hand].sort((a, b) => E.CARD[b.key].cost - E.CARD[a.key].cost)[0];
      return { type: 'discard', uid: worst.uid };
    }
    return { type: 'pass' };
  }
  return null;
}

module.exports = { decide };
