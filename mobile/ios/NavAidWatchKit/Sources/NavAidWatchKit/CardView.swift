import SwiftUI

// The Pixel Watch app's colours (mobile/android/wear ui/NavAidWearApp.kt).
public enum WatchColors {
    // The phone app's route green (legKiteFillColor #00ff00) -- asked: green, not pink.
    public static let routeGreen = Color(red: 0, green: 1, blue: 0)
    public static func rgb(_ v: UInt32) -> Color {
        Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
    public static let dim = Color(red: 0xB0 / 255, green: 0xB8 / 255, blue: 0xC0 / 255)
    public static let warn = Color(red: 1, green: 0xB3 / 255, blue: 0)
}

// The at-a-glance card: an arrow toward the next waypoint (relative to the track: straight up =
// dead ahead), its name and number, the distance and bearing, ETE and ETA; GS, altitude (and the
// planned one) and the destination below. A late picture (20..60 s) is dimmed under its age; off
// route says so instead of pointing at a waypoint that may be behind. The same card as the Pixel
// Watch app's (ui/NavCard.kt). Platform-neutral SwiftUI, so CI renders it on macOS.
public struct CardView: View {
    let view: WatchView
    let l: L10n
    // The bearing in magnetic (default) or true -- the same choice as the map's track; a tap on
    // the distance and bearing switches.
    let magnetic: Bool
    var onToggleMagnetic: (() -> Void)?

    public init(view: WatchView, l10n: L10n = .device, magnetic: Bool = true, onToggleMagnetic: (() -> Void)? = nil) {
        self.view = view
        self.l = l10n
        self.magnetic = magnetic
        self.onToggleMagnetic = onToggleMagnetic
    }

