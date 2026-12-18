package org.supino.navaid.wear

import org.json.JSONObject
import java.util.Locale
import kotlin.math.roundToInt

// What the phone sends (docs/app/wear.js navMessage). Every figure is the phone app's own; the
// watch only formats and draws. A field the phone could not work out arrives as null and stays null.
data class NavState(
    val fix: Boolean,
    val t: Long,
    val lat: Double? = null,
    val lng: Double? = null,
    val trkTrue: Int? = null,
    val trkMag: Int? = null,
    val gs: Int? = null,
    val alt: Int? = null,
    val next: Target? = null,
    val dest: Target? = null,
    val count: Int? = null,         // legs in the route: "waypoint idx of count"
    val altPlan: Int? = null,       // the planned altitude for this leg
    val legStartAt: Long? = null,   // when this leg began (the leg timer)
    val offRoute: Boolean = false,  // the phone cannot tell which leg the aircraft is on
    val magVar: Double? = null,     // the phone's magnetic variation (M = T + magVar; -5 = 5°E)
) {
    // idx: the waypoint's index in the route the phone sent (null for the destination line).
    data class Target(val name: String, val distNm: Double, val brgMag: Int?, val eteSec: Int?,
                      val idx: Int? = null, val etaUtc: Long? = null, val brgTrue: Int? = null)

    enum class Freshness { LIVE, STALE, GONE }

    companion object {
        const val VERSION = 1
        // The phone sends once a second while it has fixes; this long without one and the watch
        // says so instead of showing an old picture as if it were live.
        const val STALE_MS = 20_000L
        // Past this the picture is not shown at all: "No data from phone".
        const val GONE_MS = 60_000L

        fun isStale(receivedAt: Long, now: Long): Boolean = now - receivedAt > STALE_MS

        fun freshness(receivedAt: Long, now: Long): Freshness = when {
            now - receivedAt > GONE_MS -> Freshness.GONE
            now - receivedAt > STALE_MS -> Freshness.STALE
            else -> Freshness.LIVE
        }

        // When a message counts from: when the phone sent it (WearBridgePlugin's "at"), never
        // later than now. Wear OS keeps the watch's clock synced to the phone's.
        fun receivedAt(sentAt: Long?, now: Long): Long = if (sentAt == null || sentAt > now) now else sentAt

        // null for anything the watch cannot read -- garbage, or a newer message version this
        // build does not know -- so an old watch app never shows a misread figure.
        fun parse(json: String): NavState? = try {
            val o = JSONObject(json)
            if (o.optInt("v", -1) != VERSION) null
            else NavState(
                fix = o.optBoolean("fix", false),
                t = o.optLong("t", 0L),
                lat = o.dbl("lat"),
                lng = o.dbl("lng"),
                trkTrue = o.int("trkTrue"),
                trkMag = o.int("trkMag"),
                gs = o.int("gs"),
                alt = o.int("alt"),
                next = o.target("next"),
                dest = o.target("dest"),
                count = o.int("count"),
                altPlan = o.int("altPlan"),
                legStartAt = o.dbl("legStartAt")?.toLong(),
                offRoute = o.optBoolean("offRoute", false),
                magVar = o.dbl("magVar"),
            )
        } catch (e: Exception) {
            null
        }

        private fun JSONObject.dbl(k: String): Double? = if (!has(k) || isNull(k)) null else optDouble(k).takeIf { it.isFinite() }
        private fun JSONObject.int(k: String): Int? = dbl(k)?.roundToInt()
        private fun JSONObject.target(k: String): Target? {
            if (!has(k) || isNull(k)) return null
            val o = getJSONObject(k)
            return Target(
                name = o.optString("name", ""),
                distNm = o.dbl("distNm") ?: return null,
                brgMag = o.int("brgMag"),
                eteSec = o.int("eteSec"),
                idx = o.int("idx"),
                etaUtc = o.dbl("etaUtc")?.toLong(),
                brgTrue = o.int("brgTrue"),
            )
        }
    }
}

// The route's points (docs/app/wear.js routeMessage), for the watch's little map.
// layer: the mirror folder of the chart the phone shows (ChartLayer).
// style: how the map draws it, from the phone (the gist's watch* tunables).
data class RouteState(val points: List<Point>, val layer: String = ChartLayer.DEFAULT, val style: RouteStyle = RouteStyle()) {
    data class Point(val lat: Double, val lng: Double, val name: String)

    companion object {
        fun parse(json: String): RouteState? = try {
            val o = JSONObject(json)
            if (o.optInt("v", -1) != NavState.VERSION) null
            else {
                val a = o.getJSONArray("pts")
                RouteState((0 until a.length()).map { i ->
                    val p = a.getJSONArray(i)
                    Point(p.getDouble(0), p.getDouble(1), p.optString(2, ""))
                }, ChartLayer.fromPhone(if (o.has("layer")) o.optString("layer") else null),
                    RouteStyle.parse(o.optJSONObject("style")))
            }
        } catch (e: Exception) {
            null
        }

    }
}

