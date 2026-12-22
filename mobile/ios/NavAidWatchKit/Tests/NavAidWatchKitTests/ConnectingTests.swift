import XCTest
@testable import NavAidWatchKit

// Opening the app: the snapshot saved last time is minutes old, and the phone's first message
// takes a moment. Until startGraceMs after the app comes on screen that reads "connecting", not
// the amber "No data from phone" (reported on 1.51 for the Pixel Watch; same rule here).
final class ConnectingTests: XCTestCase {
    private let live = NavState(fix: true, t: 0, lat: 32, lng: 35)

    func testAnOldSnapshotRightAfterStartIsConnecting() {
        XCTAssertEqual(viewOf(live, receivedAt: 1_000, now: 502_000, startedAt: 500_000), .connecting)
    }

    func testNothingSavedRightAfterStartIsConnecting() {
        XCTAssertEqual(viewOf(nil, receivedAt: 0, now: 502_000, startedAt: 500_000), .connecting)
    }

    func testPastTheGraceItIsGoneOrWaitingAgain() {
        let after: Int64 = 500_000 + startGraceMs + 1
        XCTAssertEqual(viewOf(live, receivedAt: 1_000, now: after, startedAt: 500_000), .gone)
        XCTAssertEqual(viewOf(nil, receivedAt: 0, now: after, startedAt: 500_000), .waiting)
    }

    func testAFreshMessageDuringTheGraceIsLive() {
        if case .live = viewOf(live, receivedAt: 501_000, now: 502_000, startedAt: 500_000) {} else { XCTFail("not live") }
    }
}
