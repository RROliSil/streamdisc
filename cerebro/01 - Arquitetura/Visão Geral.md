---
tags: [arquitetura, stack, streamdisc]
updated: 2026-11-30
---

# 🏗️ Visão Geral da Arquitetura

Voltar para [[00 - Índice (MOC)]]

## Stack Tecnológica
- **Backend**: Node.js (>= 18), `express`, `ws`, `cloudflared` (opcional para túnel HTTPS automático local).
- **Frontend**: HTML5, CSS3 e JavaScript puro (zero framework / zero build step), rodando direto de `public/`.
- **Mídia**: WebRTC P2P (`RTCPeerConnection`), `MediaRecorder` + `MediaSource` (Relay fallback) e `AudioWorklet`.
- **Captura de Áudio Nativa (Windows)**: C# compilado sob demanda pelo `csc.exe` embutido do Windows usando `Mmdevapi.dll` (WASAPI Process Loopback).

## Estrutura de Pastas

```text
Streamdisc/
├── server.js                              # HTTP + /ws (salas) + /ws-audio (local) + Tunnel
├── package.json                           # Dependências e scripts npm
├── render.yaml                            # Deploy Blueprint no Render
├── Abrir Streamdisc.bat                   # Inicialização 1-clique no Windows
├── audio-capture/
│   ├── StreamdiscAudioCapture.cs          # Captura WASAPI por PID / excluir Discord
│   └── StreamdiscAudioCapture.exe         # Compilado localmente (ignorado no Git)
├── public/
│   ├── index.html                         # UI principal + meta Open Graph (Discord)
│   ├── style.css                          # Tema escuro estilo Discord
│   ├── app.js                             # Cliente WebRTC, Relay, Áudio Isolado, Chat
│   ├── audio-worklet.js                   # AudioWorkletProcessor PCM 48kHz estéreo
│   ├── og-image.jpg                       # Thumbnail de preview no Discord
│   └── emotes/custom-emote.png            # Emote customizado das reações
└── cerebro/                               # Este Vault Obsidian
```

## Relacionados
- [[Fluxo de Mídia e WebRTC]]
- [[Áudio Isolado (Sem Discord)]]
- [[Rodar Local vs Render]]
