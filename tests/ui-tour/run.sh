#!/usr/bin/env bash
# Installs the APK on the running emulator and runs the tour. Usage: run.sh app.apk
set -uo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tour-out
pip install -q uiautomator2==3.*
(cd relay-server && npm ci --omit=dev --silent)
RELAY_DATA_DIR="$(mktemp -d)" node tests/ui-tour/local_relay.js > tour-out/relay.txt 2>&1 &
RELAY=$!
adb install -r -g "$1" || exit 1
adb shell settings put global hide_error_dialogs 0
adb shell settings put secure show_ime_with_hard_keyboard 1
adb logcat -c
adb logcat -v time > tour-out/logcat.txt &
LOG=$!
python3 tests/ui-tour/tour.py tour-out
STATUS=$?
kill $LOG $RELAY
grep -E 'FATAL EXCEPTION|ReactNativeJS.*(Error|error)|ANR in' tour-out/logcat.txt | head -40
exit $STATUS
