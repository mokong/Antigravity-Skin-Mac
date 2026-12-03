#!/bin/bash
# 打包两个 .app：菜单栏宿主 + 双击启动器，都自带引擎
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ARCH="$(uname -m)"
APP="$ROOT/dist/Antigravity Skin.app"
LAUNCHER="$ROOT/dist/Antigravity Skin Launcher.app"

bundle_resources() {
  local bundle="$1"
  # 引擎按 main.mjs 的 ../.. 定位根目录，所以 Resources 下要同时有 engine/src 与 assets
  mkdir -p "$bundle/Contents/Resources/engine/src"
  cp -R "$ROOT/engine/src/." "$bundle/Contents/Resources/engine/src/"
  cp -R "$ROOT/assets" "$bundle/Contents/Resources/assets"
  if [ -d "$ROOT/node_modules" ]; then
    cp -R "$ROOT/node_modules" "$bundle/Contents/Resources/engine/node_modules"
  fi
  # 引擎用 package.json 的 "type": "module" 判定 .mjs 之外的模块类型
  cat > "$bundle/Contents/Resources/engine/package.json" <<'JSON'
{ "name": "antigravity-skin-engine", "private": true, "type": "module" }
JSON
}

finish_bundle() {
  local bundle="$1" exe="$2"
  printf 'APPL????' > "$bundle/Contents/PkgInfo"
  # 先签可执行文件再签包，不要用 --deep（它会把整个包当资源封皮，Info.plist 反而绑不上）
  codesign --force --sign - "$bundle/Contents/MacOS/$exe" >/dev/null 2>&1
  codesign --force --sign - "$bundle" >/dev/null 2>&1 || echo "   签名失败（不影响本机运行）"
}

echo "==> 清理旧产物"
rm -rf "$APP" "$LAUNCHER"
mkdir -p "$APP/Contents/MacOS" "$LAUNCHER/Contents/MacOS"

echo "==> 编译菜单栏宿主"
swiftc -O -swift-version 5 -target "$ARCH-apple-macos13.0" \
  "$ROOT"/host-macos/Sources/*.swift \
  -o "$APP/Contents/MacOS/AntigravitySkin"

echo "==> 编译双击启动器"
swiftc -O -swift-version 5 -target "$ARCH-apple-macos13.0" \
  "$ROOT"/host-macos/Launcher/main.swift \
  "$ROOT"/host-macos/Sources/EngineClient.swift \
  "$ROOT"/host-macos/Sources/EngineLocator.swift \
  -o "$LAUNCHER/Contents/MacOS/AntigravitySkinLauncher"

echo "==> 写入 Info.plist 与内置资源"
cp "$ROOT/host-macos/Info.plist" "$APP/Contents/Info.plist"
cp "$ROOT/host-macos/Launcher/Info.plist" "$LAUNCHER/Contents/Info.plist"
bundle_resources "$APP"
bundle_resources "$LAUNCHER"

finish_bundle "$APP" AntigravitySkin
finish_bundle "$LAUNCHER" AntigravitySkinLauncher

echo "==> 完成"
du -sh "$APP" "$LAUNCHER"
