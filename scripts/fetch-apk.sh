#!/usr/bin/env bash
# 下载小鹏 App 最新 APK 到 work/apk/。
# a.xiaopeng.com/dl/gw 是短链，跳转后的 OSS 地址带时效签名，所以每次都走短链。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT/work/apk"
APK="$OUT_DIR/XP_MobileAPP_Android_gw.apk"
PART="$APK.part"
mkdir -p "$OUT_DIR"

# 中断或失败时清掉半成品，下一次运行会重新下载，而不是把残缺文件当成「已存在」。
trap 'rm -f "$PART"' EXIT

if [ -f "$APK" ]; then
  echo "==> APK 已存在：$APK"
  ls -lh "$APK"
  exit 0
fi

# 先下到临时文件，curl 成功后再改名：直接写到 $APK 的话，下载中断留下的残缺文件
# 会让之后每次运行都输出「APK 已存在」。
echo "==> 下载 $APK"
curl -fL --retry 3 --proto '=https' -o "$PART" "https://a.xiaopeng.com/dl/gw"
mv "$PART" "$APK"
ls -lh "$APK"
