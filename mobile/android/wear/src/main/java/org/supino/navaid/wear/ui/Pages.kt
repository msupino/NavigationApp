package org.supino.navaid.wear.ui

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.PagerState

// The watch's pages, side by side. The next page is built before it is asked for: built only as it
// slid in, it held up the slide (asked: "why the delay in watch when moving from map to info
// screens"). swipe: off on the map, where a sideways drag moves the map.
@Composable
internal fun WatchPages(pager: PagerState, swipe: Boolean, page: @Composable (Int) -> Unit) =
    HorizontalPager(state = pager, modifier = Modifier.fillMaxSize(), beyondViewportPageCount = 1,
        userScrollEnabled = swipe) { page(it) }

// The figures as they were when a slide began, until it ends: a new picture every second (and every
// GPS fix) would redraw the pages in the middle of it. A finger resting between two pages must not
// keep old figures on screen, so no longer than MAX_MS.
internal class Held<T> {
    private var kept: T? = null
    private var since = 0L
    fun of(sliding: Boolean, value: T, now: Long): T {
        val k = kept
        if (sliding && k != null && now - since in 0 until MAX_MS) return k
        kept = value
        since = now
        return value
    }
    companion object { const val MAX_MS = 1_500L }
}

@Composable
internal fun <T> heldWhile(sliding: Boolean, value: T): T =
    remember { Held<T>() }.of(sliding, value, System.currentTimeMillis())
