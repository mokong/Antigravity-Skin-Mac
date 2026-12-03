#!/bin/bash
# 卸载宿主；带 --purge 时连引擎数据和主题一起删
set -euo pipefail

LABEL="dev.local.antigravity-skin"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
APP="$HOME/Applications/Antigravity Skin.app"
LAUNCHER_APP="$HOME/Applications/Antigravity Skin Launcher.app"
DATA="$HOME/Library/Application Support/AntigravitySkin"
UID_NUM="$(id -u)"

echo "==> 停止宿主"
launchctl bootout "gui/$UID_NUM/$LABEL" >/dev/null 2>&1 || true
for pid in $(pgrep -f "Antigravity Skin.app/Contents/MacOS/AntigravitySkin" || true); do
  kill -9 "$pid" 2>/dev/null || true
done

echo "==> 删除安装项"
rm -rf "$APP" "$LAUNCHER_APP" "$PLIST"

if [ "${1:-}" = "--purge" ]; then
  echo "==> 停止引擎并清空数据 $DATA"
  for pid in $(pgrep -f "engine/src/main.mjs" || true); do
    kill "$pid" 2>/dev/null || true
  done
  rm -rf "$DATA"
else
  echo "保留引擎数据：$DATA（加 --purge 可一并删除）"
fi

echo "完成。Antigravity 里的样式会随下一次窗口刷新消失。"
