import Foundation

// The extra pages' figures and the alerts, as the phone sends them (docs/app/watch-extras.js).
// A port of the Pixel Watch app's NavState.kt extras and Alerts.kt.
public struct Extras: Equatable {
    // The course needle: the leg's desired track, and the cross-track distance (+ = right of it).
    public struct Cdi: Equatable { public var crsMag: Int?; public var crsTrue: Int?; public var xteNm: Double
        public init(crsMag: Int?, crsTrue: Int?, xteNm: Double) { self.crsMag = crsMag; self.crsTrue = crsTrue; self.xteNm = xteNm } }
    // This leg's frequency, and the next change ahead with the waypoint it comes at.
    public struct Freq: Equatable { public var now: String; public var next: String; public var nextAt: String
        public init(now: String, next: String, nextAt: String) { self.now = now; self.next = next; self.nextAt = nextAt } }
    public struct DestFreq: Equatable { public var twr: String; public var atis: String
        public init(twr: String, atis: String) { self.twr = twr; self.atis = atis } }
    // The destination's METAR, as the phone read it; below = past the pilot's minimums.
    public struct Wx: Equatable {
        public var dirMag: Int?; public var kt: Int?; public var gust: Int?; public var visKm: Double?; public var ceilFt: Int?
        public var rwy: String?; public var xwKt: Int?; public var xwSide: String; public var below: Bool; public var ageMin: Int?
        public init(dirMag: Int?, kt: Int?, gust: Int?, visKm: Double?, ceilFt: Int?, rwy: String?, xwKt: Int?,
                    xwSide: String, below: Bool, ageMin: Int?) {
            self.dirMag = dirMag; self.kt = kt; self.gust = gust; self.visKm = visKm; self.ceilFt = ceilFt
            self.rwy = rwy; self.xwKt = xwKt; self.xwSide = xwSide; self.below = below; self.ageMin = ageMin
        }
    }
    public struct Field: Equatable { public var icao: String; public var name: String; public var brgMag: Int?; public var distNm: Double; public var eteSec: Int?
        public init(icao: String, name: String, brgMag: Int?, distNm: Double, eteSec: Int?) {
            self.icao = icao; self.name = name; self.brgMag = brgMag; self.distNm = distNm; self.eteSec = eteSec } }
    public struct Flight: Equatable { public var offAt: Int64; public var onAt: Int64?
        public init(offAt: Int64, onAt: Int64?) { self.offAt = offAt; self.onAt = onAt } }
    public struct LogEntry: Equatable { public var offAt: Int64; public var onAt: Int64; public var from: String; public var to: String
        public init(offAt: Int64, onAt: Int64, from: String, to: String) { self.offAt = offAt; self.onAt = onAt; self.from = from; self.to = to } }
    public struct Fuel: Equatable { public var everyMin: Int; public var nextAt: Int64
        public init(everyMin: Int, nextAt: Int64) { self.everyMin = everyMin; self.nextAt = nextAt } }
    // inSec 0: inside it now.
    public struct Airspace: Equatable { public var name: String; public var kind: String; public var inSec: Int; public var h24: Bool
        public init(name: String, kind: String, inSec: Int, h24: Bool) { self.name = name; self.kind = kind; self.inSec = inSec; self.h24 = h24 } }
    // kind: wpSoon, wpNext, altDev, offRoute, airspace, fuel. A new id buzzes the watch once.
    public struct Alert: Equatable {
        public var id: Int64; public var at: Int64; public var kind: String
        public var name: String?; public var ft: Int?; public var sec: Int?; public var min: Int?
        public init(id: Int64, at: Int64, kind: String, name: String? = nil, ft: Int? = nil, sec: Int? = nil, min: Int? = nil) {
            self.id = id; self.at = at; self.kind = kind; self.name = name; self.ft = ft; self.sec = sec; self.min = min
        }
    }

    public var cdi: Cdi?
    public var freq: Freq?
    public var destFreq: DestFreq?
    public var wx: Wx?
    public var nearest: [Field]
    public var flight: Flight?
    public var log: [LogEntry]
    public var fuel: Fuel?
    public var airspace: Airspace?
    public var alert: Alert?

