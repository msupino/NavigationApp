import Foundation

// What the phone sends with the route so the watch can navigate on its own GPS
// (docs/app/watch-extras.js routeExtras): the iPhone in a pocket, NavAid in the background or
// Location off, the watch still works out the card, the needle and the alerts. Missing (an older
// phone app): nil, and the watch shows what it did before. The Pixel Watch app's WatchNav.kt.
public struct RouteNav: Equatable {
    // Leg i runs from point i to point i + 1: its planned altitude and its active frequency.
    public struct Leg: Equatable { public var alt: Int?; public var freq: String
        public init(alt: Int?, freq: String) { self.alt = alt; self.freq = freq } }
    public struct Fld: Equatable { public var icao: String; public var name: String; public var lat: Double; public var lng: Double
        public init(icao: String, name: String, lat: Double, lng: Double) { self.icao = icao; self.name = name; self.lat = lat; self.lng = lng } }
    // A prohibited / restricted area: floor and ceiling in feet (nil = surface / unlimited).
    public struct Area: Equatable {
        public var name: String; public var kind: String; public var lo: Double?; public var hi: Double?; public var h24: Bool
        public var ring: [[Double]]
        public init(name: String, kind: String, lo: Double?, hi: Double?, h24: Bool, ring: [[Double]]) {
            self.name = name; self.kind = kind; self.lo = lo; self.hi = hi; self.h24 = h24; self.ring = ring
        }
    }
    // The gist's watch* tunables, as the phone read them (its defaults here).
    public struct Tune: Equatable {
        public var wpAheadSec = 60, altDevFt = 200, altDevSec = 15, fuelMin = 30, lookSec = 120
        public var takeoffKt = 40, landingKt = 30, landingSec = 30
        public var logFieldNm = 3.0
        public init() {}
    }

    public var magVar = 0.0
    public var legs: [Leg] = []
    public var destFreq: Extras.DestFreq?
    public var wx: Extras.Wx?
    public var wxAt: Int64?
    public var fields: [Fld] = []
    public var areas: [Area] = []
    public var tune = Tune()
    public var log: [Extras.LogEntry] = []
    public init() {}

    static func parse(_ o: [String: Any]) -> RouteNav? {
        guard o["legs"] != nil else { return nil }
        typealias N = NavState
        let e = Extras.parse(o)               // destFreq, wx, log: the nav message's own shapes
        var r = RouteNav()
        r.magVar = N.dbl(o["magVar"]) ?? 0
        r.legs = Extras.objs(o["legs"]).map { Leg(alt: N.int($0["alt"]), freq: Extras.str($0["freq"])) }
        r.destFreq = e.destFreq; r.wx = e.wx; r.log = e.log
        r.wxAt = N.long(o["wxAt"])
        r.fields = Extras.objs(o["fields"]).compactMap { f in
            guard let lat = N.dbl(f["lat"]), let lng = N.dbl(f["lng"]), !Extras.str(f["icao"]).isEmpty else { return nil }
            return Fld(icao: Extras.str(f["icao"]), name: Extras.str(f["name"]), lat: lat, lng: lng)
        }
        r.areas = Extras.objs(o["areas"]).compactMap { a in
            let ring = ((a["ring"] as? [Any]) ?? []).compactMap { p -> [Double]? in
                guard let q = p as? [Any], q.count >= 2, let la = N.dbl(q[0]), let ln = N.dbl(q[1]) else { return nil }
                return [la, ln]
            }
            guard ring.count >= 3 else { return nil }
            return Area(name: Extras.str(a["name"]), kind: Extras.str(a["kind"]), lo: N.dbl(a["lo"]), hi: N.dbl(a["hi"]),
                        h24: (a["h24"] as? Bool) ?? false, ring: ring)
        }
        if let t = Extras.obj(o["tune"]) {
            func i(_ k: String, _ d: Int) -> Int { N.int(t[k]) ?? d }
            r.tune.wpAheadSec = i("wpAheadSec", 60); r.tune.altDevFt = i("altDevFt", 200); r.tune.altDevSec = i("altDevSec", 15)
            r.tune.fuelMin = i("fuelMin", 30); r.tune.lookSec = i("lookSec", 120); r.tune.takeoffKt = i("takeoffKt", 40)
            r.tune.landingKt = i("landingKt", 30); r.tune.landingSec = i("landingSec", 30)
            r.tune.logFieldNm = N.dbl(t["logFieldNm"]) ?? 3
        }
        return r
    }
}

