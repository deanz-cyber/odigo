@echo off
setlocal
cd /d "%~dp0"
call npm ci --include=dev --ignore-scripts --no-fund --no-audit
if errorlevel 1 goto failed
node node_modules\electron\install.js
if errorlevel 1 goto failed
node package-desktop.mjs
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo Desktop build failed. See the error above.
pause
exit /b 1
