package org.supino.navaid.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.wear.compose.foundation.pager.rememberPagerState
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import app.cash.paparazzi.Snapshot
import app.cash.paparazzi.SnapshotHandler
import com.android.resources.LayoutDirection
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.RouteState
import org.supino.navaid.wear.TileKey
import org.supino.navaid.wear.TileSource

// The map stays built beside the card. Its chart is whole tiles, turned with the track, so they
// reach past the map's own page: a slice of chart showed over the card (reported, with a photo).
@RunWith(Parameterized::class)
class MapStaysOnItsPageTest(private val he: Boolean) {
    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "he={0}")
        fun languages() = listOf(false, true)
        private const val CHART = 0xFFFF00FF.toInt()
    }

    private var chartPixels = -1
    private val handler = object : SnapshotHandler {
        // A proxy, as in RoundFitTest: the frame is a java.awt image.
        override fun newFrameHandler(snapshot: Snapshot, frameCount: Int, fps: Int): SnapshotHandler.FrameHandler {
            val type = SnapshotHandler.FrameHandler::class.java
            return java.lang.reflect.Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, args ->
                if (method.name == "handle") chartPixels = countChart(args[0])
                null
            } as SnapshotHandler.FrameHandler
        }
        override fun close() {}
    }

    @get:Rule
    val paparazzi = Paparazzi(
        deviceConfig = DeviceConfig.WEAR_OS_SMALL_ROUND.copy(
            locale = if (he) "iw" else null, layoutDirection = if (he) LayoutDirection.RTL else LayoutDirection.LTR,
        ),
        snapshotHandler = handler,
    )

    // Magenta, dimmed or not: red and blue well above green.
    private fun countChart(im: Any): Int {
        val int = Int::class.javaPrimitiveType
        val w = im.javaClass.getMethod("getWidth").invoke(im) as Int
        val h = im.javaClass.getMethod("getHeight").invoke(im) as Int
        val rgb = im.javaClass.getMethod("getRGB", int, int, int, int, IntArray::class.java, int, int)
            .invoke(im, 0, 0, w, h, null, 0, w) as IntArray
        return rgb.count { p ->
            val g = (p shr 8) and 255
            ((p shr 16) and 255) > g + 60 && (p and 255) > g + 60
        }
    }

    // Made on first use: Android's graphics are there only once Paparazzi has started.
    private val tile by lazy {
        android.graphics.Bitmap.createBitmap(256, 256, android.graphics.Bitmap.Config.ARGB_8888)
            .also { it.eraseColor(CHART) }.asImageBitmap()
    }
    private val chart = object : TileSource {
        override val version = MutableStateFlow(0)
        override fun want(keys: Collection<TileKey>) {}
        override fun get(key: TileKey): ImageBitmap? = tile
    }
    private val now = 1_765_457_063_000L
    private val flying = View.Live(
        NavState(fix = true, t = now, lat = 32.205, lng = 34.880, trkTrue = 70, trkMag = 65, gs = 33, alt = 124), null, now)
    private val route = RouteState(listOf(RouteState.Point(32.180, 34.834, "LLHZ"), RouteState.Point(32.240, 34.950, "BAZRA")))

    private fun shoot(page: Int) = paparazzi.snapshot {
        NavAidTheme {
            WatchPages(rememberPagerState(initialPage = page, pageCount = { PAGES }), swipe = false) {
                if (it == PAGE_MAP) MapPage(flying, route, chart) else Box(Modifier.fillMaxSize())
            }
        }
    }

    @Test fun noChartOnTheCard() {
        shoot(PAGE_CARD)
        assertEquals(0, chartPixels)
    }

    // The same chart is there on the map's own page, or the test above would prove nothing.
    @Test fun chartOnTheMap() {
        shoot(PAGE_MAP)
        assertTrue("$chartPixels chart pixels", chartPixels > 10_000)
    }
}
