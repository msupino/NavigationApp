import XCTest
@testable import NavAidWatchKit

// The map's maths: the Pixel Watch app's cases (mobile/android/wear src/test TileMathTest.kt,
// MapProjectionTest.kt), same inputs, same answers -- the two watches draw the same map.

// The chart under the map: Web Mercator tiles (256 px), the same ones the phone app draws.
final class TileMathTests: XCTestCase {
    func testWorldPixelsAtZoomZero() {
        let p = TileMath.worldPx(lat: 0, lng: 0, z: 0)
        XCTAssertEqual(p.x, 128, accuracy: 1e-9)
        XCTAssertEqual(p.y, 128, accuracy: 1e-9)
        XCTAssertEqual(TileMath.worldPx(lat: 0, lng: 180, z: 1).x, 512, accuracy: 1e-9)
    }

    func testTileOfHerzliya() {
        // The tile the mirror serves for central Israel (probed: z10 611/415).
        XCTAssertEqual(TileMath.tileAt(lat: 32.2, lng: 34.95, z: 10), TileKey(z: 10, x: 611, y: 415))
    }

    func testUrlIsTheMirror() {
        XCTAssertEqual(TileKey(z: 10, x: 611, y: 415).url, "https://navaid-tiles.supino.org/CVFR/10/611/415.png")
    }

    func testZoomMatchesTheMapScale() {
        let lat = 32.0
        for z in 8...12 {
            let pxPerNm = 1.0 / TileMath.nmPerWorldPx(lat: lat, z: z)    // 1 world px per screen px
            XCTAssertEqual(TileMath.zoomFor(pxPerNm: pxPerNm, lat: lat), z)
        }
        XCTAssertEqual(TileMath.zoomFor(pxPerNm: 0.001, lat: lat), TileMath.minZoom)
        XCTAssertEqual(TileMath.zoomFor(pxPerNm: 10_000, lat: lat), TileMath.maxZoom)
    }

    func testTilesCoveringAViewIncludeTheCentreAndAreBounded() {
        let keys = TileMath.tilesAround(lat: 32.2, lng: 34.95, z: 10, radiusWorldPx: 300)
        XCTAssertTrue(keys.contains(TileKey(z: 10, x: 611, y: 415)))
        XCTAssertTrue((4...16).contains(keys.count))
        XCTAssertTrue(keys.allSatisfy { $0.z == 10 })
    }

    func testTileCornerIsTheInverse() {
        let k = TileMath.tileAt(lat: 32.2, lng: 34.95, z: 10)
        let c = TileMath.cornerLatLng(z: k.z, x: k.x, y: k.y)
        let p = TileMath.worldPx(lat: c.lat, lng: c.lng, z: k.z)
        XCTAssertEqual(p.x, Double(k.x) * 256, accuracy: 1e-6)
        XCTAssertEqual(p.y, Double(k.y) * 256, accuracy: 1e-6)
        XCTAssertLessThan(TileMath.cornerLatLng(z: k.z, x: k.x, y: k.y + 1).lat, c.lat)   // y grows southward
    }

    func testZoomForADenseScreenIsOneLevelOut() {
        let pxPerNm = 1.0 / TileMath.nmPerWorldPx(lat: 32, z: 11)
        XCTAssertEqual(TileMath.zoomFor(pxPerNm: pxPerNm, lat: 32, tileScale: 2), 10)
    }

    func testCorridorCoversTheLegs() {
        let pts = [RouteState.Point(lat: 32.18, lng: 34.83, name: "A"), RouteState.Point(lat: 31.80, lng: 34.95, name: "B")]
        let keys = TileMath.corridor(pts, z: 11, halfWidthNm: 3)
        XCTAssertTrue(keys.contains(TileMath.tileAt(lat: 32.18, lng: 34.83, z: 11)))
        XCTAssertTrue(keys.contains(TileMath.tileAt(lat: 31.80, lng: 34.95, z: 11)))
        XCTAssertTrue(keys.contains(TileMath.tileAt(lat: 31.99, lng: 34.89, z: 11)))
        XCTAssertLessThan(keys.count, 40)
    }

    func testAncestorAndItsPiece() {
        let k = TileKey(z: 13, x: 4893, y: 3323)
        XCTAssertEqual(TileMath.ancestor(k, up: 1), TileKey(z: 12, x: 2446, y: 1661))
        XCTAssertEqual(TileMath.ancestor(k, up: 2), TileKey(z: 11, x: 1223, y: 830))
        // 4893 = 1223*4 + 1, 3323 = 830*4 + 3: the second column, fourth row of 64-px pieces.
        let p = TileMath.pieceOf(k, up: 2, parentPx: 256)
        XCTAssertEqual(p.left, 64); XCTAssertEqual(p.top, 192); XCTAssertEqual(p.size, 64)
        XCTAssertEqual(TileMath.maxPrefetchZoom, TileMath.maxZoom)
    }
}

