const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { exec } = require('child_process');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false });

let publicBaseUrl = process.env.RENDER_EXTERNAL_URL || '';
let tunnelStatus = publicBaseUrl ? 'ready' : 'connecting';
let activeTunnel = null;

const TELEMETRY_FILE = path.join(__dirname, 'telemetry.log');
const recentTelemetry = [];

function recordTelemetry(entry) {
  recentTelemetry.push(entry);
  if (recentTelemetry.length > 150) {
    recentTelemetry.shift();
  }
  const line = `[${entry.ts}] [${entry.room}] ${entry.peer} (${entry.role}) | modo=${entry.mode} | res=${entry.res} | fps=${entry.fps ?? entry.captureFps ?? '-'} | mbps=${entry.mbps ?? '-'} | lagMs=${entry.bufferLagMs ?? '-'} | drops=${entry.droppedFrames ?? '-'} | captura=${entry.surface ?? '-'}\n`;
  fs.appendFile(TELEMETRY_FILE, line, () => {});
}

const AVATAR_COLORS = [
  '#5865F2', '#57F287', '#FEE75C', '#EB459E',
  '#ED4245', '#3BA55C', '#FAA61A', '#9B59B6', '#1ABC9C'
];

// rooms: Map<roomId, Map<peerId, Peer>>
const rooms = new Map();

const DEFAULT_PUBLIC_ORIGIN = 'https://streamdisc-11jorge.onrender.com';
const INDEX_HTML_PATH = path.join(__dirname, 'public', 'index.html');
const indexHtmlTemplate = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

function getRequestOrigin(req) {
  const forwardedProto = (req.headers['x-forwarded-proto'] || '').toString().split(',')[0].trim();
  const forwardedHost = (req.headers['x-forwarded-host'] || '').toString().split(',')[0].trim();
  const host = forwardedHost || req.get('host');
  if (host) {
    const proto = forwardedProto || req.protocol || 'https';
    return `${proto}://${host}`;
  }
  return publicBaseUrl || DEFAULT_PUBLIC_ORIGIN;
}

function escapeHtmlAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sendIndexWithMeta(req, res) {
  const origin = getRequestOrigin(req).replace(/\/$/, '');
  const pageUrl = escapeHtmlAttr(`${origin}${req.originalUrl || '/'}`);
  const imageUrl = escapeHtmlAttr(`${origin}/og-image.jpg`);
  const html = indexHtmlTemplate
    .replaceAll('content="https://streamdisc-11jorge.onrender.com/og-image.jpg"', `content="${imageUrl}"`)
    .replaceAll('content="https://streamdisc-11jorge.onrender.com/"', `content="${pageUrl}"`);

  res.type('html').send(html);
}

app.use(express.json());
app.get('/', sendIndexWithMeta);
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', activeRooms: rooms.size, publicBaseUrl, tunnelStatus });
});

app.get('/api/info', (_req, res) => {
  res.json({ publicBaseUrl, tunnelStatus });
});

app.get('/api/rooms', (_req, res) => {
  const list = [];
  for (const [roomId, room] of rooms.entries()) {
    if (room.size === 0) continue;
    const streamers = [];
    for (const p of room.values()) {
      if (p.streamingScreen || p.streamingCam) {
        streamers.push(p.name);
      }
    }
    list.push({
      roomId,
      count: room.size,
      liveCount: streamers.length,
      streamers
    });
  }
  list.sort((a, b) => b.liveCount - a.liveCount || b.count - a.count);
  res.json({ rooms: list });
});

app.get('/api/telemetry', (_req, res) => {
  res.json({ count: recentTelemetry.length, entries: recentTelemetry.slice(-40) });
});

app.get('/sala/:roomId', sendIndexWithMeta);

