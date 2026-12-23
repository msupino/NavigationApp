import XCTest
import SwiftUI
import ImageIO
@testable import NavAidWatchKit

// The map rendered at a 45 mm watch's size (198 x 242 pt, @2x) for the UI review, over real chart
// tiles when $SNAPSHOT_DIR is set (CI): a TileStore in a temporary folder fetches them from the
// app's mirror (and Esri for the satellite shot) -- the store's own download, disk and decode path.
// Without it the map is drawn with no chart (route, ring and aircraft only). Never committed.
final class MapSnapshotTests: XCTestCase {
    // Herzliya north along the coast, flying about 020 true, 5 NM from the next point.
    let route = RouteState(points: [
        .init(lat: 32.1806, lng: 34.8347, name: "LLHZ"),
        .init(lat: 32.3290, lng: 34.8580, name: "NATANYA"),
        .init(lat: 32.4500, lng: 34.9200, name: "HADERA"),
    ])
    var live: NavState {
        NavState(fix: true, t: 1000, lat: 32.255, lng: 34.845, trkTrue: 10, trkMag: 5, gs: 95, alt: 1500,
                 next: .init(name: "NATANYA", distNm: 4.5, brgMag: 3, eteSec: 170, idx: 1, etaUtc: 171_000),
                 dest: .init(name: "HADERA", distNm: 12.3, eteSec: 470, etaUtc: 471_000),
                 count: 2, legStartAt: -200_000)
    }
    let size = CGSize(width: 198, height: 242)

    var snapshotDir: String? { ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] }

    // A store with the tiles this view needs, waited for (up to 30 s); nil without $SNAPSHOT_DIR.
    func tiles(for subject: LatLng, range: Double, layer: String) -> TileStore? {
        guard snapshotDir != nil else { return nil }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("navaid-tiles-\(UUID().uuidString)")
        let store = TileStore(dir: dir)
        let keys = MapView.tilesInView(lat: subject.lat, lng: subject.lng, radiusPx: 99, coverPx: hypot(99, 121), tileScale: 0.8, rangeNm: range, layer: layer)
        store.want(keys)
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline, !keys.allSatisfy({ store.image($0) != nil }) {
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        let got = keys.filter { store.image($0) != nil }.count
        XCTAssertGreaterThan(got, 0, "no \(layer) tile arrived from \(keys.first?.url ?? "")")
        return store
    }

    @MainActor
    func shoot(_ name: String, _ v: some View) throws {
        let r = ImageRenderer(content: v.frame(width: size.width, height: size.height))
        r.scale = 2
        let cg = try XCTUnwrap(r.cgImage, name)
        XCTAssertEqual(cg.width, 396)
        guard let dir = snapshotDir else { return }
        let url = URL(fileURLWithPath: dir).appendingPathComponent(name + ".png")
        let dest = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(dest, cg, nil)
        XCTAssertTrue(CGImageDestinationFinalize(dest))
    }

    @MainActor func testMaps() throws {
        let here = LatLng(lat: live.lat!, lng: live.lng!)
        let auto = MapProjection.autoRangeNm(live.next?.distNm)
        let cvfr = tiles(for: here, range: auto, layer: "CVFR")
        let view = WatchView.live(live, ageSec: nil, now: 2_000)
        // Track-up with every button showing (just touched), then faded.
        try shoot("map-live", MapView(view: view, route: route, tiles: cvfr, controlsShown: true, l10n: L10n(lang: "en"),
                                      onLayers: {}, onRange: {}, onToggleOrientation: {}))
        // As on the watch: the chart to the screen's edges, the labels and buttons inside the safe
        // area (a 31-pt clock strip on top).
        try shoot("map-safe-area", MapView(view: view, route: route, tiles: cvfr, controlsShown: true, l10n: L10n(lang: "en"),
                                           safeInsets: EdgeInsets(top: 31, leading: 0, bottom: 0, trailing: 0),
                                           onLayers: {}, onRange: {}, onToggleOrientation: {}))
        // The button on to the next page (the card), bottom corner; mirrored in Hebrew.
        try shoot("map-next", MapView(view: view, route: route, tiles: cvfr, controlsShown: true, l10n: L10n(lang: "en"),
                                      onLayers: {}, onRange: {}, onToggleOrientation: {}, onNext: {}))
        try shoot("map-next-he", MapView(view: view, route: route, tiles: cvfr, controlsShown: true, l10n: L10n(lang: "he"),
                                         onLayers: {}, onRange: {}, onToggleOrientation: {}, onNext: {}))
        // Every button at once, as on the watch: all in the corners, the middle of the chart clear.
        for lang in ["en", "he"] {
            try shoot("map-corners-" + lang, MapView(view: view, route: route, tiles: cvfr, rangeNm: 14, pan: LatLng(lat: 32.29, lng: 34.87),
                                                     controlsShown: true, l10n: L10n(lang: lang),
                                                     safeInsets: EdgeInsets(top: 31, leading: 0, bottom: 0, trailing: 0),
                                                     onLayers: {}, onRange: {}, onToggleOrientation: {}, onNext: {}))
        }
        try shoot("map-faded", MapView(view: view, route: route, tiles: cvfr, controlsShown: false, l10n: L10n(lang: "en"),
                                       onLayers: {}, onRange: {}, onToggleOrientation: {}))
        try shoot("map-live-he", MapView(view: view, route: route, tiles: cvfr, controlsShown: true, l10n: L10n(lang: "he"),
                                         onLayers: {}, onRange: {}, onToggleOrientation: {}))
        // North-up at 10 NM (the range button's step), and dragged away (the recenter button).
        let ten = tiles(for: here, range: 10, layer: "CVFR")
        try shoot("map-north-up-10nm", MapView(view: view, route: route, tiles: ten, rangeNm: 10, northUp: true, controlsShown: true,
                                               l10n: L10n(lang: "en"), onLayers: {}, onRange: {}, onToggleOrientation: {}))
        try shoot("map-panned", MapView(view: view, route: route, tiles: cvfr, pan: LatLng(lat: 32.29, lng: 34.87), controlsShown: false,
                                        l10n: L10n(lang: "en"), onLayers: {}, onRange: {}, onToggleOrientation: {}))
        // Satellite, with the credit its terms ask for.
        let sat = tiles(for: here, range: auto, layer: "Satellite")
        try shoot("map-satellite", MapView(view: view, route: route, tiles: sat, layer: "Satellite", controlsShown: false, l10n: L10n(lang: "en")))
        // No position from the phone: browsing north-up from the route, no aircraft.
        try shoot("map-browsing", MapView(view: .waiting, route: route, tiles: tiles(for: LatLng(lat: 32.1806, lng: 34.8347), range: 10, layer: "CVFR"),
                                          controlsShown: false, l10n: L10n(lang: "en")))
        // The phone silent, the watch's own GPS: true track on top, its GS and altitude below.
        let ownFix = OwnFix(lat: 32.21, lng: 34.84, trkTrue: 15, gs: 92, alt: 1450, at: 0)
        try shoot("map-own-gps", MapView(view: .gone, route: route, own: ownFix,
                                         tiles: tiles(for: LatLng(lat: 32.21, lng: 34.84), range: 10, layer: "CVFR"),
                                         controlsShown: false, l10n: L10n(lang: "en")))
        try shoot("layer-picker", LayerPicker(choice: "Satellite", l10n: L10n(lang: "en"), scrolls: false, onPick: { _ in }))
        try shoot("layer-picker-he", LayerPicker(choice: nil, l10n: L10n(lang: "he"), scrolls: false, onPick: { _ in }))
    }
}
