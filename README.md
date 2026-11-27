# Streamdisc 🖥️🔴

Plataforma web leve para **transmitir tela/jogos (até 1440p 60fps + áudio do sistema) e câmera** em grupo direto pelo navegador via **WebRTC P2P** — sem que nenhum amigo precise instalar nada no PC e **sem precisar digitar comandos no terminal**.

## Como abrir no dia a dia (Zero Terminal)

Basta dar **2 cliques** no arquivo **`Abrir Streamdisc.bat`** na pasta do projeto:
1. O seu navegador abre sozinho na sala (`http://localhost:3000/sala/11jorge`).
2. O próprio aplicativo cria **automaticamente** um link público seguro **`https://....trycloudflare.com/sala/11jorge`** em ~3 segundos.
3. Clique no botão **🔗 Convidar** (ou **📋 Copiar**) dentro da tela do Streamdisc e cole direto no Discord!

*(O link atual também fica salvo automaticamente no arquivo `LINK_DA_SALA.txt`.)*

---

## Opcional: Deixar 24h na nuvem (Link fixo sem depender do seu PC ligado)

Se quiser que a sala fique no ar 24 horas por dia mesmo com o seu PC desligado:
1. Suba esta pasta para o GitHub.
2. No [Render.com](https://render.com), clique em **New -> Blueprint** (ele lerá automaticamente o `render.yaml`) ou **New -> Web Service** (`npm install` / `npm start`).
