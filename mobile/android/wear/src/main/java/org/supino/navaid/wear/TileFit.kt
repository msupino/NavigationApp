package org.supino.navaid.wear

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// The Tile's lines are one line each and cut where they do not fit; the watch's font size makes them
// larger. This says how large each may be so that every one is whole on the round screen: all of them
// smaller when together they are taller than it, then each to the glass's width at its height.
internal object TileFit {
    private const val LINE = 1.2f // a line's height, of its font size
    private const val RIM = 6f // dp kept clear at the edge

    // sizes: the lines' sp. head: dp above them (the logo). width: a line's dp at a size in dp.
    fun sizes(sizes: List<Float>, head: Float, fontScale: Float, screenDp: Float, width: (Int, Float) -> Float): List<Float> {
        val r = screenDp / 2 - RIM
        val text = sizes.sum() * LINE * fontScale
        val k = if (text <= 0f) 1f else min(1f, (2 * r - head) / text)
        var y = -(head + text * k) / 2 + head
        return sizes.mapIndexed { i, sp ->
            val h = sp * LINE * fontScale * k
            // The narrower end of the line; one at the very edge is measured at its middle.
            val far = min(max(abs(y), abs(y + h)), max(abs(y + h / 2), r * 0.92f))
            y += h
            val room = 2 * sqrt(max(0f, r * r - far * far))
            val w = width(i, sp * fontScale * k)
            sp * k * (if (w > room && w > 0f) room / w else 1f)
        }
    }
}
