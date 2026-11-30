---
tags: [arquitetura, webrtc, relay, video, 60fps]
updated: 2026-11-30
---

# 🎥 Fluxo de Mídia e WebRTC

Voltar para [[00 - Índice (MOC)]] | Ver [[ADR-001 - WebRTC P2P + Relay WebSocket]]

## 1. WebRTC P2P Direto (Modo Padrão)
Quando um amigo assiste à live:
1. O viewer envia `watch-request` pelo `/ws`.
2. O streamer cria uma `RTCPeerConnection` dedicada em `startStreamingToViewer()`, adiciona as tracks de tela (vídeo + áudio isolado), câmera e microfone (opcional).
3. **Prioridade de Codecs** (`preferUniversalVideoCodecs`):
   - Remove `AV1` (evita tela preta 2x2 no Edge sem extensão AV1).
   - Prioriza **H.264 acelerado por GPU** (evita saturar a CPU durante jogos como Valorant), seguido de `VP8` e `VP9`.
4. **Otimização de SDP para Jogos** (`optimizeGamingSdp`):
   - Remove `a=content:slides` (força modo realtime 60 FPS em vez de screencast 30 FPS).
   - Injeta `b=AS`, `b=TIAS` e `x-google-min/start/max-bitrate` distribuídos proporcionalmente entre os viewers (`TOTAL_OUTBOUND_BITRATE_CAP = 12 Mbps`).
   - Trava `degradationPreference = 'maintain-framerate'` no Modo Jogo para não cair para 30 FPS em flicks rápidos.

## 2. Presets de Qualidade
| Preset | Resolução | FPS | Bitrate P2P (máx) | Bitrate Relay |
| :--- | :---: | :---: | :---: | :---: |
| `720p60` | 1280×720 | 60 | 4.5 Mbps | 2.5 Mbps |
| `1080p60` | 1920×1080 | 60 | 7.0 Mbps | 3.5 Mbps |

## 3. Fallback — Relay WebSocket (Modo Direto ⚡)
Se o NAT de algum amigo bloquear P2P:
- O viewer clica em **⚡ Direto** (`relay-start-watch`).
- O streamer inicia um `MediaRecorder` (fatias de `80ms`, `video/webm;codecs=h264,opus` ou fallback `vp8,opus`) enviando chunks binários em fila FIFO estrita pelo `/ws`.
- O `server.js` prefixa o UUID de 36 bytes do streamer e redistribui aos `relayWatchers`.
- O viewer reproduz via `MediaSource` + `SourceBuffer` (`mode = 'sequence'`) com limpeza automática de buffer antigo.

## Anti-Throttling em Segundo Plano
Quando o streamer minimiza ou joga em tela cheia, `startAntiThrottleKeepAlive()` mantém um `AudioContext` inaudível (`gain = 0.00001`) + `navigator.locks` para impedir o Chromium de reduzir o timer/FPS da aba em segundo plano.
