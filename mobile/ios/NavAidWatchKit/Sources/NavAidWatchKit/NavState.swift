import Foundation

// What the phone sends (docs/app/wear.js navMessage). Every figure is the phone app's own; the
// watch only formats and draws. A field the phone could not work out arrives as null and stays nil.
// Times are milliseconds since 1970, as JavaScript gives them.
public struct NavState: Equatable {
    // idx: the waypoint's index in the phone's route (nil for the destination line).
    public struct Target: Equatable {
        public var name: String
        public var distNm: Double
        public var brgMag: Int?
        public var eteSec: Int?
        public var idx: Int?
        public var etaUtc: Int64?
        public var brgTrue: Int?

        public init(name: String, distNm: Double, brgMag: Int? = nil, eteSec: Int? = nil, idx: Int? = nil, etaUtc: Int64? = nil,
                    brgTrue: Int? = nil) {
            self.name = name; self.distNm = distNm; self.brgMag = brgMag
            self.eteSec = eteSec; self.idx = idx; self.etaUtc = etaUtc; self.brgTrue = brgTrue
        }
    }

    public enum Freshness: Equatable { case live, stale, gone }

    public var fix: Bool
    public var t: Int64
    public var lat: Double?
    public var lng: Double?
    public var trkTrue: Int?
    public var trkMag: Int?
    public var gs: Int?
    public var alt: Int?
    public var next: Target?
    public var dest: Target?
    public var count: Int?          // legs in the route: "waypoint idx of count"
    public var altPlan: Int?        // the planned altitude for this leg
    public var legStartAt: Int64?   // when this leg began (the leg timer)
    public var offRoute: Bool       // the phone cannot tell which leg the aircraft is on
    public var magVar: Double?      // the phone's magnetic variation (M = T + magVar; -5 = 5°E)
    // The extra pages and alerts (docs/app/watch-extras.js); nil / empty when the phone did not
    // send them (an older phone app, or nothing to say). The Pixel Watch app's NavState.kt.
    public var extras: Extras

    public init(fix: Bool, t: Int64, lat: Double? = nil, lng: Double? = nil, trkTrue: Int? = nil,
                trkMag: Int? = nil, gs: Int? = nil, alt: Int? = nil, next: Target? = nil,
                dest: Target? = nil, count: Int? = nil, altPlan: Int? = nil, legStartAt: Int64? = nil,
                offRoute: Bool = false, magVar: Double? = nil, extras: Extras = Extras()) {
        self.fix = fix; self.t = t; self.lat = lat; self.lng = lng; self.trkTrue = trkTrue
        self.trkMag = trkMag; self.gs = gs; self.alt = alt; self.next = next; self.dest = dest
        self.count = count; self.altPlan = altPlan; self.legStartAt = legStartAt; self.offRoute = offRoute
        self.magVar = magVar; self.extras = extras
    }

    // In the air: took off and not landed, as the phone or the watch itself saw it.
    public var airborne: Bool { extras.flight.map { $0.onAt == nil } ?? false }

    public static let version = 1
    // The phone sends once a second while it has fixes; this long without one and the watch says
    // so instead of showing an old picture as if it were live.
    public static let staleMs: Int64 = 20_000
    // Past this the picture is not shown at all: "No data from phone".
    public static let goneMs: Int64 = 60_000

    public static func freshness(receivedAt: Int64, now: Int64) -> Freshness {
        if now - receivedAt > goneMs { return .gone }
        if now - receivedAt > staleMs { return .stale }
        return .live
    }

    // When a message counts from: when the phone sent it, never later than now.
    public static func receivedAt(sentAt: Int64?, now: Int64) -> Int64 {
        guard let s = sentAt, s <= now else { return now }
        return s
    }

    // nil for anything the watch cannot read -- garbage, or a newer message version this build
    // does not know -- so an old watch app never shows a misread figure.
    public static func parse(_ json: String) -> NavState? {
        guard let data = json.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              int(o["v"]) == version else { return nil }
        return NavState(
            fix: (o["fix"] as? Bool) ?? false,
            t: long(o["t"]) ?? 0,
            lat: dbl(o["lat"]), lng: dbl(o["lng"]),
            trkTrue: int(o["trkTrue"]), trkMag: int(o["trkMag"]),
            gs: int(o["gs"]), alt: int(o["alt"]),
            next: target(o["next"]), dest: target(o["dest"]),
            count: int(o["count"]), altPlan: int(o["altPlan"]),
            legStartAt: long(o["legStartAt"]),
            offRoute: (o["offRoute"] as? Bool) ?? false,
            magVar: dbl(o["magVar"]),
            extras: Extras.parse(o)
        )
    }

