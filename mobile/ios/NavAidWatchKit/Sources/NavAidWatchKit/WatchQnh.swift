import Foundation

// QNH on the watch face: the nearest current METAR's setting with its ICAO, in the unit of
// the iPhone's Settings.
// Two sources, the newer report wins: the iPhone's (docs/app/home-widget.js qnhPart, in the home
// snapshot the watch app keeps in the App Group) and the watch's own (QnhFeed, fetched by the
// watch face complication itself, so it keeps a setting without the iPhone). The same as the
// Pixel Watch's (Qnh.kt, QnhFeed.kt, QnhStore.kt).
public struct WatchQnh: Equatable {
    public let icao: String
    public let inHg: String
    // When the METAR was issued (ms), 0 when unknown.
    public let at: Int64
    // Past this the watch shows nothing rather than an old pressure.
    public static let maxAgeMs: Int64 = 90 * 60_000

    // Public: the watch face widget (another target) builds its preview from it.
    public init(icao: String, inHg: String, at: Int64 = 0) { self.icao = icao; self.inHg = inHg; self.at = at }

    // The iPhone's Settings -> Pressure unit, sent with its snapshot; inches until it says.
    public static func hPa(_ json: String?) -> Bool {
        guard let data = json?.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return false }
        return o["pressureUnit"] as? String == "hPa"
    }

    // The setting in that unit: "29.92" or "1013". Two decimals of inches give back the METAR's
    // whole hPa exactly (0.005 inHg is 0.17 hPa).
    public func short(hPa: Bool = false) -> String {
        guard hPa, let v = Double(inHg) else { return inHg }
        return String(Int((v * QnhFeed.hPaPerInHg).rounded()))
    }
    public func long(hPa: Bool = false) -> String { "QNH \(short(hPa: hPa)) \(icao)" }

    private struct Snap: Decodable {
        struct Q: Decodable { var icao: String?; var inHg: String?; var at: Double? }
        var qnh: Q?
    }

    public static func parse(_ json: String?, now: Int64) -> WatchQnh? {
        guard let data = json?.data(using: .utf8),
              let q = (try? JSONDecoder().decode(Snap.self, from: data))?.qnh,
              let icao = q.icao, !icao.isEmpty, let inHg = q.inHg, !inHg.isEmpty,
              now - Int64(q.at ?? 0) <= maxAgeMs else { return nil }
        return WatchQnh(icao: icao, inHg: inHg, at: Int64(q.at ?? 0))
    }

    // The ICAO the iPhone last took its setting from, however old: a stand-in for where it was.
    static func phoneIcao(_ json: String?) -> String? {
        guard let data = json?.data(using: .utf8) else { return nil }
        return (try? JSONDecoder().decode(Snap.self, from: data))?.qnh?.icao
    }

    // The newer of two reports (either may be missing).
    public static func newer(_ a: WatchQnh?, _ b: WatchQnh?) -> WatchQnh? {
        guard let a else { return b }
        guard let b else { return a }
        return b.at > a.at ? b : a
    }

    // The watch's own value, as kept between fetches.
    public var ownJson: String { "{\"icao\":\"\(icao)\",\"inHg\":\"\(inHg)\",\"at\":\(at)}" }
    public static func fromOwn(_ s: String?, now: Int64) -> WatchQnh? {
        guard let data = s?.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let icao = o["icao"] as? String, !icao.isEmpty, let inHg = o["inHg"] as? String, !inHg.isEmpty,
              let at = (o["at"] as? NSNumber)?.int64Value, now - at <= maxAgeMs else { return nil }
        return WatchQnh(icao: icao, inHg: inHg, at: at)
    }
}

public struct QnhPos: Equatable {
    public let lat: Double
    public let lng: Double
    public init(lat: Double, lng: Double) { self.lat = lat; self.lng = lng }
}

public struct QnhFix: Equatable {
    public let lat: Double
    public let lng: Double
    public let at: Int64
    public init(lat: Double, lng: Double, at: Int64) { self.lat = lat; self.lng = lng; self.at = at }
}

// The watch's own QNH: the nearest station with a current METAR in the weather file the iPhone
// app reads too (wx-data/wx.json, refreshed by a GitHub Action), to where the watch last was.
// The phone's rules (docs/app/watch-extras.js qnhNear): a report older than 75 minutes, or
// outside 900..1100 hPa, is a gap, not a setting.
public enum QnhFeed {
    public static let url = URL(string: "https://raw.githubusercontent.com/msupino/NavigationApp/wx-data/wx.json")!
    public static let staleMs: Int64 = 75 * 60_000          // the phone's wxStaleAfterMin
    public static let fixMaxAgeMs: Int64 = 6 * 3_600_000     // an older fix says little about where the watch is
    static let hPaPerInHg = 33.8639

    private struct Station { let icao: String; let pos: QnhPos; let hPa: Double?; let at: Int64? }

