import XCTest
@testable import NavAidWatchKit

// Reported: "why watch still shows no data from phone, and to activate location on phone, and then
// changes to the information screens?" The watch was waiting for its own GPS, not for the phone.
// Same cases as the Pixel Watch's OwnGpsMessageTest.
final class OwnGpsMessageTests: XCTestCase {
    func testWhileItsOwnGpsLooksItSaysSo() {
        for phone in [WatchView.waiting, .gone, .noFix] {
            XCTAssertEqual(withOwnGps(phone, allowed: true, hasFix: false, sinceStartMs: 9_000), .locating(long: false))
            XCTAssertEqual(withOwnGps(phone, allowed: true, hasFix: false, sinceStartMs: locatingHintMs), .locating(long: true))
        }
    }

    func testAPositionButNothingToFlyIsNoRoute() {
        XCTAssertEqual(withOwnGps(.gone, allowed: true, hasFix: true, sinceStartMs: 9_000), .noRoute)
    }

    func testThePhoneIsAskedForOnlyWhenTheWatchMayNotLocate() {
        XCTAssertEqual(withOwnGps(.gone, allowed: false, hasFix: false, sinceStartMs: 9_000), .gone)
        XCTAssertEqual(withOwnGps(.waiting, allowed: false, hasFix: false, sinceStartMs: 9_000), .waiting)
    }

    func testTheLogoAndALivePictureStay() {
        XCTAssertEqual(withOwnGps(.connecting, allowed: true, hasFix: false, sinceStartMs: 2_000), .connecting)
        let live = WatchView.live(NavState(fix: true, t: 0, lat: 32, lng: 35), ageSec: 30, now: 1)
        XCTAssertEqual(withOwnGps(live, allowed: true, hasFix: false, sinceStartMs: 90_000), live)
    }
}
