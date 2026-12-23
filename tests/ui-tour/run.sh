#!/usr/bin/env bash
# Installs the APK on the running emulator and runs the tour. Usage: run.sh app.apk
set -uo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tour-out
pip install -q uiautomator2==3.*
adb install -r -g "$1" || exit 1
adb shell settings put global hide_error_dialogs 0
adb logcat -c
adb logcat -v time > tour-out/logcat.txt &
LOG=$!
python3 tests/ui-tour/tour.py tour-out
STATUS=$?
kill $LOG
grep -E 'FATAL EXCEPTION|ReactNativeJS.*(Error|error)|ANR in' tour-out/logcat.txt | head -40
exit $STATUS
