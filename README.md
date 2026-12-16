# Monster's Den

A 1v1 online card battler. Each player secretly picks 5 mythical monsters (both rosters are then revealed), then the players take turns playing abilities from a shared deck to win clashes. First to defeat 3 enemy monsters wins.

## Run locally
```
npm install
npm start        # http://localhost:3000
npm run sim      # 300 CPU-vs-CPU games as a smoke test
```

## Layout
- `server.js` — Express + Socket.IO, rooms, timers, CPU scheduling
- `engine/engine.js` — rules engine (pure state transitions)
- `engine/cpu.js` — rules-based CPU opponent
- `data/roster.json`, `data/deck.json`, `data/types.json` — tune stats, costs, copies and the type chart here
- `public/` — client (vanilla JS)
