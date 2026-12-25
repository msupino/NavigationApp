import XCTest
@testable import NavAidWatchKit

// The same cases as the Pixel Watch app's StayOnTest: while a flight is running the app stays on
// screen when the watch dims, the next-waypoint card shown dimmed.
final class StayOnTests: XCTestCase {
    let wp = NavState.Target(name: "BAZRA", distNm: 5.1, brgMag: 61, eteSec: 187)
    var flying: NavState { NavState(fix: true, t: 0, lat: 32.0, lng: 35.0, next: wp) }

    func testALiveFlightStaysOn() { XCTAssertTrue(stayOn(.live(flying, ageSec: nil, now: 0))) }
    func testALatePictureStillStaysOn() { XCTAssertTrue(stayOn(.live(flying, ageSec: 30, now: 0))) }
    func testOnlyTheDestinationLeftStaysOn() {
        var n = flying; n.next = nil; n.dest = wp
        XCTAssertTrue(stayOn(.live(n, ageSec: nil, now: 0)))
    }
    func testOnTheGroundWithNoRouteItDoesNot() {
        var n = flying; n.next = nil
        XCTAssertFalse(stayOn(.live(n, ageSec: nil, now: 0)))
        n.extras.flight = .init(offAt: 1, onAt: 2)                      // landed
        XCTAssertFalse(stayOn(.live(n, ageSec: nil, now: 0)))
    }
    func testInTheAirWithNoRouteOrOffItItStaysOn() {
        var n = flying; n.next = nil; n.extras.flight = .init(offAt: 1, onAt: nil)
        XCTAssertTrue(stayOn(.live(n, ageSec: nil, now: 0)))
        n.offRoute = true
        XCTAssertTrue(stayOn(.live(n, ageSec: 30, now: 0)))
    }
    func testNoFixGoneOrWaitingDoNot() {
        XCTAssertFalse(stayOn(.noFix)); XCTAssertFalse(stayOn(.gone)); XCTAssertFalse(stayOn(.waiting))
    }
    func testTheReturnToClockHintIsInBothLanguages() {
        XCTAssertTrue(L10n(lang: "en").keepOnHint.contains("Return to Clock"))
        XCTAssertFalse(L10n(lang: "he").keepOnHint.isEmpty)
    }
}
