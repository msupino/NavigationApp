import XCTest
import CoreGraphics
@testable import NavAidWatchKit

// The opening screen and NavAid's mark: the same timing as the Pixel Watch app's
// (ui/Opening.kt, OpeningTest), and the logo drawn inside its own 64-unit tile.
final class OpeningTests: XCTestCase {
    func testShownAtLeastBrieflyEvenWhenEverythingIsReady() {
        XCTAssertTrue(Opening.shown(elapsedMs: 0, loaded: true))
        XCTAssertTrue(Opening.shown(elapsedMs: 899, loaded: true))
        XCTAssertFalse(Opening.shown(elapsedMs: 900, loaded: true))
    }

    func testWaitsForTheSavedDataButNotForever() {
        XCTAssertTrue(Opening.shown(elapsedMs: 1_500, loaded: false))
        XCTAssertFalse(Opening.shown(elapsedMs: 2_500, loaded: false))
    }

    func testThePlaneGoesRoundOnceASecondAndAHalf() {
        XCTAssertEqual(Opening.orbitDegrees(0), 0, accuracy: 0.01)
        XCTAssertEqual(Opening.orbitDegrees(750), 180, accuracy: 0.01)
        XCTAssertEqual(Opening.orbitDegrees(1_500), 0, accuracy: 0.01)
    }

    func testTheMarkFitsItsTileWithThePlaneTopRight() {
        let box = CGRect(x: 0, y: 0, width: 64, height: 64)
        let plane = NavAidMark.plane.boundingBoxOfPath
        XCTAssertTrue(box.contains(plane), "\(plane)")
        // The plane flies up and to the right, away from the route's start at bottom left.
        XCTAssertGreaterThan(plane.midX, 32)
        XCTAssertLessThan(plane.midY, 32)
        XCTAssertTrue(box.contains(NavAidMark.route.boundingBoxOfPath))
        XCTAssertEqual(NavAidMark.start.boundingBoxOfPath.midX, 13, accuracy: 0.01)
        XCTAssertEqual(NavAidMark.start.boundingBoxOfPath.midY, 49, accuracy: 0.01)
    }
}
