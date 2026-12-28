import XCTest
import SwiftUI
import ImageIO
@testable import NavAidWatchKit

// The card rendered at a 45 mm watch's size (198 x 242 pt, @2x), for the UI review: written to
// $SNAPSHOT_DIR when set (CI uploads them as an artifact). Each render must produce an image.
final class SnapshotTests: XCTestCase {
    let live = NavState(fix: true, t: 1000, lat: 32.2, lng: 34.9, trkMag: 53, gs: 98, alt: 2480,
                        next: .init(name: "BAZRA", distNm: 5.1, brgMag: 61, eteSec: 187, idx: 1, etaUtc: 188_000),
                        dest: .init(name: "LLHZ", distNm: 25.4, eteSec: 933, etaUtc: 934_000),
                        count: 4, altPlan: 2500)

    @MainActor
    func shoot(_ name: String, _ view: WatchView, lang: String = "en") throws {
        let r = ImageRenderer(content: CardView(view: view, l10n: L10n(lang: lang)).frame(width: 198, height: 242))
        r.scale = 2
        let cg = try XCTUnwrap(r.cgImage, name)
        XCTAssertEqual(cg.width, 396)
        guard let dir = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] else { return }
        let url = URL(fileURLWithPath: dir).appendingPathComponent(name + ".png")
        let dest = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(dest, cg, nil)
        XCTAssertTrue(CGImageDestinationFinalize(dest))
    }

    @MainActor func testCards() throws {
        try shoot("card-live", .live(live, ageSec: nil, now: 2_000))
        try shoot("card-live-he", .live(live, ageSec: nil, now: 2_000), lang: "he")
        try shoot("card-late", .live(live, ageSec: 30, now: 31_000))
        var off = live; off.offRoute = true; off.next = nil
        try shoot("card-off-route", .live(off, ageSec: nil, now: 2_000))
        var free = live; free.next = nil; free.dest = nil; free.extras.flight = .init(offAt: 1, onAt: nil)
        try shoot("card-free", .live(free, ageSec: nil, now: 2_000))
        try shoot("card-waiting", .waiting)
        try shoot("card-waiting-he", .waiting, lang: "he")
        try shoot("card-gone", .gone)
        try shoot("card-locating", .locating(long: true))
        try shoot("card-no-route-he", .noRoute, lang: "he")
        var hebrewName = live; hebrewName.next?.name = "בצרה"
        try shoot("card-hebrew-name", .live(hebrewName, ageSec: nil, now: 2_000))
    }
}
