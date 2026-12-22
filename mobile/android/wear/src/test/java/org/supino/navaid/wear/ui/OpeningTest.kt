package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// The opening screen (NavAid's logo with the plane circling it, as the web app's boot screen):
// long enough to be seen, until the watch has read what it keeps (the last route and picture),
// never long enough to hold up a pilot.
class OpeningTest {
    @Test fun shownAtLeastBrieflyEvenWhenEverythingIsReady() {
        assertTrue(openingShown(elapsedMs = 0, loaded = true))
        assertTrue(openingShown(elapsedMs = 899, loaded = true))
        assertFalse(openingShown(elapsedMs = 900, loaded = true))
    }

    @Test fun waitsForTheSavedDataButNotForever() {
        assertTrue(openingShown(elapsedMs = 1_500, loaded = false))
        assertFalse(openingShown(elapsedMs = 2_500, loaded = false))
    }

    @Test fun thePlaneGoesRoundOnceASecondAndAHalf() {
        assertEquals(0f, orbitDegrees(0), 0.01f)
        assertEquals(180f, orbitDegrees(750), 0.01f)
        assertEquals(0f, orbitDegrees(1_500), 0.01f)
    }
}
