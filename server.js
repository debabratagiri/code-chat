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

// ==================== COUNTRY BLOCKING CONFIG ====================
// Add ISO-2 country codes you want to BLOCK from accessing this chat.
// Example: ['IR','KP','SY','BY'] blocks Iran, North Korea, Syria, Belarus.
const BLOCKED_COUNTRIES = [];

// Rate limiting: max messages per IP per minute
const MSG_RATE_LIMIT = 60; // messages per minute per IP
const msgCounts = new Map(); // ip -> { count, resetAt }

// Country lookup cache (IP -> {country, countryCode})
const countryCache = new Map(); // ip -> {country, code, expiry}

function getClientIP(socket) {
  return socket.handshake.address || socket.client.conn.remoteAddress || 'unknown';
}

async function lookupCountry(ip) {
  if (ip === 'unknown' || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('::ffff:127')) {
    return { country: 'Localhost', code: 'XX' };
  }
  const cached = countryCache.get(ip);
  if (cached && cached.expiry > Date.now()) return cached;
  try {
    const res = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,message`);
    const data = await res.json();
    if (data.status === 'success') {
      const result = { country: data.country, code: data.countryCode, expiry: Date.now() + 24 * 60 * 60 * 1000 };
      countryCache.set(ip, result);
      return result;
    }
  } catch (e) {
    // silent fallback — don't block on lookup failure
  }
  return { country: 'Unknown', code: '??' };
}

function isBlockedCountry(code) {
  return BLOCKED_COUNTRIES.includes(code);
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = msgCounts.get(ip);
  if (!entry || now > entry.resetAt) {
    msgCounts.set(ip, { count: 1, resetAt: now + 60 * 1000 });
    return true;
  }
  if (entry.count >= MSG_RATE_LIMIT) return false;
  entry.count++;
  return true;
}
// ==================================================================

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

io.use(async (socket, next) => {
  const ip = getClientIP(socket);
  const info = await lookupCountry(ip);
  if (isBlockedCountry(info.code)) {
    return next(new Error(`Access denied from ${info.country} (${info.code})`));
  }
  next();
});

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
    const ip = getClientIP(socket);
    if (!checkRateLimit(ip)) {
      return callback?.({ success: false, error: 'Rate limit exceeded. Please slow down.' });
    }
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