@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo OpenStudds needs Node.js 20 or newer. Install it from https://nodejs.org, then open this file again.
  pause
  exit /b 1
)
node server.js
pause
