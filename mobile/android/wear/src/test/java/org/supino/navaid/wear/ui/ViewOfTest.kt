package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.Snapshot

// Which screen the watch shows, from what the phone last sent and the watch's own clock.
class ViewOfTest {
    private val live = NavState(fix = true, t = 0, lat = 32.0, lng = 35.0)

    @Test fun nothingYetSaysOpenThePhoneApp() {
        assertEquals(View.Waiting, viewOf(Snapshot(), now = 1_000))
    }

    @Test fun aFreshFixIsLive() {
        assertTrue(viewOf(Snapshot(nav = live, receivedAt = 1_000), now = 2_000) is View.Live)
    }

    @Test fun anOldMessageIsStaleEvenIfItHadAFix() {
        assertEquals(View.Stale, viewOf(Snapshot(nav = live, receivedAt = 1_000), now = 30_000))
    }

    @Test fun theStaleCheckComesBeforeNoFix() {
        val noFix = NavState(fix = false, t = 0)
        assertEquals(View.NoFix, viewOf(Snapshot(nav = noFix, receivedAt = 1_000), now = 2_000))
        assertEquals(View.Stale, viewOf(Snapshot(nav = noFix, receivedAt = 1_000), now = 30_000))
    }
}
