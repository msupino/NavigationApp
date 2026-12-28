import SwiftUI

// NavAid's mark (docs/favicon.svg) as SwiftUI paths in its 64-unit tile: the dashed route from
// its start (bottom left) to the plane (top right). Drawn in code rather than shipped as an image,
// so the watch app and the complication extension share it without an asset catalogue each.
public enum NavAidMark {
    // The route's curve, M13 49 C24 49 27 32 36 27.
    public static let route: CGPath = {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 13, y: 49))
        p.addCurve(to: CGPoint(x: 36, y: 27), control1: CGPoint(x: 24, y: 49), control2: CGPoint(x: 27, y: 32))
        return p
    }()
    public static let start: CGPath = CGPath(ellipseIn: CGRect(x: 9, y: 45, width: 8, height: 8), transform: nil)
    // The plane, nose up in its own 64 box (the SVG path, made absolute).
    public static let planeUp: CGPath = {
        let p = CGMutablePath()
        func m(_ x: CGFloat, _ y: CGFloat) { p.move(to: CGPoint(x: x, y: y)) }
        func l(_ x: CGFloat, _ y: CGFloat) { p.addLine(to: CGPoint(x: x, y: y)) }
        m(32, 8)
        p.addCurve(to: CGPoint(x: 35.4, y: 14.6), control1: CGPoint(x: 34.2, y: 8), control2: CGPoint(x: 35.4, y: 10.6))
        l(35.4, 23.8); l(56.6, 36.6); l(56.6, 42); l(35.4, 33); l(35.4, 44.8); l(42, 49.8); l(42, 54.4)
        l(32, 52); l(22, 54.4); l(22, 49.8); l(28.6, 44.8); l(28.6, 33); l(7.4, 42); l(7.4, 36.6)
        l(28.6, 23.8); l(28.6, 14.6)
        p.addCurve(to: CGPoint(x: 32, y: 8), control1: CGPoint(x: 28.6, y: 10.6), control2: CGPoint(x: 29.8, y: 8))
        p.closeSubpath()
        return p
    }()
    // translate(44 21) rotate(58) scale(0.55) translate(-32 -32), as in the logo.
    public static let plane: CGPath = {
        var t = CGAffineTransform(translationX: -32, y: -32)
            .concatenating(CGAffineTransform(scaleX: 0.55, y: 0.55))
            .concatenating(CGAffineTransform(rotationAngle: 58 * .pi / 180))
            .concatenating(CGAffineTransform(translationX: 44, y: 21))
        return planeUp.copy(using: &t) ?? planeUp
    }()
}

// A CGPath scaled from the 64-unit tile into the view.
struct TilePath: Shape {
    let cg: CGPath
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 64
        return Path(cg).applying(CGAffineTransform(scaleX: s, y: s)
            .concatenating(CGAffineTransform(translationX: rect.midX - 32 * s, y: rect.midY - 32 * s)))
    }
}

// The logo in colour on its dark tile (the opening screen).
public struct NavAidLogo: View {
    public init() {}
    public var body: some View {
        GeometryReader { g in
            let s = min(g.size.width, g.size.height) / 64
            ZStack {
                RoundedRectangle(cornerRadius: 14 * s).fill(Color(red: 0.137, green: 0.122, blue: 0.125))
                TilePath(cg: NavAidMark.route).stroke(Color(red: 0.235, green: 0.427, blue: 0.6),
                    style: StrokeStyle(lineWidth: 3 * s, lineCap: .round, dash: [5 * s, 4.5 * s]))
                TilePath(cg: NavAidMark.start).fill(Color(red: 0.498, green: 0.698, blue: 0.898))
                TilePath(cg: NavAidMark.plane).fill(Color(red: 0.957, green: 0.945, blue: 0.925))
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityLabel("NavAid")
    }
}

// The mark in one colour, no tile (complications, which watchOS tints): the foreground style.
public struct NavAidMarkView: View {
    public init() {}
    public var body: some View {
        GeometryReader { g in
            // Drawn in the tile's 64 units, then enlarged so the mark's own box (6..58) fills the view.
            let s = min(g.size.width, g.size.height) / 64
            ZStack {
                TilePath(cg: NavAidMark.route).stroke(style: StrokeStyle(lineWidth: 4 * s, lineCap: .round, dash: [5 * s, 5 * s]))
                TilePath(cg: NavAidMark.start).fill()
                TilePath(cg: NavAidMark.plane).fill()
            }
            .scaleEffect(64.0 / 52.0)
        }
        .aspectRatio(1, contentMode: .fit)
        .accessibilityHidden(true)
    }
}

// The opening screen, as the Pixel Watch app's (ui/Opening.kt) and the web app's boot screen: the
// logo with the plane circling it on a dashed route, over the app while it gets ready.
public enum Opening {
    public static let minMs: Int64 = 900
    public static let maxMs: Int64 = 2_500
    public static let orbitMs: Int64 = 1_500

    public static func shown(elapsedMs: Int64, loaded: Bool) -> Bool {
        elapsedMs < minMs || (!loaded && elapsedMs < maxMs)
    }
    // The plane's place on its circle, clockwise from the top.
    public static func orbitDegrees(_ elapsedMs: Int64) -> Double {
        Double(elapsedMs % orbitMs) * 360 / Double(orbitMs)
    }
}

public struct OpeningView: View {
    let elapsedMs: Int64
    public init(elapsedMs: Int64) { self.elapsedMs = elapsedMs }
    public var body: some View {
        let deg = Opening.orbitDegrees(elapsedMs)
        let blue = Color(red: 0.235, green: 0.427, blue: 0.6)
        ZStack {
            Color.black
            Circle().inset(by: 10).stroke(blue.opacity(0.55), style: StrokeStyle(lineWidth: 2, dash: [6, 5]))
                .frame(width: 132, height: 132)
            Circle().inset(by: 10).trim(from: 0, to: deg / 360)
                .stroke(blue, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .frame(width: 132, height: 132)
            NavAidLogo().frame(width: 64, height: 64)
            TilePath(cg: NavAidMark.planeUp).fill(Color(red: 0.812, green: 0.894, blue: 1))
                .frame(width: 20, height: 20)
                .rotationEffect(.degrees(deg + 90))
                .offset(x: 56 * cos((deg - 90) * .pi / 180), y: 56 * sin((deg - 90) * .pi / 180))
        }
        .ignoresSafeArea()
    }
}

// Over the app's content for Opening.minMs, then faded out. (The Apple Watch app reads what it
// keeps at once, so there is nothing more to wait for, unlike the Pixel Watch's Data Layer.)
public struct OpeningOverlay: View {
    @State private var start = Date()
    @State private var done = false
    public init() {}
    public var body: some View {
        if !done {
            TimelineView(.animation) { ctx in
                OpeningView(elapsedMs: Int64(ctx.date.timeIntervalSince(start) * 1000))
            }
            .transition(.opacity)
            .task {
                while Opening.shown(elapsedMs: Int64(Date().timeIntervalSince(start) * 1000), loaded: true) {
                    try? await Task.sleep(nanoseconds: 50_000_000)
                }
                withAnimation(.easeOut(duration: 0.3)) { done = true }
            }
        }
    }
}
