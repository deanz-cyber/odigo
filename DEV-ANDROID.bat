@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0DEV-ANDROID.ps1" Start %*
exit /b %errorlevel%
