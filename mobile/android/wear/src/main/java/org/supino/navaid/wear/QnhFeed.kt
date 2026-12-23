package org.supino.navaid.wear

import org.json.JSONObject
import kotlin.math.cos
import kotlin.math.hypot

// The watch's own QNH: the nearest station with a current METAR in the weather file the phone
// app reads too (wx-data/wx.json, refreshed by a GitHub Action), to where the watch last was.
// The phone's rules (docs/app/watch-extras.js qnhNear): a report older than 75 minutes, or
// outside 900..1100 hPa, is a gap, not a setting. Pure, for tests; QnhStore fetches.
object QnhFeed {
    const val URL = "https://raw.githubusercontent.com/msupino/NavigationApp/wx-data/wx.json"
    const val STALE_MS = 75 * 60_000L          // the phone's wxStaleAfterMin
    const val FIX_MAX_AGE_MS = 6 * 3_600_000L   // an older fix says little about where the watch is
    private const val HPA_PER_INHG = 33.8639

    private class Station(val icao: String, val pos: Qnh.Pos, val hPa: Double?, val at: Long?)

    private fun stations(json: String?): List<Station> = try {
        val all = JSONObject(json ?: "").getJSONObject("stations")
        all.keys().asSequence().mapNotNull { icao ->
            val m = all.optJSONObject(icao)?.optJSONObject("metar") ?: return@mapNotNull null
            if (!m.has("lat") || !m.has("lon")) return@mapNotNull null
            val hPa = if (m.isNull("altim")) null else m.optDouble("altim").takeIf { !it.isNaN() }
            val obs = if (m.isNull("obsTime")) null else m.optLong("obsTime", 0).takeIf { it > 0 }?.times(1000)
            Station(icao.uppercase(), Qnh.Pos(m.getDouble("lat"), m.getDouble("lon")), hPa, obs)
        }.toList()
    } catch (e: Exception) { emptyList() }

    // Good enough to rank stations a few dozen miles apart.
    private fun dist(a: Qnh.Pos, b: Qnh.Pos) =
        hypot(a.lat - b.lat, (a.lng - b.lng) * cos(Math.toRadians((a.lat + b.lat) / 2)))

    fun nearest(json: String?, pos: Qnh.Pos, now: Long): Qnh.Value? =
        stations(json)
            .filter { s -> s.hPa != null && s.hPa in 900.0..1100.0 && s.at != null && now - s.at <= STALE_MS }
            .minByOrNull { dist(it.pos, pos) }
            ?.let { Qnh.Value(it.icao, String.format(java.util.Locale.US, "%.2f", it.hPa!! / HPA_PER_INHG), it.at!!) }

    fun stationPos(json: String?, icao: String?): Qnh.Pos? {
        val k = icao?.trim()?.uppercase().orEmpty()
        if (k.isEmpty()) return null
        return stations(json).firstOrNull { it.icao == k }?.pos
    }

    // Where the watch is, best guess first: its last fix (its own GPS, or the phone's position in
    // flight) while recent; else the station the phone last took its QNH from; else the home base.
    fun position(json: String?, fix: Qnh.Fix?, phoneIcao: String?, homeIcao: String?, now: Long): Qnh.Pos? {
        if (fix != null && now - fix.at <= FIX_MAX_AGE_MS) return Qnh.Pos(fix.lat, fix.lng)
        return stationPos(json, phoneIcao) ?: stationPos(json, homeIcao)
    }
}
