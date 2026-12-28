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
        XCTAssertEqual(f, WatchFlight(name: "BAZRA", off: false, eta: 188_000, at: 1_000))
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

    func testRoundTripsThroughJson() throws {
        let a = WatchFlight(name: "BAZRA", off: false, eta: 188_000, at: 1_000)
        XCTAssertEqual(WatchFlight.parse(a.json), a)
        XCTAssertNil(WatchFlight.parse(nil))
        XCTAssertNil(WatchFlight.parse("nope"))
    }
}