    public init(cdi: Cdi? = nil, freq: Freq? = nil, destFreq: DestFreq? = nil, wx: Wx? = nil, nearest: [Field] = [],
                flight: Flight? = nil, log: [LogEntry] = [], fuel: Fuel? = nil, airspace: Airspace? = nil, alert: Alert? = nil) {
        self.cdi = cdi; self.freq = freq; self.destFreq = destFreq; self.wx = wx; self.nearest = nearest
        self.flight = flight; self.log = log; self.fuel = fuel; self.airspace = airspace; self.alert = alert
    }

    static func str(_ v: Any?) -> String { (v as? String) ?? "" }
    static func obj(_ v: Any?) -> [String: Any]? { v as? [String: Any] }
    static func objs(_ v: Any?) -> [[String: Any]] { (v as? [Any])?.compactMap { $0 as? [String: Any] } ?? [] }

    static func parse(_ o: [String: Any]) -> Extras {
        typealias N = NavState
        var e = Extras()
        if let c = obj(o["cdi"]), let x = N.dbl(c["xteNm"]) { e.cdi = Cdi(crsMag: N.int(c["crsMag"]), crsTrue: N.int(c["crsTrue"]), xteNm: x) }
        if let f = obj(o["freq"]) {
            let v = Freq(now: str(f["now"]), next: str(f["next"]), nextAt: str(f["nextAt"]))
            if !v.now.isEmpty || !v.next.isEmpty { e.freq = v }
        }
        if let d = obj(o["destFreq"]) {
            let v = DestFreq(twr: str(d["twr"]), atis: str(d["atis"]))
            if !v.twr.isEmpty || !v.atis.isEmpty { e.destFreq = v }
        }
        if let w = obj(o["wx"]) {
            let rwy = str(w["rwy"])
            e.wx = Wx(dirMag: N.int(w["dirMag"]), kt: N.int(w["kt"]), gust: N.int(w["gust"]), visKm: N.dbl(w["visKm"]),
                      ceilFt: N.int(w["ceilFt"]), rwy: rwy.isEmpty ? nil : rwy, xwKt: N.int(w["xwKt"]),
                      xwSide: str(w["xwSide"]), below: (w["below"] as? Bool) ?? false, ageMin: N.int(w["ageMin"]))
        }
        e.nearest = objs(o["nearest"]).compactMap { f in
            guard let d = N.dbl(f["distNm"]), !str(f["icao"]).isEmpty else { return nil }
            return Field(icao: str(f["icao"]), name: str(f["name"]), brgMag: N.int(f["brgMag"]), distNm: d, eteSec: N.int(f["eteSec"]))
        }
        if let f = obj(o["flight"]), let off = N.long(f["offAt"]) { e.flight = Flight(offAt: off, onAt: N.long(f["onAt"])) }
        e.log = objs(o["log"]).compactMap { l in
            guard let off = N.long(l["offAt"]), let on = N.long(l["onAt"]) else { return nil }
            return LogEntry(offAt: off, onAt: on, from: str(l["from"]), to: str(l["to"]))
        }
        if let f = obj(o["fuel"]), let at = N.long(f["nextAt"]) { e.fuel = Fuel(everyMin: N.int(f["everyMin"]) ?? 0, nextAt: at) }
        if let a = obj(o["airspace"]), !str(a["name"]).isEmpty {
            e.airspace = Airspace(name: str(a["name"]), kind: str(a["kind"]), inSec: N.int(a["inSec"]) ?? 0, h24: (a["h24"] as? Bool) ?? false)
        }
        if let a = obj(o["alert"]), let id = N.long(a["id"]), let at = N.long(a["at"]), !str(a["kind"]).isEmpty {
            let name = str(a["name"])
            e.alert = Alert(id: id, at: at, kind: str(a["kind"]), name: name.isEmpty ? nil : name,
                            ft: N.int(a["ft"]), sec: N.int(a["sec"]), min: N.int(a["min"]))
        }
        return e
    }
}

// The alerts on the wrist: the phone decides WHEN; the watch buzzes once per id and words it.
public enum Alerts {
    // Older than this when it arrives: news no more, no buzz.
    public static let freshMs: Int64 = 60_000
    // How long the banner stays over the pages.
    public static let bannerMs: Int64 = 8_000

