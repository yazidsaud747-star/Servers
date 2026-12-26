const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingInterval: 20000,
  pingTimeout: 30000,          // تحمّل ضعف شبكة الجوال
  maxHttpBufferSize: 1e5
});

const rooms = new Map();
const MAX_PLAYERS = 4;
const EMPTY_ROOM_MS = 90000;   // الغرفة الفاضية تنتظر رجوع اللاعبين

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeCode() : code;
}

function makePlayer(id, data, slot) {
  return {
    id,
    name: String(data.name || 'طيار').slice(0, 20),
    aircraft: String(data.aircraft || 'F-15').slice(0, 30),
    slot, hp: 100, pos: [0, 0, 0], quat: [0, 0, 0, 1], vel: [0, 0, 0],
    throttle: 0, gear: true, cobra: false
  };
}

const obj = (x) => (x && typeof x === 'object' ? x : {});

app.get('/', (_, res) => res.status(200).send('Saqr Al-Jaw Multiplayer Server is running.'));
app.get('/health', (_, res) => res.status(200).json({ ok: true, rooms: rooms.size }));

io.on('connection', (socket) => {
  let currentRoom = null;
  const getRoom = () => rooms.get(currentRoom);

  function leave() {
    const code = currentRoom;
    const room = getRoom();
    currentRoom = null;
    if (!room) return;
    room.players.delete(socket.id);
    socket.leave(code);
    socket.to(code).emit('playerLeft', { id: socket.id });

    if (room.players.size === 0) {
      room.timer = setTimeout(() => rooms.delete(code), EMPTY_ROOM_MS);
      return;
    }
    if (room.hostId === socket.id) {
      room.hostId = room.players.keys().next().value;
      io.to(code).emit('hostChanged', { hostId: room.hostId });
    }
  }

  function enter(code, room, data) {
    clearTimeout(room.timer);
    const used = new Set([...room.players.values()].map((p) => p.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const player = makePlayer(socket.id, data, slot);
    room.players.set(socket.id, player);
    if (!room.players.has(room.hostId)) room.hostId = socket.id;
    currentRoom = code;
    socket.join(code);
    return player;
  }

  const reply = (cb, room, code, player) => {
    if (typeof cb !== 'function') return;
    cb({ ok: true, code, mapSeed: room.mapSeed, slot: player.slot, started: room.started, players: [...room.players.values()] });
  };

  const startPayload = (room, code) => ({
    roomCode: code, mapSeed: room.mapSeed, mapId: room.mapId, mode: room.mode, pvp: true
  });

  socket.on('createRoom', (data, cb) => {
    leave();
    const code = makeCode();
    const room = { hostId: socket.id, mapSeed: Math.floor(Math.random() * 1e6), mapId: 0, mode: 'pvp', started: false, players: new Map() };
    rooms.set(code, room);
    reply(cb, room, code, enter(code, room, obj(data)));
  });

  socket.on('joinRoom', (data, cb) => {
    const d = obj(data);
    const code = String(d.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    const fail = (error) => typeof cb === 'function' && cb({ ok: false, error });
    if (!room) return fail('الغرفة غير موجودة');
    if (code !== currentRoom) {
      if (room.players.size >= MAX_PLAYERS) return fail('الغرفة ممتلئة');
      leave();
    }
    const player = room.players.get(socket.id) || enter(code, room, d);
    socket.to(code).emit('playerJoined', player);
    reply(cb, room, code, player);
    if (room.started) socket.emit('matchStarted', startPayload(room, code)); // اللي دخل متأخر
  });

  socket.on('startMatch', (data) => {
    const room = getRoom();
    if (!room || room.hostId !== socket.id) return;
    const d = obj(data);
    room.started = true;
    room.mode = String(d.mode || 'pvp').slice(0, 20);
    room.mapId = Number(d.mapId) || room.mapId;
    io.to(currentRoom).emit('matchStarted', startPayload(room, currentRoom));
  });

  socket.on('state', (s) => {
    const p = getRoom()?.players.get(socket.id);
    if (!p || !s || typeof s !== 'object') return;
    for (const k of ['pos', 'quat', 'vel']) if (Array.isArray(s[k])) p[k] = s[k];
    if (typeof s.hp === 'number') p.hp = s.hp;
    socket.to(currentRoom).volatile.emit('playerState', { ...s, id: socket.id });
  });

  for (const [inEv, outEv] of [
    ['fireWeapon', 'playerFire'],
    ['flare', 'playerFlare'],
    ['hit', 'playerHit'],
    ['explode', 'playerExplode'],
    ['respawn', 'playerRespawn']
  ]) {
    socket.on(inEv, (payload) => {
      if (!currentRoom) return;
      socket.to(currentRoom).emit(outEv, { ...obj(payload), id: socket.id });
    });
  }

  socket.on('disconnect', leave);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Saqr Al-Jaw server listening on port ${PORT}`));
