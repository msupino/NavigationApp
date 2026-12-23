import XCTest
@testable import NavAidWatchKit

// The watch's own QNH, without the phone: the nearest station with a current METAR in the
// weather file the app reads (wx-data/wx.json), to the watch's last known position. The same
// rules as the phone's (docs/app/watch-extras.js qnhNear) and the Pixel Watch's (QnhFeedTest.kt).
final class QnhFeedTests: XCTestCase {
    let now: Int64 = 1_766_390_400_000
    func st(_ icao: String, _ lat: Double, _ lon: Double, _ hPa: String, _ obsMin: Int64) -> String {
        "\"\(icao)\":{\"metar\":{\"icaoId\":\"\(icao)\",\"obsTime\":\((now - obsMin * 60_000) / 1000),\"altim\":\(hPa),\"lat\":\(lat),\"lon\":\(lon)}}"
    }
    func file(_ s: String...) -> Data { "{\"generatedAt\":\"x\",\"stations\":{\(s.joined(separator: ","))}}".data(using: .utf8)! }
    let haifa = QnhPos(lat: 32.81, lng: 35.04)

    func testPicksTheNearestCurrentStation() throws {
        let f = file(st("LLBG", 32.011, 34.887, "1018", 20), st("LLHA", 32.809, 35.043, "1013", 30))
        let q = try XCTUnwrap(QnhFeed.nearest(f, pos: haifa, now: now))
        XCTAssertEqual(q.icao, "LLHA")
        XCTAssertEqual(q.inHg, "29.91")              // 1013 / 33.8639
        XCTAssertEqual(q.at, now - 30 * 60_000)
    }

    func testSkipsOldAndImplausibleReports() {
        // Older than 75 minutes (the phone's wxStaleAfterMin) or outside 900..1100 hPa: no setting.
        let f = file(st("LLHA", 32.809, 35.043, "1013", 80), st("LLIB", 32.98, 35.57, "1200", 5), st("LLBG", 32.011, 34.887, "1018", 20))
        XCTAssertEqual(QnhFeed.nearest(f, pos: haifa, now: now)?.icao, "LLBG")
        XCTAssertNil(QnhFeed.nearest(file(st("LLHA", 32.809, 35.043, "1013", 80)), pos: haifa, now: now))
        XCTAssertNil(QnhFeed.nearest(file(st("LLHA", 32.809, 35.043, "null", 5)), pos: haifa, now: now))
    }

    func testNothingFromABrokenFile() {
        XCTAssertNil(QnhFeed.nearest("not json".data(using: .utf8), pos: haifa, now: now))
        XCTAssertNil(QnhFeed.nearest(nil, pos: haifa, now: now))
        XCTAssertNil(QnhFeed.nearest("{\"stations\":{}}".data(using: .utf8), pos: haifa, now: now))
    }

    func testAStationsPositionStandsInForAFix() {
        let f = file(st("LLHA", 32.809, 35.043, "1013", 30))
        XCTAssertEqual(QnhFeed.stationPos(f, icao: "llha"), QnhPos(lat: 32.809, lng: 35.043))
        XCTAssertNil(QnhFeed.stationPos(f, icao: "LLBG"))
        XCTAssertNil(QnhFeed.stationPos(f, icao: nil))
    }

    func testPositionPrefersARecentFixThenTheStations() {
        let f = file(st("LLHA", 32.809, 35.043, "1013", 30), st("LLBG", 32.011, 34.887, "1018", 20))
        let fix = QnhFix(lat: 31.0, lng: 34.0, at: now - 60 * 60_000)
        XCTAssertEqual(QnhFeed.position(f, fix: fix, phoneIcao: "LLHA", homeIcao: "LLBG", now: now), QnhPos(lat: 31.0, lng: 34.0))
        // A fix older than 6 hours says little about where the watch is now.
        let old = QnhFix(lat: 31.0, lng: 34.0, at: now - 7 * 3_600_000)
        XCTAssertEqual(QnhFeed.position(f, fix: old, phoneIcao: "LLHA", homeIcao: "LLBG", now: now), QnhPos(lat: 32.809, lng: 35.043))
        XCTAssertEqual(QnhFeed.position(f, fix: nil, phoneIcao: nil, homeIcao: "LLBG", now: now), QnhPos(lat: 32.011, lng: 34.887))
        XCTAssertNil(QnhFeed.position(f, fix: nil, phoneIcao: nil, homeIcao: nil, now: now))
    }

    func testTheNewerReportWins() {
        let a = WatchQnh(icao: "LLHA", inHg: "29.91", at: now - 30 * 60_000)
        let b = WatchQnh(icao: "LLBG", inHg: "30.06", at: now - 10 * 60_000)
        XCTAssertEqual(WatchQnh.newer(a, b), b)
        XCTAssertEqual(WatchQnh.newer(b, a), b)
        XCTAssertEqual(WatchQnh.newer(a, nil), a)
        XCTAssertEqual(WatchQnh.newer(nil, a), a)
        XCTAssertNil(WatchQnh.newer(nil, nil))
    }

    func testTheWatchsOwnValueKeepsAndExpires() {
        let v = WatchQnh(icao: "LLHA", inHg: "29.91", at: now - 30 * 60_000)
        XCTAssertEqual(WatchQnh.fromOwn(v.ownJson, now: now), v)
        XCTAssertNil(WatchQnh.fromOwn(v.ownJson, now: now + 61 * 60_000))   // past 90 minutes since the report
        XCTAssertNil(WatchQnh.fromOwn("garbage", now: now))
        XCTAssertNil(WatchQnh.fromOwn(nil, now: now))
    }

    func testTheStoreKeepsTheFixAndTheValue() throws {
        let d = try XCTUnwrap(UserDefaults(suiteName: "qnh-test-\(UUID().uuidString)"))
        let s = QnhStore(defaults: d)
        XCTAssertNil(s.fix)
        s.saveFix(lat: 32.8, lng: 35.0, at: now)
        s.saveFix(lat: 1, lng: 1, at: now + 30_000)        // within a minute: not written
        XCTAssertEqual(s.fix, QnhFix(lat: 32.8, lng: 35.0, at: now))
        XCTAssertTrue(s.due(now: now))
        // A fetched file becomes the watch's own value, nearest to the fix.
        let f = file(st("LLHA", 32.809, 35.043, "1013", 30), st("LLBG", 32.011, 34.887, "1018", 20))
        XCTAssertEqual(s.take(f, snapshot: nil, now: now)?.icao, "LLHA")
        XCTAssertEqual(s.own(now: now)?.icao, "LLHA")
        XCTAssertFalse(s.due(now: now + 5 * 60_000))         // not again within 10 minutes
        XCTAssertTrue(s.due(now: now + 11 * 60_000))
    }
}
