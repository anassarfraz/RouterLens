@echo off
setlocal
title RouterLens — Demo Mode (Sample Data)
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
echo Starting RouterLens in DEMO MODE at http://127.0.0.1:%PORT%
echo Uses simulated sample data — no modem login required. Press Ctrl+C to stop.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:%PORT%"
node server.mjs --demo
echo.
pause
