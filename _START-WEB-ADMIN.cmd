@echo off
setlocal
title Boses Bantay Web Admin (local)
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install it from https://nodejs.org, then run this again.
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo First run: installing the Web Admin's parts. This takes a few minutes...
  call npm install
  if errorlevel 1 (
    echo Install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)
rem Shared settings file: BOSES_BANTAY_ENV_FILE, else the .env in the parent folder.
if defined BOSES_BANTAY_ENV_FILE (
  if not exist "%BOSES_BANTAY_ENV_FILE%" echo WARNING: BOSES_BANTAY_ENV_FILE points to a missing file: %BOSES_BANTAY_ENV_FILE%
) else if not exist "%~dp0..\.env" (
  echo WARNING: settings file not found: %~dp0..\.env
  echo The Web Admin may not be able to sign in until it exists.
)
echo Starting Web Admin at http://localhost:5173 ...
echo Keep this window open while you use it. Close it to stop.
call npm run dev -- --port 5173 --strictPort --open
echo.
echo The Web Admin stopped. If port 5173 was busy, close the other Web Admin window and try again.
pause
