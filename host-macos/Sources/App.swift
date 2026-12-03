import SwiftUI

@main
struct AntigravitySkinApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = AppModel.shared

    var body: some Scene {
        MenuBarExtra {
            PanelView().environmentObject(model)
        } label: {
            Label("Antigravity Skin", systemImage: "paintpalette")
        }
        .menuBarExtraStyle(.window)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var previewWindow: NSWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        // 只允许一个实例，否则菜单栏会挂出多个图标
        if ProcessInfo.processInfo.environment["ASKIN_PREVIEW"] != "1" {
            let identifier = Bundle.main.bundleIdentifier ?? ""
            let others = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
                .filter { $0 != NSRunningApplication.current }
            if let running = others.first {
                running.activate()
                NSApp.terminate(nil)
                return
            }
        }

        // 开发态预览：把同一个面板放进普通窗口，方便直接看排版与截图
        guard ProcessInfo.processInfo.environment["ASKIN_PREVIEW"] == "1" else { return }
        let hosting = NSHostingView(rootView: PanelView().environmentObject(AppModel.shared))
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 460, height: 520),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        window.title = "Antigravity Skin"
        window.level = .floating
        window.contentView = hosting
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        previewWindow = window
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        ProcessInfo.processInfo.environment["ASKIN_PREVIEW"] == "1"
    }
}
