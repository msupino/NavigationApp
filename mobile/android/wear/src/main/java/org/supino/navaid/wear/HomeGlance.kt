package org.supino.navaid.wear

import android.content.Context
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.roundToInt

// The home base at a glance, for the tile and the complication when there is no flight: the
// phone sends the snapshot it hands its home-screen widget (docs/app/home-widget.js) on
// /navaid/home. The lines are the phone widget's (HomeWidgetText.java), in the app's language
// (the snapshot's `lang`), its own labels. Hebrew lines start with an RLM and isolate every
// Latin or number run (LRI..PDI) so "1800 ft" and "12G22 kt" keep their order.
object HomeGlance {
    data class Home(
        val lang: String, val at: Long, val icao: String, val name: String?,
        val state: String?, val until: String?, val opens: String?,
        val windDir: Int?, val windKt: Int?, val gustKt: Int?, val ceilFt: Int?,
        val below: Boolean, val notams: Int,
        // No current METAR, at the home base or near it.
        val wxOld: Boolean = false,
        // The airfields the wind and the ceiling are from, when not the home base; and whether the
        // wind is the home base's forecast.
        val windFrom: String? = null, val ceilFrom: String? = null, val windForecast: Boolean = false,
        // Closed because a NOTAM closes every runway now.
        val byNotam: Boolean = false,
    )

    enum class Tone { TITLE, OPEN, CLOSED, UNKNOWN, TEXT, WARN, DIM }
    data class Line(val text: String, val tone: Tone)

    private fun num(o: JSONObject?, k: String): Int? =
        if (o != null && o.has(k) && !o.isNull(k)) o.optDouble(k).roundToInt() else null
    private fun str(o: JSONObject, k: String): String? = if (o.has(k) && !o.isNull(k)) o.optString(k) else null

    // The verdict at `now` from the hours the phone worked out ahead (home-widget.js), as the
    // phone's widget reads them (HomeWidgetData.java): the last change before now; past the end of
    // them, not known. The phone's own verdict when it sent none (an older app).
    private fun hoursAt(h: JSONObject, now: Long): Triple<String?, String?, String?> {
        val hours = h.optJSONArray("hours")
        if (hours == null || hours.length() == 0) return Triple(str(h, "state"), str(h, "until"), str(h, "opens"))
        if (now > h.optLong("hoursTo", 0)) return Triple(null, null, null)
        val x = (0 until hours.length()).mapNotNull { hours.optJSONObject(it) }.lastOrNull { it.optLong("t", 0) <= now }
            ?: return Triple(null, null, null)
        return Triple(str(x, "state"), str(x, "until"), str(x, "opens"))
    }

    // A closure in force at `t`: within its dates and its daily hours, when it has them (as
    // HomeWidgetData.java).
    private fun holds(x: JSONObject, t: Long): Boolean {
        if ((!x.isNull("from") && x.optLong("from") > t) || (!x.isNull("to") && x.optLong("to") < t)) return false
        val day = x.optJSONArray("day") ?: return true
        val m = Math.floorMod(Math.floorDiv(t, 60_000L), 1440L)
        return (0 until day.length()).mapNotNull { day.optJSONArray(it) }.any {
            val a = it.optLong(0); val b = it.optLong(1)
            if (a <= b) m >= a && m < b else m >= a || m < b
        }
    }
    // Every runway closed by NOTAM at `t`: the field is closed, whatever its hours (as HomeWidgetData.java).
    private fun allShut(h: JSONObject, t: Long): Boolean {
        val pairs = h.optJSONObject("check")?.optJSONArray("runways") ?: return false
        val all = h.optJSONArray("rwyClosed") ?: return false
        val shut = mutableSetOf<String>()
        for (i in 0 until all.length()) {
            val x = all.optJSONObject(i) ?: continue
            if (!holds(x, t)) continue
            val e = x.optJSONArray("ends") ?: continue
            for (k in 0 until e.length()) shut += e.optString(k)
        }
        val ends = (0 until pairs.length()).flatMap { pairs.optString(it).split("/") }
        return ends.isNotEmpty() && shut.containsAll(ends)
    }
    // When the field next opens by its hours; null when they do not say.
    private fun nextOpen(h: JSONObject, now: Long): Long? {
        val hours = h.optJSONArray("hours") ?: return null
        return (0 until hours.length()).mapNotNull { hours.optJSONObject(it) }
            .firstOrNull { it.optLong("t", 0) > now && str(it, "state") == "open" }?.optLong("t")
    }

