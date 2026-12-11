package org.supino.navaid.wear

// A position from the watch's own GPS (used only while the phone sends none).
data class OwnFix(val lat: Double, val lng: Double, val trkTrue: Int?, val gs: Int?, val alt: Int?, val at: Long)

// What the map is centred on and how it is turned. trackTrue null = north up. ownship: an aircraft
// to draw, at (ownLat, ownLng) -- not necessarily the centre once the map was dragged.
data class MapSubject(
    val lat: Double,
    val lng: Double,
    val trackTrue: Int?,
    val ownship: Boolean,
    val ownLat: Double? = null,
    val ownLng: Double? = null,
)

// The phone's live position first, else the watch's own GPS, else browsing (north up, no
// aircraft) from the last known position or the route's start. pan: a centre set by dragging.
fun mapSubject(live: NavState?, own: OwnFix?, lastKnown: NavState?, route: RouteState?, pan: Pair<Double, Double>?): MapSubject? {
    val base = when {
        live?.lat != null && live.lng != null -> MapSubject(live.lat, live.lng, live.trkTrue, true, live.lat, live.lng)
        own != null -> MapSubject(own.lat, own.lng, own.trkTrue, true, own.lat, own.lng)
        lastKnown?.lat != null && lastKnown.lng != null -> MapSubject(lastKnown.lat, lastKnown.lng, null, false)
        !route?.points.isNullOrEmpty() -> route!!.points[0].let { MapSubject(it.lat, it.lng, null, false) }
        pan != null -> MapSubject(pan.first, pan.second, null, false)
        else -> return null
    }
    return if (pan == null) base else base.copy(lat = pan.first, lng = pan.second)
}
