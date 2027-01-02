import XCTest
import SwiftUI
import ImageIO

// The home-screen widget with the app closed (#3226): the same answers as the app and the Android
// widget, from mobile/testdata/home-widget-cases.json. HomeWidgetModel.swift here is a link to the
// file the widget extensions compile (App/Shared), so this is their code.
final class HomeWidgetRefreshTests: XCTestCase {
    private func cases(_ key: String) throws -> [[String: Any]] {
        let f = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../../testdata/home-widget-cases.json").standardized
        let o = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: f)) as? [String: Any])
        return try XCTUnwrap(o[key] as? [[String: Any]])
    }

    func testWeatherAsTheApp() throws {
        let all = try cases("weather")
        XCTAssertGreaterThanOrEqual(all.count, 8)
        for c in all {
            let name = c["name"] as! String, want = c["expect"] as! [String: Any]
            var home: [String: Any] = [:]
            HomeWidgetRefresh.weather(&home, metar: c["metar"] as! [String: Any], check: c["check"] as! [String: Any])
            XCTAssertEqual(home["below"] as? Bool, want["below"] as? Bool, name)
            XCTAssertEqual(HomeWidgetRefresh.num(home["ceilFt"]), HomeWidgetRefresh.num(want["ceilFt"]), name)
            XCTAssertEqual(HomeWidgetRefresh.num(home["qnh"]), HomeWidgetRefresh.num(want["qnh"]), name)
            let w = home["wind"] as? [String: Any], x = want["wind"] as? [String: Any]
            XCTAssertEqual(w == nil, x == nil, name)
            for k in ["dir", "kt", "gust"] { XCTAssertEqual(HomeWidgetRefresh.num(w?[k]), HomeWidgetRefresh.num(x?[k]), name + " " + k) }
        }
    }

    func testHoursMoveOnByThemselves() throws {
        for c in try cases("hours") {
            let name = c["name"] as! String, want = c["expect"] as! [String: Any]
            let o: [String: Any] = ["home": ["icao": "LLHZ", "state": "open", "until": "09:99", "hours": c["hours"]!, "hoursTo": c["hoursTo"]!]]
            let snap = try JSONDecoder().decode(HomeWidgetSnapshot.self, from: JSONSerialization.data(withJSONObject: o))
            let at = snap.at(Date(timeIntervalSince1970: (c["now"] as! NSNumber).doubleValue / 1000))
            XCTAssertEqual(at.home?.state, want["state"] as? String, name)
            XCTAssertEqual(at.home?.until, want["until"] as? String, name)
            XCTAssertEqual(at.home?.opens, want["opens"] as? String, name)
        }
    }

    func testNewNotamsAsTheApp() throws {
        for c in try cases("notams") {
            XCTAssertEqual(HomeWidgetRefresh.newNotams(c["list"] as! [[String: Any]], icao: c["icao"] as! String, seen: c["seen"] as? [String],
                                                       now: (c["now"] as! NSNumber).doubleValue), c["expect"] as? Int, c["name"] as! String)
        }
    }

    private let now = 1_798_106_400_000.0
    private var snap: String { """
        {"v":1,"at":\(Int(now - 7_200_000)),"lang":"en","home":{"icao":"LLHZ","notams":0,"wxAt":\(Int(now - 7_200_000)),
         "wind":{"dir":90,"kt":30,"gust":null},"below":true,"check":{"magVar":-5,"ends":[100,280],"minCeilFt":1500,"minVisKm":5,
         "maxXwKt":15,"wxMaxAgeMin":90,"seen":[]}},"route":{"title":"LLHZ → LLIB","etd":null,"notams":4}}
        """ }
    private func read(_ json: String, _ ms: Double) throws -> HomeWidgetText {
        let d = Date(timeIntervalSince1970: ms / 1000)
        return HomeWidgetText(s: try JSONDecoder().decode(HomeWidgetSnapshot.self, from: Data(json.utf8)).at(d), now: d)
    }
    private let wx = Data(#"{"stations":{"LLHZ":{"metar":{"wdir":275,"wspd":12,"visib":"10+","clouds":[],"obsTime":1798105800}}}}"#.utf8)
    private let notams = Data(#"{"notams":[{"id":"C1/26","icao":"LLHZ"}]}"#.utf8)

    func testOldWeatherIsNotShownAsCurrent() throws {
        let t = try read(snap, now)
        XCTAssertEqual(t.weather, "No current weather")
        XCTAssertNil(t.warning)
        XCTAssertEqual(try read(snap, now - 7_000_000).weather, "Wind 090° 30 kt")
    }

    func testBothFeedsRefreshTheHomeBaseAndTheTime() throws {
        let t = try read(XCTUnwrap(HomeWidgetRefresh.merge(snap, wx: wx, notams: notams, now: now)), now)
        XCTAssertEqual(t.weather, "Wind 270° 12 kt")
        XCTAssertEqual(t.homeNotams, "1 new NOTAM")
        XCTAssertEqual(t.homeNotamsURL?.absoluteString, "navaid://notams/LLHZ")
        XCTAssertNil(t.warning)
        XCTAssertEqual(t.s.at, now)
        XCTAssertEqual(t.s.route?.notams, 4)
    }

    func testAMissingFeedKeepsTheOldTimeAndNothingChangesNothing() throws {
        XCTAssertEqual(try read(XCTUnwrap(HomeWidgetRefresh.merge(snap, wx: wx, notams: nil, now: now)), now).s.at, now - 7_200_000)
        XCTAssertNil(HomeWidgetRefresh.merge(snap, wx: nil, notams: nil, now: now))
        XCTAssertNil(HomeWidgetRefresh.merge(snap, wx: Data("<html>".utf8), notams: nil, now: now))
        XCTAssertNil(HomeWidgetRefresh.merge("", wx: wx, notams: notams, now: now))
        XCTAssertNil(HomeWidgetRefresh.merge(#"{"home":{"icao":"LLHZ"}}"#, wx: wx, notams: notams, now: now))
    }

    func testTheTimelineChangesWithTheHoursAndTheWeather() throws {
        let json = snap.replacingOccurrences(of: #""icao":"LLHZ","#, with: #""icao":"LLHZ","hours":[{"t":0,"state":"open"},{"t":\#(Int(now + 60_000)),"state":"closed"}],"hoursTo":\#(Int(now + 9e8)),"#)
        let s = try JSONDecoder().decode(HomeWidgetSnapshot.self, from: Data(json.utf8))
        let from = Date(timeIntervalSince1970: (now - 7_100_000) / 1000)
        XCTAssertEqual(s.changes(after: from).map { $0.timeIntervalSince1970 * 1000 }, [now - 1_800_000, now + 60_000, now + 9e8 + 1])
    }

    func testTheNearestCurrentStationAsTheApp() throws {
        for c in try cases("near") {
            XCTAssertEqual(HomeWidgetRefresh.nearestCurrent(c["stations"] as! [String: Any], near: c["near"] as! [String],
                                                            maxAgeMin: (c["maxAgeMin"] as! NSNumber).doubleValue, now: (c["now"] as! NSNumber).doubleValue),
                           c["expect"] as? String, c["name"] as! String)
        }
    }

    func testNoMetarAtHomeShowsTheNearestUnderItsCode() throws {
        let json = snap.replacingOccurrences(of: #""seen":[]"#, with: #""seen":[],"near":["LLBG"]"#)
        let feed = Data(#"{"stations":{"LLHZ":{"taf":{}},"LLBG":{"metar":{"wdir":275,"wspd":12,"clouds":[{"cover":"BKN","base":900}],"obsTime":1798105800}}}}"#.utf8)
        let merged = try XCTUnwrap(HomeWidgetRefresh.merge(json, wx: feed, notams: notams, now: now))
        let t = try read(merged, now)
        XCTAssertEqual(t.weather, "LLBG: Wind 270° 12 kt · Ceiling 900 ft")
        XCTAssertNil(t.warning)
        XCTAssertTrue(t.watchLines.map(\.text).contains("LLBG: Ceiling 900 ft"))
        XCTAssertEqual(try read(merged, now + 90 * 60_000).weather, "No current weather")
        XCTAssertEqual(try read(merged, now - 7_000_000).weather, "Wind 090° 30 kt")
    }

    func testTheForecastHourAsShared() throws {
        for c in try cases("forecast") {
            let rows = (c["rows"] as! [[Any]]).map { $0.map { ($0 as? NSNumber)?.doubleValue } }
            let t: Double? = HomeWidgetRefresh.forecastAt(rows, now: (c["now"] as! NSNumber).doubleValue).flatMap { $0[0] }
            XCTAssertEqual(t, (c["expect"] as? NSNumber)?.doubleValue, c["name"] as! String)
        }
    }

    func testHomeForecastWindWithTheNearestQnh() throws {
        func json(_ fc: String, _ unit: String = "inHg", lang: String = "en") -> String { """
            {"at":\(Int(now)),"lang":"\(lang)","home":{"icao":"LLHZ","wind":null,"wxAt":null,"below":false,"check":{"wxMaxAgeMin":90,"qnhUnit":"\(unit)"},
             "fc":\(fc),"near":{"icao":"LLBG","wind":{"dir":90,"kt":3,"gust":null},"ceilFt":900,"qnh":1015.2,"wxAt":\(Int(now))}}}
            """ }
        let fc = "[[\(Int(now)),290,12,20]]"
        let t = try read(json(fc), now)
        XCTAssertEqual(t.weather, "Wind 290° 12G20 kt (forecast)")
        XCTAssertEqual(t.air, "LLBG: Ceiling 900 ft · QNH 29.98\u{2033}")
        XCTAssertTrue(t.watchLines.map(\.text).contains("Forecast 290° 12G20 kt"))
        XCTAssertEqual(try read(json(fc, "hPa"), now).air, "LLBG: Ceiling 900 ft · QNH 1015 hPa")
        XCTAssertEqual(try read(json(fc, lang: "he"), now).weather, "\u{200F}רוח \u{2066}290° 12G20 kt\u{2069} (תחזית)")
        let near = try read(json("null", "hPa"), now)
        XCTAssertEqual(near.weather, "LLBG: Wind 090° 3 kt · Ceiling 900 ft")
        XCTAssertEqual(near.air, "LLBG: QNH 1015 hPa")
    }

    func testTheFavouredRunwayAsTheApp() throws {
        for c in try cases("runway") {
            let w = c["wind"] as! [String: Any], want = c["expect"] as? [String: Any], name = c["name"] as! String
            let r = HomeWidgetRefresh.favoured(c["runways"] as! [String], dir: HomeWidgetRefresh.num(w["dir"]), kt: HomeWidgetRefresh.num(w["kt"])!,
                                               gust: HomeWidgetRefresh.num(w["gust"]), calmKt: HomeWidgetRefresh.num(c["calmKt"])!)
            XCTAssertEqual(r?.end, want?["end"] as? String, name)
            XCTAssertEqual(r?.crossKt, (want?["xwKt"] as? NSNumber)?.intValue, name)
            XCTAssertEqual(r?.side, want?["xwSide"] as? String, name)
        }
    }

    // The picture drawn (the widget extension's own code), and kept for review when $SNAPSHOT_DIR is set.
    @MainActor func testTheRunwayPicture() throws {
        let shots: [(String, String, HomeWidgetRefresh.Runway?)] = [
            ("28-right", "28", .init(end: "28", crossKt: 6, side: "R")), ("10-left", "10", .init(end: "10", crossKt: 11, side: "L")), ("28-strong", "28", .init(end: "28", crossKt: 18, side: "R")), ("closed", "28", .init(end: "28", crossKt: 6, side: "R", closed: true)), ("calm", "10/28", nil)]
        for (name, painted, r) in shots {
            let v = RunwayPicture(painted: painted, runway: r, strong: name.hasSuffix("strong"), shut: name == "closed").frame(width: 150, height: 140).background(Color(red: 0.12, green: 0.14, blue: 0.16))
            let img = ImageRenderer(content: v)
            img.scale = 2
            let cg = try XCTUnwrap(img.cgImage, name)
            XCTAssertEqual(cg.width, 300)
            guard let dir = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"] else { continue }
            let url = URL(fileURLWithPath: dir).appendingPathComponent("widget-runway-\(name).png")
            let dest = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil))
            CGImageDestinationAddImage(dest, cg, nil)
            XCTAssertTrue(CGImageDestinationFinalize(dest))
        }
    }

    // Over the limit (15 kt), not at it.
    func testAStrongSideWindIsMarked() throws {
        func text(_ wind: String) throws -> HomeWidgetText {
            try read(#"{"lang":"en","home":{"icao":"LLHZ","wxAt":\#(Int(now)),"wind":\#(wind),"check":{"wxMaxAgeMin":90,"maxXwKt":15,"calmKt":2,"runways":["10/28"]}}}"#, now)
        }
        XCTAssertFalse(try text(#"{"dir":0,"kt":15}"#).strongSide)
        let t = try text(#"{"dir":0,"kt":10,"gust":16}"#)
        XCTAssertTrue(t.strongSide)
        XCTAssertEqual(t.runwaySpoken, "Wind favours 28, strong crosswind 16 kt from the right")
        XCTAssertEqual(try text(#"{"dir":310,"kt":1}"#).runwayText, "Calm wind")
    }

    func testRunwayClosuresAsTheApp() throws {
        for c in try cases("closures") {
            XCTAssertEqual(HomeWidgetRefresh.closedEnds(c["notam"] as! [String: Any], icao: c["icao"] as! String, runways: c["runways"] as! [String]),
                           c["expect"] as! [String], c["name"] as! String)
        }
    }

    func testAClosedRunwayIsNeverPreferred() throws {
        for c in try cases("closedRunway") {
            let o: [String: Any] = ["lang": "en", "home": ["icao": "LLHZ", "wxAt": now, "wind": c["wind"]!, "check": ["wxMaxAgeMin": 90, "calmKt": 2, "runways": c["runways"]!] as [String: Any],
                                                          "rwyClosed": [["ends": c["closed"]!, "from": now - 1000, "to": now + 1000]]] as [String: Any]]
            let json = String(data: try JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
            let t = try read(json, now), name = c["name"] as! String
            XCTAssertEqual(t.painted, c["painted"] as? String, name)
            XCTAssertEqual(t.runwayShut, c["shut"] as? Bool, name)
            // Every runway closed: the field is.
            let all = (c["closed"] as! [String]).count == 2 * (c["runways"] as! [String]).count
            if t.runwayShut { XCTAssertEqual(t.runwaySpoken, all ? "Field closed" : "Runway closed", name) }
            XCTAssertFalse(try read(json, now + 2000).runwayShut, name)
        }
    }

    // Outside its hours the field is shown closed, until engine start 15 minutes before it opens.
    func testAClosedFieldUntilEngineStart() throws {
        for c in try cases("fieldClosed") {
            let at = (c["now"] as! NSNumber).doubleValue, shut = c["expect"] as! Bool, name = c["name"] as! String
            let check: [String: Any] = ["wxMaxAgeMin": 90, "calmKt": 2, "runways": ["10/28"], "startMin": c["startMin"]!]
            let home: [String: Any] = ["icao": "LLHZ", "wxAt": at, "wind": ["dir": 280, "kt": 9], "check": check, "hours": c["hours"]!, "hoursTo": c["hoursTo"]!]
            let data = try JSONSerialization.data(withJSONObject: ["lang": "en", "home": home] as [String: Any])
            let t = try read(String(data: data, encoding: .utf8)!, at)
            XCTAssertEqual(t.runwayShut, shut, name)
            XCTAssertEqual(t.runwayText, shut ? "Field closed" : "Wind favours 28", name)
        }
    }

    // Closed by NOTAM, and no opening promised that it cancels; its daily hours followed. Shared cases.
    func testClosedByNotamAsShared() throws {
        for c in try cases("closedByNotam") {
            let at = (c["now"] as! NSNumber).doubleValue, name = c["name"] as! String, want = c["expect"] as! [String: Any]
            let check: [String: Any] = ["wxMaxAgeMin": 90, "calmKt": 2, "runways": c["runways"]!, "startMin": 15]
            let home: [String: Any] = ["icao": "LLHZ", "check": check, "hours": c["hours"]!, "hoursTo": c["hoursTo"]!, "rwyClosed": [c["closure"]!]]
            let data = try JSONSerialization.data(withJSONObject: ["lang": "en", "home": home] as [String: Any])
            let t = try read(String(data: data, encoding: .utf8)!, at)
            XCTAssertEqual(t.s.home?.state, want["state"] as? String, name)
            XCTAssertEqual(t.s.home?.opens, want["opens"] as? String, name)
            XCTAssertEqual(t.status, want["status"] as? String, name)
            // The sign under the runway: the field, not its runway, is what the NOTAM closes.
            XCTAssertEqual(t.s.fieldClosed, want["fieldClosed"] as? Bool, name)
        }
        for c in try cases("dailyHours") {
            XCTAssertEqual(HomeWidgetRefresh.daily(c["sched"]), c["expect"] as? [[Double]], c["sched"] as? String ?? "none")
        }
    }

    // The whole field closed by NOTAM inside its hours: the status says so too.
    func testEveryRunwayClosedIsAClosedField() throws {
        let at = 1_798_174_800_000.0
        for ends in [["15"], ["15", "33"]] {
            let check: [String: Any] = ["wxMaxAgeMin": 90, "calmKt": 2, "runways": ["15/33"]]
            let home: [String: Any] = ["icao": "LLHA", "check": check, "hours": [["t": 0, "state": "open", "until": "20:00"] as [String: Any]],
                                       "hoursTo": at + 1_000_000, "rwyClosed": [["ends": ends, "from": at - 1000, "to": at + 1000] as [String: Any]]]
            let data = try JSONSerialization.data(withJSONObject: ["lang": "en", "home": home] as [String: Any])
            let json = String(data: data, encoding: .utf8)!, all = ends.count == 2
            XCTAssertEqual(try read(json, at).s.home?.state, all ? "closed" : "open")
            XCTAssertEqual(try read(json, at).s.home?.until, all ? nil : "20:00")
            XCTAssertEqual(try read(json, at + 2000).s.home?.state, "open")
        }
    }

    // Another airfield for a while, then the home base; the button goes round them all.
    func testAnotherAirfieldForAWhile() throws {
        let at = 1_798_174_800_000.0, check: [String: Any] = ["wxMaxAgeMin": 90, "magVar": -5]
        func field(_ i: String) -> [String: Any] { ["icao": i, "check": check] }
        let o: [String: Any] = ["lang": "en", "at": at, "home": field("LLHZ"), "others": [field("LLHA"), field("LLIB")]]
        let json = String(data: try JSONSerialization.data(withJSONObject: o), encoding: .utf8)!
        let snap = try JSONDecoder().decode(HomeWidgetSnapshot.self, from: json.data(using: .utf8)!)
        let now = Date(timeIntervalSince1970: at / 1000), until = now.addingTimeInterval(HomeWidgetStore.stays)
        XCTAssertEqual(snap.showing("LLHA", until: until, at: now).home?.icao, "LLHA")
        XCTAssertTrue(HomeWidgetText(s: snap.showing("LLHA", until: until, at: now)).away?.hasPrefix("Back to LLHZ ") ?? false)
        XCTAssertEqual(snap.showing("LLHA", until: until, at: until).home?.icao, "LLHZ")
        XCTAssertNil(HomeWidgetText(s: snap.showing("LLHA", until: until, at: until)).away)
        XCTAssertEqual(snap.showing("LLET", until: until, at: now).home?.icao, "LLHZ")
        XCTAssertEqual(snap.next(after: nil), "LLHA")
        XCTAssertEqual(snap.next(after: "LLHA"), "LLIB")
        XCTAssertNil(snap.next(after: "LLIB"))
        // Fresh weather reaches the others too.
        let wx = try JSONSerialization.data(withJSONObject: ["stations": ["LLHA": ["metar": ["wdir": 275, "wspd": 12, "clouds": [Any](), "obsTime": at / 1000] as [String: Any]]]])
        let merged = try XCTUnwrap(HomeWidgetRefresh.merge(json, wx: wx, notams: nil, now: at + 1000))
        let fresh = try JSONDecoder().decode(HomeWidgetSnapshot.self, from: merged.data(using: .utf8)!)
        XCTAssertEqual(fresh.others?.first?.wind?.kt, 12)
        XCTAssertEqual(fresh.at, at)
    }
}