    public var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            switch view {
            case .waiting: message(l.waiting, WatchColors.dim)
            case .connecting: NavAidLogo().frame(width: 64, height: 64).accessibilityLabel("NavAid")
            case .gone: message(l.noData, WatchColors.warn, hint: l.locationHint)
            case .noFix: message(l.noFix, WatchColors.warn, hint: l.locationHint)
            case let .locating(long): message(l.locating, WatchColors.dim, hint: long ? l.locatingHint : nil)
            case .noRoute: message(l.noRoute, WatchColors.dim, hint: l.withRouteCard)
            case let .live(nav, age, now): live(nav, age: age, now: now)
            }
        }
        .environment(\.layoutDirection, l.he ? .rightToLeft : .leftToRight)
    }

    // hint: what to do about it -- the pages fill once the phone sends a position.
    private func message(_ s: String, _ c: Color, hint: String? = nil) -> some View {
        VStack(spacing: 6) {
            Text(s).font(.system(size: 16)).foregroundColor(c)
            if let hint { Text(hint).font(.system(size: 13)).foregroundColor(WatchColors.dim) }
        }
        .multilineTextAlignment(.center).padding(12)
    }

    @ViewBuilder
    private func live(_ nav: NavState, age: Int?, now: Int64) -> some View {
        VStack(spacing: 2) {
            if let age = age {
                Text(l.age(age)).font(.system(size: 12)).foregroundColor(WatchColors.warn)
            }
            // These are the last known figures when late, not current ones: faded.
            content(nav, now: now).opacity(age == nil ? 1 : 0.5)
        }
        // A fixed glance layout whose figures are already large: it does not grow with the
        // watch's text size, or its bottom lines run off the face.
        .dynamicTypeSize(.large)
    }

    @ViewBuilder
    private func content(_ nav: NavState, now: Int64) -> some View {
        VStack(spacing: 2) {
            if nav.offRoute {
                Text(l.offRoute).font(.system(size: 20, weight: .semibold)).foregroundColor(WatchColors.warn)
                figures(nav, now: now)
            } else if let next = nav.next {
                let rel = next.brgMag.map { Fmt.relativeBearing($0, trk: nav.trkMag) }
                Arrow(rel: rel)
                    .frame(width: 30, height: 30)
                    .accessibilityLabel(l.arrow(next.name, rel ?? 0))
                // The name, then "waypoint n of m" -- isolated, so a Hebrew name does not swap them.
                Text(Fmt.name(next.name) + ((next.idx != nil && nav.count != nil) ? "  " + Fmt.name("\(next.idx!)/\(nav.count!)") : ""))
                    .font(.system(size: 17, weight: .semibold)).foregroundColor(.white).lineLimit(1)
                // Asked: "And pressing the azimuth changes it to true and magnetic?"
                let brg = Fmt.track(next.brgTrue, mag: next.brgMag, magVar: nav.magVar, magnetic: magnetic)
                let row = HStack(alignment: .lastTextBaseline, spacing: 4) {
                    Text(Fmt.distNm(next.distNm)).font(.system(size: 30, weight: .bold)).foregroundColor(.white)
                    Text(l.nm + "  " + (brg?.text ?? (Fmt.heading(nil) + "°"))).font(.system(size: 14)).foregroundColor(WatchColors.dim)
                }
                .environment(\.layoutDirection, .leftToRight)
                if brg?.canSwitch == true, let flip = onToggleMagnetic {
                    row.contentShape(Rectangle()).onTapGesture(perform: flip)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint(magnetic ? l.trackToTrue : l.trackToMagnetic)
                        .accessibilityAddTraits(.isButton)
                } else {
                    row
                }
                // Counted down on the watch between messages, from the phone's ETA.
                Text(l.ete + " " + Fmt.ete(Fmt.eteNow(etaUtc: next.etaUtc, now: now) ?? next.eteSec) + "   " + Fmt.zulu(next.etaUtc))
                    .font(.system(size: 15)).foregroundColor(.white)
                    .environment(\.layoutDirection, .leftToRight)
                figures(nav, now: now)
            } else if nav.dest == nil && nav.airborne {
                freeFigures(nav)
            } else {
                Text(l.noRoute).font(.system(size: 18)).foregroundColor(WatchColors.dim)
                if nav.dest == nil { Text(l.setRoute).font(.system(size: 13)).foregroundColor(WatchColors.dim).multilineTextAlignment(.center) }
                figures(nav, now: now)
            }
        }
        .minimumScaleFactor(0.8)
    }

    // In the air with no route: track, speed and altitude, large -- all there is to say, and what the
    // dimmed screen shows.
    @ViewBuilder
    private func freeFigures(_ nav: NavState) -> some View {
        let trk = Fmt.track(nav.trkTrue, mag: nav.trkMag, magVar: nav.magVar, magnetic: magnetic)?.text ?? (Fmt.heading(nil) + "°")
        ForEach([[l.trk, trk, ""], [l.gs, nav.gs.map(String.init) ?? "--", l.kt], [l.alt, nav.alt.map(String.init) ?? "--", l.ft]], id: \.self) { r in
            HStack(alignment: .lastTextBaseline, spacing: 5) {
                Text(r[0]).font(.system(size: 14)).foregroundColor(WatchColors.dim)
                Text(r[1]).font(.system(size: 30, weight: .bold)).foregroundColor(.white)
                Text(r[2]).font(.system(size: 14)).foregroundColor(WatchColors.dim)
            }
            .environment(\.layoutDirection, .leftToRight)
        }
    }

    // GS and altitude (with the planned one), then the destination.
    @ViewBuilder
    private func figures(_ nav: NavState, now: Int64) -> some View {
        let alt = (nav.alt.map(String.init) ?? "--") + (nav.altPlan.map { "/\($0)" } ?? "")
        Text(l.gs + " " + (nav.gs.map(String.init) ?? "--") + " " + l.kt + "   " + alt + " " + l.ft)
            .font(.system(size: 13)).foregroundColor(WatchColors.dim)
            .environment(\.layoutDirection, .leftToRight)
        if let d = nav.dest {
            Text(l.dest + " " + Fmt.name(d.name) + " " + Fmt.distNm(d.distNm) + " · " + Fmt.ete(Fmt.eteNow(etaUtc: d.etaUtc, now: now) ?? d.eteSec))
                .font(.system(size: 12)).foregroundColor(WatchColors.dim).lineLimit(1)
        }
    }
}

// An arrow pointing `rel` degrees right of straight up. Unknown bearing: a ring, no direction.
struct Arrow: View {
    let rel: Int?

    var body: some View {
        if let r = rel {
            ArrowShape()
                .fill(WatchColors.routeGreen)
                .overlay(ArrowShape().stroke(Color.white, lineWidth: 1.5))
                .rotationEffect(.degrees(Double(r)))
        } else {
            Circle().stroke(WatchColors.dim, lineWidth: 2).padding(5)
        }
    }
}

struct ArrowShape: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.midX, y: r.minY))
        p.addLine(to: CGPoint(x: r.minX + r.width * 0.9, y: r.minY + r.height * 0.85))
        p.addLine(to: CGPoint(x: r.midX, y: r.minY + r.height * 0.65))
        p.addLine(to: CGPoint(x: r.minX + r.width * 0.1, y: r.minY + r.height * 0.85))
        p.closeSubpath()
        return p
    }
}
