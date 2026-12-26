@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0DEV-ANDROID.ps1" Pair %*
exit /b %errorlevel%
