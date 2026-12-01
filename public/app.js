(() => {
  'use strict';

  const RTC_CONFIG = {
    iceCandidatePoolSize: 8,
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  };

  const TOTAL_OUTBOUND_BITRATE_CAP = 12_000_000;

  const QUALITY_PRESETS = {
    '720p60': {
      width: 1280,
      height: 720,
      fps: 60,
      maxBitrate: 4_500_000,
      relayBitrate: 2_500_000,
      label: '720p 60fps'
    },
    '1080p60': {
      width: 1920,
      height: 1080,
      fps: 60,
      maxBitrate: 7_000_000,
      relayBitrate: 3_500_000,
      label: '1080p 60fps'
    }
  };

  // DOM Elements
  const joinScreen = document.getElementById('join-screen');
  const joinForm = document.getElementById('join-form');
  const inputName = document.getElementById('input-name');
  const inputRoom = document.getElementById('input-room');
  const insecureWarning = document.getElementById('insecure-warning');

  const appShell = document.getElementById('app-shell');
  const roomTitle = document.getElementById('room-title');
  const peerCountEl = document.getElementById('peer-count');
  const peersListEl = document.getElementById('peers-list');
  const selfAvatarEl = document.getElementById('self-avatar');
  const selfNameEl = document.getElementById('self-name');
  const selfStatusEl = document.getElementById('self-status');

  const selectQuality = document.getElementById('select-quality');
  const selectCodec = document.getElementById('select-codec');
  const selectHint = document.getElementById('select-hint');
  const browserAntiDiscordBadge = document.getElementById('browser-antidiscord-badge');
  const audioIsolationPanel = document.getElementById('audio-isolation-panel');
  const selectAudioSource = document.getElementById('select-audio-source');
  const btnRefreshAudio = document.getElementById('btn-refresh-audio');
  const audioIsolationStatus = document.getElementById('audio-isolation-status');
  const audioVuFill = document.getElementById('audio-vu-fill');
  const gamerTipBox = document.getElementById('gamer-tip-box');
  const chkAutoWatch = document.getElementById('chk-autowatch');
  const diagnosticsSection = document.getElementById('live-diagnostics-section');
  const diagnosticsList = document.getElementById('diagnostics-list');

  const emptyStage = document.getElementById('empty-stage');
  const streamsGrid = document.getElementById('streams-grid');
  const reactionsLayer = document.getElementById('reactions-layer');

  const btnCopyLink = document.getElementById('btn-copy-link');
  const btnBoxCopy = document.getElementById('btn-box-copy');
  const tunnelBadge = document.getElementById('tunnel-badge');
  const inviteUrlDisplay = document.getElementById('invite-url-display');
  const btnHeroScreen = document.getElementById('btn-hero-screen');
  const btnScreen = document.getElementById('btn-screen');
  const btnCam = document.getElementById('btn-cam');
  const btnMic = document.getElementById('btn-mic');
  const btnLeave = document.getElementById('btn-leave');

  const chatPanel = document.getElementById('chat-panel');
  const btnToggleChat = document.getElementById('btn-toggle-chat');
  const btnCloseChat = document.getElementById('btn-close-chat');
  const chatUnreadEl = document.getElementById('chat-unread');
  const chatMessagesEl = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const toastEl = document.getElementById('toast');

  // Application State
  let ws = null;
  let myPeerId = null;
  let currentRoomId = '11jorge';
  let selfPeer = null;
  let publicBaseUrl = '';
  let tunnelStatus = 'connecting';

  // Map<peerId, PeerInfo>
  const peers = new Map();
  // Map<viewerId, { viewerName, fps, mbps, res, updatedAt }>
  const viewerDiagnostics = new Map();

  // Local Media Streams
  let localScreenStream = null;
  let localCamStream = null;
  let localMicStream = null;
  let antiThrottleCtx = null;
  let releaseWakeLockFn = null;

  // Local Isolated Audio Capture (Windows WASAPI Process Loopback - No Discord)
  let isolatedAudioSupported = false;
  let audioBridgeHttpBase = '';
  let audioBridgeWsBase = '';
  let isolatedAudioCtx = null;
  let isolatedAudioWorklet = null;
  let isolatedAudioDest = null;
  let isolatedAudioWs = null;
  let isolatedAudioTrack = null;

  // Outbound PCs (I am streaming TO viewerId): Map<viewerId, { pc: RTCPeerConnection, pendingCandidates: RTCIceCandidateInit[] }>
  const outboundPCs = new Map();

  // Inbound PCs (I am watching streamerId)
  const inboundPCs = new Map();

  // Inbound WebSocket Relay (Cloudflare HTTPS fallback): Map<streamerId, RelayEntry>
  const inboundRelays = new Map();
  let relaySubscribersCount = 0;
  let localRelayRecorder = null;

  // Streamers manually paused by local user (until they stop & restart live)
  const manuallyPausedStreamers = new Set();

  // Active tiles in DOM: Map<tileKey, { el, video, peerId, kind }>
  const activeTiles = new Map();
  let spotlightKey = null;
  let unreadCount = 0;
  let toastTimer = null;

  // ==================== INITIALIZATION ====================
  if (!window.isSecureContext) {
    insecureWarning.classList.remove('hidden');
  }

  const savedName = localStorage.getItem('streamdisc_name');
  if (savedName) {
    inputName.value = savedName;
  }

  // Detect room from URL (/sala/xyz or ?room=xyz)
  const pathMatch = window.location.pathname.match(/^\/sala\/([^/]+)/i);
  const queryRoom = new URLSearchParams(window.location.search).get('room');
  if (pathMatch && pathMatch[1]) {
    inputRoom.value = decodeURIComponent(pathMatch[1]);
  } else if (queryRoom) {
    inputRoom.value = queryRoom;
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3000);
  }

  function initials(name) {
    return (name || 'JG')
      .split(' ')
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }

  function sendWs(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  // ==================== JOIN & WEBSOCKET ====================
  const activeRoomsBox = document.getElementById('active-rooms-box');
  const activeRoomsList = document.getElementById('active-rooms-list');

  async function loadActiveRoomsDirectory() {
    if (!activeRoomsBox || !activeRoomsList) return;
    try {
      const r = await fetch('/api/rooms');
      if (!r.ok) return;
      const data = await r.json();
      const list = data.rooms || [];
      if (list.length === 0) {
        activeRoomsBox.classList.add('hidden');
        return;
      }
      activeRoomsBox.classList.remove('hidden');
      activeRoomsList.innerHTML = '';
      for (const rm of list) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'room-chip';
        const liveDot = rm.liveCount > 0 ? '🔴 ' : '🟢 ';
        const liveText = rm.liveCount > 0 ? ` • ${rm.liveCount} em live` : '';
        btn.textContent = `${liveDot}#${rm.roomId} (${rm.count}${liveText})`;
        btn.addEventListener('click', () => {
          inputRoom.value = rm.roomId;
          if (inputName.value.trim()) {
            joinForm.requestSubmit();
          } else {
            inputName.focus();
          }
        });
        activeRoomsList.appendChild(btn);
      }
    } catch {}
  }

  loadActiveRoomsDirectory();
  const roomsPollTimer = setInterval(() => {
    if (!joinScreen.classList.contains('hidden')) {
      loadActiveRoomsDirectory();
    }
  }, 5000);

  // Cloud anti-hibernation: ping /api/health every 8 minutes from connected browsers so Render Free never sleeps mid-match
  setInterval(() => {
    if (myPeerId) {
      fetch('/api/health').catch(() => {});
    }
  }, 480_000);

  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = inputName.value.trim() || 'Jogador';
    const room = inputRoom.value.trim() || '11jorge';
    localStorage.setItem('streamdisc_name', name);
    clearInterval(roomsPollTimer);
    connectToRoom(name, room);
  });

  function isValidVideo(video) {
    return Boolean(video && video.videoWidth >= 64 && video.videoHeight >= 64);
  }

  function connectToRoom(name, roomId) {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    ws.binaryType = 'arraybuffer';

    ws.addEventListener('open', () => {
      sendWs({ type: 'join', name, roomId });
    });

    ws.addEventListener('message', async (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        handleRelayBinaryChunk(ev.data);
        return;
      }
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      await handleServerMessage(msg);
    });

    ws.addEventListener('close', () => {
      showToast('Conexão encerrada.');
    });
  }

  async function handleServerMessage(msg) {
    switch (msg.type) {
      case 'welcome': {
        myPeerId = msg.peerId;
        currentRoomId = msg.roomId;
        selfPeer = msg.self;
        if (typeof msg.publicBaseUrl === 'string') publicBaseUrl = msg.publicBaseUrl;
        if (typeof msg.tunnelStatus === 'string') tunnelStatus = msg.tunnelStatus;

        history.replaceState(null, '', `/sala/${encodeURIComponent(currentRoomId)}`);
        roomTitle.textContent = currentRoomId;
        selfNameEl.textContent = selfPeer.name;
        selfAvatarEl.textContent = initials(selfPeer.name);
        selfAvatarEl.style.background = selfPeer.color;

        peers.clear();
        peers.set(selfPeer.id, selfPeer);
        for (const p of msg.peers) {
          peers.set(p.id, p);
        }

        joinScreen.classList.add('hidden');
        appShell.classList.remove('hidden');

        updateInviteLinkUI();
        renderPeersList();
        syncRemoteStreams();
        break;
      }

      case 'tunnel-info': {
        publicBaseUrl = msg.publicBaseUrl || '';
        tunnelStatus = msg.tunnelStatus || 'ready';
        updateInviteLinkUI();
        if (publicBaseUrl) {
          showToast('🌐 Link público HTTPS pronto para enviar aos amigos!');
        }
        break;
      }

      case 'peer-joined': {
        peers.set(msg.peer.id, msg.peer);
        renderPeersList();
        showToast(`👋 ${msg.peer.name} entrou na sala`);
        break;
      }

      case 'peer-updated': {
        const prev = peers.get(msg.peer.id);
        peers.set(msg.peer.id, msg.peer);
        if (msg.peer.id === myPeerId) {
          selfPeer = msg.peer;
        }

        const wasLive = prev && (prev.streamingScreen || prev.streamingCam);
        const isLive = msg.peer.streamingScreen || msg.peer.streamingCam;

        if (!isLive && msg.peer.id !== myPeerId) {
          manuallyPausedStreamers.delete(msg.peer.id);
          closeInboundPC(msg.peer.id);
          closeRelayWatch(msg.peer.id, false);
          removeStreamerTiles(msg.peer.id);
        } else if (!wasLive && isLive && msg.peer.id !== myPeerId) {
          showToast(`🔴 ${msg.peer.name} começou a transmitir!`);
        }

        renderPeersList();
        syncRemoteStreams();
        break;
      }

      case 'peer-left': {
        const leaving = peers.get(msg.peerId);
        peers.delete(msg.peerId);
        viewerDiagnostics.delete(msg.peerId);
        manuallyPausedStreamers.delete(msg.peerId);
        closeOutboundPC(msg.peerId);
        closeInboundPC(msg.peerId);
        closeRelayWatch(msg.peerId, false);
        removeStreamerTiles(msg.peerId);
        renderPeersList();
        renderDiagnosticsPanel();
        updateStageLayout();
        if (leaving) {
          showToast(`${leaving.name} saiu da sala`);
        }
        break;
      }

      case 'viewer-diagnostics': {
        viewerDiagnostics.set(msg.viewerId, {
          viewerName: msg.viewerName,
          fps: msg.fps,
          mbps: msg.mbps,
          res: msg.res,
          updatedAt: Date.now()
        });
        renderDiagnosticsPanel();
        break;
      }

      case 'viewer-diagnostics-clear': {
        viewerDiagnostics.delete(msg.viewerId);
        renderDiagnosticsPanel();
        break;
      }

      case 'relay-subscribers': {
        relaySubscribersCount = msg.count || 0;
        if (relaySubscribersCount <= 0) {
          stopLocalRelayRecorder();
        } else if (msg.restart || !localRelayRecorder) {
          startOrRestartLocalRelayRecorder();
        }
        break;
      }

      case 'relay-stream-header': {
        handleRelayStreamHeader(msg.streamerId, msg.streamerName, msg.mimeType);
        break;
      }

      case 'watch-request': {
        if (localScreenStream || localCamStream) {
          await startStreamingToViewer(msg.viewerId);
        }
        break;
      }

      case 'stop-watching': {
        closeOutboundPC(msg.viewerId);
        break;
      }

      case 'stream-meta': {
        if (msg.forceRelayVp8) {
          startOrRestartLocalRelayRecorder(true);
          break;
        }
        const entry = ensureInboundEntry(msg.senderId);
        entry.streamRoles = msg.streams || {};
        break;
      }

      case 'webrtc-offer': {
        await handleIncomingOffer(msg.senderId, msg.sdp, msg.streams, msg.offerId);
        break;
      }

      case 'webrtc-answer': {
        const out = outboundPCs.get(msg.senderId);
        if (!out) return;
        if (msg.offerId && out.offerId && msg.offerId !== out.offerId) return;
        const preset = currentPreset();
        const perViewerBitrate = getPerViewerBitrate(preset);
        const maxKbps = Math.round(perViewerBitrate / 1000);
        try {
          const tunedAnswerSdp = optimizeGamingSdp(msg.sdp.sdp, maxKbps);
          await out.pc.setRemoteDescription(
            new RTCSessionDescription({ type: msg.sdp.type, sdp: tunedAnswerSdp })
          );
        } catch {
          await out.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        }
        for (const cand of out.pendingCandidates) {
          await out.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        out.pendingCandidates = [];
        const initialBitrate = Math.min(perViewerBitrate, 3_000_000);
        for (const sender of out.pc.getSenders()) {
          if (sender.track && sender.track.kind === 'video') {
            boostVideoSenderBitrate(sender, initialBitrate, preset.fps);
          } else if (sender.track && sender.track.kind === 'audio') {
            boostAudioSenderBitrate(sender, 128_000);
          }
        }
        scheduleAdaptiveBitrateUpgrade(out.pc);
        rebalanceOutboundBitrates();
        break;
      }

      case 'webrtc-ice': {
        if (!msg.candidate) return;
        if (msg.pcRole === 'from-streamer') {
          const inbound = ensureInboundEntry(msg.senderId);
          if (msg.offerId && inbound.offerId && msg.offerId !== inbound.offerId) return;
          if (!inbound.offerId && msg.offerId) {
            inbound.offerId = msg.offerId;
          }
          if (inbound.pc && inbound.pc.remoteDescription) {
            await inbound.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
          } else {
            inbound.pendingCandidates.push(msg.candidate);
          }
        } else if (msg.pcRole === 'from-viewer') {
          const outbound = outboundPCs.get(msg.senderId);
          if (!outbound) return;
          if (msg.offerId && outbound.offerId && msg.offerId !== outbound.offerId) return;
          if (outbound.pc && outbound.pc.remoteDescription) {
            await outbound.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
          } else {
            outbound.pendingCandidates.push(msg.candidate);
          }
        }
        break;
      }

      case 'chat': {
        appendChatMessage(msg);
        break;
      }

      case 'reaction': {
        spawnFloatingReaction(msg.emoji, msg.senderName);
        break;
      }

      case 'defeat-spam': {
        const localTile = activeTiles.get(`${myPeerId}:screen`);
        if (localTile && localTile.el) {
          const now = Date.now();
          let state = defeatDetectState.get(myPeerId);
          if (!state) {
            state = { streak: 0, lastTriggeredAt: 0 };
            defeatDetectState.set(myPeerId, state);
          }
          if (now - state.lastTriggeredAt >= 45_000) {
            state.streak = 0;
            state.lastTriggeredAt = now;
            triggerDefeatEmoteSpam(localTile.el);
          }
        }
        break;
      }
    }
  }

  // ==================== SIDEBAR PEERS & DIAGNOSTICS ====================
  function renderDiagnosticsPanel() {
    if (!diagnosticsSection || !diagnosticsList) return;
    const now = Date.now();
    for (const [vid, d] of viewerDiagnostics.entries()) {
      if (now - d.updatedAt > 6500) {
        viewerDiagnostics.delete(vid);
      }
    }

    const anyPeerStreaming = Array.from(peers.values()).some(
      (p) => p.streamingScreen || p.streamingCam
    );
    if (!anyPeerStreaming || viewerDiagnostics.size === 0) {
      diagnosticsSection.classList.add('hidden');
      diagnosticsList.innerHTML = '';
      return;
    }

    diagnosticsSection.classList.remove('hidden');
    diagnosticsList.innerHTML = '';

    for (const d of viewerDiagnostics.values()) {
      const li = document.createElement('li');
      li.className = 'diag-item';

      const who = document.createElement('span');
      who.className = 'diag-who';
      who.textContent = `${d.viewerName}:`;

      const metrics = document.createElement('span');
      metrics.className = 'diag-metrics';
      if (d.fps < 30) metrics.classList.add('low');
      else if (d.fps < 50) metrics.classList.add('warn');

      const mbpsStr = d.mbps > 0 ? ` • ${Number(d.mbps).toFixed(1)} Mbps` : '';
      metrics.textContent = `recebendo ${d.fps} FPS${mbpsStr}`;

      li.append(who, metrics);
      diagnosticsList.appendChild(li);
    }
  }

  function renderPeersList() {
    peerCountEl.textContent = String(peers.size);
    peersListEl.innerHTML = '';

    for (const peer of peers.values()) {
      const li = document.createElement('li');
      li.className = 'peer-item';

      const isLive = peer.streamingScreen || peer.streamingCam;
      const suffix = peer.id === myPeerId ? ' (Você)' : '';

      li.innerHTML = `
        <div class="peer-left">
          <div class="avatar" style="background:${peer.color}">${initials(peer.name)}</div>
          <span class="peer-name"></span>
        </div>
        ${isLive ? '<span class="live-pill">AO VIVO</span>' : ''}
      `;
      li.querySelector('.peer-name').textContent = `${peer.name}${suffix}`;
      peersListEl.appendChild(li);
    }
  }

  // ==================== LOCAL MEDIA CAPTURE ====================
  function currentPreset() {
    return QUALITY_PRESETS[selectQuality.value] || QUALITY_PRESETS['720p60'];
  }

  function startAntiThrottleKeepAlive() {
    try {
      if (!antiThrottleCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          antiThrottleCtx = new AudioCtx();
          const osc = antiThrottleCtx.createOscillator();
          const gain = antiThrottleCtx.createGain();
          gain.gain.value = 0.00001;
          osc.connect(gain);
          gain.connect(antiThrottleCtx.destination);
          osc.start();
        }
      } else if (antiThrottleCtx.state === 'suspended') {
        antiThrottleCtx.resume().catch(() => {});
      }
      if (navigator.locks && typeof navigator.locks.request === 'function' && !releaseWakeLockFn) {
        navigator.locks.request('streamdisc_gaming_lock', () => new Promise((res) => {
          releaseWakeLockFn = res;
        })).catch(() => {});
      }
    } catch {}
  }

  function stopAntiThrottleKeepAlive() {
    if (localScreenStream || localCamStream) return;
    if (releaseWakeLockFn) {
      releaseWakeLockFn();
      releaseWakeLockFn = null;
    }
    if (antiThrottleCtx) {
      antiThrottleCtx.close().catch(() => {});
      antiThrottleCtx = null;
    }
  }

  function updateCaptureSurfaceTip(videoTrack, hasAudioTrack = false) {
    if (!gamerTipBox || !videoTrack || typeof videoTrack.getSettings !== 'function') return;
    const settings = videoTrack.getSettings();
    if (isolatedAudioSupported) {
      if (settings.displaySurface === 'monitor') {
        gamerTipBox.classList.remove('warn');
        gamerTipBox.innerHTML =
          '✅ <strong>Tela Inteira ativa:</strong> 60 FPS liberado! Áudio isolado ativo (Discord bloqueado).';
      } else {
        gamerTipBox.classList.remove('warn');
        gamerTipBox.innerHTML =
          '✅ <strong>Janela capturada:</strong> Áudio isolado ativo (Discord bloqueado).';
      }
      return;
    }

    if (settings.displaySurface === 'monitor') {
      gamerTipBox.classList.add('warn');
      gamerTipBox.innerHTML =
        '🛡️ <strong>Tela Inteira (sem áudio do sistema):</strong> Áudio geral bloqueado para não vazar o Discord. Para passar o som do jogo, use <em>Tela Cheia em Janela</em> e escolha a aba <strong>Janela</strong>!';
    } else if (settings.displaySurface === 'window') {
      gamerTipBox.classList.remove('warn');
      gamerTipBox.innerHTML = hasAudioTrack
        ? '✅ <strong>Janela isolada ativa:</strong> Passando somente o som da janela/jogo — vozes do Discord bloqueadas!'
        : 'ℹ️ <strong>Janela capturada sem áudio:</strong> Marque "Compartilhar áudio" na aba <strong>Janela</strong> (Chrome/Edge atualizado) para enviar só o som do jogo.';
    } else if (settings.displaySurface === 'browser') {
      gamerTipBox.classList.remove('warn');
      gamerTipBox.innerHTML =
        '✅ <strong>Aba isolada ativa:</strong> Passando somente o som desta aba (Discord bloqueado).';
    }
  }

  // ==================== ISOLATED GAME/WINDOW AUDIO (WASAPI, NO DISCORD) ====================
  function parseAudioSourceValue(val) {
    if (!val || val === 'none') return { mode: 'none', pid: null };
    if (val === 'exclude-discord') return { mode: 'exclude-discord', pid: null };
    if (val.startsWith('pid:')) {
      const pid = Number.parseInt(val.slice(4), 10);
      if (Number.isInteger(pid) && pid > 0) {
        return { mode: 'pid', pid };
      }
    }
    return { mode: 'exclude-discord', pid: null };
  }

  function updateAudioStatusBadge(text, stateClass = '') {
    if (!audioIsolationStatus) return;
    audioIsolationStatus.textContent = text;
    audioIsolationStatus.classList.remove('muted', 'error');
    if (stateClass) audioIsolationStatus.classList.add(stateClass);
  }

  function setVuMeter(level) {
    if (!audioVuFill) return;
    const pct = Math.min(100, Math.round(Math.pow(Math.max(0, level), 0.6) * 100));
    audioVuFill.style.width = `${pct}%`;
  }

  function isLikelyGameProcess(procName) {
    const p = (procName || '').toLowerCase();
    return (
      p.includes('valorant') ||
      p.includes('cs2') ||
      p.includes('csgo') ||
      p.includes('league') ||
      p.includes('fortnite') ||
      p.includes('gta') ||
      p.includes('minecraft') ||
      p.includes('javaw') ||
      p.includes('roblox') ||
      p.includes('overwatch') ||
      p.includes('apex') ||
      p.includes('dota') ||
      p.includes('r5apex') ||
      p.includes('shipping') ||
      p.includes('game')
    );
  }

  async function refreshAudioWindowsList() {
    if (!isolatedAudioSupported || !selectAudioSource) return;
    try {
      const res = await fetch(`${audioBridgeHttpBase}/api/audio/windows`);
      if (!res.ok) return;
      const data = await res.json();
      const prevVal = selectAudioSource.value;
      const windows = Array.isArray(data.windows) ? data.windows : [];

      selectAudioSource.innerHTML = '';

      if (windows.length > 0) {
        const grp = document.createElement('optgroup');
        grp.label = '🎮 Jogos e Janelas Abertas (Somente esta janela)';
        for (const w of windows) {
          const opt = document.createElement('option');
          opt.value = `pid:${w.pid}`;
          const icon = isLikelyGameProcess(w.processName) ? '🎮' : '🪟';
          const shortTitle = w.title.length > 34 ? `${w.title.slice(0, 34)}…` : w.title;
          opt.textContent = `${icon} ${shortTitle} (${w.processName})`;
          grp.appendChild(opt);
        }
        selectAudioSource.appendChild(grp);
      }

      const grpGeneral = document.createElement('optgroup');
      grpGeneral.label = 'Opções Gerais';

      const optExclude = document.createElement('option');
      optExclude.value = 'exclude-discord';
      optExclude.textContent = data.discordDetected
        ? '🛡️ Tudo menos Discord (Automático)'
        : '🛡️ Todo o PC (Discord bloqueado)';
      grpGeneral.appendChild(optExclude);

      const optNone = document.createElement('option');
      optNone.value = 'none';
      optNone.textContent = '🔇 Sem áudio';
      grpGeneral.appendChild(optNone);

      selectAudioSource.appendChild(grpGeneral);

      // Restore previous selection if still present, else default to exclude-discord or first game
      const stillExists = Array.from(selectAudioSource.options).some((o) => o.value === prevVal);
      if (stillExists) {
        selectAudioSource.value = prevVal;
      } else {
        const firstGame = windows.find((w) => isLikelyGameProcess(w.processName));
        selectAudioSource.value = firstGame ? `pid:${firstGame.pid}` : 'exclude-discord';
      }
    } catch {}
  }

  async function probeAudioCapabilities(baseUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch(`${baseUrl}/api/audio/capabilities`, { signal: controller.signal });
      if (!res.ok) return null;
      const caps = await res.json();
      return caps && caps.supported ? caps : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function initIsolatedAudio() {
    if (!audioIsolationPanel || !selectAudioSource) return;
    try {
      let caps = await probeAudioCapabilities('');
      if (caps) {
        audioBridgeHttpBase = '';
        audioBridgeWsBase = '';
      } else {
        // When opened on Render/HTTPS cloud link, auto-detect local Streamdisc Windows bridge on 127.0.0.1:3000
        caps = await probeAudioCapabilities('http://127.0.0.1:3000');
        if (caps) {
          audioBridgeHttpBase = 'http://127.0.0.1:3000';
          audioBridgeWsBase = 'ws://127.0.0.1:3000';
        }
      }
      if (!caps) return;

      isolatedAudioSupported = true;
      if (browserAntiDiscordBadge) browserAntiDiscordBadge.classList.add('hidden');
      audioIsolationPanel.classList.remove('hidden');
      await refreshAudioWindowsList();

      if (btnRefreshAudio) {
        btnRefreshAudio.addEventListener('click', async () => {
          await refreshAudioWindowsList();
          showToast('🔄 Lista de jogos e janelas atualizada');
        });
      }

      selectAudioSource.addEventListener('focus', () => {
        refreshAudioWindowsList();
      });

      selectAudioSource.addEventListener('change', async () => {
        const parsed = parseAudioSourceValue(selectAudioSource.value);
        if (!localScreenStream) {
          updateAudioStatusBadge(
            parsed.mode === 'none' ? '🔇 Sem áudio' : '🛡️ Discord bloqueado',
            parsed.mode === 'none' ? 'muted' : ''
          );
          return;
        }

        // Live switching mid-stream without restarting video!
        if (parsed.mode === 'none') {
          stopIsolatedAudioCapture();
          for (const t of localScreenStream.getAudioTracks()) {
            localScreenStream.removeTrack(t);
            t.stop();
          }
          updateAudioStatusBadge('🔇 Sem áudio', 'muted');
          await refreshAllOutboundViewers();
          showToast('🔇 Áudio da transmissão mutado');
          return;
        }

        if (isolatedAudioWs && isolatedAudioWs.readyState === WebSocket.OPEN && isolatedAudioTrack) {
          isolatedAudioWorklet?.port.postMessage('reset');
          isolatedAudioWs.send(JSON.stringify({ type: 'switch', mode: parsed.mode, pid: parsed.pid }));
          const label = selectAudioSource.options[selectAudioSource.selectedIndex]?.textContent || 'Janela';
          updateAudioStatusBadge('🛡️ Discord bloqueado');
          showToast(`🔊 Áudio alterado para: ${label}`);
        } else {
          // Previously had no audio track; attach a fresh isolated audio track
          const newTrack = await startIsolatedAudioCapture(selectAudioSource.value);
          if (newTrack && localScreenStream) {
            for (const t of localScreenStream.getAudioTracks()) {
              localScreenStream.removeTrack(t);
              t.stop();
            }
            localScreenStream.addTrack(newTrack);
            await refreshAllOutboundViewers();
          }
        }
      });
    } catch {}
  }

  async function startIsolatedAudioCapture(sourceVal) {
    stopIsolatedAudioCapture();
    const parsed = parseAudioSourceValue(sourceVal);
    if (parsed.mode === 'none') {
      updateAudioStatusBadge('🔇 Sem áudio', 'muted');
      return null;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx({ sampleRate: 48000, latencyHint: 'interactive' });
    isolatedAudioCtx = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    await ctx.audioWorklet.addModule('/audio-worklet.js?v=16');
    const worklet = new AudioWorkletNode(ctx, 'streamdisc-pcm-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2]
    });
    const dest = ctx.createMediaStreamDestination();
    // Connect ONLY to MediaStreamDestination (never ctx.destination) so streamer has zero local echo!
    worklet.connect(dest);

    worklet.port.onmessage = (ev) => {
      if (ev.data && typeof ev.data.level === 'number') {
        setVuMeter(ev.data.level);
      }
    };

    isolatedAudioWorklet = worklet;
    isolatedAudioDest = dest;
    isolatedAudioTrack = dest.stream.getAudioTracks()[0] || null;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsOrigin = audioBridgeWsBase || `${protocol}//${window.location.host}`;
    const qs = new URLSearchParams({ mode: parsed.mode });
    if (parsed.pid) qs.set('pid', String(parsed.pid));

    const audioWs = new WebSocket(`${wsOrigin}/ws-audio?${qs.toString()}`);
    audioWs.binaryType = 'arraybuffer';
    isolatedAudioWs = audioWs;

    audioWs.addEventListener('message', (ev) => {
      if (isolatedAudioWs !== audioWs) return;
      if (ev.data instanceof ArrayBuffer) {
        worklet.port.postMessage(ev.data, [ev.data]);
        return;
      }
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'audio-started') {
          updateAudioStatusBadge('🛡️ Discord bloqueado');
        } else if (msg.type === 'audio-error') {
          updateAudioStatusBadge('⚠️ Erro no áudio', 'error');
          showToast(`Áudio isolado: ${msg.message}`);
        }
      } catch {}
    });

    audioWs.addEventListener('close', () => {
      if (isolatedAudioWs === audioWs) {
        setVuMeter(0);
      }
    });

    updateAudioStatusBadge('🛡️ Discord bloqueado');
    return isolatedAudioTrack;
  }

  function stopIsolatedAudioCapture() {
    if (isolatedAudioWs) {
      try { isolatedAudioWs.close(); } catch {}
      isolatedAudioWs = null;
    }
    if (isolatedAudioWorklet) {
      try {
        isolatedAudioWorklet.port.onmessage = null;
        isolatedAudioWorklet.disconnect();
      } catch {}
      isolatedAudioWorklet = null;
    }
    if (isolatedAudioTrack) {
      try { isolatedAudioTrack.stop(); } catch {}
      isolatedAudioTrack = null;
    }
    isolatedAudioDest = null;
    if (isolatedAudioCtx) {
      isolatedAudioCtx.close().catch(() => {});
      isolatedAudioCtx = null;
    }
    setVuMeter(0);
  }

  initIsolatedAudio();

  async function toggleScreenShare() {
    if (localScreenStream) {
      stopLocalScreen();
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      showToast('Compartilhamento indisponível neste contexto (use HTTPS ou localhost).');
      return;
    }

    const preset = currentPreset();
    try {
      // When native Windows isolated audio is available, NEVER request system audio from Chromium.
      // When running purely in the browser (online link, zero install), use Chromium's native
      // per-window audio isolation (`windowAudio: 'window'`) and block system-wide audio (`systemAudio: 'exclude'`)
      // so Discord voices can NEVER leak!
      const useIsolatedAudio = isolatedAudioSupported && Boolean(selectAudioSource);
      const displayOptions = useIsolatedAudio
        ? {
            video: {
              width: { ideal: preset.width, max: preset.width },
              height: { ideal: preset.height, max: preset.height },
              frameRate: { ideal: preset.fps, max: preset.fps }
            },
            audio: false,
            selfBrowserSurface: 'exclude'
          }
        : {
            video: {
              displaySurface: 'window',
              width: { ideal: preset.width, max: preset.width },
              height: { ideal: preset.height, max: preset.height },
              frameRate: { ideal: preset.fps, max: preset.fps }
            },
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false
            },
            windowAudio: 'window',
            systemAudio: 'exclude',
            selfBrowserSurface: 'exclude'
          };

      const stream = await navigator.mediaDevices.getDisplayMedia(displayOptions);

      const videoTrack = stream.getVideoTracks()[0];
      const surface =
        videoTrack && typeof videoTrack.getSettings === 'function'
          ? videoTrack.getSettings().displaySurface
          : '';

      if (useIsolatedAudio) {
        try {
          const isolatedTrack = await startIsolatedAudioCapture(selectAudioSource.value);
          if (isolatedTrack) {
            stream.addTrack(isolatedTrack);
            showToast('🛡️ Som isolado ativo — vozes do Discord bloqueadas!');
          }
        } catch {
          showToast('⚠️ Não foi possível iniciar o áudio isolado.');
        }
      } else if (surface === 'monitor') {
        // Hard safety lock: if an older browser ignored `systemAudio: 'exclude'` on Entire Screen,
        // strip system audio immediately so Discord voices NEVER leak to viewers!
        const sysAudioTracks = stream.getAudioTracks();
        if (sysAudioTracks.length > 0) {
          for (const t of sysAudioTracks) {
            stream.removeTrack(t);
            t.stop();
          }
          showToast('🛡️ Áudio do sistema bloqueado (Discord protegido). Use a aba Janela para som só do jogo!');
        }
      } else if (surface === 'window' && stream.getAudioTracks().length > 0) {
        showToast('🛡️ Som exclusivo da janela ativo — vozes do Discord bloqueadas!');
      }

      if (videoTrack) {
        if ('contentHint' in videoTrack) {
          videoTrack.contentHint = selectHint.value || 'motion';
        }
        updateCaptureSurfaceTip(videoTrack, stream.getAudioTracks().length > 0);
        videoTrack.addEventListener('ended', () => {
          stopLocalScreen();
        });
      }

      localScreenStream = stream;
      startAntiThrottleKeepAlive();
      btnScreen.classList.add('active');
      btnScreen.querySelector('.ctrl-label').textContent = 'Parar Tela';

      upsertVideoTile({
        key: `${myPeerId}:screen`,
        peerId: myPeerId,
        peerName: `${selfPeer.name} (Sua Tela)`,
        kind: 'screen',
        stream,
        isLocal: true
      });

      broadcastMyMediaState();
      await refreshAllOutboundViewers();
    } catch (err) {
      stopIsolatedAudioCapture();
      if (err && err.name !== 'NotAllowedError') {
        showToast('Não foi possível iniciar captura de tela.');
      }
    }
  }

  function stopLocalScreen() {
    if (!localScreenStream) return;
    stopIsolatedAudioCapture();
    localScreenStream.getTracks().forEach((t) => t.stop());
    localScreenStream = null;
    stopAntiThrottleKeepAlive();
    btnScreen.classList.remove('active');
    btnScreen.querySelector('.ctrl-label').textContent = 'Transmitir Tela';

    removeTileByKey(`${myPeerId}:screen`);
    broadcastMyMediaState();
    refreshAllOutboundViewers();
  }

  async function toggleCamera() {
    if (localCamStream) {
      stopLocalCam();
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Câmera indisponível neste contexto (use HTTPS ou localhost).');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false
      });

      stream.getVideoTracks()[0]?.addEventListener('ended', () => stopLocalCam());
      localCamStream = stream;
      btnCam.classList.add('active');
      btnCam.querySelector('.ctrl-label').textContent = 'Desligar Câmera';

      upsertVideoTile({
        key: `${myPeerId}:cam`,
        peerId: myPeerId,
        peerName: `${selfPeer.name} (Sua Câmera)`,
        kind: 'cam',
        stream,
        isLocal: true
      });

      broadcastMyMediaState();
      await refreshAllOutboundViewers();
    } catch (err) {
      showToast('Permissão de câmera negada ou nenhuma câmera encontrada.');
    }
  }

  function stopLocalCam() {
    if (!localCamStream) return;
    localCamStream.getTracks().forEach((t) => t.stop());
    localCamStream = null;
    btnCam.classList.remove('active');
    btnCam.querySelector('.ctrl-label').textContent = 'Ligar Câmera';

    removeTileByKey(`${myPeerId}:cam`);
    broadcastMyMediaState();
    refreshAllOutboundViewers();
  }

  async function toggleMic() {
    if (localMicStream) {
      localMicStream.getTracks().forEach((t) => t.stop());
      localMicStream = null;
      btnMic.classList.remove('active');
      btnMic.querySelector('.ctrl-label').textContent = 'Mic (Off)';
      broadcastMyMediaState();
      await refreshAllOutboundViewers();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false
      });
      localMicStream = stream;
      btnMic.classList.add('active');
      btnMic.querySelector('.ctrl-label').textContent = 'Mic (On)';
      broadcastMyMediaState();
      await refreshAllOutboundViewers();
      showToast('🎙️ Microfone ativado no Streamdisc');
    } catch {
      showToast('Não foi possível acessar o microfone.');
    }
  }

  function broadcastMyMediaState() {
    const isStreaming = Boolean(localScreenStream || localCamStream);
    const preset = currentPreset();
    selfStatusEl.textContent = isStreaming ? `🔴 Ao vivo (${preset.label})` : 'Conectado';

    sendWs({
      type: 'media-state',
      streamingScreen: Boolean(localScreenStream),
      streamingCam: Boolean(localCamStream),
      streamingMic: Boolean(localMicStream),
      quality: isStreaming ? preset.label : ''
    });

    if (!isStreaming) {
      stopLocalRelayRecorder();
      for (const viewerId of outboundPCs.keys()) {
        closeOutboundPC(viewerId);
      }
    }
  }

  // Dynamic quality/hint/codec updates during live
  selectHint.addEventListener('change', () => {
    const track = localScreenStream?.getVideoTracks()[0];
    if (track && 'contentHint' in track) {
      track.contentHint = selectHint.value;
    }
    const preset = currentPreset();
    const targetBitrate = getPerViewerBitrate(preset);
    for (const out of outboundPCs.values()) {
      for (const sender of out.pc.getSenders()) {
        if (sender.track && sender.track.kind === 'video') {
          boostVideoSenderBitrate(sender, targetBitrate, preset.fps);
        }
      }
    }
  });

  if (selectCodec) {
    selectCodec.addEventListener('change', async () => {
      await refreshAllOutboundViewers();
    });
  }

  selectQuality.addEventListener('change', async () => {
    const preset = currentPreset();
    const track = localScreenStream?.getVideoTracks()[0];
    if (track) {
      await track.applyConstraints({
        width: { ideal: preset.width, max: preset.width },
        height: { ideal: preset.height, max: preset.height },
        frameRate: { ideal: preset.fps, max: preset.fps }
      }).catch(() => {});
      broadcastMyMediaState();
      await refreshAllOutboundViewers();
    }
  });

  // ==================== WEBRTC OUTBOUND (STREAMER -> VIEWER) ====================
  function getPerViewerBitrate(preset = currentPreset()) {
    const viewerCount = Math.max(1, outboundPCs.size);
    const fairShare = Math.floor(TOTAL_OUTBOUND_BITRATE_CAP / viewerCount);
    return Math.max(1_500_000, Math.min(preset.maxBitrate, fairShare));
  }

  function rebalanceOutboundBitrates() {
    const preset = currentPreset();
    const targetBitrate = getPerViewerBitrate(preset);
    for (const out of outboundPCs.values()) {
      if (!out.pc || out.pc.connectionState !== 'connected') continue;
      for (const sender of out.pc.getSenders()) {
        if (sender.track && sender.track.kind === 'video') {
          boostVideoSenderBitrate(sender, targetBitrate, preset.fps);
        }
      }
    }
  }

  function optimizeGamingSdp(sdpStr, maxKbps = 7000) {
    if (typeof sdpStr !== 'string') return sdpStr;
    // Remove 'a=content:slides' so Chromium WebRTC uses 60fps realtime video mode instead of 30fps screencast mode!
    let out = sdpStr.replace(/^a=content:slides\r?\n/gim, '');

    // Inject driver-safe b=AS and b=TIAS inside m=video section
    const lines = out.split(/\r?\n/);
    const rebuilt = [];
    let inVideo = false;
    let addedBandwidth = false;
    for (const line of lines) {
      if (line.startsWith('m=video')) {
        inVideo = true;
        addedBandwidth = false;
      } else if (line.startsWith('m=')) {
        inVideo = false;
      }
      if (inVideo && /^b=(AS|TIAS):/i.test(line)) {
        continue;
      }
      rebuilt.push(line);
      if (inVideo && !addedBandwidth && line.startsWith('c=IN ')) {
        rebuilt.push(`b=AS:${maxKbps}`);
        rebuilt.push(`b=TIAS:${maxKbps * 1000}`);
        addedBandwidth = true;
      }
    }
    out = rebuilt.join('\r\n');

    const startKbps = Math.min(2500, maxKbps);
    const minKbps = Math.min(1200, startKbps);
    out = out.replace(
      /^(a=fmtp:\d+\s+(?:profile-id=|level-asymmetry-allowed|profile-level-id|packetization-mode|max-fr)[^\r\n]*)/gim,
      (line) => {
        if (/apt=/i.test(line) || /x-google-max-bitrate/i.test(line)) return line;
        return `${line};x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
      }
    );
    return out;
  }

  function preferUniversalVideoCodecs(pc) {
    try {
      const caps =
        (window.RTCRtpSender && typeof RTCRtpSender.getCapabilities === 'function'
          ? RTCRtpSender.getCapabilities('video')
          : null) ||
        (window.RTCRtpReceiver && typeof RTCRtpReceiver.getCapabilities === 'function'
          ? RTCRtpReceiver.getCapabilities('video')
          : null);
      if (!caps || !caps.codecs) return;

      // Never use AV1 (causes 2x2 black screen on Edge without AV1 Store extension)
      const safeCodecs = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== 'video/av1');

      // Prefer GPU-accelerated H.264 first (avoids 100% CPU libvpx saturation during gaming!)
      const h264All = safeCodecs.filter((c) => c.mimeType.toLowerCase() === 'video/h264');
      const h264Score = (c) => {
        const fmtp = (c.sdpFmtpLine || '').toLowerCase();
        let score = 0;
        if (fmtp.includes('packetization-mode=1')) score += 10;
        if (fmtp.includes('profile-level-id=64')) score += 6; // High profile
        else if (fmtp.includes('profile-level-id=4d')) score += 5; // Main profile
        else if (fmtp.includes('profile-level-id=42e0')) score += 4; // Constrained Baseline
        if (/profile-level-id=[0-9a-f]{4}(?:2[89a-f]|3[0-9a-f])/.test(fmtp)) score += 3; // Level >= 4.0
        return score;
      };
      const h264 = [...h264All].sort((a, b) => h264Score(b) - h264Score(a));
      const vp8 = safeCodecs.filter((c) => c.mimeType.toLowerCase() === 'video/vp8');
      const vp9 = safeCodecs.filter((c) => c.mimeType.toLowerCase() === 'video/vp9');
      const remaining = safeCodecs.filter(
        (c) => !h264.includes(c) && !vp8.includes(c) && !vp9.includes(c)
      );
      const ordered = [...h264, ...vp8, ...vp9, ...remaining];
      if (ordered.length === 0) return;

      for (const transceiver of pc.getTransceivers()) {
        const kind = transceiver.sender?.track?.kind || transceiver.receiver?.track?.kind;
        if (kind === 'video' && typeof transceiver.setCodecPreferences === 'function') {
          transceiver.setCodecPreferences(ordered);
        }
      }
    } catch {
      // Ignore if unsupported
    }
  }

  function scheduleAdaptiveBitrateUpgrade(pc) {
    setTimeout(async () => {
      try {
        if (pc.connectionState !== 'connected') return;
        const stats = await pc.getStats();
        let isRelay = false;
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) {
            const localCand = stats.get(report.localCandidateId);
            const remoteCand = stats.get(report.remoteCandidateId);
            if (localCand?.candidateType === 'relay' || remoteCand?.candidateType === 'relay') {
              isRelay = true;
            }
          }
        });
        const preset = currentPreset();
        const perViewer = getPerViewerBitrate(preset);
        const targetBitrate = isRelay ? Math.min(perViewer, 3_500_000) : perViewer;
        for (const sender of pc.getSenders()) {
          if (sender.track && sender.track.kind === 'video') {
            await boostVideoSenderBitrate(sender, targetBitrate, preset.fps);
          }
        }
      } catch {
        // Ignore stats error
      }
    }, 1200);
  }

  async function startStreamingToViewer(viewerId) {
    closeOutboundPC(viewerId);

    const offerId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const localIceBuffer = [];
    let offerDispatched = false;

    const entry = { pc, offerId, pendingCandidates: [] };
    outboundPCs.set(viewerId, entry);

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      const iceMsg = {
        type: 'webrtc-ice',
        targetId: viewerId,
        offerId,
        pcRole: 'from-streamer',
        candidate: ev.candidate
      };
      if (offerDispatched) {
        sendWs(iceMsg);
      } else {
        localIceBuffer.push(iceMsg);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (outboundPCs.get(viewerId)?.pc === pc) {
          outboundPCs.delete(viewerId);
        }
      }
    };

    const streamsMeta = {};

    if (localScreenStream) {
      streamsMeta[localScreenStream.id] = 'screen';
      for (const track of localScreenStream.getTracks()) {
        pc.addTrack(track, localScreenStream);
      }
      if (localMicStream) {
        for (const mTrack of localMicStream.getAudioTracks()) {
          pc.addTrack(mTrack, localScreenStream);
        }
      }
    }

    if (localCamStream) {
      streamsMeta[localCamStream.id] = 'cam';
      for (const track of localCamStream.getTracks()) {
        pc.addTrack(track, localCamStream);
      }
      if (!localScreenStream && localMicStream) {
        for (const mTrack of localMicStream.getAudioTracks()) {
          pc.addTrack(mTrack, localCamStream);
        }
      }
    }

    preferUniversalVideoCodecs(pc);

    sendWs({
      type: 'stream-meta',
      targetId: viewerId,
      streams: streamsMeta
    });

    const offer = await pc.createOffer();
    const maxKbps = Math.round(getPerViewerBitrate() / 1000);
    const tunedOfferSdp = optimizeGamingSdp(offer.sdp, maxKbps);
    let finalLocalDesc = offer;
    try {
      await pc.setLocalDescription({ type: offer.type, sdp: tunedOfferSdp });
      finalLocalDesc = pc.localDescription;
    } catch {
      await pc.setLocalDescription(offer);
      finalLocalDesc = { type: pc.localDescription.type, sdp: optimizeGamingSdp(pc.localDescription.sdp, maxKbps) };
    }

    sendWs({
      type: 'webrtc-offer',
      targetId: viewerId,
      offerId,
      sdp: finalLocalDesc,
      streams: streamsMeta
    });

    offerDispatched = true;
    for (const iceMsg of localIceBuffer) {
      sendWs(iceMsg);
    }
    localIceBuffer.length = 0;
  }

  async function boostVideoSenderBitrate(sender, maxBitrate, maxFramerate) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      // Lock framerate priority so Valorant fast flicks NEVER drop to 30 FPS!
      params.degradationPreference =
        selectHint && selectHint.value === 'detail' ? 'maintain-resolution' : 'maintain-framerate';
      params.encodings[0].maxBitrate = maxBitrate;
      params.encodings[0].maxFramerate = maxFramerate || currentPreset().fps;
      params.encodings[0].priority = 'high';
      params.encodings[0].networkPriority = 'high';
      await sender.setParameters(params);
    } catch {
      // Browser may defer encoding parameter updates until negotiation completes
    }
  }

  async function boostAudioSenderBitrate(sender, maxBitrate) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = maxBitrate;
      params.encodings[0].priority = 'high';
      await sender.setParameters(params);
    } catch {}
  }

  async function refreshAllOutboundViewers() {
    if (!localScreenStream && !localCamStream) return;
    const currentViewers = Array.from(outboundPCs.keys());
    for (const viewerId of currentViewers) {
      await startStreamingToViewer(viewerId);
    }
    if (relaySubscribersCount > 0) {
      startOrRestartLocalRelayRecorder();
    }
  }

  // ==================== CLOUDFLARE WEBSOCKET MEDIA RELAY ====================
  function startOrRestartLocalRelayRecorder(forceVp8 = false) {
    stopLocalRelayRecorder();
    const primaryVideoStream = localScreenStream || localCamStream;
    if (!primaryVideoStream || typeof MediaRecorder === 'undefined') return;

    const combined = new MediaStream();
    const vTrack = primaryVideoStream.getVideoTracks()[0];
    if (!vTrack) return;
    combined.addTrack(vTrack);

    if (localScreenStream) {
      for (const aTrack of localScreenStream.getAudioTracks()) {
        combined.addTrack(aTrack);
      }
    }
    if (localMicStream) {
      for (const mTrack of localMicStream.getAudioTracks()) {
        combined.addTrack(mTrack);
      }
    }

    const hasAudio = combined.getAudioTracks().length > 0;
    const useGpuH264 = !forceVp8 && (!selectCodec || selectCodec.value === 'h264_gpu');

    const candidates = hasAudio
      ? useGpuH264
        ? ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['video/webm;codecs=vp8,opus', 'video/webm']
      : useGpuH264
        ? ['video/webm;codecs=h264', 'video/webm;codecs=vp8', 'video/webm']
        : ['video/webm;codecs=vp8', 'video/webm'];

    const mimeType = candidates.find((c) => MediaRecorder.isTypeSupported(c)) || '';
    if (!mimeType) return;

    const preset = currentPreset();
    try {
      const recorder = new MediaRecorder(combined, {
        mimeType,
        videoBitsPerSecond: preset.relayBitrate || 12_000_000,
        audioBitsPerSecond: 192_000
      });
      localRelayRecorder = recorder;

      sendWs({ type: 'relay-stream-header', mimeType });

      // Strict FIFO queue so async arrayBuffer() NEVER sends WebM chunks out of order at 60 FPS!
      let sendChain = Promise.resolve();
      recorder.ondataavailable = (ev) => {
        if (!ev.data || ev.data.size === 0) return;
        const blob = ev.data;
        sendChain = sendChain
          .then(async () => {
            if (
              localRelayRecorder !== recorder ||
              relaySubscribersCount <= 0 ||
              !ws ||
              ws.readyState !== WebSocket.OPEN
            ) {
              return;
            }
            const buf = await blob.arrayBuffer();
            ws.send(buf);
          })
          .catch(() => {});
      };

      // 80ms slices for rock-solid, jitter-free 60 FPS GPU H.264 relay streaming
      recorder.start(80);
    } catch {
      // Recorder fallback failed
    }
  }

  function stopLocalRelayRecorder() {
    if (localRelayRecorder) {
      try {
        localRelayRecorder.ondataavailable = null;
        if (localRelayRecorder.state !== 'inactive') {
          localRelayRecorder.stop();
        }
      } catch {}
      localRelayRecorder = null;
    }
  }

  function startRelayWatch(streamerId) {
    manuallyPausedStreamers.delete(streamerId);
    removeTileByKey(`${streamerId}:optin`);
    closeInboundPC(streamerId);
    sendWs({ type: 'stop-watching', targetId: streamerId });

    closeRelayWatch(streamerId, false);
    inboundRelays.set(streamerId, {
      active: true,
      mediaSource: null,
      sourceBuffer: null,
      queue: [],
      objectUrl: null,
      mimeType: ''
    });

    updateStreamerStatusBadge(streamerId, '⚡ Conectando modo direto...');
    sendWs({ type: 'relay-start-watch', targetId: streamerId });
  }

  function closeRelayWatch(streamerId, notifyServer = true) {
    const entry = inboundRelays.get(streamerId);
    if (entry) {
      if (entry.objectUrl) {
        URL.revokeObjectURL(entry.objectUrl);
      }
      inboundRelays.delete(streamerId);
    }
    if (notifyServer) {
      sendWs({ type: 'relay-stop-watch', targetId: streamerId });
    }
  }

  function handleRelayStreamHeader(streamerId, streamerName, mimeType) {
    const existing = inboundRelays.get(streamerId);
    if (!existing || !existing.active) return;
    if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported(mimeType)) {
      // Ask streamer to switch relay to universal VP8 if browser doesn't decode WebM H.264
      sendWs({ type: 'stream-meta', targetId: streamerId, forceRelayVp8: true });
      return;
    }

    if (existing.objectUrl) {
      URL.revokeObjectURL(existing.objectUrl);
    }

    const ms = new MediaSource();
    const objectUrl = URL.createObjectURL(ms);
    const entry = {
      active: true,
      mediaSource: ms,
      sourceBuffer: null,
      queue: [],
      objectUrl,
      mimeType,
      bytesReceived: 0,
      lastBytesCheck: performance.now(),
      lastBytesVal: 0
    };
    inboundRelays.set(streamerId, entry);

    ms.addEventListener('sourceopen', () => {
      if (inboundRelays.get(streamerId) !== entry) return;
      try {
        const sb = ms.addSourceBuffer(mimeType);
        sb.mode = 'sequence';
        entry.sourceBuffer = sb;
        sb.addEventListener('updateend', () => flushRelayQueue(streamerId));
        flushRelayQueue(streamerId);
      } catch {
        // SourceBuffer init error
      }
    });

    removeTileByKey(`${streamerId}:optin`);
    upsertVideoTile({
      key: `${streamerId}:screen`,
      peerId: streamerId,
      peerName: streamerName || peers.get(streamerId)?.name || 'Amigo',
      kind: 'screen',
      stream: null,
      srcUrl: objectUrl,
      isLocal: false,
      isRelay: true
    });
  }

  function handleRelayBinaryChunk(arrayBuffer) {
    if (arrayBuffer.byteLength <= 36) return;
    const streamerId = new TextDecoder().decode(new Uint8Array(arrayBuffer, 0, 36));
    const entry = inboundRelays.get(streamerId);
    if (!entry || !entry.active) return;

    const chunk = new Uint8Array(arrayBuffer, 36);
    entry.bytesReceived = (entry.bytesReceived || 0) + chunk.byteLength;
    entry.queue.push(chunk);
    flushRelayQueue(streamerId);
  }

  function flushRelayQueue(streamerId) {
    const entry = inboundRelays.get(streamerId);
    if (!entry || !entry.sourceBuffer || entry.sourceBuffer.updating) return;
    if (entry.mediaSource.readyState !== 'open') return;

    const tileItem = activeTiles.get(`${streamerId}:screen`);
    const v = tileItem?.video;
    if (v && v.currentTime > 25 && entry.sourceBuffer.buffered.length > 0) {
      const start = entry.sourceBuffer.buffered.start(0);
      if (v.currentTime - start > 18) {
        try {
          entry.sourceBuffer.remove(start, v.currentTime - 8);
          return;
        } catch {}
      }
    }

    if (entry.queue.length === 0) return;
    const next = entry.queue.shift();
    try {
      entry.sourceBuffer.appendBuffer(next);
    } catch {
      // Ignore transient SourceBuffer state errors
    }
  }

  function closeOutboundPC(viewerId) {
    const entry = outboundPCs.get(viewerId);
    if (entry) {
      entry.pc.onicecandidate = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      outboundPCs.delete(viewerId);
      rebalanceOutboundBitrates();
    }
  }

  // ==================== WEBRTC INBOUND (VIEWER <- STREAMER) ====================
  function ensureInboundEntry(streamerId) {
    let entry = inboundPCs.get(streamerId);
    if (!entry) {
      entry = {
        pc: null,
        offerId: null,
        requested: false,
        retries: 0,
        watchdogTimer: null,
        pendingCandidates: [],
        streamRoles: {}
      };
      inboundPCs.set(streamerId, entry);
    }
    return entry;
  }

  function syncRemoteStreams() {
    for (const peer of peers.values()) {
      if (peer.id === myPeerId) continue;
      const isLive = peer.streamingScreen || peer.streamingCam;
      if (!isLive) continue;

      const existing = inboundPCs.get(peer.id);
      const relayActive = inboundRelays.get(peer.id)?.active;
      const isActiveOrRequested = Boolean(
        relayActive || (existing && (existing.pc || existing.requested))
      );
      const isPaused = manuallyPausedStreamers.has(peer.id);

      const autoWatchEnabled = !chkAutoWatch || chkAutoWatch.checked;
      if (autoWatchEnabled && !isPaused && !isActiveOrRequested) {
        requestWatchStream(peer.id, false);
      } else if ((!autoWatchEnabled || isPaused) && !isActiveOrRequested) {
        upsertOptInTile(peer);
      }
    }
    updateStageLayout();
  }

  function requestWatchStream(streamerId, isRetry = false) {
    manuallyPausedStreamers.delete(streamerId);
    removeTileByKey(`${streamerId}:optin`);
    closeRelayWatch(streamerId, true);
    const prevRetries = inboundPCs.get(streamerId)?.retries || 0;
    closeInboundPC(streamerId);
    const entry = ensureInboundEntry(streamerId);
    entry.requested = true;
    entry.retries = isRetry ? prevRetries + 1 : 0;
    sendWs({ type: 'watch-request', targetId: streamerId });
  }

  function stopWatchingStreamer(streamerId) {
    manuallyPausedStreamers.add(streamerId);
    closeInboundPC(streamerId);
    closeRelayWatch(streamerId, true);
    removeStreamerTiles(streamerId);
    sendWs({ type: 'stop-watching', targetId: streamerId });

    const peer = peers.get(streamerId);
    if (peer && (peer.streamingScreen || peer.streamingCam)) {
      upsertOptInTile(peer);
    }
    updateStageLayout();
  }

  function updateStreamerStatusBadge(streamerId, text) {
    for (const item of activeTiles.values()) {
      if (item.peerId === streamerId && item.video && !isValidVideo(item.video)) {
        const badge = item.el.querySelector('.tile-stats-tag');
        if (badge) badge.textContent = text;
      }
    }
  }

  async function handleIncomingOffer(streamerId, sdp, streamsMeta, offerId) {
    const existing = inboundPCs.get(streamerId);
    const prevRoles = existing?.streamRoles || {};
    const prevRetries = existing?.retries || 0;
    // Preserve candidates only if they already belong to this same offerId
    const preservedCandidates =
      existing && offerId && existing.offerId === offerId ? existing.pendingCandidates : [];

    if (existing && existing.pc) {
      clearTimeout(existing.watchdogTimer);
      existing.pc.ontrack = null;
      existing.pc.onicecandidate = null;
      existing.pc.oniceconnectionstatechange = null;
      existing.pc.close();
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const streamRoles = { ...prevRoles, ...(streamsMeta || {}) };
    const localAnswerIceBuffer = [];
    let answerDispatched = false;

    const entry = {
      pc,
      offerId: offerId || null,
      requested: true,
      retries: prevRetries,
      watchdogTimer: null,
      pendingCandidates: [...preservedCandidates],
      streamRoles
    };
    inboundPCs.set(streamerId, entry);

    // Track which kinds are still active in this offer so stale cam/screen tiles get cleaned up
    const activeKinds = new Set(Object.values(streamRoles));
    if (!activeKinds.has('screen')) removeTileByKey(`${streamerId}:screen`);
    if (!activeKinds.has('cam')) removeTileByKey(`${streamerId}:cam`);

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      const iceMsg = {
        type: 'webrtc-ice',
        targetId: streamerId,
        offerId,
        pcRole: 'from-viewer',
        candidate: ev.candidate
      };
      if (answerDispatched) {
        sendWs(iceMsg);
      } else {
        localAnswerIceBuffer.push(iceMsg);
      }
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'checking') {
        updateStreamerStatusBadge(streamerId, 'Conectando P2P direto...');
      } else if (state === 'connected' || state === 'completed') {
        clearTimeout(entry.watchdogTimer);
        entry.retries = 0;
        updateStreamerStatusBadge(streamerId, '🟢 P2P Direto');
      } else if (state === 'failed') {
        clearTimeout(entry.watchdogTimer);
        if (entry.retries < 1 && !manuallyPausedStreamers.has(streamerId)) {
          updateStreamerStatusBadge(streamerId, 'Reconectando P2P...');
          setTimeout(() => requestWatchStream(streamerId, true), 900);
        } else {
          updateStreamerStatusBadge(streamerId, '⚠️ NAT bloqueou P2P (clique 🔄 ou ⚡ Direto)');
        }
      }
    };

    // Pure P2P upload priority: never auto-downgrade to 2 Mbps tunnel! Retry P2P once, else warn clearly.
    entry.watchdogTimer = setTimeout(() => {
      if (inboundPCs.get(streamerId) !== entry) return;
      const hasDecodedFrames = Array.from(activeTiles.values()).some(
        (t) => t.peerId === streamerId && isValidVideo(t.video)
      );
      if (!hasDecodedFrames && !manuallyPausedStreamers.has(streamerId)) {
        if (entry.retries < 1) {
          updateStreamerStatusBadge(streamerId, 'Tentando P2P novamente...');
          requestWatchStream(streamerId, true);
        } else {
          updateStreamerStatusBadge(streamerId, '⚠️ NAT bloqueou P2P (clique 🔄 ou ⚡ Direto)');
        }
      }
    }, 8500);

    pc.ontrack = (ev) => {
      const remoteStream = ev.streams[0] || new MediaStream([ev.track]);
      const peer = peers.get(streamerId);
      const peerName = peer ? peer.name : 'Amigo';
      const kind = entry.streamRoles[remoteStream.id] || 'screen';

      removeTileByKey(`${streamerId}:optin`);
      upsertVideoTile({
        key: `${streamerId}:${kind}`,
        peerId: streamerId,
        peerName: kind === 'cam' ? `${peerName} (Câmera)` : peerName,
        kind,
        stream: remoteStream,
        isLocal: false
      });
    };

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    for (const cand of entry.pendingCandidates) {
      await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
    entry.pendingCandidates = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    sendWs({
      type: 'webrtc-answer',
      targetId: streamerId,
      offerId,
      sdp: pc.localDescription
    });

    answerDispatched = true;
    for (const iceMsg of localAnswerIceBuffer) {
      sendWs(iceMsg);
    }
    localAnswerIceBuffer.length = 0;
  }

  function closeInboundPC(streamerId) {
    const entry = inboundPCs.get(streamerId);
    if (entry) {
      clearTimeout(entry.watchdogTimer);
      if (entry.pc) {
        entry.pc.ontrack = null;
        entry.pc.onicecandidate = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.close();
      }
    }
    inboundPCs.delete(streamerId);
  }

  // ==================== STAGE TILES & PLAYER CONTROLS ====================
  function upsertOptInTile(peer) {
    const key = `${peer.id}:optin`;
    if (activeTiles.has(key)) return;

    const tile = document.createElement('div');
    tile.className = 'stream-tile';
    tile.innerHTML = `
      <div class="paused-stream-card">
        <div class="avatar" style="background:${peer.color}; width:48px; height:48px; font-size:1rem;">${initials(peer.name)}</div>
        <strong></strong>
        <span style="font-size:0.82rem; color:#949ba4;">🔴 Transmitindo ao vivo ${peer.quality ? `(${peer.quality})` : ''}</span>
        <button class="btn-primary btn-watch-now">Assistir Transmissão</button>
      </div>
    `;
    tile.querySelector('strong').textContent = peer.name;
    tile.querySelector('.btn-watch-now').addEventListener('click', () => {
      requestWatchStream(peer.id);
    });

    streamsGrid.appendChild(tile);
    activeTiles.set(key, { el: tile, video: null, peerId: peer.id, kind: 'optin' });
    updateStageLayout();
  }

  function upsertVideoTile({ key, peerId, peerName, kind, stream, srcUrl, isLocal, isRelay }) {
    let existing = activeTiles.get(key);
    if (existing && existing.video) {
      existing.isRelay = Boolean(isRelay);
      if (srcUrl) {
        existing.video.srcObject = null;
        existing.video.src = srcUrl;
        safePlayVideo(existing.video, existing.el, isLocal);
      } else if (stream && existing.video.srcObject !== stream) {
        existing.video.removeAttribute('src');
        existing.video.srcObject = stream;
        safePlayVideo(existing.video, existing.el, isLocal);
      }
      updateStageLayout();
      return;
    }

    if (existing) {
      existing.el.remove();
      activeTiles.delete(key);
    }

    const tile = document.createElement('div');
    tile.className = 'stream-tile';

    const video = document.createElement('video');
    video.playsInline = true;
    video.autoplay = true;
    if (srcUrl) {
      video.src = srcUrl;
    } else if (stream) {
      video.srcObject = stream;
    }
    if (isLocal) {
      video.muted = true;
    }

    tile.innerHTML = `
      <div class="tile-top-badges">
        <div class="tile-streamer-tag">
          <span class="live-pill">LIVE</span>
          <span class="tile-name"></span>
        </div>
        <div class="tile-stats-tag">Conectando...</div>
      </div>
      <div class="tile-controls">
        <div class="vol-wrap">
          ${isLocal
            ? '<span style="font-size:0.76rem;color:#949ba4;">Prévia local (sem eco)</span>'
            : '<button class="tile-btn btn-mute" title="Mutar / Desmutar">🔊</button><input type="range" class="vol-slider" min="0" max="100" value="100" />'}
        </div>
        <div class="tile-btns">
          ${isLocal
            ? ''
            : '<button class="tile-btn btn-direct-mode" title="Alternar para Modo Direto Cloudflare (anti-tela preta)">⚡ Direto</button><button class="tile-btn btn-reconnect" title="Reconectar WebRTC">🔄</button>'}
          <button class="tile-btn btn-pip" title="Janela Flutuante (Picture-in-Picture)">🪟 PiP</button>
          <button class="tile-btn btn-fs" title="Tela Cheia">⛶ Tela Cheia</button>
          ${isLocal
            ? ''
            : '<button class="tile-btn danger btn-stop-watch" title="Parar de assistir para economizar internet">✕ Sair</button>'}
        </div>
      </div>
    `;

    tile.querySelector('.tile-name').textContent = peerName;
    tile.prepend(video);

    // Stats updater (resolution)
    const statsBadge = tile.querySelector('.tile-stats-tag');
    video.addEventListener('loadedmetadata', () => {
      if (isValidVideo(video)) {
        const currentItem = activeTiles.get(key);
        const prefix = currentItem?.isRelay ? '⚡ ' : '';
        statsBadge.textContent = `${prefix}${video.videoWidth}×${video.videoHeight}`;
      } else {
        statsBadge.textContent = 'Sincronizando vídeo...';
      }
    });

    if (!isLocal) {
      const btnMute = tile.querySelector('.btn-mute');
      const slider = tile.querySelector('.vol-slider');
      const btnReconnect = tile.querySelector('.btn-reconnect');
      const btnDirect = tile.querySelector('.btn-direct-mode');

      if (btnDirect) {
        btnDirect.addEventListener('click', () => {
          statsBadge.textContent = '⚡ Modo Direto...';
          startRelayWatch(peerId);
        });
      }

      if (btnReconnect) {
        btnReconnect.addEventListener('click', () => {
          statsBadge.textContent = 'Reconectando...';
          requestWatchStream(peerId, false);
        });
      }

      btnMute.addEventListener('click', () => {
        video.muted = !video.muted;
        btnMute.textContent = video.muted ? '🔇' : '🔊';
      });

      slider.addEventListener('input', () => {
        video.volume = Number(slider.value) / 100;
        video.muted = video.volume === 0;
        btnMute.textContent = video.muted ? '🔇' : '🔊';
      });

      tile.querySelector('.btn-stop-watch').addEventListener('click', () => {
        stopWatchingStreamer(peerId);
      });
    }

    tile.querySelector('.btn-pip').addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement === video) {
          await document.exitPictureInPicture();
        } else if (document.pictureInPictureEnabled) {
          await video.requestPictureInPicture();
        }
      } catch {
        showToast('Picture-in-Picture não suportado para este vídeo.');
      }
    });

    tile.querySelector('.btn-fs').addEventListener('click', () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        tile.requestFullscreen().catch(() => {});
      }
    });

    const tileItem = {
      el: tile,
      video,
      peerId,
      kind,
      isLocal: Boolean(isLocal),
      isRelay: Boolean(isRelay),
      frameCount: 0,
      lastFpsTime: performance.now(),
      liveFps: 0,
      lastWebrtcBytes: 0,
      lastWebrtcTime: performance.now(),
      liveMbps: 0
    };

    if (typeof video.requestVideoFrameCallback === 'function') {
      const countFrame = (now) => {
        if (!activeTiles.has(key)) return;
        tileItem.frameCount += 1;
        const elapsed = now - tileItem.lastFpsTime;
        if (elapsed >= 1000) {
          tileItem.liveFps = Math.round((tileItem.frameCount * 1000) / elapsed);
          tileItem.frameCount = 0;
          tileItem.lastFpsTime = now;
        }
        video.requestVideoFrameCallback(countFrame);
      };
      video.requestVideoFrameCallback(countFrame);
    }

    streamsGrid.appendChild(tile);
    activeTiles.set(key, tileItem);

    if (isLocal && kind === 'screen') {
      // Pause local mirror rendering by default so 100% of GPU goes to Valorant + NVENC!
      video.pause();
      statsBadge.textContent = '🚀 Modo Jogo 60+ FPS';
      const saver = document.createElement('div');
      saver.className = 'local-gpu-saver';
      saver.innerHTML = `
        <strong>🚀 Transmitindo em Alta Fluidez (60+ FPS)</strong>
        <p>Sua prévia local está oculta para economizar 100% da sua Placa de Vídeo durante o Valorant e evitar efeito espelho.</p>
        <button type="button" class="btn-secondary-sm btn-toggle-preview">👁️ Mostrar Prévia Local</button>
      `;
      saver.querySelector('.btn-toggle-preview').addEventListener('click', () => {
        saver.remove();
        safePlayVideo(video, tile, true);
      });
      tile.appendChild(saver);
    } else {
      safePlayVideo(video, tile, isLocal);
    }
    updateStageLayout();
  }

  function safePlayVideo(video, tileEl, isLocal) {
    video.play().catch(() => {
      if (isLocal) return;
      video.muted = true;
      video.play().catch(() => {});

      if (!tileEl.querySelector('.unmute-overlay-btn')) {
        const btn = document.createElement('button');
        btn.className = 'unmute-overlay-btn';
        btn.textContent = '🔊 Clique para ativar o áudio da live';
        btn.addEventListener('click', () => {
          video.muted = false;
          video.play().catch(() => {});
          btn.remove();
        });
        tileEl.appendChild(btn);
      }
    });
  }

  function removeTileByKey(key) {
    const item = activeTiles.get(key);
    if (item) {
      item.el.remove();
      activeTiles.delete(key);
      if (spotlightKey === key) spotlightKey = null;
      updateStageLayout();
    }
  }

  function removeStreamerTiles(peerId) {
    for (const [key, item] of activeTiles.entries()) {
      if (item.peerId === peerId) {
        item.el.remove();
        activeTiles.delete(key);
        if (spotlightKey === key) spotlightKey = null;
      }
    }
    updateStageLayout();
  }

  function updateStageLayout() {
    const count = activeTiles.size;
    if (count === 0) {
      emptyStage.classList.remove('hidden');
      streamsGrid.classList.add('hidden');
      return;
    }

    emptyStage.classList.add('hidden');
    streamsGrid.classList.remove('hidden');
    streamsGrid.classList.toggle('single-stream', count === 1);

    const hasValidSpotlight = Boolean(spotlightKey && activeTiles.has(spotlightKey) && count > 1);
    streamsGrid.classList.toggle('has-spotlight', hasValidSpotlight);

    for (const [key, item] of activeTiles.entries()) {
      item.el.classList.toggle('spotlight', hasValidSpotlight && key === spotlightKey);
    }
  }

  // Periodic resolution, real-time FPS/Mbps HUD, smooth Twitch-style sync & server telemetry
  let telemetryTick = 0;
  setInterval(async () => {
    telemetryTick += 1;
    const now = performance.now();

    // Send streamer capture + outbound-rtp encoder/upload telemetry every 2s
    if (telemetryTick % 2 === 0 && (localScreenStream || localCamStream)) {
      const vTrack = (localScreenStream || localCamStream)?.getVideoTracks()[0];
      const settings = vTrack && typeof vTrack.getSettings === 'function' ? vTrack.getSettings() : {};
      let encoder = '';
      let limitReason = '';
      let sentFps;
      let totalUploadMbps = 0;

      for (const out of outboundPCs.values()) {
        if (!out.pc || out.pc.connectionState !== 'connected') continue;
        try {
          const stats = await out.pc.getStats();
          let bytesSent = 0;
          stats.forEach((rep) => {
            if (rep.type === 'outbound-rtp' && rep.kind === 'video') {
              bytesSent += rep.bytesSent || 0;
              if (rep.encoderImplementation) encoder = rep.encoderImplementation;
              if (rep.qualityLimitationReason) limitReason = rep.qualityLimitationReason;
              if (typeof rep.framesPerSecond === 'number') sentFps = Math.round(rep.framesPerSecond);
            }
          });
          const dt = (now - (out.lastBytesTime || now)) / 1000;
          if (dt >= 0.8 && out.lastBytesSent > 0 && bytesSent >= out.lastBytesSent) {
            totalUploadMbps += ((bytesSent - out.lastBytesSent) * 8) / (dt * 1_000_000);
          }
          out.lastBytesSent = bytesSent;
          out.lastBytesTime = now;
        } catch {}
      }

      const localTile = activeTiles.get(`${myPeerId}:screen`);
      if (localTile) {
        const badge = localTile.el.querySelector('.tile-stats-tag');
        if (badge && outboundPCs.size > 0) {
          const encShort = encoder ? ` • ${encoder}` : '';
          const fpsTxt = typeof sentFps === 'number' ? `${sentFps} FPS` : '60 FPS';
          badge.textContent = `🚀 ${fpsTxt} • ${totalUploadMbps.toFixed(1)} Mbps${encShort}`;
        }
      }

      sendWs({
        type: 'telemetry',
        role: 'streamer',
        mode: relaySubscribersCount > 0 ? 'cloudflare-direto' : 'webrtc-p2p',
        res: settings.width && settings.height ? `${settings.width}x${settings.height}` : '-',
        fps: sentFps,
        captureFps: settings.frameRate ? Math.round(settings.frameRate) : undefined,
        mbps: outboundPCs.size > 0 ? Number(totalUploadMbps.toFixed(2)) : undefined,
        encoder,
        limitReason,
        surface: settings.displaySurface || '-'
      });
    }

    for (const item of activeTiles.values()) {
      if (!item.video) continue;

      if (item.isRelay && item.video.buffered && item.video.buffered.length > 0) {
        const end = item.video.buffered.end(item.video.buffered.length - 1);
        const lag = end - item.video.currentTime;
        item.bufferLagMs = Math.round(lag * 1000);
        // Never jump currentTime into non-keyframes (which froze H.264 at 3 FPS)!
        // Use smooth playbackRate catch-up, or request a clean fresh Keyframe stream if lag > 3.2s
        if (lag > 3.2 && now - (item.lastKeyframeReset || 0) > 6000) {
          item.lastKeyframeReset = now;
          sendWs({ type: 'relay-request-keyframe', targetId: item.peerId });
        } else if (lag > 0.9) {
          item.video.playbackRate = 1.15;
        } else if (lag > 0.38) {
          item.video.playbackRate = 1.05;
        } else if (lag < 0.12) {
          item.video.playbackRate = 0.98;
        } else if (item.video.playbackRate !== 1.0) {
          item.video.playbackRate = 1.0;
        }
      }

      // Compute live Mbps for remote streams
      if (!item.isLocal) {
        if (item.isRelay) {
          const rEntry = inboundRelays.get(item.peerId);
          if (rEntry && rEntry.bytesReceived !== undefined) {
            const dt = (now - (rEntry.lastBytesCheck || now)) / 1000;
            if (dt >= 0.8) {
              const delta = rEntry.bytesReceived - (rEntry.lastBytesVal || 0);
              item.liveMbps = (delta * 8) / (dt * 1_000_000);
              rEntry.lastBytesVal = rEntry.bytesReceived;
              rEntry.lastBytesCheck = now;
            }
          }
        } else {
          const inEntry = inboundPCs.get(item.peerId);
          if (inEntry && inEntry.pc && inEntry.pc.connectionState === 'connected') {
            try {
              const stats = await inEntry.pc.getStats();
              let totalBytes = 0;
              stats.forEach((rep) => {
                if (rep.type === 'inbound-rtp' && rep.kind === 'video') {
                  totalBytes += rep.bytesReceived || 0;
                  if (!item.liveFps && rep.framesPerSecond) {
                    item.liveFps = Math.round(rep.framesPerSecond);
                  }
                }
              });
              const dt = (now - item.lastWebrtcTime) / 1000;
              if (dt >= 0.8 && item.lastWebrtcBytes > 0 && totalBytes >= item.lastWebrtcBytes) {
                item.liveMbps = ((totalBytes - item.lastWebrtcBytes) * 8) / (dt * 1_000_000);
              }
              item.lastWebrtcBytes = totalBytes;
              item.lastWebrtcTime = now;
            } catch {}
          }
        }

        if (telemetryTick % 2 === 0 && isValidVideo(item.video)) {
          const q =
            typeof item.video.getVideoPlaybackQuality === 'function'
              ? item.video.getVideoPlaybackQuality()
              : null;
          sendWs({
            type: 'telemetry',
            role: 'viewer',
            mode: item.isRelay ? 'cloudflare-direto' : 'webrtc-p2p',
            res: `${item.video.videoWidth}x${item.video.videoHeight}`,
            fps: item.liveFps || 0,
            mbps: Number((item.liveMbps || 0).toFixed(2)),
            bufferLagMs: item.bufferLagMs,
            droppedFrames: q ? q.droppedVideoFrames : undefined
          });
        }
      }

      if (isValidVideo(item.video)) {
        const badge = item.el.querySelector('.tile-stats-tag');
        if (badge) {
          const prefix = item.isRelay ? '⚡ ' : '';
          const fpsPart = item.liveFps > 0 ? ` • ${item.liveFps} FPS` : '';
          const mbpsPart =
            !item.isLocal && item.liveMbps > 0.05 ? ` • ${item.liveMbps.toFixed(1)} Mbps` : '';
          badge.textContent = `${prefix}${item.video.videoWidth}×${item.video.videoHeight}${fpsPart}${mbpsPart}`;
        }
      }
    }
    renderDiagnosticsPanel();
  }, 1000);

  // ==================== CHAT & REACTIONS ====================
  function appendChatMessage(msg) {
    const div = document.createElement('div');
    div.className = 'chat-msg';
    const author = document.createElement('span');
    author.className = 'author';
    author.style.color = msg.senderColor || '#5865f2';
    author.textContent = `${msg.senderName}:`;

    const body = document.createElement('span');
    body.textContent = msg.text;

    div.append(author, body);
    chatMessagesEl.appendChild(div);
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;

    if (chatPanel.classList.contains('hidden') && msg.senderId !== myPeerId) {
      unreadCount += 1;
      chatUnreadEl.textContent = String(unreadCount);
      chatUnreadEl.classList.remove('hidden');
    }
  }

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    sendWs({ type: 'chat', text });
    chatInput.value = '';
  });

  btnToggleChat.addEventListener('click', () => {
    chatPanel.classList.toggle('hidden');
    if (!chatPanel.classList.contains('hidden')) {
      unreadCount = 0;
      chatUnreadEl.classList.add('hidden');
      chatInput.focus();
    }
  });

  btnCloseChat.addEventListener('click', () => {
    chatPanel.classList.add('hidden');
  });

  const CUSTOM_EMOTES = {
    'custom:emote1': '/emotes/custom-emote.png'
  };

  // ==================== VALORANT DEFEAT DETECTOR -> VIEWER EMOTE SPAM ====================
  const DEFEAT_DETECT_W = 160;
  const DEFEAT_DETECT_H = 90;
  const defeatCanvas = document.createElement('canvas');
  defeatCanvas.width = DEFEAT_DETECT_W;
  defeatCanvas.height = DEFEAT_DETECT_H;
  const defeatCtx = defeatCanvas.getContext('2d', { willReadFrequently: true });
  // Map<peerId, { streak: number, lastTriggeredAt: number }>
  const defeatDetectState = new Map();

  function isValorantDefeatCoral(r, g, b) {
    return r >= 180 && r - g >= 85 && r - b >= 75 && g <= 135 && b <= 140;
  }

  function analyzeDefeatRegion(pixels, x0, x1, y0, y1) {
    let total = 0;
    let red = 0;
    let lumSum = 0;
    let bright = 0;
    for (let y = y0; y < y1; y++) {
      let rowOffset = y * DEFEAT_DETECT_W * 4;
      for (let x = x0; x < x1; x++) {
        const idx = rowOffset + x * 4;
        const r = pixels[idx];
        const g = pixels[idx + 1];
        const b = pixels[idx + 2];
        total++;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        lumSum += lum;
        if (lum > 120) bright++;
        if (isValorantDefeatCoral(r, g, b)) red++;
      }
    }
    return {
      red: total ? red / total : 0,
      avgLum: total ? lumSum / total : 255,
      bright: total ? bright / total : 1
    };
  }

  function isValorantDefeatFrame(video) {
    if (!defeatCtx || !isValidVideo(video) || video.paused || video.readyState < 2) return false;
    try {
      defeatCtx.drawImage(video, 0, 0, DEFEAT_DETECT_W, DEFEAT_DETECT_H);
      const pixels = defeatCtx.getImageData(0, 0, DEFEAT_DETECT_W, DEFEAT_DETECT_H).data;

      // 1. Center "DERROTA" coral-red banner
      const center = analyzeDefeatRegion(pixels, 54, 106, 38, 53);
      if (center.red < 0.28 || center.red > 0.82) return false;

      // 2. Coral-red text must span all 5 horizontal slices of the center banner
      for (let s = 0; s < 5; s++) {
        const sx0 = 56 + s * 10;
        const slice = analyzeDefeatRegion(pixels, sx0, sx0 + 10, 39, 52);
        if (slice.red < 0.16) return false;
      }

      // 3. Dark bands immediately above and below the banner
      const above = analyzeDefeatRegion(pixels, 60, 100, 29, 36);
      const below = analyzeDefeatRegion(pixels, 60, 100, 56, 64);
      if (above.red > 0.08 || above.avgLum > 75 || below.red > 0.08 || below.avgLum > 75) {
        return false;
      }

      // 4. Darkened outer left and right vignette areas
      const left = analyzeDefeatRegion(pixels, 8, 38, 15, 75);
      const right = analyzeDefeatRegion(pixels, 122, 152, 15, 75);
      if (
        left.red > 0.08 || left.avgLum > 72 || left.bright > 0.12 ||
        right.red > 0.08 || right.avgLum > 72 || right.bright > 0.12
      ) {
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }

  function triggerDefeatEmoteSpam(tileEl) {
    if (!tileEl) return;
    const layer = document.createElement('div');
    layer.className = 'defeat-spam-layer';
    tileEl.appendChild(layer);

    const totalEmotes = 62;
    const emoteSrc = CUSTOM_EMOTES['custom:emote1'];

    for (let i = 0; i < totalEmotes; i++) {
      const delayMs = Math.round(Math.random() * 3200);
      setTimeout(() => {
        if (!layer.isConnected) return;
        const img = document.createElement('img');
        img.src = emoteSrc;
        img.alt = '';
        const isPop = i % 2 === 0;
        img.className = `defeat-spam-emote ${isPop ? 'mode-pop' : 'mode-drop'}`;

        const size = 54 + Math.round(Math.random() * 68);
        img.style.width = `${size}px`;
        img.style.height = `${size}px`;
        img.style.left = `${-2 + Math.random() * 94}%`;
        if (isPop) {
          img.style.top = `${4 + Math.random() * 82}%`;
        }

        const rotStart = Math.round(-40 + Math.random() * 80);
        const rotMid = Math.round(-25 + Math.random() * 50);
        const rotEnd = Math.round(-45 + Math.random() * 90);
        const driftX = Math.round(-60 + Math.random() * 120);
        const dur = (2.3 + Math.random() * 1.4).toFixed(2);

        img.style.setProperty('--rot-start', `${rotStart}deg`);
        img.style.setProperty('--rot-mid', `${rotMid}deg`);
        img.style.setProperty('--rot-end', `${rotEnd}deg`);
        img.style.setProperty('--drift-x', `${driftX}px`);
        img.style.setProperty('--dur', `${dur}s`);

        layer.appendChild(img);
      }, delayMs);
    }

    setTimeout(() => {
      layer.remove();
    }, 7600);
  }

  setInterval(() => {
    const now = Date.now();
    for (const item of activeTiles.values()) {
      // Runs on both remote streams and the streamer's local preview (when playing)
      if (item.kind !== 'screen' || !item.video) continue;

      let state = defeatDetectState.get(item.peerId);
      if (!state) {
        state = { streak: 0, lastTriggeredAt: 0 };
        defeatDetectState.set(item.peerId, state);
      }

      if (now - state.lastTriggeredAt < 45_000) {
        state.streak = 0;
        continue;
      }

      if (isValorantDefeatFrame(item.video)) {
        state.streak += 1;
        if (state.streak >= 2) {
          state.streak = 0;
          state.lastTriggeredAt = now;
          triggerDefeatEmoteSpam(item.el);
          if (!item.isLocal) {
            sendWs({ type: 'defeat-spam', targetId: item.peerId });
          }
        }
      } else {
        state.streak = 0;
      }
    }
  }, 650);

  function spawnFloatingReaction(emoji, senderName) {
    const el = document.createElement('div');
    el.className = 'floating-reaction';
    el.style.left = `${12 + Math.random() * 76}%`;

    let em;
    if (CUSTOM_EMOTES[emoji]) {
      em = document.createElement('img');
      em.className = 'emoji-img';
      em.src = CUSTOM_EMOTES[emoji];
      em.alt = '';
    } else {
      em = document.createElement('span');
      em.className = 'emoji';
      em.textContent = emoji;
    }

    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = senderName;

    el.append(em, who);
    reactionsLayer.appendChild(el);
    setTimeout(() => el.remove(), 2700);
  }

  document.querySelectorAll('.emoji-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendWs({ type: 'reaction', emoji: btn.dataset.emoji });
    });
  });

  // ==================== UI ACTIONS ====================
  function getShareableRoomUrl() {
    if (window.location.protocol === 'https:') {
      return `${window.location.origin}/sala/${encodeURIComponent(currentRoomId)}`;
    }
    if (publicBaseUrl) {
      return `${publicBaseUrl}/sala/${encodeURIComponent(currentRoomId)}`;
    }
    return `${window.location.origin}/sala/${encodeURIComponent(currentRoomId)}`;
  }

  function updateInviteLinkUI() {
    const isAlreadyHttps = window.location.protocol === 'https:';
    const hasPublicHttps = isAlreadyHttps || Boolean(publicBaseUrl);
    const shareUrl = getShareableRoomUrl();

    if (inviteUrlDisplay) {
      inviteUrlDisplay.value = hasPublicHttps
        ? shareUrl
        : tunnelStatus === 'connecting'
          ? '⏳ Gerando link HTTPS automático (aguarde ~3s)...'
          : shareUrl;
    }

      if (tunnelBadge) {
        if (hasPublicHttps) {
          tunnelBadge.classList.remove('connecting');
          tunnelBadge.textContent = '🌐 Copiar Link Público';
        } else if (tunnelStatus === 'connecting') {
          tunnelBadge.classList.add('connecting');
          tunnelBadge.textContent = '⏳ Gerando link público...';
        } else {
          tunnelBadge.classList.add('connecting');
          tunnelBadge.textContent = '🔗 Copiar Link Local';
        }
      }
    }

  async function copyRoomLink() {
    const url = getShareableRoomUrl();
    const isPublic = window.location.protocol === 'https:' || Boolean(publicBaseUrl);
    try {
      await navigator.clipboard.writeText(url);
      showToast(
        isPublic
          ? '🔗 Link público HTTPS copiado! Só colar no Discord.'
          : '⏳ O link público ainda está conectando — tente copiar de novo em 2 segundos!'
      );
    } catch {
      prompt('Copie o link da sala:', url);
    }
  }

  // Poll /api/info once on load in case tunnel finished before WS join
  fetch('/api/info')
    .then((r) => r.json())
    .then((info) => {
      if (info.publicBaseUrl) publicBaseUrl = info.publicBaseUrl;
      if (info.tunnelStatus) tunnelStatus = info.tunnelStatus;
      updateInviteLinkUI();
    })
    .catch(() => {});

  btnCopyLink.addEventListener('click', copyRoomLink);
  if (btnBoxCopy) btnBoxCopy.addEventListener('click', copyRoomLink);
  if (tunnelBadge) tunnelBadge.addEventListener('click', copyRoomLink);
  btnHeroScreen.addEventListener('click', toggleScreenShare);
  btnScreen.addEventListener('click', toggleScreenShare);
  if (btnCam) btnCam.addEventListener('click', toggleCamera);
  if (btnMic) btnMic.addEventListener('click', toggleMic);

  if (chkAutoWatch) {
    chkAutoWatch.addEventListener('change', () => {
      syncRemoteStreams();
    });
  }

  btnLeave.addEventListener('click', () => {
    window.location.href = '/';
  });
})();
