#!/usr/bin/env bash
# 反编译 APK：apktool 出可回编译工程，jadx 出 Java 源码。
# 需先执行 pixi run fetch-tools 和 pixi run fetch-apk。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APK="$ROOT/work/apk/XP_MobileAPP_Android_gw.apk"
OUT="$ROOT/work/apk/decode"
SRC="$ROOT/work/apk/jadx_out"
# 记录上一次成功反编译所用 APK 的哈希：APK 更新后会重新反编译。
STAMP="$ROOT/work/apk/.decompiled.sha256"

[[ -f "$APK" ]] || { echo "缺少 $APK，先跑 pixi run fetch-apk" >&2; exit 1; }
[[ -f "$ROOT/.tools/apktool.jar" ]] || { echo "缺少 apktool，先跑 pixi run fetch-tools" >&2; exit 1; }
[[ -x "$ROOT/.tools/jadx/bin/jadx" ]] || { echo "缺少 jadx，先跑 pixi run fetch-tools" >&2; exit 1; }

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else sha256sum "$1" | awk '{print $1}'; fi
}

APK_HASH="$(sha256_of "$APK")"

# 输出先写到临时目录，成功后再改名。直接写 $OUT 的话，工具中途失败会留下不完整的目录，
# 下次运行却因为「目录存在」直接跳过并打印路径，看起来像成功了。
# 失败时清掉临时目录与旧的完成标记。
cleanup() { rm -rf "$OUT.part" "$SRC.part"; }
trap cleanup EXIT

if [[ ! -d "$OUT" ]] || [[ ! -f "$STAMP" ]] || [[ "$(cat "$STAMP")" != "$APK_HASH" ]]; then
  echo "== apktool =="
  rm -rf "$OUT.part"
  java -jar "$ROOT/.tools/apktool.jar" d -f -o "$OUT.part" "$APK"
  rm -rf "$OUT"
  mv "$OUT.part" "$OUT"
fi

if [[ ! -d "$SRC" ]] || [[ ! -f "$STAMP" ]] || [[ "$(cat "$STAMP")" != "$APK_HASH" ]]; then
  echo "== jadx =="
  rm -rf "$SRC.part"
  "$ROOT/.tools/jadx/bin/jadx" -d "$SRC.part" --no-res "$APK"
  rm -rf "$SRC"
  mv "$SRC.part" "$SRC"
fi

echo "$APK_HASH" > "$STAMP"
echo "apktool: $OUT"
echo "jadx:    $SRC"
