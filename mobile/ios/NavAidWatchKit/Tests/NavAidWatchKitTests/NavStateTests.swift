import XCTest
@testable import NavAidWatchKit

// The same cases as the Pixel Watch app's NavStateTest / GlanceTest / ViewOfTest: one message
// format, read the same way on both watches.
final class NavStateTests: XCTestCase {
    let msg = """
    {"v":1,"fix":true,"t":1000,"lat":32.2,"lng":34.9,"trkTrue":58,"trkMag":53,"gs":98,"alt":2480,
     "magVar":5,"count":4,"altPlan":2500,"legStartAt":500,"offRoute":false,
     "next":{"idx":1,"name":"BAZRA","distNm":5.1,"brgTrue":66,"brgMag":61,"eteSec":187,"etaUtc":188000},
     "dest":{"name":"LLHZ","distNm":25.4,"eteSec":933,"etaUtc":934000}}
    """

    func testParsesEveryField() throws {
        let n = try XCTUnwrap(NavState.parse(msg))
        XCTAssertTrue(n.fix)
        XCTAssertEqual(n.t, 1000)
        XCTAssertEqual(n.lat, 32.2)
        XCTAssertEqual(n.trkMag, 53)
        XCTAssertEqual(n.trkTrue, 58)
        XCTAssertEqual(n.gs, 98)
        XCTAssertEqual(n.alt, 2480)
        XCTAssertEqual(n.count, 4)
        XCTAssertEqual(n.altPlan, 2500)
        XCTAssertEqual(n.legStartAt, 500)
        XCTAssertFalse(n.offRoute)
        XCTAssertEqual(n.next, NavState.Target(name: "BAZRA", distNm: 5.1, brgMag: 61, eteSec: 187, idx: 1, etaUtc: 188_000, brgTrue: 66))
        XCTAssertEqual(n.dest?.name, "LLHZ")
        XCTAssertNil(n.dest?.brgMag)
    }

