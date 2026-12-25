package org.supino.navaid.wear

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

// What the phone sends with the route so the watch can navigate on its own GPS
// (docs/app/watch-extras.js routeExtras): the phone's screen off, NavAid in the background or
// Location off, the watch still works out the card, the needle and the alerts. Missing (an older
// phone app): null, and the watch shows what it did before.
data class RouteNav(
    val magVar: Double = 0.0,
    val legs: List<Leg> = emptyList(),
    val destFreq: NavState.DestFreq? = null,
    val wx: NavState.Wx? = null,
    val wxAt: Long? = null,
    val fields: List<Fld> = emptyList(),
    val areas: List<Area> = emptyList(),
    val tune: Tune = Tune(),
    val log: List<NavState.LogEntry> = emptyList(),
) {
    // Leg i runs from point i to point i + 1: its planned altitude and its active frequency.
    data class Leg(val alt: Int?, val freq: String)
    data class Fld(val icao: String, val name: String, val lat: Double, val lng: Double)
    // A prohibited / restricted area: floor and ceiling in feet (null = surface / unlimited).
    data class Area(val name: String, val kind: String, val lo: Double?, val hi: Double?, val h24: Boolean,
                    val ring: List<Pair<Double, Double>>)
    // The gist's watch* tunables, as the phone read them (its defaults here).
    data class Tune(
        val wpAheadSec: Int = 60, val altDevFt: Int = 200, val altDevSec: Int = 15, val fuelMin: Int = 30,
        val lookSec: Int = 120, val takeoffKt: Int = 40, val landingKt: Int = 30, val landingSec: Int = 30,
        val logFieldNm: Double = 3.0,
    )

    companion object {
        // From the route message; null when the phone sent none of it.
        fun parse(o: JSONObject): RouteNav? {
            if (!o.has("legs")) return null
            val t = o.optJSONObject("tune")
            fun ti(k: String, d: Int) = t?.optDouble(k, Double.NaN)?.takeIf { it.isFinite() }?.roundToInt() ?: d
            fun td(k: String, d: Double) = t?.optDouble(k, Double.NaN)?.takeIf { it.isFinite() } ?: d
            return RouteNav(
                magVar = o.optDouble("magVar", 0.0).takeIf { it.isFinite() } ?: 0.0,
                legs = objs(o, "legs").map { Leg(dbl(it, "alt")?.roundToInt(), str(it, "freq")) },
                destFreq = obj(o, "destFreq")?.let { NavState.DestFreq(str(it, "twr"), str(it, "atis")) },
                wx = obj(o, "wx")?.let { w ->
                    NavState.Wx(dbl(w, "dirMag")?.roundToInt(), dbl(w, "kt")?.roundToInt(), dbl(w, "gust")?.roundToInt(),
                        dbl(w, "visKm"), dbl(w, "ceilFt")?.roundToInt(), str(w, "rwy").ifEmpty { null },
                        dbl(w, "xwKt")?.roundToInt(), str(w, "xwSide"), w.optBoolean("below", false), null)
                },
                wxAt = dbl(o, "wxAt")?.toLong(),
                fields = objs(o, "fields").mapNotNull { f ->
                    val lat = dbl(f, "lat"); val lng = dbl(f, "lng"); val icao = str(f, "icao")
                    if (lat == null || lng == null || icao.isEmpty()) null else Fld(icao, str(f, "name"), lat, lng)
                },
                areas = objs(o, "areas").mapNotNull { a ->
                    val r = a.optJSONArray("ring") ?: return@mapNotNull null
                    val ring = (0 until r.length()).mapNotNull { i -> r.optJSONArray(i)?.let { it.optDouble(0) to it.optDouble(1) } }
                        .filter { it.first.isFinite() && it.second.isFinite() }
                    if (ring.size < 3) null else Area(str(a, "name"), str(a, "kind"), dbl(a, "lo"), dbl(a, "hi"), a.optBoolean("h24", false), ring)
                },
                tune = Tune(ti("wpAheadSec", 60), ti("altDevFt", 200), ti("altDevSec", 15), ti("fuelMin", 30),
                    ti("lookSec", 120), ti("takeoffKt", 40), ti("landingKt", 30), ti("landingSec", 30), td("logFieldNm", 3.0)),
                log = objs(o, "log").mapNotNull { e ->
                    val off = dbl(e, "offAt")?.toLong(); val on = dbl(e, "onAt")?.toLong()
                    if (off == null || on == null) null else NavState.LogEntry(off, on, str(e, "from"), str(e, "to"))
                },
            )
        }

        private fun obj(o: JSONObject, k: String): JSONObject? = if (!o.has(k) || o.isNull(k)) null else o.optJSONObject(k)
        private fun objs(o: JSONObject, k: String): List<JSONObject> {
            val a: JSONArray = o.optJSONArray(k) ?: return emptyList()
            return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
        }
        private fun str(o: JSONObject, k: String): String = if (!o.has(k) || o.isNull(k)) "" else o.optString(k, "")
        private fun dbl(o: JSONObject, k: String): Double? = if (!o.has(k) || o.isNull(k)) null else o.optDouble(k).takeIf { it.isFinite() }
    }
}

