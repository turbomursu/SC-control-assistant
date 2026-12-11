@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is required. Install it from https://nodejs.org/
  pause
  exit /b 1
)
rem The hauling planner in its own window. It runs in the background and ends when the window is closed.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Start-Process node.exe -ArgumentList '\"%~dp0tools\hauling\app.mjs\"' -WorkingDirectory '%~dp0.' -WindowStyle Hidden"
