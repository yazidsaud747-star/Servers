const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const rooms = new Map();
const MAX_PLAYERS = 4;

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? makeCode() : code;
}

function makePlayer(id, name, aircraft, slot) {
  return {
    id,
    name: (name || 'طيار').toString().slice(0, 20),
    aircraft: aircraft || 'F-15',
    slot,
    hp: 100,
    pos: [0, 0, 0],
    quat: [0, 0, 0, 1],
    vel: [0, 0, 0],
    throttle: 0,
    gear: true,
    cobra: false
  };
}

app.get('/', (_, res) => {
  res.status(200).send('Saqr Al-Jaw Multiplayer Server is running.');
});

app.get('/health', (_, res) => {
  res.status(200).json({ ok: true, rooms: rooms.size });
});

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('createRoom', ({ name, aircraft }, cb) => {
    const code = makeCode();
    const mapSeed = Math.floor(Math.random() * 1_000_000);
    const player = makePlayer(socket.id, name, aircraft, 0);

    rooms.set(code, {
      code,
      hostId: socket.id,
      mapSeed,
      started: false,
      players: new Map([[socket.id, player]])
    });

    currentRoom = code;
    socket.join(code);
    cb?.({ ok: true, code, mapSeed, slot: 0, players: [player] });
  });

  socket.on('joinRoom', ({ code, name, aircraft }, cb) => {
    const roomCode = (code || '').trim().toUpperCase();
    const room = rooms.get(roomCode);

    if (!room) return cb?.({ ok: false, error: 'الغرفة غير موجودة' });
    if (room.players.size >= MAX_PLAYERS) return cb?.({ ok: false, error: 'الغرفة ممتلئة' });

    const usedSlots = new Set([...room.players.values()].map((p) => p.slot));
    let slot = 0;
    while (usedSlots.has(slot)) slot++;

    const player = makePlayer(socket.id, name, aircraft, slot);
    room.players.set(socket.id, player);
    currentRoom = roomCode;
    socket.join(roomCode);

    socket.to(roomCode).emit('playerJoined', player);
    cb?.({
      ok: true,
      code: roomCode,
      mapSeed: room.mapSeed,
      slot,
      players: [...room.players.values()]
    });
  });

  socket.on('startMatch', (payload = {}) => {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (!room || room.hostId !== socket.id) return;

    room.started = true;
    const startPayload = {
      roomCode: currentRoom,
      mapSeed: room.mapSeed,
      mode: payload.mode || 'pvp',
      pvp: true
    };
    io.to(currentRoom).emit('matchStarted', startPayload);
  });

  socket.on('state', (s) => {
    if (!currentRoom || !s) return;
    const p = rooms.get(currentRoom)?.players.get(socket.id);
    if (!p) return;

    Object.assign(p, {
      pos: Array.isArray(s.pos) ? s.pos : p.pos,
      quat: Array.isArray(s.quat) ? s.quat : p.quat,
      vel: Array.isArray(s.vel) ? s.vel : p.vel,
      throttle: typeof s.throttle === 'number' ? s.throttle : p.throttle,
      gear: typeof s.gear === 'boolean' ? s.gear : p.gear,
      cobra: typeof s.cobra === 'boolean' ? s.cobra : p.cobra,
      hp: typeof s.hp === 'number' ? s.hp : p.hp
    });

    socket.to(currentRoom).emit('playerState', { id: socket.id, ...s });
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
      socket.to(currentRoom).emit(outEv, { id: socket.id, ...payload });
    });
  }

  socket.on('disconnect', () => {
    if (!currentRoom) return;
    const room = rooms.get(currentRoom);
    if (!room) return;

    room.players.delete(socket.id);
    socket.to(currentRoom).emit('playerLeft', { id: socket.id });

    if (room.players.size === 0) {
      rooms.delete(currentRoom);
      return;
    }

    if (room.hostId === socket.id) {
      const nextHost = room.players.values().next().value;
      if (nextHost) {
        room.hostId = nextHost.id;
        io.to(currentRoom).emit('hostChanged', { hostId: nextHost.id });
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Saqr Al-Jaw server listening on port ${PORT}`);
});
