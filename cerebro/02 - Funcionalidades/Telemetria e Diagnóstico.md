---
tags: [funcionalidades, telemetria, diagnostico]
updated: 2026-11-30
---

# 📊 Telemetria e Diagnóstico

Voltar para [[00 - Índice (MOC)]]

## Diagnóstico ao Vivo na Sidebar
- Os viewers reportam periodicamente (`type: 'telemetry'`) suas métricas reais de recepção:
  - **FPS recebido** (com alerta visual amarelo `< 50 FPS` e vermelho `< 30 FPS`)
  - **Taxa em Mbps**
  - **Resolução** e **Modo** (P2P ou Relay)
- O servidor redistribui via `viewer-diagnostics` para a sala e exibe na seção **DIAGNÓSTICO DA LIVE**.

## Log Persistente e API
- Cada evento é gravado em `telemetry.log` (ignorado no Git) e mantido em memória (últimas 150 entradas).
- Endpoint `GET /api/telemetry` retorna as últimas 40 entradas em JSON para depuração rápida de quedas de FPS ou gargalos de encoder.
- Anti-hibernação no Render Free: clientes conectados fazem ping em `/api/health` a cada 8 minutos para evitar que o servidor durma no meio de uma partida.
