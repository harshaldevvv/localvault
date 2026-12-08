@echo off
rem LocalVault installer (source version). Needs Node.js 22 or newer.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org or run:  winget install OpenJS.NodeJS.LTS
  echo Or use LocalVault-Setup.exe from the Releases page, which needs nothing else.
  pause
  exit /b 1
)
node install.js %*
pause
