package org.supino.navaid.wear

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

// Where the map page gets its chart tiles. `version` moves whenever a tile arrives, so the map
// redraws; `get` never blocks (null = not here yet); `want` asks for the ones in view.
interface TileSource {
    val version: StateFlow<Int>
    fun get(key: TileKey): ImageBitmap?
    fun want(keys: Collection<TileKey>)
}

// The chart on the watch: tiles from the app's mirror (or, for satellite / OpenStreetMap, their
// servers), kept in the app's own storage so a
// flight without reception still has them. The phone's route is fetched ahead along its legs
// (prefetch) the moment it arrives -- on the ground, usually still on Wi-Fi or the phone's link.
class TileStore(private val dir: File, private val scope: CoroutineScope) : TileSource {
    private val mem = LruCache<TileKey, ImageBitmap>(MEM_TILES)
    private val busy = ConcurrentHashMap.newKeySet<TileKey>()
    private val failedAt = ConcurrentHashMap<TileKey, Long>()
    private val net = Semaphore(NET_PARALLEL)
    @Volatile private var pausedUntil = 0L
    private val _version = MutableStateFlow(0)
    override val version: StateFlow<Int> = _version

    override fun get(key: TileKey): ImageBitmap? = mem.get(key)

    override fun want(keys: Collection<TileKey>) {
        for (k in keys) {
            if (mem.get(k) != null || !busy.add(k)) continue
            scope.launch(Dispatchers.IO) {
                try {
                    val f = file(k)
                    if (!f.exists() && !download(k)) return@launch
                    BitmapFactory.decodeFile(f.path)?.let {
                        mem.put(k, it.asImageBitmap())
                        _version.value++
                    }
                } finally {
                    busy.remove(k)
                }
            }
        }
    }

    // The route's corridor at every zoom the map uses, to disk only (decoded when in view).
    fun prefetch(route: RouteState) {
        if (!ChartLayer.prefetchable(route.layer)) return
        scope.launch(Dispatchers.IO) {
            val keys = (TileMath.MIN_PREFETCH_ZOOM..TileMath.MAX_PREFETCH_ZOOM)
                .flatMap { z -> TileMath.corridor(route.points, z, CORRIDOR_NM, route.layer) }
                .take(MAX_PREFETCH)
            for (k in keys) {
                if (System.currentTimeMillis() < pausedUntil) break
                if (!file(k).exists()) download(k)
            }
            prune()
        }
    }

    private fun file(k: TileKey) = File(dir, "${k.layer}/${k.z}/${k.x}/${k.y}.png")

    private suspend fun download(k: TileKey): Boolean {
        val failed = failedAt[k]
        if (failed != null && System.currentTimeMillis() - failed < RETRY_MS) return false
        if (System.currentTimeMillis() < pausedUntil) return false
        return net.withPermit {
            try {
                val c = URL(k.url()).openConnection() as HttpURLConnection
                c.connectTimeout = 10_000
                c.readTimeout = 15_000
                c.setRequestProperty("User-Agent", "NavAid-Wear")
                try {
                    val code = c.responseCode
                    // The mirror (GitHub Pages) limits a busy address: stop asking for a while
                    // rather than hammer it -- the phone shares that address.
                    if (code == 429) pausedUntil = System.currentTimeMillis() + PAUSE_MS
                    if (code != 200) { failedAt[k] = System.currentTimeMillis(); return@withPermit false }
                    val f = file(k)
                    f.parentFile?.mkdirs()
                    val tmp = File(f.path + ".part")
                    c.inputStream.use { inp -> tmp.outputStream().use { inp.copyTo(it) } }
                    tmp.renameTo(f)
                } finally {
                    c.disconnect()
                }
            } catch (e: Exception) {
                failedAt[k] = System.currentTimeMillis()
                false
            }
        }
    }

    // Keep the store bounded: the oldest tiles go first.
    private fun prune() {
        val files = dir.walkTopDown().filter { it.isFile && it.name.endsWith(".png") }.toList()
        if (files.size <= MAX_DISK_TILES) return
        files.sortedBy { it.lastModified() }.take(files.size - MAX_DISK_TILES).forEach { it.delete() }
    }

    private companion object {
        const val MEM_TILES = 80
        const val NET_PARALLEL = 3
        const val RETRY_MS = 60_000L
        const val PAUSE_MS = 5 * 60_000L
        const val CORRIDOR_NM = 5.0
        const val MAX_PREFETCH = 600
        const val MAX_DISK_TILES = 3000      // ~100 MB at worst; a few routes' worth
    }
}
