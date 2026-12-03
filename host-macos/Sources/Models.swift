import Foundation

struct ThemeSummary: Decodable, Identifiable, Equatable {
    let id: String
    let name: String
    let mode: String?
    let accent: String?
    let previewUrl: String?
}

struct EngineStatus: Decodable {
    struct Antigravity: Decodable {
        let running: Int
        let pid: Int?
        let port: Int?
        let attached: Bool
        let appVersion: String?
        let needsRestart: Bool
    }
    struct Theme: Decodable {
        let id: String?
        let appliedPages: Int
        let totalPages: Int
    }
    let enabled: Bool
    let antigravity: Antigravity
    let theme: Theme
    let drift: Bool
    let error: String?

    var summary: String {
        guard antigravity.running > 0 else { return "Antigravity 未运行" }
        let version = antigravity.appVersion.map { "v\($0)" } ?? "未知版本"
        if antigravity.needsRestart { return "\(version) · 需重启才能接管" }
        if antigravity.attached {
            return "\(version) · 已接管 \(theme.totalPages) 个窗口"
        }
        return "\(version) · 未接管（缺少调试端口）"
    }
}

struct ApplyResult: Decodable {
    let ok: Bool
    let appliedPages: Int?
    let degraded: Bool?
    let theme: String?
}
