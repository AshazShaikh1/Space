@echo off
title Space Launcher
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1" -Run
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo Space exited with an error. Press any key to close.
    pause >nul
)
