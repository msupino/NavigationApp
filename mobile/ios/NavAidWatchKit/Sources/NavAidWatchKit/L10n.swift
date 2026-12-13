import Foundation

// The watch's words, English and Hebrew: the Pixel Watch app's (mobile/android/wear res/values,
// values-iw), which use the phone app's own labels. Kept in code rather than .strings so the
// package's tests can check both languages without a bundle.
public struct L10n {
    public let he: Bool

    public init(lang: String) {
        he = lang.hasPrefix("he") || lang.hasPrefix("iw")
    }

    // The watch's language (its first preferred one).
    public static var device: L10n { L10n(lang: Locale.preferredLanguages.first ?? "en") }

    public var waiting: String { he ? "פתחו את NavAid בטלפון והפעילו מיקום" : "Open NavAid on your iPhone and turn on Location" }
    public var noFix: String { he ? "אין מיקום" : "No position" }
    public var noData: String { he ? "אין נתונים מהטלפון" : "No data from phone" }
    public var offRoute: String { he ? "מחוץ למסלול" : "Off route" }
    public var noRoute: String { he ? "אין מסלול" : "No route" }
    // FMS-style prefixes, like ETE and GS: the full word does not fit the line.
    public var dest: String { he ? "יעד" : "DEST" }
    public var gs: String { "GS" }
    public var ete: String { "ETE" }
    public var nm: String { "NM" }
    public var kt: String { "kt" }
    public var ft: String { "ft" }
    public func age(_ s: Int) -> String { he ? "לפני \(s) שנ׳" : "\(s) s old" }
    public func arrow(_ name: String, _ deg: Int) -> String { he ? "כיוון אל \(name), \(deg)°" : "Direction to \(name), \(deg)°" }
}
