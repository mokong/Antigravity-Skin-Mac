# Antigravity Skin for macOS

给 Google Antigravity 换壁纸、配色和启动观感的 macOS 版本。

原项目 [Antigravity-Skin](https://github.com/huaiyuechusan/Antigravity-Skin) 只支持 Windows（注册表 + 命名管道 + `.lnk` + `.NET` 安装器）。这里按 macOS 的机制重做了一遍：**注入引擎（Node）+ 菜单栏面板 + 双击启动器（SwiftUI）**，不写注册表、不装 .NET、不改 Antigravity 安装包。

注入后的 Antigravity 窗口（DeepSeek-鲸鱼娘 主题）：

![skinned window](docs/screenshots/skinned-window.png)

菜单栏面板：

![panel](docs/screenshots/panel.png)

## 组成

| 产物 | 作用 |
| --- | --- |
| `dist/Antigravity Skin.app` | 菜单栏常驻：状态、主题网格、应用/复位、启动 Antigravity |
| `dist/Antigravity Skin Launcher.app` | 双击即用：拉起引擎 → 带调试端口打开 Antigravity → 套上次选的主题 → 自己退出，等价于 Windows 版皮肤快捷方式 |
| `engine/` | 注入引擎，两个 app 各带一份（`Contents/Resources/engine`），也可以单独用 CLI 跑 |

## 快速开始

环境：macOS 13+、Apple Silicon、Node ≥ 22（自备 `brew install node`）、有 `swiftc`（装 Xcode 或 Command Line Tools 即可）。

```bash
cd Antigravity-Skin-Mac
./scripts/build-host.sh        # 编译两个 .app 到 dist/
./scripts/install-macos.sh     # 复制到 ~/Applications，并把菜单栏宿主注册为登录自启
```

装完会多两个东西：

- 菜单栏调色板图标 → 主题面板
- `~/Applications/Antigravity Skin Launcher.app` → 双击直接带皮肤启动

如果 Antigravity 已经开着但没带调试端口，启动器会**先结束它再重开**（SIGTERM 等 6 秒，不退补 SIGKILL）。这一步会丢当前窗口状态，介意就手动 ⌘Q 再双击。

只想用命令行、不想装 app，也可以：

```bash
node engine/src/main.mjs &        # 引擎常驻（也可用 bin/agy-skin 包装脚本）
node engine/src/cli.mjs launch    # 带调试端口拉起 Antigravity
node engine/src/cli.mjs apply deepseek
node engine/src/cli.mjs status
node engine/src/cli.mjs reset     # 还原默认外观
```

## 卸载

```bash
./scripts/uninstall-macos.sh           # 停宿主、删两个 app、删 LaunchAgent
./scripts/uninstall-macos.sh --purge   # 连引擎进程和 ~/Library/Application Support/AntigravitySkin 一起清
```

Antigravity 里的样式是运行时注入的，关掉窗口/重启 app 就自然消失，卸载不需要“还原文件”。

## 工作原理

三层，各管一件事。

### 1. 注入层（CDP）

引擎用 `--remote-debugging-address=127.0.0.1 --remote-debugging-port=0` 拉起 Antigravity，读 profile 里的 `DevToolsActivePort` 拿到实际端口，走 CDP 连到 hub 页（`https://127.0.0.1:<port>` 的顶层 `page`）。对每个窗口建三张样式表：

- **A 表** `palette.css`：变量定义，只建一次，切主题不动它
- **B 表** 结构层 CSS：按 hub 上报的版本挑 `structure/v<大版本>.css`（当前 `v2.37.css`），缺失时退 `base.css` 并置 `drift`
- **C 表** 主题样式：10 个颜色变量 + 壁纸 URL + `background-position`

同时在 `document.documentElement` 打一个哨兵 `data-askin="<版本>:<主题>"`。页面重载、切窗口、开新窗口后哨兵会丢，15s 心跳发现不一致就重放 C 表（而不是全量重刷 A/B 表）。

### 2. 媒体层（本机 HTTP）

壁纸和预览图不塞进 CSS，走 `127.0.0.1:<随机端口>/<随机 token>` 的本机服务，带 `Cache-Control: immutable`、ETag/304、Range/206，路径越界直接 403。

hub 页是 https，但 loopback 属 potentially trustworthy，`<img>`、CSS `background`、`fetch` 三种方式都不会被混合内容拦（已实测）。

### 3. 宿主层（unix socket）

两个 app 共用一套 unix socket 客户端，走 `~/Library/Application Support/AntigravitySkin/engine.sock`（0600，换行分隔的 JSON-RPC 2.0）：

- 菜单栏面板：`MenuBarExtra(.window)`，面板可见时 4s 轮询一次状态，关掉就停
- 双击启动器：`LSUIElement` 小 App，等待超过 0.8s 才弹进度条，失败弹 alert
- 都带单实例守卫（不会挂出一排菜单栏图标）
- 连不上引擎时自己拉起 `Contents/Resources/engine`，用 `/opt/homebrew/bin/node`（或 `$ANTIGRAVITY_SKIN_NODE`）

## 主题

`assets/themes/<id>/theme.json`：

```json
{
  "schemaVersion": 2,
  "id": "deepseek",
  "name": "DeepSeek-鲸鱼娘",
  "appearance": "light",
  "anchors": { "base": "#bd9999", "panel": "#f7eee9", "accent": "#8b6d8f", "ink": "#2f2a2d" },
  "overrides": { "background": "...", "panel": "...", "...": "..." },
  "wallpaper": { "file": "background.jpg", "focus": [0.42, 0.12] },
  "structure": "auto"
}
```

- 新主题只写 4 个锚点（base / panel / accent / ink），引擎用 OKLCH 派生另外 6 个槽位
- 从旧版迁移来的主题把 10 个色值整体写进 `overrides`，视觉和旧版逐像素一致
- `wallpaper.focus` 是壁纸对焦点（0–1），决定 `background-position`
- 缺 `preview.jpg` 时 `prepare-assets` 会用 `sips` 缩一张，面板不会只剩色块
- 加主题：目录丢进 `assets/themes/`，重启引擎（`cli.mjs stop` 后再起）即可在面板看到

上游仓库只有一套主题带实体文件（`deepseek-whale`），其余 16 套只在 catalog 条目里、发布时才下载，所以本地跑 `scripts/prepare-assets.mjs` 会跳过着 16 套并打印出来。

## 版本漂移

hub 前端打包在 `language_server`（196MB Go 二进制）里，磁盘上没有明文，没法静态打补丁。所以结构层按版本分文件：

- 精确命中：`structure/v2.37.0.css`
- 大版本兜底：`structure/v2.37.css`（`2.37.0` 自动落到这里）
- 都没有：`structure/base.css`，`status` 里 `drift: true`，面板提示「主题已套用，但当前版本没有精确的结构层（基础样式兜底）」

兜底时**壁纸和配色仍然生效**（A 表 + C 表照旧），只是不做透明化/毛玻璃——因为 B 表里的 `data-testid`、`aria-label` 锚点是按某一版 DOM 写的，换版后可能整段不命中。

仓库里目前有 `v2.36.css` 和 `v2.37.css`：

| 文件 | 对应 | 与上一版的差异 |
| --- | --- | --- |
| `structure/v2.36.css` | 2.36.x | 原始切分自上游 `gallery.css` |
| `structure/v2.37.css` | 2.37.x | 顶栏锚点 `window-titlebar`/`title-menu-bar` → `pane-titlebar-toolbar`；窗口按钮 `window-controls` → `titlebar-more-actions`；侧栏底部 `sidebar-footer` → `:has([data-testid="settings-button"])`；`sidebar-navigation-items` 进清理清单 |

补新版本的结构层有两条路：

1. **版本接近、DOM 没大改**（像 2.36 → 2.37）：直接 `cp v2.36.css v2.37.css`，然后对着真实页面把消失的锚点换掉。查锚点最省事的办法是在 hub 页跑一句：

```js
[...new Set([...document.querySelectorAll('[data-testid]')].map(e => e.dataset.testid))]
```

再用 `grep -c '<锚点>' main.js` 确认某个 testid 还在不在前端代码里（`main.js` 可以从 `https://127.0.0.1:<port>/main.js` 直接下载）。
2. **DOM 大改**：照 `palette.css` / `gallery.css` 的切分方式，从新的 `gallery.css` 重新切一份（切分点是 `color: var(--foreground) !important;`）。

改完结构层要**重启引擎**（`bin/agy-skin stop` 再 `bin/agy-skin apply <主题>`），否则引擎内的 CSS 缓存还是旧的；如果页面没重建，旧表会和新表叠在一起，表现是整窗发灰发糊——重载一次 hub（关掉/重开窗口）即可。

## 目录

```
engine/src/
  main.mjs        进程入口
  engine.mjs      编排：连接、三表注入、心跳、端口校验、RPC
  launch.mjs      找 app、读端口、校验归属、拉起/重启 Antigravity
  cdp.mjs         CDP 连接（带 sessionId 与计数）
  hub.mjs         hub 页判定与样式表操作
  themes.mjs      主题加载、颜色变量、结构层选择
  color.mjs       OKLCH ↔ sRGB、4 锚点派生 10 槽
  media.mjs       本机媒体服务（token、ETag、Range）
  state.mjs       状态持久化（原子写）
  lib/proc.mjs    子进程封装（promisify + 绝对路径）
  lib/atomic.mjs  原子写
  cli.mjs         命令行
host-macos/
  Sources/App.swift        MenuBarExtra + 单实例守卫 + 预览窗口
  Sources/PanelView.swift  面板与主题卡
  Sources/AppModel.swift   状态与动作
  Sources/EngineClient.swift unix socket JSON-RPC（带 timeout）
  Sources/EngineLocator.swift 定位引擎/node 并拉起
  Sources/Models.swift     状态与主题模型
  Launcher/main.swift      双击启动器
  Info.plist / Launcher/Info.plist
scripts/
  prepare-assets.mjs  从上游 assets 重建 v2 资源（含预览图生成）
  build-host.sh       编译并打包两个 .app（先签 exe 再签包）
  install-macos.sh    安装 + 登录自启 + 清 quarantine
  uninstall-macos.sh  卸载（--purge 清数据）
assets/
  palette.css     变量层（61 行）
  structure/      结构层（v2.36.css / v2.37.css / base.css）
  themes/         主题包
  catalog.json    主题索引
bin/agy-skin        sh 包装器：引擎没跑就先拉起来再转发 CLI
```

运行时数据都在 `~/Library/Application Support/AntigravitySkin/`：`engine.sock`、`state.json`、`engine.log`。

## 命令行

| 命令 | 作用 |
| --- | --- |
| `cli.mjs status` | 连接状态、已接管窗口数、CDP 计数、是否漂移 |
| `cli.mjs list` | 主题列表 |
| `cli.mjs apply <id>` | 套用主题 |
| `cli.mjs reset` | 还原默认（三张表整体摘掉） |
| `cli.mjs launch` | 带调试端口拉起 Antigravity；已开但没端口则先结束再重开 |
| `cli.mjs quit` | 关掉所有 Antigravity 实例 |
| `cli.mjs shot <path>` | 截当前 hub 窗口 |
| `cli.mjs reload` | 重载 hub 页面（验证重载回填） |
| `cli.mjs stop` | 关掉引擎 |

环境变量：

- `ANTIGRAVITY_PROFILE`：profile 目录（默认 `~/Library/Application Support/Antigravity`）
- `ANTIGRAVITY_SKIN_DATA`：引擎数据目录（默认 `~/Library/Application Support/AntigravitySkin`）
- `ANTIGRAVITY_APP`：Antigravity .app 路径（默认 `/Applications/Antigravity.app`）
- `ANTIGRAVITY_SKIN_ENGINE` / `ANTIGRAVITY_SKIN_NODE`：宿主找引擎/node 的覆盖项
- `ASKIN_PREVIEW=1`：把面板放进普通窗口（开发时截图用）

## 故障排查

**双击报 “may be damaged or incomplete”**

分包结构或签名坏了。按顺序试：

```bash
plutil -lint "~/Applications/Antigravity Skin Launcher.app/Contents/Info.plist"
codesign --verify --verbose=2 "~/Applications/Antigravity Skin Launcher.app"
xattr -dr com.apple.quarantine "~/Applications/Antigravity Skin Launcher.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
  -f "~/Applications/Antigravity Skin Launcher.app"
```

还是不行就重新 `./scripts/build-host.sh` 再装一次，别在原地覆盖旧包后直接双击（LaunchServices 会缓存旧包信息）。

**面板显示「未接管」或「需重启才能接管」**

说明 Antigravity 没带调试端口跑。点面板「启动 Antigravity」或双击启动器，会带端口重启一次。

**面板一直显示引擎未运行**

看 `~/Library/Application Support/AntigravitySkin/engine.log`。最常见是找不到 node（装一个，或设 `ANTIGRAVITY_SKIN_NODE` 指向绝对路径）。

**主题套上了但布局怪 / 面板提示「没有精确的结构层」**

`cli.mjs status` 里 `drift: true` 就是结构层没对应当前版本，见上面「版本漂移」。兜底状态下壁纸和配色是对的，只是透明化、毛玻璃这些结构层效果不生效。

**整窗发灰发糊、文字像被盖了一层**

多半是新旧两套 B 表叠在页面上（改完结构层只重启了引擎、没重建页面）。关掉 Antigravity 窗口重开，或直接重载 hub 页，再 `apply` 一次。

**预览图/壁纸不显示**

壁纸走本机 http，这是正常的；如果面板里全是色块，说明 `preview.jpg` 缺了，跑一次 `node scripts/prepare-assets.mjs`。

## 已验证（本机实测，Antigravity 2.36.0 / 2.37.0，Apple Silicon）

- 注入生效：壁纸、10 个配色变量、对话区透明；`reset` 后页面回到原生深色
- 页面重载/开新窗口自动回填：`appliedPages` 保持 1，哨兵对不上就重放
- 空闲开销：连续 60s 只发 4 次 CDP 调用（15s 心跳）
- 版本漂移：hub 报 `2.36.0` 自动落到 `v2.36.css`、`2.37.0` 落到 `v2.37.css`，`drift: false`
- 2.37.0 迁移：壁纸、10 个配色变量、侧栏/顶栏/输入岛毛玻璃全部生效；`drift: false`，面板不再提示兜底
- 冷启动：只开启动器/面板时能从 `Contents/Resources/engine` 拉起引擎并接管
- 重启：已在跑但没端口的实例会被结束并带 `--remote-debugging-*` 重开（`restarted: true`）
- 端口归属校验：只接管 Antigravity 主进程监听的端口，别的进程开调试端口不会被注入
- 两个 app 经 LaunchServices 打开正常（`codesign` 校验通过、`plutil` 正常）

## 已知限制

- 必须带调试端口才谈得上注入；已开着的实例要重启一次（启动器自动做，代价是丢窗口状态）
- `engine.launch` 最长等 15s 端口，宿主/启动器的 socket 超时放宽到 35s
- 只构建 Apple Silicon（脚本里 `-target $(uname -m)-apple-macos13.0`），Intel 改 target 自己编
- ad-hoc 签名，本机能跑；拷到别的机器要重新签，也可能要过一遍 quarantine
- 常驻调试端口对本机所有进程可见，所以 `portBelongsTo` 这道归属校验不能去掉
- 主题来自第三方，版权归原作者；这套工具只是把 CSS 注入到本机渲染进程，不修改 Antigravity 安装文件
- 视频壁纸（`wallpaper.kind` 字段已留位）、电池降级、主题导入 UI、Intel 构建都还没做
