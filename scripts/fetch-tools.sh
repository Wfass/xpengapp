#!/usr/bin/env bash
# 把逆向工具下载到仓库内 .tools/，并固定版本。
# 走 pixi 环境里的 curl / unzip / java，不依赖系统目录。
#
# 下载的文件必须校验 SHA-256：这些工具会被解压并直接执行，不校验就等于信任下载链路。
# 哈希通过环境变量给出（版本号与哈希要一起改）：
#   JADX_SHA256      jadx-${JADX_VERSION}.zip 的 sha256
#   APKTOOL_SHA256   apktool_${APKTOOL_VERSION}.jar 的 sha256
set -euo pipefail

JADX_VERSION="${JADX_VERSION:-1.5.6}"
APKTOOL_VERSION="${APKTOOL_VERSION:-3.0.3}"
JADX_SHA256="${JADX_SHA256:-}"
APKTOOL_SHA256="${APKTOOL_SHA256:-}"
JADX_URL="https://github.com/skylot/jadx/releases/download/v${JADX_VERSION}/jadx-${JADX_VERSION}.zip"
APKTOOL_URL="https://github.com/iBotPeaches/Apktool/releases/download/v${APKTOOL_VERSION}/apktool_${APKTOOL_VERSION}.jar"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS="$ROOT/.tools"
mkdir -p "$TOOLS"

trap 'rm -f "$TOOLS/jadx.zip.part" "$TOOLS/apktool.jar.part"' EXIT

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else sha256sum "$1" | awk '{print $1}'; fi
}

# verify <文件> <预期哈希> <工具名> <下载地址>
verify() {
  local file="$1" expected="$2" name="$3" url="$4" actual
  if [ -z "$expected" ]; then
    echo "缺少 ${name} 的 SHA-256：请从可信来源取得 $url 的哈希，" >&2
    echo "并以环境变量传入后再运行（首次可先执行 VERIFY_PRINT_HASH=1 $0 查看下载内容的哈希并人工核对）。" >&2
    rm -f "$file"
    exit 1
  fi
  actual="$(sha256_of "$file")"
  if [ "$actual" != "$expected" ]; then
    echo "${name} 校验失败：期望 $expected，实际 $actual" >&2
    rm -f "$file"
    exit 1
  fi
}

if [ ! -x "$TOOLS/jadx/bin/jadx" ]; then
  echo "==> jadx $JADX_VERSION"
  curl -fL --retry 3 --proto '=https' -o "$TOOLS/jadx.zip.part" "$JADX_URL"
  if [ -z "$JADX_SHA256" ] && [ "${VERIFY_PRINT_HASH:-}" = "1" ]; then
    echo "jadx zip sha256: $(sha256_of "$TOOLS/jadx.zip.part")"
    echo "请与发布页/可信来源核对后，以 JADX_SHA256 重新运行。" >&2
    rm -f "$TOOLS/jadx.zip.part"
    exit 1
  fi
  verify "$TOOLS/jadx.zip.part" "$JADX_SHA256" "jadx" "$JADX_URL"
  mv "$TOOLS/jadx.zip.part" "$TOOLS/jadx.zip"
  unzip -oq "$TOOLS/jadx.zip" -d "$TOOLS/jadx"
  rm -f "$TOOLS/jadx.zip"
  chmod +x "$TOOLS/jadx/bin/jadx" "$TOOLS/jadx/bin/jadx-gui" 2>/dev/null || true
else
  echo "==> jadx 已存在，跳过"
fi

if [ ! -f "$TOOLS/apktool.jar" ]; then
  echo "==> apktool $APKTOOL_VERSION"
  curl -fL --retry 3 --proto '=https' -o "$TOOLS/apktool.jar.part" "$APKTOOL_URL"
  if [ -z "$APKTOOL_SHA256" ] && [ "${VERIFY_PRINT_HASH:-}" = "1" ]; then
    echo "apktool jar sha256: $(sha256_of "$TOOLS/apktool.jar.part")"
    echo "请与发布页/可信来源核对后，以 APKTOOL_SHA256 重新运行。" >&2
    rm -f "$TOOLS/apktool.jar.part"
    exit 1
  fi
  verify "$TOOLS/apktool.jar.part" "$APKTOOL_SHA256" "apktool" "$APKTOOL_URL"
  mv "$TOOLS/apktool.jar.part" "$TOOLS/apktool.jar"
else
  echo "==> apktool 已存在，跳过"
fi

echo "==> 完成"
java -version 2>&1 | head -1
"$TOOLS/jadx/bin/jadx" --version
