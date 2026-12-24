// The home-screen widget's data and words (#3226), shared by the app (which saves the snapshot)
// and the widget extension (which draws it). The snapshot comes from docs/app/home-widget.js
// through NavAidHomeWidgetPlugin (App/AppDelegate.swift) and is kept in the App Group's
// UserDefaults, the one place both can read. Words in the app's language (the snapshot's
// `lang`), the app's own labels -- the same lines as Android's HomeWidgetText.java.
import Foundation

enum HomeWidgetStore {
    static let group = "group.org.supino.navaid"
    static let key = "homeWidget"
    static let kind = "NavAidHome"
    static func read() -> HomeWidgetSnapshot {
        guard let s = UserDefaults(suiteName: group)?.string(forKey: key), let data = s.data(using: .utf8),
              let snap = try? JSONDecoder().decode(HomeWidgetSnapshot.self, from: data) else { return HomeWidgetSnapshot() }
        return snap
    }
    static func raw() -> String? { UserDefaults(suiteName: group)?.string(forKey: key) }
    static func write(_ json: String) {
        UserDefaults(suiteName: group)?.set(json, forKey: key)
    }
}

struct HomeWidgetSnapshot: Codable {
    struct Wind: Codable { var dir: Double?; var kt: Double?; var gust: Double? }
    struct Home: Codable {
        var icao: String
        var name: String?
        var state: String?
        var until: String?
        var opens: String?
        var wind: Wind?
        var ceilFt: Double?
        var below: Bool?
        var notams: Int?
        // The opening hours worked out ahead by the app (home-widget.js), when the METAR was
        // issued, and what the widget needs to read the feeds itself.
        var hours: [Hours]?
        var hoursTo: Double?
        var wxAt: Double?
        var check: Check?
        var near: Near?
        var qnh: Double?
        // The forecast wind at the home base: [t, dir, kt, gust] by the hour.
        var fc: [[Double?]]?
    }
    // The nearest airfield's weather, for a home base without a METAR.
    struct Near: Codable { var icao: String; var wind: Wind?; var ceilFt: Double?; var qnh: Double?; var wxAt: Double? }
    struct Hours: Codable { var t: Double; var state: String?; var until: String?; var opens: String? }
    struct Check: Codable {
        var magVar: Double?; var ends: [Double]?; var minCeilFt: Double?; var minVisKm: Double?
        var maxXwKt: Double?; var wxMaxAgeMin: Double?; var seen: [String]?; var qnhUnit: String?
    }
    struct Route: Codable { var title: String; var etd: String?; var notams: Int? }
    var lang: String? = "en"
    var at: Double? = 0
    var home: Home? = nil
    var route: Route? = nil
    // Set by at(), not in the JSON: nothing current at the home base or near it; the airfields the
    // wind and the ceiling and QNH are from, when not the home base; and whether the wind is the
    // home base's forecast.
    var wxOld = false
    var windFrom: String?
    var airFrom: String?
    var windForecast = false
    private enum CodingKeys: String, CodingKey { case lang, at, home, route }
}

// The snapshot read at another time than it was made: the app may have been closed for hours.
extension HomeWidgetSnapshot {
    private func gone(_ wxAt: Double?) -> Double? {
        guard let a = wxAt, a > 0, let m = home?.check?.wxMaxAgeMin, m > 0 else { return nil }
        return a + m * 60_000
    }

