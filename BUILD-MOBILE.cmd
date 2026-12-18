@echo off
setlocal
cd /d "%~dp0project\mobile"
call npm ci --no-audit --no-fund
if errorlevel 1 exit /b %ERRORLEVEL%
call npm run build
exit /b %ERRORLEVEL%