final class ChartLayerTests: XCTestCase {
    func testPhoneLayersMapToTheMirror() {
        XCTAssertEqual(ChartLayer.fromPhone("CVFR"), "CVFR")
        XCTAssertEqual(ChartLayer.fromPhone("Navigation"), "Israel-Navigation")
        XCTAssertEqual(ChartLayer.fromPhone("Low Alt"), "LSA-Low-Altitude")
        XCTAssertEqual(ChartLayer.fromPhone("Helicopters"), "Israel-Helicopters")
        XCTAssertEqual(ChartLayer.fromPhone("Satellite"), "Satellite")
        XCTAssertEqual(ChartLayer.fromPhone("OpenStreetMap"), "OSM")
        XCTAssertEqual(ChartLayer.fromPhone("OpenFlightMaps"), "CVFR")
        XCTAssertEqual(ChartLayer.fromPhone(nil), "CVFR")
    }

    func testUrlsGoToEachServer() {
        // Esri's tile path is z/y/x.
        XCTAssertEqual(TileKey(z: 10, x: 612, y: 412, layer: "Satellite").url,
                       "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/10/412/612")
        XCTAssertEqual(TileKey(z: 10, x: 612, y: 412, layer: "OSM").url, "https://tile.openstreetmap.org/10/612/412.png")
        XCTAssertEqual(TileKey(z: 9, x: 1, y: 2, layer: "LSA-Low-Altitude").url, "https://navaid-tiles.supino.org/LSA-Low-Altitude/9/1/2.png")
    }

    func testOnlyTheAppsOwnChartsArePrefetchedAndCredited() {
        XCTAssertTrue(ChartLayer.prefetchable("CVFR"))
        XCTAssertFalse(ChartLayer.prefetchable("Satellite"))
        XCTAssertFalse(ChartLayer.prefetchable("OSM"))
        XCTAssertEqual(ChartLayer.credit("OSM"), "© OpenStreetMap")
        XCTAssertEqual(ChartLayer.credit("Satellite"), "Imagery © Esri")
        XCTAssertNil(ChartLayer.credit("CVFR"))
    }

    func testTheWatchsChoiceWinsOverThePhone() {
        let route = RouteState(points: [], layer: "LSA-Low-Altitude")
        XCTAssertEqual(ChartLayer.effective(choice: nil, route: route), "LSA-Low-Altitude")
        XCTAssertEqual(ChartLayer.effective(choice: "Helicopters", route: route), "Israel-Helicopters")
        XCTAssertEqual(ChartLayer.effective(choice: nil, route: nil), "CVFR")
        XCTAssertEqual(ChartLayer.choices, ["CVFR", "Navigation", "Low Alt", "Helicopters", "Satellite", "OpenStreetMap"])
    }

