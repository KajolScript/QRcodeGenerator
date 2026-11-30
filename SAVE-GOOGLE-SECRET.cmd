@echo off
cd /d "%~dp0"
node scripts\save-secret-from-clipboard.js
echo.
pause
