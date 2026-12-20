@echo off
setlocal
pushd "%~dp0" || exit /b 1
node release-clients.mjs desktop "%~1"
set "rc=%errorlevel%"
popd
if /i not "%~1"=="--ci" if /i not "%~1"=="--dry-run" pause
exit /b %rc%
