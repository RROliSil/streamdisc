---
tags: [adr, arquitetura, audio, wasapi, windows]
status: aceito
date: 2026-11-30
---

# ADR-002 — Captura Nativa WASAPI Process Loopback

Voltar para [[00 - Índice (MOC)]] | Ver [[Áudio Isolado (Sem Discord)]]

## Contexto
O `navigator.mediaDevices.getDisplayMedia()` no Chromium/Windows só captura áudio de **aba** ou **áudio inteiro do sistema** (ao compartilhar Tela Inteira). Para jogos em Tela Cheia, compartilhar o áudio do sistema faz com que **as vozes da call do Discord vazem na transmissão com eco**.

## Decisão
Implementar um utilitário nativo Windows (`audio-capture/StreamdiscAudioCapture.cs`) usando a API oficial **WASAPI Process Loopback (`VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK`)**:
- Compilado automaticamente via `csc.exe` embutido do Windows (zero dependências npm ou instaladores externos).
- O navegador passa `audio: false` no `getDisplayMedia` e recebe o áudio isolado via `/ws-audio` -> `AudioWorklet` -> `MediaStreamAudioDestinationNode`.
- Suporta captura exclusiva de um processo/jogo (`INCLUDE_TARGET_PROCESS_TREE`) e exclusão da árvore raiz do Discord (`EXCLUDE_TARGET_PROCESS_TREE`).

## Consequências
- **Positivas**: Isolamento 100% confiável mesmo em jogos em Tela Cheia exclusiva; zero eco para o streamer; troca de janela de áudio ao vivo sem reiniciar o vídeo; zero dependências extras para instalar.
- **Trade-offs**: Recurso exclusivo para streamer rodando em Windows 10 (21H2+) / Windows 11 com `server.js` local ativo (viewers continuam 100% no navegador em qualquer sistema operacional).
