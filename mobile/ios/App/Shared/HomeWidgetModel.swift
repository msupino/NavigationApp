// The home-screen widget's data and words (#3226), shared by the app (which saves the snapshot)
// and the widget extension (which draws it). The snapshot comes from docs/app/home-widget.js
// through NavAidHomeWidgetPlugin (App/AppDelegate.swift) and is kept in the App Group's
// UserDefaults, the one place both can read. Words in the app's language (the snapshot's
// `lang`), the app's own labels -- the same lines as Android's HomeWidgetText.java.
import SwiftUI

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

    // Another airfield in the phone's widget, for a while (asked: "select airfield ? and restore to home
    // after a while"). Same as HomeWidgetPick.java.
    static let stays: TimeInterval = 2 * 3600
    static func pick() -> (icao: String, until: Date)? {
        guard let g = UserDefaults(suiteName: group), let i = g.string(forKey: "homeWidgetPick") else { return nil }
        return (i, Date(timeIntervalSince1970: g.double(forKey: "homeWidgetPickUntil")))
    }
    // The next of the choices, round to the home base again.
    static func pickNext(now: Date = Date()) {
        let snap = read(), p = pick()
        let next = snap.next(after: p.flatMap { now < $0.until ? $0.icao : nil })
        let g = UserDefaults(suiteName: group)
        g?.set(next, forKey: "homeWidgetPick")          // nil removes it: the home base
        g?.set(now.addingTimeInterval(stays).timeIntervalSince1970, forKey: "homeWidgetPickUntil")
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
        // Runway ends closed for take-off by NOTAM, and when.
        var rwyClosed: [Closure]?
    }
    struct Closure: Codable {
        var ends: [String]; var from: Double?; var to: Double?
        // Its daily hours, [from, to] in minutes UTC; from after to is over midnight.
        var day: [[Double]]?
        func holds(_ t: Double) -> Bool {
            guard (from ?? t) <= t, (to ?? t) >= t else { return false }
            guard let day else { return true }
            let m = (t / 60_000).rounded(.down).truncatingRemainder(dividingBy: 1440)
            return day.contains { w in
                guard w.count == 2 else { return false }
                return w[0] <= w[1] ? m >= w[0] && m < w[1] : m >= w[0] || m < w[1]
            }
        }
    }
    // The nearest airfield's weather, for a home base without a METAR.
    struct Near: Codable { var icao: String; var wind: Wind?; var ceilFt: Double?; var qnh: Double?; var wxAt: Double? }
    struct Hours: Codable { var t: Double; var state: String?; var until: String?; var opens: String? }
    struct Check: Codable {
        var magVar: Double?; var ends: [Double]?; var minCeilFt: Double?; var minVisKm: Double?
        var maxXwKt: Double?; var wxMaxAgeMin: Double?; var seen: [String]?; var qnhUnit: String?
        var runways: [String]?; var calmKt: Double?; var startMin: Double?
    }
    struct Route: Codable { var title: String; var etd: String?; var notams: Int? }
    var lang: String? = "en"
    var dateFormat: String?     // Settings -> Date format: dmy, mdy or ymd
    var at: Double? = 0
    var home: Home? = nil
    // The other airfields the phone's widget can show instead.
    var others: [Home]?
    var route: Route? = nil
    // Set by at(), not in the JSON: nothing current at the home base or near it; the airfields the
    // wind and the ceiling and QNH are from, when not the home base; and whether the wind is the
    // home base's forecast.
    var wxOld = false
    var windFrom: String?
    var airFrom: String?
    var windForecast = false
    var closedEnds: Set<String> = []
    // Outside its hours, and not yet time to start engines.
    var fieldClosed = false
    // Closed because a NOTAM closes every runway now.
    var byNotam = false
    // Another airfield is shown until then; nil: the home base.
    var awayUntil: Date?
    var base = ""           // the home base's code meanwhile
    private enum CodingKeys: String, CodingKey { case lang, at, home, others, route }
}

