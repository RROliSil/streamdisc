@echo off
title Streamdisc - Servidor Automatico
cd /d "%~dp0"
echo Iniciando Streamdisc com link HTTPS automatico para os amigos...
node server.js --open
pause
