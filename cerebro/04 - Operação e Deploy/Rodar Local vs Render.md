---
tags: [operacao, deploy, render, cloudflare, local]
updated: 2026-11-30
---

# 🚀 Rodar Local vs Render

Voltar para [[00 - Índice (MOC)]]

## Modo 1 — Local com Túnel Automático (Recomendado para Streamar)
1. Dê dois cliques em `Abrir Streamdisc.bat` (executa `node server.js --open`).
2. O navegador abre em `http://localhost:3000/sala/11jorge`.
3. Em ~3 segundos o Cloudflare Tunnel gera um link público `https://....trycloudflare.com/sala/11jorge` (salvo em `LINK_DA_SALA.txt` e no botão **🔗 Convidar**).
4. O painel **ÁUDIO DA LIVE (SEM DISCORD)** ativa automaticamente com captura WASAPI nativa.

## Modo 2 — Nuvem 24h no Render
- URL de produção: `https://streamdisc-11jorge.onrender.com`
- Repositório conectado: `https://github.com/RROliSil/streamdisc.git`
- Deploy automático a cada `git push` na branch principal (configurado via `render.yaml`).
- **Como usar o áudio isolado (sem Discord) mesmo no link do Render**:
  - Basta deixar o servidor local do Streamdisc rodando em segundo plano no Windows (`localhost:3000`).
  - O frontend no Render detecta automaticamente `http://127.0.0.1:3000/api/audio/capabilities` e usa o capturador local para isolar o áudio do jogo!

## Variáveis de Ambiente
| Variável | Descrição |
| :--- | :--- |
| `PORT` | Porta HTTP/WS (padrão `3000`) |
| `RENDER_EXTERNAL_URL` | URL pública injetada pelo Render |
| `DISABLE_TUNNEL=1` | Desativa o Cloudflare Tunnel automático |
