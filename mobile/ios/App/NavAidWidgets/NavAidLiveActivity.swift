// The in-flight Live Activity: the next waypoint, its distance, bearing and time to go, the
// destination, and a small sketch of the route with the aircraft on it -- on the lock screen and
// in the Dynamic Island, without unlocking. iOS lets no app draw its own map over the lock
// screen; this is the closest thing (Android shows the real map: LockScreenPlugin.java).
//
// The app starts, updates (every few seconds) and ends it: NavAidLiveActivityPlugin in
// App/AppDelegate.swift, fed by docs/app/live-activity.js. The times count down by themselves
// between updates (Text(style: .timer)).
import ActivityKit
import SwiftUI
import WidgetKit

private let routeColor = Color(red: 0.55, green: 0.35, blue: 0.95)
private let nextColor = Color(red: 1.0, green: 0.62, blue: 0.1)

struct NavAidLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: NavAidActivityAttributes.self) { context in
            LockScreenView(s: context.state)
                .padding(12)
                .activityBackgroundTint(Color.black.opacity(0.75))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.headline).font(.headline).lineLimit(1)
                        if let b = s.brgMag { Text(String(format: "%03d°", b)).font(.caption).monospacedDigit() }
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 2) {
                        if let d = s.distNm { Text(Fmt.nm(d)).font(.headline).monospacedDigit() }
                        if let eta = s.eta { Text(eta, style: .timer).font(.caption).monospacedDigit() }
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(alignment: .center, spacing: 10) {
                        RouteSketch(s: s).frame(width: 64, height: 48)
                        DestLine(s: s).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            } compactLeading: {
                Image(systemName: "location.north.fill")
                    .rotationEffect(.degrees(Double(s.brgMag ?? 0)))
                    .foregroundColor(nextColor)
            } compactTrailing: {
                Text(s.distNm.map(Fmt.short) ?? "--").monospacedDigit()
            } minimal: {
                Text(s.distNm.map(Fmt.short) ?? "--").font(.caption2).monospacedDigit()
            }
        }
    }
}

enum Fmt {
    static func nm(_ d: Double) -> String { String(format: d < 10 ? "%.1f nm" : "%.0f nm", d) }
    static func short(_ d: Double) -> String { String(format: d < 10 ? "%.1f" : "%.0f", d) }
}

extension NavAidActivityAttributes.ContentState {
    /// What the top line says: the next waypoint, or why there is none.
    var headline: String {
        if !fix { return "No position" }
        if offRoute { return "Off route" }
        if let n = nextName, !n.isEmpty {
            if let i = nextIdx, count > 0 { return "\(n)  \(i)/\(count)" }
            return n
        }
        return "NavAid"
    }
}

struct LockScreenView: View {
    let s: NavAidActivityAttributes.ContentState
    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "airplane").foregroundColor(nextColor)
                    Text(s.headline).font(.headline).lineLimit(1)
                }
                if s.fix && !s.offRoute, let d = s.distNm {
                    HStack(spacing: 10) {
                        Text(Fmt.nm(d)).font(.title3.weight(.semibold)).monospacedDigit()
                        if let b = s.brgMag { Text(String(format: "%03d°", b)).monospacedDigit() }
                        if let eta = s.eta { Text(eta, style: .timer).monospacedDigit() }
                    }
                }
                DestLine(s: s)
                HStack(spacing: 10) {
                    if let gs = s.gs { Text("GS \(gs) kt") }
                    if let alt = s.alt { Text("\(alt) ft") }
                    if let t = s.trkMag { Text(String(format: "TRK %03d°", t)) }
                }
                .font(.caption).foregroundColor(.secondary).monospacedDigit()
            }
            Spacer(minLength: 0)
            RouteSketch(s: s).frame(width: 92, height: 92)
        }
        .foregroundColor(.white)
    }
}

struct DestLine: View {
    let s: NavAidActivityAttributes.ContentState
    var body: some View {
        if let name = s.destName, let d = s.destDistNm {
            HStack(spacing: 6) {
                Image(systemName: "flag.checkered")
                Text(name).lineLimit(1)
                Text(Fmt.nm(d)).monospacedDigit()
                if let eta = s.destEta { Text(eta, style: .time) }
            }
            .font(.caption)
        }
    }
}

/// The route as a line, the leg ahead highlighted, the aircraft as a dot: scaled to fit, north up,
/// longitude shrunk by cos(latitude) so the shape is true.
struct RouteSketch: View {
    let s: NavAidActivityAttributes.ContentState

    private var points: [(Double, Double)] {
        stride(from: 0, to: s.route.count - 1, by: 2).map { (Double(s.route[$0]), Double(s.route[$0 + 1])) }
    }

    var body: some View {
        GeometryReader { geo in
            let pts = points
            let own: (Double, Double)? = (s.lat != nil && s.lng != nil) ? (s.lat!, s.lng!) : nil
            let proj = Projection(all: pts + (own.map { [$0] } ?? []), size: geo.size)
            ZStack {
                RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(0.08))
                if pts.count >= 2 {
                    Path { p in
                        p.move(to: proj.point(pts[0]))
                        for q in pts.dropFirst() { p.addLine(to: proj.point(q)) }
                    }
                    .stroke(routeColor, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                }
                if let i = s.nextIdx, i >= 1, i < pts.count, s.fix, !s.offRoute {
                    Path { p in
                        p.move(to: own.map { proj.point($0) } ?? proj.point(pts[i - 1]))
                        p.addLine(to: proj.point(pts[i]))
                    }
                    .stroke(nextColor, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    Circle().fill(nextColor).frame(width: 7, height: 7).position(proj.point(pts[i]))
                }
                if let o = own {
                    Image(systemName: "location.north.fill")
                        .font(.system(size: 12))
                        .foregroundColor(.white)
                        .rotationEffect(.degrees(Double(s.trkMag ?? 0)))
                        .position(proj.point(o))
                }
            }
        }
    }
}

struct Projection {
    let minLat: Double, maxLat: Double, minLng: Double, maxLng: Double
    let k: Double, scale: Double, ox: Double, oy: Double

    init(all: [(Double, Double)], size: CGSize) {
        let lats = all.map { $0.0 }, lngs = all.map { $0.1 }
        minLat = lats.min() ?? 0; maxLat = lats.max() ?? 0
        minLng = lngs.min() ?? 0; maxLng = lngs.max() ?? 0
        k = cos((minLat + maxLat) / 2 * .pi / 180)
        let w = max((maxLng - minLng) * k, 1e-4), h = max(maxLat - minLat, 1e-4)
        let pad = 8.0
        let W = max(Double(size.width) - 2 * pad, 1), H = max(Double(size.height) - 2 * pad, 1)
        scale = min(W / w, H / h)
        ox = pad + (W - w * scale) / 2
        oy = pad + (H - h * scale) / 2
    }

    func point(_ p: (Double, Double)) -> CGPoint {
        CGPoint(x: ox + (p.1 - minLng) * k * scale, y: oy + (maxLat - p.0) * scale)
    }
}
