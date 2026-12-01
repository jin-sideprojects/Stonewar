/**
 * Real-Time Multiplayer Room Client
 * Connects via WebSocket to the authoritative Room Server (/ws) with automatic fallback
 * to BroadcastChannel so multi-tab testing works seamlessly even in static hosting environments.
 */
export class RoomClient {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.ws = null;
    this.bc = null;
    this.connected = false;
    this.clientId = 'p_' + Math.random().toString(36).substring(2, 9);
    this.nickname = 'PLAYER';
    this.roomCode = null;
    this.isHost = true;
  }

  connect(roomCode, nickname, roomRules = { maxPlayers: 4, stonesPerTeam: 4, maxEnds: 4 }) {
    this.disconnect();
    this.roomCode = (roomCode || 'NEON01').toUpperCase();
    this.nickname = nickname || 'CURLER';
    this.roomRules = typeof roomRules === 'number'
      ? { maxPlayers: roomRules, stonesPerTeam: 4, maxEnds: 4 }
      : {
          maxPlayers: roomRules.maxPlayers || 4,
          stonesPerTeam: roomRules.stonesPerTeam || 4,
          maxEnds: roomRules.maxEnds || 4
        };

    // 1. Setup BroadcastChannel for instant multi-tab sync
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`curling_room_${this.roomCode}`);
      this.bc.onmessage = event => {
        this.handleMessage(event.data);
      };
    }

    // 2. Attempt WebSocket connection to same host
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws?room=${encodeURIComponent(this.roomCode)}`;
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.connected = true;
        this.send({
          type: 'JOIN_ROOM',
          roomCode: this.roomCode,
          clientId: this.clientId,
          nickname: this.nickname,
          maxPlayers: this.roomRules.maxPlayers,
          stonesPerTeam: this.roomRules.stonesPerTeam,
          maxEnds: this.roomRules.maxEnds
        });
        if (this.callbacks.onConnectionChange) {
          this.callbacks.onConnectionChange(true, this.roomCode);
        }
      };

      this.ws.onmessage = event => {
        try {
          const data = JSON.parse(event.data);
          this.handleMessage(data);
        } catch (err) {
          console.warn('Invalid WS message', err);
        }
      };

      this.ws.onclose = () => {
        this.connected = false;
        if (this.callbacks.onConnectionChange) {
          this.callbacks.onConnectionChange(false, this.roomCode);
        }
      };

      this.ws.onerror = () => {
        // Fallback to BroadcastChannel local mesh if WS is unavailable
      };
    } catch (e) {
      console.warn('WebSocket unavailable, using local BroadcastChannel sync');
    }
  }

  send(payload) {
    const msg = {
      ...payload,
      roomCode: this.roomCode,
      senderId: this.clientId,
      senderName: this.nickname,
      timestamp: Date.now()
    };

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else if (this.bc) {
      this.bc.postMessage(msg);
    }
  }

  handleMessage(msg) {
    if (!msg || msg.roomCode !== this.roomCode) return;

    switch (msg.type) {
      case 'ROOM_STATE':
        if (this.callbacks.onRoomState) {
          this.callbacks.onRoomState(msg);
        }
        break;

      case 'THROW_STONE':
        if (msg.senderId !== this.clientId && this.callbacks.onRemoteThrow) {
          this.callbacks.onRemoteThrow(msg);
        }
        break;

      case 'SWEEP_IMPULSE':
        if (msg.senderId !== this.clientId && this.callbacks.onRemoteSweep) {
          this.callbacks.onRemoteSweep(msg);
        }
        break;

      case 'CALL_SIGNAL':
        if (this.callbacks.onCallSignal) {
          this.callbacks.onCallSignal(msg);
        }
        break;

      case 'PHYSICS_SNAPSHOT':
        if (msg.senderId !== this.clientId && this.callbacks.onPhysicsSnapshot) {
          this.callbacks.onPhysicsSnapshot(msg.snapshot);
        }
        break;
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    if (this.bc) {
      this.bc.close();
      this.bc = null;
    }
    this.connected = false;
  }
}
