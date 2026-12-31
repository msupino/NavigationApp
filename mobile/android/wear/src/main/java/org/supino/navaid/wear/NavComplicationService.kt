package org.supino.navaid.wear

import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.NoDataComplicationData
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService

// For any watch face, the same as the Apple Watch complication (NavAidWatchWidgets). Short: the
// ETE, titled with the waypoint. Long: waypoint · ETE · ETA, titled with the distance. With no flight, the home base (HomeGlance): short "OPEN"/"CLSD" titled with its ICAO, long
// the ICAO and open-until / opens-at. Empty when nothing is known. Tap: the app. Every one carries
// NavAid's mark in one colour (ic_navaid_mono), which the watch face tints, as on the Apple Watch.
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
                .setMonochromaticImage(mark())
                .setTapAction(tap())
                .build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(desc, desc)
                .setMonochromaticImage(mark())
                .setTapAction(tap())
                .build()
            else -> null
        }
    }

    private fun text(s: String) = PlainComplicationText.Builder(s).build()

    private fun mark() = MonochromaticImage.Builder(Icon.createWithResource(this, R.drawable.ic_navaid_mono)).build()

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
                .setMonochromaticImage(mark())
                .setTapAction(tap)
                .build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(
                text(complicationLong(g, getString(R.string.off_route))), desc)
                .apply { complicationDist(g)?.let { setTitle(text(it)) } }
                .setMonochromaticImage(mark())
                .setTapAction(tap)
                .build()
            else -> null
        }
    }
}
