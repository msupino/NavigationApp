package org.supino.navaid.wear

import android.annotation.SuppressLint
import android.content.Context
import android.os.Looper
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlin.math.roundToInt

// The watch's own GPS, for the map while the phone sends no position. Runs only while asked
// (the app on screen, the phone silent, the permission given): it costs the watch's battery.
class OwnLocation(context: Context) {
    private val appContext = context.applicationContext
    private val client = LocationServices.getFusedLocationProviderClient(context)
    private val _fix = MutableStateFlow<OwnFix?>(null)
    val fix: StateFlow<OwnFix?> = _fix
    private var running = false

    private val callback = object : LocationCallback() {
        override fun onLocationResult(r: LocationResult) {
            val l = r.lastLocation ?: return
            _fix.value = OwnFix(
                lat = l.latitude, lng = l.longitude,
                trkTrue = if (l.hasBearing() && l.hasSpeed() && l.speed > 1.5f) l.bearing.roundToInt().mod(360) else null,
                gs = if (l.hasSpeed()) (l.speed * 1.943844f).roundToInt() else null,
                alt = if (l.hasAltitude()) (l.altitude * 3.28084).roundToInt() else null,
                at = System.currentTimeMillis(),
            )
            QnhStore.saveFix(appContext, l.latitude, l.longitude, System.currentTimeMillis())
        }
    }

    @SuppressLint("MissingPermission")   // started only once the permission is granted
    fun start() {
        if (running) return
        running = true
        try {
            client.requestLocationUpdates(
                LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000L).build(),
                callback, Looper.getMainLooper(),
            )
        } catch (e: Exception) {
            running = false
        }
    }

    fun stop() {
        if (!running) return
        running = false
        client.removeLocationUpdates(callback)
    }
}
