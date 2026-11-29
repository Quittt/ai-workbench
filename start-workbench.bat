@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting AI Workbench Daemon on http://127.0.0.1:4318 ...
start "" /B node dist\daemon.mjs
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:4318"
