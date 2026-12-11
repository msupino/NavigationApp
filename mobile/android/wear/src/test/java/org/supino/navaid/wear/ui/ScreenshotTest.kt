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
    private val live = NavState(
        fix = true, t = 0, lat = 32.205, lng = 34.880, trkTrue = 58, trkMag = 53, gs = 98, alt = 2480,
        next = NavState.Target("BAZRA", 5.1, brgMag = 61, eteSec = 187, idx = 1),
        dest = NavState.Target("LLBG", 24.6, brgMag = null, eteSec = 903),
    )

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

    @Test fun cardLive() = shoot(false) { NavCard(View.Live(live)) }
    @Test fun cardLiveHe() = shoot(true) { NavCard(View.Live(live)) }
    @Test fun cardNoRoute() = shoot(false) { NavCard(View.Live(live.copy(next = null, dest = null))) }
    @Test fun cardWaiting() = shoot(false) { NavCard(View.Waiting) }
    @Test fun cardWaitingHe() = shoot(true) { NavCard(View.Waiting) }
    @Test fun cardStale() = shoot(false) { NavCard(View.Stale) }
    // The watch's largest font size: the live card holds its layout, the message wraps.
    @Test fun cardLiveLargeFont() {
        paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(fontScale = 1.24f))
        paparazzi.snapshot { Face { NavCard(View.Live(live)) } }
    }
    @Test fun cardWaitingLargeFont() {
        paparazzi.unsafeUpdateConfig(DeviceConfig.WEAR_OS_SMALL_ROUND.copy(fontScale = 1.24f))
        paparazzi.snapshot { Face { NavCard(View.Waiting) } }
    }
    @Test fun map() = shoot(false) { MapPage(View.Live(live), route) }
    // The phone's names are in the APP's language: a Hebrew route on an English watch. Seen live:
    // the map label read "NM 3.1 בצרה" -- the number and unit split around the Hebrew name.
    private val heNames = live.copy(
        next = NavState.Target("בצרה", 3.1, brgMag = 219, eteSec = null, idx = 1),
        dest = NavState.Target("הרצליה", 46.0, brgMag = null, eteSec = 1680))
    @Test fun mapHebrewNames() = shoot(false) { MapPage(View.Live(heNames), route) }
    @Test fun cardHebrewNames() = shoot(false) { NavCard(View.Live(heNames)) }
    @Test fun mapHe() = shoot(true) { MapPage(View.Live(live), route) }
}