    static func dbl(_ v: Any?) -> Double? {
        // A JSON true/false is an NSNumber too: not a figure.
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }
    static func int(_ v: Any?) -> Int? {
        guard let d = dbl(v), abs(d) < Double(Int32.max) else { return nil }
        return Int(d.rounded())
    }
    static func long(_ v: Any?) -> Int64? {
        guard let d = dbl(v), abs(d) < 9.0e15 else { return nil }
        return Int64(d)
    }
    static func target(_ v: Any?) -> Target? {
        guard let o = v as? [String: Any], let dist = dbl(o["distNm"]) else { return nil }
        return Target(name: (o["name"] as? String) ?? "", distNm: dist, brgMag: int(o["brgMag"]),
                      eteSec: int(o["eteSec"]), idx: int(o["idx"]), etaUtc: long(o["etaUtc"]), brgTrue: int(o["brgTrue"]))
    }
}

// Formatting, in the phone app's own conventions (three-digit headings, NM, kt, ft).
public enum Fmt {
    // A waypoint name, isolated (U+2068 FSI .. U+2069 PDI): names come in the phone app's language,
    // so a Hebrew name on an English watch (or the reverse) must not reorder the figures beside it.
    public static func name(_ s: String) -> String { "\u{2068}" + s + "\u{2069}" }

    public static func heading(_ deg: Int?) -> String {
        guard let d = deg else { return "---" }
        return String(format: "%03d", d)
    }

    // The map's track, magnetic or true as the pilot picked, saying which ("083°M" / "088°T").
    // The phone sends both; the watch's own GPS gives only true, made magnetic with the phone's
    // last variation (M = T + magVar). Without one it stays true. canSwitch: a tap can switch.
    // Asked: "On watch, it shows true north, pressing on the direction number should switch to
    // magnetic north". A port of the Pixel Watch app's Fmt.track.
    public static func track(_ trkTrue: Int?, mag trkMag: Int?, magVar: Double?, magnetic: Bool)
        -> (text: String, canSwitch: Bool)? {
        var mag = trkMag
        if mag == nil, let t = trkTrue, let v = magVar {
            mag = ((Int((Double(t) + v).rounded()) % 360) + 360) % 360
        }
        let both = mag != nil && trkTrue != nil
        if magnetic, let m = mag { return (heading(m) + "°M", both) }
        if let t = trkTrue { return (heading(t) + "°T", both) }
        if let m = mag { return (heading(m) + "°M", both) }
        return nil
    }

    // Tenths while close (the number that changes as you approach), whole miles further out.
    public static func distNm(_ nm: Double?) -> String {
        guard let n = nm else { return "--" }
        // A whole number has no ".0" ("5.0 NM" wrapped the Pixel Watch's range button).
        guard n < 10 else { return String(Int(n.rounded())) }
        let s = String(format: "%.1f", n)
        return s.hasSuffix(".0") ? String(s.dropLast(2)) : s
    }

    // m:ss under an hour; h:mm with an "h" beyond, so 1:02h cannot be misread as a minute.
    public static func ete(_ sec: Int?) -> String {
        guard let s = sec, s >= 0 else { return "--:--" }
        return s < 3600 ? String(format: "%d:%02d", s / 60, s % 60)
            : String(format: "%d:%02dh", s / 3600, (s % 3600) / 60)
    }

    // The ETE now, counted down on the watch from the phone's ETA between messages.
    public static func eteNow(etaUtc: Int64?, now: Int64) -> Int? {
        guard let e = etaUtc else { return nil }
        return max(0, Int((e - now) / 1000))
    }

    // An ETA in UTC, as pilots give it: "12:47Z".
    public static func zulu(_ ms: Int64?) -> String {
        guard let m = ms else { return "--:--Z" }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let c = cal.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: Double(m) / 1000))
        return String(format: "%02d:%02dZ", c.hour ?? 0, c.minute ?? 0)
    }

    // Where the waypoint is relative to the track, as the shortest signed turn (-179..180):
    // positive = to the right. Without a track (stationary) the arrow is north-up.
    public static func relativeBearing(_ brg: Int, trk: Int?) -> Int {
        guard let t = trk else { return brg }
        let r = (((brg - t) % 360) + 540) % 360 - 180
        return r == -180 ? 180 : r
    }
}

