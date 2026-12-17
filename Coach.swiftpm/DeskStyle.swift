import SwiftUI
import UIKit

// Drawing always uses the dark Blackboard. Native sheets and controls can
// also inherit a light appearance when presented by Playgrounds.
enum DeskTheme {
    private static func pair(_ dark: Int, _ light: Int) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .light ? light : dark
            return UIColor(red: CGFloat((rgb >> 16) & 255) / 255,
                           green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }
    static let background = pair(0x0b151b, 0xf0f5f5)
    static let panel = pair(0x13242c, 0xffffff)
    static let raised = pair(0x1b323b, 0xe4f1f0)
    static let line = pair(0x304851, 0xcbdcdb)
    static let accent = pair(0x68e1c7, 0x006859)
    static let text = pair(0xedf8f7, 0x10282c)
    static let muted = pair(0xafc3cc, 0x466069)
}

extension View {
    func deskSurface(radius: CGFloat = 16, color: Color = DeskTheme.panel) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return background(color, in: shape)
            .overlay(shape.strokeBorder(DeskTheme.line, lineWidth: 0.8).allowsHitTesting(false))
    }

    func studyList() -> some View {
        scrollContentBackground(.hidden)
            .background(DeskTheme.background)
            .tint(DeskTheme.accent)
            .scrollDismissesKeyboard(.interactively)
            .environment(\.defaultMinListRowHeight, 48)
            .toolbarBackground(DeskTheme.panel, for: .navigationBar)
    }

    func deskIcon() -> some View {
        font(.system(size: 18, weight: .medium))
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }
}

struct StudyButton: ButtonStyle {
    let primary: Bool
    init(primary:Bool = false) { self.primary = primary }
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .foregroundStyle(primary ? DeskTheme.background : DeskTheme.accent)
            .background(primary ? DeskTheme.accent : DeskTheme.raised,
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
            .opacity(enabled ? (configuration.isPressed ? 0.78 : 1) : 0.46)
            .scaleEffect(!reduceMotion && configuration.isPressed ? 0.97 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
