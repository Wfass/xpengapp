#!/usr/bin/env bash
# Keep the observation script attached to every process of the official XPeng app
# (main, :BLE, :core, ...). Processes come and go, so this re-attaches as they appear.
# Each process logs to its own file under the output directory.
# Usage: p7_ble_watch.sh [android_serial]
OUTDIR="${XP_HOOK_LOGDIR:-./hooks}"  # frida 消息日志输出目录
SCRIPT="$(dirname "$0")/p7_ble_observe.js"
LOCK=/tmp/p7hook
export ANDROID_SERIAL=${1:-}
mkdir -p "$OUTDIR" "$LOCK"
: > "$OUTDIR/session.log"
echo "=== watcher start $(date '+%H:%M:%S')" >> "$OUTDIR/session.log"

while true; do
  # Only the Bluetooth process is safe to instrument: attaching to the app's main or
  # core processes makes the app terminate itself. Two :BLE processes exist (parent and
  # helper); the lower pid is the one that loads libbledata.so.
  BLE=$(frida-ps -U 2>/dev/null | grep 'mycarinfo:BLE' | awk '{print $1}' | sort -n | head -1)
  for PID in $BLE; do
    [ -e "$LOCK/$PID" ] && continue
    touch "$LOCK/$PID"
    echo "=== attach $(date '+%H:%M:%S') pid $PID" >> "$OUTDIR/session.log"
    (
      tail -f /dev/null | frida -U -p "$PID" -l "$SCRIPT" 2>&1 \
        | grep --line-buffered -E "message|rror|Failed" > "$OUTDIR/pid_$PID.log"
      rm -f "$LOCK/$PID"
      echo "=== detached $(date '+%H:%M:%S') pid $PID" >> "$OUTDIR/session.log"
    ) >/dev/null 2>&1 &
  done
  sleep 1
done
