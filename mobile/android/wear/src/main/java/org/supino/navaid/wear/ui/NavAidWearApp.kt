package org.supino.navaid.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.focusable
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.background
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.wear.compose.material3.HorizontalPageIndicator
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.LocalTextStyle
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.text.style.TextDirection
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.Snapshot

// Shared colours. Ownship: the phone app's own (ownShipColor / ownShipHaloColor). Route: magenta,
// the moving-map convention for the active route.
internal val OwnshipBlue = Color(0xFF0B62D6)
internal val Halo = Color.White
internal val RouteMagenta = Color(0xFFE040FB)
internal val Dim = Color(0xFFB0B8C0)
internal val Warn = Color(0xFFFFB300)

// What a screen should show, from the snapshot and the watch's clock.
internal sealed interface View {
    data object Waiting : View          // nothing from the phone yet
    data object Gone : View             // nothing from the phone for a minute
    data object NoFix : View            // the phone has no position
    // ageSec: set when the picture is late (20..60 s): shown dimmed, with its age.
    data class Live(val nav: NavState, val ageSec: Int? = null, val now: Long = 0L) : View
}

internal fun viewOf(s: Snapshot, now: Long): View {
    val nav = s.nav ?: return View.Waiting
    return when (NavState.freshness(s.receivedAt, now)) {
        NavState.Freshness.GONE -> View.Gone
        NavState.Freshness.STALE -> if (nav.fix) View.Live(nav, ((now - s.receivedAt) / 1000).toInt(), now) else View.NoFix
        NavState.Freshness.LIVE -> if (nav.fix) View.Live(nav, null, now) else View.NoFix
    }
}

// The app's theme. Text direction from each line's own first letter: a Hebrew line such as
// "יעד LLBG 25" reads right to left even on an RTL watch, where the default laid the whole line
// out left to right (the Hebrew word at the wrong end; seen in the screenshot tests).
@Composable
internal fun NavAidTheme(content: @Composable () -> Unit) {
    MaterialTheme {
        CompositionLocalProvider(
            LocalTextStyle provides LocalTextStyle.current.copy(textDirection = TextDirection.Content),
        ) {
            Box(Modifier.fillMaxSize().background(Color.Black)) { content() }
        }
    }
}

// Two pages, swiped sideways: the next-waypoint card, then the map.
@Composable
fun NavAidWearApp(state: StateFlow<Snapshot>, tiles: org.supino.navaid.wear.TileStore? = null) {
    val snap by state.collectAsStateWithLifecycle()
    // A new route: fetch its chart now, while there is still a connection.
    snap.route?.let { r -> androidx.compose.runtime.LaunchedEffect(r) { tiles?.prefetch(r) } }
    // Ticks once a second so "the phone stopped sending" shows up without a new message.
    val now by produceState(System.currentTimeMillis()) {
        while (true) { delay(1000); value = System.currentTimeMillis() }
    }
    val view = viewOf(snap, now)
    NavAidTheme {
        Box(Modifier.fillMaxSize()) {
            val pager = rememberPagerState(pageCount = { 2 })
            // The crown zooms the map; a new next waypoint goes back to the automatic zoom.
            var manualRange by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<Double?>(null) }
            val nextIdx = (view as? View.Live)?.nav?.next?.idx
            androidx.compose.runtime.LaunchedEffect(nextIdx) { manualRange = null }
            val focus = androidx.compose.runtime.remember { androidx.compose.ui.focus.FocusRequester() }
            androidx.compose.runtime.LaunchedEffect(pager.currentPage) { if (pager.currentPage == 1) runCatching { focus.requestFocus() } }
            HorizontalPager(state = pager, modifier = Modifier.fillMaxSize()) { page ->
                when (page) {
                    0 -> NavCard(view)
                    else -> Box(
                        Modifier.fillMaxSize()
                            .onRotaryScrollEvent { e ->
                                val live = view as? View.Live ?: return@onRotaryScrollEvent false
                                val from = manualRange ?: org.supino.navaid.wear.MapProjection.autoRangeNm(live.nav.next?.distNm)
                                manualRange = org.supino.navaid.wear.MapProjection.crownZoom(from, e.verticalScrollPixels)
                                true
                            }
                            .focusRequester(focus)
                            .focusable(),
                    ) { MapPage(view, snap.route, tiles, manualRange) }
                }
            }
            HorizontalPageIndicator(
                pagerState = pager,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp),
            )
        }
    }
}
