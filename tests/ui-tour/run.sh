#!/usr/bin/env bash
# Installs the APK on the running emulator and runs the tour. Usage: run.sh app.apk
set -uo pipefail
cd "$(dirname "$0")/../.."
mkdir -p tour-out
pip install -q uiautomator2==3.* opencv-python-headless
(cd relay-server && npm ci --omit=dev --silent)
RELAY_DATA_DIR="$(mktemp -d)" node tests/ui-tour/local_relay.js > tour-out/relay.txt 2>&1 &
RELAY=$!
adb -s emulator-5554 install -r -g "$1" || exit 1
adb -s emulator-5554 shell settings put global hide_error_dialogs 0
adb -s emulator-5554 shell settings put secure show_ime_with_hard_keyboard 1
adb -s emulator-5554 logcat -c
adb -s emulator-5554 logcat -v time > tour-out/logcat.txt &
LOG=$!
python3 tests/ui-tour/tour.py tour-out
STATUS=$?

# A second phone, started only now so the walk above has the machine to itself.
"$ANDROID_HOME/emulator/emulator" -avd test -read-only -port 5556 -no-window -gpu swiftshader_indirect \
  -no-snapshot -noaudio -no-boot-anim -memory 3072 > tour-out/second-emulator.txt 2>&1 &
SECOND=$!
timeout 300 adb -s emulator-5556 wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done' \
  && timeout 600 python3 tests/ui-tour/two_phones.py tour-out "$1"
kill $SECOND
kill $LOG $RELAY
grep -E 'FATAL EXCEPTION|ReactNativeJS.*(Error|error)|ANR in' tour-out/logcat.txt | head -40
exit $STATUS
