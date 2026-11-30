---
tags: [arquitetura, audio, wasapi, windows, anti-discord]
updated: 2026-11-30
---

# 🛡️ Áudio Isolado (Sem Discord)

Voltar para [[00 - Índice (MOC)]] | Ver [[ADR-002 - Captura Nativa WASAPI Process Loopback]]

> [!success] Garantia Principal
> Mesmo compartilhando **Tela Inteira** com um jogo em **Tela Cheia exclusiva**, o navegador **nunca** solicita áudio do sistema (`getDisplayMedia({ video, audio: false })`). O som vem exclusivamente do processo escolhido via Windows WASAPI — **vozes do Discord jamais vazam**.

## Pipeline de Áudio

```mermaid
flowchart LR
  App["Jogo / Janela (PID)"] -->|WASAPI Process Loopback| Exe["StreamdiscAudioCapture.exe"]
  Exe -->|stdout PCM 48kHz 16-bit stereo| Srv["server.js (/ws-audio)"]
  Srv -->|WebSocket binário local| Worklet["public/audio-worklet.js\n(Ring Buffer ~30-100ms)"]
  Worklet -->|MediaStreamAudioDestinationNode| Stream["localScreenStream"]
  Stream --> WebRTC["WebRTC P2P / Relay"]
```

## Modos Disponíveis
1. **🎮 Jogo / Janela Específica (`--capture-pid <PID>`)**:
   - Usa `PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`.
   - Captura **apenas** o processo da janela selecionada e seus subprocessos.
   - Qualquer processo do Discord (`Discord`, `DiscordPTB`, `DiscordCanary`, `Vesktop`, etc.) é filtrado da lista `--list`.
2. **🛡️ Tudo menos Discord (`--exclude-discord`)**:
   - Encontra o PID raiz da árvore do Discord via `CreateToolhelp32Snapshot` e usa `PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE`.
   - Útil ao alternar entre vários aplicativos mantendo o Discord 100% mudo na live.
3. **🔇 Sem áudio**: transmite somente vídeo.

## Troca ao Vivo e Zero Eco
- O `AudioWorkletNode` conecta **somente** ao `MediaStreamAudioDestinationNode` (nunca ao `audioCtx.destination`), eliminando qualquer eco local para o streamer.
- Mudar o seletor `#select-audio-source` durante a live envia `{ type: 'switch', mode, pid }` no `/ws-audio` e troca o áudio em tempo real sem derrubar o vídeo.

## Segurança e Ponte para Link Online
- `/api/audio/*` e `/ws-audio` aceitam **apenas conexões loopback (`127.0.0.1` / `::1`)** sem cabeçalhos de proxy (`x-forwarded-for`, `cf-connecting-ip`).
- Quando o streamer abre o link online do Render, o `app.js` tenta detectar automaticamente o servidor local em `http://127.0.0.1:3000` (com headers CORS + `Access-Control-Allow-Private-Network: true`), liberando o áudio isolado mesmo pela URL na nuvem.
