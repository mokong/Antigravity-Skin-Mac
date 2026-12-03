import Foundation

/// 一次一条连接的 JSON-RPC 客户端。
/// 引擎只监听本机 unix socket（0600），做一次性连接比维护长连接简单，也便于失败后自然重连。
struct EngineClient {
    struct RpcError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    let socketPath: String

    /// timeout 秒：engine.launch 要等 Antigravity 起调试端口（最长 15s），必须放宽
    func call<T: Decodable>(_ method: String, _ params: [String: Any] = [:], timeout: Int32 = 8) async throws -> T {
        let path = socketPath
        return try await Task.detached(priority: .utility) {
            let result = try Self.send(path: path, method: method, params: params, timeout: timeout)
            guard !(result is NSNull) else { throw RpcError(message: "空响应") }
            let data = try JSONSerialization.data(withJSONObject: result)
            return try JSONDecoder().decode(T.self, from: data)
        }.value
    }

    func notify(_ method: String, _ params: [String: Any] = [:]) async throws {
        let path = socketPath
        try await Task.detached(priority: .utility) {
            _ = try Self.send(path: path, method: method, params: params, timeout: 8)
        }.value
    }

    // MARK: - 同步实现

    private static func send(path: String, method: String, params: [String: Any], timeout: Int32) throws -> Any {
        var request: [String: Any] = ["jsonrpc": "2.0", "id": 1, "method": method]
        if !params.isEmpty { request["params"] = params }
        let payload = try JSONSerialization.data(withJSONObject: request)
        let fd = try connect(path)
        defer { close(fd) }

        var timeout = timeval(tv_sec: Int(timeout), tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))

        try writeAll(fd, payload + Data([0x0A]))

        var buffer = Data()
        var chunk = [UInt8](repeating: 0, count: 64 * 1024)
        var response: [String: Any]?
        while true {
            let n = recv(fd, &chunk, chunk.count, 0)
            if n < 0 { throw RpcError(message: "读取引擎响应超时") }
            if n == 0 { break }
            buffer.append(contentsOf: chunk[0..<n])
            if let line = Self.firstLine(buffer) {
                response = try? JSONSerialization.jsonObject(with: line) as? [String: Any]
                break
            }
        }
        guard let response else { throw RpcError(message: "引擎响应无法解析") }
        if let error = response["error"] as? [String: Any], let message = error["message"] as? String {
            throw RpcError(message: message)
        }
        return response["result"] ?? NSNull()
    }

    private static func firstLine(_ buffer: Data) -> Data? {
        guard let index = buffer.firstIndex(of: 0x0A) else { return nil }
        return buffer[..<index]
    }

    private static func writeAll(_ fd: Int32, _ data: Data) throws {
        try data.withUnsafeBytes { raw in
            guard var base = raw.baseAddress else { return }
            var remaining = raw.count
            while remaining > 0 {
                let n = write(fd, base, remaining)
                if n <= 0 { throw RpcError(message: "写入引擎失败") }
                remaining -= n
                base = base.advanced(by: n)
            }
        }
    }

    private static func connect(_ path: String) throws -> Int32 {
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw RpcError(message: "无法创建 socket") }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let capacity = MemoryLayout.size(ofValue: addr.sun_path)
        guard path.utf8.count < capacity else {
            close(fd)
            throw RpcError(message: "socket 路径过长")
        }
        withUnsafeMutablePointer(to: &addr.sun_path) { pointer in
            pointer.withMemoryRebound(to: CChar.self, capacity: capacity) { chars in
                for (offset, byte) in path.utf8.enumerated() {
                    chars[offset] = CChar(bitPattern: byte)
                }
                chars[path.utf8.count] = 0
            }
        }

        let size = MemoryLayout<sockaddr_un>.size
        let result = withUnsafePointer(to: &addr) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.connect(fd, $0, socklen_t(size))
            }
        }
        guard result == 0 else {
            close(fd)
            throw RpcError(message: "引擎未运行")
        }
        return fd
    }
}
