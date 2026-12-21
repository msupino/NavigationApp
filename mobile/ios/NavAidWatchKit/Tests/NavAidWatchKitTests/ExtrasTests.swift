import XCTest
import SwiftUI
import ImageIO
@testable import NavAidWatchKit

// The extra pages' figures and the alerts (docs/app/watch-extras.js), as the watch reads them;
// the Pixel Watch app's ExtrasTest.kt. Plus the pages rendered for the UI review.
final class ExtrasTests: XCTestCase {
    let json = #"""
    {"v":1,"fix":true,"t":1000,"lat":32.18,"lng":34.9,"gs":100,"alt":2700,"altPlan":2500,
     "cdi":{"crsMag":85,"crsTrue":90,"xteNm":-0.42},
     "freq":{"now":"122.20","next":"120.50","nextAt":"MID"},
     "destFreq":{"twr":"118.40","atis":""},
     "wx":{"dirMag":275,"kt":12,"gust":22,"visKm":8,"ceilFt":1200,"rwy":"27","xwKt":4,"xwSide":"L","below":true,"ageMin":35},
     "nearest":[{"icao":"LLHZ","name":"Herzliya","brgMag":265,"distNm":2.1,"eteSec":76},{"icao":"","distNm":3}],
     "flight":{"offAt":500,"onAt":null},
     "log":[{"offAt":100,"onAt":200,"from":"LLHZ","to":"LLBG"}],
     "fuel":{"everyMin":30,"nextAt":1800500},
     "airspace":{"name":"LLP03","kind":"prohibited","inSec":40,"h24":true},
     "alert":{"id":7,"at":900,"kind":"altDev","ft":200}}
    """#

    func testParsesEveryExtra() throws {
        let x = try XCTUnwrap(NavState.parse(json)).extras
        XCTAssertEqual(x.cdi, Extras.Cdi(crsMag: 85, crsTrue: 90, xteNm: -0.42))
        XCTAssertEqual(x.freq, Extras.Freq(now: "122.20", next: "120.50", nextAt: "MID"))
        XCTAssertEqual(x.destFreq, Extras.DestFreq(twr: "118.40", atis: ""))
        XCTAssertEqual(x.wx?.ceilFt, 1200)
        XCTAssertEqual(x.wx?.below, true)
        XCTAssertEqual(x.wx?.rwy, "27")
        // A field without an identifier is dropped, not shown blank.
        XCTAssertEqual(x.nearest, [Extras.Field(icao: "LLHZ", name: "Herzliya", brgMag: 265, distNm: 2.1, eteSec: 76)])
        XCTAssertEqual(x.flight, Extras.Flight(offAt: 500, onAt: nil))
        XCTAssertEqual(x.log, [Extras.LogEntry(offAt: 100, onAt: 200, from: "LLHZ", to: "LLBG")])
        XCTAssertEqual(x.fuel, Extras.Fuel(everyMin: 30, nextAt: 1_800_500))
        XCTAssertEqual(x.airspace, Extras.Airspace(name: "LLP03", kind: "prohibited", inSec: 40, h24: true))
        XCTAssertEqual(x.alert, Extras.Alert(id: 7, at: 900, kind: "altDev", ft: 200))
    }

    func testAnOlderPhoneSendsNoneOfThem() throws {
        let x = try XCTUnwrap(NavState.parse(#"{"v":1,"fix":true,"t":1}"#)).extras
        XCTAssertEqual(x, Extras())
    }

    func testTheNeedleSwingsTowardTheCourse() {
        XCTAssertEqual(Fmt.needle(0), 0)
        XCTAssertEqual(Fmt.needle(1), -0.5)          // right of the leg: the course is to the left
        XCTAssertEqual(Fmt.needle(-5), 1)            // pinned at full scale
        XCTAssertEqual(Fmt.xte(-0.42), "0.4 NM L")
        XCTAssertEqual(Fmt.xte(1.24), "1.2 NM R")
        XCTAssertEqual(Fmt.xte(0.01), "0.0 NM")
        XCTAssertEqual(Fmt.wind(275, 12, 22), "275°/12G22")
        XCTAssertEqual(Fmt.wind(nil, 4, nil), "VRB/04")
        XCTAssertEqual(Fmt.wind(270, 0, nil), "CALM")
        XCTAssertEqual(Fmt.hm(67 * 60_000), "1:07")
        XCTAssertEqual(Fmt.vis(12), "10+ km")
        XCTAssertEqual(Fmt.vis(8), "8 km")
    }

    func testAnAlertBuzzesOnceWhileFresh() {
        let a = Extras.Alert(id: 3, at: 10_000, kind: "wpSoon", name: "MID", sec: 50)
        XCTAssertTrue(Alerts.shouldBuzz(a, lastId: nil, now: 12_000))
        XCTAssertFalse(Alerts.shouldBuzz(a, lastId: 3, now: 12_000))
        XCTAssertTrue(Alerts.shouldBuzz(a, lastId: 9, now: 12_000))      // the phone app restarted
        XCTAssertFalse(Alerts.shouldBuzz(a, lastId: nil, now: 10_000 + Alerts.freshMs + 1))
        XCTAssertTrue(Alerts.bannerShown(a, now: 15_000))
        XCTAssertFalse(Alerts.bannerShown(a, now: 10_000 + Alerts.bannerMs + 1))
        let en = L10n(lang: "en")
        XCTAssertEqual(Alerts.text(a, en), "\u{2068}MID\u{2069} in \u{2066}0:50\u{2069}")
        XCTAssertEqual(Alerts.text(Extras.Alert(id: 1, at: 0, kind: "altDev", ft: -300), en), "300 ft below plan")
        XCTAssertEqual(Alerts.text(Extras.Alert(id: 1, at: 0, kind: "fuel", min: 30), L10n(lang: "he")), "בדיקת דלק · 30 דק׳")
        XCTAssertTrue(Alerts.urgent(Extras.Alert(id: 1, at: 0, kind: "airspace")))
        XCTAssertEqual(Alerts.directJson("LLHZ", at: 1234), #"{"at":1234,"cmd":"direct","icao":"LLHZ"}"#)
    }

    // --- the pages, for the UI review ($SNAPSHOT_DIR, uploaded by CI) ---------------------
    var extrasNav: NavState {
        var n = NavState(fix: true, t: 1000, lat: 32.2, lng: 34.9, trkMag: 53, gs: 98, alt: 2700,
                         next: .init(name: "BAZRA", distNm: 5.1, brgMag: 61, eteSec: 187, idx: 1, etaUtc: 188_000),
                         dest: .init(name: "LLBG", distNm: 25.4, eteSec: 933, etaUtc: 934_000), count: 3, altPlan: 2500)
        n.extras = Extras(
            cdi: .init(crsMag: 53, crsTrue: 58, xteNm: 0.42),
            freq: .init(now: "122.20", next: "120.50", nextAt: "BAZRA"),
            destFreq: .init(twr: "118.40", atis: "132.50"),
            wx: .init(dirMag: 275, kt: 12, gust: 22, visKm: 8, ceilFt: 1200, rwy: "26", xwKt: 6, xwSide: "L", below: true, ageMin: 35),
            nearest: [.init(icao: "LLHZ", name: "Herzliya", brgMag: 245, distNm: 3.2, eteSec: 118),
                      .init(icao: "LLBG", name: "Ben Gurion", brgMag: 160, distNm: 14.8, eteSec: 544),
                      .init(icao: "LLMG", name: "Megiddo", brgMag: 30, distNm: 27.5, eteSec: 1010)],
            flight: .init(offAt: 2_000 - 42 * 60_000, onAt: nil),
            log: [.init(offAt: -86_400_000, onAt: -82_000_000, from: "LLHZ", to: "LLMG")],
            fuel: .init(everyMin: 30, nextAt: 2_000 + 18 * 60_000),
            airspace: .init(name: "LLP172", kind: "prohibited", inSec: 95, h24: true))
        return n
    }

    @MainActor
    func shoot<V: View>(_ name: String, _ v: V) throws {
        let r = ImageRenderer(content: v.frame(width: 198, height: 242).background(Color.black))
        r.scale = 2
        let cg = try XCTUnwrap(r.cgImage, name)
        XCTAssertEqual(cg.width, 396)
        guard let dir = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] else { return }
        let url = URL(fileURLWithPath: dir).appendingPathComponent(name + ".png")
        let dest = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(dest, cg, nil)
        XCTAssertTrue(CGImageDestinationFinalize(dest))
    }

    @MainActor func testPages() throws {
        let v = WatchView.live(extrasNav, ageSec: nil, now: 2_000)
        for (lang, sfx) in [("en", ""), ("he", "-he")] {
            let l = L10n(lang: lang)
            try shoot("cdi" + sfx, CdiView(view: v, l10n: l))
            try shoot("info" + sfx, InfoView(view: v, l10n: l, scrolls: false))
            try shoot("nearest" + sfx, NearestView(view: v, l10n: l, scrolls: false))
            try shoot("divert" + sfx, DivertConfirm(field: extrasNav.extras.nearest[0], l10n: l))
            try shoot("alert" + sfx, ZStack(alignment: .top) {
                CardView(view: v, l10n: l)
                AlertBanner(alert: .init(id: 4, at: 2_000, kind: "airspace", name: "LLP172", sec: 95), l10n: l).padding(.top, 4)
            })
        }
        var full = extrasNav; full.extras.cdi = .init(crsMag: 53, crsTrue: 58, xteNm: -3); full.extras.airspace = nil
        try shoot("cdi-full-scale", CdiView(view: .live(full, ageSec: nil, now: 2_000), l10n: L10n(lang: "en")))
    }
}

// Opened with nothing from the phone: the map, not a card that only says "No data from phone";
// the card once the picture comes, unless the pilot moved on.
final class StartPageTests: XCTestCase {
    func testTheMapIsTheFirstPage() {
        XCTAssertEqual([Pages.map, Pages.card, Pages.cdi, Pages.info, Pages.nearest], [0, 1, 2, 3, 4])
    }
    func testOpensOnTheMapWithoutThePhone() {
        XCTAssertEqual(Pages.start(.waiting), Pages.map)
        XCTAssertEqual(Pages.start(.gone), Pages.map)
        XCTAssertEqual(Pages.start(.noFix), Pages.map)
        let nav = NavState(fix: true, t: 1)
        XCTAssertEqual(Pages.start(.live(nav, ageSec: nil, now: 1)), Pages.card)
        XCTAssertEqual(Pages.start(.live(nav, ageSec: 30, now: 1)), Pages.card)
    }
    func testTheCardOnceThePhoneStarts() {
        XCTAssertEqual(Pages.followPhone(auto: Pages.map, current: Pages.map, live: true), Pages.card)
        XCTAssertNil(Pages.followPhone(auto: Pages.map, current: Pages.map, live: false))
        XCTAssertNil(Pages.followPhone(auto: nil, current: Pages.map, live: true))     // the pilot chose the map
        XCTAssertNil(Pages.followPhone(auto: Pages.card, current: Pages.card, live: true))
    }
}
