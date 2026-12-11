package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Test

// The watch map: centred on the aircraft, track-up (as a car or a moving-map on the panel), so
// "up the screen" is always where the aircraft is going.
class MapProjectionTest {
    private val c = 100f   // a 200 px face: centre at (100, 100)

    private fun proj(trk: Int?) = MapProjection(centerLat = 32.0, centerLng = 35.0, trackTrue = trk,
        pxPerNm = 10f, cx = c, cy = c)

    @Test fun northIsUpWithoutATrack() {
        val p = proj(null).toScreen(32.0 + 1.0 / 60, 35.0)       // 1 NM north
        assertEquals(c, p.first, 0.5f)
        assertEquals(c - 10f, p.second, 0.5f)
    }

    @Test fun eastIsRightWithoutATrack() {
        // 1 NM east at 32N: 1/60 deg of latitude-equivalent / cos(32)
        val p = proj(null).toScreen(32.0, 35.0 + (1.0 / 60) / Math.cos(Math.toRadians(32.0)))
        assertEquals(c + 10f, p.first, 0.5f)
        assertEquals(c, p.second, 0.5f)
    }

    @Test fun trackUpPutsTheTrackAtTheTop() {
        // Flying east (090): a point due east is straight ahead, so straight up the screen.
        val p = proj(90).toScreen(32.0, 35.0 + (1.0 / 60) / Math.cos(Math.toRadians(32.0)))
        assertEquals(c, p.first, 0.5f)
        assertEquals(c - 10f, p.second, 0.5f)
        // ...and north is then to the left.
        val n = proj(90).toScreen(32.0 + 1.0 / 60, 35.0)
        assertEquals(c - 10f, n.first, 0.5f)
        assertEquals(c, n.second, 0.5f)
    }

    // The scale keeps the next waypoint on the face: at 70% of the radius (clear of the labels at
    // the face's top and bottom), with a floor so a
    // waypoint about to be passed does not zoom in to nothing, and a ceiling far out.
    @Test fun scaleFitsTheNextWaypoint() {
        assertEquals(7f, MapProjection.pxPerNmFor(distNm = 10.0, radiusPx = 100f), 0.01f)   // 70/10
        assertEquals(35f, MapProjection.pxPerNmFor(distNm = 0.3, radiusPx = 100f), 0.01f)   // floor 2 NM
        assertEquals(1.4f, MapProjection.pxPerNmFor(distNm = 400.0, radiusPx = 100f), 0.01f) // ceiling 50 NM
        assertEquals(7f, MapProjection.pxPerNmFor(distNm = null, radiusPx = 100f), 0.01f)   // no target: 10 NM
    }
}
