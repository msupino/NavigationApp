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
    // Under "No data from phone" / "No position": what to do for the pages to fill.
    public var locationHint: String { he ? "הפעילו מיקום ב-NavAid בטלפון כדי להציג את הפרטים" : "Turn on Location in NavAid on your iPhone to show the details" }
    // The watch's own GPS has no position yet; the hint comes after a while.
    public var locating: String { he ? "מאתר מיקום…" : "Getting position…" }
    public var locatingHint: String { he ? "הקליטה טובה יותר בחוץ. או הפעילו מיקום ב-NavAid בטלפון" : "Better outdoors. Or turn on Location in NavAid on your iPhone" }
    // Under "No route": where to set one (asked), and what each page shows then. setRoute where there are figures too.
    public var setRoute: String { he ? "הגדירו אותו ב-NavAid בטלפון" : "Set one in NavAid on your iPhone" }
    public var withRouteCard: String { he ? "הגדירו מסלול ב-NavAid בטלפון כדי לראות: ציון הדרך הבא, המרחק אליו ושעת ההגעה" : "Set a route in NavAid on your iPhone to see the next waypoint, its distance and arrival time" }
    public var withRouteCdi: String { he ? "הגדירו מסלול ב-NavAid בטלפון כדי לראות: מחט הנתיב והסטייה ממנו" : "Set a route in NavAid on your iPhone to see the course needle and how far you are off it" }
    public var withRouteInfo: String { he ? "הגדירו מסלול ב-NavAid בטלפון כדי לראות: תדר, מזג אוויר ביעד וזמני הטיסה" : "Set a route in NavAid on your iPhone to see frequency, destination weather and flight times" }
    public var withRouteNearest: String { he ? "הגדירו מסלול ב-NavAid בטלפון כדי לראות: השדות הקרובים והסטה לשדה" : "Set a route in NavAid on your iPhone to see the nearest airfields and Divert" }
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

    // The map page.
    public var mapDesc: String { he ? "מפת המסלול עם המיקום שלך" : "Route map with your position" }
    public var leg: String { he ? "קטע" : "Leg" }
    public var rangeAuto: String { he ? "אוטו׳" : "Auto" }
    public func rangeDesc(_ r: String) -> String { he ? "טווח \(r). הקשה לשינוי" : "Range \(r). Tap to change" }
    public var layers: String { he ? "מפה" : "Chart" }
    public var trackUp: String { he ? "מעבר לתצוגה עם כיוון הטיסה למעלה" : "Switch to track-up" }
    public var northUp: String { he ? "מעבר לתצוגה צפונה למעלה" : "Switch to north-up" }
    public var trackToTrue: String { he ? "הצגת הכיוון במעלות אמיתיות" : "Show the track in true degrees" }
    public var trackToMagnetic: String { he ? "הצגת הכיוון במעלות מגנטיות" : "Show the track in magnetic degrees" }
    public var recenter: String { he ? "חזרה למטוס" : "Back to the aircraft" }
    public var layerFollow: String { he ? "כמו בטלפון" : "As on phone" }
    // The extra pages and alerts (the Pixel Watch app's strings).
    public var dtk: String { "DTK" }
    public var xtk: String { "XTK" }
    public var trk: String { "TRK" }
    public var alt: String { "ALT" }
    public func cdiDesc(_ x: String) -> String { he ? "מחוון מסלול: \(x) NM מהקטע" : "Course needle: \(x) NM off the leg" }
    public var com: String { he ? "תדר" : "COM" }
    public func freqNext(_ f: String, _ at: String) -> String { he ? "אחר כך \(f) ב-\(at)" : "Then \(f) at \(at)" }
    public var twr: String { he ? "מגדל" : "TWR" }
    public var atis: String { "ATIS" }
    public var wx: String { he ? "מזג אוויר" : "WX" }
    public var rwy: String { he ? "מסלול" : "RWY" }
    public var xw: String { he ? "רוח צד" : "XW" }
    public func wxAge(_ m: Int) -> String { he ? "לפני \(m) דק׳" : "\(m) min old" }
    public var wxBelow: String { he ? "מתחת למינימום שלך" : "Below your minimums" }
    public var noWx: String { he ? "אין מזג אוויר ליעד" : "No weather for the destination" }
    public var airborne: String { he ? "באוויר" : "Airborne" }
    public var landed: String { he ? "נחת" : "Landed" }
    public var fuelCheck: String { he ? "בדיקת דלק" : "Fuel check" }
    public var flights: String { he ? "טיסות" : "Flights" }
    // The phone app's Divert (he strings.js divert).
    public var nextPage: String { he ? "לעמוד הבא" : "Next page" }
    public var divert: String { he ? "הסטה" : "Divert" }
    public func divertTo(_ f: String) -> String { he ? "הסטה ל-\(f)?" : "Divert to \(f)?" }
    public var cancel: String { he ? "ביטול" : "Cancel" }
    public var sentToPhone: String { he ? "נשלח לטלפון" : "Sent to phone" }
    // watchOS returns to the clock after 2 minutes; an app cannot change that, the pilot can,
    // per app (Settings > General > Return to Clock). Apple's own Hebrew labels.
    public var keepOnHint: String { he
        ? "להשאיר את NavAid על המסך: הגדרות › כללי › חזרה לשעון › NavAid › אחרי שעה"
        : "Keep NavAid on screen: Settings › General › Return to Clock › NavAid › After 1 hour" }
    public var phoneUnreachable: String { he ? "הטלפון לא זמין" : "Phone not reachable" }
    public var noFields: String { he ? "אין שדות תעופה" : "No airfields" }
    public func alertWpSoon(_ n: String, _ t: String) -> String { he ? "\(n) בעוד \(t)" : "\(n) in \(t)" }
    public func alertWpNext(_ n: String) -> String { he ? "הבא: \(n)" : "Next: \(n)" }
    public func alertAltHigh(_ ft: Int) -> String { he ? "\(ft) רגל מעל התכנון" : "\(ft) ft above plan" }
    public func alertAltLow(_ ft: Int) -> String { he ? "\(ft) רגל מתחת לתכנון" : "\(ft) ft below plan" }
    public func alertAirspaceAhead(_ n: String, _ t: String) -> String { he ? "\(n) בעוד \(t)" : "\(n) in \(t)" }
    public func alertAirspaceInside(_ n: String) -> String { he ? "בתוך \(n)" : "Inside \(n)" }
    public func alertFuel(_ m: Int) -> String { he ? "בדיקת דלק · \(m) דק׳" : "Fuel check · \(m) min" }

    // The app's own labels for its charts (core.js / he strings.js layerLabels).
    public func layerLabel(_ phoneName: String) -> String {
        switch phoneName {
        case "Navigation": return he ? "ניווט" : "Navigation"
        case "Low Alt": return he ? "גובה נמוך" : "Low Alt"
        case "Helicopters": return he ? "מסוקים" : "Helicopters"
        case "Satellite": return he ? "לוויין" : "Satellite"
        case "OpenStreetMap": return "OpenStreetMap"
        default: return "CVFR"
        }
    }
}
