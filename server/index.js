import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_PORT = Number(process.env.PORT || 3080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

// Active Multiplayer Rooms: Map<roomCode, { clients: Set<socket>, rules: { maxPlayers, stonesPerTeam, maxEnds } }>
const rooms = new Map();
const socketMeta = new Map();

/**
 * Encode a JSON string into an RFC 6455 WebSocket text frame
 */
function encodeWsFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + Text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

/**
 * Decode incoming RFC 6455 WebSocket frames from a client buffer
 */
function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const isMasked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
      headerLen = 10;
    }

    const maskLen = isMasked ? 4 : 0;
    const fullFrameLen = headerLen + maskLen + payloadLen;
    if (offset + fullFrameLen > buffer.length) break;

    if (opcode === 0x8) {
      // Close frame
      messages.push({ type: '__CLOSE__' });
      offset += fullFrameLen;
      break;
    }

    if (opcode === 0x1) {
      const payloadStart = offset + headerLen + maskLen;
      const raw = Buffer.alloc(payloadLen);
      if (isMasked) {
        const maskKey = buffer.subarray(offset + headerLen, offset + headerLen + 4);
        for (let i = 0; i < payloadLen; i++) {
          raw[i] = buffer[payloadStart + i] ^ maskKey[i % 4];
        }
      } else {
        buffer.copy(raw, 0, payloadStart, payloadStart + payloadLen);
      }
      messages.push({ type: 'TEXT', data: raw.toString('utf8') });
    }

    offset += fullFrameLen;
  }

  return {
    messages,
    remaining: buffer.subarray(offset)
  };
}

function broadcastToRoom(roomCode, messageObj, excludeSocket = null) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const frame = encodeWsFrame(JSON.stringify(messageObj));
  for (const sock of room.clients) {
    if (sock !== excludeSocket && !sock.destroyed) {
      sock.write(frame);
    }
  }
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/api/rooms') {
    const list = [];
    for (const [roomCode, room] of rooms.entries()) {
      const players = Array.from(room.clients).map(s => socketMeta.get(s)).filter(Boolean);
      list.push({
        roomCode,
        playerCount: room.clients.size,
        hostName: players[0]?.nickname || 'HOST',
        rules: room.rules
      });
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    res.end(JSON.stringify({ rooms: list }));
    return;
  }

  if (pathname === '/') pathname = '/index.html';

  const safePath = path.normalize(path.join(ROOT_DIR, pathname));
  if (!safePath.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(safePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(safePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(safePath).pipe(res);
  });
});

// Handle RFC 6455 WebSocket upgrade on /ws
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const acceptKey = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${acceptKey}`,
    '\r\n'
  ];
  socket.write(headers.join('\r\n'));

  let recvBuffer = Buffer.alloc(0);

  socket.on('data', chunk => {
    recvBuffer = Buffer.concat([recvBuffer, chunk]);
    const { messages, remaining } = decodeWsFrames(recvBuffer);
    recvBuffer = remaining;

    for (const msg of messages) {
      if (msg.type === '__CLOSE__') {
        socket.end();
        return;
      }
      if (msg.type === 'TEXT') {
        try {
          const parsed = JSON.parse(msg.data);
          handleClientMessage(socket, parsed);
        } catch (e) {
          // Ignore malformed JSON
        }
      }
    }
  });

  socket.on('close', () => cleanupSocket(socket));
  socket.on('error', () => cleanupSocket(socket));
});

function handleClientMessage(socket, msg) {
  if (!msg || !msg.type) return;

  if (msg.type === 'JOIN_ROOM') {
    cleanupSocket(socket);
    const roomCode = (msg.roomCode || '1234').toUpperCase();
    if (!rooms.has(roomCode)) {
      rooms.set(roomCode, {
        clients: new Set(),
        rules: {
          maxPlayers: Number(msg.maxPlayers) || 2,
          stonesPerTeam: Number(msg.stonesPerTeam) || 4,
          maxEnds: Number(msg.maxEnds) || 4
        }
      });
    }
    const room = rooms.get(roomCode);
    room.clients.add(socket);

    // Assign balanced alternating teamId (0 = CYAN, 1 = MAGENTA) based on current room roster
    const existingList = Array.from(room.clients)
      .filter(s => s !== socket)
      .map(s => socketMeta.get(s))
      .filter(Boolean);
    const cyanCount = existingList.filter(p => p.teamId === 0).length;
    const magCount = existingList.filter(p => p.teamId === 1).length;
    const assignedTeamId = cyanCount <= magCount ? 0 : 1;
    const slotInTeam = assignedTeamId === 0 ? cyanCount : magCount;

    socketMeta.set(socket, {
      roomCode,
      clientId: msg.clientId,
      nickname: msg.nickname || 'PLAYER',
      teamId: assignedTeamId,
      slotInTeam
    });

    const players = Array.from(room.clients).map(s => socketMeta.get(s)).filter(Boolean);
    broadcastToRoom(roomCode, {
      type: 'ROOM_STATE',
      roomCode,
      playerCount: players.length,
      players,
      rules: room.rules
    });
    return;
  }

  // Relay game events (THROW_STONE, SWEEP_IMPULSE, CALL_SIGNAL, PHYSICS_SNAPSHOT) to room peers
  const meta = socketMeta.get(socket);
  const roomCode = (msg.roomCode || (meta && meta.roomCode) || '').toUpperCase();
  if (roomCode && rooms.has(roomCode)) {
    broadcastToRoom(roomCode, msg, socket);
  }
}

function cleanupSocket(socket) {
  const meta = socketMeta.get(socket);
  if (!meta) return;
  const room = rooms.get(meta.roomCode);
  if (room) {
    room.clients.delete(socket);
    if (room.clients.size === 0) {
      rooms.delete(meta.roomCode);
    } else {
      const players = Array.from(room.clients).map(s => socketMeta.get(s)).filter(Boolean);
      broadcastToRoom(meta.roomCode, {
        type: 'ROOM_STATE',
        roomCode: meta.roomCode,
        playerCount: players.length,
        players,
        rules: room.rules
      });
    }
  }
  socketMeta.delete(socket);
}

function startServer(port = DEFAULT_PORT) {
  server.once('error', err => {
    if (err.code === 'EADDRINUSE') {
      startServer(port + 1);
    } else {
      console.error(err);
    }
  });
  server.listen(port, () => {
    console.log(`🥌 Neon Curling Arena Server (HTTP + WebSocket) running at http://localhost:${port}`);
  });
}

startServer();