function sanitizeText(str, maxLen = 32) {
  if (typeof str !== 'string') return '';
  return str.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function sanitizeRoomId(str) {
  if (typeof str !== 'string') return 'geral';
  const cleaned = str
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
  return cleaned || 'geral';
}

function serializePeer(peer) {
  return {
    id: peer.id,
    name: peer.name,
    color: peer.color,
    streamingScreen: peer.streamingScreen,
    streamingCam: peer.streamingCam,
    streamingMic: peer.streamingMic,
    quality: peer.quality,
    watchersCount: peer.watchers.size
  };
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(roomId, payload, excludePeerId = null) {
  const room = rooms.get(roomId);
  if (!room) return;
  const serialized = JSON.stringify(payload);
  for (const [id, peer] of room.entries()) {
    if (id !== excludePeerId && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(serialized);
    }
  }
}

wss.on('connection', (ws) => {
  let currentRoomId = null;
  let currentPeerId = null;
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw, isBinary) => {
    if (isBinary) {
      if (!currentRoomId || !currentPeerId) return;
      const room = rooms.get(currentRoomId);
      if (!room) return;
      const sender = room.get(currentPeerId);
      if (!sender || sender.relayWatchers.size === 0) return;

      // Prefix 36-byte UUID of streamer so viewers know whose video chunk this is
      const idHeader = Buffer.from(sender.id, 'ascii');
      const packet = Buffer.concat([idHeader, Buffer.isBuffer(raw) ? raw : Buffer.from(raw)]);

      for (const viewerId of sender.relayWatchers) {
        const viewer = room.get(viewerId);
        if (viewer && viewer.ws.readyState === WebSocket.OPEN) {
          viewer.ws.send(packet, { binary: true });
        }
      }
      return;
    }

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (currentPeerId) return;

      const roomId = sanitizeRoomId(msg.roomId);
      const name = sanitizeText(msg.name, 28) || 'Jogador';
      const peerId = crypto.randomUUID();
      const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

      if (!rooms.has(roomId)) {
        rooms.set(roomId, new Map());
      }
      const room = rooms.get(roomId);

      const peer = {
        id: peerId,
        ws,
        name,
        color,
        streamingScreen: false,
        streamingCam: false,
        streamingMic: false,
        quality: '',
        watchers: new Set(),
        relayWatchers: new Set()
      };

      const existingPeers = Array.from(room.values()).map(serializePeer);
      room.set(peerId, peer);
      currentRoomId = roomId;
      currentPeerId = peerId;

      sendJson(ws, {
        type: 'welcome',
        peerId,
        roomId,
        self: serializePeer(peer),
        peers: existingPeers,
        publicBaseUrl,
        tunnelStatus
      });

      broadcastToRoom(roomId, {
        type: 'peer-joined',
        peer: serializePeer(peer)
      }, peerId);
      return;
    }

    // All messages below require having joined a room
    if (!currentRoomId || !currentPeerId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const sender = room.get(currentPeerId);
    if (!sender) return;

    switch (msg.type) {
      case 'media-state': {
        sender.streamingScreen = Boolean(msg.streamingScreen);
        sender.streamingCam = Boolean(msg.streamingCam);
        sender.streamingMic = Boolean(msg.streamingMic);
        sender.quality = sanitizeText(msg.quality || '', 20);

        if (!sender.streamingScreen && !sender.streamingCam) {
          sender.watchers.clear();
          sender.relayWatchers.clear();
        }

        broadcastToRoom(currentRoomId, {
          type: 'peer-updated',
          peer: serializePeer(sender)
        });
        break;
      }

      case 'watch-request': {
        const target = room.get(msg.targetId);
        if (!target || target.id === sender.id) return;
        const alreadyWatching = target.watchers.has(sender.id);
        target.watchers.add(sender.id);
        sendJson(target.ws, {
          type: 'watch-request',
          viewerId: sender.id,
          viewerName: sender.name
        });
        if (!alreadyWatching) {
          broadcastToRoom(currentRoomId, {
            type: 'peer-updated',
            peer: serializePeer(target)
          });
        }
        break;
      }

      case 'stop-watching': {
        const target = room.get(msg.targetId);
        if (!target) return;
        const removed = target.watchers.delete(sender.id);
        sendJson(target.ws, {
          type: 'stop-watching',
          viewerId: sender.id
        });
        broadcastToRoom(currentRoomId, {
          type: 'viewer-diagnostics-clear',
          viewerId: sender.id
        });
        if (removed) {
          broadcastToRoom(currentRoomId, {
            type: 'peer-updated',
            peer: serializePeer(target)
          });
        }
        break;
      }

      case 'relay-request-keyframe': {
        const target = room.get(msg.targetId);
        if (!target || target.id === sender.id) return;
        sendJson(target.ws, {
          type: 'relay-subscribers',
          count: target.relayWatchers.size,
          restart: true
        });
        break;
      }

      case 'relay-start-watch': {
        const target = room.get(msg.targetId);
        if (!target || target.id === sender.id) return;
        target.relayWatchers.add(sender.id);
        target.watchers.add(sender.id);
        sendJson(target.ws, {
          type: 'relay-subscribers',
          count: target.relayWatchers.size,
          restart: true
        });
        break;
      }

      case 'relay-stop-watch': {
        const target = room.get(msg.targetId);
        if (!target) return;
        target.relayWatchers.delete(sender.id);
        sendJson(target.ws, {
          type: 'relay-subscribers',
          count: target.relayWatchers.size,
          restart: false
        });
        broadcastToRoom(currentRoomId, {
          type: 'viewer-diagnostics-clear',
          viewerId: sender.id
        });
        break;
      }

      case 'relay-stream-header': {
        for (const viewerId of sender.relayWatchers) {
          const viewer = room.get(viewerId);
          if (viewer) {
            sendJson(viewer.ws, {
              type: 'relay-stream-header',
              streamerId: sender.id,
              streamerName: sender.name,
              mimeType: msg.mimeType
            });
          }
        }
        break;
      }

      case 'stream-meta':
      case 'webrtc-offer':
      case 'webrtc-answer':
      case 'webrtc-ice': {
        const target = room.get(msg.targetId);
        if (!target) return;
        sendJson(target.ws, {
          ...msg,
          senderId: sender.id
        });
        break;
      }

      case 'chat': {
        const text = sanitizeText(msg.text, 280);
        if (!text) return;
        broadcastToRoom(currentRoomId, {
          type: 'chat',
          id: crypto.randomUUID(),
          senderId: sender.id,
          senderName: sender.name,
          senderColor: sender.color,
          text,
          timestamp: Date.now()
        });
        break;
      }

      case 'telemetry': {
        const role = sanitizeText(msg.role || '', 16);
        const fps = typeof msg.fps === 'number' ? msg.fps : undefined;
        const mbps = typeof msg.mbps === 'number' ? msg.mbps : undefined;
        const res = sanitizeText(msg.res || '', 20);
        const mode = sanitizeText(msg.mode || '', 24);

        recordTelemetry({
          ts: new Date().toLocaleTimeString('pt-BR', { hour12: false }),
          room: currentRoomId,
          peer: sender.name,
          role,
          mode,
          res,
          fps,
          captureFps: typeof msg.captureFps === 'number' ? msg.captureFps : undefined,
          mbps,
          encoder: sanitizeText(msg.encoder || '', 32) || undefined,
          limitReason: sanitizeText(msg.limitReason || '', 24) || undefined,
          bufferLagMs: typeof msg.bufferLagMs === 'number' ? msg.bufferLagMs : undefined,
          droppedFrames: typeof msg.droppedFrames === 'number' ? msg.droppedFrames : undefined,
          surface: sanitizeText(msg.surface || '', 20)
        });

        if (role === 'viewer' && typeof fps === 'number') {
          broadcastToRoom(currentRoomId, {
            type: 'viewer-diagnostics',
            viewerId: sender.id,
            viewerName: sender.name,
            fps,
            mbps: mbps ?? 0,
            res,
            mode
          });
        }
        break;
      }

      case 'reaction': {
        const allowed = ['🔥', '😂', '💀', '👏', '🎮', '❤️', '👀', 'custom:emote1'];
        if (!allowed.includes(msg.emoji)) return;
        broadcastToRoom(currentRoomId, {
          type: 'reaction',
          senderId: sender.id,
          senderName: sender.name,
          emoji: msg.emoji
        });
        break;
      }
    }
  });

  ws.on('close', () => {
    if (!currentRoomId || !currentPeerId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    room.delete(currentPeerId);

    // Remove disconnected peer from any active streamer's watchers set
    for (const peer of room.values()) {
      const removedRelay = peer.relayWatchers.delete(currentPeerId);
      if (removedRelay) {
        sendJson(peer.ws, {
          type: 'relay-subscribers',
          count: peer.relayWatchers.size,
          restart: false
        });
      }
      if (peer.watchers.delete(currentPeerId)) {
        broadcastToRoom(currentRoomId, {
          type: 'peer-updated',
          peer: serializePeer(peer)
        });
      }
    }

    if (room.size === 0) {
      rooms.delete(currentRoomId);
    } else {
      broadcastToRoom(currentRoomId, {
        type: 'peer-left',
        peerId: currentPeerId
      });
    }
  });
});

// Heartbeat to clean up dead connections
const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) {
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

wss.on('close', () => clearInterval(heartbeatInterval));

function broadcastAllClients(payload) {
  const serialized = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  });
}

