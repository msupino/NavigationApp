package org.supino.navaid.wear

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.abs

// The watch on its own GPS (WatchNav) must show what the phone would send for the same fix: the
// phone's figures for a flight are in tests/fixtures/watch-nav-parity.json (tests/watch-nav-parity.spec.js
// writes it from the phone's own code); the Apple Watch's WatchNavTests read the same file.
class WatchNavTest {
    private val t0 = 1_797_840_000_000L

    private fun fixture(): JSONObject {
        val f = listOf("../../../tests/fixtures/watch-nav-parity.json", "../../tests/fixtures/watch-nav-parity.json")
            .map { File(it) }.first { it.exists() }
        return JSONObject(f.readText())
    }

    private fun near(msg: String, want: Double, got: Double?, tol: Double) {
        assertNotNull(msg, got)
        assertTrue("$msg: want $want, got $got", abs(want - got!!) <= tol)
    }

    @Test fun reproducesThePhoneAlongAFlight() {
        val fx = fixture()
        val route = RouteState.parse(fx.getJSONObject("route").toString())!!
        val nav = route.nav!!
        val tr = WatchNav.Tracker()
        val cases = fx.getJSONArray("cases")
        var now = t0
        for (k in 0 until cases.length()) {
            val c = cases.getJSONObject(k)
            val f = c.getJSONObject("fix")
            val fix = OwnFix(f.getDouble("lat"), f.getDouble("lng"), f.getInt("trkTrue"), f.getInt("gs"), f.getInt("alt"), now)
            var m = WatchNav.step(route, nav, fix, now, tr)
            // Outside every cone the phone says "off route" after its 15 s debounce: so does the watch.
            if (!c.getBoolean("inCone")) { now += 16_000; m = WatchNav.step(route, nav, fix.copy(at = now), now, tr) }
            val e = c.getJSONObject("expect")
            val at = "case $k"
            assertEquals(at, e.getBoolean("offRoute"), m.offRoute)
            assertEquals(at, e.getInt("trkMag"), m.trkMag)
            if (e.isNull("next")) { assertNull(at, m.next); now += 10_000; continue }
            val n = e.getJSONObject("next")
            assertEquals(at, n.getInt("idx"), m.next!!.idx)
            assertEquals(at, n.getString("name"), m.next!!.name)
            near("$at dist", n.getDouble("distNm"), m.next!!.distNm, 0.1)
            near("$at brg", n.getDouble("brgMag"), m.next!!.brgMag?.toDouble(), 1.0)
            if (n.isNull("eteSec")) assertNull(at, m.next!!.eteSec) else near("$at ete", n.getDouble("eteSec"), m.next!!.eteSec?.toDouble(), 2.0)
            val d = e.getJSONObject("dest")
            near("$at dest", d.getDouble("distNm"), m.dest!!.distNm, 0.1)
            assertEquals(at, e.getInt("altPlan"), m.altPlan)
            val cdi = e.getJSONObject("cdi")
            near("$at crs", cdi.getDouble("crsMag"), m.cdi!!.crsMag?.toDouble(), 1.0)
            near("$at xte", cdi.getDouble("xteNm"), m.cdi!!.xteNm, 0.02)
            val fr = e.getJSONObject("freq")
            assertEquals(at, NavState.Freq(fr.getString("now"), fr.getString("next"), fr.getString("nextAt")), m.freq)
            now += 10_000
        }
    }

    private val square = listOf(32.0 to 35.0, 32.0 to 35.1, 32.1 to 35.1, 32.1 to 35.0)
    private fun route(areas: List<RouteNav.Area> = emptyList(), tune: RouteNav.Tune = RouteNav.Tune()) = RouteState(
        listOf(RouteState.Point(31.9, 34.9, "A"), RouteState.Point(31.9, 35.3, "B"), RouteState.Point(32.3, 35.3, "C")),
        nav = RouteNav(magVar = -5.0, legs = listOf(RouteNav.Leg(2000, "122.20"), RouteNav.Leg(3000, "")),
            fields = listOf(RouteNav.Fld("LLHZ", "Herzliya", 32.18, 34.83), RouteNav.Fld("LLBG", "Ben Gurion", 32.01, 34.89),
                RouteNav.Fld("LLMG", "Megiddo", 32.60, 35.23), RouteNav.Fld("LLHA", "Haifa", 32.81, 35.04)),
            areas = areas, tune = tune))

    @Test fun anAreaInsideOrAheadAtTheAltitude() {
        val r = route(listOf(RouteNav.Area("LLP1", "prohibited", null, 5000.0, true, square)))
        val nav = r.nav!!
        assertEquals(NavState.Airspace("LLP1", "prohibited", 0, true), WatchNav.airspaceAhead(nav, 32.05, 35.05, 90, 100, 2000))
        // Above its ceiling: nothing.
        assertNull(WatchNav.airspaceAhead(nav, 32.05, 35.05, 90, 100, 6000))
        // West of it, flying east at 100 kt: about 0.04 deg of longitude (2 NM) out, so 70-80 s.
        val ahead = WatchNav.airspaceAhead(nav, 32.05, 34.96, 90, 100, 2000)!!
        assertTrue(ahead.inSec in 50..90)
        // Flying away: nothing.
        assertNull(WatchNav.airspaceAhead(nav, 32.05, 34.96, 270, 100, 2000))
    }