// The snapshot read at another time than it was made: the app may have been closed for hours.
extension HomeWidgetSnapshot {
    // With the picked airfield in the home base's place until its time is up; the home base itself after
    // it, or when the pick is no longer among the choices.
    func showing(_ icao: String?, until: Date, at date: Date) -> HomeWidgetSnapshot {
        guard let icao, date < until, let x = others?.first(where: { $0.icao == icao }) else { return self }
        var s = self
        s.home = x
        s.awayUntil = until
        s.base = home?.icao ?? ""
        return s
    }
    // The choice after this one; nil: the home base.
    func next(after icao: String?) -> String? {
        let all = (others ?? []).map { $0.icao }
        guard let icao, let i = all.firstIndex(of: icao) else { return all.first }
        return i + 1 < all.count ? all[i + 1] : nil
    }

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
        func shut(_ t: Double) -> Set<String> { Set((home?.rwyClosed ?? []).filter { $0.holds(t) }.flatMap { $0.ends }) }
        s.closedEnds = shut(now)
        if let hours = home?.hours, !hours.isEmpty {
            let h = now > (home?.hoursTo ?? 0) ? nil : hours.last { $0.t <= now }
            s.home?.state = h?.state; s.home?.until = h?.until; s.home?.opens = h?.opens
        }
        let start = (home?.check?.startMin ?? 0) * 60_000
        s.fieldClosed = s.home?.state == "closed" && !(home?.hours ?? []).contains { $0.state == "open" && $0.t > now && $0.t - start <= now }
        // Every runway closed by NOTAM: closed, whatever its hours say (not "open until 20:00" beside a
        // closed runway).
        let ends = (home?.check?.runways ?? []).flatMap { $0.split(separator: "/").map(String.init) }
        let allShut = !ends.isEmpty && s.closedEnds.isSuperset(of: ends)
        if allShut {
            if s.home?.state != "closed" { s.home?.opens = nil }
            s.home?.state = "closed"; s.home?.until = nil
            s.fieldClosed = true
        }
        // No opening is promised that a NOTAM cancels: one published after the app last ran leaves the
        // app's "opens 09:00" in the hours it worked out.
        if !ends.isEmpty, let opening = (home?.hours ?? []).first(where: { $0.t > now && $0.state == "open" })?.t,
           shut(opening).isSuperset(of: ends) { s.home?.opens = nil }
        s.byNotam = allShut && s.home?.opens == nil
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
        if let start = home?.check?.startMin { all += (home?.hours ?? []).filter { $0.state == "open" }.map { $0.t - start * 60_000 } }
        for c in home?.rwyClosed ?? [] { if let f = c.from { all.append(f) }; if let t = c.to { all.append(t + 1) } }
        // Where a closure's daily hours start and end, today and tomorrow.
        let midnight = (now / 86_400_000).rounded(.down) * 86_400_000
        for m in (home?.rwyClosed ?? []).flatMap({ $0.day ?? [] }).flatMap({ $0 }) { all += [midnight + m * 60_000, midnight + 86_400_000 + m * 60_000] }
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

    struct Runway: Equatable { let end: String; let crossKt: Int; let side: String; var closed = false }

    // The runway end the wind favours: the most headwind, with the crosswind on it (side "R" from the
    // right, "L", or ""). nil: calm, variable, or no runway known. Not the runway in use: the tower
    // decides that, and no feed says it. As HomeWidgetRunway.java.
    static func favoured(_ pairs: [String], dir: Double?, kt: Double, gust: Double?, calmKt: Double, shut: Set<String> = []) -> Runway? {
        guard let dir, kt > calmKt else { return nil }
        let s = max(kt, gust ?? 0)
        var best = -Double.infinity, bestOpen = 0.01
        var any: Runway?, open: Runway?
        for end in pairs.flatMap({ $0.split(separator: "/") }) {
            guard let n = Double(end.prefix { $0.isNumber }) else { continue }
            let off = ((dir - n * 10 + 540).truncatingRemainder(dividingBy: 360) - 180) * .pi / 180
            let head = s * cos(off), cross = s * sin(off)
            let r = Runway(end: String(end), crossKt: Int(round(abs(cross))), side: abs(cross) < 0.5 ? "" : cross > 0 ? "R" : "L", closed: shut.contains(String(end)))
            if head > best { best = head; any = r }
            if !r.closed && head > bestOpen { bestOpen = head; open = r }     // never one with a tailwind
        }
        // One closed by NOTAM is never called preferred: another into the wind is, or it shows closed.
        return any?.closed == true ? open ?? any : any
    }

