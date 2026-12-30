import XCTest
@testable import NavAidWatchKit

// QNH on the watch face: the nearest current METAR's, in inches with its ICAO, from the phone's
// home snapshot (docs/app/home-widget.js qnhPart). The same as the Pixel Watch's (QnhTest.kt).
final class QnhTests: XCTestCase {
    let now: Int64 = 1_766_390_400_000
    func json(at: Int64, inHg: String = "29.92") -> String {
        "{\"v\":1,\"at\":\(now),\"lang\":\"en\",\"home\":null,\"qnh\":{\"icao\":\"LLHA\",\"inHg\":\"\(inHg)\",\"hPa\":1013,\"at\":\(at)}}"
    }

    func testReadsTheSetting() throws {
        let q = try XCTUnwrap(WatchQnh.parse(json(at: now - 10 * 60_000), now: now))
        XCTAssertEqual(q.icao, "LLHA")
        XCTAssertEqual(q.inHg, "29.92")
        XCTAssertEqual(q.long(), "QNH 29.92 LLHA")
        XCTAssertEqual(q.at, now - 10 * 60_000)
    }

    // The iPhone's Settings -> Pressure unit.
    func testFollowsTheIPhonesPressureUnit() {
        XCTAssertTrue(WatchQnh.hPa("{\"v\":1,\"pressureUnit\":\"hPa\"}"))
        XCTAssertFalse(WatchQnh.hPa("{\"v\":1,\"pressureUnit\":\"inHg\"}"))
        XCTAssertFalse(WatchQnh.hPa("{\"v\":1}"))
        XCTAssertFalse(WatchQnh.hPa(nil))
        let q = WatchQnh(icao: "LLHA", inHg: "29.91")
        XCTAssertEqual(q.short(), "29.91")
        XCTAssertEqual(q.short(hPa: true), "1013")
        XCTAssertEqual(q.long(hPa: true), "QNH 1013 LLHA")
    }

    func testAnOldReportIsNotASetting() {
        // Past 90 minutes the watch shows nothing rather than an old pressure.
        XCTAssertNil(WatchQnh.parse(json(at: now - 91 * 60_000), now: now))
    }

    func testNothingWhenThePhoneHasNone() {
        XCTAssertNil(WatchQnh.parse("{\"v\":1,\"at\":1,\"home\":null,\"qnh\":null}", now: now))
        XCTAssertNil(WatchQnh.parse("{\"v\":1,\"at\":1,\"home\":null}", now: now))
        XCTAssertNil(WatchQnh.parse("not json", now: now))
        XCTAssertNil(WatchQnh.parse(nil, now: now))
        XCTAssertNil(WatchQnh.parse(json(at: now, inHg: ""), now: now))
    }
}