    @Test fun theNearestFieldsAndTheirTimes() {
        val r = route()
        val m = WatchNav.step(r, r.nav!!, OwnFix(32.15, 34.85, 90, 100, 2000, t0), t0, WatchNav.Tracker())
        assertEquals(listOf("LLHZ", "LLBG", "LLMG"), m.nearest.map { it.icao })
        assertTrue(m.nearest[0].distNm < 3)
        assertNotNull(m.nearest[0].eteSec)
    }

    @Test fun alertsOncePerWaypointAndAFlightWithItsFuelCheck() {
        val r = route(tune = RouteNav.Tune(wpAheadSec = 60, fuelMin = 30))
        val nav = r.nav!!
        val tr = WatchNav.Tracker()
        fun at(sec: Long, lat: Double, lng: Double, gs: Int, alt: Int = 2000) =
            WatchNav.step(r, nav, OwnFix(lat, lng, 90, gs, alt, t0 + sec * 1000), t0 + sec * 1000, tr)
        // On the ground at A, then off: airborne.
        assertNull(at(0, 31.9, 34.9, 0).flight)
        val off = at(10, 31.9, 34.91, 80)
        assertEquals(t0 + 10_000, off.flight!!.offAt)
        assertNull(off.alert)
        // Within a minute of B (0.03 deg of longitude short at 100 kt is ~1 min): told once.
        val soon = at(60, 31.9, 35.275, 100)
        assertEquals("wpSoon", soon.alert!!.kind)
        assertEquals("B", soon.alert!!.name)
        assertEquals(soon.alert, at(62, 31.9, 35.28, 100).alert)       // the same one, no new buzz
        // Past B, up the next leg: "the next waypoint".
        assertEquals("wpNext", at(120, 31.95, 35.3, 100, 3000).alert!!.kind)
        // 30 minutes after takeoff: the fuel check.
        val fuel = at(10 + 30 * 60 + 1, 32.0, 35.3, 100, 3000)
        assertEquals("fuel", fuel.alert!!.kind)
        assertEquals(30, fuel.alert!!.min)
        // Landed: below 30 kt for 30 s, timed from when it slowed.
        at(3000, 32.3, 35.3, 10)
        val landed = at(3031, 32.3, 35.3, 5)
        assertEquals(t0 + 3_000_000, landed.flight!!.onAt)
        assertEquals(1, landed.log.size)
    }

    @Test fun aFlightSurvivesARestartAndAnOldOneIsDropped() {
        val tr = WatchNav.Tracker()
        tr.offAt = t0; tr.from = "LLHZ"
        val again = WatchNav.Tracker().apply { restoreFlight(tr.flightJson()) }
        assertTrue(again.airborne)
        assertEquals("LLHZ", again.from)
        val r = route()
        val m = WatchNav.step(r, r.nav!!, OwnFix(31.9, 34.9, 90, 0, 100, t0 + 13 * 3_600_000L), t0 + 13 * 3_600_000L, again)
        assertNull(m.flight)
    }

    @Test fun anOlderPhoneSendsNoNavigation() {
        assertNull(RouteState.parse("""{"v":1,"pts":[[32,35,"A"],[32.1,35,"B"]]}""")!!.nav)
        val n = RouteState.parse("""{"v":1,"pts":[[32,35,"A"],[32.1,35,"B"]],"magVar":-5,"legs":[{"alt":2500,"freq":"122.20"}],
            "fields":[{"icao":"LLHZ","name":"Herzliya","lat":32.18,"lng":34.83}],"tune":{"wpAheadSec":90},
            "areas":[{"name":"LLP1","kind":"prohibited","lo":null,"hi":5000,"h24":true,"ring":[[32,35],[32,35.1],[32.1,35.1]]}]}""")!!.nav!!
        assertEquals(-5.0, n.magVar, 0.0)
        assertEquals(RouteNav.Leg(2500, "122.20"), n.legs[0])
        assertEquals(90, n.tune.wpAheadSec)
        assertEquals(30, n.tune.fuelMin)
        assertEquals(1, n.areas.size)
        assertFalse(n.areas[0].ring.isEmpty())
    }

    // No route: only in the air, with the track, speed and altitude, until half a minute after landing.
    @Test fun withNoRouteItFollowsAFlightOnly() {
        val tr = WatchNav.Tracker()
        fun at(sec: Int, gs: Int) = WatchNav.free(null, -5.0, OwnFix(32.1, 34.9, 90, gs, 1500, t0 + sec * 1000L), t0 + sec * 1000L, tr)
        assertNull(at(0, 12))                                   // taxiing
        val up = at(10, 70)!!
        assertTrue(up.airborne)
        assertNull(up.next); assertNull(up.dest); assertFalse(up.offRoute)
        assertEquals(listOf(85, 70, 1500), listOf(up.trkMag, up.gs, up.alt))
        assertNotNull(at(100, 20)); assertNotNull(at(120, 20))
        assertNull(at(131, 20))                                 // landed
        // No magnetic variation known: the track stays true, never a wrong magnetic one.
        val t = WatchNav.free(null, null, OwnFix(32.1, 34.9, 90, 80, 1500, t0 + 200_000), t0 + 200_000, tr)!!
        assertNull(t.trkMag); assertNull(t.magVar); assertEquals(90, t.trkTrue)
    }
}
