package org.supino.navaid.wear

import android.content.ComponentName
import android.content.Context
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.WearableListenerService

// Woken by every picture the phone puts on the Data Layer, with the app closed too: keeps it for
// the tile and the complication, and asks both to redraw.
class NavListenerService : WearableListenerService() {
    override fun onDataChanged(events: DataEventBuffer) {
        for (e in events) {
            when (e.dataItem.uri.path) {
                // The home-base summary, shown when there is no flight.
                NavRepository.PATH_HOME -> HomeStore.save(this, if (e.type == DataEvent.TYPE_DELETED) "" else
                    DataMapItem.fromDataItem(e.dataItem).dataMap.getString("json") ?: "")
                else -> {}
            }
            if (e.dataItem.uri.path != NavRepository.PATH_NAV) continue
            if (e.type == DataEvent.TYPE_DELETED) { NavStore.clear(this); continue }
            val map = DataMapItem.fromDataItem(e.dataItem).dataMap
            val json = map.getString("json") ?: continue
            val sentAt = if (map.containsKey("at")) map.getLong("at") else null
            NavStore.save(this, json, NavState.receivedAt(sentAt, System.currentTimeMillis()))
            // Where the watch is, for its own QNH (QnhStore) once the phone goes quiet.
            NavState.parse(json)?.let { n -> if (n.fix && n.lat != null && n.lng != null) QnhStore.saveFix(this, n.lat, n.lng, System.currentTimeMillis()) }
            // A new alert buzzes the wrist, app open or not.
            Alerts.maybeBuzz(this, NavState.parse(json))
        }
        refreshSurfaces(this)
    }

    companion object {
        fun refreshSurfaces(ctx: Context) {
            try { TileService.getUpdater(ctx).requestUpdate(NavTileService::class.java) } catch (e: Exception) { /* no tile added */ }
            try {
                ComplicationDataSourceUpdateRequester
                    .create(ctx, ComponentName(ctx, NavComplicationService::class.java))
                    .requestUpdateAll()
            } catch (e: Exception) { /* not on a face */ }
            try {
                ComplicationDataSourceUpdateRequester
                    .create(ctx, ComponentName(ctx, QnhComplicationService::class.java))
                    .requestUpdateAll()
            } catch (e: Exception) { /* not on a face */ }
        }
    }
}
