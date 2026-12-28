package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The phone's messages (docs/app/wear.js) and how the watch turns them into what it shows.
class NavStateTest {
    private val navJson = """
        {"v":1,"fix":true,"t":1000,"lat":32.18,"lng":34.9,"trkTrue":88,"trkMag":83,"gs":100,"alt":2500,
         "magVar":-5,"next":{"idx":1,"name":"MID","distNm":5.1,"brgTrue":90,"brgMag":85,"eteSec":184},
         "dest":{"name":"LLBG","distNm":17.4,"eteSec":626}}
    """.trimIndent()

    @Test fun parsesTheFullPicture() {
        val n = NavState.parse(navJson)!!
        assertTrue(n.fix)
        assertEquals(32.18, n.lat!!, 1e-9)
        assertEquals(83, n.trkMag)
        assertEquals(88, n.trkTrue)   // the map turns by the true track: its route is in true
        assertEquals(100, n.gs)
        assertEquals(2500, n.alt)
        assertEquals("MID", n.next!!.name)
        assertEquals(1, n.next!!.idx)   // its index in the route: the map rings that point
        assertEquals(5.1, n.next!!.distNm, 1e-9)
        assertEquals(85, n.next!!.brgMag)
        assertEquals(184, n.next!!.eteSec)
        assertEquals("LLBG", n.dest!!.name)
    }

    @Test fun readsTheVariation() {
        assertEquals(-5.0, NavState.parse(navJson)!!.magVar!!, 1e-9)
        // The card's bearing, either way: magnetic 085, true 090.
        val next = NavState.parse(navJson)!!.next!!
        assertEquals(90, next.brgTrue)
        assertEquals("090°T" to true, Fmt.track(next.brgTrue, next.brgMag, -5.0, magnetic = false))
    }

    // Asked: "On watch, it shows true north, pressing on the direction number should switch to
    // magnetic north". The map's track reads magnetic or true, the pilot's choice, and says which.
    @Test fun trackLabelInEitherReference() {
        // From the phone: both tracks.
        assertEquals("083°M" to true, Fmt.track(88, 83, -5.0, magnetic = true))
        assertEquals("088°T" to true, Fmt.track(88, 83, -5.0, magnetic = false))
        // The watch's own GPS: a true track, made magnetic with the variation (M = T + var).
        assertEquals("083°M" to true, Fmt.track(88, null, -5.0, magnetic = true))
        assertEquals("358°M" to true, Fmt.track(3, null, -5.0, magnetic = true))
        // No variation known: true only, and nothing to switch to.
        assertEquals("088°T" to false, Fmt.track(88, null, null, magnetic = true))
        // Standing still: no track at all.
        assertNull(Fmt.track(null, null, -5.0, magnetic = true))
    }

    @Test fun noFixHasNoFigures() {
        val n = NavState.parse("""{"v":1,"fix":false,"t":5}""")!!
        assertFalse(n.fix)
        assertNull(n.next)
        assertNull(n.gs)
    }

    @Test fun nullsStayNull() {
        val n = NavState.parse("""{"v":1,"fix":true,"t":1,"lat":1,"lng":2,"trkMag":null,"gs":null,"alt":null,"next":{"idx":1,"name":"X","distNm":1,"brgMag":10,"eteSec":null},"dest":null}""")!!
        assertNull(n.trkMag)
        assertNull(n.gs)
        assertNull(n.next!!.eteSec)
        assertNull(n.dest)
    }

    @Test fun garbageOrAFutureVersionIsIgnored() {
        assertNull(NavState.parse("not json"))
        assertNull(NavState.parse("""{"v":2,"fix":true}"""))
        assertNull(NavState.parse(""))
    }

    @Test fun routePoints() {
        val r = RouteState.parse("""{"v":1,"pts":[[32.18,34.83,"LLHZ"],[32.18,35.0,"MID"]]}""")!!
        assertEquals(2, r.points.size)
        assertEquals("MID", r.points[1].name)
        assertEquals(35.0, r.points[1].lng, 1e-9)
        assertEquals(0, RouteState.parse("""{"v":1,"pts":[]}""")!!.points.size)
    }

    // --- formatting: the same conventions the phone app uses ---------------------------------

    // A name from the phone can be Hebrew or Latin whatever the watch's language: isolated (FSI..PDI)
    // so it cannot reorder the figures beside it ("NM 3.1 בצרה" was seen live).
    @Test fun namesAreIsolated() {
        assertEquals("\u2068בצרה\u2069", Fmt.name("בצרה"))
        assertEquals("\u2068LLHZ\u2069", Fmt.name("LLHZ"))
    }

    @Test fun headingsAreThreeDigits() {
        assertEquals("004", Fmt.heading(4))
        assertEquals("085", Fmt.heading(85))
        assertEquals("360", Fmt.heading(360))
        assertEquals("---", Fmt.heading(null))
    }