// The card's essentials for the watch-face complication. nil when there is nothing current to
// show: no picture, gone (a minute without one), no position, or no next waypoint (and not off
// route) -- a frozen ETE on a watch face reads as current.
public struct Glance: Equatable {
    public var offRoute: Bool
    public var name: String?
    public var distNm: Double?
    public var brgMag: Int?
    public var eteSec: Int?
    public var etaUtc: Int64?
    public var gs: Int?
    public var alt: Int?
    public var ageSec: Int?        // set when late (20..60 s): shown dimmed with it
}

public func glanceOf(_ nav: NavState?, receivedAt: Int64, now: Int64) -> Glance? {
    guard let nav = nav, nav.fix else { return nil }
    let fresh = NavState.freshness(receivedAt: receivedAt, now: now)
    if fresh == .gone { return nil }
    let age = fresh == .stale ? Int((now - receivedAt) / 1000) : nil
    if nav.offRoute {
        return Glance(offRoute: true, name: nil, distNm: nil, brgMag: nil, eteSec: nil, etaUtc: nil,
                      gs: nav.gs, alt: nav.alt, ageSec: age)
    }
    guard let n = nav.next else { return nil }
    return Glance(offRoute: false, name: n.name, distNm: n.distNm, brgMag: n.brgMag,
                  eteSec: Fmt.eteNow(etaUtc: n.etaUtc, now: now) ?? n.eteSec, etaUtc: n.etaUtc,
                  gs: nav.gs, alt: nav.alt, ageSec: age)
}

// What the card shows: waiting for the phone, gone quiet, no position, or the live picture
// (ageSec set when it is late, 20..60 s: shown dimmed under its age).
public enum WatchView: Equatable {
    case waiting
    case connecting     // just opened, the phone's first message on its way: the logo
    case gone
    case noFix
    // The watch's own GPS is looking; long: for a while now, so with a word on what helps.
    case locating(long: Bool)
    case noRoute        // the watch has a position, and on the ground nowhere to go
    case live(NavState, ageSec: Int?, now: Int64)
}

// The pages. The app always opens on the map: it draws from the watch's own GPS and the last
// route, so it needs nothing from the phone, and it stays put when the phone's picture comes.
public enum Pages {
    // The map first (the pilot's pick), then the card, the needle, radio / weather, Divert.
    public static let map = 0, card = 1, cdi = 2, info = 3, nearest = 4
    public static let start = map
}

// Opening the app: the snapshot kept from last time is minutes old and the phone's first message
// takes a moment. Until startGraceMs after the app comes on screen an old or missing picture
// shows NavAid's logo, not "No data from phone". Same as the Pixel Watch (START_GRACE_MS).
public let startGraceMs: Int64 = 8_000

public func viewOf(_ nav: NavState?, receivedAt: Int64, now: Int64, startedAt: Int64? = nil) -> WatchView {
    let starting = startedAt.map { now - $0 < startGraceMs } ?? false
    guard let nav = nav else { return starting ? .connecting : .waiting }
    switch NavState.freshness(receivedAt: receivedAt, now: now) {
    case .gone: return starting ? .connecting : .gone
    case .stale: return nav.fix ? .live(nav, ageSec: Int((now - receivedAt) / 1000), now: now) : .noFix
    case .live: return nav.fix ? .live(nav, ageSec: nil, now: now) : .noFix
    }
}

// What the pages show while the phone sends no position. The watch navigates on its own GPS then, so
// "No data from phone, turn on Location there" was the wrong thing to say: it stood until the GPS had
// a position, then jumped to the figures (reported). It is said only when the watch may not use its
// location. Same as the Pixel Watch's withOwnGps (NavAidWearApp.kt).
public let locatingHintMs: Int64 = 45_000
public func withOwnGps(_ phone: WatchView, allowed: Bool, hasFix: Bool, sinceStartMs: Int64) -> WatchView {
    if case .live = phone { return phone }
    if phone == .connecting || !allowed { return phone }
    return hasFix ? .noRoute : .locating(long: sinceStartMs >= locatingHintMs)
}

// A flight running: a picture (live, or late but not gone) with somewhere to go, or in the air with
// no route or off it. While it is, the app shows the next-waypoint card (or, with no route, track,
// speed and altitude) dimmed when the watch dims (Always On), and the first
// time tells the pilot how to keep NavAid on screen (L10n keepOnHint). Same rule as the Pixel
// Watch's stayOn (NavAidWearApp.kt).
public func stayOn(_ view: WatchView) -> Bool {
    if case let .live(nav, _, _) = view { return nav.next != nil || nav.dest != nil || nav.airborne }
    return false
}