async function startAutoTunnel() {
  const isCloud = Boolean(
    process.env.RENDER ||
    process.env.RENDER_EXTERNAL_URL ||
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.FLY_APP_NAME
  );

  if (isCloud || process.env.DISABLE_TUNNEL === '1') {
    if (!publicBaseUrl) tunnelStatus = 'disabled';
    return;
  }

  try {
    const { Tunnel, bin, install } = require('cloudflared');
    if (!fs.existsSync(bin)) {
      console.log('⬇️ Baixando binário seguro do Cloudflare Tunnel pela primeira vez...');
      await install(bin);
    }

    tunnelStatus = 'connecting';
    const t = Tunnel.quick(`http://127.0.0.1:${PORT}`);
    activeTunnel = t;

    t.on('url', (url) => {
      publicBaseUrl = url.replace(/\/$/, '');
      tunnelStatus = 'ready';
      const exampleRoomUrl = `${publicBaseUrl}/sala/11jorge`;

      try {
        fs.writeFileSync(
          path.join(__dirname, 'LINK_DA_SALA.txt'),
          `Link pronto para mandar no Discord:\n${exampleRoomUrl}\n`,
          'utf8'
        );
      } catch {
        // Ignore file write errors
      }

      console.log('============================================================');
      console.log(`🌐 LINK PÚBLICO HTTPS PRONTO (Mande no Discord):`);
      console.log(`👉 ${exampleRoomUrl}`);
      console.log('============================================================\n');

      broadcastAllClients({
        type: 'tunnel-info',
        publicBaseUrl,
        tunnelStatus
      });
    });

    t.on('error', (err) => {
      console.error('Aviso no túnel automático:', err.message);
    });

    t.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        tunnelStatus = 'connecting';
        setTimeout(() => startAutoTunnel(), 5000);
      }
    });
  } catch (err) {
    tunnelStatus = 'disabled';
    console.error('Não foi possível iniciar o túnel automático:', err.message);
  }
}

function openBrowserOnWindows(url) {
  if (process.platform === 'win32') {
    exec(`start "" "${url}"`);
  }
}

server.listen(PORT, () => {
  const localRoomUrl = `http://localhost:${PORT}/sala/11jorge`;
  console.log(`\n🚀 Streamdisc rodando localmente em: ${localRoomUrl}`);
  console.log('⏳ Gerando link público HTTPS automático via Cloudflare...');

  startAutoTunnel();

  if (process.argv.includes('--open')) {
    openBrowserOnWindows(localRoomUrl);
  }
});

process.on('SIGINT', () => {
  if (activeTunnel) activeTunnel.stop();
  process.exit(0);
});
process.on('SIGTERM', () => {
  if (activeTunnel) activeTunnel.stop();
  process.exit(0);
});
