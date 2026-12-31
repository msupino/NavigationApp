import XCTest
@testable import NavAidWatchKit

// The Apple Watch complication in flight: the next waypoint and its ETA, kept in the App Group by
// the watch app and drawn by the widget extension -- the Pixel Watch complication's in-flight view
// (NavComplicationService.kt). watchOS rations complication reloads, so the watch app reloads only
// when what it shows changes, and the complication counts the ETE down by itself until the ETA.
final class WatchFlightTests: XCTestCase {
    func nav(_ name: String?, eta: Int64?, off: Bool = false, fix: Bool = true) -> NavState {
        NavState(fix: fix, t: 1_000, gs: 98, alt: 2480,
                 next: name.map { NavState.Target(name: $0, distNm: 5.1, brgMag: 61, eteSec: 187, idx: 1, etaUtc: eta) },
                 offRoute: off)
    }

    func testANextWaypointIsAFlight() throws {
        let f = try XCTUnwrap(WatchFlight.of(nav("BAZRA", eta: 188_000), receivedAt: 1_000, now: 1_000))
        XCTAssertEqual(f, WatchFlight(name: "BAZRA", off: false, eta: 188_000, at: 1_000, distNm: 5.1))
        // Shown until two minutes past the ETA, then the home base again.
        XCTAssertEqual(f.until, 188_000 + 120_000)
    }

    func testOffRouteIsAFlightWithoutAWaypoint() throws {
        let f = try XCTUnwrap(WatchFlight.of(nav(nil, eta: nil, off: true), receivedAt: 1_000, now: 1_000))
        XCTAssertTrue(f.off)
        XCTAssertNil(f.name)
        XCTAssertEqual(f.until, 1_000 + 120_000)
    }

    func testNoPositionOrAGonePictureIsNoFlight() {
        XCTAssertNil(WatchFlight.of(nav("BAZRA", eta: 188_000, fix: false), receivedAt: 1_000, now: 1_000))
        XCTAssertNil(WatchFlight.of(nav("BAZRA", eta: 188_000), receivedAt: 1_000, now: 1_000 + 61_000))
        XCTAssertNil(WatchFlight.of(nil, receivedAt: 1_000, now: 1_000))
    }

    func testReloadsOnlyWhenWhatItShowsChanges() {
        let a = WatchFlight(name: "BAZRA", off: false, eta: 188_000, at: 1_000)
        XCTAssertTrue(WatchFlight.needsReload(from: nil, to: a))          // a flight starts
        XCTAssertTrue(WatchFlight.needsReload(from: a, to: nil))          // it ends
        XCTAssertFalse(WatchFlight.needsReload(from: nil, to: nil))
        XCTAssertFalse(WatchFlight.needsReload(from: a, to: WatchFlight(name: "BAZRA", off: false, eta: 188_000 + 60_000, at: 30_000)))
        XCTAssertTrue(WatchFlight.needsReload(from: a, to: WatchFlight(name: "BAZRA", off: false, eta: 188_000 + 181_000, at: 30_000)))
        XCTAssertTrue(WatchFlight.needsReload(from: a, to: WatchFlight(name: "MITZPE", off: false, eta: 400_000, at: 30_000)))
        let off = WatchFlight(name: nil, off: true, eta: nil, at: 30_000)
        XCTAssertTrue(WatchFlight.needsReload(from: a, to: off))
        // Off route has no ETA to count to: it is kept on by a reload every 90 s while it lasts.
        XCTAssertFalse(WatchFlight.needsReload(from: off, to: WatchFlight(name: nil, off: true, eta: nil, at: 100_000)))
        XCTAssertTrue(WatchFlight.needsReload(from: off, to: WatchFlight(name: nil, off: true, eta: nil, at: 121_000)))
    }

    // watchOS rations reloads, so between them the distance is worked out from the ETA it counts to.
    func testTheDistanceRunsDownWithTheEte() throws {
        let f = WatchFlight(name: "BAZRA", off: false, eta: 601_000, at: 1_000, distNm: 20)
        XCTAssertEqual(try XCTUnwrap(f.distNm(at: 1_000)), 20, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(f.distNm(at: 301_000)), 10, accuracy: 1e-9)
        XCTAssertEqual(try XCTUnwrap(f.distNm(at: 0)), 20, accuracy: 1e-9)      // never more than was sent
        XCTAssertEqual(f.distText(at: 1_000), "~20 NM")
        XCTAssertEqual(f.distText(at: 301_000), "~10 NM")
        XCTAssertEqual(f.distText(at: 590_000), "<1 NM")
        XCTAssertNil(f.distText(at: 601_000))                                   // the ETA is past: not known
        XCTAssertNil(WatchFlight(name: "BAZRA", off: false, eta: nil, at: 1_000, distNm: 20).distText(at: 1_000))
        XCTAssertNil(WatchFlight(name: "BAZRA", off: false, eta: 601_000, at: 1_000).distText(at: 1_000))
    }

    func testTheDistanceIsRedrawnUntilTheEta() {
        let f = WatchFlight(name: "BAZRA", off: false, eta: 151_000, at: 1_000, distNm: 5)
        XCTAssertEqual(f.redraws(from: 1_000), [1_000, 31_000, 61_000, 91_000, 121_000, 151_000])
        // A long leg keeps to a bounded number of entries, the last still at the ETA.
        let long = WatchFlight(name: "BAZRA", off: false, eta: 7_201_000, at: 1_000, distNm: 200).redraws(from: 1_000)
        XCTAssertLessThanOrEqual(long.count, 62)
        XCTAssertEqual(long.last, 7_201_000)
        // Nothing to run down: drawn once.
        XCTAssertEqual(WatchFlight(name: nil, off: true, eta: nil, at: 1_000).redraws(from: 5_000), [5_000])
        XCTAssertEqual(f.redraws(from: 200_000), [200_000])
    }

    func testReloadsWhenTheDistanceShownIsOut() {
        let a = WatchFlight(name: "BAZRA", off: false, eta: 601_000, at: 1_000, distNm: 20)
        func next(_ d: Double?) -> WatchFlight { WatchFlight(name: "BAZRA", off: false, eta: 601_000, at: 301_000, distNm: d) }
        XCTAssertFalse(WatchFlight.needsReload(from: a, to: next(11.5)))        // 10 shown
        XCTAssertTrue(WatchFlight.needsReload(from: a, to: next(12.5)))
        // One kept by the app before it had a distance.
        XCTAssertTrue(WatchFlight.needsReload(from: WatchFlight(name: "BAZRA", off: false, eta: 601_000, at: 1_000), to: next(10)))
        XCTAssertEqual(WatchFlight.parse(#"{"name":"BAZRA","off":false,"eta":601000,"at":1000}"#),
                       WatchFlight(name: "BAZRA", off: false, eta: 601_000, at: 1_000))
    }

    func testRoundTripsThroughJson() throws {
        let a = WatchFlight(name: "BAZRA", off: false, eta: 188_000, at: 1_000, distNm: 5.1)
        XCTAssertEqual(WatchFlight.parse(a.json), a)
        XCTAssertNil(WatchFlight.parse(nil))
        XCTAssertNil(WatchFlight.parse("nope"))
    }
}
