import Foundation

struct Ping: Decodable {
    let ok: Bool
    let pid: Int
}

@MainActor
final class AppModel: ObservableObject {
    /// 菜单栏与预览窗口共享同一份状态
    @MainActor static let shared = AppModel()

    @Published var status: EngineStatus?
    @Published var themes: [ThemeSummary] = []
    @Published var currentThemeId: String?
    @Published var banner: String?
    @Published var busy = false
    @Published var engineUp = false

    private var client: EngineClient { EngineClient(socketPath: EngineLocator.socketPath) }

    var installed: Bool { EngineLocator.isInstalled }

    func refresh() async {
        do {
            let _: Ping = try await client.call("engine.ping")
            engineUp = true
        } catch {
            FileHandle.standardError.write("ping 失败：\(error.localizedDescription)\n".data(using: .utf8)!)
            engineUp = false
            status = nil
            return
        }
        do {
            let status: EngineStatus = try await client.call("engine.status")
            self.status = status
            currentThemeId = status.theme.id
        } catch {
            banner = error.localizedDescription
        }
        await loadThemes()
    }

    func loadThemes() async {
        do {
            let list: [ThemeSummary] = try await client.call("themes.list")
            themes = list
        } catch {
            if themes.isEmpty { banner = error.localizedDescription }
        }
    }

    /// 面板打开时若引擎没起来，这里负责拉起并等 socket 就绪。
    func ensureEngine() async {
        if engineUp { return }
        guard installed else {
            banner = "未找到内置引擎，请用 scripts/build-host.sh 重新打包"
            return
        }
        do {
            try EngineLocator.spawn()
        } catch {
            banner = error.localizedDescription
            return
        }
        for _ in 0..<20 {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if (try? await ping()) != nil { engineUp = true; await refresh(); return }
        }
        banner = "引擎启动超时，详见 \(EngineLocator.logPath)"
    }

    private func ping() async throws -> Int {
        let result: Ping = try await client.call("engine.ping")
        return result.pid
    }

    func apply(_ id: String) async {
        busy = true
        defer { busy = false }
        do {
            let result: ApplyResult = try await client.call("themes.apply", ["id": id])
            currentThemeId = result.theme == "default" ? nil : result.theme
            banner = result.degraded == true ? "主题已套用，但当前版本没有精确的结构层（基础样式兜底）" : nil
            await refresh()
        } catch {
            banner = error.localizedDescription
        }
    }

    func reset() async {
        busy = true
        defer { busy = false }
        do {
            let _: ApplyResult = try await client.call("themes.reset")
            currentThemeId = nil
            await refresh()
        } catch {
            banner = error.localizedDescription
        }
    }

    func launchAntigravity() async {
        busy = true
        defer { busy = false }
        do {
            struct LaunchResult: Decodable { let ok: Bool }
            let _: LaunchResult = try await client.call("engine.launch", timeout: 35)
            banner = nil
            await refresh()
        } catch {
            banner = error.localizedDescription
        }
    }

    func quitEngine() async {
        try? await client.notify("engine.shutdown")
        engineUp = false
        status = nil
    }
}