// The phone's navigation, on the watch: which leg (gps.js cone tracking), the card's figures
// (wear.js navMessage), and the extra pages and alerts (watch-extras.js) -- the same formulas, so
// the watch shows what the phone would. Used only while the phone sends no position.
public enum WatchNav {
    public static let earthNm = 3440.065
    public static let minEteKt = 20
    static let coneDeg = 45.0
    static let unknownMs: Int64 = 15_000
    static let flightMaxMs: Int64 = 12 * 3_600_000

    // JavaScript's Math.round (halves toward +infinity), so the figures match the phone's.
    static func jsRound(_ x: Double) -> Int { Int((x + 0.5).rounded(.down)) }
    static func r1(_ x: Double) -> Double { (x * 10 + 0.5).rounded(.down) / 10 }
    static func r2(_ x: Double) -> Double { (x * 100 + 0.5).rounded(.down) / 100 }

    // core.js geo: great-circle distance (NM) and initial bearing (true).
    public static func geo(_ aLat: Double, _ aLng: Double, _ bLat: Double, _ bLng: Double) -> (dist: Double, brg: Double) {
        func rad(_ d: Double) -> Double { d * .pi / 180 }
        let p1 = rad(aLat), p2 = rad(bLat), dp = rad(bLat - aLat), dl = rad(bLng - aLng)
        let h = sin(dp / 2) * sin(dp / 2) + cos(p1) * cos(p2) * sin(dl / 2) * sin(dl / 2)
        let dist = 2 * earthNm * asin(min(1, h.squareRoot()))
        let y = sin(dl) * cos(p2), x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl)
        return (dist, (atan2(y, x) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360))
    }
    typealias P = RouteState.Point
    static func geo(_ a: P, _ b: P) -> (dist: Double, brg: Double) { geo(a.lat, a.lng, b.lat, b.lng) }

    static func angleDiff(_ a: Double, _ b: Double) -> Double { (a - b + 540).truncatingRemainder(dividingBy: 360) - 180 }

    static func coneContains(_ a: P, _ b: P, _ lat: Double, _ lng: Double) -> Bool {
        let ab = geo(a, b)
        guard ab.dist.isFinite, ab.dist > 0 else { return false }
        let ap = geo(a.lat, a.lng, lat, lng), bp = geo(b.lat, b.lng, lat, lng)
        if ap.dist <= 0 || bp.dist <= 0 { return true }
        return abs(angleDiff(ap.brg, ab.brg)) <= coneDeg && abs(angleDiff(bp.brg, geo(b, a).brg)) <= coneDeg
    }
    static func crossNm(_ a: P, _ b: P, _ lat: Double, _ lng: Double) -> Double {
        let ab = geo(a, b), ap = geo(a.lat, a.lng, lat, lng)
        if ap.dist <= 0 { return 0 }
        return asin(sin(ap.dist / earthNm) * sin((ap.brg - ab.brg) * .pi / 180)) * earthNm
    }
    static func legByCone(_ pts: [P], _ lat: Double, _ lng: Double, cur: Int) -> Int {
        let n = pts.count - 1
        guard n > 0 else { return -1 }
        if cur >= 0, cur < n, coneContains(pts[cur], pts[cur + 1], lat, lng) { return cur }
        var best = -1, bestCross = Double.infinity
        for i in 0..<n where coneContains(pts[i], pts[i + 1], lat, lng) {
            let c = abs(crossNm(pts[i], pts[i + 1], lat, lng))
            if c < bestCross { bestCross = c; best = i }
        }
        return best
    }
    static func snapLeg(_ pts: [P], _ lat: Double, _ lng: Double) -> Int {
        let c = legByCone(pts, lat, lng, cur: -1)
        if c >= 0 { return c }
        var nearest = 0, d = Double.infinity
        for i in 0..<(pts.count - 1) {
            let m = min(geo(pts[i].lat, pts[i].lng, lat, lng).dist, geo(pts[i + 1].lat, pts[i + 1].lng, lat, lng).dist)
            if m < d { d = m; nearest = i }
        }
        return nearest
    }
    public static func mag(_ trueDeg: Double, _ magVar: Double) -> Int { ((jsRound(trueDeg + magVar) % 360) + 360) % 360 }
    static func ete(_ dist: Double, _ gs: Int?) -> Int? {
        guard let gs, gs >= minEteKt, dist.isFinite else { return nil }
        return jsRound(dist / Double(gs) * 3600)
    }
    static func inside(_ ring: [[Double]], _ lat: Double, _ lng: Double) -> Bool {
        var c = false
        var j = ring.count - 1
        for i in ring.indices {
            let yi = ring[i][0], xi = ring[i][1], yj = ring[j][0], xj = ring[j][1]
            if (yi > lat) != (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi { c.toggle() }
            j = i
        }
        return c
    }

    // What the watch remembers between fixes: the leg, when it began, how long outside every cone,
    // this flight, and the alert tracker (one buzz per waypoint / excursion / area).
    public final class Tracker {
        var routeKey = ""
        var leg = -1
        var legStartAt: Int64?
        var outsideSince: Int64?
        var offRoute = false
        public var offAt: Int64?
        public var onAt: Int64?
        public var from = ""
        var slowSince: Int64?
        public var landed: [Extras.LogEntry] = []
        var last: Extras.Alert?
        var soonFor: Int?
        var nextIdx: Int?
        var altSince: Int64?
        var altOut = false
        var area = ""
        var fuelK: Int64?
        var wasOffRoute = false
        public init() {}

        public var airborne: Bool { offAt != nil && onAt == nil }

        public func flightJson() -> String {
            let d: [String: Any] = ["offAt": offAt.map { NSNumber(value: $0) } ?? NSNull(), "onAt": onAt.map { NSNumber(value: $0) } ?? NSNull(),
                                    "from": from, "log": landed.map { ["offAt": $0.offAt, "onAt": $0.onAt, "from": $0.from, "to": $0.to] }]
            return (try? JSONSerialization.data(withJSONObject: d)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        }
        public func restoreFlight(_ json: String?) {
            guard let json, let data = json.data(using: .utf8),
                  let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
            offAt = NavState.long(o["offAt"]); onAt = NavState.long(o["onAt"]); from = Extras.str(o["from"])
            landed = Extras.objs(o["log"]).compactMap { l in
                guard let off = NavState.long(l["offAt"]), let on = NavState.long(l["onAt"]) else { return nil }
                return Extras.LogEntry(offAt: off, onAt: on, from: Extras.str(l["from"]), to: Extras.str(l["to"]))
            }
            fuelK = nil
        }
        // Each id is the time it was raised: unique, and never the one the phone used last.
        func raise(_ now: Int64, _ a: Extras.Alert) { var x = a; x.id = now; x.at = now; last = x }
    }

    // One fix: the picture the phone would send for it.
    public static func step(_ route: RouteState, _ nav: RouteNav, _ fix: OwnFix, now: Int64, _ tr: Tracker) -> NavState {
        let pts = route.points
        let lat = fix.lat, lng = fix.lng
        let key = pts.map { "\($0.lat),\($0.lng)" }.joined(separator: ";")
        if key != tr.routeKey {
            tr.routeKey = key; tr.leg = -1; tr.outsideSince = nil; tr.offRoute = false; tr.soonFor = nil; tr.nextIdx = nil
        }
        let count = max(0, pts.count - 1)
        let trkMag = fix.trkTrue.map { mag(Double($0), nav.magVar) }
        var i = -1
        if count >= 1 {
            if tr.leg < 0 { tr.leg = snapLeg(pts, lat, lng); tr.legStartAt = now }
            let c = legByCone(pts, lat, lng, cur: tr.leg)
            if c >= 0 {
                if c != tr.leg { tr.leg = c; tr.legStartAt = now }
                tr.outsideSince = nil; tr.offRoute = false
            } else {
                if tr.outsideSince == nil { tr.outsideSince = now }
                if now - tr.outsideSince! >= unknownMs { tr.offRoute = true }
            }
            i = tr.offRoute ? -1 : tr.leg
        }
        var x = Extras()
        var next: NavState.Target?, dest: NavState.Target?, altPlan: Int?
        if i >= 0, i + 1 < pts.count {
            let n = pts[i + 1]
            let g = geo(lat, lng, n.lat, n.lng)
            let e = ete(g.dist, fix.gs)
            next = .init(name: n.name, distNm: r1(g.dist), brgMag: mag(g.brg, nav.magVar), eteSec: e, idx: i + 1,
                         etaUtc: e.map { fix.at + Int64($0) * 1000 }, brgTrue: jsRound(g.brg))
            var total = g.dist
            if i + 1 < pts.count - 1 { for k in (i + 1)..<(pts.count - 1) { total += geo(pts[k], pts[k + 1]).dist } }
            let de = ete(total, fix.gs)
            dest = .init(name: pts[pts.count - 1].name, distNm: r1(total), eteSec: de, etaUtc: de.map { fix.at + Int64($0) * 1000 })
            altPlan = i < nav.legs.count ? nav.legs[i].alt : nil
            let leg = geo(pts[i], n), to = geo(pts[i].lat, pts[i].lng, lat, lng)
            x.cdi = .init(crsMag: mag(leg.brg, nav.magVar), crsTrue: jsRound(leg.brg),
                          xteNm: r2(to.dist * sin((to.brg - leg.brg) * .pi / 180)))
            let now0 = i < nav.legs.count ? nav.legs[i].freq : ""
            var nx = "", at = ""
            if i + 1 < nav.legs.count {
                for j in (i + 1)..<nav.legs.count where !nav.legs[j].freq.isEmpty && nav.legs[j].freq != now0 {
                    nx = nav.legs[j].freq; at = pts[j].name; break
                }
            }
            if !now0.isEmpty || !nx.isEmpty { x.freq = .init(now: now0, next: nx, nextAt: at) }
        }
        x.nearest = nav.fields.map { ($0, geo(lat, lng, $0.lat, $0.lng)) }.sorted { $0.1.dist < $1.1.dist }.prefix(3).map { f, g in
            Extras.Field(icao: f.icao, name: f.name, brgMag: mag(g.brg, nav.magVar), distNm: r1(g.dist), eteSec: ete(g.dist, fix.gs))
        }
        trackFlight(nav, fix, now, tr)
        x.flight = tr.offAt.map { Extras.Flight(offAt: $0, onAt: tr.onAt) }
        var log: [Extras.LogEntry] = []
        for e in (tr.landed + nav.log).sorted(by: { $0.offAt > $1.offAt }) where !log.contains(where: { abs($0.offAt - e.offAt) < 120_000 }) {
            log.append(e)
        }
        x.log = Array(log.prefix(5))
        let every = nav.tune.fuelMin
        if tr.airborne, every > 0, let off = tr.offAt {
            x.fuel = .init(everyMin: every, nextAt: off + ((now - off) / (Int64(every) * 60_000) + 1) * Int64(every) * 60_000)
        }
        x.airspace = airspaceAhead(nav, lat, lng, fix.trkTrue, fix.gs, fix.alt)
        x.destFreq = nav.destFreq
        if var w = nav.wx { w.ageMin = nav.wxAt.map { Int(max(0, (now - $0) / 60_000)) }; x.wx = w }
        var msg = NavState(fix: true, t: fix.at, lat: lat, lng: lng, trkTrue: fix.trkTrue, trkMag: trkMag, gs: fix.gs, alt: fix.alt,
                           next: next, dest: dest, count: count, altPlan: altPlan, legStartAt: i >= 0 ? tr.legStartAt : nil,
                           offRoute: tr.offRoute, magVar: nav.magVar, extras: x)
        checkAlerts(msg, nav.tune, now, tr)
        msg.extras.alert = tr.last
        return msg
    }

    // One fix with no route: speed, altitude, track, and the flight times. Only in the air; on the
    // ground there is nothing to navigate, and the phone's picture (or its absence) is what shows.
    // nav: what the phone last sent, for its thresholds and areas. magVar nil: the track stays true.
    public static func free(_ nav: RouteNav?, magVar: Double?, _ fix: OwnFix, now: Int64, _ tr: Tracker) -> NavState? {
        var rn = nav ?? RouteNav()
        rn.magVar = magVar ?? 0; rn.legs = []
        var m = step(RouteState(points: []), rn, fix, now: now, tr)
        guard tr.airborne else { return nil }
        if magVar == nil { m.trkMag = nil; m.magVar = nil }
        return m
    }

    static func fieldAt(_ nav: RouteNav, _ lat: Double, _ lng: Double) -> String {
        guard let best = nav.fields.map({ ($0, geo(lat, lng, $0.lat, $0.lng).dist) }).min(by: { $0.1 < $1.1 }),
              best.1 <= nav.tune.logFieldNm else { return "" }
        return best.0.icao
    }

    static func trackFlight(_ nav: RouteNav, _ fix: OwnFix, _ now: Int64, _ tr: Tracker) {
        let t = nav.tune
        if tr.airborne, let off = tr.offAt, now - off > flightMaxMs { tr.offAt = nil; tr.onAt = nil }
        guard let gs = fix.gs else { return }
        if !tr.airborne {
            if gs >= t.takeoffKt { tr.offAt = now; tr.onAt = nil; tr.from = fieldAt(nav, fix.lat, fix.lng); tr.slowSince = nil }
            return
        }
        if gs < t.landingKt {
            if tr.slowSince == nil { tr.slowSince = now }
            if now - tr.slowSince! >= Int64(t.landingSec) * 1000 {
                tr.onAt = tr.slowSince
                tr.landed.insert(.init(offAt: tr.offAt!, onAt: tr.onAt!, from: tr.from, to: fieldAt(nav, fix.lat, fix.lng)), at: 0)
                if tr.landed.count > 20 { tr.landed.removeLast(tr.landed.count - 20) }
                tr.slowSince = nil
            }
        } else { tr.slowSince = nil }
    }

    public static func airspaceAhead(_ nav: RouteNav, _ lat: Double, _ lng: Double, _ trkTrue: Int?, _ gs: Int?, _ alt: Int?) -> Extras.Airspace? {
        let cands = nav.areas.filter { a in
            guard let alt else { return true }
            return Double(alt) >= (a.lo ?? 0) && Double(alt) <= (a.hi ?? .infinity)
        }
        if let a = cands.first(where: { inside($0.ring, lat, lng) }) { return .init(name: a.name, kind: a.kind, inSec: 0, h24: a.h24) }
        guard let trk = trkTrue, let gs, gs >= minEteKt else { return nil }
        let t = Double(trk) * .pi / 180
        var s = 10
        while s <= nav.tune.lookSec {
            let d = Double(gs) * Double(s) / 3600 / 60
            let pLat = lat + d * cos(t), pLng = lng + d * sin(t) / cos(lat * .pi / 180)
            if let a = cands.first(where: { inside($0.ring, pLat, pLng) }) { return .init(name: a.name, kind: a.kind, inSec: s, h24: a.h24) }
            s += 10
        }
        return nil
    }

    static func checkAlerts(_ m: NavState, _ t: RouteNav.Tune, _ now: Int64, _ tr: Tracker) {
        if m.offRoute && !tr.wasOffRoute { tr.raise(now, .init(id: 0, at: now, kind: "offRoute")) }
        tr.wasOffRoute = m.offRoute
        if let n = m.next, let idx = n.idx {
            if let prev = tr.nextIdx, idx > prev { tr.raise(now, .init(id: 0, at: now, kind: "wpNext", name: n.name)) }
            tr.nextIdx = idx
            if t.wpAheadSec > 0, let e = n.eteSec, e <= t.wpAheadSec, tr.soonFor != idx {
                tr.soonFor = idx
                tr.raise(now, .init(id: 0, at: now, kind: "wpSoon", name: n.name, sec: e))
            }
        }
        if tr.airborne, t.altDevFt > 0, let alt = m.alt, let plan = m.altPlan {
            let dev = alt - plan
            if abs(dev) > t.altDevFt {
                if tr.altSince == nil { tr.altSince = now }
                if !tr.altOut, now - tr.altSince! >= Int64(t.altDevSec) * 1000 {
                    tr.altOut = true
                    tr.raise(now, .init(id: 0, at: now, kind: "altDev", ft: jsRound(Double(dev) / 10) * 10))
                }
            } else { tr.altSince = nil; tr.altOut = false }
        } else { tr.altSince = nil; tr.altOut = false }
        if let ar = m.extras.airspace, ar.name != tr.area {
            tr.raise(now, .init(id: 0, at: now, kind: "airspace", name: ar.name, sec: ar.inSec))
        }
        tr.area = m.extras.airspace?.name ?? ""
        if tr.airborne, t.fuelMin > 0, let off = tr.offAt {
            let k = (now - off) / (Int64(t.fuelMin) * 60_000)
            if let prev = tr.fuelK, k > prev { tr.raise(now, .init(id: 0, at: now, kind: "fuel", min: Int(k) * t.fuelMin)) }
            tr.fuelK = k
        } else { tr.fuelK = tr.airborne ? nil : 0 }
    }
}