    @Test fun distanceTenthsBelowTenThenWhole() {
        assertEquals("5.1", Fmt.distNm(5.14))
        assertEquals("0.4", Fmt.distNm(0.36))
        assertEquals("17", Fmt.distNm(17.4))
        assertEquals("--", Fmt.distNm(null))
        // A whole number has no ".0": "5.0 NM" wrapped onto a second line on the Pixel Watch's
        // range button (reported). Tenths stay where they say something.
        assertEquals("5", Fmt.distNm(5.0))
        assertEquals("5", Fmt.distNm(4.97))
        assertEquals("0", Fmt.distNm(0.02))
        assertEquals("2.5", Fmt.distNm(2.5))
    }

    @Test fun eteMinutesSecondsThenHoursMinutes() {
        assertEquals("3:04", Fmt.ete(184))
        assertEquals("0:45", Fmt.ete(45))
        assertEquals("1:02h", Fmt.ete(3720))
        assertEquals("--:--", Fmt.ete(null))
    }

    // The arrow on the watch points where the waypoint is relative to where the aircraft is going.
    @Test fun relativeBearingIsSignedShortestTurn() {
        assertEquals(0, Fmt.relativeBearing(85, 85))
        assertEquals(10, Fmt.relativeBearing(95, 85))
        assertEquals(-10, Fmt.relativeBearing(75, 85))
        assertEquals(20, Fmt.relativeBearing(10, 350))     // across north: right 20, not left 340
        assertEquals(-20, Fmt.relativeBearing(350, 10))
        assertEquals(180, Fmt.relativeBearing(265, 85))
        // No track (stationary): the arrow is drawn north-up, so the bearing itself.
        assertEquals(85, Fmt.relativeBearing(85, null))
    }

    // An item read when the app opens may be hours old (the last flight): it counts from when the
    // phone sent it, not from now, or an old position would show as live for 20 s.
    @Test fun receivedAtIsWhenThePhoneSentIt() {
        assertEquals(5_000L, NavState.receivedAt(sentAt = 5_000L, now = 3_600_000L))
        assertTrue(NavState.isStale(NavState.receivedAt(sentAt = 5_000L, now = 3_600_000L), now = 3_600_000L))
        // A phone clock ahead of the watch's cannot make a message newer than now; none sent: now.
        assertEquals(10_000L, NavState.receivedAt(sentAt = 12_000L, now = 10_000L))
        assertEquals(10_000L, NavState.receivedAt(sentAt = null, now = 10_000L))
    }

    @Test fun staleAfterTwentySeconds() {
        assertFalse(NavState.isStale(receivedAt = 1_000, now = 20_999))
        assertTrue(NavState.isStale(receivedAt = 1_000, now = 21_001))
    }

    // Live, then dimmed with its age (the phone re-sends a quiet picture every 15 s, so 20 s
    // without one means something is wrong), then gone: a frozen picture is not shown as current.
    @Test fun freshnessLiveStaleGone() {
        assertEquals(NavState.Freshness.LIVE, NavState.freshness(1_000, 20_000))
        assertEquals(NavState.Freshness.STALE, NavState.freshness(1_000, 30_000))
        assertEquals(NavState.Freshness.GONE, NavState.freshness(1_000, 62_000))
    }

    @Test fun parsesTheFirstDesignsFigures() {
        val n = NavState.parse("""{"v":1,"fix":true,"t":1000,"lat":1,"lng":2,"count":7,"altPlan":2500,
            "legStartAt":400,"offRoute":false,
            "next":{"idx":3,"name":"SHARO","distNm":6.4,"brgMag":47,"eteSec":263,"etaUtc":264000},
            "dest":{"name":"LLBG","distNm":20,"eteSec":900,"etaUtc":901000}}""")!!
        assertEquals(7, n.count)
        assertEquals(2500, n.altPlan)
        assertEquals(400L, n.legStartAt)
        assertFalse(n.offRoute)
        assertEquals(264000L, n.next!!.etaUtc)
        assertEquals(901000L, n.dest!!.etaUtc)
        assertTrue(NavState.parse("""{"v":1,"fix":true,"t":1,"offRoute":true}""")!!.offRoute)
    }

    // Between messages the watch counts the ETE down itself, from the ETA.
    @Test fun eteCountsDownFromTheEta() {
        assertEquals(263, Fmt.eteNow(etaUtc = 264_000L, now = 1_000L))
        assertEquals(253, Fmt.eteNow(etaUtc = 264_000L, now = 11_000L))
        assertEquals(0, Fmt.eteNow(etaUtc = 264_000L, now = 300_000L))
        assertEquals(null, Fmt.eteNow(etaUtc = null, now = 1L))
    }

    @Test fun zuluAndLegTimer() {
        // 2026-12-11 12:47:30 UTC
        assertEquals("12:47Z", Fmt.zulu(1_765_457_250_000L))
        assertEquals("--:--Z", Fmt.zulu(null))
        assertEquals("7:10", Fmt.ete(430))      // the leg timer reads like an ETE
    }
}
