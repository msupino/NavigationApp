package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The watch map: centred on the aircraft, track-up (as a car or a moving-map on the panel), so
// "up the screen" is always where the aircraft is going.
class MapProjectionTest {
    private val c = 100f   // a 200 px face: centre at (100, 100)

    private fun proj(trk: Int?) = MapProjection(centerLat = 32.0, centerLng = 35.0, trackTrue = trk,
        pxPerNm = 10f, cx = c, cy = c)

    private fun northUp(trk: Int?) = MapProjection(centerLat = 32.0, centerLng = 35.0, trackTrue = trk,
        pxPerNm = 10f, cx = c, cy = c, northUp = true)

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

    @Test fun northUpIgnoresTrack() {
        val east = northUp(90).toScreen(32.0, 35.0 + (1.0 / 60) / Math.cos(Math.toRadians(32.0)))
        assertEquals(c + 10f, east.first, 0.5f)
        assertEquals(c, east.second, 0.5f)
        val north = northUp(90).toScreen(32.0 + 1.0 / 60, 35.0)
        assertEquals(c, north.first, 0.5f)
        assertEquals(c - 10f, north.second, 0.5f)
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

    // A double tap zooms in one step: half the range, never past the crown's own limits.
    @Test fun doubleTapHalvesTheRange() {
        org.junit.Assert.assertEquals(5.0, MapProjection.doubleTapZoom(10.0), 1e-9)
        org.junit.Assert.assertEquals(1.0, MapProjection.doubleTapZoom(1.5), 1e-9)
        org.junit.Assert.assertEquals(0.1, MapProjection.doubleTapZoom(0.15, ChartLayer.SATELLITE), 1e-9)
        org.junit.Assert.assertEquals(80.0, MapProjection.doubleTapZoom(400.0), 1e-9)
    }

    @Test fun rangeSetsTheScale() {
        org.junit.Assert.assertEquals(MapProjection.pxPerNmFor(5.0, 200f), MapProjection.pxPerNmForRange(5.0, 200f), 1e-6f)
    }
}

// Dragging the map: a screen point back to lat/lng (the inverse of toScreen), at any track.
class PanTest {
    @Test fun screenBackToLatLng() {
        for (trk in listOf(null, 0, 58, 200)) {
            val p = MapProjection(32.2, 34.9, trk, 30f, 192f, 192f)
            val (x, y) = p.toScreen(32.25, 34.97)
            val (lat, lng) = p.toLatLng(x, y)
            org.junit.Assert.assertEquals(32.25, lat, 1e-6)
            org.junit.Assert.assertEquals(34.97, lng, 1e-6)
        }
    }

    // Dragging the finger right moves the map right: the new centre is what sat to its left.
    @Test fun dragMovesTheCentreTheOtherWay() {
        val p = MapProjection(32.2, 34.9, null, 30f, 192f, 192f)
        val (lat, lng) = p.panned(dxPx = 30f, dyPx = 0f)
        org.junit.Assert.assertTrue(lng < 34.9)
        org.junit.Assert.assertEquals(32.2, lat, 1e-6)
    }
}

// What the map centres on: the phone's live position, else the watch's own GPS, else (browsing)
// the last known position or the route -- and a drag overrides the centre.
class MapSubjectTest {
    private val route = RouteState(listOf(RouteState.Point(32.0, 34.8, "A"), RouteState.Point(32.4, 35.0, "B")))
    private val nav = NavState(fix = true, t = 0, lat = 32.2, lng = 34.9, trkTrue = 58)

    @Test fun phoneFirst() {
        val s = mapSubject(live = nav, own = OwnFix(31.0, 34.0, 10, 50, 900, 0), lastKnown = null, route = route, pan = null)!!
        org.junit.Assert.assertEquals(32.2, s.lat, 1e-9)
        org.junit.Assert.assertEquals(58, s.trackTrue)
        org.junit.Assert.assertTrue(s.ownship)
    }

    @Test fun thenTheWatchsOwnGps() {
        val s = mapSubject(live = null, own = OwnFix(31.0, 34.0, 10, 50, 900, 0), lastKnown = nav, route = route, pan = null)!!
        org.junit.Assert.assertEquals(31.0, s.lat, 1e-9)
        org.junit.Assert.assertEquals(10, s.trackTrue)
        org.junit.Assert.assertTrue(s.ownship)
    }

