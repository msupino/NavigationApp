package org.supino.navaid.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

class RoundFitScaleTest {
    @Test fun fitsInTheMiddleAsItIs() = assertEquals(1f, roundFitScale(150f, 48f, 0f, 94f), 0f)

    @Test fun shrinksUntilItsCornersTouchTheGlass() {
        for (dy in listOf(-80f, -50f, 50f, 80f)) {
            val s = roundFitScale(150f, 48f, dy, 94f)
            assertTrue(s > 0f && s < 1f)
            assertEquals(94f, hypot(s * 75f, kotlin.math.abs(dy) + s * 24f), 0.01f)
        }
    }

    @Test fun goneOnceItsCentreIsOffTheGlass() {
        assertEquals(0f, roundFitScale(150f, 48f, 94f, 94f), 0f)
        assertEquals(0f, roundFitScale(150f, 48f, -300f, 94f), 0f)
    }

    @Test fun anEmptyRowIsLeftAlone() = assertEquals(1f, roundFitScale(0f, 0f, 10f, 94f), 0f)
}
