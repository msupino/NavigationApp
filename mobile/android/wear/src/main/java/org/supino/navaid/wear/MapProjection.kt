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
) {
    private val cosLat = cos(Math.toRadians(centerLat))
    // Counter-clockwise by the track (east/north axes): the track's direction turns to north = up.
    private val rot = Math.toRadians((trackTrue ?: 0).toDouble())
    private val cr = cos(rot)
    private val sr = sin(rot)

    fun toScreen(lat: Double, lng: Double): Pair<Float, Float> {
        val northNm = (lat - centerLat) * 60.0
        val eastNm = (lng - centerLng) * 60.0 * cosLat
        val x = eastNm * cr - northNm * sr
        val y = eastNm * sr + northNm * cr
        return Pair(cx + (x * pxPerNm).toFloat(), cy - (y * pxPerNm).toFloat())
    }

    companion object {
        private const val FIT = 0.7f          // the next waypoint sits at 70% of the radius, clear of the labels
        private const val MIN_RANGE_NM = 2.0  // closest zoom: about to pass the waypoint
        private const val MAX_RANGE_NM = 50.0
        private const val DEFAULT_RANGE_NM = 10.0

        fun pxPerNmFor(distNm: Double?, radiusPx: Float): Float {
            val range = (distNm ?: DEFAULT_RANGE_NM).coerceIn(MIN_RANGE_NM, MAX_RANGE_NM)
            return (radiusPx * FIT / range).toFloat()
        }
    }
}
