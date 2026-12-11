package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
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

// The card's arrow and the map must agree: the arrow's turn from straight up is the direction in
// which the map draws the next waypoint (both track-up). Magnetic variation 5°E (Israel).
class CardMapAgreeTest {
    @Test fun arrowPointsWhereTheMapDrawsTheWaypoint() {
        val varE = 5
        for (trkTrue in listOf(0, 58, 160, 261, 350)) {
            for (brgTrue in listOf(10, 90, 214, 300)) {
                val lat = 32.0; val lng = 35.0
                val dNm = 3.0
                val wLat = lat + dNm * Math.cos(Math.toRadians(brgTrue.toDouble())) / 60
                val wLng = lng + dNm * Math.sin(Math.toRadians(brgTrue.toDouble())) / 60 / Math.cos(Math.toRadians(lat))
                val (x, y) = MapProjection(lat, lng, trkTrue, 10f, 0f, 0f).toScreen(wLat, wLng)
                val screenDeg = Math.toDegrees(Math.atan2(x.toDouble(), -y.toDouble())).let { Math.round(it).toInt() }
                val rel = Fmt.relativeBearing((brgTrue - varE + 360) % 360, (trkTrue - varE + 360) % 360)
                val diff = ((screenDeg - rel) % 360 + 540) % 360 - 180
                assertTrue("trk $trkTrue brg $brgTrue: map $screenDeg card $rel", Math.abs(diff) <= 1)
            }
        }
    }
}

// The crown zooms the map: turning it scales the range smoothly, within 1..80 NM.
class CrownZoomTest {
    @Test fun autoRangeIsTheNextWaypointClamped() {
        org.junit.Assert.assertEquals(5.1, MapProjection.autoRangeNm(5.1), 1e-9)
        org.junit.Assert.assertEquals(2.0, MapProjection.autoRangeNm(0.3), 1e-9)
        org.junit.Assert.assertEquals(10.0, MapProjection.autoRangeNm(null), 1e-9)
    }

    @Test fun turningUpZoomsInTurningDownZoomsOut() {
        val inward = MapProjection.crownZoom(10.0, scrollPx = 100f)
        val outward = MapProjection.crownZoom(10.0, scrollPx = -100f)
        org.junit.Assert.assertTrue(inward < 10.0)
        org.junit.Assert.assertTrue(outward > 10.0)
        // Symmetric: in then out by the same turn comes back.
        org.junit.Assert.assertEquals(10.0, MapProjection.crownZoom(inward, -100f), 1e-6)
    }

    @Test fun rangeStaysWithinLimits() {
        org.junit.Assert.assertEquals(1.0, MapProjection.crownZoom(1.2, 10_000f), 1e-9)
        org.junit.Assert.assertEquals(80.0, MapProjection.crownZoom(60.0, -10_000f), 1e-9)
    }

    @Test fun rangeSetsTheScale() {
        org.junit.Assert.assertEquals(MapProjection.pxPerNmFor(5.0, 200f), MapProjection.pxPerNmForRange(5.0, 200f), 1e-6f)
    }
}
