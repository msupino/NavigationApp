package org.supino.navaid.wear

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import com.google.android.gms.location.LocationServices
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// The watch's own QNH, kept between fetches, and where the watch last was. Refreshed by the QNH
// complication (every 15 minutes while it is on a face, UPDATE_PERIOD_SECONDS) over the watch's
// own connection -- Wi-Fi, LTE or the phone's Bluetooth -- with the NavAid phone app closed.
object QnhStore {
    private const val PREFS = "navaid-wear-qnh"
    private const val OWN = "own"
    private const val FETCHED = "fetchedAt"
    private const val LAT = "fixLat"
    private const val LNG = "fixLng"
    private const val FIX_AT = "fixAt"
    // Not more often than this: the file itself is refreshed about every 10 minutes.
    private const val MIN_FETCH_MS = 10 * 60_000L

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun own(ctx: Context): String? = prefs(ctx).getString(OWN, null)

    fun fix(ctx: Context): Qnh.Fix? {
        val p = prefs(ctx)
        if (!p.contains(FIX_AT)) return null
        return Qnh.Fix(p.getFloat(LAT, 0f).toDouble(), p.getFloat(LNG, 0f).toDouble(), p.getLong(FIX_AT, 0))
    }

    // From the watch's GPS or the phone's position; written at most once a minute.
    fun saveFix(ctx: Context, lat: Double, lng: Double, at: Long) {
        val p = prefs(ctx)
        if (at - p.getLong(FIX_AT, 0) < 60_000) return
        p.edit().putFloat(LAT, lat.toFloat()).putFloat(LNG, lng.toFloat()).putLong(FIX_AT, at).apply()
    }

    // The last position Android knows, when the pilot has let NavAid use the watch's location.
    @SuppressLint("MissingPermission")   // checked just above the call
    private suspend fun lastLocation(ctx: Context) {
        val granted = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            .any { ctx.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
        if (!granted) return
        try {
            val l = withTimeoutOrNull(3_000) { LocationServices.getFusedLocationProviderClient(ctx).lastLocation.await() } ?: return
            saveFix(ctx, l.latitude, l.longitude, l.time)
        } catch (e: Exception) { /* no location now */ }
    }

    private fun download(): String? = try {
        val c = URL(QnhFeed.URL + "?_=" + System.currentTimeMillis()).openConnection() as HttpURLConnection
        c.connectTimeout = 8_000
        c.readTimeout = 8_000
        c.useCaches = false
        try { if (c.responseCode == 200) c.inputStream.bufferedReader().use { it.readText() } else null } finally { c.disconnect() }
    } catch (e: Exception) { null }

    // Fetch the weather file and keep the nearest setting. False when skipped or nothing came.
    suspend fun refresh(ctx: Context, now: Long = System.currentTimeMillis()): Boolean {
        val p = prefs(ctx)
        if (now - p.getLong(FETCHED, 0) < MIN_FETCH_MS) return false
        lastLocation(ctx)
        val json = withContext(Dispatchers.IO) { download() } ?: return false
        p.edit().putLong(FETCHED, now).apply()
        val snap = HomeStore.raw(ctx)
        val phoneIcao = try { JSONObject(snap ?: "").optJSONObject("qnh")?.optString("icao") } catch (e: Exception) { null }
        val pos = QnhFeed.position(json, fix(ctx), phoneIcao, HomeGlance.parse(snap)?.icao, now) ?: return false
        val v = QnhFeed.nearest(json, pos, now) ?: return false
        p.edit().putString(OWN, Qnh.toOwn(v)).apply()
        return true
    }
}