// The watch map's look, sent by the phone with the route (docs/app/wear.js routeStyle; the gist's
// watch* tunables), so it changes with no watch build. Colours ARGB (opaque); sizes in screen
// pixels. Anything missing or unreadable keeps these defaults -- the gist's own.
data class RouteStyle(
    val routeColor: Long = 0xFF00FF00L,
    val routeWidthPx: Float = 5f,
    val waypointColor: Long = 0xFF00FF00L,
    val waypointRadiusPx: Float = 6f,
    val waypointOutlineColor: Long = 0xFF000000L,
    val waypointOutlinePx: Float = 3f,
    val nextWaypointColor: Long = 0xFFFFFFFFL,
    val nextWaypointRadiusPx: Float = 9f,
    val nextRingColor: Long = 0xFF00FF00L,
    val ownshipColor: Long = 0xFF0B62D6L,
    val chartDim: Float = 0.25f,
) {
    companion object {
        fun parse(o: JSONObject?): RouteStyle {
            val d = RouteStyle()
            if (o == null) return d
            fun c(k: String, def: Long) = hexColor(o.optString(k, "")) ?: def
            fun n(k: String, def: Float, min: Float, max: Float): Float {
                val v = o.optDouble(k, Double.NaN)
                return if (v.isFinite() && v >= min && v <= max) v.toFloat() else def
            }
            return RouteStyle(
                routeColor = c("routeColor", d.routeColor),
                routeWidthPx = n("routeWidthPx", d.routeWidthPx, 1f, 16f),
                waypointColor = c("waypointColor", d.waypointColor),
                waypointRadiusPx = n("waypointRadiusPx", d.waypointRadiusPx, 2f, 20f),
                waypointOutlineColor = c("waypointOutlineColor", d.waypointOutlineColor),
                waypointOutlinePx = n("waypointOutlinePx", d.waypointOutlinePx, 0f, 10f),
                nextWaypointColor = c("nextWaypointColor", d.nextWaypointColor),
                nextWaypointRadiusPx = n("nextWaypointRadiusPx", d.nextWaypointRadiusPx, 2f, 24f),
                nextRingColor = c("nextRingColor", d.nextRingColor),
                ownshipColor = c("ownshipColor", d.ownshipColor),
                chartDim = n("chartDim", d.chartDim, 0f, 0.9f),
            )
        }

        // "#rrggbb" -> 0xFFrrggbb; anything else -> null.
        fun hexColor(s: String): Long? =
            if (Regex("^#[0-9a-fA-F]{6}$").matches(s)) 0xFF000000L or s.substring(1).toLong(16) else null
    }
}

// Formatting, in the phone app's own conventions (three-digit headings, NM, kt, ft).
object Fmt {
    // A waypoint name, isolated (U+2068 FSI .. U+2069 PDI): names come in the phone app's language,
    // so a Hebrew name on an English watch (or the reverse) must not reorder the figures beside it.
    fun name(s: String): String = "\u2068" + s + "\u2069"

    fun heading(deg: Int?): String = if (deg == null) "---" else String.format(Locale.ROOT, "%03d", deg)

    // The map's track, magnetic or true as the pilot picked, saying which ("083°M" / "088°T").
    // The phone sends both; the watch's own GPS gives only true, made magnetic with the
    // variation (M = T + magVar, the phone's convention). Without a variation it stays true.
    // Second: whether the other reference is available, i.e. whether a tap can switch.
    // Asked: "On watch, it shows true north, pressing on the direction number should switch to
    // magnetic north".
    fun track(trkTrue: Int?, trkMag: Int?, magVar: Double?, magnetic: Boolean): Pair<String, Boolean>? {
        val mag = trkMag ?: if (trkTrue != null && magVar != null) ((trkTrue + magVar).roundToInt() % 360 + 360) % 360 else null
        val both = mag != null && trkTrue != null
        return when {
            magnetic && mag != null -> heading(mag) + "°M" to both
            trkTrue != null -> heading(trkTrue) + "°T" to both
            mag != null -> heading(mag) + "°M" to both
            else -> null
        }
    }

    // Tenths while close (the number that changes as you approach), whole miles further out.
    fun distNm(nm: Double?): String = when {
        nm == null -> "--"
        nm < 10 -> String.format(Locale.ROOT, "%.1f", nm)
        else -> nm.roundToInt().toString()
    }

    // m:ss under an hour; h:mm with an "h" beyond, so 1:02h cannot be misread as a minute.
    fun ete(sec: Int?): String {
        if (sec == null || sec < 0) return "--:--"
        return if (sec < 3600) String.format(Locale.ROOT, "%d:%02d", sec / 60, sec % 60)
        else String.format(Locale.ROOT, "%d:%02dh", sec / 3600, (sec % 3600) / 60)
    }

    // The ETE now, counted down on the watch from the phone's ETA between messages.
    fun eteNow(etaUtc: Long?, now: Long): Int? =
        etaUtc?.let { ((it - now) / 1000).toInt().coerceAtLeast(0) }

    // An ETA in UTC, as pilots give it: "12:47Z".
    fun zulu(ms: Long?): String {
        if (ms == null) return "--:--Z"
        val t = java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneOffset.UTC)
        return String.format(Locale.ROOT, "%02d:%02dZ", t.hour, t.minute)
    }

    // Where the waypoint is relative to the track, as the shortest signed turn (-179..180):
    // positive = to the right. Without a track (stationary) the arrow is north-up, so the
    // bearing itself.
    fun relativeBearing(brg: Int, trk: Int?): Int {
        if (trk == null) return brg
        val r = ((brg - trk) % 360 + 540) % 360 - 180
        return if (r == -180) 180 else r
    }
}
