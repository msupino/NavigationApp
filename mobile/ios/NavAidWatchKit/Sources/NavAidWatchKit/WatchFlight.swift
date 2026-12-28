import Foundation

// The Apple Watch complication in flight (NavAidWatchWidgets): the next waypoint and its ETA, or
// "off route" -- the Pixel Watch complication's in-flight view (NavComplicationService.kt). The
// watch app writes it to the App Group on each phone picture; the widget extension draws it.
// watchOS rations complication reloads, so the watch app reloads only when what is shown changes,
// and the complication counts the ETE down by itself; two minutes past the ETA (or, off route,
// two minutes after the last picture) without a new one it shows the home base again.
public struct WatchFlight: Codable, Equatable {
    public var name: String?
    public var off: Bool
    public var eta: Int64?       // ms since 1970, UTC
    public var at: Int64         // when the picture came

    public static let keepMs: Int64 = 120_000
    public static let key = "watchFlight"

    public init(name: String?, off: Bool, eta: Int64?, at: Int64) {
        self.name = name; self.off = off; self.eta = eta; self.at = at
    }

    // nil when there is nothing current to show (the complication's Glance rules).
    public static func of(_ nav: NavState?, receivedAt: Int64, now: Int64) -> WatchFlight? {
        guard let g = glanceOf(nav, receivedAt: receivedAt, now: now) else { return nil }
        return WatchFlight(name: g.offRoute ? nil : g.name, off: g.offRoute, eta: g.offRoute ? nil : g.etaUtc, at: receivedAt)
    }

    // Until when it is shown without a new picture.
    public var until: Int64 { (eta ?? at) + WatchFlight.keepMs }

    public static func needsReload(from old: WatchFlight?, to new: WatchFlight?) -> Bool {
        guard let o = old, let n = new else { return (old == nil) != (new == nil) }
        if o.name != n.name || o.off != n.off { return true }
        if n.off { return n.at - o.at > 90_000 }
        if let a = o.eta, let b = n.eta { return abs(b - a) > 180_000 }
        return o.eta != n.eta
    }

    public var json: String {
        (try? String(data: JSONEncoder().encode(self), encoding: .utf8)) ?? ""
    }
    public static func parse(_ s: String?) -> WatchFlight? {
        guard let d = s?.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(WatchFlight.self, from: d)
    }
}
