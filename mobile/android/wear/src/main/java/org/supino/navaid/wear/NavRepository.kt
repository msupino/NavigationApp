package org.supino.navaid.wear

import android.content.Context
import android.util.Log
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.tasks.await

// What the watch currently knows from the phone. receivedAt: when the latest nav message was sent
// (NavState.receivedAt), judged against the watch's clock for staleness.
data class Snapshot(
    val nav: NavState? = null,
    val receivedAt: Long = 0L,
    val route: RouteState? = null,
)

// Listens on the Wear Data Layer for the phone's /navaid/nav and /navaid/route items
// (WearBridgePlugin.java). Attached only while the app is on screen.
class NavRepository(context: Context) : DataClient.OnDataChangedListener {
    private val dataClient = Wearable.getDataClient(context.applicationContext)
    private val _state = MutableStateFlow(Snapshot())
    val state: StateFlow<Snapshot> = _state
    // True once the items already on the Data Layer were read (or there were none): the opening
    // screen (ui/Opening.kt) waits for it.
    private val _loaded = MutableStateFlow(false)
    val loaded: StateFlow<Boolean> = _loaded

    fun start() {
        dataClient.addListener(this)
    }

    fun stop() {
        dataClient.removeListener(this)
    }

    // The items already on the Data Layer: opened mid-flight, the watch shows the picture at once
    // instead of waiting for the next fix.
    suspend fun loadCurrent() {
        try {
            val items = dataClient.dataItems.await()
            try {
                items.forEach { apply(it) }
            } finally {
                items.release()
            }
        } catch (e: Exception) {
            Log.d(TAG, "no data items yet: ${e.message}")
        } finally {
            _loaded.value = true
        }
    }

    override fun onDataChanged(events: DataEventBuffer) {
        events.forEach { ev ->
            if (ev.type == DataEvent.TYPE_CHANGED) apply(ev.dataItem)
            else if (ev.type == DataEvent.TYPE_DELETED) _state.value = Snapshot()
        }
    }

    private fun apply(item: DataItem) {
        val path = item.uri.path ?: return
        val map = DataMapItem.fromDataItem(item).dataMap
        val json = map.getString("json") ?: return
        when (path) {
            PATH_NAV -> NavState.parse(json)?.let { n ->
                // From the phone's send time: an item left from the last flight, read on opening,
                // is stale at once instead of showing as live.
                val sentAt = if (map.containsKey("at")) map.getLong("at") else null
                _state.update { it.copy(nav = n, receivedAt = NavState.receivedAt(sentAt, System.currentTimeMillis())) }
            }
            PATH_ROUTE -> RouteState.parse(json)?.let { r -> _state.update { it.copy(route = r) } }
        }
    }

    companion object {
        // Same paths as WearBridgePlugin.java on the phone.
        const val PATH_NAV = "/navaid/nav"
        const val PATH_ROUTE = "/navaid/route"
        const val PATH_HOME = "/navaid/home"
        private const val TAG = "NavAidWear"
    }
}