    // A new alert (its id differs from the last one buzzed -- the phone's ids restart with the
    // app), and still fresh.
    public static func shouldBuzz(_ a: Extras.Alert?, lastId: Int64?, now: Int64) -> Bool {
        guard let a = a else { return false }
        return a.id != lastId && now - a.at >= 0 && now - a.at <= freshMs
    }

    public static func bannerShown(_ a: Extras.Alert?, now: Int64) -> Bool {
        guard let a = a else { return false }
        return now - a.at >= 0 && now - a.at <= bannerMs
    }

    // Warnings (airspace, altitude, off route) buzz harder than reminders.
    public static func urgent(_ a: Extras.Alert) -> Bool { a.kind == "airspace" || a.kind == "altDev" || a.kind == "offRoute" }

    public static func text(_ a: Extras.Alert, _ l: L10n) -> String {
        let name = Fmt.name(a.name ?? "")
        switch a.kind {
        case "wpSoon": return l.alertWpSoon(name, Fmt.ltr(Fmt.ete(a.sec)))
        case "wpNext": return l.alertWpNext(name)
        case "altDev": let ft = a.ft ?? 0; return ft >= 0 ? l.alertAltHigh(ft) : l.alertAltLow(-ft)
        case "offRoute": return l.offRoute
        case "airspace": return (a.sec ?? 0) <= 0 ? l.alertAirspaceInside(name) : l.alertAirspaceAhead(name, Fmt.ltr(Fmt.ete(a.sec)))
        case "fuel": return l.alertFuel(a.min ?? 0)
        default: return ""
        }
    }

    // The command the Nearest page sends the phone.
    // at: the watch's time (ms); the phone drops a command over a minute old (delivered late).
    public static func directJson(_ icao: String, at: Int64 = Int64(Date().timeIntervalSince1970 * 1000)) -> String {
        let d = try? JSONSerialization.data(withJSONObject: ["cmd": "direct", "icao": icao, "at": at] as [String: Any], options: [.sortedKeys])
        return d.flatMap { String(data: $0, encoding: .utf8) } ?? ""
    }
}

extension Fmt {
    public static let cdiFullNm = 2.0

    // The cross-track distance, unsigned, with the side the aircraft is on: "0.4 NM R" / "1.2 NM L".
    public static func xte(_ nm: Double) -> String {
        let a = abs(nm)
        if a < 0.05 { return "0.0 NM" }
        let v = a < 10 ? String(format: "%.1f", a) : String(Int(a.rounded()))
        return v + " NM " + (nm > 0 ? "R" : "L")
    }

    // A run of figures and Latin codes kept left to right inside a Hebrew line (U+2066 LRI ..
    // U+2069 PDI): "275°/12G22", "26 · 6 kt L".
    public static func ltr(_ s: String) -> String { "\u{2066}" + s + "\u{2069}" }

    // Visibility in km: "10+ km" from 10 up, whole km above 1, tenths below.
    public static func vis(_ km: Double) -> String {
        if km >= 10 { return "10+ km" }
        if km >= 1 { return String(Int(km.rounded())) + " km" }
        return String(format: "%.1f km", km)
    }

    // Where the needle sits, -1 (full left) .. 1 (full right): it shows where the COURSE is, so
    // right of the leg it swings left.
    public static func needle(_ xteNm: Double, fullNm: Double = cdiFullNm) -> Double {
        min(1, max(-1, -xteNm / fullNm))
    }

    // METAR wind, magnetic: "270°/12G22", "VRB/04", "CALM".
    public static func wind(_ dir: Int?, _ kt: Int?, _ gust: Int?) -> String {
        guard let k = kt else { return "--" }
        if k == 0 { return "CALM" }
        return (dir.map { heading($0) + "°" } ?? "VRB") + "/" + String(format: "%02d", k) + (gust.map { "G\($0)" } ?? "")
    }

    // A duration as h:mm ("1:07"), for flight times.
    public static func hm(_ ms: Int64) -> String {
        let m = Int(max(0, ms) / 60_000)
        return String(format: "%d:%02d", m / 60, m % 60)
    }
}