    fun parse(json: String?, now: Long = System.currentTimeMillis()): Home? = try {
        val o = JSONObject(json ?: "")
        val h = o.optJSONObject("home")
        if (h == null) null else {
            val maxMin = h.optJSONObject("check")?.optLong("wxMaxAgeMin", 0) ?: 0
            fun current(o: JSONObject?): Boolean {
                val at = o?.optLong("wxAt", 0) ?: 0
                return at > 0 && maxMin > 0 && now < at + maxMin * 60_000
            }
            // The home base's own METAR, else the nearest airfield's, as the phone's widget picks
            // (HomeWidgetData.java); an older phone app sends no times and is shown as it is.
            val own = current(h) || h.optJSONObject("check") == null
            val near = h.optJSONObject("near").takeIf { !own && current(it) }
            val from = if (own) h else near
            // Without a METAR the wind stays the home base's own: its forecast hour nearest to now.
            val fc = if (own) null else h.optJSONArray("fc")?.let { rows ->
                (0 until rows.length()).mapNotNull { rows.optJSONArray(it) }.filter { !it.isNull(2) && abs(it.optLong(0) - now) < 90 * 60_000 }
                    .minByOrNull { abs(it.optLong(0) - now) }
            }
            val w = if (fc != null) JSONObject().put("dir", fc.opt(1)).put("kt", fc.opt(2)).put("gust", fc.opt(3)) else from?.optJSONObject("wind")
            val nearIcao = near?.let { str(it, "icao") }
            var (state, until, opens) = hoursAt(h, now)
            val shut = allShut(h, now)
            if (shut) { if (state != "closed") opens = null; state = "closed"; until = null }
            // No opening is promised that a NOTAM cancels.
            if (opens != null && nextOpen(h, now)?.let { allShut(h, it) } == true) opens = null
            Home(
                lang = if (o.optString("lang") == "he") "he" else "en", at = o.optLong("at", 0),
                icao = h.optString("icao", ""), name = str(h, "name"),
                state = state, until = until, opens = opens, byNotam = shut && opens == null,
                windDir = num(w, "dir"), windKt = num(w, "kt"), gustKt = num(w, "gust"), ceilFt = num(from, "ceilFt"),
                below = own && h.optBoolean("below", false), notams = h.optInt("notams", 0),
                wxOld = from == null && fc == null, windFrom = if (fc == null) nearIcao else null, ceilFrom = nearIcao,
                windForecast = fc != null,
            )
        }
    } catch (e: Exception) { null }

    private fun he(h: Home) = h.lang == "he"
    // Built from code points: a bidi control inside a string literal is lint's BidiSpoofing.
    private val LRI = Char(0x2066).toString()
    private val PDI = Char(0x2069).toString()
    private val RLM = Char(0x200F).toString()
    private fun iso(h: Home, s: String) = if (he(h)) LRI + s + PDI else s
    private fun rtl(h: Home, s: String) = if (he(h)) RLM + s else s

    private fun title(h: Home): String {
        val code = iso(h, h.icao)
        return rtl(h, if (h.name.isNullOrEmpty() || h.name == h.icao) code else "$code · ${h.name}")
    }