    // The verdict of the last change before `date` (past the end of the hours worked out ahead: not
    // known, never a stale "Open"), and no weather past its age. Same as HomeWidgetData.java. A
    // snapshot from an older app carries neither and stands as it is.
    func at(_ date: Date) -> HomeWidgetSnapshot {
        let now = (date.timeIntervalSince1970 * 1000).rounded()
        var s = self
        if let hours = home?.hours, !hours.isEmpty {
            let h = now > (home?.hoursTo ?? 0) ? nil : hours.last { $0.t <= now }
            s.home?.state = h?.state; s.home?.until = h?.until; s.home?.opens = h?.opens
        }
        // The home base's own METAR while it is current; else the nearest airfield's, under its own
        // code and never judged against the minima; else said to be missing.
        if let h = home, h.check != nil, !(gone(h.wxAt).map { now < $0 } ?? false) {
            let near = (gone(h.near?.wxAt).map { now < $0 } ?? false) ? h.near : nil
            // The wind stays the home base's own: its forecast. QNH and ceiling have none to take: the
            // nearest airfield's. Its wind only without a forecast.
            let fc = HomeWidgetRefresh.forecastAt(h.fc, now: now)
            s.home?.wind = fc.map { Wind(dir: $0[1], kt: $0[2], gust: $0.count > 3 ? $0[3] : nil) } ?? near?.wind
            s.home?.ceilFt = near?.ceilFt; s.home?.qnh = near?.qnh; s.home?.below = false
            s.airFrom = near?.icao
            s.windFrom = fc == nil ? near?.icao : nil
            s.windForecast = fc != nil
            s.wxOld = near == nil && fc == nil
        }
        return s
    }

    // When the picture changes by itself after `date`: the timeline's entries.
    func changes(after date: Date) -> [Date] {
        let now = date.timeIntervalSince1970 * 1000
        var all = (home?.hours ?? []).map { $0.t }
        if !all.isEmpty, let to = home?.hoursTo { all.append(to + 1) }
        for g in [gone(home?.wxAt), gone(home?.near?.wxAt)] { if let g { all.append(g) } }
        // Each forecast hour takes over half way from the one before.
        all += (home?.fc ?? []).compactMap { $0.first.flatMap { $0 }.map { $0 - 30 * 60_000 } }
        return Array(Set(all.filter { $0 > now })).sorted().map { Date(timeIntervalSince1970: $0 / 1000) }
    }
}

// The widget with the app closed: the home base's weather and NOTAMs worked out from the two
// public feeds the app reads, into the snapshot the app last saved. The app's rules
// (watch-extras.js wxOf, ui.js notamIsNew), as HomeWidgetRefresh.java; held to the same answers by
// mobile/testdata/home-widget-cases.json. Nothing about the pilot is sent: the files are the same
// for everyone.
enum HomeWidgetRefresh {
    static let wxURL = "https://raw.githubusercontent.com/msupino/NavigationApp/wx-data/wx.json"
    static let notamURL = "https://raw.githubusercontent.com/msupino/NavigationApp/notam-data/notam.json"

