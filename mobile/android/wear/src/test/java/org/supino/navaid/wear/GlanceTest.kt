package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// What the tile and the watch-face complication show: the card's essentials, or nothing at all
// when there is nothing current to show (a frozen ETE on a watch face reads as current).
class GlanceTest {
    private val nav = NavState(
        fix = true, t = 1_000, lat = 32.2, lng = 34.9, trkMag = 53, gs = 98, alt = 2480,
        next = NavState.Target("BAZRA", 5.1, brgMag = 61, eteSec = 187, idx = 1, etaUtc = 188_000),
    )

    @Test fun liveShowsTheNextWaypoint() {
        val g = glanceOf(nav, receivedAt = 1_000, now = 2_000)!!
        assertEquals("BAZRA", g.name)
        assertEquals(5.1, g.distNm!!, 1e-9)
        assertEquals(61, g.brgMag)
        assertEquals(186, g.eteSec)              // counted down from the ETA
        assertNull(g.ageSec)
    }

    @Test fun lateCarriesItsAge() {
        assertEquals(30, glanceOf(nav, receivedAt = 1_000, now = 31_000)!!.ageSec)
    }

    @Test fun nothingWhenGoneNoFixNoRouteOrNoData() {
        assertNull(glanceOf(nav, receivedAt = 1_000, now = 62_000))
        assertNull(glanceOf(nav.copy(fix = false), receivedAt = 1_000, now = 2_000))
        assertNull(glanceOf(nav.copy(next = null), receivedAt = 1_000, now = 2_000))
        assertNull(glanceOf(null, receivedAt = 0, now = 2_000))
    }

    @Test fun offRouteIsShownAsSuch() {
        val g = glanceOf(nav.copy(next = null, offRoute = true), receivedAt = 1_000, now = 2_000)!!
        assertTrue(g.offRoute)
        assertNull(g.name)
    }

    // The long complication, the same line as the Apple Watch's inline one: waypoint · ETE · ETA
    // -- titled with the distance, as in the Apple Watch's rectangular one.
    @Test fun longComplicationIsWaypointEteEta() {
        val g = Glance(false, "BAZRA", 5.1, 61, 187, 1_765_457_250_000, 98, 2480, null)
        assertEquals("\u2068BAZRA\u2069 · 3:07 · 12:47Z", complicationLong(g, offRoute = "Off route"))
        val off = Glance(true, null, null, null, null, null, 98, 2480, null)
        assertEquals("Off route", complicationLong(off, offRoute = "Off route"))
        assertEquals("5.1 NM", complicationDist(g))
        assertEquals("12 NM", complicationDist(g.copy(distNm = 12.3)))
        assertNull(complicationDist(off))
        assertNull(complicationDist(g.copy(distNm = null)))
    }
}
