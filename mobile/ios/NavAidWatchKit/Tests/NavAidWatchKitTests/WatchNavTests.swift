import XCTest
@testable import NavAidWatchKit

// The watch on its own GPS (WatchNav) must show what the phone would send for the same fix: the
// phone's figures for a flight are in tests/fixtures/watch-nav-parity.json (written by
// tests/watch-nav-parity.spec.js from the phone's own code); the Pixel Watch's WatchNavTest reads it too.
final class WatchNavTests: XCTestCase {
    let t0: Int64 = 1_797_840_000_000

    func fixture() throws -> [String: Any] {
        var u = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { u.deleteLastPathComponent() }   // the file, NavAidWatchKitTests, Tests, NavAidWatchKit, ios, mobile
        let data = try Data(contentsOf: u.appendingPathComponent("tests/fixtures/watch-nav-parity.json"))
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testReproducesThePhoneAlongAFlight() throws {
        let fx = try fixture()
        let routeJson = String(data: try JSONSerialization.data(withJSONObject: fx["route"]!), encoding: .utf8)!
        let route = try XCTUnwrap(RouteState.parse(routeJson))
        let nav = try XCTUnwrap(route.nav)
        let tr = WatchNav.Tracker()
        var now = t0
        for (k, c) in (fx["cases"] as! [[String: Any]]).enumerated() {
            let f = c["fix"] as! [String: Any]
            func n(_ v: Any?) -> Double { (v as! NSNumber).doubleValue }
            var fix = OwnFix(lat: n(f["lat"]), lng: n(f["lng"]), trkTrue: Int(n(f["trkTrue"])), gs: Int(n(f["gs"])), alt: Int(n(f["alt"])), at: now)
            var m = WatchNav.step(route, nav, fix, now: now, tr)
            // Outside every cone the phone says "off route" after its 15 s debounce: so does the watch.
            if !(c["inCone"] as! Bool) { now += 16_000; fix.at = now; m = WatchNav.step(route, nav, fix, now: now, tr) }
            let e = c["expect"] as! [String: Any]
            let at = "case \(k)"
            XCTAssertEqual(e["offRoute"] as? Bool, m.offRoute, at)
            XCTAssertEqual(Int(n(e["trkMag"])), m.trkMag, at)
            guard let nx = e["next"] as? [String: Any] else { XCTAssertNil(m.next, at); now += 10_000; continue }
            let got = try XCTUnwrap(m.next, at)
            XCTAssertEqual(Int(n(nx["idx"])), got.idx, at)
            XCTAssertEqual(nx["name"] as? String, got.name, at)
            XCTAssertEqual(n(nx["distNm"]), got.distNm, accuracy: 0.1, at)
            XCTAssertEqual(n(nx["brgMag"]), Double(got.brgMag ?? -99), accuracy: 1, at)
            if let ete = nx["eteSec"] as? NSNumber { XCTAssertEqual(ete.doubleValue, Double(got.eteSec ?? -99), accuracy: 2, at) }
            else { XCTAssertNil(got.eteSec, at) }
            XCTAssertEqual(n((e["dest"] as! [String: Any])["distNm"]), m.dest?.distNm ?? -99, accuracy: 0.1, at)
            XCTAssertEqual(Int(n(e["altPlan"])), m.altPlan, at)
            let cdi = e["cdi"] as! [String: Any]
            XCTAssertEqual(n(cdi["crsMag"]), Double(m.extras.cdi?.crsMag ?? -99), accuracy: 1, at)
            XCTAssertEqual(n(cdi["xteNm"]), m.extras.cdi?.xteNm ?? -99, accuracy: 0.02, at)
            let fr = e["freq"] as! [String: Any]
            XCTAssertEqual(Extras.Freq(now: fr["now"] as! String, next: fr["next"] as! String, nextAt: fr["nextAt"] as! String), m.extras.freq, at)
            now += 10_000
        }
    }

    func route(areas: [RouteNav.Area] = [], tune: RouteNav.Tune = RouteNav.Tune()) -> RouteState {
        var n = RouteNav()
        n.magVar = -5
        n.legs = [.init(alt: 2000, freq: "122.20"), .init(alt: 3000, freq: "")]
        n.fields = [.init(icao: "LLHZ", name: "Herzliya", lat: 32.18, lng: 34.83), .init(icao: "LLBG", name: "Ben Gurion", lat: 32.01, lng: 34.89),
                    .init(icao: "LLMG", name: "Megiddo", lat: 32.60, lng: 35.23), .init(icao: "LLHA", name: "Haifa", lat: 32.81, lng: 35.04)]
        n.areas = areas; n.tune = tune
        return RouteState(points: [.init(lat: 31.9, lng: 34.9, name: "A"), .init(lat: 31.9, lng: 35.3, name: "B"), .init(lat: 32.3, lng: 35.3, name: "C")], nav: n)
    }

    func testAnAreaInsideOrAheadAtTheAltitude() {
        let sq: [[Double]] = [[32.0, 35.0], [32.0, 35.1], [32.1, 35.1], [32.1, 35.0]]
        let nav = route(areas: [.init(name: "LLP1", kind: "prohibited", lo: nil, hi: 5000, h24: true, ring: sq)]).nav!
        XCTAssertEqual(WatchNav.airspaceAhead(nav, 32.05, 35.05, 90, 100, 2000), .init(name: "LLP1", kind: "prohibited", inSec: 0, h24: true))
        XCTAssertNil(WatchNav.airspaceAhead(nav, 32.05, 35.05, 90, 100, 6000))
        let ahead = WatchNav.airspaceAhead(nav, 32.05, 34.96, 90, 100, 2000)
        XCTAssertTrue((50...90).contains(ahead?.inSec ?? -1))
        XCTAssertNil(WatchNav.airspaceAhead(nav, 32.05, 34.96, 270, 100, 2000))
    }

    func testTheNearestFieldsAndTheirTimes() {
        let r = route()
        let m = WatchNav.step(r, r.nav!, OwnFix(lat: 32.15, lng: 34.85, trkTrue: 90, gs: 100, alt: 2000, at: t0), now: t0, WatchNav.Tracker())
        XCTAssertEqual(m.extras.nearest.map(\.icao), ["LLHZ", "LLBG", "LLMG"])
        XCTAssertLessThan(m.extras.nearest[0].distNm, 3)
        XCTAssertNotNil(m.extras.nearest[0].eteSec)
    }

    func testAlertsOncePerWaypointAndAFlightWithItsFuelCheck() {
        var t = RouteNav.Tune(); t.wpAheadSec = 60; t.fuelMin = 30
        let r = route(tune: t)
        let tr = WatchNav.Tracker()
        func at(_ sec: Int64, _ lat: Double, _ lng: Double, _ gs: Int, _ alt: Int = 2000) -> NavState {
            WatchNav.step(r, r.nav!, OwnFix(lat: lat, lng: lng, trkTrue: 90, gs: gs, alt: alt, at: t0 + sec * 1000), now: t0 + sec * 1000, tr)
        }
        XCTAssertNil(at(0, 31.9, 34.9, 0).extras.flight)
        let off = at(10, 31.9, 34.91, 80)
        XCTAssertEqual(off.extras.flight?.offAt, t0 + 10_000)
        XCTAssertNil(off.extras.alert)
        let soon = at(60, 31.9, 35.275, 100)
        XCTAssertEqual(soon.extras.alert?.kind, "wpSoon")
        XCTAssertEqual(soon.extras.alert?.name, "B")
        XCTAssertEqual(at(62, 31.9, 35.28, 100).extras.alert, soon.extras.alert)
        XCTAssertEqual(at(120, 31.95, 35.3, 100, 3000).extras.alert?.kind, "wpNext")
        let fuel = at(10 + 30 * 60 + 1, 32.0, 35.3, 100, 3000)
        XCTAssertEqual(fuel.extras.alert?.kind, "fuel")
        XCTAssertEqual(fuel.extras.alert?.min, 30)
        _ = at(3000, 32.3, 35.3, 10)
        let landed = at(3031, 32.3, 35.3, 5)
        XCTAssertEqual(landed.extras.flight?.onAt, t0 + 3_000_000)
        XCTAssertEqual(landed.extras.log.count, 1)
    }

    func testAFlightSurvivesARestartAndAnOldOneIsDropped() {
        let tr = WatchNav.Tracker()
        tr.offAt = t0; tr.from = "LLHZ"
        let again = WatchNav.Tracker()
        again.restoreFlight(tr.flightJson())
        XCTAssertTrue(again.airborne)
        XCTAssertEqual(again.from, "LLHZ")
        let r = route()
        let later = t0 + 13 * 3_600_000
        XCTAssertNil(WatchNav.step(r, r.nav!, OwnFix(lat: 31.9, lng: 34.9, trkTrue: 90, gs: 0, alt: 100, at: later), now: later, again).extras.flight)
    }

    func testAnOlderPhoneSendsNoNavigation() throws {
        XCTAssertNil(RouteState.parse(#"{"v":1,"pts":[[32,35,"A"],[32.1,35,"B"]]}"#)?.nav)
        let n = try XCTUnwrap(RouteState.parse(#"{"v":1,"pts":[[32,35,"A"],[32.1,35,"B"]],"magVar":-5,"legs":[{"alt":2500,"freq":"122.20"}],"fields":[{"icao":"LLHZ","name":"Herzliya","lat":32.18,"lng":34.83}],"tune":{"wpAheadSec":90},"areas":[{"name":"LLP1","kind":"prohibited","lo":null,"hi":5000,"h24":true,"ring":[[32,35],[32,35.1],[32.1,35.1]]}]}"#)?.nav)
        XCTAssertEqual(n.magVar, -5)
        XCTAssertEqual(n.legs.first, .init(alt: 2500, freq: "122.20"))
        XCTAssertEqual(n.tune.wpAheadSec, 90)
        XCTAssertEqual(n.tune.fuelMin, 30)
        XCTAssertEqual(n.areas.count, 1)
    }

    // No route: only in the air, with the track, speed and altitude, until half a minute after landing.
    func testWithNoRouteItFollowsAFlightOnly() throws {
        let tr = WatchNav.Tracker(), base: Int64 = 1_797_840_000_000
        func at(_ sec: Int64, _ gs: Int) -> NavState? {
            WatchNav.free(nil, magVar: -5, OwnFix(lat: 32.1, lng: 34.9, trkTrue: 90, gs: gs, alt: 1500, at: base + sec * 1000), now: base + sec * 1000, tr)
        }
        XCTAssertNil(at(0, 12))                                 // taxiing
        let up = try XCTUnwrap(at(10, 70))
        XCTAssertTrue(up.airborne)
        XCTAssertNil(up.next); XCTAssertNil(up.dest); XCTAssertFalse(up.offRoute)
        XCTAssertEqual([up.trkMag, up.gs, up.alt], [85, 70, 1500])
        XCTAssertNotNil(at(100, 20)); XCTAssertNotNil(at(120, 20))
        XCTAssertNil(at(131, 20))                               // landed
        let t = try XCTUnwrap(WatchNav.free(nil, magVar: nil, OwnFix(lat: 32.1, lng: 34.9, trkTrue: 90, gs: 80, alt: 1500, at: base + 200_000), now: base + 200_000, tr))
        XCTAssertNil(t.trkMag); XCTAssertNil(t.magVar); XCTAssertEqual(t.trkTrue, 90)
    }
}
