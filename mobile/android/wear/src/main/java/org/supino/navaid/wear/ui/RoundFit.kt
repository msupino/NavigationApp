package org.supino.navaid.wear.ui

import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

// Kept clear between a row's corners and the edge of the glass.
private val RIM = 2.dp
// Smaller than FADE_FROM a row is on its way off the screen: it fades, and is gone at FADE_TO.
private const val FADE_FROM = 0.75f
private const val FADE_TO = 0.4f

// How much a w x h box must shrink about its own centre, dy above or below the middle of a round
// screen of radius r, for all four corners to be on the glass: 1 = it fits as it is, 0 = its centre
// is already off. From (s w/2)^2 + (|dy| + s h/2)^2 = r^2.
internal fun roundFitScale(w: Float, h: Float, dy: Float, r: Float): Float {
    val d = abs(dy)
    if (d >= r || w <= 0f || h <= 0f) return if (d >= r) 0f else 1f
    val a = (w * w + h * h) / 4
    val b = d * h
    val c = d * d - r * r
    return ((-b + sqrt(b * b - 4 * a * c)) / (2 * a)).coerceIn(0f, 1f)
}

// A row or a label that never runs off a round screen: as it nears the top or the bottom it shrinks
// to the glass's width there, and fades before it leaves, as the system's own Wear lists do. (Google
// Play rejected 1.50 for the Divert list's rows, cut off by the screen edge.) Put it before the
// background, so the plate shrinks with its text. The column must centre its rows.
// fade: off for a label that stays put, which only shrinks.
internal fun Modifier.fitRound(fade: Boolean = true): Modifier = layout { measurable, constraints ->
    val p = measurable.measure(constraints)
    layout(p.width, p.height) {
        // Read while placing: placed again on every scroll, in the same frame.
        val at = coordinates
        var s = 1f
        if (at != null && at.isAttached) {
            val root = at.findRootCoordinates().size
            val dy = at.positionInRoot().y + p.height / 2f - root.height / 2f
            s = roundFitScale(p.width.toFloat(), p.height.toFloat(), dy, min(root.width, root.height) / 2f - RIM.toPx())
        }
        p.placeWithLayer(0, 0) {
            scaleX = s
            scaleY = s
            if (fade) alpha = ((s - FADE_TO) / (FADE_FROM - FADE_TO)).coerceIn(0f, 1f)
        }
    }
}

// One line of text, whole at any font size: wider than its room, it shrinks to it instead of being
// cut. (Google Play rejected the watch app on Dec 28: "Texts are cut off when a large font size is
// selected".) For a Text with maxLines = 1; it is measured with all the width it asks for.
internal fun Modifier.fitWidth(): Modifier = layout { measurable, constraints ->
    val p = measurable.measure(constraints.copy(minWidth = 0, maxWidth = Constraints.Infinity))
    val s = if (constraints.hasBoundedWidth && p.width > constraints.maxWidth) constraints.maxWidth / p.width.toFloat() else 1f
    val w = ceil(p.width * s).toInt().coerceIn(constraints.minWidth, constraints.maxWidth)
    val h = ceil(p.height * s).toInt().coerceIn(constraints.minHeight, constraints.maxHeight)
    layout(w, h) {
        // Scaled about its centre, so centred in the room it was given.
        p.placeWithLayer(((w - p.width) / 2f).roundToInt(), ((h - p.height) / 2f).roundToInt()) {
            scaleX = s
            scaleY = s
        }
    }
}

// The map's top line: the degrees the two top buttons leave it.
internal const val TOP_SWEEP = 76f

// How much text w x h px must shrink to fit the top arc of a rim of this radius: its letters stand on
// a circle a line's height further in. A little is kept spare for the ends of the band.
internal fun rimTextScale(w: Float, h: Float, radius: Float): Float {
    if (w <= 0f) return 1f
    val a = Math.toRadians(TOP_SWEEP.toDouble()).toFloat() * 0.94f
    return (a * radius / (w + a * h)).coerceAtMost(1f)
}
