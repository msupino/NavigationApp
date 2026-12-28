package org.supino.navaid.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.clickable
import kotlinx.coroutines.launch
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.focusable
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.background
import androidx.compose.ui.draw.alpha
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

// Shared colours. Ownship: the phone app's own (ownShipColor / ownShipHaloColor). Route: the phone
// app's route green (legKiteFillColor #00ff00) -- asked: green, not pink.
internal val OwnshipBlue = Color(0xFF0B62D6)
internal val Halo = Color.White
internal val RouteGreen = Color(0xFF00FF00)
internal val Dim = Color(0xFFB0B8C0)
internal val Warn = Color(0xFFFFB300)
// The phone app's selected-state blue (the toolbar's pressed button).
internal val SelectedBlue = Color(0xFF1D6FE0)

// What a screen should show, from the snapshot and the watch's clock.
internal sealed interface View {
    data object Waiting : View          // nothing from the phone yet
    data object Connecting : View       // just opened, the phone's first message on its way: the logo
    data object Gone : View             // nothing from the phone for a minute
    data object NoFix : View            // the phone has no position
    // The watch's own GPS is looking; long: for a while now, so with a word on what helps.
    data class Locating(val long: Boolean) : View
    data object NoRoute : View          // the watch has a position, and on the ground nowhere to go
    // ageSec: set when the picture is late (20..60 s): shown dimmed, with its age.
    data class Live(val nav: NavState, val ageSec: Int? = null, val now: Long = 0L) : View
}

// Opening the app: the snapshot kept from last time is minutes old and the phone's first message
// takes a moment (about 2 s). Until START_GRACE_MS after the app comes on screen an old or missing
// picture shows NavAid's logo, not "No data from phone" (it flashed on every start, 1.51).
internal const val START_GRACE_MS = 8_000L

internal fun viewOf(s: Snapshot, now: Long, startedAt: Long? = null): View {
    val starting = startedAt != null && now - startedAt < START_GRACE_MS
    val nav = s.nav ?: return if (starting) View.Connecting else View.Waiting
    return when (NavState.freshness(s.receivedAt, now)) {
        NavState.Freshness.GONE -> if (starting) View.Connecting else View.Gone
        NavState.Freshness.STALE -> if (nav.fix) View.Live(nav, ((now - s.receivedAt) / 1000).toInt(), now) else View.NoFix
        NavState.Freshness.LIVE -> if (nav.fix) View.Live(nav, null, now) else View.NoFix
    }
}

// What the pages show while the phone sends no position. The watch navigates on its own GPS then, so
// "No data from phone, turn on Location there" was the wrong thing to say: it stood until the GPS had
// a position, then jumped to the figures (reported). It is said only when the watch may not use its
// location. Same as the Apple Watch's withOwnGps (NavState.swift).
internal const val LOCATING_HINT_MS = 45_000L
internal fun withOwnGps(phone: View, allowed: Boolean, hasFix: Boolean, sinceStartMs: Long): View = when {
    phone is View.Live || phone == View.Connecting || !allowed -> phone
    hasFix -> View.NoRoute
    else -> View.Locating(sinceStartMs >= LOCATING_HINT_MS)
}

// A flight running: a picture (live, or late but not gone) with somewhere to go, or in the air with
// no route or off it (asked: the app closed after a minute or two without one). While it is, the
// app stays on screen when the watch dims (MainActivity, ambient) instead of going back to the watch
// face. On the ground with no route it does go back: the battery. Same rule as the Apple Watch's
// stayOn (NavState.swift).
internal fun stayOn(view: View): Boolean =
    view is View.Live && (view.nav.next != null || view.nav.dest != null || view.nav.airborne)

// The dimmed screen while the watch is in ambient: the next-waypoint card (or, with no route, track,
// speed and altitude) only, on black, no
// chart imagery (an always-on screen keeps bright areas off), at the ambient brightness.
@Composable
internal fun AmbientCard(view: View) {
    Box(Modifier.fillMaxSize().background(Color.Black).alpha(AMBIENT_ALPHA)) { NavCard(view) }
}
internal const val AMBIENT_ALPHA = 0.7f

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

