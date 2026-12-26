package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Test
import org.supino.navaid.wear.NavState

// Reported: "why watch still shows no data from phone, and to activate location on phone, and then
// changes to the information screens?" The watch was waiting for its own GPS, not for the phone.
class OwnGpsMessageTest {
    private fun shown(phone: View, allowed: Boolean = true, hasFix: Boolean = false, ms: Long = 9_000) = withOwnGps(phone, allowed, hasFix, ms)

    @Test fun `while its own GPS looks, it says so`() {
        for (phone in listOf(View.Waiting, View.Gone, View.NoFix)) {
            assertEquals(View.Locating(false), shown(phone))
            assertEquals(View.Locating(true), shown(phone, ms = LOCATING_HINT_MS))
        }
    }

    @Test fun `a position but nothing to fly is no route`() = assertEquals(View.NoRoute, shown(View.Gone, hasFix = true))

    @Test fun `the phone is asked for only when the watch may not locate`() {
        assertEquals(View.Gone, shown(View.Gone, allowed = false))
        assertEquals(View.Waiting, shown(View.Waiting, allowed = false))
    }

    @Test fun `the logo and a live picture stay`() {
        assertEquals(View.Connecting, shown(View.Connecting, ms = 2_000))
        val live = View.Live(NavState(fix = true, t = 0, lat = 32.0, lng = 35.0), 30, 1)
        assertEquals(live, shown(live, ms = 90_000))
    }
}
