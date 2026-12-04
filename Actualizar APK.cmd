@echo off
setlocal
title Cuanto - APK
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   No encuentro Node.js en el PATH.
  echo   Instalalo desde https://nodejs.org  ^(18 o superior^).
  echo.
  pause
  exit /b 1
)

rem Sube la version, regenera la app, compila el APK firmado y lo instala
rem si hay un telefono conectado por USB con depuracion activada.
echo.
node tools\apk.mjs --install %*
set CODE=%errorlevel%

echo.
if not "%CODE%"=="0" (
  echo   Algo fallo. El mensaje esta arriba.
) else (
  echo   Listo. El APK quedo en la carpeta dist\.
)
echo.
pause
