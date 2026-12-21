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

    var title: String {
        guard let h = s.home else { return he ? "הגדירו שדה בית בפרטי טייס" : "Set a home base in Pilot details" }
        if let n = h.name, !n.isEmpty, n != h.icao { return h.icao + " · " + n }
        return h.icao
    }
    var status: String? {
        guard let h = s.home else { return nil }
        switch h.state {
        case "open": return h.until.map { (he ? "פתוח עד " : "Open until ") + $0 } ?? (he ? "פתוח" : "Open")
        case "closed": return h.opens.map { (he ? "סגור · נפתח ב-" : "Closed · opens ") + $0 } ?? (he ? "סגור" : "Closed")
        default: return he ? "שעות הפעילות לא ידועות" : "Hours not known"
        }
    }
    var isOpen: Bool? { s.home?.state == "open" ? true : s.home?.state == "closed" ? false : nil }
    var weather: String? {
        guard let h = s.home, let kt = h.wind?.kt else { return nil }
        let dir = h.wind?.dir.map { String(format: "%03d°", Int($0.rounded())) } ?? "VRB"
        var spd = String(Int(kt.rounded()))
        if let g = h.wind?.gust { spd += "G" + String(Int(g.rounded())) }
        var line = (he ? "רוח " : "Wind ") + dir + " " + spd + " kt"
        if let c = h.ceilFt { line += (he ? " · תקרה " : " · Ceiling ") + String(Int(c.rounded())) + " ft" }
        return line
    }
    var warning: String? { s.home?.below == true ? (he ? "מתחת למינימום" : "Below minima") : nil }
    private func notams(_ n: Int?) -> String? {
        guard let n = n, n > 0 else { return nil }
        if he { return n == 1 ? "NOTAM חדש" : "\(n) הודעות NOTAM חדשות" }
        return n == 1 ? "1 new NOTAM" : "\(n) new NOTAMs"
    }
    var homeNotams: String? { s.home == nil ? nil : notams(s.home?.notams) }
    var route: String? {
        guard let r = s.route, !r.title.isEmpty else { return nil }
        var line = r.title
        if let e = r.etd { line += " · ETD " + e }
        if let n = notams(r.notams) { line += " · " + n }
        return line
    }
    var updated: String {
        guard let at = s.at, at > 0 else { return he ? "פתחו את NavAid לעדכון" : "Open NavAid to update" }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "HH:mm"
        return (he ? "עודכן " : "Updated ") + f.string(from: Date(timeIntervalSince1970: at / 1000))
    }
}
