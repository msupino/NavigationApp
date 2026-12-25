package org.supino.navaid.wear.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.supino.navaid.wear.NavState

// While a flight is running the app stays on screen when the watch dims (ambient), instead of
// going back to the watch face. A flight running = the phone's picture is live (or late, not
// gone) and there is somewhere to go, or it is in the air. Same cases as the Apple Watch's StayOnTests.
class StayOnTest {
    private val wp = NavState.Target(name = "BAZRA", distNm = 5.1, brgMag = 61, eteSec = 187)
    private val flying = NavState(fix = true, t = 0, lat = 32.0, lng = 35.0, next = wp)

    @Test fun aLiveFlightStaysOn() = assertTrue(stayOn(View.Live(flying)))
    @Test fun aLatePictureStillStaysOn() = assertTrue(stayOn(View.Live(flying, ageSec = 30)))
    @Test fun onlyTheDestinationLeftStaysOn() =
        assertTrue(stayOn(View.Live(flying.copy(next = null, dest = wp))))
    @Test fun onTheGroundWithNoRouteItDoesNot() {
        val none = flying.copy(next = null, dest = null)
        assertFalse(stayOn(View.Live(none)))
        assertFalse(stayOn(View.Live(none.copy(flight = NavState.Flight(offAt = 1, onAt = 2)))))    // landed
    }
    @Test fun inTheAirWithNoRouteOrOffItItStaysOn() {
        val up = flying.copy(next = null, dest = null, flight = NavState.Flight(offAt = 1, onAt = null))
        assertTrue(stayOn(View.Live(up)))
        assertTrue(stayOn(View.Live(up.copy(offRoute = true))))
        assertTrue(stayOn(View.Live(up, ageSec = 30)))
    }
    @Test fun noFixGoneOrWaitingDoNot() {
        assertFalse(stayOn(View.NoFix)); assertFalse(stayOn(View.Gone)); assertFalse(stayOn(View.Waiting))
    }
}
