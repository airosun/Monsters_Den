'use strict';
// CPU vs CPU smoke test: node test/simulate.js [games]
const E = require('../engine/engine');
const CPU = require('../engine/cpu');

const games = Number(process.argv[2] || 200);
const wins = [0, 0, 0];
const picks = {};
let rounds = 0;
for (let g = 0; g < games; g++) {
  const s = E.newGame(['A', 'B'], [true, true]);
  let guard = 0;
  while (s.phase !== 'over') {
    if (++guard > 5000) throw new Error('Game did not finish');
    let acted = false;
    for (let side = 0; side < 2; side++) {
      const a = CPU.decide(s, side);
      if (!a) continue;
      const r = E.act(s, side, a);
      if (!r.ok) throw new Error(`Illegal CPU action ${JSON.stringify(a)}: ${r.error}`);
      acted = true;
      break;
    }
    if (!acted) throw new Error(`Stuck in phase ${s.phase}`);
    // views must always build
    E.viewFor(s, 0); E.viewFor(s, 1);
  }
  for (const p of s.players) for (const m of p.team) picks[m.key] = (picks[m.key] || 0) + 1;
  wins[s.winner === -1 ? 2 : s.winner]++;
  rounds += s.round;
}
console.log(`games ${games}  wins A/B/draw ${wins.join('/')}  avg rounds ${(rounds / games).toFixed(1)}`);
console.log('pick counts:', picks);
