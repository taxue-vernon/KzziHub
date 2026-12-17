@echo off
chcp 65001 >nul
title KZZI M HUB Web Server
cd /d "%~dp0"

echo ============================================================
echo   Starting KZZI M HUB Web Configurator (http://localhost:8765)
echo ============================================================

where python >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    python server.py %*
    goto :end
)

where py >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    py -3 server.py %*
    goto :end
)

echo [ERROR] Python 3 was not found in PATH.
echo Please install Python 3 from https://www.python.org/ or Microsoft Store.
pause

:end
