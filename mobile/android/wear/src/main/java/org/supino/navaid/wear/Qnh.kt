package org.supino.navaid.wear

import android.content.Context
import org.json.JSONObject

// QNH on the watch face: the nearest current METAR's setting, in inches of mercury with its
// ICAO, as the phone works it out (docs/app/home-widget.js qnhPart) and sends it in the home
// snapshot on /navaid/home. The same as the Apple Watch complication (HomeWidgetModel.swift).
object Qnh {
    data class Value(val icao: String, val inHg: String)

    // Past this the watch shows nothing rather than an old pressure.
    const val MAX_AGE_MS = 90 * 60_000L

    fun parse(json: String?, now: Long): Value? = try {
        val q = JSONObject(json ?: "").optJSONObject("qnh")
        val icao = q?.optString("icao", "").orEmpty()
        val inHg = q?.optString("inHg", "").orEmpty()
        val at = q?.optLong("at", 0) ?: 0
        if (q == null || icao.isEmpty() || inHg.isEmpty() || now - at > MAX_AGE_MS) null else Value(icao, inHg)
    } catch (e: Exception) { null }

    fun short(v: Value) = v.inHg
    fun long(v: Value) = "QNH ${v.inHg} ${v.icao}"

    fun read(ctx: Context, now: Long = System.currentTimeMillis()): Value? = parse(HomeStore.raw(ctx), now)
}
