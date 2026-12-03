import AppKit

/// 双击即用的入口：拉起引擎 → 让 Antigravity 带调试端口启动 → 套用上次选的主题 → 自己退出。
/// 等价于 Windows 版的皮肤快捷方式，不用先开菜单栏面板。

struct Ping: Decodable {
    let ok: Bool
    let pid: Int
}

struct LaunchResult: Decodable {
    let ok: Bool
    let attached: Bool?
    let port: Int?
    let restarted: Bool?
}

final class LauncherDelegate: NSObject, NSApplicationDelegate {
    private var window: NSWindow?
    private var finished = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        Task { await run() }
        // 重启 Antigravity 要十几秒，等 0.8s 还没结束再弹进度条，避免一闪而过
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            guard let self, !self.finished else { return }
            self.showProgress()
        }
    }

    @MainActor
    private func run() async {
        defer { finished = true }
        let client = EngineClient(socketPath: EngineLocator.socketPath)

        do {
            if try await ping(client) == nil {
                guard EngineLocator.isInstalled else {
                    throw LauncherError("找不到内置引擎，请重新安装 Antigravity Skin")
                }
                try EngineLocator.spawn()
                guard try await waitForEngine(client) else {
                    throw LauncherError("引擎启动超时，详见 \(EngineLocator.logPath)")
                }
            }
            let result: LaunchResult = try await client.call("engine.launch", timeout: 35)
            guard result.ok, result.attached == true else {
                throw LauncherError("调试端口没接上，可打开菜单栏面板查看状态")
            }
            closeWindow()
            exit(0)
        } catch {
            closeWindow()
            // 自动化验证时别弹模态框，直接打到 stderr
            if ProcessInfo.processInfo.environment["ASKIN_LAUNCH_NOALERT"] == "1" {
                FileHandle.standardError.write("启动失败：\(error.localizedDescription)\n".data(using: .utf8)!)
            } else {
                showError(error.localizedDescription)
            }
            exit(1)
        }
    }

    private func ping(_ client: EngineClient) async throws -> Int? {
        do {
            let result: Ping = try await client.call("engine.ping")
            return result.pid
        } catch {
            return nil
        }
    }

    private func waitForEngine(_ client: EngineClient) async throws -> Bool {
        for _ in 0..<40 {
            try await Task.sleep(nanoseconds: 250_000_000)
            if (try await ping(client)) != nil { return true }
        }
        return false
    }

    // MARK: - 界面

    private func showProgress() {
        let content = NSStackView()
        content.orientation = .vertical
        content.alignment = .centerX
        content.spacing = 10
        content.edgeInsets = NSEdgeInsets(top: 18, left: 20, bottom: 18, right: 20)

        let spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.startAnimation(nil)

        let label = NSTextField(labelWithString: "正在带皮肤启动 Antigravity…")
        label.font = .systemFont(ofSize: 12)

        content.addArrangedSubview(spinner)
        content.addArrangedSubview(label)

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 320, height: 96),
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        window.contentView = content
        window.isMovableByWindowBackground = true
        window.level = .floating
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = window
    }

    private func closeWindow() {
        window?.orderOut(nil)
        window = nil
    }

    private func showError(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "带皮肤启动失败"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "好")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }

    struct LauncherError: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }
}

let app = NSApplication.shared
let delegate = LauncherDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
