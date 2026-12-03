import Foundation

/// 定位引擎、按需拉起引擎进程。
enum EngineLocator {
    static var dataDir: String {
        if let override = ProcessInfo.processInfo.environment["ANTIGRAVITY_SKIN_DATA"], !override.isEmpty {
            return override
        }
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("AntigravitySkin").path
    }

    static var socketPath: String {
        (dataDir as NSString).appendingPathComponent("engine.sock")
    }

    static let logPath: String = {
        (dataDir as NSString).appendingPathComponent("engine.log")
    }()

    /// 安装后引擎随 .app 一起放在 Resources/engine；开发态可用环境变量指向仓库。
    static var engineEntry: String? {
        if let override = ProcessInfo.processInfo.environment["ANTIGRAVITY_SKIN_ENGINE"], !override.isEmpty {
            return override
        }
        guard let resources = Bundle.main.resourceURL else { return nil }
        let candidate = resources.appendingPathComponent("engine/src/main.mjs").path
        return FileManager.default.fileExists(atPath: candidate) ? candidate : nil
    }

    static var nodeBinary: String? {
        if let override = ProcessInfo.processInfo.environment["ANTIGRAVITY_SKIN_NODE"], !override.isEmpty {
            return override
        }
        let candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    static var isInstalled: Bool { engineEntry != nil && nodeBinary != nil }

    /// 拉起引擎：后台常驻，日志写进数据目录。
    @discardableResult
    static func spawn() throws -> Int32 {
        guard let entry = engineEntry else { throw LaunchError("找不到引擎文件 engine/src/main.mjs") }
        guard let node = nodeBinary else { throw LaunchError("找不到 node，可 brew install node") }

        try FileManager.default.createDirectory(
            atPath: dataDir, withIntermediateDirectories: true
        )

        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [entry]
        process.currentDirectoryURL = URL(fileURLWithPath: entry)
            .deletingLastPathComponent()
            .deletingLastPathComponent()

        if !FileManager.default.fileExists(atPath: logPath) {
            FileManager.default.createFile(atPath: logPath, contents: nil)
        }
        let log = FileHandle(forWritingAtPath: logPath)
        log?.seekToEndOfFile()
        process.standardOutput = log
        process.standardError = log
        process.standardInput = FileHandle.nullDevice

        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        environment["ANTIGRAVITY_SKIN_DATA"] = dataDir
        process.environment = environment

        try process.run()
        return process.processIdentifier
    }

    struct LaunchError: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }
}
