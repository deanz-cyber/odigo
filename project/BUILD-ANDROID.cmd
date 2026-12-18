@echo off
setlocal
cd /d "%~dp0mobile"
set "ODIGO_ANDROID_EMBEDDED=1"
if not exist "%JAVA_HOME%\bin\javac.exe" (
    echo Set JAVA_HOME to an installed JDK 21 directory.
    goto failed
)
if not defined ANDROID_HOME set "ANDROID_HOME=%ANDROID_SDK_ROOT%"
if not defined ANDROID_HOME set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
call npm ci --include=dev --no-fund --no-audit
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
call npm run android:sync
if errorlevel 1 goto failed
cd android
call gradlew.bat :app:assembleDebug
if errorlevel 1 goto failed
if not exist "app\build\outputs\apk\debug\app-debug.apk" goto failed
echo APK: %CD%\app\build\outputs\apk\debug\app-debug.apk
pause
exit /b 0
:failed
echo Android build failed. See the error above.
pause
exit /b 1
