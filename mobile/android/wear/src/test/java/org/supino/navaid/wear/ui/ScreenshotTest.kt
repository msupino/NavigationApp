package org.supino.navaid.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.wear.compose.material3.MaterialTheme
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import org.junit.Rule
import org.junit.Test
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.RouteState
import org.supino.navaid.wear.TileKey
import org.supino.navaid.wear.TileSource
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

// Every watch screen, rendered on a small round Wear OS face in English and Hebrew. Run with
// `./gradlew :wear:testDebugUnitTest`; the images land in wear/build/reports/paparazzi/.
class ScreenshotTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.WEAR_OS_SMALL_ROUND)

    private val route = RouteState(listOf(
        RouteState.Point(32.180, 34.834, "LLHZ"),
        RouteState.Point(32.240, 34.950, "BAZRA"),
        RouteState.Point(32.110, 35.050, "MITZPE"),
        RouteState.Point(32.000, 34.880, "LLBG"),
    ))
    // 2026-12-11 12:44:23Z; ETA to BAZRA 12:47Z, on this leg for 7:10.
    private val now = 1_765_457_063_000L
    private val live = NavState(
        fix = true, t = now, lat = 32.205, lng = 34.880, trkTrue = 58, trkMag = 53, gs = 98, alt = 2480,
        next = NavState.Target("BAZRA", 5.1, brgMag = 61, eteSec = 187, idx = 1, etaUtc = now + 187_000),
        dest = NavState.Target("LLBG", 24.6, brgMag = null, eteSec = 903, etaUtc = now + 903_000),
        count = 3, altPlan = 2500, legStartAt = now - 430_000,
    )
    private fun liveView(n: NavState = live, age: Int? = null) = View.Live(n, age, now)

    // The chart tiles this face shows, kept in test resources (fetched once from the mirror).
    private val chart = object : TileSource {
        override val version: StateFlow<Int> = MutableStateFlow(0)
        override fun want(keys: Collection<TileKey>) {}
        override fun get(key: TileKey): ImageBitmap? =
            // A layer's own tiles when a local review put them there (tiles-OSM, tiles-Satellite;
            // never committed: third-party imagery), else the CVFR chart.
            (javaClass.getResourceAsStream("/tiles-${key.layer}/${key.z}/${key.x}/${key.y}.png")
                ?: javaClass.getResourceAsStream("/tiles/${key.z}/${key.x}/${key.y}.png"))?.use {
                android.graphics.BitmapFactory.decodeStream(it)?.asImageBitmap()
            }
    }

    @Composable
    private fun Face(content: @Composable () -> Unit) {
        NavAidTheme { content() }
    }

    private fun shoot(he: Boolean, content: @Composable () -> Unit) {
        // A Hebrew watch: Hebrew strings AND right-to-left layout, as the device sets both.
        if (he) paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(
            locale = "iw", layoutDirection = com.android.resources.LayoutDirection.RTL))
        paparazzi.snapshot { Face(content) }
    }

    // The opening screen: the logo, the plane a third and two thirds of the way round.
    @Test fun opening() = shoot(false) { Opening(500) }
    @Test fun openingLater() = shoot(false) { Opening(1_000) }
    @Test fun cardLive() = shoot(false) { NavCard(liveView()) }
    // The watch dimmed during a flight: the app stays on screen with this (MainActivity, ambient).
    @Test fun cardAmbient() = shoot(false) { AmbientCard(liveView()) }
    @Test fun cardAmbientHe() = shoot(true) { AmbientCard(liveView()) }
    @Test fun cardLiveHe() = shoot(true) { NavCard(liveView()) }
    private val free = live.copy(next = null, dest = null, count = 0, altPlan = null, magVar = -5.0, flight = NavState.Flight(now - 900_000, null))
    @Test fun cardFree() = shoot(false) { NavCard(liveView(free)) }
    @Test fun cardFreeAmbientHe() = shoot(true) { AmbientCard(liveView(free)) }
    @Test fun cardNoRoute() = shoot(false) { NavCard(liveView(live.copy(next = null, dest = null))) }
    @Test fun cardNoRouteLiveHe() = shoot(true) { NavCard(liveView(live.copy(next = null, dest = null))) }
    @Test fun cdiNoRouteLiveHe() = shoot(true) { CdiPage(liveView(live.copy(next = null, dest = null, cdi = null))) }
    @Test fun cardWaiting() = shoot(false) { NavCard(View.Waiting) }
    @Test fun cardWaitingHe() = shoot(true) { NavCard(View.Waiting) }
    @Test fun cardLocating() = shoot(false) { NavCard(View.Locating(true)) }
    @Test fun cardLocatingHe() = shoot(true) { NavCard(View.Locating(true)) }
    @Test fun cardNoRouteHe() = shoot(true) { NavCard(View.NoRoute) }
    @Test fun cdiNoRouteHe() = shoot(true) { CdiPage(View.NoRoute) }
    @Test fun infoNoRouteHe() = shoot(true) { InfoPage(View.NoRoute) }
    @Test fun nearestNoRouteHe() = shoot(true) { NearestPage(View.NoRoute) }
    @Test fun infoNoRoute() = shoot(false) { InfoPage(View.NoRoute) }
    @Test fun cardGone() = shoot(false) { NavCard(View.Gone) }
    @Test fun cardGoneHe() = shoot(true) { NavCard(View.Gone) }
    // 20..60 s without a message: the last picture, dimmed, under its age.
    @Test fun cardLate() = shoot(false) { NavCard(liveView(age = 34)) }
    @Test fun cardLateHe() = shoot(true) { NavCard(liveView(age = 34)) }
    @Test fun cardOffRoute() = shoot(false) { NavCard(liveView(live.copy(offRoute = true, next = null, dest = null))) }
    @Test fun cardOffRouteHe() = shoot(true) { NavCard(liveView(live.copy(offRoute = true, next = null, dest = null))) }
    // The CVFR chart under the route.
    @Test fun mapChart() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}) }
    @Test fun mapChartHe() = shoot(true) { MapPage(liveView(), route, chart, onLayers = {}) }
    // The layer button's list: as on the phone, or one of the app's charts (selected in blue).
    @Test fun layerPicker() = shoot(false) { LayerPicker("Low Alt") {} }
    @Test fun layerPickerHe() = shoot(true) { LayerPicker(null) {} }
    // Crown turned down: zoomed out to 20 NM, the ring labelled with it.
    @Test fun mapCrownZoomedOut() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 20.0) }
    // No position from the phone: browsing the chart from the last known position, north up, no aircraft.
    @Test fun mapBrowse() = shoot(false) { MapPage(View.Gone, route, chart, lastKnown = live) }
    @Test fun mapBrowseHe() = shoot(true) { MapPage(View.Gone, route, chart, lastKnown = live) }
    // The phone silent, the watch's own GPS: its position, track-up, its GS and altitude below.
    @Test fun mapOwnGps() = shoot(false) {
        MapPage(View.Waiting, route, chart, own = org.supino.navaid.wear.OwnFix(32.205, 34.880, 58, 95, 2400, now))
    }
    // Dragged off the aircraft: the centre button at the left.
    // The card with the map built beside it, as in the app: no chart may show here.
    @Test fun cardBesideMap() = shoot(false) {
        val v = liveView(free.copy(trkTrue = 70, trkMag = 65, gs = 33, alt = 124))
        WatchPages(androidx.wear.compose.foundation.pager.rememberPagerState(initialPage = PAGE_CARD, pageCount = { PAGES }), swipe = true) {
            when (it) { PAGE_MAP -> MapPage(v, route, chart); PAGE_CARD -> NavCard(v); else -> Box(Modifier.fillMaxSize()) }
        }
    }
    @Test fun mapPanned() = shoot(false) { MapPage(liveView(), route, chart, pan = Pair(32.215, 34.89)) }
    // Zoomed in by the crown past the tiles on hand: a coarser tile stands in, enlarged -- not black.
    @Test fun mapZoomedInFallback() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 1.5) }
    // The orientation button: track-up (arrow), and north-up ("N" on blue, the aircraft along its track).
    @Test fun mapTrackUpButton() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}) }
    @Test fun mapNorthUp() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}, northUp = true, onToggleOrientation = {}) }
    @Test fun mapNorthUpHe() = shoot(true) { MapPage(liveView(), route, chart, onLayers = {}, northUp = true, onToggleOrientation = {}) }
    @Test fun mapNorthUpZoomed() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 20.0, onLayers = {}, northUp = true, onToggleOrientation = {}) }
    // The range button (Auto, then a step), the buttons faded, and the credit OSM / Esri ask for.
    @Test fun mapRangeAuto() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}) }
    @Test fun mapRangeTen() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 10.0, onLayers = {}, onToggleOrientation = {}, onRange = {}) }
    // "5.0 NM" wrapped the round range button onto two lines (reported): a whole range reads "5 NM".
    @Test fun mapRangeFive() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 5.0, onLayers = {}, onToggleOrientation = {}, onRange = {}) }
    // A crown zoom between the steps ("1.5 NM"), at the largest font: still one line (reported:
    // "when zooming the NM sometimes shows 2 lines").
    @Test fun mapRangeCrownLargeFont() {
        paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(fontScale = 1.24f))
        paparazzi.snapshot { Face { MapPage(liveView(), route, chart, rangeNm = 1.5, onLayers = {}, onToggleOrientation = {}, onRange = {}) } }
    }
    @Test fun mapRangeAutoHe() = shoot(true) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}) }
    @Test fun mapControlsFaded() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}, controlsAtStart = false) }
    @Test fun mapControlsFadedZoomed() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 10.0, onLayers = {}, onToggleOrientation = {}, onRange = {}, controlsAtStart = false) }
    @Test fun mapOsm() = shoot(false) { MapPage(liveView(), route, chart, layer = "OSM", onLayers = {}, onToggleOrientation = {}, onRange = {}) }
    @Test fun mapSatellite() = shoot(false) { MapPage(liveView(), route, chart, layer = "Satellite", onLayers = {}, onToggleOrientation = {}, onRange = {}) }
    @Test fun layerPickerMore() = shoot(false) { LayerPicker("Satellite", androidx.compose.foundation.ScrollState(10_000)) {} }

    @Test fun mapChartOffRoute() = shoot(false) { MapPage(liveView(live.copy(offRoute = true, next = null)), route, chart) }
    // The watch's largest font size: the live card holds its layout, the message wraps.
    @Test fun cardLiveLargeFont() {
        paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(fontScale = 1.24f))
        paparazzi.snapshot { Face { NavCard(liveView()) } }
    }
    @Test fun cardWaitingLargeFont() {
        paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(fontScale = 1.24f))
        paparazzi.snapshot { Face { NavCard(View.Waiting) } }
    }
    private fun large(content: @Composable () -> Unit) {
        paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(fontScale = 1.24f))
        paparazzi.snapshot { Face(content) }
    }
    // What Google Play saw cut at the largest font (Dec 28).
    @Test fun layerPickerLargeFont() = large { LayerPicker(null) {} }
    @Test fun divertConfirmLargeFont() = large { DivertConfirm(NavState.Field("LLHZ", "Herzliya", 245, 3.2, 118), {}, {}) }
    @Test fun noRouteLargeFont() = large { CdiPage(View.NoRoute) }
    @Test fun mapLargeFont() = large { MapPage(liveView(live.copy(legStartAt = now - 4_030_000)), route, chart, rangeNm = 1.5, onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {}) }
    @Test fun map() = shoot(false) { MapPage(liveView(live), route) }
    // The phone's names are in the APP's language: a Hebrew route on an English watch. Seen live:
    // the map label read "NM 3.1 בצרה" -- the number and unit split around the Hebrew name.
    private val heNames = live.copy(
        next = NavState.Target("בצרה", 3.1, brgMag = 219, eteSec = null, idx = 1),
        dest = NavState.Target("הרצליה", 46.0, brgMag = null, eteSec = 1680))
    @Test fun mapHebrewNames() = shoot(false) { MapPage(liveView(heNames), route) }
    @Test fun cardHebrewNames() = shoot(false) { NavCard(liveView(heNames)) }
    @Test fun mapHe() = shoot(true) { MapPage(liveView(live), route) }

    // The extra pages (docs/app/watch-extras.js).
    private val extras = live.copy(
        alt = 2700,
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
        log = listOf(NavState.LogEntry(now - 86_400_000L, now - 82_000_000L, "LLHZ", "LLMG")),
        fuel = NavState.Fuel(30, now + 18 * 60_000L),
        airspace = NavState.Airspace("LLP172", "prohibited", 95, true),
    )
    // The map's button on to the next page (the card), and in Hebrew, mirrored.
    // Every button at once: all at the rim, the middle of the chart clear.
    @Test fun mapAllButtons() = shoot(false) { MapPage(liveView(), route, chart, rangeNm = 10.0, pan = Pair(32.215, 34.89), onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {}) }
    @Test fun mapAllButtonsHe() = shoot(true) { MapPage(liveView(), route, chart, rangeNm = 10.0, pan = Pair(32.215, 34.89), onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {}) }
    @Test fun mapNextButton() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {}) }
    @Test fun mapNextButtonHe() = shoot(true) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {}) }
    // Faded with the other buttons (asked: "hide the > button like others are hidden").
    @Test fun mapNextButtonFaded() = shoot(false) { MapPage(liveView(), route, chart, onLayers = {}, onToggleOrientation = {}, onRange = {}, onNext = {}, controlsAtStart = false) }
    @Test fun cdi() = shoot(false) { CdiPage(liveView(extras)) }
    @Test fun cdiHe() = shoot(true) { CdiPage(liveView(extras)) }
    @Test fun cdiFullScale() = shoot(false) { CdiPage(liveView(extras.copy(cdi = NavState.Cdi(53, 58, -3.0), airspace = null))) }
    @Test fun info() = shoot(false) { InfoPage(liveView(extras)) }
    @Test fun infoHe() = shoot(true) { InfoPage(liveView(extras)) }
    @Test fun nearest() = shoot(false) { NearestPage(liveView(extras)) }
    @Test fun nearestHe() = shoot(true) { NearestPage(liveView(extras)) }
    @Test fun divertConfirm() = shoot(false) { DivertConfirm(extras.nearest[0], {}, {}) }
    @Test fun divertConfirmHe() = shoot(true) { DivertConfirm(extras.nearest[0], {}, {}) }
    @Test fun alertBanner() = shoot(false) {
        androidx.compose.foundation.layout.Box(Modifier.fillMaxSize()) {
            NavCard(liveView(extras))
            AlertBanner(NavState.Alert(4, now, "airspace", "LLP172", sec = 95), Modifier.align(androidx.compose.ui.Alignment.TopCenter))
        }
    }
    @Test fun alertBannerHe() = shoot(true) {
        androidx.compose.foundation.layout.Box(Modifier.fillMaxSize()) {
            NavCard(liveView(extras))
            AlertBanner(NavState.Alert(5, now, "wpSoon", "BAZRA", sec = 55), Modifier.align(androidx.compose.ui.Alignment.TopCenter))
        }
    }
}
