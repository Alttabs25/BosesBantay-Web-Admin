@echo off
title Boses Bantay Web Admin (local)
cd /d "%~dp0"
echo Starting Web Admin at http://localhost:5173 ...
echo Keep this window open while you use it. Close it to stop.
call npm run dev -- --port 5173 --open
pause
