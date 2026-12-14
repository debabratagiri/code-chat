const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout: 60000,
  pingInterval: 25000
});
app.use((req, res, next) => {
  res.setHeader('bypass-tunnel-reminder', 'true');
  next();
});
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

// In-memory room state (simple, no DB needed)
const rooms = new Map(); // code -> { hostId, clients: Set<socketId>, history: Message[] }
const socketToRoom = new Map(); // socketId -> roomCode

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function getOrCreateRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, { hostId: null, clients: new Set(), history: [] });
  }
  return rooms.get(code);
}

function cleanupEmptyRooms() {
  for (const [code, room] of rooms) {
    if (room.clients.size === 0) rooms.delete(code);
  }
}

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  // Clients send only a hashed room ID (fingerprint of their code), never the
  // plain code itself — so the server cannot derive the encryption key.
  socket.on('create-room', (roomId, callback) => {
    if (typeof roomId === 'function') { callback = roomId; roomId = generateCode(); }
    const code = String(roomId || '').trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(code)) {
      return callback?.({ success: false, error: 'Invalid room ID' });
    }
    const room = getOrCreateRoom(code);
    room.hostId = socket.id;
    socket.join(code);
    socketToRoom.set(socket.id, code);
    room.clients.add(socket.id);
    console.log(`Room created: ${code.slice(0, 8)}… by ${socket.id}`);
    callback?.({ success: true, code, history: room.history });
  });

  socket.on('join-room', (code, callback) => {
    code = String(code || '').trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(code)) {
      return callback({ success: false, error: 'Invalid room ID' });
    }
    const room = rooms.get(code);
    if (!room) {
      return callback({ success: false, error: 'Room not found' });
    }
    socket.join(code);
    socketToRoom.set(socket.id, code);
    room.clients.add(socket.id);
    console.log(`Joined: ${socket.id} -> ${code} (${room.clients.size} clients)`);
    callback({ success: true, code, history: room.history });
  });

  socket.on('chat-message', (content, callback) => {
    const code = socketToRoom.get(socket.id);
    if (!code) return callback?.({ success: false, error: 'Not in a room' });
    const room = rooms.get(code);
    if (!room) return callback?.({ success: false, error: 'Room gone' });

    const msg = {
      id: Date.now() + Math.random(),
      content,
      from: socket.id,
      time: new Date().toISOString()
    };
    room.history.push(msg);
    if (room.history.length > 200) room.history.shift(); // limit history

    io.to(code).emit('chat-message', msg);
    callback?.({ success: true, message: msg });
  });

  socket.on('disconnect', () => {
    const code = socketToRoom.get(socket.id);
    if (code) {
      const room = rooms.get(code);
      if (room) {
        room.clients.delete(socket.id);
        socket.to(code).emit('user-left', { peerId: socket.id });
        if (room.hostId === socket.id && room.clients.size > 0) {
          // Transfer host to next client
          room.hostId = room.clients.values().next().value;
        }
        console.log(`Left: ${socket.id} from ${code} (${room.clients.size} left)`);
      }
      socketToRoom.delete(socket.id);
    }
    cleanupEmptyRooms();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});