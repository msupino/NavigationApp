#!/usr/bin/env bash
# Installs the release-built phone app on the running emulator, opens it the way a pilot (or a Play
# reviewer) does, and fails if it crashes or quits. Writes logcat, the crash buffer and a
# screenshot to the output folder for the workflow to keep.
# Usage: android-launch-check.sh <apk> <out-dir>
set -u
APK="$1"; OUT="$2"; PKG=org.supino.navaid
mkdir -p "$OUT"
adb install -r -g "$APK" || { echo "::error::install failed"; exit 1; }
adb logcat -c; adb logcat -b crash -c
fail=""
check() {   # $1: what was just done
  local pid
  pid=$(adb shell pidof "$PKG" | tr -d '\r')
  if [ -z "$pid" ]; then fail="$fail; not running after $1"; fi
}
adb shell am start -W -n "$PKG/.MainActivity"
sleep 40; check "launch"
adb exec-out screencap -p > "$OUT/launch.png"
# Away and back (pause/resume), then a cold start: each runs plugin code a first launch does not.
adb shell input keyevent KEYCODE_HOME; sleep 5
adb shell am start -W -n "$PKG/.MainActivity"; sleep 15; check "resume"
adb shell am force-stop "$PKG"; sleep 2
adb shell am start -W -n "$PKG/.MainActivity"; sleep 30; check "cold start"
adb exec-out screencap -p > "$OUT/cold-start.png"
# Google Play services restarts under the app (it updates itself, on a phone in flight too). Android
# kills every app that holds one of its providers at that moment: NavAid was one, by the emoji font
# helper, in one of these runs in four. Stopped here right after a start, when it is asked for fonts.
for n in 1 2 3; do
  adb shell am force-stop "$PKG"; sleep 2
  adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
  adb shell am force-stop com.google.android.gms; sleep 6; check "Play services restarted ($n)"
done
adb logcat -d > "$OUT/logcat.txt"
adb logcat -b crash -d > "$OUT/crash.txt"
if grep -qE "Process: $PKG|>>> $PKG <<<|pid: .*name: .*$PKG|$PKG.*FATAL" "$OUT/crash.txt"; then
  fail="$fail; crash in the crash buffer"
fi
if [ -n "$fail" ]; then
  echo "::error::NavAid release build crashed or quit${fail}"
  echo "----- crash buffer -----"; head -120 "$OUT/crash.txt"
  echo "----- AndroidRuntime / JNI / fatal -----"
  grep -E "AndroidRuntime|JNI DETECTED|Fatal signal|Abort message|NoClassDefFound|NoSuchMethod|ClassNotFound" "$OUT/logcat.txt" | head -60
  exit 1
fi
echo "NavAid release build: launch, resume and cold start without a crash"
