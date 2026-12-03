#!/bin/bash
# 安装菜单栏宿主到 ~/Applications，并注册登录自启
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/dist/Antigravity Skin.app"
LAUNCHER_SRC="$ROOT/dist/Antigravity Skin Launcher.app"
DEST="$HOME/Applications/Antigravity Skin.app"
LAUNCHER_DEST="$HOME/Applications/Antigravity Skin Launcher.app"
LABEL="dev.local.antigravity-skin"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"

if [ ! -d "$SRC" ]; then
  echo "==> 还没有打包产物，先构建"
  "$ROOT/scripts/build-host.sh"
fi

echo "==> 安装到 $DEST"
mkdir -p "$HOME/Applications" "$HOME/Library/LaunchAgents"
rm -rf "$DEST" "$LAUNCHER_DEST"
cp -R "$SRC" "$DEST"
cp -R "$LAUNCHER_SRC" "$LAUNCHER_DEST"
# 清掉可能带过来的隔离属性，否则首次打开会被 Gatekeeper 拦
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
xattr -dr com.apple.quarantine "$LAUNCHER_DEST" 2>/dev/null || true

echo "==> 注册登录自启"
cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$DEST/Contents/MacOS/AntigravitySkin</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <false/>
    <key>ProcessType</key>
    <string>Interactive</string>
</dict>
</plist>
PLISTEOF

launchctl bootout "gui/$UID_NUM/$LABEL" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$UID_NUM" "$PLIST"

echo
echo "装好了。"
echo "- 菜单栏多一个调色板图标，点开就是主题面板"
echo "- 「Antigravity Skin Launcher」可以直接双击：它会带调试端口把 Antigravity 打开，套上上次选的主题"
echo "- 如果 Antigravity 已经开着（没带调试端口），启动器会重启它一次，当前窗口状态会丢"
echo "- 卸载：scripts/uninstall-macos.sh"
