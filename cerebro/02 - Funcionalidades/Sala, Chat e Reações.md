---
tags: [funcionalidades, ui, chat, reacoes]
updated: 2026-11-30
---

# 💬 Sala, Chat e Reações

Voltar para [[00 - Índice (MOC)]]

## Salas Dinâmicas
- Qualquer URL `/sala/<nome>` ou `?room=<nome>` cria ou entra automaticamente na sala (`sanitizeRoomId`).
- A tela de entrada consulta `/api/rooms` a cada 5s para listar salas ativas com contagem de participantes e indicador de live (`🔴`).
- **Auto-assistir**: ligado por padrão (`#chk-autowatch`), conecta automaticamente quando alguém inicia uma transmissão; permite pausar individualmente sem sair da sala.

## Palco e Controles do Player
- Cada stream aparece em um tile com:
  - Controle de volume individual + mute
  - **⚡ Direto** (alternar para Relay WebSocket)
  - **🔄 Reconectar** (forçar nova negociação WebRTC)
  - **🔍 Destacar** (spotlight no palco)
  - **🪟 PiP** (Picture-in-Picture flutuante)
  - **⛶ Tela Cheia**

## Chat e Reações Flutuantes
- Chat lateral colapsável com contador de mensagens não lidas (`#chat-unread`).
- Barra de reações flutuantes na tela: `🔥`, `😂`, `💀`, `🎮`, `👏`, `❤️`, `👀` e emote customizado `custom:emote1` (`public/emotes/custom-emote.png`).

## Preview Rich no Discord (Open Graph)
- `sendIndexWithMeta()` em `server.js` injeta dinamicamente `og:url` e `og:image` (`/og-image.jpg`) com a origem real da requisição para que o link colado no Discord gere card com thumbnail.
