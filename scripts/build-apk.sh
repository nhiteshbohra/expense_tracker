#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -d "$HOME/Android/jdk-21" ]]; then
  export JAVA_HOME="$HOME/Android/jdk-21"
  export PATH="$JAVA_HOME/bin:$PATH"
fi

echo "1. Syncing web assets from public/ into Capacitor android/..."
npx cap sync android

if [[ -z "${ANDROID_HOME:-}" && -z "${ANDROID_SDK_ROOT:-}" ]]; then
  if [[ -d "$HOME/Android/Sdk" ]]; then
    export ANDROID_HOME="$HOME/Android/Sdk"
  else
    echo ""
    echo "❌ ANDROID_HOME is not set and ~/Android/Sdk was not found."
    echo "To compile the APK on this machine, install Android SDK Command-Line Tools:"
    echo "  1. Download commandlinetools-linux from https://developer.android.com/studio#command-tools"
    echo "  2. Extract to ~/Android/Sdk/cmdline-tools/latest"
    echo "  3. Run: yes | ~/Android/Sdk/cmdline-tools/latest/bin/sdkmanager --licenses"
    echo "  4. Run: ~/Android/Sdk/cmdline-tools/latest/bin/sdkmanager \"platform-tools\" \"platforms;android-35\" \"build-tools;35.0.0\""
    echo "  5. Re-run: npm run build:apk"
    exit 1
  fi
fi

if [[ -z "${ANDROID_KEYSTORE_PATH:-}" && -f "$HOME/.android/rupeetrack-keystore.env" ]]; then
  # Load persistent local release keystore configuration
  # shellcheck disable=SC1090
  source "$HOME/.android/rupeetrack-keystore.env"
fi

if [[ -n "${ANDROID_KEYSTORE_PATH:-}" && -f "${ANDROID_KEYSTORE_PATH}" ]]; then
  echo "2. Building Release-signed APK via Gradle..."
  cd android
  ./gradlew assembleRelease --no-daemon
  APK_PATH="app/build/outputs/apk/release/app-release.apk"
else
  echo "2. Warning: ANDROID_KEYSTORE_PATH not set — building Debug APK via Gradle..."
  cd android
  ./gradlew assembleDebug --no-daemon
  APK_PATH="app/build/outputs/apk/debug/app-debug.apk"
fi

DEST_PATH="../RupeeTrack.apk"
if [[ -f "$APK_PATH" ]]; then
  cp -f "$APK_PATH" "$DEST_PATH"
  echo "✅ APK built successfully: $(cd .. && pwd)/RupeeTrack.apk"
  APKSIGNER="$(ls -1d "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -n 1 || true)"
  if [[ -n "$APKSIGNER" && -x "$APKSIGNER" ]]; then
    "$APKSIGNER" verify --print-certs "$DEST_PATH" | head -n 4 || true
  fi
else
  echo "❌ APK build failed."
  exit 1
fi
