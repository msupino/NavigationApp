import XCTest
import SwiftUI
@testable import NavAidWatchKit

// The map's next-page arrow points the way the pages actually go. The pages (a TabView) follow
// the watch's own language; NavAid's language comes from the phone and can differ -- reported:
// "the > was shown as <, while the pages scrolled to the right". So the arrow takes the pages'
// direction, not NavAid's.
final class PageArrowTests: XCTestCase {
    func testLeftToRightPagesPointRightFromTheRightEdge() {
        let a = MapView.pageArrow(.leftToRight)
        XCTAssertEqual(a.symbol, "chevron.right")
        XCTAssertEqual(a.trailing, true)
    }

    func testRightToLeftPagesPointLeftFromTheLeftEdge() {
        let a = MapView.pageArrow(.rightToLeft)
        XCTAssertEqual(a.symbol, "chevron.left")
        XCTAssertEqual(a.trailing, false)
    }
}
