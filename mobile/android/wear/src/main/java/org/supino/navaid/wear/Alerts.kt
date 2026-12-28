package org.supino.navaid.wear

import android.content.Context
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.tasks.await
import org.json.JSONObject

// The alerts the phone raises (docs/app/watch-extras.js): a buzz on the wrist and a line of text.
// The phone decides WHEN (once per waypoint, per excursion, per area); the watch only buzzes once
// per alert id and words it in the watch's language.
object Alerts {
    // Older than this when it arrives (a picture read on opening the app, a delayed delivery):
    // news no more, no buzz.
    const val FRESH_MS = 60_000L
    // How long the banner stays over the pages.
    const val BANNER_MS = 8_000L

    // A new alert (its id differs from the last one buzzed -- the phone's ids restart with the
    // app, so "differs", not "greater"), and still fresh.
    fun shouldBuzz(a: NavState.Alert?, lastId: Long?, now: Long): Boolean =
        a != null && a.id != lastId && now - a.at in 0..FRESH_MS

    fun bannerShown(a: NavState.Alert?, now: Long): Boolean = a != null && now - a.at in 0..BANNER_MS

    // Warnings (airspace, altitude, off route) buzz three times, hard; reminders twice.
    fun urgent(a: NavState.Alert): Boolean = a.kind == "airspace" || a.kind == "altDev" || a.kind == "offRoute"

    // The banner's words. str: the app's strings (getString), so tests can pass their own.
    fun text(a: NavState.Alert, str: (Int, Array<out Any>) -> String): String {
        val name = Fmt.name(a.name ?: "")
        return when (a.kind) {
            "wpSoon" -> str(R.string.alert_wp_soon, arrayOf(name, Fmt.ltr(Fmt.ete(a.sec))))
            "wpNext" -> str(R.string.alert_wp_next, arrayOf(name))
            "altDev" -> {
                val ft = a.ft ?: 0
                str(if (ft >= 0) R.string.alert_alt_high else R.string.alert_alt_low, arrayOf(kotlin.math.abs(ft)))
            }
            "offRoute" -> str(R.string.off_route, arrayOf())
            "airspace" -> if ((a.sec ?: 0) <= 0) str(R.string.alert_airspace_inside, arrayOf(name))
                else str(R.string.alert_airspace_ahead, arrayOf(name, Fmt.ltr(Fmt.ete(a.sec))))
            "fuel" -> str(R.string.alert_fuel, arrayOf(a.min ?: 0))
            else -> ""
        }
    }

    fun vibrate(ctx: Context, a: NavState.Alert) {
        try {
            val v = ctx.getSystemService(Vibrator::class.java) ?: return
            val pattern = if (urgent(a)) longArrayOf(0, 400, 150, 400, 150, 400) else longArrayOf(0, 250, 150, 250)
            v.vibrate(VibrationEffect.createWaveform(pattern, -1))
        } catch (e: Exception) {
            Log.d("NavAidWear", "no vibration: ${e.message}")
        }
    }

    // Buzz for this message's alert if it is new; remembers the id so it buzzes once, whether
    // the app or the background listener sees it first.
    fun maybeBuzz(ctx: Context, nav: NavState?, now: Long = System.currentTimeMillis()) {
        val a = nav?.alert ?: return
        val prefs = ctx.getSharedPreferences("navaid-wear-alerts", Context.MODE_PRIVATE)
        val last = if (prefs.contains("lastId")) prefs.getLong("lastId", 0) else null
        if (!shouldBuzz(a, last, now)) return
        prefs.edit().putLong("lastId", a.id).apply()
        vibrate(ctx, a)
    }
}

// Commands back to the phone (docs/app/wear.js listens): a message on /navaid/cmd to every
// connected phone. false when no phone took it.
object PhoneCommands {
    const val PATH_CMD = "/navaid/cmd"

    // at: the watch's time; the phone drops a command over a minute old (delivered late).
    fun directJson(icao: String, at: Long = System.currentTimeMillis()): String =
        JSONObject().put("cmd", "direct").put("icao", icao).put("at", at).toString()

    suspend fun send(ctx: Context, json: String): Boolean = try {
        val nodes = Wearable.getNodeClient(ctx).connectedNodes.await()
        var sent = false
        for (n in nodes) {
            try {
                Wearable.getMessageClient(ctx).sendMessage(n.id, PATH_CMD, json.toByteArray(Charsets.UTF_8)).await()
                sent = true
            } catch (e: Exception) { /* that node went away */ }
        }
        sent
    } catch (e: Exception) {
        false
    }
}
