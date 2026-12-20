@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0project" || exit /b 1
set "result=1"
set "ODIGO_ANDROID_EMBEDDED="
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
echo === Odigo Desktop - Windows x64 - local build ===
where node.exe >nul 2>&1 || goto prerequisites
where npm.cmd >nul 2>&1 || goto prerequisites
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>22 || (a===22 && b>=13) ? 0 : 1)" || goto prerequisites
if not exist "mobile\package-lock.json" goto failed
if not exist "package-lock.json" goto failed
echo [1/3] Building web assets...
cd mobile || goto failed
call npm.cmd ci --no-fund --no-audit --include=dev
if errorlevel 1 goto failed
call npm.cmd run build
if errorlevel 1 goto failed
cd .. || goto failed
echo [2/3] Installing desktop dependencies...
call npm.cmd ci --no-fund --no-audit --include=dev
if errorlevel 1 goto failed
echo [3/3] Creating local installer without publishing...
call npm.cmd run dist
if errorlevel 1 goto failed
node -e "const p=require('node:path').resolve('release','Odigo Desktop Setup '+require('./package.json').version+'.exe'); if(!require('node:fs').statSync(p).size)process.exit(1); console.log('Installer: '+p)"
if errorlevel 1 goto failed
set "result=0"
goto done
:prerequisites
echo Node.js 22.13 or newer and npm are required.
goto done
:failed
echo Build failed. Check the first error above.
:done
popd
if /i not "%~1"=="--ci" pause
exit /b %result%
