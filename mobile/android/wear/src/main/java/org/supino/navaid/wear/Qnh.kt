package org.supino.navaid.wear

import android.content.Context
import org.json.JSONObject

// QNH on the watch face: the nearest current METAR's setting with its ICAO, in the
// unit of the phone's Settings. Two sources, the newer report wins: the phone's
// (docs/app/home-widget.js qnhPart, in the
// home snapshot on /navaid/home) and the watch's own (QnhFeed, fetched by the watch itself so the
// face keeps a setting without the phone). The same as the Apple Watch's (WatchQnh.swift).
object Qnh {
    // `at`: when the METAR was issued (ms), 0 when unknown.
    data class Value(val icao: String, val inHg: String, val at: Long = 0)
    data class Pos(val lat: Double, val lng: Double)
    data class Fix(val lat: Double, val lng: Double, val at: Long)

    // Past this the watch shows nothing rather than an old pressure.
    const val MAX_AGE_MS = 90 * 60_000L

    fun parse(json: String?, now: Long): Value? = try {
        val q = JSONObject(json ?: "").optJSONObject("qnh")
        val icao = q?.optString("icao", "").orEmpty()
        val inHg = q?.optString("inHg", "").orEmpty()
        val at = q?.optLong("at", 0) ?: 0
        if (q == null || icao.isEmpty() || inHg.isEmpty() || now - at > MAX_AGE_MS) null else Value(icao, inHg, at)
    } catch (e: Exception) { null }

    // The newer of two reports (either may be missing).
    fun newer(a: Value?, b: Value?): Value? = when {
        a == null -> b
        b == null -> a
        b.at > a.at -> b
        else -> a
    }

    // The watch's own value, as kept between fetches.
    fun toOwn(v: Value): String = JSONObject().put("icao", v.icao).put("inHg", v.inHg).put("at", v.at).toString()
    fun fromOwn(s: String?, now: Long): Value? = try {
        val o = JSONObject(s ?: "")
        val v = Value(o.getString("icao"), o.getString("inHg"), o.getLong("at"))
        if (v.icao.isEmpty() || v.inHg.isEmpty() || now - v.at > MAX_AGE_MS) null else v
    } catch (e: Exception) { null }

    // The phone's Settings -> Pressure unit, sent with its snapshot; inches until it says.
    fun hPa(json: String?): Boolean = try { JSONObject(json ?: "").optString("pressureUnit") == "hPa" } catch (e: Exception) { false }

    // The setting in that unit: "29.92" or "1013". Two decimals of inches give back the METAR's
    // whole hPa exactly (0.005 inHg is 0.17 hPa).
    fun short(v: Value, hPa: Boolean = false) =
        if (hPa) v.inHg.toDoubleOrNull()?.let { Math.round(it * QnhFeed.HPA_PER_INHG).toString() } ?: v.inHg else v.inHg
    fun long(v: Value, hPa: Boolean = false) = "QNH ${short(v, hPa)} ${v.icao}"

    fun read(ctx: Context, now: Long = System.currentTimeMillis()): Value? =
        newer(parse(HomeStore.raw(ctx), now), fromOwn(QnhStore.own(ctx), now))
}
