@echo off
setlocal
title Cuanto
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   No encuentro Node.js en el PATH.
  echo   Instalalo desde https://nodejs.org  ^(18 o superior^) y volve a intentar.
  echo.
  pause
  exit /b 1
)

echo.
echo   Levantando Cuanto...
echo.

rem Abre el navegador un par de segundos despues, cuando el server ya escucha.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:5173/'"

node server.mjs
set CODE=%errorlevel%

rem Si el server murio por un error, deja la ventana abierta para poder leerlo.
if not "%CODE%"=="0" pause
