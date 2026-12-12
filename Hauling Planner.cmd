@echo off
setlocal
cd /d "%~dp0"
rem The release zip brings its own Node.js in runtime\; otherwise the installed one is used.
set "NODE=%~dp0runtime\node.exe"
if not exist "%NODE%" (
  set "NODE=node.exe"
  where node.exe >nul 2>nul
  if errorlevel 1 (
    echo Node.js 22 or newer is required. Install it from https://nodejs.org/
    pause
    exit /b 1
  )
)
rem The hauling planner in its own window. It runs in the background and ends when the window is closed.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "Start-Process '%NODE%' -ArgumentList '\"%~dp0tools\hauling\app.mjs\"' -WorkingDirectory '%~dp0.' -WindowStyle Hidden"