    static func num(_ v: Any?) -> Double? {
        if let n = v as? NSNumber { return n.doubleValue }
        return (v as? String).flatMap(Double.init)
    }
    private static func orNull(_ v: Double?) -> Any { if let v { return v }; return NSNull() }
    // JavaScript's Math.round (a half goes up), which the app uses.
    static func round(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

    static func weather(_ home: inout [String: Any], metar: [String: Any], check: [String: Any]) {
        let kt = num(metar["wspd"]).map(round), gust = num(metar["wgst"]).map(round)
        let dir: Double? = num(metar["wdir"]).map {
            let d = round($0 + (num(check["magVar"]) ?? 0)).truncatingRemainder(dividingBy: 360)
            return d < 0 ? d + 360 : d
        }
        var ceil: Double?
        for l in metar["clouds"] as? [[String: Any]] ?? [] {
            guard let base = num(l["base"]), ["BKN", "OVC", "VV"].contains(l["cover"] as? String ?? "") else { continue }
            if ceil == nil || base < ceil! { ceil = base }
        }
        var vis = num(metar["visib"])
        if vis == nil, let s = metar["visib"] as? String {
            vis = Double(s.trimmingCharacters(in: .whitespaces).prefix { $0.isNumber || $0 == "." })
        }
        // The crosswind on the end a pilot would use: the most headwind.
        var cross: Double?
        if let dir, let kt {
            let s = max(kt, gust ?? 0)
            var best = -Double.infinity
            for end in check["ends"] as? [Any] ?? [] {
                guard let hdg = num(end) else { continue }
                let off = (dir - hdg) * .pi / 180
                if s * cos(off) > best { best = s * cos(off); cross = round(abs(s * sin(off))) }
            }
        }
        if let kt { home["wind"] = ["dir": orNull(dir), "kt": kt, "gust": orNull(gust)] as [String: Any] } else { home["wind"] = NSNull() }
        home["ceilFt"] = orNull(ceil)
        let low = ceil.flatMap { c in num(check["minCeilFt"]).map { c < $0 } } ?? false
        let murky = vis.flatMap { v in num(check["minVisKm"]).map { v < $0 } } ?? false
        let across = cross.flatMap { x in num(check["maxXwKt"]).map { x > $0 } } ?? false
        home["below"] = low || murky || across
        home["qnh"] = orNull(num(metar["altim"]).flatMap { $0 >= 900 && $0 <= 1100 ? $0 : nil })
        let obs = num(metar["obsTime"]) ?? 0
        home["wxAt"] = obs > 0 ? orNull(obs * 1000) : NSNull()
    }

    // The first of the home base's neighbours (nearest first) with a METAR younger than the limit.
    static func nearestCurrent(_ stations: [String: Any], near: [String], maxAgeMin: Double, now: Double) -> String? {
        near.first { k in
            guard let metar = (stations[k] as? [String: Any])?["metar"] as? [String: Any], let obs = num(metar["obsTime"]), obs > 0 else { return false }
            return now < obs * 1000 + maxAgeMin * 60_000
        }
    }

    // The forecast hour nearest to now; none within an hour and a half, nil.
    static func forecastAt(_ rows: [[Double?]]?, now: Double) -> [Double?]? {
        var best: [Double?]?
        var gap = 90 * 60_000.0
        for r in rows ?? [] {
            guard r.count >= 3, let t = r[0], r[2] != nil, abs(t - now) < gap else { continue }
            gap = abs(t - now); best = r
        }
        return best
    }

    private static func time(_ v: Any?) -> Double? {
        guard let s = v as? String else { return nil }
        let f = ISO8601DateFormatter()
        if let d = f.date(from: s) { return d.timeIntervalSince1970 * 1000 }
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s).map { $0.timeIntervalSince1970 * 1000 }
    }

    // In force at the field and not read yet. seen nil: none was ever read here, so none is new.
    static func newNotams(_ list: [[String: Any]], icao: String, seen: [String]?, now: Double) -> Int {
        guard let seen else { return 0 }
        let read = Set(seen)
        return list.filter { n in
            guard let id = n["id"] as? String, !id.isEmpty, !read.contains(id),
                  (n["icao"] as? String ?? "").uppercased() == icao else { return false }
            if let s = time(n["start"]), s > now { return false }
            if let e = time(n["end"]), e < now { return false }
            return true
        }.count
    }

    // The snapshot with what the feeds say now. A feed that did not come changes nothing; the
    // "updated" time moves only when both did. nil: nothing to refresh.
    static func merge(_ json: String, wx: Data?, notams: Data?, now: Double) -> String? {
        func object(_ d: Data?) -> [String: Any]? { d.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any] }
        guard var o = object(json.data(using: .utf8)), var home = o["home"] as? [String: Any],
              let check = home["check"] as? [String: Any] else { return nil }
        let icao = (home["icao"] as? String ?? "").uppercased()
        var gotWx = false, gotNotams = false
        if let stations = object(wx)?["stations"] as? [String: Any] {
            if let metar = (stations[icao] as? [String: Any])?["metar"] as? [String: Any] { weather(&home, metar: metar, check: check) }
            if let k = nearestCurrent(stations, near: check["near"] as? [String] ?? [], maxAgeMin: num(check["wxMaxAgeMin"]) ?? 0, now: now),
               let metar = (stations[k] as? [String: Any])?["metar"] as? [String: Any] {
                var near: [String: Any] = ["icao": k]
                weather(&near, metar: metar, check: check)
                near["below"] = nil       // the minima are for the home base's own weather
                home["near"] = near
            } else { home["near"] = NSNull() }
            gotWx = true
        }
        if let list = object(notams)?["notams"] as? [[String: Any]] {
            home["notams"] = newNotams(list, icao: icao, seen: check["seen"] as? [String], now: now)
            gotNotams = true
        }
        guard gotWx || gotNotams else { return nil }
        o["home"] = home
        if gotWx && gotNotams { o["at"] = now }
        return (try? JSONSerialization.data(withJSONObject: o)).flatMap { String(data: $0, encoding: .utf8) }
    }
}

