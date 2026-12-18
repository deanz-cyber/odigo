@echo off
setlocal
cd /d "%~dp0project"
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
if not defined ODIGO_NO_PAUSE pause
exit /b %EXIT_CODE%
