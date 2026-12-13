package org.supino.navaid.wear

import kotlin.math.cos
import kotlin.math.sin

// Lat/lng -> watch-face pixels: centred on the aircraft, rotated so the track points up (north-up
// when there is no track). Flat-earth (equirectangular around the centre) -- exact enough at the
// few tens of miles a watch face shows.
class MapProjection(
    private val centerLat: Double,
    private val centerLng: Double,
    trackTrue: Int?,
    private val pxPerNm: Float,
    private val cx: Float,
    private val cy: Float,
    northUp: Boolean = false,
) {
    private val cosLat = cos(Math.toRadians(centerLat))
    // Counter-clockwise by the track (east/north axes): the track's direction turns to north = up.
    private val rot = Math.toRadians(if (northUp) 0.0 else (trackTrue ?: 0).toDouble())
    private val cr = cos(rot)
    private val sr = sin(rot)

    fun toScreen(lat: Double, lng: Double): Pair<Float, Float> {
        val northNm = (lat - centerLat) * 60.0
        val eastNm = (lng - centerLng) * 60.0 * cosLat
        val x = eastNm * cr - northNm * sr
        val y = eastNm * sr + northNm * cr
        return Pair(cx + (x * pxPerNm).toFloat(), cy - (y * pxPerNm).toFloat())
    }

    // A screen point back to lat/lng (the inverse of toScreen).
    fun toLatLng(x: Float, y: Float): Pair<Double, Double> {
        val sx = (x - cx) / pxPerNm.toDouble()
        val sy = -(y - cy) / pxPerNm.toDouble()
        val eastNm = sx * cr + sy * sr
        val northNm = -sx * sr + sy * cr
        return Pair(centerLat + northNm / 60.0, centerLng + eastNm / (60.0 * cosLat))
    }

    // The centre after the finger moved the map by (dx, dy): what was under the opposite offset.
    fun panned(dxPx: Float, dyPx: Float): Pair<Double, Double> = toLatLng(cx - dxPx, cy - dyPx)

    companion object {
        private const val FIT = 0.7f          // the next waypoint sits at 70% of the radius, clear of the labels
        private const val MIN_RANGE_NM = 2.0  // closest zoom: about to pass the waypoint
        private const val MAX_RANGE_NM = 50.0
        private const val DEFAULT_RANGE_NM = 10.0

        private const val CROWN_MIN_NM = 1.0
        private const val CROWN_MAX_NM = 80.0
        // Crown pixels for a factor of 2 in range (about a third of a turn on a Pixel Watch).
        private const val CROWN_PX_PER_DOUBLING = 120.0

        // The range button's steps: automatic -> 5 -> 10 -> 20 NM -> automatic. From a crown
        // zoom between steps, the next step above it.
        private val RANGE_STEPS = listOf(5.0, 10.0, 20.0)
        fun nextRange(current: Double?): Double? =
            if (current == null) RANGE_STEPS.first() else RANGE_STEPS.firstOrNull { it > current + 1e-9 }

        // The map's buttons show this long after the last touch, then fade so the chart fills the
        // face; always with TalkBack on (touch exploration cannot find a hidden button).
        const val CONTROLS_MS = 3_000L
        fun controlsShown(lastTouchAt: Long, now: Long, talkBack: Boolean): Boolean =
            talkBack || now - lastTouchAt < CONTROLS_MS

        // The aircraft symbol's turn: none when the map turns with the track (it points up), its
        // track when the map is north-up.
        fun ownshipRotation(trackTrue: Int?, northUp: Boolean): Float =
            if (northUp) (trackTrue ?: 0).toFloat() else 0f

        // The automatic range: the next waypoint's distance, so it sits on the ring.
        fun autoRangeNm(distNm: Double?): Double =
            (distNm ?: DEFAULT_RANGE_NM).coerceIn(MIN_RANGE_NM, MAX_RANGE_NM)

        // The crown turned by scrollPx (positive = up): up zooms in, down zooms out.
        fun crownZoom(rangeNm: Double, scrollPx: Float): Double =
            (rangeNm * Math.pow(2.0, -scrollPx / CROWN_PX_PER_DOUBLING)).coerceIn(CROWN_MIN_NM, CROWN_MAX_NM)

        // The ring (at FIT of the radius) is rangeNm away.
        fun pxPerNmForRange(rangeNm: Double, radiusPx: Float): Float = (radiusPx * FIT / rangeNm).toFloat()

        fun pxPerNmFor(distNm: Double?, radiusPx: Float): Float = pxPerNmForRange(autoRangeNm(distNm), radiusPx)
    }
}
