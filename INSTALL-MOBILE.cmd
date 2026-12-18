@echo off
setlocal
node "%~dp0mjs\install-mobile.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"
if not defined ODIGO_NO_PAUSE pause
exit /b %EXIT_CODE%
