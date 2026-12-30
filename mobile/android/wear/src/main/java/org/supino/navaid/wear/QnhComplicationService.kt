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

// QNH for any watch face, and the NavAid face's second slot: short "29.92" (or "1013", by the
// phone's Settings) titled with the ICAO
// of the METAR it comes from; long "QNH 29.92 LLHA". Empty when neither the watch nor the phone has
// a current one.
class QnhComplicationService : SuspendingComplicationDataSourceService() {
    override fun getPreviewData(type: ComplicationType): ComplicationData? = build(type, Qnh.Value("LLHA", "29.92"))

    // Every 15 minutes while on a face: the watch fetches its own setting first, so the face keeps
    // one with the phone away (QnhStore); the newer of that and the phone's is shown.
    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData? {
        QnhStore.refresh(this)
        return build(request.complicationType, Qnh.read(this))
    }

    private fun text(s: String) = PlainComplicationText.Builder(s).build()

    private fun build(type: ComplicationType, q: Qnh.Value?): ComplicationData? {
        if (q == null) return NoDataComplicationData()
        val tap = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val hPa = Qnh.hPa(HomeStore.raw(this))
        val desc = text(Qnh.long(q, hPa))
        return when (type) {
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(text(Qnh.short(q, hPa)), desc)
                .setTitle(text(q.icao))
                .setTapAction(tap)
                .build()
            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(desc, desc).setTapAction(tap).build()
            else -> null
        }
    }
}
