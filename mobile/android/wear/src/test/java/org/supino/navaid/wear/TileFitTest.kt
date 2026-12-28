package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max

class TileFitTest {
    private val flight = listOf(13f, 16f, 22f, 14f, 13f)
    // Half its size a letter, as the watch's font is, about.
    private fun wide(chars: Int): (Int, Float) -> Float = { _, dp -> chars * dp * 0.5f }

    @Test fun shortLinesKeepTheirSize() =
        assertEquals(listOf(16f, 14f), TileFit.sizes(listOf(16f, 14f), 28f, 1f, 192f, wide(8)))

    @Test fun everyLineIsWholeOnTheGlass() {
        for (font in listOf(1f, 1.24f, 1.3f)) for (screen in listOf(192f, 228f)) for (chars in listOf(10, 22, 34)) for (rows in listOf(flight, flight + flight)) {
            val s = TileFit.sizes(rows, 28f, font, screen, wide(chars))
            val total = 28f + s.sum() * 1.2f * font
            assertTrue("taller than the screen", total <= screen)
            var y = -total / 2 + 28f
            s.forEach { sp ->
                val h = sp * font * 1.2f
                val mid = abs(y + h / 2)
                assertTrue("font $font, $chars letters on $screen: off the glass", hypot(chars * sp * font * 0.25f, mid) <= screen / 2)
                y += h
            }
        }
    }
}