    @Test fun thenBrowsingNorthUpWithoutAnAircraft() {
        val last = mapSubject(live = null, own = null, lastKnown = nav, route = route, pan = null)!!
        org.junit.Assert.assertEquals(32.2, last.lat, 1e-9)
        org.junit.Assert.assertNull(last.trackTrue)
        org.junit.Assert.assertFalse(last.ownship)
        val onRoute = mapSubject(live = null, own = null, lastKnown = null, route = route, pan = null)!!
        org.junit.Assert.assertEquals(32.0, onRoute.lat, 1e-9)       // the route's start
        org.junit.Assert.assertNull(mapSubject(null, null, null, null, null))
    }

    @Test fun aDragOverridesTheCentreButKeepsTheAircraft() {
        val s = mapSubject(live = nav, own = null, lastKnown = null, route = route, pan = Pair(32.5, 35.1))!!
        org.junit.Assert.assertEquals(32.5, s.lat, 1e-9)
        org.junit.Assert.assertEquals(32.2, s.ownLat!!, 1e-9)
        org.junit.Assert.assertTrue(s.ownship)
    }
}

// The aircraft on the map: up when the map turns with the track; along its track when north-up.
class OwnshipHeadingTest {
    @Test fun upWhenTrackUpAlongTheTrackWhenNorthUp() {
        assertEquals(0f, MapProjection.ownshipRotation(trackTrue = 58, northUp = false), 0f)
        assertEquals(58f, MapProjection.ownshipRotation(trackTrue = 58, northUp = true), 0f)
        assertEquals(0f, MapProjection.ownshipRotation(trackTrue = null, northUp = true), 0f)
    }
}

// The range button: auto -> 5 -> 10 -> 20 NM -> auto; from a crown zoom, the next step above it.
class RangeStepTest {
    @Test fun cyclesThroughTheSteps() {
        assertEquals(5.0, MapProjection.nextRange(null)!!, 0.0)
        assertEquals(10.0, MapProjection.nextRange(5.0)!!, 0.0)
        assertEquals(20.0, MapProjection.nextRange(10.0)!!, 0.0)
        assertNull(MapProjection.nextRange(20.0))
    }

    @Test fun fromACrownZoomGoesToTheNextStepAbove() {
        assertEquals(10.0, MapProjection.nextRange(7.3)!!, 0.0)
        assertEquals(5.0, MapProjection.nextRange(1.5)!!, 0.0)
        assertNull(MapProjection.nextRange(35.0))
    }
}

// The map's buttons fade a few seconds after the last touch; never with TalkBack on (a hidden
// button cannot be found by touch exploration).
class ControlsShownTest {
    @Test fun shownForAWhileAfterATouch() {
        assertTrue(MapProjection.controlsShown(lastTouchAt = 1_000, now = 3_900, talkBack = false))
        assertFalse(MapProjection.controlsShown(lastTouchAt = 1_000, now = 4_100, talkBack = false))
        assertTrue(MapProjection.controlsShown(lastTouchAt = 1_000, now = 99_000, talkBack = true))
    }

    // Satellite zooms on past the charts' last level: the crown to 0.1 NM, tiles to 17.
    @Test fun satelliteZoomsDeeper() {
        assertEquals(0.1, MapProjection.crownZoom(1.2, 10_000f, ChartLayer.SATELLITE), 1e-9)
        assertEquals(1.0, MapProjection.crownZoom(1.2, 10_000f, ChartLayer.DEFAULT), 1e-9)
        assertEquals(17, TileMath.zoomFor(100_000f, 32.0, 1f, ChartLayer.SATELLITE))
        assertEquals(TileMath.MAX_ZOOM, TileMath.zoomFor(100_000f, 32.0, 1f, ChartLayer.DEFAULT))
        // The closest range on a Pixel Watch face (192 px radius, tile scale 1.6) asks for level 16.
        val pxPerNm = MapProjection.pxPerNmForRange(0.1, 192f)
        assertEquals(16, TileMath.zoomFor(pxPerNm, 32.0, 1.6f, ChartLayer.SATELLITE))
        // Back on a chart, a satellite range no closer than the chart goes; automatic stays automatic.
        assertEquals(1.0, MapProjection.rangeFor(0.1, ChartLayer.DEFAULT)!!, 1e-9)
        assertEquals(0.1, MapProjection.rangeFor(0.1, ChartLayer.SATELLITE)!!, 1e-9)
        assertNull(MapProjection.rangeFor(null, ChartLayer.SATELLITE))
    }
}
