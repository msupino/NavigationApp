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
    }
    struct Route: Codable { var title: String; var etd: String?; var notams: Int? }
    var lang: String? = "en"
    var at: Double? = 0
    var home: Home? = nil
    var route: Route? = nil
}

struct HomeWidgetText {
    let s: HomeWidgetSnapshot
    private var he: Bool { s.lang == "he" }
    // Hebrew: a Latin or number run (a code, a time, "1800 ft") is isolated (LRI..PDI) so it
    // keeps its own order, and the line is marked right to left even when it starts with a code.
    // Same as HomeWidgetText.java.
    private func iso(_ x: String) -> String { he ? "\u{2066}" + x + "\u{2069}" : x }
    private func rtl(_ x: String?) -> String? { x.map { he ? "\u{200F}" + $0 : $0 } }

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
        if let kt = h.wind?.kt {
            let dir = h.wind?.dir.map { String(format: "%03d°", Int($0.rounded())) } ?? "VRB"
            var spd = String(Int(kt.rounded()))
            if let g = h.wind?.gust { spd += "G" + String(Int(g.rounded())) }
            out.append(WatchLine(text: rtl((he ? "רוח " : "Wind ") + iso(dir + " " + spd + " kt"))!, tone: .text))
        }
        if let c = h.ceilFt {
            out.append(WatchLine(text: rtl((he ? "תקרה " : "Ceiling ") + iso(String(Int(c.rounded())) + " ft"))!, tone: .text))
        }
        if let w = warning { out.append(WatchLine(text: w, tone: .warn)) }
        else if let n = homeNotams { out.append(WatchLine(text: n, tone: .warn)) }
        if let at = s.at, at > 0 { out.append(WatchLine(text: updated, tone: .dim)) }
        return out
    }
    var isOpen: Bool? { s.home?.state == "open" ? true : s.home?.state == "closed" ? false : nil }
    var weather: String? {
        guard let h = s.home, let kt = h.wind?.kt else { return nil }
        let dir = h.wind?.dir.map { String(format: "%03d°", Int($0.rounded())) } ?? "VRB"
        var spd = String(Int(kt.rounded()))
        if let g = h.wind?.gust { spd += "G" + String(Int(g.rounded())) }
        var line = (he ? "רוח " : "Wind ") + iso(dir + " " + spd + " kt")
        if let c = h.ceilFt { line += (he ? " · תקרה " : " · Ceiling ") + iso(String(Int(c.rounded())) + " ft") }
        return rtl(line)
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
        f.dateFormat = "HH:mm"
        return rtl((he ? "עודכן " : "Updated ") + iso(f.string(from: Date(timeIntervalSince1970: at / 1000))))!
    }
}
