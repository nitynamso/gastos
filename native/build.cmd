@echo off
rem Doble clic o ejecutar desde cmd. Evita el bloqueo de ExecutionPolicy.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1" %*
