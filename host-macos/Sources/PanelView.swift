import SwiftUI

struct PanelView: View {
    @EnvironmentObject private var model: AppModel

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            content
            Divider()
            footer
        }
        .frame(width: 460, height: 520)
        .background(Color(nsColor: .windowBackgroundColor))
        .task { await tick() }
    }

    // MARK: 头部

    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: model.engineUp ? "paintpalette.fill" : "paintpalette")
                .font(.system(size: 18))
                .foregroundStyle(model.engineUp ? Color.accentColor : .secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text("Antigravity Skin").font(.system(size: 13, weight: .semibold))
                Text(statusLine).font(.system(size: 11)).foregroundStyle(.secondary)
            }
            Spacer()
            if model.busy {
                ProgressView().controlSize(.small)
            }
            Button {
                Task { await model.refresh() }
            } label: {
                Image(systemName: "arrow.clockwise")
            }
            .buttonStyle(.borderless)
            .help("刷新状态")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private var statusLine: String {
        guard model.engineUp else { return model.installed ? "引擎未运行" : "未安装内置引擎" }
        guard let status = model.status else { return "正在读取状态…" }
        return status.summary
    }

    // MARK: 主题区

    @ViewBuilder
    private var content: some View {
        if !model.themes.isEmpty {
            ScrollView {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(model.themes) { theme in
                        ThemeCard(theme: theme, active: theme.id == model.currentThemeId) {
                            Task { await model.apply(theme.id) }
                        }
                    }
                }
                .padding(12)
            }
        } else {
            VStack(spacing: 8) {
                Image(systemName: "photo.on.rectangle.angled").font(.system(size: 28)).foregroundStyle(.tertiary)
                Text(model.engineUp ? "还没有可用主题" : "引擎启动后这里会列出主题")
                    .font(.system(size: 12)).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // MARK: 底部

    private var footer: some View {
        VStack(spacing: 8) {
            if let banner = model.banner {
                Text(banner)
                    .font(.system(size: 11))
                    .foregroundStyle(.orange)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
            HStack(spacing: 8) {
                Button("复位") { Task { await model.reset() } }
                    .disabled(!model.engineUp || model.currentThemeId == nil)
                Button("启动 Antigravity") { Task { await model.launchAntigravity() } }
                    .disabled(!model.engineUp)
                Spacer()
                Menu {
                    Button("刷新") { Task { await model.refresh() } }
                    Button("打开日志") {
                        NSWorkspace.shared.open(URL(fileURLWithPath: EngineLocator.logPath))
                    }
                    Divider()
                    Button("退出引擎") { Task { await model.quitEngine() } }
                    Button("退出 Antigravity Skin") { NSApplication.shared.terminate(nil) }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .menuStyle(.borderlessButton)
                .frame(width: 28)
            }
            .controlSize(.small)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    /// 面板可见期间轮询，关掉面板即停，避免无意义唤醒。
    private func tick() async {
        await model.ensureEngine()
        await model.refresh()
        while !Task.isCancelled {
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if Task.isCancelled { return }
            await model.refresh()
        }
    }
}

struct ThemeCard: View {
    let theme: ThemeSummary
    let active: Bool
    let action: () -> Void

    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 0) {
                ZStack(alignment: .topTrailing) {
                    preview
                        .frame(height: 118)
                        .clipped()
                    if active {
                        Text("使用中")
                            .font(.system(size: 10, weight: .semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 3)
                            .background(.regularMaterial, in: Capsule())
                            .padding(6)
                    }
                }
                HStack(spacing: 6) {
                    Circle()
                        .fill(Color(hex: theme.accent) ?? .gray)
                        .frame(width: 8, height: 8)
                    Text(theme.name).font(.system(size: 12, weight: .medium)).lineLimit(1)
                    Spacer()
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 7)
            }
            .background(Color(nsColor: .controlBackgroundColor))
            .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(active ? Color.accentColor : (hovered ? Color.secondary.opacity(0.35) : Color.black.opacity(0.08)),
                                  lineWidth: active ? 1.6 : 1)
            )
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
    }

    @ViewBuilder
    private var preview: some View {
        if let urlString = theme.previewUrl, let url = URL(string: urlString) {
            AsyncImage(url: url) { phase in
                switch phase {
                case .success(let image):
                    image.resizable().aspectRatio(contentMode: .fill)
                case .failure:
                    fallback
                default:
                    fallback.overlay(ProgressView().controlSize(.small))
                }
            }
        } else {
            fallback
        }
    }

    private var fallback: some View {
        Rectangle()
            .fill(Color(hex: theme.accent ?? "") ?? Color(nsColor: .controlBackgroundColor))
            .overlay(Image(systemName: "photo").foregroundStyle(.white.opacity(0.6)))
    }
}

extension Color {
    init?(hex: String?) {
        guard var hex, !hex.isEmpty else { return nil }
        hex = hex.replacingOccurrences(of: "#", with: "")
        guard hex.count == 6, let value = UInt32(hex, radix: 16) else { return nil }
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}
