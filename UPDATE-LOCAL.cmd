@echo off
setlocal
if "%~1"=="" (
    echo Drop the old unpacked Odigo folder onto this script.
    if not defined ODIGO_NO_PAUSE pause
    exit /b 1
)
set "RADAR_DB_PATH=%~1\odigo-mobile-local.sqlite"
call "%~dp0INSTALL-MOBILE.cmd" "%~1\project"
exit /b %ERRORLEVEL%
