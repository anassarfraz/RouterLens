@echo off
setlocal
title RouterLens — Local Network Dashboard
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js was not found. Please install Node.js LTS from https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if "%PORT%"=="" set PORT=8787
echo.
echo Starting RouterLens at http://127.0.0.1:%PORT%
echo Keep this window open while using the dashboard. Press Ctrl+C to stop.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:%PORT%"
node server.mjs
echo.
pause
