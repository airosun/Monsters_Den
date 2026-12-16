'use strict';
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const E = require('./engine/engine');
const CPU = require('./engine/cpu');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/data', (req, res) => res.json({ roster: E.ROSTER, deck: E.DECK, types: E.TYPES, rules: E.RULES }));
app.get('/healthz', (req, res) => res.send('ok'));

const rooms = new Map();

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do { code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join(''); }
  while (rooms.has(code));
  return code;
}
const cleanName = n => String(n || '').trim().slice(0, 16) || 'Player';

function seatOf(room, socketId) { return room.seats.findIndex(s => s && s.socketId === socketId); }

function startGame(room) {
  room.state = E.newGame(room.seats.map(s => s.name), room.seats.map(s => s.isCpu));
  room.pendingKey = null;
  afterChange(room);
}

function broadcast(room) {
  room.seats.forEach((seat, i) => {
    if (!seat || seat.isCpu || !seat.socketId) return;
    const view = room.state ? E.viewFor(room.state, i) : null;
    io.to(seat.socketId).emit('state', { code: room.code, seat: i, lobby: lobbyInfo(room), view });
  });
}
function lobbyInfo(room) {
  return { code: room.code, seats: room.seats.map(s => (s ? { name: s.name, isCpu: s.isCpu, online: s.isCpu || !!s.socketId } : null)) };
}

function afterChange(room) {
  const st = room.state;
  if (st) {
    const key = E.pendingKey(st);
    if (key !== room.pendingKey) {
      room.pendingKey = key;
      clearTimeout(room.timer);
      if (key) {
        const ms = E.phaseSeconds(st) * 1000;
        st.deadline = Date.now() + ms;
        room.timer = setTimeout(() => {
          if (room.state !== st || E.pendingKey(st) !== key) return;
          E.autoAct(st);
          afterChange(room);
        }, ms);
      } else {
        st.deadline = null;
      }
    }
  }
  broadcast(room);
  scheduleCpu(room);
}

function scheduleCpu(room) {
  clearTimeout(room.cpuTimer);
  const st = room.state;
  if (!st || st.phase === 'over') return;
  const side = room.seats.findIndex(s => s && s.isCpu);
  if (side < 0) return;
  const action = CPU.decide(st, side);
  if (!action) return;
  const delay = action.type === 'lockTeam' ? 1500 : action.type === 'lockPick' ? 1200 : 1100;
  room.cpuTimer = setTimeout(() => {
    if (room.state !== st) return;
    const again = CPU.decide(st, side);
    if (!again) return;
    const r = E.act(st, side, again);
    if (!r.ok) { console.error('CPU action rejected', again, r.error); E.act(st, side, { type: 'pass' }); }
    afterChange(room);
  }, delay);
}

io.on('connection', socket => {
  const fail = msg => socket.emit('problem', msg);

  socket.on('create', ({ name, vsCpu } = {}) => {
    const code = makeCode();
    const token = crypto.randomUUID();
    const room = { code, seats: [{ name: cleanName(name), token, socketId: socket.id, isCpu: false }, null], state: null, created: Date.now() };
    rooms.set(code, room);
    socket.join(code);
    socket.emit('seat', { code, token, seat: 0 });
    if (vsCpu) {
      room.seats[1] = { name: 'CPU', token: null, socketId: null, isCpu: true };
      startGame(room);
    } else {
      broadcast(room);
    }
  });

  socket.on('join', ({ code, name } = {}) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return fail('No room with that code.');
    if (room.seats[1]) return fail('That room is full.');
    const token = crypto.randomUUID();
    room.seats[1] = { name: cleanName(name), token, socketId: socket.id, isCpu: false };
    socket.join(room.code);
    socket.emit('seat', { code: room.code, token, seat: 1 });
    startGame(room);
  });

  socket.on('rejoin', ({ code, token } = {}) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room) return socket.emit('rejoinFailed');
    const i = room.seats.findIndex(s => s && s.token && s.token === token);
    if (i < 0) return socket.emit('rejoinFailed');
    room.seats[i].socketId = socket.id;
    socket.join(room.code);
    socket.emit('seat', { code: room.code, token, seat: i });
    broadcast(room);
  });

  socket.on('action', action => {
    const room = [...rooms.values()].find(r => seatOf(r, socket.id) >= 0);
    if (!room || !room.state) return fail('You are not in a game.');
    const side = seatOf(room, socket.id);
    const r = E.act(room.state, side, action);
    if (!r.ok) return fail(r.error);
    afterChange(room);
  });

  socket.on('rematch', () => {
    const room = [...rooms.values()].find(r => seatOf(r, socket.id) >= 0);
    if (!room || !room.state || room.state.phase !== 'over') return;
    startGame(room);
  });

  socket.on('leave', () => {
    const room = [...rooms.values()].find(r => seatOf(r, socket.id) >= 0);
    if (!room) return;
    room.seats[seatOf(room, socket.id)].socketId = null;
    socket.leave(room.code);
  });

  socket.on('disconnect', () => {
    for (const room of rooms.values()) {
      const i = seatOf(room, socket.id);
      if (i >= 0) { room.seats[i].socketId = null; broadcast(room); }
    }
  });
});

// Clean up rooms nobody has been connected to for an hour.
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = room.seats.some(s => s && !s.isCpu && s.socketId);
    if (anyone) room.idleSince = null;
    else if (!room.idleSince) room.idleSince = now;
    else if (now - room.idleSince > 60 * 60 * 1000) {
      clearTimeout(room.timer); clearTimeout(room.cpuTimer);
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Monster's Den listening on ${PORT}`));