struct HomeWidgetText {
    let s: HomeWidgetSnapshot
    // When it is shown: an "updated" time from another day names the day.
    var now = Date()
    private var he: Bool { s.lang == "he" }
    // Hebrew: a Latin or number run (a code, a time, "1800 ft") is isolated (LRI..PDI) so it
    // keeps its own order, and the line is marked right to left even when it starts with a code.
    // Same as HomeWidgetText.java.
    private func iso(_ x: String) -> String { he ? "\u{2066}" + x + "\u{2069}" : x }
    private func rtl(_ x: String?) -> String? { x.map { he ? "\u{200F}" + $0 : $0 } }

    private func from(_ icao: String?) -> String { icao.map { iso($0) + ": " } ?? "" }
    var title: String {
        guard let h = s.home else { return rtl(he ? "הגדירו שדה בית בפרטי טייס" : "Set a home base in Pilot details")! }
        if let n = h.name, !n.isEmpty, n != h.icao { return rtl(iso(h.icao) + " · " + n)! }
        return rtl(iso(h.icao))!
    }
    var status: String? {
        guard let h = s.home else { return nil }
        switch h.state {
        case "open": return rtl(h.until.map { (he ? "פתוח עד " : "Open until ") + iso($0) } ?? (he ? "פתוח" : "Open"))
        case "closed": return rtl(h.opens.map { (he ? "סגור · נפתח ב-" : "Closed · opens ") + iso($0) } ?? (he ? "סגור" : "Closed"))
        default: return rtl(he ? "שעות הפעילות לא ידועות" : "Hours not known")
        }
    }
    // The watch's small spaces (NavAidWatchWidgets): a word for the circular complication, one
    // line for the inline one.
    var short: String {
        switch s.home?.state {
        case "open": return he ? "פתוח" : "OPEN"
        case "closed": return he ? "סגור" : "CLSD"
        default: return "--"
        }
    }
    // One line, as the Pixel watch's long complication (HomeGlance.long): ICAO · status.
    var inline: String {
        guard let h = s.home else { return "" }
        let st = (status ?? "").replacingOccurrences(of: "\u{200F}", with: "")
        return rtl(iso(h.icao) + " · " + st) ?? ""
    }

