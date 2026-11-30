---
tags: [moc, index, streamdisc]
aliases: [Streamdisc MOC, Índice, Home]
updated: 2026-11-30
---

# 🧠 Streamdisc — Cérebro do Projeto (MOC)

> [!abstract] O que é o Streamdisc
> Plataforma web leve para **transmissão de tela, jogos (60 FPS) e câmera** entre amigos direto no navegador via **WebRTC P2P** — com fallback de **Relay WebSocket**, **áudio isolado por jogo/janela no Windows (sem Discord)** e zero instalação para quem assiste.

---

## 🗺️ Mapa de Conteúdo

### 1. Arquitetura
- [[Visão Geral]] — Stack, estrutura de pastas e componentes principais
- [[Fluxo de Mídia e WebRTC]] — P2P direto, otimização SDP 60 FPS, codecs e Relay WebM
- [[Áudio Isolado (Sem Discord)]] — WASAPI Process Loopback, `/ws-audio` e `AudioWorklet`

### 2. Funcionalidades
- [[Sala, Chat e Reações]] — Salas dinâmicas, auto-watch, chat em tempo real, emotes e Open Graph
- [[Telemetria e Diagnóstico]] — Monitoramento de FPS, Mbps, lag e `telemetry.log`

### 3. Decisões Técnicas (ADRs)
- [[ADR-001 - WebRTC P2P + Relay WebSocket]] — Por que manter P2P direto com fallback em Relay
- [[ADR-002 - Captura Nativa WASAPI Process Loopback]] — Por que usar C# nativo em vez de áudio do navegador

### 4. Operação e Deploy
- [[Rodar Local vs Render]] — `Abrir Streamdisc.bat`, Cloudflare Tunnel, Render e ponte de áudio local

### 5. Roadmap e Ideias
- [[Backlog]] — Melhorias planejadas, ideias e próximos passos

---

## 🏗️ Arquitetura em Alto Nível

```mermaid
flowchart LR
  subgraph PC["PC do Streamer (Windows)"]
    Game["Jogo / Janela (Tela Cheia)"]
    WASAPI["StreamdiscAudioCapture.exe\n(WASAPI Process Loopback)"]
    BrowserS["Navegador (app.js)\ngetDisplayMedia (video) + AudioWorklet (audio)"]
    LocalSrv["server.js (localhost:3000)\n/ws + /ws-audio + /api/*"]
    Game -->|Áudio exclusivo do PID| WASAPI
    WASAPI -->|PCM 48kHz stereo| LocalSrv
    LocalSrv -->|/ws-audio| BrowserS
  end

  subgraph Cloud["Nuvem / Túnel"]
    Tunnel["Render ou Cloudflare Tunnel\n(HTTPS + WSS)"]
  end

  subgraph Friends["Amigos (Navegador)"]
    Viewer["Viewer (app.js)\nWebRTC P2P ou Relay MSE"]
  end

  BrowserS <-->|Sinalização / Relay| Tunnel
  Tunnel <-->|Sinalização / Relay| Viewer
  BrowserS ===>|WebRTC P2P 60 FPS| Viewer
```

---

## 🔗 Arquivos-Chave no Repositório
- `server.js` — Servidor Express, sinalização WebSocket (`/ws`), relay binário, áudio local (`/ws-audio`) e Cloudflare Tunnel automático
- `public/app.js` — Lógica do cliente WebRTC, Relay MSE, `AudioWorklet`, sala, chat e telemetria
- `public/audio-worklet.js` — Ring buffer PCM 48 kHz estéreo de baixa latência + VU meter
- `public/index.html` & `public/style.css` — Interface estilo Discord (palco, sidebar, controles e chat)
- `audio-capture/StreamdiscAudioCapture.cs` — Utilitário nativo Windows WASAPI Process Loopback
