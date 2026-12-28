package org.supino.navaid.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.wear.compose.foundation.pager.rememberPagerState
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class PagesTest {
    @get:Rule val paparazzi = Paparazzi(deviceConfig = DeviceConfig.WEAR_OS_SMALL_ROUND)

    // On the map the card is already built, so the slide to it does not wait for it.
    @Test fun nextPageIsReadyBeforeItIsAskedFor() {
        val built = sortedSetOf<Int>()
        paparazzi.snapshot {
            WatchPages(rememberPagerState(initialPage = START_PAGE, pageCount = { PAGES }), swipe = false) {
                built += it
                Box(Modifier.fillMaxSize())
            }
        }
        assertEquals(setOf(PAGE_MAP, PAGE_CARD), built.toSet())
    }

    @Test fun figuresHoldStillDuringASlideButNotForLong() {
        val h = Held<String>()
        assertEquals("a", h.of(false, "a", 10_000))
        assertEquals("a", h.of(true, "b", 10_900))
        assertEquals("c", h.of(false, "c", 11_000))
        // A finger left resting between two pages: the figures move on.
        assertEquals("c", h.of(true, "d", 12_400))
        assertEquals("d", h.of(true, "d", 12_600))
        // The watch's clock set back: never stuck on the old ones.
        assertEquals("e", h.of(true, "e", 5_000))
    }
}
