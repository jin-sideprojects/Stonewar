/**
 * Cloudflare Workers + Durable Objects Backend for Stonewar (Neon Curling Arena)
 * Serves static assets via env.ASSETS and handles real-time WebSocket rooms (/ws)
 * plus active room listing (/api/rooms).
 */

export class RoomDirectory {
  constructor(state) {
    this.state = state;
    this.rooms = new Map();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/update') {
      const data = await request.json();
      if (data.playerCount <= 0) {
        this.rooms.delete(data.roomCode);
      } else {
        this.rooms.set(data.roomCode, {
          roomCode: data.roomCode,
          playerCount: data.playerCount,
          hostName: data.hostName || 'HOST',
          rules: data.rules
        });
      }
      return new Response('OK');
    }

    return new Response(
      JSON.stringify({ rooms: Array.from(this.rooms.values()) }),
      {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-cache'
        }
      }
    );
  }
}

export class CurlingRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.clients = new Map(); // WebSocket -> { roomCode, clientId, nickname, teamId, slotInTeam }
    this.rules = { maxPlayers: 2, stonesPerTeam: 4, maxEnds: 4 };
    this.roomCode = '1234';
  }

  async syncDirectory() {
    if (!this.env.ROOM_DIRECTORY) return;
    const dirId = this.env.ROOM_DIRECTORY.idFromName('global');
    const dirStub = this.env.ROOM_DIRECTORY.get(dirId);
    const players = Array.from(this.clients.values());
    await dirStub.fetch('https://directory/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomCode: this.roomCode,
        playerCount: players.length,
        hostName: players[0]?.nickname || 'HOST',
        rules: this.rules
      })
    });
  }

  broadcast(messageObj, excludeWs = null) {
    const text = JSON.stringify(messageObj);
    for (const ws of this.clients.keys()) {
      if (ws !== excludeWs) {
        try {
          ws.send(text);
        } catch (e) {
          // Ignore closed socket
        }
      }
    }
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    server.addEventListener('message', async event => {
      try {
        const msg = JSON.parse(event.data);
        if (!msg || !msg.type) return;

        if (msg.type === 'JOIN_ROOM') {
          this.roomCode = (msg.roomCode || '1234').toUpperCase();
          if (this.clients.size === 0) {
            this.rules = {
              maxPlayers: Number(msg.maxPlayers) || 2,
              stonesPerTeam: Number(msg.stonesPerTeam) || 4,
              maxEnds: Number(msg.maxEnds) || 4
            };
          }

          const existing = Array.from(this.clients.values());
          const cyanCount = existing.filter(p => p.teamId === 0).length;
          const magCount = existing.filter(p => p.teamId === 1).length;
          const assignedTeamId = cyanCount <= magCount ? 0 : 1;
          const slotInTeam = assignedTeamId === 0 ? cyanCount : magCount;

          this.clients.set(server, {
            roomCode: this.roomCode,
            clientId: msg.clientId,
            nickname: msg.nickname || 'PLAYER',
            teamId: assignedTeamId,
            slotInTeam
          });

          const players = Array.from(this.clients.values());
          this.broadcast({
            type: 'ROOM_STATE',
            roomCode: this.roomCode,
            playerCount: players.length,
            players,
            rules: this.rules
          });
          await this.syncDirectory();
          return;
        }

        // Relay game events to all other peers in the room
        this.broadcast(msg, server);
      } catch (e) {
        // Ignore malformed JSON
      }
    });

    const handleClose = async () => {
      if (this.clients.has(server)) {
        this.clients.delete(server);
        const players = Array.from(this.clients.values());
        if (players.length > 0) {
          this.broadcast({
            type: 'ROOM_STATE',
            roomCode: this.roomCode,
            playerCount: players.length,
            players,
            rules: this.rules
          });
        }
        await this.syncDirectory();
      }
    };

    server.addEventListener('close', handleClose);
    server.addEventListener('error', handleClose);

    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. Live Room List Endpoint (/api/rooms)
    if (url.pathname === '/api/rooms') {
      const dirId = env.ROOM_DIRECTORY.idFromName('global');
      const dirStub = env.ROOM_DIRECTORY.get(dirId);
      return dirStub.fetch(request);
    }

    // 2. WebSocket Room Endpoint (/ws?room=1234)
    if (url.pathname === '/ws') {
      const roomCode = (url.searchParams.get('room') || '1234').toUpperCase();
      const roomId = env.CURLING_ROOM.idFromName(roomCode);
      const roomStub = env.CURLING_ROOM.get(roomId);
      return roomStub.fetch(request);
    }

    // 3. Serve Static Web Game Assets (index.html, src/*)
    return env.ASSETS.fetch(request);
  }
};
