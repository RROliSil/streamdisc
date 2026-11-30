---
tags: [adr, arquitetura, webrtc, relay]
status: aceito
date: 2026-11-30
---

# ADR-001 — WebRTC P2P Direto + Relay WebSocket

Voltar para [[00 - Índice (MOC)]] | Ver [[Fluxo de Mídia e WebRTC]]

## Contexto
Transmitir jogos em 60 FPS para amigos exige latência mínima e alto bitrate sem pagar servidores TURN/SFU caros. Porém, alguns provedores de internet (CGNAT / NAT simétrico) bloqueiam conexões WebRTC P2P diretas.

## Decisão
- Usar **WebRTC P2P direto** com servidores STUN públicos (Google + Cloudflare) como modo principal, otimizando SDP e codecs (H.264 GPU primeiro) para 60 FPS estáveis.
- Manter um **fallback manual de Relay WebSocket** (`MediaRecorder` -> `server.js` -> `MediaSource` no viewer) acionável pelo botão **⚡ Direto**, sem fazer downgrade automático forçado para quem já consegue P2P.

## Consequências
- **Positivas**: Custo zero de infraestrutura TURN, 60 FPS fluidos em P2P, e garantia de funcionamento mesmo atrás de CGNAT estrito.
- **Trade-offs**: O modo Relay tem latência um pouco maior (~200–400 ms) e consome banda do servidor/túnel.