    private fun status(h: Home): Pair<String, Tone> {
        val x = he(h)
        return when (h.state) {
            "open" -> rtl(h, if (h.until != null) (if (x) "פתוח עד " else "Open until ") + iso(h, h.until) else if (x) "פתוח" else "Open") to Tone.OPEN
            "closed" -> rtl(h, if (h.opens != null) (if (x) "סגור · נפתח ב-" else "Closed · opens ") + iso(h, h.opens) else if (h.byNotam) (if (x) "סגור לפי נוטאם" else "Closed by NOTAM") else if (x) "סגור" else "Closed") to Tone.CLOSED
            else -> rtl(h, if (x) "שעות הפעילות לא ידועות" else "Hours not known") to Tone.UNKNOWN
        }
    }

    // Wind and ceiling on lines of their own: the phone widget's one line does not fit a round face.
    private fun from(h: Home, icao: String?) = icao?.let { iso(h, it) + ": " } ?: ""
    private fun wind(h: Home): String? {
        val kt = h.windKt ?: return null
        val dir = if (h.windDir == null) "VRB" else String.format(Locale.ROOT, "%03d°", h.windDir)
        val spd = "$kt" + (if (h.gustKt != null) "G${h.gustKt}" else "") + " kt"
        return rtl(h, from(h, h.windFrom) + (if (h.windForecast) (if (he(h)) "תחזית " else "Forecast ") else if (he(h)) "רוח " else "Wind ") + iso(h, "$dir $spd"))
    }
    private fun ceiling(h: Home): String? {
        val c = h.ceilFt ?: return null
        return rtl(h, from(h, h.ceilFrom) + (if (he(h)) "תקרה " else "Ceiling ") + iso(h, "$c ft"))
    }

    private fun notams(h: Home): String? {
        val n = h.notams
        if (n <= 0) return null
        return rtl(h, if (he(h)) (if (n == 1) iso(h, "NOTAM") + " חדש" else "$n הודעות " + iso(h, "NOTAM") + " חדשות")
            else if (n == 1) "1 new NOTAM" else "$n new NOTAMs")
    }

    private fun updated(h: Home, tz: TimeZone): String? {
        if (h.at <= 0) return null
        val c = Calendar.getInstance(tz).apply { timeInMillis = h.at }
        val t = String.format(Locale.ROOT, "%02d:%02d", c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE))
        return rtl(h, (if (he(h)) "עודכן " else "Updated ") + iso(h, t))
    }

    // The tile: title, open or closed, wind, ceiling, below minima (else new NOTAMs), and when
    // the phone made it.
    fun lines(h: Home, tz: TimeZone = TimeZone.getDefault()): List<Line> {
        val out = mutableListOf(Line(title(h), Tone.TITLE))
        val (st, tone) = status(h)
        out += Line(st, tone)
        if (h.wxOld) out += Line(rtl(h, if (he(h)) "אין מזג אוויר עדכני" else "No current weather"), Tone.UNKNOWN)
        wind(h)?.let { out += Line(it, Tone.TEXT) }
        ceiling(h)?.let { out += Line(it, Tone.TEXT) }
        if (h.below) out += Line(rtl(h, if (he(h)) "מתחת למינימום" else "Below minima"), Tone.WARN)
        else notams(h)?.let { out += Line(it, Tone.WARN) }
        updated(h, tz)?.let { out += Line(it, Tone.DIM) }
        return out
    }

    // The complication: a word (short text, under the ICAO title) and one line (long text).
    fun short(h: Home): String = when (h.state) {
        "open" -> if (he(h)) "פתוח" else "OPEN"
        "closed" -> if (he(h)) "סגור" else "CLSD"
        else -> "--"
    }
    fun long(h: Home): String = rtl(h, iso(h, h.icao) + " · " + status(h).first.removePrefix(RLM))
}

// The last home-base snapshot from the phone, for the tile and the complication (drawn by the
// system with the app closed). NavListenerService writes it.
object HomeStore {
    private const val PREFS = "navaid-wear-home"
    private const val KEY = "json"
    fun save(ctx: Context, json: String) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json).apply()
    }
    fun raw(ctx: Context): String? = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
    fun read(ctx: Context): HomeGlance.Home? = HomeGlance.parse(raw(ctx))
}
