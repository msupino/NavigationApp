package org.supino.navaid.wear

// The card's essentials for the tile and the watch-face complication. Null when there is nothing
// current to show: no picture, gone (a minute without one), no position, or no next waypoint
// (and not off route) -- a frozen ETE on a watch face reads as current.
data class Glance(
    val offRoute: Boolean,
    val name: String?,
    val distNm: Double?,
    val brgMag: Int?,
    val eteSec: Int?,
    val etaUtc: Long?,
    val gs: Int?,
    val alt: Int?,
    val ageSec: Int?,        // set when late (20..60 s): shown dimmed with it
)

fun glanceOf(nav: NavState?, receivedAt: Long, now: Long): Glance? {
    if (nav == null || !nav.fix) return null
    val fresh = NavState.freshness(receivedAt, now)
    if (fresh == NavState.Freshness.GONE) return null
    val age = if (fresh == NavState.Freshness.STALE) ((now - receivedAt) / 1000).toInt() else null
    if (nav.offRoute) return Glance(true, null, null, null, null, null, nav.gs, nav.alt, age)
    val n = nav.next ?: return null
    return Glance(false, n.name, n.distNm, n.brgMag, Fmt.eteNow(n.etaUtc, now) ?: n.eteSec, n.etaUtc, nav.gs, nav.alt, age)
}

// The long complication in flight -- the same line as the Apple Watch's inline complication:
// waypoint · ETE · ETA, or "Off route". No distance: the Apple Watch cannot redraw it live.
fun complicationLong(g: Glance, offRoute: String): String =
    if (g.offRoute) offRoute else Fmt.name(g.name.orEmpty()) + " · " + Fmt.ete(g.eteSec) + " · " + Fmt.zulu(g.etaUtc)
