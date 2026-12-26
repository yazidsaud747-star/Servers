const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.get('/', (_req, res) => res.status(200).send('Saqr Al-Jaw Multiplayer Server is LIVE'));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const rooms = new Map();
const normCode = (c) => String(c || '').trim().toUpperCase();

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeCode() : code;
}

function roomSnapshot(room) {
  return {
    roomCode: room.code,
    hostId: room.hostId,
    mapId: room.mapId,
    spawnAirport: room.spawnAirport,
    mode: room.mode,
    started: room.started,
    players: Array.from(room.players.values())
  };
}

io.on('connection', (socket) => {
  function handleCreate(data = {}) {
    const code = normCode(data.roomCode) || makeCode();
    const room = {
      code,
      hostId: socket.id,
      mapId: data.mapId || 'metro_airports',
      spawnAirport: data.spawnAirport || 'A',
      mode: data.mode || 'pvp',
      started: false,
      players: new Map()
    };
    room.players.set(socket.id, {
      id: socket.id,
      name: data.name || 'طيار (المضيف)',
      jet: data.jet || 'F-16',
      mapId: room.mapId,
      spawnAirport: room.spawnAirport,
      isHost: true
    });
    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    const snap = roomSnapshot(room);
    socket.emit('roomCreated', snap);
    io.to(code).emit('roomUpdate', snap);
  }

  function handleJoin(data = {}) {
    const code = normCode(data.roomCode);
    const room = rooms.get(code);
    if (!room) {
      socket.emit('roomError', { message: 'الغرفة غير موجودة' });
      return;
    }
    if (room.players.size >= 4 && !room.players.has(socket.id)) {
      socket.emit('roomError', { message: 'الغرفة ممتلئة' });
      return;
    }

    room.players.set(socket.id, {
      id: socket.id,
      name: data.name || 'لاعب',
      jet: data.jet || 'F-16',
      mapId: room.mapId,
      spawnAirport: data.spawnAirport || 'B',
      isHost: socket.id === room.hostId
    });
    socket.join(code);
    socket.data.roomCode = code;

    const snap = roomSnapshot(room);
    socket.emit('roomJoined', snap);
    io.to(code).emit('roomUpdate', snap);
  }

  function handleSelectMap(data = {}) {
    const code = normCode(data.roomCode || socket.data.roomCode);
    const room = rooms.get(code);
    if (!room) return;
    if (data.mapId) room.mapId = data.mapId;
    if (data.spawnAirport) room.spawnAirport = data.spawnAirport;
    const snap = roomSnapshot(room);
    io.to(code).emit('mapSelected', { mapId: room.mapId, spawnAirport: room.spawnAirport });
    io.to(code).emit('roomUpdate', snap);
  }

  function handleStart(data = {}) {
    const code = normCode(data.roomCode || socket.data.roomCode);
    const room = rooms.get(code);
    if (!room) return;
    if (data.mapId) room.mapId = data.mapId;
    if (data.spawnAirport) room.spawnAirport = data.spawnAirport;
    if (data.mode) room.mode = data.mode;
    room.started = true;

    const payload = {
      roomCode: code,
      mapId: room.mapId,
      spawnAirport: room.spawnAirport,
      mode: room.mode,
      players: Array.from(room.players.values())
    };
    io.to(code).emit('matchStarted', payload);
    io.to(code).emit('match_started', payload);
    io.to(code).emit('gameStarted', payload);
    io.to(code).emit('game_started', payload);
  }

  socket.on('createRoom', handleCreate);
  socket.on('create_room', handleCreate);
  socket.on('joinRoom', handleJoin);
  socket.on('join_room', handleJoin);

  socket.on('selectMap', handleSelectMap);
  socket.on('select_map', handleSelectMap);

  socket.on('startMatch', handleStart);
  socket.on('start_match', handleStart);
  socket.on('startGame', handleStart);
  socket.on('start_game', handleStart);

  socket.on('playerState', (state = {}) => {
    const code = normCode(state.roomCode || socket.data.roomCode);
    if (!code) return;
    socket.to(code).emit('playerState', { ...state, id: socket.id });
  });

  socket.on('disconnect', () => {
    const code = socket.data.roomCode;
    const room = code ? rooms.get(code) : null;
    if (!room) return;
    room.players.delete(socket.id);
    if (room.players.size === 0) {
      rooms.delete(code);
      return;
    }
    if (room.hostId === socket.id) {
      const nextHost = room.players.keys().next().value;
      room.hostId = nextHost;
      const p = room.players.get(nextHost);
      if (p) p.isHost = true;
    }
    io.to(code).emit('roomUpdate', roomSnapshot(room));
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server running on port', PORT));