    func testRouteParse() {
        let r = RouteState.parse(#"{"v":1,"layer":"Low Alt","pts":[[32.18,34.83,"LLHZ"],[32.18,35.0,"MID"]]}"#)
        XCTAssertEqual(r?.points.count, 2)
        XCTAssertEqual(r?.points[0].name, "LLHZ")
        XCTAssertEqual(r?.layer, "LSA-Low-Altitude")
        XCTAssertEqual(RouteState.parse(#"{"v":1,"pts":[]}"#)?.layer, "CVFR")
        XCTAssertNil(RouteState.parse(#"{"v":2,"pts":[]}"#))
        XCTAssertNil(RouteState.parse("garbage"))
    }

    // The phone sends the map's look (the gist's watch* tunables); anything missing, unreadable or
    // out of range keeps the watch's default.
    func testRouteCarriesItsStyle() {
        let st = RouteState.parse(##"{"v":1,"style":{"routeColor":"#ff8800","routeWidthPx":8,"waypointRadiusPx":10,"chartDim":0.5},"pts":[]}"##)?.style
        XCTAssertEqual(st?.routeColor, 0xFF8800)
        XCTAssertEqual(st?.routeWidthPx, 8)
        XCTAssertEqual(st?.waypointRadiusPx, 10)
        XCTAssertEqual(st?.chartDim, 0.5)
        XCTAssertEqual(st?.waypointColor, RouteStyle().waypointColor)
        XCTAssertEqual(RouteState.parse(#"{"v":1,"pts":[]}"#)?.style, RouteStyle())
        XCTAssertEqual(RouteState.parse(#"{"v":1,"style":{"routeColor":"green","routeWidthPx":-3,"chartDim":4},"pts":[]}"#)?.style, RouteStyle())
    }
}

final class MapProjectionTests: XCTestCase {
    let c = 100.0
    func proj(_ trk: Int?, northUp: Bool = false) -> MapProjection {
        MapProjection(centerLat: 32, centerLng: 35, trackTrue: trk, pxPerNm: 10, cx: c, cy: c, northUp: northUp)
    }
    let oneNmEast = (1.0 / 60) / cos(32.0 * .pi / 180)

    func testNorthIsUpWithoutATrack() {
        let p = proj(nil).toScreen(lat: 32 + 1.0 / 60, lng: 35)
        XCTAssertEqual(p.x, c, accuracy: 0.5); XCTAssertEqual(p.y, c - 10, accuracy: 0.5)
    }

    func testEastIsRightWithoutATrack() {
        let p = proj(nil).toScreen(lat: 32, lng: 35 + oneNmEast)
        XCTAssertEqual(p.x, c + 10, accuracy: 0.5); XCTAssertEqual(p.y, c, accuracy: 0.5)
    }

    func testTrackUpPutsTheTrackAtTheTop() {
        let p = proj(90).toScreen(lat: 32, lng: 35 + oneNmEast)
        XCTAssertEqual(p.x, c, accuracy: 0.5); XCTAssertEqual(p.y, c - 10, accuracy: 0.5)
        let n = proj(90).toScreen(lat: 32 + 1.0 / 60, lng: 35)
        XCTAssertEqual(n.x, c - 10, accuracy: 0.5); XCTAssertEqual(n.y, c, accuracy: 0.5)
    }

    func testNorthUpIgnoresTrack() {
        let e = proj(90, northUp: true).toScreen(lat: 32, lng: 35 + oneNmEast)
        XCTAssertEqual(e.x, c + 10, accuracy: 0.5); XCTAssertEqual(e.y, c, accuracy: 0.5)
    }

    func testScaleFitsTheNextWaypoint() {
        XCTAssertEqual(MapProjection.pxPerNmFor(distNm: 10, radiusPx: 100), 7, accuracy: 0.01)
        XCTAssertEqual(MapProjection.pxPerNmFor(distNm: 0.3, radiusPx: 100), 35, accuracy: 0.01)
        XCTAssertEqual(MapProjection.pxPerNmFor(distNm: 400, radiusPx: 100), 1.4, accuracy: 0.01)
        XCTAssertEqual(MapProjection.pxPerNmFor(distNm: nil, radiusPx: 100), 7, accuracy: 0.01)
    }

    // The card's arrow and the map agree: the arrow's turn is where the map draws the waypoint.
    func testArrowPointsWhereTheMapDrawsTheWaypoint() {
        let varE = 5
        for trkTrue in [0, 58, 160, 261, 350] {
            for brgTrue in [10, 90, 214, 300] {
                let lat = 32.0, lng = 35.0, d = 3.0
                let wLat = lat + d * cos(Double(brgTrue) * .pi / 180) / 60
                let wLng = lng + d * sin(Double(brgTrue) * .pi / 180) / 60 / cos(lat * .pi / 180)
                let p = MapProjection(centerLat: lat, centerLng: lng, trackTrue: trkTrue, pxPerNm: 10, cx: 0, cy: 0).toScreen(lat: wLat, lng: wLng)
                let screenDeg = Int((atan2(p.x, -p.y) * 180 / .pi).rounded())
                let rel = Fmt.relativeBearing((brgTrue - varE + 360) % 360, trk: (trkTrue - varE + 360) % 360)
                let diff = ((screenDeg - rel) % 360 + 540) % 360 - 180
                XCTAssertLessThanOrEqual(abs(diff), 1, "trk \(trkTrue) brg \(brgTrue)")
            }
        }
    }

    // A double tap zooms in one step: half the range, never past the crown's own limits.
    func testDoubleTapZoom() {
        XCTAssertEqual(MapProjection.doubleTapZoom(10), 5, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.doubleTapZoom(1.5), 1, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.doubleTapZoom(0.15, layer: ChartLayer.satellite), 0.1, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.doubleTapZoom(400), 80, accuracy: 1e-9)
    }

    func testCrownZoom() {
        XCTAssertEqual(MapProjection.autoRangeNm(5.1), 5.1, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.autoRangeNm(0.3), 2, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.autoRangeNm(nil), 10, accuracy: 1e-9)
        let inward = MapProjection.crownZoom(10, scrollPx: 100)
        XCTAssertLessThan(inward, 10)
        XCTAssertGreaterThan(MapProjection.crownZoom(10, scrollPx: -100), 10)
        XCTAssertEqual(MapProjection.crownZoom(inward, scrollPx: -100), 10, accuracy: 1e-6)
        XCTAssertEqual(MapProjection.crownZoom(1.2, scrollPx: 10_000), 1, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.crownZoom(60, scrollPx: -10_000), 80, accuracy: 1e-9)
    }

    // Satellite zooms on past the charts' last level: the crown to 0.1 NM, tiles to 17.
    func testSatelliteZoomsDeeper() {
        XCTAssertEqual(MapProjection.crownZoom(1.2, scrollPx: 10_000, layer: ChartLayer.satellite), 0.1, accuracy: 1e-9)
        XCTAssertEqual(MapProjection.crownZoom(1.2, scrollPx: 10_000, layer: ChartLayer.defaultLayer), 1, accuracy: 1e-9)
        XCTAssertEqual(TileMath.zoomFor(pxPerNm: 10_000, lat: 32, layer: ChartLayer.satellite), 17)
        XCTAssertEqual(TileMath.zoomFor(pxPerNm: 10_000, lat: 32, layer: ChartLayer.defaultLayer), TileMath.maxZoom)
        // The closest range on a 92 px face asks for level 16 imagery, not a stretched 13.
        let pxPerNm = MapProjection.pxPerNmForRange(0.1, radiusPx: 92)
        XCTAssertEqual(TileMath.zoomFor(pxPerNm: pxPerNm, lat: 32, tileScale: 0.8, layer: ChartLayer.satellite), 16)
        // Back on a chart, a satellite range no closer than the chart goes; automatic stays automatic.
        XCTAssertEqual(MapProjection.rangeFor(0.25, layer: ChartLayer.defaultLayer), 1)
        XCTAssertEqual(MapProjection.rangeFor(0.25, layer: ChartLayer.satellite), 0.25)
        XCTAssertNil(MapProjection.rangeFor(nil, layer: ChartLayer.satellite))
    }

    func testPanIsTheInverse() {
        for trk in [nil, 0, 58, 200] as [Int?] {
            let p = MapProjection(centerLat: 32.2, centerLng: 34.9, trackTrue: trk, pxPerNm: 30, cx: 192, cy: 192)
            let s = p.toScreen(lat: 32.25, lng: 34.97)
            let b = p.toLatLng(x: s.x, y: s.y)
            XCTAssertEqual(b.lat, 32.25, accuracy: 1e-6); XCTAssertEqual(b.lng, 34.97, accuracy: 1e-6)
        }
        let moved = MapProjection(centerLat: 32.2, centerLng: 34.9, trackTrue: nil, pxPerNm: 30, cx: 192, cy: 192).panned(dx: 30, dy: 0)
        XCTAssertLessThan(moved.lng, 34.9)                     // finger right: the map moves right
        XCTAssertEqual(moved.lat, 32.2, accuracy: 1e-6)
    }

    func testOwnshipRangeStepsAndFading() {
        XCTAssertEqual(MapProjection.ownshipRotation(trackTrue: 58, northUp: false), 0)
        XCTAssertEqual(MapProjection.ownshipRotation(trackTrue: 58, northUp: true), 58)
        XCTAssertEqual(MapProjection.nextRange(nil), 5)
        XCTAssertEqual(MapProjection.nextRange(5), 10)
        XCTAssertEqual(MapProjection.nextRange(10), 20)
        XCTAssertNil(MapProjection.nextRange(20))
        XCTAssertEqual(MapProjection.nextRange(7.3), 10)
        XCTAssertTrue(MapProjection.controlsShown(lastTouchAt: 1_000, now: 3_900, voiceOver: false))
        XCTAssertFalse(MapProjection.controlsShown(lastTouchAt: 1_000, now: 4_100, voiceOver: false))
        XCTAssertTrue(MapProjection.controlsShown(lastTouchAt: 1_000, now: 99_000, voiceOver: true))
    }
}

// What the map centres on: the phone's live position, else browsing (north-up, no aircraft) from
// the last known position or the route's start; a drag overrides the centre.
final class MapSubjectTests: XCTestCase {
    let route = RouteState(points: [.init(lat: 32.0, lng: 34.8, name: "A"), .init(lat: 32.4, lng: 35.0, name: "B")])
    let nav = NavState(fix: true, t: 0, lat: 32.2, lng: 34.9, trkTrue: 58)

    func testPhoneFirstThenBrowsing() {
        let s = mapSubject(live: nav, lastKnown: nil, route: route, pan: nil)
        XCTAssertEqual(s?.lat, 32.2); XCTAssertEqual(s?.trackTrue, 58); XCTAssertEqual(s?.ownship, true)
        let last = mapSubject(live: nil, lastKnown: nav, route: route, pan: nil)
        XCTAssertEqual(last?.lat, 32.2); XCTAssertNil(last?.trackTrue); XCTAssertEqual(last?.ownship, false)
        XCTAssertEqual(mapSubject(live: nil, lastKnown: nil, route: route, pan: nil)?.lat, 32.0)
        XCTAssertNil(mapSubject(live: nil, lastKnown: nil, route: nil, pan: nil))
    }

    // The phone first, then the watch's own GPS (track-up, with an aircraft), then browsing.
    func testThenTheWatchsOwnGps() {
        let own = OwnFix(lat: 31.0, lng: 34.0, trkTrue: 10, gs: 50, alt: 900, at: 0)
        XCTAssertEqual(mapSubject(live: nav, own: own, lastKnown: nil, route: route, pan: nil)?.lat, 32.2)
        let s = mapSubject(live: nil, own: own, lastKnown: nav, route: route, pan: nil)
        XCTAssertEqual(s?.lat, 31.0); XCTAssertEqual(s?.trackTrue, 10); XCTAssertEqual(s?.ownship, true)
    }

    // From CoreLocation's units: a track only when moving (a standing watch's course is noise),
    // knots, feet; CoreLocation's -1 means "not known".
    func testOwnFixFromCoreLocation() {
        let f = OwnFix.from(lat: 32, lng: 35, courseDeg: 58.4, speedMps: 50, altitudeM: 300, altitudeValid: true, at: 7)
        XCTAssertEqual(f.trkTrue, 58); XCTAssertEqual(f.gs, 97); XCTAssertEqual(f.alt, 984); XCTAssertEqual(f.at, 7)
        let still = OwnFix.from(lat: 32, lng: 35, courseDeg: 200, speedMps: 1, altitudeM: 0, altitudeValid: false, at: 0)
        XCTAssertNil(still.trkTrue); XCTAssertEqual(still.gs, 2); XCTAssertNil(still.alt)
        let unknown = OwnFix.from(lat: 32, lng: 35, courseDeg: -1, speedMps: -1, altitudeM: 0, altitudeValid: true, at: 0)
        XCTAssertNil(unknown.trkTrue); XCTAssertNil(unknown.gs)
        XCTAssertEqual(OwnFix.from(lat: 0, lng: 0, courseDeg: 359.7, speedMps: 20, altitudeM: 0, altitudeValid: true, at: 0).trkTrue, 0)
        // Used only while fresh (10 s) and only while the phone sends no live position.
        XCTAssertTrue(OwnFix.usable(f, phoneLive: false, now: 10_000))
        XCTAssertFalse(OwnFix.usable(f, phoneLive: true, now: 10_000))
        XCTAssertFalse(OwnFix.usable(f, phoneLive: false, now: 10_008))
    }

    // A turned map on a tall face: every screen corner lies on a tile that is asked for.
    func testTheTilesFillTheCornersOfATurnedFace() {
        let w = 198.0, h = 242.0, radius = 99.0, range = 10.0
        let pxPerNm = MapProjection.pxPerNmForRange(range, radiusPx: radius)
        let keys = MapView.tilesInView(lat: 32.21, lng: 34.84, radiusPx: radius, coverPx: hypot(w, h) / 2, tileScale: 0.8,
                                       rangeNm: range, layer: "CVFR")
        let z = keys.first!.z
        for trk in [0, 15, 45, 300] {
            let p = MapProjection(centerLat: 32.21, centerLng: 34.84, trackTrue: trk, pxPerNm: pxPerNm, cx: w / 2, cy: h / 2)
            for (x, y) in [(0.0, 0.0), (w, 0), (0, h), (w, h)] {
                let c = p.toLatLng(x: x, y: y)
                XCTAssertTrue(keys.contains(TileMath.tileAt(lat: c.lat, lng: c.lng, z: z, layer: "CVFR")), "corner \(x),\(y) at \(trk)")
            }
        }
    }

    func testADragOverridesTheCentreButKeepsTheAircraft() {
        let s = mapSubject(live: nav, lastKnown: nil, route: route, pan: LatLng(lat: 32.5, lng: 35.1))
        XCTAssertEqual(s?.lat, 32.5); XCTAssertEqual(s?.ownLat, 32.2); XCTAssertEqual(s?.ownship, true)
    }
}