    func testNullsStayNull() throws {
        let n = try XCTUnwrap(NavState.parse(#"{"v":1,"fix":true,"t":1,"gs":null,"alt":null,"trkMag":null,"next":null}"#))
        XCTAssertNil(n.gs)
        XCTAssertNil(n.alt)
        XCTAssertNil(n.trkMag)
        XCTAssertNil(n.next)
    }

    // A newer message version, or garbage: nothing, never a misread figure.
    func testRefusesOtherVersionsAndGarbage() {
        XCTAssertNil(NavState.parse(#"{"v":2,"fix":true,"t":1}"#))
        XCTAssertNil(NavState.parse("not json"))
        XCTAssertNil(NavState.parse("[1,2]"))
    }

    func testATargetWithoutADistanceIsDropped() throws {
        let n = try XCTUnwrap(NavState.parse(#"{"v":1,"fix":true,"t":1,"next":{"name":"X"}}"#))
        XCTAssertNil(n.next)
    }

    func testFreshness() {
        XCTAssertEqual(NavState.freshness(receivedAt: 0, now: 20_000), .live)
        XCTAssertEqual(NavState.freshness(receivedAt: 0, now: 20_001), .stale)
        XCTAssertEqual(NavState.freshness(receivedAt: 0, now: 60_001), .gone)
    }

    func testReceivedAtNeverInTheFuture() {
        XCTAssertEqual(NavState.receivedAt(sentAt: 900, now: 1000), 900)
        XCTAssertEqual(NavState.receivedAt(sentAt: 5000, now: 1000), 1000)
        XCTAssertEqual(NavState.receivedAt(sentAt: nil, now: 1000), 1000)
    }
}

final class FmtTests: XCTestCase {
    func testFigures() {
        XCTAssertEqual(Fmt.heading(5), "005")
        XCTAssertEqual(Fmt.heading(nil), "---")
        XCTAssertEqual(Fmt.distNm(5.14), "5.1")
        XCTAssertEqual(Fmt.distNm(25.6), "26")
        XCTAssertEqual(Fmt.distNm(nil), "--")
        // A whole number has no ".0" (as on the Pixel Watch, where "5.0 NM" wrapped the range button).
        XCTAssertEqual(Fmt.distNm(5.0), "5")
        XCTAssertEqual(Fmt.distNm(4.97), "5")
        XCTAssertEqual(Fmt.distNm(0.02), "0")
        XCTAssertEqual(Fmt.distNm(2.5), "2.5")
        XCTAssertEqual(Fmt.ete(187), "3:07")
        XCTAssertEqual(Fmt.ete(3720), "1:02h")
        XCTAssertEqual(Fmt.ete(nil), "--:--")
        XCTAssertEqual(Fmt.zulu(188_000), "00:03Z")
        XCTAssertEqual(Fmt.zulu(nil), "--:--Z")
        XCTAssertEqual(Fmt.eteNow(etaUtc: 188_000, now: 2_000), 186)
        XCTAssertEqual(Fmt.eteNow(etaUtc: 1_000, now: 2_000), 0)
        XCTAssertNil(Fmt.eteNow(etaUtc: nil, now: 2_000))
    }

    func testRelativeBearing() {
        XCTAssertEqual(Fmt.relativeBearing(61, trk: 53), 8)
        XCTAssertEqual(Fmt.relativeBearing(10, trk: 350), 20)
        XCTAssertEqual(Fmt.relativeBearing(350, trk: 10), -20)
        XCTAssertEqual(Fmt.relativeBearing(180, trk: 0), 180)
        XCTAssertEqual(Fmt.relativeBearing(90, trk: nil), 90)
    }

    // A name in the other script must not reorder the figures beside it.
    func testNamesAreIsolated() {
        XCTAssertEqual(Fmt.name("בצרה"), "\u{2068}בצרה\u{2069}")
    }
}

final class GlanceAndViewTests: XCTestCase {
    let nav = NavState(fix: true, t: 1000, lat: 32.2, lng: 34.9, trkMag: 53, gs: 98, alt: 2480,
                       next: .init(name: "BAZRA", distNm: 5.1, brgMag: 61, eteSec: 187, idx: 1, etaUtc: 188_000))

    func testLiveGlanceCountsDownFromTheEta() throws {
        let g = try XCTUnwrap(glanceOf(nav, receivedAt: 1_000, now: 2_000))
        XCTAssertEqual(g.name, "BAZRA")
        XCTAssertEqual(g.eteSec, 186)
        XCTAssertNil(g.ageSec)
    }

    func testLateGlanceCarriesItsAge() {
        XCTAssertEqual(glanceOf(nav, receivedAt: 1_000, now: 31_000)?.ageSec, 30)
    }

    func testNoGlanceWhenGoneNoFixOrNoNext() {
        XCTAssertNil(glanceOf(nav, receivedAt: 1_000, now: 62_000))
        var noFix = nav; noFix.fix = false
        XCTAssertNil(glanceOf(noFix, receivedAt: 1_000, now: 2_000))
        var noNext = nav; noNext.next = nil
        XCTAssertNil(glanceOf(noNext, receivedAt: 1_000, now: 2_000))
        XCTAssertNil(glanceOf(nil, receivedAt: 0, now: 2_000))
        var off = noNext; off.offRoute = true
        XCTAssertEqual(glanceOf(off, receivedAt: 1_000, now: 2_000)?.offRoute, true)
    }

    func testViewOf() {
        XCTAssertEqual(viewOf(nil, receivedAt: 0, now: 1), .waiting)
        XCTAssertEqual(viewOf(nav, receivedAt: 0, now: 61_000), .gone)
        var noFix = nav; noFix.fix = false
        XCTAssertEqual(viewOf(noFix, receivedAt: 0, now: 1_000), .noFix)
        XCTAssertEqual(viewOf(nav, receivedAt: 0, now: 1_000), .live(nav, ageSec: nil, now: 1_000))
        XCTAssertEqual(viewOf(nav, receivedAt: 0, now: 30_000), .live(nav, ageSec: 30, now: 30_000))
    }

    func testHebrewStrings() {
        XCTAssertEqual(L10n(lang: "he").offRoute, "מחוץ למסלול")
        XCTAssertEqual(L10n(lang: "iw").age(30), "לפני 30 שנ׳")
        XCTAssertEqual(L10n(lang: "en").age(30), "30 s old")
        XCTAssertEqual(L10n(lang: "fr").noFix, "No position")
    }

    // Asked: "On watch, it shows true north, pressing on the direction number should switch to
    // magnetic north". The map's track reads magnetic or true, the pilot's choice, and says which.
    func testTrackLabelInEitherReference() {
        XCTAssertEqual(Fmt.track(88, mag: 83, magVar: -5, magnetic: true)?.text, "083°M")
        XCTAssertEqual(Fmt.track(88, mag: 83, magVar: -5, magnetic: false)?.text, "088°T")
        XCTAssertEqual(Fmt.track(88, mag: nil, magVar: -5, magnetic: true)?.text, "083°M")
        XCTAssertEqual(Fmt.track(3, mag: nil, magVar: -5, magnetic: true)?.text, "358°M")
        XCTAssertEqual(Fmt.track(88, mag: nil, magVar: -5, magnetic: true)?.canSwitch, true)
        let noVar = Fmt.track(88, mag: nil, magVar: nil, magnetic: true)
        XCTAssertEqual(noVar?.text, "088°T")
        XCTAssertEqual(noVar?.canSwitch, false)
        XCTAssertNil(Fmt.track(nil, mag: nil, magVar: -5, magnetic: true))
    }

    func testReadsTheVariation() {
        let n = NavState.parse(#"{"v":1,"fix":true,"t":1,"magVar":-5}"#)
        XCTAssertEqual(n?.magVar, -5)
    }
}