// The phone's navigation, on the watch: which leg (gps.js cone tracking), the card's figures
// (wear.js navMessage), and the extra pages and alerts (watch-extras.js) -- the same formulas, so
// the watch shows what the phone would. Used only while the phone sends no position; the phone's
// own picture always wins.
object WatchNav {
    const val EARTH_NM = 3440.065
    const val MIN_ETE_KT = 20
    const val CONE_DEG = 45.0
    const val UNKNOWN_MS = 15_000L          // outside every leg's cone this long: off route
    const val FLIGHT_MAX_MS = 12 * 3_600_000L

    data class Geo(val dist: Double, val brg: Double)

    // core.js geo: great-circle distance (NM) and initial bearing (true).
    fun geo(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Geo {
        fun rad(d: Double) = d * PI / 180
        val p1 = rad(aLat); val p2 = rad(bLat)
        val dp = rad(bLat - aLat); val dl = rad(bLng - aLng)
        val h = sin(dp / 2) * sin(dp / 2) + cos(p1) * cos(p2) * sin(dl / 2) * sin(dl / 2)
        val dist = 2 * EARTH_NM * asin(min(1.0, sqrt(h)))
        val y = sin(dl) * cos(p2)
        val x = cos(p1) * sin(p2) - sin(p1) * cos(p2) * cos(dl)
        return Geo(dist, (atan2(y, x) * 180 / PI + 360) % 360)
    }
    private fun geo(a: RouteState.Point, b: RouteState.Point) = geo(a.lat, a.lng, b.lat, b.lng)
    private fun geo(a: RouteState.Point, lat: Double, lng: Double) = geo(a.lat, a.lng, lat, lng)

    fun angleDiff(a: Double, b: Double) = ((a - b + 540) % 360) - 180

    // gps.js _gpsLegConeContains: inside the diamond of +/-45 deg cones from both ends.
    fun coneContains(a: RouteState.Point, b: RouteState.Point, lat: Double, lng: Double): Boolean {
        val ab = geo(a, b)
        if (!ab.dist.isFinite() || ab.dist <= 0) return false
        val ap = geo(a, lat, lng); val bp = geo(b, lat, lng)
        if (ap.dist <= 0 || bp.dist <= 0) return true
        return abs(angleDiff(ap.brg, ab.brg)) <= CONE_DEG && abs(angleDiff(bp.brg, geo(b, a).brg)) <= CONE_DEG
    }

    // gps.js _gpsTrackProjection's cross-track distance (NM, signed: + right of the leg).
    fun crossNm(a: RouteState.Point, b: RouteState.Point, lat: Double, lng: Double): Double {
        val ab = geo(a, b); val ap = geo(a, lat, lng)
        if (ap.dist <= 0) return 0.0
        return asin(sin(ap.dist / EARTH_NM) * sin((ap.brg - ab.brg) * PI / 180)) * EARTH_NM
    }

    // gps.js gpsLegByCone: keep the current leg while its cone holds us, else the containing leg
    // nearest its track; -1 outside every cone.
    fun legByCone(pts: List<RouteState.Point>, lat: Double, lng: Double, cur: Int): Int {
        val n = pts.size - 1
        if (n <= 0) return -1
        if (cur in 0 until n && coneContains(pts[cur], pts[cur + 1], lat, lng)) return cur
        var best = -1; var bestCross = Double.POSITIVE_INFINITY
        for (i in 0 until n) {
            if (!coneContains(pts[i], pts[i + 1], lat, lng)) continue
            val c = abs(crossNm(pts[i], pts[i + 1], lat, lng))
            if (c < bestCross) { bestCross = c; best = i }
        }
        return best
    }

    // gps.js gpsSnapLegAlertsToPosition: the first fix on a route -- the containing leg, else the
    // leg with the nearest end.
    fun snapLeg(pts: List<RouteState.Point>, lat: Double, lng: Double): Int {
        val c = legByCone(pts, lat, lng, -1)
        if (c >= 0) return c
        var nearest = 0; var d = Double.POSITIVE_INFINITY
        for (i in 0 until pts.size - 1) {
            val m = min(geo(pts[i], lat, lng).dist, geo(pts[i + 1], lat, lng).dist)
            if (m < d) { d = m; nearest = i }
        }
        return nearest
    }

    fun mag(trueDeg: Double, magVar: Double): Int = ((Math.round(trueDeg + magVar).toInt() % 360) + 360) % 360
    private fun r1(x: Double) = Math.round(x * 10) / 10.0
    private fun r2(x: Double) = Math.round(x * 100) / 100.0
    private fun ete(distNm: Double, gs: Int?): Int? =
        if (gs != null && gs >= MIN_ETE_KT && distNm.isFinite()) (distNm / gs * 3600).roundToInt() else null

    // Point in polygon on lat/lng (ray casting) -- at these sizes the same answer as the phone's
    // projected test.
    fun inside(ring: List<Pair<Double, Double>>, lat: Double, lng: Double): Boolean {
        var c = false
        var j = ring.size - 1
        for (i in ring.indices) {
            val (yi, xi) = ring[i]; val (yj, xj) = ring[j]
            if ((yi > lat) != (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c
            j = i
        }
        return c
    }

    // What the watch remembers between fixes: the leg, when it began, how long outside every cone,
    // this flight, and the alert tracker (one buzz per waypoint / excursion / area).
    class Tracker {
        var routeKey = ""
        var leg = -1
        var legStartAt: Long? = null
        var outsideSince: Long? = null
        var offRoute = false
        // The flight (watch-watched): takeoff, landing, and the ones landed here.
        var offAt: Long? = null
        var onAt: Long? = null
        var from = ""
        var slowSince: Long? = null
        val landed = ArrayList<NavState.LogEntry>()
        // Alerts. Each id is the time it was raised (unique, and never one the phone used last).
        var last: NavState.Alert? = null
        var soonFor: Int? = null
        var nextIdx: Int? = null
        var altSince: Long? = null
        var altOut = false
        var area = ""
        var fuelK: Long? = null
        var wasOffRoute = false

        val airborne get() = offAt != null && onAt == null

        fun flightJson(): String = JSONObject().put("offAt", offAt ?: JSONObject.NULL).put("onAt", onAt ?: JSONObject.NULL)
            .put("from", from).put("log", JSONArray(landed.map {
                JSONObject().put("offAt", it.offAt).put("onAt", it.onAt).put("from", it.from).put("to", it.to) })).toString()

        fun restoreFlight(json: String?) {
            if (json.isNullOrEmpty()) return
            try {
                val o = JSONObject(json)
                offAt = if (o.isNull("offAt")) null else o.optLong("offAt")
                onAt = if (o.isNull("onAt")) null else o.optLong("onAt")
                from = o.optString("from", "")
                val a = o.optJSONArray("log") ?: JSONArray()
                landed.clear()
                for (i in 0 until a.length()) a.optJSONObject(i)?.let {
                    landed.add(NavState.LogEntry(it.optLong("offAt"), it.optLong("onAt"), it.optString("from"), it.optString("to")))
                }
                // A flight that was "airborne" when the app stopped is no flight to carry on with
                // if it is long over; and the fuel count picks up rather than firing at once.
                fuelK = null
            } catch (e: Exception) { /* start afresh */ }
        }

        fun raise(now: Long, a: NavState.Alert) { last = a.copy(id = now, at = now) }
    }

    // One fix: the picture the phone would send for it.
    fun step(route: RouteState, nav: RouteNav, fix: OwnFix, now: Long, tr: Tracker): NavState {
        val pts = route.points
        val lat = fix.lat; val lng = fix.lng
        val key = pts.joinToString(";") { "${it.lat},${it.lng}" }
        if (key != tr.routeKey) {
            tr.routeKey = key; tr.leg = -1; tr.outsideSince = null; tr.offRoute = false
            tr.soonFor = null; tr.nextIdx = null
        }
        val count = (pts.size - 1).coerceAtLeast(0)
        val trkMag = fix.trkTrue?.let { mag(it.toDouble(), nav.magVar) }

        // Which leg: snapped on the first fix, then by cone with hysteresis; off route after a
        // while outside every cone.
        var i = -1
        if (count >= 1) {
            if (tr.leg < 0) { tr.leg = snapLeg(pts, lat, lng); tr.legStartAt = now }
            val c = legByCone(pts, lat, lng, tr.leg)
            if (c >= 0) {
                if (c != tr.leg) { tr.leg = c; tr.legStartAt = now }
                tr.outsideSince = null; tr.offRoute = false
            } else {
                if (tr.outsideSince == null) tr.outsideSince = now
                if (now - tr.outsideSince!! >= UNKNOWN_MS) tr.offRoute = true
            }
            i = if (tr.offRoute) -1 else tr.leg
        }

        var next: NavState.Target? = null
        var dest: NavState.Target? = null
        var cdi: NavState.Cdi? = null
        var freq: NavState.Freq? = null
        var altPlan: Int? = null
        if (i >= 0 && i + 1 < pts.size) {
            val n = pts[i + 1]
            val g = geo(lat, lng, n.lat, n.lng)
            val e = ete(g.dist, fix.gs)
            next = NavState.Target(n.name, r1(g.dist), mag(g.brg, nav.magVar), e, idx = i + 1,
                etaUtc = e?.let { fix.at + it * 1000L }, brgTrue = g.brg.roundToInt())
            var total = g.dist
            for (k in i + 1 until pts.size - 1) total += geo(pts[k], pts[k + 1]).dist
            val de = ete(total, fix.gs)
            dest = NavState.Target(pts.last().name, r1(total), null, de, etaUtc = de?.let { fix.at + it * 1000L })
            altPlan = nav.legs.getOrNull(i)?.alt
            // The needle: flat over one leg, as the phone's.
            val leg = geo(pts[i], n); val to = geo(pts[i], lat, lng)
            cdi = NavState.Cdi(mag(leg.brg, nav.magVar), leg.brg.roundToInt(), r2(to.dist * sin((to.brg - leg.brg) * PI / 180)))
            val now0 = nav.legs.getOrNull(i)?.freq ?: ""
            var nx = ""; var at = ""
            for (j in i + 1 until nav.legs.size) {
                val f = nav.legs[j].freq
                if (f.isNotEmpty() && f != now0) { nx = f; at = pts[j].name; break }
            }
            if (now0.isNotEmpty() || nx.isNotEmpty()) freq = NavState.Freq(now0, nx, at)
        }

        // Nearest fields, from the ones the phone sent along the route.
        val nearest = nav.fields.map { it to geo(lat, lng, it.lat, it.lng) }.sortedBy { it.second.dist }.take(3).map { (f, g) ->
            NavState.Field(f.icao, f.name, mag(g.brg, nav.magVar), r1(g.dist),
                if (fix.gs != null && fix.gs >= MIN_ETE_KT) (g.dist / fix.gs * 3600).roundToInt() else null)
        }

        trackFlight(nav, fix, lat, lng, now, tr)
        val flight = tr.offAt?.let { NavState.Flight(it, tr.onAt) }
        val log = (tr.landed + nav.log).sortedByDescending { it.offAt }
            .fold(ArrayList<NavState.LogEntry>()) { acc, e -> if (acc.none { abs(it.offAt - e.offAt) < 120_000 }) acc.add(e); acc }.take(5)
        val every = nav.tune.fuelMin
        val fuel = if (tr.airborne && every > 0) {
            val off = tr.offAt!!
            NavState.Fuel(every, off + (floor((now - off) / (every * 60_000.0)).toLong() + 1) * every * 60_000L)
        } else null
        val airspace = airspaceAhead(nav, lat, lng, fix.trkTrue, fix.gs, fix.alt)
        val wx = nav.wx?.copy(ageMin = nav.wxAt?.let { ((now - it) / 60_000).toInt().coerceAtLeast(0) })

        val msg = NavState(
            fix = true, t = fix.at, lat = lat, lng = lng, trkTrue = fix.trkTrue, trkMag = trkMag,
            gs = fix.gs, alt = fix.alt, next = next, dest = dest, count = count, altPlan = altPlan,
            legStartAt = if (i >= 0) tr.legStartAt else null, offRoute = tr.offRoute, magVar = nav.magVar,
            cdi = cdi, freq = freq, destFreq = nav.destFreq, wx = wx, nearest = nearest, flight = flight, log = log,
            fuel = fuel, airspace = airspace,
        )
        checkAlerts(msg, nav.tune, now, tr)
        return msg.copy(alert = tr.last)
    }

    // One fix with no route: speed, altitude, track, and the flight times. Only in the air; on the
    // ground there is nothing to navigate, and the phone's picture (or its absence) is what shows.
    // nav: what the phone last sent, for its thresholds and areas. magVar null: the track stays true.
    fun free(nav: RouteNav?, magVar: Double?, fix: OwnFix, now: Long, tr: Tracker): NavState? {
        val m = step(RouteState(emptyList()), (nav ?: RouteNav()).copy(magVar = magVar ?: 0.0, legs = emptyList()), fix, now, tr)
        if (!tr.airborne) return null
        return if (magVar != null) m else m.copy(trkMag = null, magVar = null)
    }

    private fun fieldAt(nav: RouteNav, lat: Double, lng: Double): String =
        nav.fields.map { it to geo(lat, lng, it.lat, it.lng).dist }.minByOrNull { it.second }
            ?.takeIf { it.second <= nav.tune.logFieldNm }?.first?.icao ?: ""

    // watch-extras.js trackFlight: takeoff above takeoffKt; landed after landingSec below landingKt,
    // timed from when it slowed. A flight left open over 12 h is dropped.
    private fun trackFlight(nav: RouteNav, fix: OwnFix, lat: Double, lng: Double, now: Long, tr: Tracker) {
        val t = nav.tune
        if (tr.airborne && now - tr.offAt!! > FLIGHT_MAX_MS) { tr.offAt = null; tr.onAt = null }
        val gs = fix.gs ?: return
        if (!tr.airborne) {
            if (gs >= t.takeoffKt) { tr.offAt = now; tr.onAt = null; tr.from = fieldAt(nav, lat, lng); tr.slowSince = null }
            return
        }
        if (gs < t.landingKt) {
            if (tr.slowSince == null) tr.slowSince = now
            if (now - tr.slowSince!! >= t.landingSec * 1000L) {
                tr.onAt = tr.slowSince
                tr.landed.add(0, NavState.LogEntry(tr.offAt!!, tr.onAt!!, tr.from, fieldAt(nav, lat, lng)))
                while (tr.landed.size > 20) tr.landed.removeAt(tr.landed.size - 1)
                tr.slowSince = null
            }
        } else tr.slowSince = null
    }

    // watch-extras.js airspaceAhead: inside one now, or ahead on the track in 10 s steps.
    fun airspaceAhead(nav: RouteNav, lat: Double, lng: Double, trkTrue: Int?, gs: Int?, alt: Int?): NavState.Airspace? {
        val cands = nav.areas.filter { a ->
            alt == null || (alt >= (a.lo ?: 0.0) && alt <= (a.hi ?: Double.POSITIVE_INFINITY))
        }
        cands.firstOrNull { inside(it.ring, lat, lng) }?.let { return NavState.Airspace(it.name, it.kind, 0, it.h24) }
        if (trkTrue == null || gs == null || gs < MIN_ETE_KT) return null
        val t = trkTrue * PI / 180
        var s = 10
        while (s <= nav.tune.lookSec) {
            val d = gs * s / 3600.0 / 60.0
            val pLat = lat + d * cos(t); val pLng = lng + d * sin(t) / cos(lat * PI / 180)
            cands.firstOrNull { inside(it.ring, pLat, pLng) }?.let { return NavState.Airspace(it.name, it.kind, s, it.h24) }
            s += 10
        }
        return null
    }

    // watch-extras.js checkAlerts, the same rules.
    private fun checkAlerts(m: NavState, t: RouteNav.Tune, now: Long, tr: Tracker) {
        if (m.offRoute && !tr.wasOffRoute) tr.raise(now, NavState.Alert(0, now, "offRoute"))
        tr.wasOffRoute = m.offRoute
        m.next?.idx?.let { idx ->
            if (tr.nextIdx != null && idx > tr.nextIdx!!) tr.raise(now, NavState.Alert(0, now, "wpNext", name = m.next.name))
            tr.nextIdx = idx
            val e = m.next.eteSec
            if (t.wpAheadSec > 0 && e != null && e <= t.wpAheadSec && tr.soonFor != idx) {
                tr.soonFor = idx
                tr.raise(now, NavState.Alert(0, now, "wpSoon", name = m.next.name, sec = e))
            }
        }
        if (tr.airborne && t.altDevFt > 0 && m.alt != null && m.altPlan != null) {
            val dev = m.alt - m.altPlan
            if (abs(dev) > t.altDevFt) {
                if (tr.altSince == null) tr.altSince = now
                if (!tr.altOut && now - tr.altSince!! >= t.altDevSec * 1000L) {
                    tr.altOut = true
                    tr.raise(now, NavState.Alert(0, now, "altDev", ft = (dev / 10.0).roundToInt() * 10))
                }
            } else { tr.altSince = null; tr.altOut = false }
        } else { tr.altSince = null; tr.altOut = false }
        val ar = m.airspace
        if (ar != null && ar.name != tr.area) tr.raise(now, NavState.Alert(0, now, "airspace", name = ar.name, sec = ar.inSec))
        tr.area = ar?.name ?: ""
        if (tr.airborne && t.fuelMin > 0) {
            val k = (now - tr.offAt!!) / (t.fuelMin * 60_000L)
            if (tr.fuelK != null && k > tr.fuelK!!) tr.raise(now, NavState.Alert(0, now, "fuel", min = (k * t.fuelMin).toInt()))
            tr.fuelK = k
        } else tr.fuelK = if (tr.airborne) null else 0L
    }
}
