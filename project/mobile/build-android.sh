#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
: "${ANDROID_HOME:=${ANDROID_SDK_ROOT:-}}"
if [[ -z "$ANDROID_HOME" && -n "${LOCALAPPDATA:-}" ]]; then
    ANDROID_HOME="$(cygpath -m "$LOCALAPPDATA")/Android/Sdk"
fi
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK folder. JDK 21 and Android SDK Platform 35 and Build-Tools 34.0.0 are required.}"
export ANDROID_HOME
export ODIGO_ANDROID_EMBEDDED=1
bash ./build.sh
npm run android:sync
cd android
if [[ "${OS:-}" == Windows_NT ]]; then
    ./gradlew.bat :app:assembleDebug
else
    bash ./gradlew :app:assembleDebug
fi