    // Plain daily hours within a NOTAM's dates, as runway-rules.js daily(); nil for none or for hours
    // with dates in them (the closure then holds throughout).
    static func daily(_ sched: Any?) -> [[Double]]? {
        let s = (sched as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard s.range(of: #"^(DLY\s+)?\d{4}-\d{4}([\s,]+\d{4}-\d{4})*$"#, options: .regularExpression) != nil else { return nil }
        let times = s.split { !$0.isNumber }.compactMap { Double($0) }.map { ($0 / 100).rounded(.down) * 60 + $0.truncatingRemainder(dividingBy: 100) }
        return stride(from: 0, to: times.count - 1, by: 2).map { [times[$0], times[$0 + 1]] }
    }

    // The runway ends a NOTAM closes for take-off, as home-widget.js closedEnds.
    static func closedEnds(_ n: [String: Any], icao: String, runways: [String]) -> [String] {
        guard (n["icao"] as? String ?? "").uppercased() == icao else { return [] }
        let all = runways.flatMap { $0.split(separator: "/").map(String.init) }
        let t = (n["text"] as? String ?? "").uppercased()
        func has(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }
        if (n["type"] as? String ?? "").hasPrefix("FA"), has(t, #"^\W*(AD|AERODROME|AIRFIELD|AIRSTRIP)\s+(IS\s+)?(CLSD|CLOSED)\b"#) { return all }
        guard let re = try? NSRegularExpression(pattern: #"(\S+\s+)?\bRWY\s*(\d{2}[LRC]?)(?:\s*/\s*(\d{2}[LRC]?))?\s+(?:IS\s+)?(?:CLSD|CLOSED)\b([^.]*)"#) else { return [] }
        var out: [String] = []
        for m in re.matches(in: t, range: NSRange(t.startIndex..., in: t)) {
            func g(_ i: Int) -> String? { Range(m.range(at: i), in: t).map { String(t[$0]) } }
            let tail = g(4) ?? ""
            if g(1)?.hasPrefix("OF") == true || has(tail, #"\bACFT\b|WINGSPAN|MTOW"#) { continue }
            if has(tail, #"\b(LDG|LANDING)\b"#) && !has(tail, "TKOF|TAKE-?OFF|DEP") { continue }
            for e in [g(2), g(3)].compactMap({ $0 }) where all.contains(e) && !out.contains(e) { out.append(e) }
        }
        return out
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
        guard var o = object(json.data(using: .utf8)), let home = o["home"] as? [String: Any] else { return nil }
        let stations = object(wx)?["stations"] as? [String: Any], list = object(notams)?["notams"] as? [[String: Any]]
        guard let fresh = field(home, stations: stations, list: list, now: now) else { return nil }
        o["home"] = fresh
        if let others = o["others"] as? [[String: Any]] { o["others"] = others.map { field($0, stations: stations, list: list, now: now) ?? $0 } }
        if stations != nil && list != nil { o["at"] = now }
        return (try? JSONSerialization.data(withJSONObject: o)).flatMap { String(data: $0, encoding: .utf8) }
    }

    // One airfield of the snapshot; nil: nothing came for it.
    private static func field(_ was: [String: Any], stations: [String: Any]?, list: [[String: Any]]?, now: Double) -> [String: Any]? {
        var home = was
        guard let check = home["check"] as? [String: Any], stations != nil || list != nil else { return nil }
        let icao = (home["icao"] as? String ?? "").uppercased()
        if let stations {
            if let metar = (stations[icao] as? [String: Any])?["metar"] as? [String: Any] { weather(&home, metar: metar, check: check) }
            if let k = nearestCurrent(stations, near: check["near"] as? [String] ?? [], maxAgeMin: num(check["wxMaxAgeMin"]) ?? 0, now: now),
               let metar = (stations[k] as? [String: Any])?["metar"] as? [String: Any] {
                var near: [String: Any] = ["icao": k]
                weather(&near, metar: metar, check: check)
                near["below"] = nil       // the minima are for the home base's own weather
                home["near"] = near
            } else { home["near"] = NSNull() }
        }
        if let list {
            home["notams"] = newNotams(list, icao: icao, seen: check["seen"] as? [String], now: now)
            home["rwyClosed"] = list.compactMap { n -> [String: Any]? in
                let ends = closedEnds(n, icao: icao, runways: check["runways"] as? [String] ?? [])
                return ends.isEmpty ? nil : ["ends": ends, "from": orNull(time(n["start"])), "to": orNull(time(n["end"])), "day": daily(n["sched"]) ?? NSNull()]
            }
        }
        return home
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
    // Another airfield is shown: until when, and the home base that comes back.
    var away: String? {
        guard let until = s.awayUntil else { return nil }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "HH:mm"
        return rtl((he ? "חזרה ל-" : "Back to ") + iso(s.base + " " + f.string(from: until)))
    }
    var status: String? {
        guard let h = s.home else { return nil }
        switch h.state {
        case "open": return rtl(h.until.map { (he ? "פתוח עד " : "Open until ") + iso($0) } ?? (he ? "פתוח" : "Open"))
        case "closed": return rtl(h.opens.map { (he ? "סגור · נפתח ב-" : "Closed · opens ") + iso($0) } ?? (s.byNotam ? (he ? "סגור לפי נוטאם" : "Closed by NOTAM") : (he ? "סגור" : "Closed")))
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
    // The runway the home base's own wind favours, for the picture; painted: what is on it (with no
    // favourite, both ends of a field's only runway); nil: no picture.
    var runway: HomeWidgetRefresh.Runway? {
        guard let h = s.home, s.windFrom == nil, let w = h.wind, let kt = w.kt else { return nil }
        return HomeWidgetRefresh.favoured(h.check?.runways ?? [], dir: w.dir, kt: kt, gust: w.gust, calmKt: h.check?.calmKt ?? 2, shut: s.closedEnds)
    }
    var painted: String? {
        if let r = runway { return r.end }
        guard let h = s.home, s.windFrom == nil, h.wind?.kt != nil, let r = h.check?.runways, r.count == 1 else { return nil }
        let open = r[0].split(separator: "/").map(String.init).filter { !s.closedEnds.contains($0) }
        return open.count == 1 ? open[0] : r[0]
    }
    // Closed for take-off by NOTAM, or the whole field outside its hours: crossed, never called preferred.
    var runwayShut: Bool {
        if s.fieldClosed { return painted != nil }
        if let r = runway { return r.closed }
        return painted?.split(separator: "/").allSatisfy { s.closedEnds.contains(String($0)) } ?? false
    }
    // The side wind is over the app's crosswind limit.
    var strongSide: Bool { runway.map { Double($0.crossKt) > (s.home?.check?.maxXwKt ?? 15) } ?? false }
    // "Favours", never "in use": the tower picks the runway.
    var runwayText: String? {
        guard painted != nil else { return nil }
        if s.fieldClosed { return rtl(he ? "השדה סגור" : "Field closed") }
        if runwayShut { return rtl(he ? "מסלול סגור" : "Runway closed") }
        if let r = runway { return rtl(he ? "מסלול משוער: " + iso(r.end) : "Wind favours " + r.end) }
        return rtl(s.home?.wind?.dir == nil ? (he ? "רוח משתנה" : "Variable wind") : (he ? "רוח שקטה" : "Calm wind"))
    }
    // The picture in words, for VoiceOver.
    var runwaySpoken: String {
        guard let t = runwayText else { return "" }
        guard let r = runway, !runwayShut, !r.side.isEmpty, r.crossKt >= 1 else { return t }
        return t + (he ? ", רוח צד " + (strongSide ? "חזקה " : "") + "\(r.crossKt) קשר " + (r.side == "R" ? "מימין" : "משמאל")
                       : (strongSide ? ", strong crosswind " : ", crosswind ") + "\(r.crossKt) kt from the " + (r.side == "R" ? "right" : "left"))
    }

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
    // Where a tap on a NOTAM count goes: the app, on that airfield's list or the route's (home-widget.js openLink).
    var homeNotamsURL: URL? { homeNotams == nil ? nil : s.home.flatMap { URL(string: "navaid://notams/" + $0.icao) } }
    var routeNotamsURL: URL? { (s.route?.notams ?? 0) > 0 ? URL(string: "navaid://notams/route") : nil }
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
        f.dateFormat = Calendar.current.isDate(made, inSameDayAs: now) ? "HH:mm"
            : (s.dateFormat == "ymd" ? "MM-dd" : s.dateFormat == "mdy" ? "MM/dd" : "dd/MM") + " HH:mm"
        return rtl((he ? "עודכן " : "Updated ") + iso(f.string(from: made)))!
    }
}

// The home base's runway from its threshold, a plane climbing away over it, its number on it, and a
// side wind as an arrow from the side it blows from, red over the app's crosswind limit. Drawn in a 150 x 140 space, the same as
// Android's (HomeWidgetRunwayPicture.java).
struct RunwayPicture: View {
    let painted: String
    let runway: HomeWidgetRefresh.Runway?
    var strong = false
    var shut = false

    private static func rgb(_ v: Int) -> Color {
        Color(red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255)
    }
    private static let green = rgb(0x8BD88F), dark = rgb(0x12301A), sky = rgb(0x9CC8FF)
    private func poly(_ p: [(Double, Double)]) -> Path {
        Path { q in q.addLines(p.map { CGPoint(x: $0.0, y: $0.1) }); q.closeSubpath() }
    }
    private func line(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) -> Path {
        Path { q in q.move(to: CGPoint(x: x1, y: y1)); q.addLine(to: CGPoint(x: x2, y: y2)) }
    }
    private func pen(_ w: Double) -> StrokeStyle { StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round) }

    var body: some View {
        Canvas { ctx, size in
            let k = min(size.width / 150, size.height / 140)
            ctx.translateBy(x: (size.width - 150 * k) / 2, y: (size.height - 140 * k) / 2)
            ctx.scaleBy(x: k, y: k)
            ground(ctx)
            if shut {
                // Closed: a white cross at each end, as ICAO marks it (asked), the far one smaller; and
                // nothing takes off. No number (asked).
                cross(ctx, 92, 123, 6)
                cross(ctx, 67, 81, 2.6)
            } else {
                plane(ctx)
                sideWind(ctx)
            }
        }
        .aspectRatio(150.0 / 140.0, contentMode: .fit)
        .environment(\.layoutDirection, .leftToRight)
    }

    // A cross lying on the runway between y0 and y1, following its edges.
    private func cross(_ ctx: GraphicsContext, _ y0: Double, _ y1: Double, _ w: Double) {
        let a = 0.6 * (5 + (y0 - 62) / 76 * 52), b = 0.6 * (5 + (y1 - 62) / 76 * 52)
        for p in [line(75 - a, y0, 75 + b, y1), line(75 + a, y0, 75 - b, y1)] { ctx.stroke(p, with: .color(.white), style: pen(w)) }
    }

    private func ground(_ ctx: GraphicsContext) {
        let edge = Self.rgb(0xE8ECF1)
        ctx.stroke(line(6, 62, 144, 62), with: .color(Self.rgb(0x5D6875)), style: pen(1))
        ctx.fill(poly([(70, 62), (80, 62), (132, 138), (18, 138)]), with: .color(Self.rgb(0x4A525E)))
        ctx.stroke(line(70, 62, 18, 138), with: .color(edge), style: pen(1.6))
        ctx.stroke(line(80, 62, 132, 138), with: .color(edge), style: pen(1.6))
        // Past the number, an arrow the way the plane goes: a departure, not a landing (asked).
        if !shut { ctx.fill(poly([(75, 70), (83.5, 84), (78, 84), (79.2, 100), (70.8, 100), (72, 84), (66.5, 84)]), with: .color(Self.green)) }
        let bars: [Double] = [-46, -39, -32, 28.6, 35.6, 42.6]
        for x in bars {
            ctx.fill(poly([(75 + x * 0.93, 128), (78 + x * 0.93, 128), (78.4 + x, 136), (75 + x, 136)]), with: .color(.white))
        }
        if shut { return }
        var t = ctx
        t.translateBy(x: 75, y: 121)
        t.scaleBy(x: 1.25, y: 0.85)
        t.draw(Text(verbatim: painted).font(.system(size: painted.count > 3 ? 20 : 26, weight: .bold)).foregroundColor(.white), at: CGPoint(x: 0, y: 5), anchor: .bottom)
    }

    private func plane(_ base: GraphicsContext) {
        base.fill(Path(ellipseIn: CGRect(x: 66, y: 64.5, width: 18, height: 3)), with: .color(.black.opacity(0.45)))
        var ctx = base
        ctx.translateBy(x: 75, y: 33)
        func both(_ p: Path) {
            ctx.fill(p, with: .color(Self.green))
            ctx.stroke(p, with: .color(Self.dark), style: pen(1.1))
        }
        for s in [-1.0, 1.0] {
            ctx.stroke(line(s * 5, 8, s * 12, 17), with: .color(Self.green), style: pen(2))
            ctx.fill(Path(ellipseIn: CGRect(x: s * 12.5 - 1.9, y: 15.1, width: 3.8, height: 6.8)), with: .color(Self.rgb(0x9AA3AE)))
        }
        both(poly([(-46, -6.5), (0, -9.5), (46, -6.5), (46, -4), (0, -5), (-46, -4)]))
        for s in [-1.0, 1.0] { ctx.stroke(line(s * 7, 8, s * 26, -5), with: .color(Self.rgb(0x5FAE66)), style: pen(1.4)) }
        both(Path(ellipseIn: CGRect(x: -8, y: -7.5, width: 16, height: 19)))
        ctx.fill(poly([(-5.6, -3.6), (0, -5.8), (5.6, -3.6), (4.6, 0.6), (-4.6, 0.6)]), with: .color(Self.rgb(0x2B3F4D)))
        both(poly([(-17, 3.2), (17, 3.2), (17, 5.4), (-17, 5.4)]))
        both(poly([(-1.5, 4), (-1.1, -17), (1.1, -17), (1.5, 4)]))
    }

    // At the edge it comes from, blowing in over the runway.
    private func sideWind(_ ctx: GraphicsContext) {
        guard let r = runway, !r.side.isEmpty, r.crossKt >= 1 else { return }
        let left = r.side == "L"
        let a: Double = left ? 4 : 146, z: Double = left ? 36 : 114, s: Double = left ? 1 : -1
        let color = strong ? Self.rgb(0xFF5A4F) : Self.sky
        for p in [line(a, 76, z, 76), line(z, 76, z - s * 7, 70), line(z, 76, z - s * 7, 82)] {
            ctx.stroke(p, with: .color(color), style: pen(strong ? 4 : 2.6))
        }
        ctx.draw(Text(verbatim: "\(r.crossKt) kt").font(.system(size: strong ? 15 : 13, weight: .bold)).foregroundColor(color),
                 at: CGPoint(x: left ? 3 : 147, y: 92), anchor: left ? .leading : .trailing)
    }
}