// Five pages, swiped sideways: the map first (the pilot's pick), then the next-waypoint card, the
// course needle, the radio / weather / flight times, and the nearest fields (Divert). A new alert
// from the phone shows over all of them for a few seconds (the buzz is NavListenerService's).
internal const val PAGES = 5
internal const val PAGE_MAP = 0
internal const val PAGE_CARD = 1
internal const val PAGE_CDI = 2
internal const val PAGE_INFO = 3
internal const val PAGE_NEAREST = 4

// The page the app opens on: always the map. It draws from the watch's own GPS and the last route,
// so it needs nothing from the phone; choosing by the phone's picture opened on the empty first
// moment's answer and jumped a second later, once the phone's data had loaded.
internal const val START_PAGE = PAGE_MAP
@Composable
fun NavAidWearApp(
    state: StateFlow<Snapshot>,
    tiles: org.supino.navaid.wear.TileStore? = null,
    ownLocation: org.supino.navaid.wear.OwnLocation? = null,
    loaded: StateFlow<Boolean>? = null,
    // The watch dimmed (ambient), and where the app says whether a flight is running.
    ambient: StateFlow<Boolean>? = null,
    onStayOn: ((Boolean) -> Unit)? = null,
) {
    val snap by state.collectAsStateWithLifecycle()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    // The chart the watch draws: its own choice (kept on the watch), else the phone's.
    val prefs = androidx.compose.runtime.remember { ctx.getSharedPreferences("navaid-wear-ui", android.content.Context.MODE_PRIVATE) }
    var layerChoice by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(prefs.getString("layer", null)) }
    var picking by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    val layer = org.supino.navaid.wear.ChartLayer.effective(layerChoice, snap.route)
    // A new route (or chart): fetch it along the route now, while there is still a connection.
    snap.route?.let { r -> androidx.compose.runtime.LaunchedEffect(r, layer) { tiles?.prefetch(r.copy(layer = layer)) } }
    // Ticks once a second so "the phone stopped sending" shows up without a new message.
    val now by produceState(System.currentTimeMillis()) {
        while (true) { delay(1000); value = System.currentTimeMillis() }
    }
    // When the app came on screen (again): the start of the wait for the phone's first message.
    var startedAt by androidx.compose.runtime.remember { androidx.compose.runtime.mutableLongStateOf(System.currentTimeMillis()) }
    val phoneView = viewOf(snap, now, startedAt)
    val phoneLive = phoneView is View.Live

    // The watch's own GPS, only while the phone sends no position: asked for once, then started.
    fun granted() = androidx.core.content.ContextCompat.checkSelfPermission(ctx, android.Manifest.permission.ACCESS_FINE_LOCATION) ==
        android.content.pm.PackageManager.PERMISSION_GRANTED
    var permitted by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(granted()) }
    var asked by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    var answered by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    val ask = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions(),
    ) { permitted = granted(); answered = true }
    // On screen only: the GPS stops when the app does.
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    val resumed = lifecycle.currentStateFlow.collectAsStateWithLifecycle().value
        .isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)
    androidx.compose.runtime.LaunchedEffect(resumed) { if (resumed) startedAt = System.currentTimeMillis() }
    androidx.compose.runtime.LaunchedEffect(phoneLive, permitted, resumed) {
        if (ownLocation == null) return@LaunchedEffect
        if (phoneLive || !resumed) { ownLocation.stop(); return@LaunchedEffect }
        if (permitted) ownLocation.start()
        else if (!asked) {
            asked = true
            ask.launch(arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }
    androidx.compose.runtime.DisposableEffect(ownLocation) { onDispose { ownLocation?.stop() } }
    val ownFix = ownLocation?.fix?.collectAsStateWithLifecycle()?.value
    // A watch fix older than 10 s is not a position.
    val own = ownFix?.takeIf { !phoneLive && now - it.at < 10_000 }

    // The watch navigating on its own GPS while the phone sends no position (WatchNav): the card,
    // the needle and the pages from the route the phone sent -- the figures the phone would send.
    // Worked out once per watch fix; this flight is kept on the watch across restarts.
    val tracker = androidx.compose.runtime.remember {
        org.supino.navaid.wear.WatchNav.Tracker().also { it.restoreFlight(prefs.getString("flight", null)) }
    }
    val localNav = androidx.compose.runtime.remember(own, snap.route) {
        val r = snap.route; val rn = r?.nav
        if (own == null) null
        else (if (r != null && rn != null && r.points.size >= 2) org.supino.navaid.wear.WatchNav.step(r, rn, own, own.at, tracker)
            else org.supino.navaid.wear.WatchNav.free(rn, snap.nav?.magVar ?: ownMagVar(own), own, own.at, tracker))
            .also { prefs.edit().putString("flight", tracker.flightJson()).apply() }
    }
    // Its alerts buzz as the phone's do (once per id).
    androidx.compose.runtime.LaunchedEffect(localNav?.alert?.id) {
        if (!phoneLive && localNav?.alert != null) org.supino.navaid.wear.Alerts.maybeBuzz(ctx, localNav)
    }
    val view = if (!phoneLive && localNav != null) View.Live(localNav, null, now)
        else withOwnGps(phoneView, allowed = ownLocation != null && (permitted || !answered), hasFix = own != null, sinceStartMs = now - startedAt)
    val flying = stayOn(view)
    androidx.compose.runtime.LaunchedEffect(flying) { onStayOn?.invoke(flying) }
    val dimmed = ambient?.collectAsStateWithLifecycle()?.value == true
    if (dimmed && flying) { NavAidTheme { AmbientCard(view) }; return }

    val manualRangeHolder = androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<Double?>(null) }
    NavAidTheme {
        val pager = rememberPagerState(initialPage = START_PAGE, pageCount = { PAGES })
        val infoScroll = androidx.compose.foundation.rememberScrollState()
        val nearestScroll = androidx.compose.foundation.rememberScrollState()
        var divertTo by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<NavState.Field?>(null) }
        var note by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<Pair<String, Long>?>(null) }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        // The crown: one focus holder for the whole app, taken again whenever focus could have been
        // lost (a permission dialog, the layer list closing, a page change, coming back on screen).
        // It zooms the map, or scrolls the layer list while that is open.
        val pickerScroll = androidx.compose.foundation.rememberScrollState()
        val crown = androidx.compose.runtime.remember { androidx.compose.ui.focus.FocusRequester() }
        androidx.compose.runtime.LaunchedEffect(resumed, picking, pager.currentPage) { runCatching { crown.requestFocus() } }
        Box(
            Modifier.fillMaxSize()
                .onRotaryScrollEvent { e ->
                    when {
                        picking -> { scope.launch { pickerScroll.scrollBy(e.verticalScrollPixels) }; true }
                        pager.currentPage == PAGE_INFO -> { scope.launch { infoScroll.scrollBy(e.verticalScrollPixels) }; true }
                        pager.currentPage == PAGE_NEAREST -> { scope.launch { nearestScroll.scrollBy(e.verticalScrollPixels) }; true }
                        pager.currentPage == PAGE_MAP -> {
                            val from = org.supino.navaid.wear.MapProjection.rangeFor(manualRangeHolder.value, layer)
                                ?: org.supino.navaid.wear.MapProjection.autoRangeNm((view as? View.Live)?.nav?.next?.distNm)
                            manualRangeHolder.value = org.supino.navaid.wear.MapProjection.crownZoom(from, e.verticalScrollPixels, layer)
                            true
                        }
                        else -> false
                    }
                }
                .focusRequester(crown)
                .focusable(),
        ) {
            // The crown zooms the map; a new next waypoint goes back to the automatic zoom.
            var manualRange by manualRangeHolder
            // A centre set by dragging the map; null = following the aircraft.
            var pan by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf<Pair<Double, Double>?>(null) }
            // North-up or track-up (default), kept on the watch like the layer.
            var northUp by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(prefs.getBoolean("northUp", false)) }
            // The track in magnetic (default) or true, kept on the watch the same way.
            var magnetic by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(prefs.getBoolean("trackMagnetic", true)) }
            val nextIdx = (view as? View.Live)?.nav?.next?.idx
            androidx.compose.runtime.LaunchedEffect(nextIdx) { manualRange = null }
            // On the map a sideways drag moves the map, so the pager only swipes from the card; the
            // map's bottom label (or the page dots) goes back.
            // The pages' own figures, still while they slide (the alerts and notes over them are not).
            val sliding = pager.isScrollInProgress
            val pageView = heldWhile(sliding, view)
            val pageOwn = heldWhile(sliding, own)
            WatchPages(pager, swipe = pager.currentPage != PAGE_MAP) { page ->
                when (page) {
                    PAGE_CARD -> NavCard(pageView, magnetic) { magnetic = !magnetic; prefs.edit().putBoolean("trackMagnetic", magnetic).apply() }
                    PAGE_CDI -> CdiPage(pageView)
                    PAGE_INFO -> InfoPage(pageView, infoScroll)
                    PAGE_NEAREST -> NearestPage(pageView, nearestScroll) { divertTo = it }
                    else -> Box(Modifier.fillMaxSize()) {
                        MapPage(
                            pageView, snap.route, tiles, manualRange,
                            onScreen = pager.currentPage == PAGE_MAP,
                            own = pageOwn, lastKnown = snap.nav, pan = pan,
                            northUp = northUp,
                            onToggleOrientation = { northUp = !northUp; prefs.edit().putBoolean("northUp", northUp).apply() },
                            magnetic = magnetic,
                            onToggleMagnetic = { magnetic = !magnetic; prefs.edit().putBoolean("trackMagnetic", magnetic).apply() },
                            onPan = { pan = it }, onRecenter = { pan = null },
                            onCard = { scope.launch { pager.animateScrollToPage(PAGE_CARD) } },
                            onNext = { scope.launch { pager.animateScrollToPage(PAGE_CARD) } },
                            layer = layer,
                            onLayers = { picking = true },
                            onRange = { manualRange = org.supino.navaid.wear.MapProjection.nextRange(manualRange) },
                            onZoomIn = {
                                val from = org.supino.navaid.wear.MapProjection.rangeFor(manualRange, layer)
                                    ?: org.supino.navaid.wear.MapProjection.autoRangeNm((view as? View.Live)?.nav?.next?.distNm)
                                manualRange = org.supino.navaid.wear.MapProjection.doubleTapZoom(from, layer)
                            },
                        )
                    }
                }
            }
            if (picking) {
                LayerPicker(layerChoice, pickerScroll) { pick ->
                    layerChoice = pick
                    prefs.edit().putString("layer", pick).apply()
                    picking = false
                }
            }
            if (!picking) HorizontalPageIndicator(
                pagerState = pager,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp)
                    .clickable { scope.launch { pager.animateScrollToPage((pager.currentPage + 1) % PAGES) } },
            )
            // The phone's latest alert, for a few seconds after it came.
            val alert = (view as? View.Live)?.nav?.alert
            if (alert != null && org.supino.navaid.wear.Alerts.bannerShown(alert, now) && divertTo == null && !picking) {
                AlertBanner(alert, Modifier.align(Alignment.TopCenter))
            }
            note?.let { (text, at) ->
                if (now - at < 4_000) Note(text, Modifier.align(Alignment.BottomCenter))
            }
            divertTo?.let { f ->
                val sent = androidx.compose.ui.res.stringResource(org.supino.navaid.wear.R.string.sent_to_phone)
                val failed = androidx.compose.ui.res.stringResource(org.supino.navaid.wear.R.string.phone_unreachable)
                DivertConfirm(f, onGo = {
                    divertTo = null
                    scope.launch {
                        val ok = org.supino.navaid.wear.PhoneCommands.send(ctx, org.supino.navaid.wear.PhoneCommands.directJson(f.icao))
                        note = (if (ok) sent else failed) to System.currentTimeMillis()
                        if (ok) pager.animateScrollToPage(PAGE_CARD)
                    }
                }, onCancel = { divertTo = null })
            }
            // NavAid's logo while the watch reads what it keeps; the map is already drawn beneath.
            OpeningOverlay(loaded?.collectAsStateWithLifecycle()?.value ?: true)
        }
    }
}
