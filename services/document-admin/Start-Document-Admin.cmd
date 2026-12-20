@echo off
setlocal
title Boses Bantay Document Service
rem Finds the chatbot folder next to the Web Admin (Boses_Bantay_App), then older layouts.
rem Override with BOSES_RAG_ROOT. The AI server (Ollama) is auto-detected: the Services App's
rem one (port 11435) or the general one (11434), whichever has both models.
if not defined BOSES_RAG_ROOT (
  for %%R in ("%~dp0..\..\..\Boses_Bantay_App\services\chatbot\rag-bot" "%USERPROFILE%\Downloads\BOSES_BANTAY\Boses_Bantay_App\services\chatbot\rag-bot" "%USERPROFILE%\Downloads\BOSES BANTAY\boses-bantay-mobile\services\chatbot\rag-bot") do (
    if not defined BOSES_RAG_ROOT if exist "%%~fR\upload_documents.py" set "BOSES_RAG_ROOT=%%~fR"
  )
)
if not defined BOSES_RAG_ROOT (
  echo Cannot find the chatbot folder ^(Boses_Bantay_App\services\chatbot\rag-bot^).
  echo Keep Boses_Bantay_App next to BosesBantay-Web-Admin, or set BOSES_RAG_ROOT to its path.
  pause
  exit /b 1
)
if not exist "%BOSES_RAG_ROOT%\.venv\Scripts\python.exe" (
  echo The chatbot Python environment is missing:
  echo   %BOSES_RAG_ROOT%\.venv\Scripts\python.exe
  echo Run the Services App setup first, then try again.
  pause
  exit /b 1
)
echo Starting the document service. Keep this window open; close it to stop.
"%BOSES_RAG_ROOT%\.venv\Scripts\python.exe" "%~dp0server.py" --rag-root "%BOSES_RAG_ROOT%" %*
if errorlevel 1 (
  echo.
  echo The document service stopped because of the message above.
)
pause
