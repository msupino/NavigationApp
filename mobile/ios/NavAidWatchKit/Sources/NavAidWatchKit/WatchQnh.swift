import Foundation

// QNH on the watch face: the nearest current METAR's setting, in inches of mercury with its ICAO,
// as the iPhone works it out (docs/app/home-widget.js qnhPart) and sends it in the home snapshot
// the watch app keeps in the App Group. The same as the Pixel Watch complication (Qnh.kt).
public struct WatchQnh: Equatable {
    public let icao: String
    public let inHg: String
    // Past this the watch shows nothing rather than an old pressure.
    public static let maxAgeMs: Int64 = 90 * 60_000

    // Public: the watch face widget (another target) builds its preview from it.
    public init(icao: String, inHg: String) { self.icao = icao; self.inHg = inHg }

    public var long: String { "QNH \(inHg) \(icao)" }

    private struct Snap: Decodable {
        struct Q: Decodable { var icao: String?; var inHg: String?; var at: Double? }
        var qnh: Q?
    }

    public static func parse(_ json: String?, now: Int64) -> WatchQnh? {
        guard let data = json?.data(using: .utf8),
              let q = (try? JSONDecoder().decode(Snap.self, from: data))?.qnh,
              let icao = q.icao, !icao.isEmpty, let inHg = q.inHg, !inHg.isEmpty,
              now - Int64(q.at ?? 0) <= maxAgeMs else { return nil }
        return WatchQnh(icao: icao, inHg: inHg)
    }
}
