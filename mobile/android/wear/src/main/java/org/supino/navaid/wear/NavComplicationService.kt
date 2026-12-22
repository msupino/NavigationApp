package org.supino.navaid.wear

import android.app.PendingIntent
import android.content.Intent
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.NoDataComplicationData
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService

// For any watch face. Short: the ETE, titled with the waypoint. Long: waypoint, distance, ETE and
// ETA. With no flight, the home base (HomeGlance): short "OPEN"/"CLSD" titled with its ICAO, long
// the ICAO and open-until / opens-at. Empty when nothing is known. Tap: the app.
class NavComplicationService : SuspendingComplicationDataSourceService() {
    override fun getPreviewData(type: ComplicationType): ComplicationData? {
        val now = System.currentTimeMillis()
        return build(type, Glance(false, "BAZRA", 5.1, 61, 187, now + 187_000, 98, 2480, null))
    }

    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? {
        val g = NavStore.glance(this)
        if (g == null) HomeStore.read(this)?.let { return home(request.complicationType, it) }
        return build(request.complicationType, g)
    }

    private fun tap() = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun home(type: ComplicationType, h: HomeGlance.Home): ComplicationData? {
        val desc = text(HomeGlance.long(h))
        return when (type) {
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(text(HomeGlance.short(h)), desc)
                .setTitle(text(h.icao))
                .setTapAction(tap())
                .build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(desc, desc)
                .setTapAction(tap())
                .build()
            else -> null
        }
    }

    private fun text(s: String) = PlainComplicationText.Builder(s).build()

    private fun build(type: ComplicationType, g: Glance?): ComplicationData? {
        if (g == null) return NoDataComplicationData()
        val tap = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val name = if (g.offRoute) getString(R.string.off_route) else g.name.orEmpty()
        val ete = Fmt.ete(g.eteSec)
        val desc = text("$name $ete")
        return when (type) {
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(text(if (g.offRoute) "--:--" else ete), desc)
                .setTitle(text(name.take(7)))
                .setTapAction(tap)
                .build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(
                text(if (g.offRoute) name else
                    "${Fmt.name(name)}  ${Fmt.distNm(g.distNm ?: 0.0)} ${getString(R.string.unit_nm)}  $ete  ${Fmt.zulu(g.etaUtc)}"),
                desc)
                .setTapAction(tap)
                .build()
            else -> null
        }
    }
}
