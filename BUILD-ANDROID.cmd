@echo off
setlocal
cd /d "%~dp0project\mobile"
set "JAVA_VERSION="
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\javac.exe" for /f "tokens=2" %%V in ('"%JAVA_HOME%\bin\javac.exe" -version 2^>^&1') do set "JAVA_VERSION=%%V"
if not "%JAVA_VERSION:~0,2%"=="21" (
    set "JAVA_HOME="
    for /d %%D in ("%LOCALAPPDATA%\Programs\Eclipse Adoptium\jdk-21*") do if exist "%%~fD\bin\javac.exe" set "JAVA_HOME=%%~fD"
)
if not defined JAVA_HOME (
    echo JDK 21 is required. Install it or set JAVA_HOME to an installed JDK 21 directory.
    exit /b 1
)
for /f "tokens=2" %%V in ('"%JAVA_HOME%\bin\javac.exe" -version 2^>^&1') do set "JAVA_VERSION=%%V"
if not "%JAVA_VERSION:~0,2%"=="21" (
    echo JDK 21 is required. JAVA_HOME currently uses version %JAVA_VERSION%.
    exit /b 1
)
set "PATH=%JAVA_HOME%\bin;%PATH%"
if not defined ANDROID_HOME if defined ANDROID_SDK_ROOT set "ANDROID_HOME=%ANDROID_SDK_ROOT%"
if not defined ANDROID_HOME set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
if not exist "%ANDROID_HOME%\platforms\android-35\android.jar" (
    echo Android SDK 35 is required under "%ANDROID_HOME%".
    exit /b 1
)
set "ODIGO_ANDROID_EMBEDDED=1"
call "%~dp0BUILD-MOBILE.cmd"
if errorlevel 1 exit /b %ERRORLEVEL%
call npm run android:sync
if errorlevel 1 exit /b %ERRORLEVEL%
cd android
call gradlew.bat :app:assembleDebug
if errorlevel 1 exit /b %ERRORLEVEL%
if not exist "app\build\outputs\apk\debug\app-debug.apk" (
    echo Android build succeeded but the debug APK was not found.
    exit /b 1
)
echo Android APK created with bundled web assets:
echo %CD%\app\build\outputs\apk\debug\app-debug.apk
exit /b 0