    // The large complication: the Pixel watch tile's lines (HomeGlance.lines) -- title, open or
    // closed, wind, ceiling (apart: one line does not fit a watch), below minima else new NOTAMs,
    // and when the phone made it.
    enum Tone { case title, open, closed, unknown, text, warn, dim }
    struct WatchLine: Hashable { let text: String; let tone: Tone }
    var watchLines: [WatchLine] {
        guard let h = s.home else { return [] }
        var out = [WatchLine(text: title, tone: .title)]
        if let st = status { out.append(WatchLine(text: st, tone: isOpen == true ? .open : isOpen == false ? .closed : .unknown)) }
        if s.wxOld, let w = weather { out.append(WatchLine(text: w, tone: .unknown)) }
        if let kt = h.wind?.kt {
            let dir = h.wind?.dir.map { String(format: "%03d°", Int($0.rounded())) } ?? "VRB"
            var spd = String(Int(kt.rounded()))
            if let g = h.wind?.gust { spd += "G" + String(Int(g.rounded())) }
            out.append(WatchLine(text: rtl(from(s.windFrom) + (s.windForecast ? (he ? "תחזית " : "Forecast ") : (he ? "רוח " : "Wind ")) + iso(dir + " " + spd + " kt"))!, tone: .text))
        }
        if let c = h.ceilFt {
            out.append(WatchLine(text: rtl(from(s.airFrom) + (he ? "תקרה " : "Ceiling ") + iso(String(Int(c.rounded())) + " ft"))!, tone: .text))
        }
        if let w = warning { out.append(WatchLine(text: w, tone: .warn)) }
        else if let n = homeNotams { out.append(WatchLine(text: n, tone: .warn)) }
        if let at = s.at, at > 0 { out.append(WatchLine(text: updated, tone: .dim)) }
        return out
    }
    var isOpen: Bool? { s.home?.state == "open" ? true : s.home?.state == "closed" ? false : nil }
    var weather: String? {
        if s.home != nil, s.wxOld { return rtl(he ? "אין מזג אוויר עדכני" : "No current weather") }
        guard let h = s.home, let kt = h.wind?.kt else { return nil }
        let dir = h.wind?.dir.map { String(format: "%03d°", Int($0.rounded())) } ?? "VRB"
        var spd = String(Int(kt.rounded()))
        if let g = h.wind?.gust { spd += "G" + String(Int(g.rounded())) }
        var line = from(s.windFrom) + (he ? "רוח " : "Wind ") + iso(dir + " " + spd + " kt")
        if s.windForecast { line += he ? " (תחזית)" : " (forecast)" } else if oneSource, let c = ceiling { line += " · " + c }
        return rtl(line)
    }
    private var ceiling: String? { s.home?.ceilFt.map { (he ? "תקרה " : "Ceiling ") + iso(String(Int($0.rounded())) + " ft") } }
    // The ceiling goes on the wind's line when both are from one METAR.
    private var oneSource: Bool { s.home?.wind?.kt != nil && !s.windForecast && s.windFrom == s.airFrom }
    // The QNH in the pilot's unit, and the ceiling when it is not on the wind's line.
    var air: String? {
        guard let h = s.home else { return nil }
        let q = h.qnh.map { iso("QNH " + (h.check?.qnhUnit == "hPa" ? String(Int($0.rounded())) + " hPa" : String(format: "%.2f\u{2033}", $0 / 33.8639))) }
        let parts = [oneSource ? nil : ceiling, q].compactMap { $0 }
        return parts.isEmpty ? nil : rtl(from(s.airFrom) + parts.joined(separator: " · "))
    }
    var warning: String? { s.home?.below == true ? rtl(he ? "מתחת למינימום" : "Below minima") : nil }
    private func notams(_ n: Int?) -> String? {
        guard let n = n, n > 0 else { return nil }
        if he { return n == 1 ? iso("NOTAM") + " חדש" : "\(n) הודעות " + iso("NOTAM") + " חדשות" }
        return n == 1 ? "1 new NOTAM" : "\(n) new NOTAMs"
    }
    var homeNotams: String? { s.home == nil ? nil : rtl(notams(s.home?.notams)) }
    var route: String? {
        guard let r = s.route, !r.title.isEmpty else { return nil }
        var line = iso(r.title)
        if let e = r.etd { line += " · " + iso("ETD " + e) }
        if let n = notams(r.notams) { line += " · " + n }
        return rtl(line)
    }
    var updated: String {
        guard let at = s.at, at > 0 else { return rtl(he ? "פתחו את " + iso("NavAid") + " לעדכון" : "Open NavAid to update")! }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        let made = Date(timeIntervalSince1970: at / 1000)
        f.dateFormat = Calendar.current.isDate(made, inSameDayAs: now) ? "HH:mm" : "dd/MM HH:mm"
        return rtl((he ? "עודכן " : "Updated ") + iso(f.string(from: made)))!
    }
}
