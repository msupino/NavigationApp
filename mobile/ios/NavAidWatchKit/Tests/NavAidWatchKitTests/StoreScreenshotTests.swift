import XCTest
import SwiftUI
import ImageIO
@testable import NavAidWatchKit

// App Store screenshots for the newest watches, at the exact pixel sizes App Store Connect asks
// for: Apple Watch Ultra 3 (422 x 514) and Series 11 46 mm (416 x 496), rendered @2x. English and
// Hebrew: the map over real chart tiles, the next point, the course needle, frequencies and weather,
// and the nearest airfields. Written to $SNAPSHOT_DIR/store/<device>/ when set (the
// Apple Watch workflow uploads them in the "watch-cards" artifact) -- uploaded to the store by
// store-submit.yml, never committed. Without $SNAPSHOT_DIR each render is still checked for its size.
final class StoreScreenshotTests: XCTestCase {
    struct Device { let name: String; let px: (Int, Int) }
    let devices = [
        Device(name: "ultra3-422x514", px: (422, 514)),
        Device(name: "series11-46mm-416x496", px: (416, 496)),
    ]

    // Herzliya north along the coast to Hadera, 4.5 NM from NATANYA.
    let route = RouteState(points: [
        .init(lat: 32.1806, lng: 34.8347, name: "LLHZ"),
        .init(lat: 32.3290, lng: 34.8580, name: "NATANYA"),
        .init(lat: 32.4500, lng: 34.9200, name: "HADERA"),
    ])
    var live: NavState {
        var n = NavState(fix: true, t: 1000, lat: 32.255, lng: 34.845, trkTrue: 10, trkMag: 5, gs: 95, alt: 1500,
                 next: .init(name: "NATANYA", distNm: 4.5, brgMag: 3, eteSec: 170, idx: 1, etaUtc: 171_000),
                 dest: .init(name: "HADERA", distNm: 12.3, eteSec: 470, etaUtc: 471_000),
                 count: 2, altPlan: 1500, legStartAt: -200_000)
        n.extras = Extras(
            cdi: .init(crsMag: 5, crsTrue: 10, xteNm: 0.42),
            freq: .init(now: "122.20", next: "118.40", nextAt: "NATANYA"),
            wx: .init(dirMag: 275, kt: 12, gust: 22, visKm: 8, ceilFt: 1200, rwy: "26", xwKt: 6, xwSide: "L", below: true, ageMin: 35),
            nearest: [.init(icao: "LLHZ", name: "Herzliya", brgMag: 182, distNm: 4.5, eteSec: 171),
                      .init(icao: "LLES", name: "Ein Shemer", brgMag: 17, distNm: 12.6, eteSec: 477),
                      .init(icao: "LLBG", name: "Ben Gurion", brgMag: 168, distNm: 14.9, eteSec: 565)],
            flight: .init(offAt: 2_000 - 12 * 60_000, onAt: nil))
        return n
    }

    var snapshotDir: String? { ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] }

    func tiles(_ pt: CGSize, range: Double) -> TileStore? {
        guard snapshotDir != nil else { return nil }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("navaid-store-\(UUID().uuidString)")
        let store = TileStore(dir: dir)
        let r = Double(min(pt.width, pt.height)) / 2
        let keys = MapView.tilesInView(lat: live.lat!, lng: live.lng!, radiusPx: r,
                                       coverPx: hypot(Double(pt.width) / 2, Double(pt.height) / 2),
                                       tileScale: 0.8, rangeNm: range, layer: "CVFR")
        store.want(keys)
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline, !keys.allSatisfy({ store.image($0) != nil }) {
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return store
    }

    @MainActor
    func shoot(_ d: Device, _ name: String, _ v: some View) throws {
        let pt = CGSize(width: CGFloat(d.px.0) / 2, height: CGFloat(d.px.1) / 2)
        let r = ImageRenderer(content: v.frame(width: pt.width, height: pt.height).background(Color.black))
        r.scale = 2
        let cg = try XCTUnwrap(r.cgImage, name)
        XCTAssertEqual(cg.width, d.px.0, name)
        XCTAssertEqual(cg.height, d.px.1, name)
        guard let root = snapshotDir else { return }
        let dir = URL(fileURLWithPath: root).appendingPathComponent("store").appendingPathComponent(d.name)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(name + ".png")
        let dest = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(dest, cg, nil)
        XCTAssertTrue(CGImageDestinationFinalize(dest))
    }

    @MainActor func testStoreScreenshots() throws {
        let view = WatchView.live(live, ageSec: nil, now: 2_000)
        let auto = MapProjection.autoRangeNm(live.next?.distNm)
        // As on the watch: labels and buttons stay below the clock's strip.
        let clock = EdgeInsets(top: 31, leading: 0, bottom: 0, trailing: 0)
        for d in devices {
            let pt = CGSize(width: CGFloat(d.px.0) / 2, height: CGFloat(d.px.1) / 2)
            let cvfr = tiles(pt, range: auto)
            for lang in ["en", "he"] {
                let l = L10n(lang: lang)
                try shoot(d, "1-map-\(lang)", MapView(view: view, route: route, tiles: cvfr, controlsShown: false, l10n: l, safeInsets: clock,
                                                      onLayers: {}, onRange: {}, onToggleOrientation: {}))
                try shoot(d, "2-map-controls-\(lang)", MapView(view: view, route: route, tiles: cvfr, controlsShown: true, l10n: l, safeInsets: clock,
                                                               onLayers: {}, onRange: {}, onToggleOrientation: {}, onNext: {}))
                try shoot(d, "3-card-\(lang)", CardView(view: view, l10n: l))
                try shoot(d, "4-course-\(lang)", CdiView(view: view, l10n: l))
                try shoot(d, "5-info-\(lang)", InfoView(view: view, l10n: l, scrolls: false))
                try shoot(d, "6-nearest-\(lang)", NearestView(view: view, l10n: l, scrolls: false))
            }
        }
    }
}