    private static func stations(_ json: Data?) -> [Station] {
        guard let json, let o = (try? JSONSerialization.jsonObject(with: json)) as? [String: Any],
              let all = o["stations"] as? [String: Any] else { return [] }
        return all.compactMap { icao, v in
            guard let m = (v as? [String: Any])?["metar"] as? [String: Any],
                  let lat = (m["lat"] as? NSNumber)?.doubleValue, let lon = (m["lon"] as? NSNumber)?.doubleValue else { return nil }
            let obs = (m["obsTime"] as? NSNumber)?.int64Value
            return Station(icao: icao.uppercased(), pos: QnhPos(lat: lat, lng: lon),
                           hPa: (m["altim"] as? NSNumber)?.doubleValue, at: obs.map { $0 * 1000 })
        }
    }

    // Good enough to rank stations a few dozen miles apart.
    private static func dist(_ a: QnhPos, _ b: QnhPos) -> Double {
        let dLng = (a.lng - b.lng) * cos((a.lat + b.lat) / 2 * .pi / 180)
        return (a.lat - b.lat) * (a.lat - b.lat) + dLng * dLng
    }

    public static func nearest(_ json: Data?, pos: QnhPos, now: Int64) -> WatchQnh? {
        let best = stations(json)
            .filter { s in
                guard let h = s.hPa, let at = s.at else { return false }
                return h >= 900 && h <= 1100 && now - at <= staleMs
            }
            .min { dist($0.pos, pos) < dist($1.pos, pos) }
        guard let best, let h = best.hPa, let at = best.at else { return nil }
        return WatchQnh(icao: best.icao, inHg: String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), h / hPaPerInHg), at: at)
    }

    public static func stationPos(_ json: Data?, icao: String?) -> QnhPos? {
        let k = (icao ?? "").trimmingCharacters(in: .whitespaces).uppercased()
        guard !k.isEmpty else { return nil }
        return stations(json).first { $0.icao == k }?.pos
    }

    // Where the watch is, best guess first: its last fix (its own GPS, or the iPhone's position in
    // flight) while recent; else the station the iPhone last took its QNH from; else the home base.
    public static func position(_ json: Data?, fix: QnhFix?, phoneIcao: String?, homeIcao: String?, now: Int64) -> QnhPos? {
        if let fix, now - fix.at <= fixMaxAgeMs { return QnhPos(lat: fix.lat, lng: fix.lng) }
        return stationPos(json, icao: phoneIcao) ?? stationPos(json, icao: homeIcao)
    }
}

// The watch's own QNH, kept in the App Group between fetches, and where the watch last was.
// The watch app writes fixes (its GPS, the iPhone's position); the QNH complication fetches.
public struct QnhStore {
    let d: UserDefaults
    public init(defaults: UserDefaults) { d = defaults }
    // Not more often than this: the file itself is refreshed about every 10 minutes.
    static let minFetchMs: Int64 = 10 * 60_000
    private static let ownKey = "qnhOwn", fetchedKey = "qnhFetchedAt"
    private static let latKey = "qnhFixLat", lngKey = "qnhFixLng", fixAtKey = "qnhFixAt"

    public var fix: QnhFix? {
        guard d.object(forKey: Self.fixAtKey) != nil else { return nil }
        return QnhFix(lat: d.double(forKey: Self.latKey), lng: d.double(forKey: Self.lngKey),
                      at: Int64(d.double(forKey: Self.fixAtKey)))
    }

    // Written at most once a minute.
    public func saveFix(lat: Double, lng: Double, at: Int64) {
        if let f = fix, at - f.at < 60_000 { return }
        d.set(lat, forKey: Self.latKey); d.set(lng, forKey: Self.lngKey); d.set(Double(at), forKey: Self.fixAtKey)
    }

    public func own(now: Int64) -> WatchQnh? { WatchQnh.fromOwn(d.string(forKey: Self.ownKey), now: now) }

    public func due(now: Int64) -> Bool { now - Int64(d.double(forKey: Self.fetchedKey)) >= Self.minFetchMs }

    // A fetched weather file: keeps the setting nearest to where the watch is, and returns it.
    @discardableResult
    public func take(_ json: Data, snapshot: String?, now: Int64) -> WatchQnh? {
        d.set(Double(now), forKey: Self.fetchedKey)
        var home: String? = nil
        if let data = snapshot?.data(using: .utf8),
           let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
           let h = o["home"] as? [String: Any] { home = h["icao"] as? String }
        guard let pos = QnhFeed.position(json, fix: fix, phoneIcao: WatchQnh.phoneIcao(snapshot), homeIcao: home, now: now),
              let v = QnhFeed.nearest(json, pos: pos, now: now) else { return nil }
        d.set(v.ownJson, forKey: Self.ownKey)
        return v
    }

    // Fetch and take, over whatever connection the watch has (Wi-Fi, LTE or the iPhone's).
    public func refresh(snapshot: String?, now: Int64) async {
        guard due(now: now) else { return }
        var req = URLRequest(url: URL(string: QnhFeed.url.absoluteString + "?_=\(now)")!)
        req.timeoutInterval = 8
        req.cachePolicy = .reloadIgnoringLocalCacheData
        guard let r = try? await URLSession.shared.data(for: req),
              (r.1 as? HTTPURLResponse)?.statusCode == 200 else { return }
        take(r.0, snapshot: snapshot, now: now)
    }
}
