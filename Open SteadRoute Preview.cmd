@echo off
cd /d "%~dp0"
node scripts\workspace-preview.js
if errorlevel 1 pause
