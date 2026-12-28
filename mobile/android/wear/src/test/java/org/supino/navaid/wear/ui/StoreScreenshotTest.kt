package org.supino.navaid.wear.ui

import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import com.android.resources.LayoutDirection
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.junit.Rule
import org.junit.Test
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.RouteState
import org.supino.navaid.wear.TileKey
import org.supino.navaid.wear.TileSource

// The Google Play listing's Wear OS screenshots, English and Hebrew: the app's own pages, 384 x 384
// (Play asks for a square of at least that, no frame around it). The same pages in the same order as
// the Apple Watch's (StoreScreenshotTests.swift). The images land in wear/build/reports/paparazzi/
// under each test's name; the store-pictures job of store-submit.yml collects them.
class StoreScreenshotTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.WEAR_OS_SMALL_ROUND)

    private val route = RouteState(listOf(
        RouteState.Point(32.180, 34.834, "LLHZ"),
        RouteState.Point(32.240, 34.950, "BAZRA"),
        RouteState.Point(32.110, 35.050, "MITZPE"),
        RouteState.Point(32.000, 34.880, "LLBG"),
    ))
    private val now = 1_765_457_063_000L
    private val live = View.Live(NavState(
        fix = true, t = now, lat = 32.205, lng = 34.880, trkTrue = 58, trkMag = 53, gs = 98, alt = 2480,
        next = NavState.Target("BAZRA", 5.1, brgMag = 61, eteSec = 187, idx = 1, etaUtc = now + 187_000),
        dest = NavState.Target("LLBG", 24.6, brgMag = null, eteSec = 903, etaUtc = now + 903_000),
        count = 3, altPlan = 2500, legStartAt = now - 430_000,
        cdi = NavState.Cdi(53, 58, 0.42),
        freq = NavState.Freq("122.20", "120.50", "BAZRA"),
        destFreq = NavState.DestFreq("118.40", "132.50"),
        wx = NavState.Wx(275, 12, 22, 8.0, 1200, "26", 6, "L", true, 35),
        nearest = listOf(
            NavState.Field("LLHZ", "Herzliya", 245, 3.2, 118),
            NavState.Field("LLBG", "Ben Gurion", 160, 14.8, 544),
            NavState.Field("LLMG", "Megiddo", 30, 27.5, 1010),
        ),
        flight = NavState.Flight(now - 42 * 60_000L, null),
    ), null, now)

    private val chart = object : TileSource {
        override val version: StateFlow<Int> = MutableStateFlow(0)
        override fun want(keys: Collection<TileKey>) {}
        override fun get(key: TileKey): ImageBitmap? =
            javaClass.getResourceAsStream("/tiles/${key.z}/${key.x}/${key.y}.png")?.use {
                BitmapFactory.decodeStream(it)?.asImageBitmap()
            }
    }

    private fun shoot(he: Boolean, page: @Composable () -> Unit) {
        if (he) paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(
            locale = "iw", layoutDirection = LayoutDirection.RTL))
        paparazzi.snapshot { NavAidTheme { page() } }
    }

    @Composable private fun Map(buttons: Boolean) =
        if (buttons) MapPage(live, route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {})
        else MapPage(live, route, chart)

    @Test fun map_en() = shoot(false) { Map(false) }
    @Test fun map_he() = shoot(true) { Map(false) }
    @Test fun buttons_en() = shoot(false) { Map(true) }
    @Test fun buttons_he() = shoot(true) { Map(true) }
    @Test fun card_en() = shoot(false) { NavCard(live) }
    @Test fun card_he() = shoot(true) { NavCard(live) }
    @Test fun course_en() = shoot(false) { CdiPage(live) }
    @Test fun course_he() = shoot(true) { CdiPage(live) }
    @Test fun info_en() = shoot(false) { InfoPage(live) }
    @Test fun info_he() = shoot(true) { InfoPage(live) }
    @Test fun nearest_en() = shoot(false) { NearestPage(live) }
    @Test fun nearest_he() = shoot(true) { NearestPage(live) }
}
