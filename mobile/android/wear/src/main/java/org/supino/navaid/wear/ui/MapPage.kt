package org.supino.navaid.wear.ui

import android.graphics.Matrix
import androidx.compose.foundation.clickable
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.pointer.pointerInput
import org.supino.navaid.wear.ChartLayer
import org.supino.navaid.wear.MapSubject
import org.supino.navaid.wear.OwnFix
import org.supino.navaid.wear.mapSubject
import org.supino.navaid.wear.RouteStyle
import android.graphics.Paint
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import org.supino.navaid.wear.TileKey
import org.supino.navaid.wear.TileMath
import org.supino.navaid.wear.TileSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.wear.compose.foundation.CurvedLayout
import androidx.wear.compose.foundation.CurvedModifier
import androidx.wear.compose.foundation.background
import androidx.wear.compose.foundation.padding
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.curvedText
import org.supino.navaid.wear.Fmt
import org.supino.navaid.wear.MapProjection
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.R
import org.supino.navaid.wear.RouteState
import kotlin.math.min

private const val TILE_F = 256f

// Page 2, the map: the chart the phone shows (the app's own tiles) under the route. Centred on
// the phone's position (track-up), else the watch's own GPS, else browsing north-up from the last
// known position or the route. A drag moves it (the centre button brings it back), the crown
// zooms. Labels sit on dark plates so they read over the chart; the bottom one opens the card.
// rangeNm: the crown's zoom (the ring's distance); null = automatic, the next waypoint on the ring.
@Composable
internal fun MapPage(
    view: View,
    route: RouteState?,
    tiles: TileSource? = null,
    rangeNm: Double? = null,
    own: OwnFix? = null,
    lastKnown: NavState? = null,
    pan: Pair<Double, Double>? = null,
    northUp: Boolean = false,
    onToggleOrientation: (() -> Unit)? = null,
    // The track at the top in magnetic (default, as the phone shows it) or true; a tap switches.
    magnetic: Boolean = true,
    onToggleMagnetic: (() -> Unit)? = null,
    onPan: (Pair<Double, Double>) -> Unit = {},
    onRecenter: () -> Unit = {},
    onCard: () -> Unit = {},
    // The next page (the card): a sideways drag here moves the map, not the pages.
    onNext: (() -> Unit)? = null,
    layer: String = route?.layer ?: ChartLayer.DEFAULT,
    onLayers: (() -> Unit)? = null,
    onRange: (() -> Unit)? = null,
    // A double tap on the map: zoom in one step.
    onZoomIn: (() -> Unit)? = null,
    // Screenshots: start with the buttons faded (as a few seconds after the last touch).
    controlsAtStart: Boolean = true,
    // The map stays built while the card is showing; coming back to it shows the buttons again.
    onScreen: Boolean = true,
) {
    val live = (view as? View.Live)?.nav
    val subject = mapSubject(live, own, lastKnown, route, pan)
    if (subject == null) {
        NavCard(view)
        return
    }
    val desc = stringResource(R.string.map_desc)
    // The face's size and density decide the zoom and so which tiles are in view.
    val density = LocalDensity.current.density
    val cfg = LocalConfiguration.current
    val radiusPx = min(cfg.screenWidthDp, cfg.screenHeightDp) * density / 2
    val tileScale = tileScaleFor(density)
    val range = MapProjection.rangeFor(rangeNm, layer) ?: MapProjection.autoRangeNm(live?.next?.distNm)
    val proj = MapProjection(subject.lat, subject.lng, subject.trackTrue, MapProjection.pxPerNmForRange(range, radiusPx), radiusPx, radiusPx, northUp)
    val projNow by rememberUpdatedState(proj)
    val panNow by rememberUpdatedState(onPan)
    val inView = tilesInView(subject.lat, subject.lng, radiusPx, tileScale, range, layer)
    // The coarser tiles too: they stand in, enlarged, for any still on the way.
    if (tiles != null) LaunchedEffect(inView) { tiles.want(inView + TileMath.fallbacks(inView)) }
    // Read so the map redraws as tiles arrive.
    @Suppress("UNUSED_VARIABLE") val tick = tiles?.version?.collectAsState()?.value
    // The buttons show after a touch (a tap or drag on the map, a button, the crown) and fade a few
    // seconds later, leaving the chart; with TalkBack on they stay.
    val context = LocalContext.current
    val talkBack = remember(context) {
        (context.getSystemService(android.content.Context.ACCESSIBILITY_SERVICE) as? android.view.accessibility.AccessibilityManager)
            ?.isTouchExplorationEnabled == true
    }
    var lastTouch by remember { mutableLongStateOf(if (controlsAtStart) System.currentTimeMillis() else 0L) }
    var clock by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val poke = { lastTouch = System.currentTimeMillis(); clock = lastTouch }
    LaunchedEffect(lastTouch) {
        delay(MapProjection.CONTROLS_MS)
        clock = System.currentTimeMillis()
    }
    // The crown zooming counts as a touch (its range shows on the range button); not on opening.
    val firstRange = remember { mutableStateOf(true) }
    LaunchedEffect(rangeNm) { if (firstRange.value) firstRange.value = false else poke() }
    val wasOnScreen = remember { mutableStateOf(onScreen) }
    LaunchedEffect(onScreen) { if (onScreen && !wasOnScreen.value) poke(); wasOnScreen.value = onScreen }
    val shown = MapProjection.controlsShown(lastTouch, clock, talkBack)
    val zoomIn = androidx.compose.runtime.rememberUpdatedState(onZoomIn)
    Box(Modifier.fillMaxSize()) {
        Canvas(
            // Clipped to its own page: the chart is whole tiles, turned with the track, and they reach
            // past the edge, over the card beside it (the map stays built while the card is showing).
            Modifier.fillMaxSize().clipToBounds()
                .semantics { contentDescription = desc }
                // A touch shows the buttons, at once: waiting to see whether a second tap follows kept
                // the way to the card hidden a moment longer. A double tap also zooms in one step.
                .pointerInput(Unit) {
                    detectTapGestures(onPress = { poke() }, onDoubleTap = { zoomIn.value?.invoke() })
                }
                .pointerInput(Unit) {
                    detectDragGestures { change, drag ->
                        change.consume()
                        poke()
                        panNow(projNow.panned(drag.x, drag.y))
                    }
                },
        ) {
            tick
            drawMap(subject, route, live?.next?.idx ?: -1, tiles, inView, range, northUp)
        }
        // Top: the track (and the time on this leg), where it points -- or, browsing, nothing.
        // Magnetic or true, labelled; a tap switches (asked: "pressing on the direction number
        // should switch to magnetic north"). The watch's own GPS gives a true track: it is made
        // magnetic with the phone's last variation, else this watch's own magnetic model.
        val ctx = LocalContext.current
        val magVar = live?.magVar ?: lastKnown?.magVar ?: own?.let { ownMagVar(it) }
        val track = when {
            live != null -> Fmt.track(live.trkTrue, live.trkMag, magVar, magnetic)
            own != null -> Fmt.track(own.trkTrue, null, magVar, magnetic)
            else -> null
        }
        val top = when {
            live != null -> Fmt.name(track?.first ?: (Fmt.heading(null) + "°")) +
                (live.legStartAt?.let { "  " + stringResource(R.string.leg) + " " + Fmt.ete(((view as View.Live).now - it).div(1000).toInt().coerceAtLeast(0)) } ?: "")
            own != null -> Fmt.name(track?.first ?: (Fmt.heading(null) + "°T"))
            else -> null
        }
        top?.let {
            val canSwitch = track?.second == true && onToggleMagnetic != null
            val switchDesc = ctx.getString(if (magnetic) R.string.track_to_true else R.string.track_to_magnetic)
            Box(
                Modifier.align(Alignment.TopCenter).size(width = 140.dp, height = 48.dp)
                    .then(if (canSwitch) Modifier.clickable { poke(); onToggleMagnetic?.invoke() }
                        .semantics { contentDescription = "$it, $switchDesc" } else Modifier.semantics { contentDescription = it }),
            )
            TopRim(it)
        }
        // The range: the ring's distance ("Auto" = the next waypoint on the ring). A tap steps
        // 5 / 10 / 20 NM / Auto -- easier with gloves than the crown. Without a handler (or with
        // the buttons faded), the crown's zoom still shows as a plain label.
        val rangeText = if (rangeNm != null) Fmt.name(Fmt.distNm(range) + " " + stringResource(R.string.unit_nm))
            else stringResource(R.string.range_auto)
        if (onRange != null) {
            val rangeDesc = stringResource(R.string.range_desc, rangeText)
            AnimatedVisibility(shown, Modifier.align(RANGE_AT), enter = fadeIn(), exit = fadeOut()) {
                Box(
                    // At least 60 dp to tap, wider when the words need it: a fixed 60 dp wrapped
                    // "1.5 NM" onto two lines while zooming at the watch's font size (reported:
                    // "keep it always one").
                    Modifier.widthIn(min = 60.dp).height(48.dp)
                        .clickable { poke(); onRange() }.semantics { contentDescription = rangeDesc },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(rangeText, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, softWrap = false,
                        modifier = Modifier.fitRound(fade = false).background(Color(0xCC000000), RoundedCornerShape(12.dp))
                            .padding(horizontal = 7.dp, vertical = 5.dp))
                }
            }
        }
        if (rangeNm != null && (onRange == null || !shown)) {
            Box(Modifier.align(RANGE_AT).widthIn(min = 60.dp).height(48.dp), contentAlignment = Alignment.Center) {
                Text(rangeText, color = Color.White, fontSize = 11.sp, maxLines = 1, softWrap = false, modifier = Modifier.fitRound(fade = false).plate())
            }
        }
        // The chart: which layer the watch draws (LayerPicker).
        if (onLayers != null) AnimatedVisibility(shown, Modifier.align(LAYERS_AT), enter = fadeIn(), exit = fadeOut()) {
            val layersDesc = stringResource(R.string.layers)
            Box(
                Modifier.size(48.dp)
                    .clickable { poke(); onLayers() }.semantics { contentDescription = layersDesc },
                contentAlignment = Alignment.Center,
            ) {
                Canvas(Modifier.size(34.dp)) { drawLayersIcon() }
            }
        }
        // North-up / track-up, opposite the layers button. North-up shows an "N" on the selected blue.
        if (onToggleOrientation != null) AnimatedVisibility(shown, Modifier.align(ORIENTATION_AT), enter = fadeIn(), exit = fadeOut()) {
            val orientationDesc = stringResource(if (northUp) R.string.track_up else R.string.north_up)
            Box(
                Modifier.size(48.dp)
                    .clickable { poke(); onToggleOrientation() }
                    .semantics { contentDescription = orientationDesc },
                contentAlignment = Alignment.Center,
            ) {
                if (northUp) {
                    Box(Modifier.size(34.dp).background(SelectedBlue, androidx.compose.foundation.shape.CircleShape),
                        contentAlignment = Alignment.Center) {
                        Text("N", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                } else {
                    Canvas(Modifier.size(34.dp)) { drawOrientationIcon() }
                }
            }
        }
        // Moved by hand: back to following. Never faded -- it is the only way back.
        if (pan != null) {
            val recenterDesc = stringResource(R.string.recenter)
            Box(
                Modifier.align(RECENTER_AT).size(48.dp)
                    .clickable(onClick = onRecenter).semantics { contentDescription = recenterDesc },
                contentAlignment = Alignment.Center,
            ) {
                Canvas(Modifier.size(34.dp)) {
                    val c = center
                    drawCircle(Color(0xCC000000), radius = size.minDimension / 2)
                    drawCircle(Color.White, radius = size.minDimension * 0.22f, center = c, style = Stroke(width = 3f))
                    drawCircle(Color.White, radius = 3.5f, center = c)
                }
            }
        }
        // On to the next page (the card), at the bottom corner (the left in Hebrew, where the pages
        // run the other way). It fades with the other buttons (asked: "hide the > button like
        // others are hidden"); a tap on the map brings them all back, and the next-waypoint pill
        // below also opens the card.
        val rtl = androidx.compose.ui.platform.LocalLayoutDirection.current == androidx.compose.ui.unit.LayoutDirection.Rtl
        if (onNext != null) AnimatedVisibility(shown, Modifier.align(NEXT_AT), enter = fadeIn(), exit = fadeOut()) {
            PageChevron(forward = true, rtl = rtl, desc = stringResource(R.string.next_page),
                modifier = Modifier) { poke(); onNext() }
        }
        // Bottom: the next waypoint (or off route / no position, or the watch's own GS and
        // altitude); tap for the card.
        val (bottom, warn) = when {
            live?.offRoute == true -> stringResource(R.string.off_route) to true
            live?.next != null -> (Fmt.name(live.next.name) + "  " + Fmt.distNm(live.next.distNm) + " " + stringResource(R.string.unit_nm)) to false
            live != null -> stringResource(R.string.no_route) to false
            own != null -> Fmt.name(stringResource(R.string.gs) + " " + (own.gs?.toString() ?: "--") + " " + stringResource(R.string.unit_kt) +
                "  " + (own.alt?.toString() ?: "--") + " " + stringResource(R.string.unit_ft)) to false
            else -> stringResource(R.string.no_fix) to true
        }
        Text(
            bottom, color = if (warn) Warn else Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp).fitRound(fade = false).clickable(onClick = onCard).plate().fitWidth(),
        )
        // The credit the tile server's terms ask for (OpenStreetMap, Esri), under the label.
        if (tiles != null) ChartLayer.credit(layer)?.let {
            Text(it, color = Color(0xCCFFFFFF), fontSize = 8.sp,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 7.dp).fitRound(fade = false))
        }
    }
}

// The track and the time on this leg, curved along the top of the glass, so the chart under it stays
// clear (asked: "move text outside of center of screen"). Between the two top buttons, which leave
// it TOP_SWEEP degrees.
@Composable
private fun TopRim(text: String) {
    // Smaller where the words are longer than their arc (a large font, a long leg), not cut.
    val width = androidx.compose.ui.text.rememberTextMeasurer().measure(text,
        androidx.wear.compose.material3.LocalTextStyle.current.merge(androidx.compose.ui.text.TextStyle(fontSize = 11.sp)), maxLines = 1).size
    val screen = androidx.compose.ui.platform.LocalConfiguration.current
    val radius = with(androidx.compose.ui.platform.LocalDensity.current) { minOf(screen.screenWidthDp, screen.screenHeightDp).dp.toPx() / 2 - 3.dp.toPx() }
    val size = 11.sp * rimTextScale(width.width.toFloat(), width.height.toFloat(), radius)
    CurvedLayout(Modifier.fillMaxSize().padding(2.dp).clearAndSetSemantics {}, anchor = 270f) {
        curvedText(text, color = Color.White, fontSize = size, maxSweepAngle = TOP_SWEEP, overflow = TextOverflow.Ellipsis,
            modifier = CurvedModifier.background(Color(0xCC000000), StrokeCap.Round).padding(1.dp))
    }
}

// Where the buttons sit: out at the round screen's rim, so the middle of the chart stays clear
// (asked: "push them to the outer of the screen"). Biases, not paddings, so a 34-dp disc in its
// 48-dp tap box just clears the rim on a 192-dp and a 228-dp watch alike; the bottom pair stays
// above the label. Start and end swap in Hebrew, with the pages.
private val ORIENTATION_AT = BiasAlignment(-0.83f, -0.66f)
private val LAYERS_AT = BiasAlignment(0.83f, -0.66f)
private val NEXT_AT = BiasAlignment(0.92f, 0.45f)
private val RANGE_AT = BiasAlignment(-0.76f, 0.45f)
private val RECENTER_AT = BiasAlignment(-1f, -0.07f)

// A chevron on a dark disc: forward points the way the pages run (right; left in Hebrew).
@Composable
private fun PageChevron(forward: Boolean, rtl: Boolean, desc: String, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier.size(48.dp).clickable(onClick = onClick).semantics { contentDescription = desc },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.size(34.dp)) {
            drawCircle(Color(0xCC000000), radius = size.minDimension / 2)
            val w = size.width; val h = size.height
            val dir = if (forward != rtl) 1f else -1f
            val p = Path().apply {
                moveTo(w / 2 - dir * w * 0.1f, h * 0.3f)
                lineTo(w / 2 + dir * w * 0.12f, h / 2)
                lineTo(w / 2 - dir * w * 0.1f, h * 0.7f)
            }
            drawPath(p, Color.White, style = Stroke(width = 4f, cap = androidx.compose.ui.graphics.StrokeCap.Round,
                join = androidx.compose.ui.graphics.StrokeJoin.Round))
        }
    }
}

// Two stacked sheets on a dark disc: the usual "layers" sign.
private fun DrawScope.drawLayersIcon() {
    val w = size.width
    val h = size.height
    drawCircle(Color(0xCC000000), radius = size.minDimension / 2)
    fun sheet(dy: Float, fill: Color) {
        val p = Path().apply {
            moveTo(w * 0.5f, h * 0.28f + dy)
            lineTo(w * 0.78f, h * 0.42f + dy)
            lineTo(w * 0.5f, h * 0.56f + dy)
            lineTo(w * 0.22f, h * 0.42f + dy)
            close()
        }
        drawPath(p, fill)
        drawPath(p, Color.White, style = Stroke(width = 2.5f))
    }
    sheet(h * 0.16f, Color(0xFF2A2A2A))
    sheet(0f, Color(0xFF555555))
}

// Track-up: an arrow pointing up on a dark disc (the map turns with the aircraft).
private fun DrawScope.drawOrientationIcon() {
    val c = center
    drawCircle(Color(0xCC000000), radius = size.minDimension / 2)
    val p = Path().apply {
        moveTo(c.x, size.height * 0.2f)
        lineTo(size.width * 0.72f, size.height * 0.75f)
        lineTo(c.x, size.height * 0.61f)
        lineTo(size.width * 0.28f, size.height * 0.75f)
        close()
    }
    drawPath(p, Color.White)
}

private fun Modifier.plate() = this.background(Color(0xCC000000), RoundedCornerShape(8.dp)).padding(horizontal = 6.dp, vertical = 1.dp)

// A chart tile pixel takes this many screen pixels: the chart's print stays readable on a dense
// watch screen (1:1 it is under a millimetre high).
internal fun tileScaleFor(density: Float): Float = (density / 1.25f).coerceIn(1f, 2.5f)

internal fun tilesInView(lat: Double, lng: Double, radiusPx: Float, tileScale: Float, rangeNm: Double, layer: String): Set<TileKey> {
    val pxPerNm = MapProjection.pxPerNmForRange(rangeNm, radiusPx)
    val z = TileMath.zoomFor(pxPerNm, lat, tileScale, layer)
    // The face's radius in world pixels at this zoom (any rotation fits inside it).
    val r = radiusPx / pxPerNm / TileMath.nmPerWorldPx(lat, z)
    return TileMath.tilesAround(lat, lng, z, r, layer)
}

private val tilePaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)

private fun DrawScope.drawMap(subject: MapSubject, route: RouteState?, nextIdx: Int, tiles: TileSource?, inView: Set<TileKey>, rangeNm: Double, northUp: Boolean) {
    // The look the phone sent (the gist's watch* tunables); its defaults with no route yet.
    val st = route?.style ?: RouteStyle()
    val cx = size.width / 2
    val cy = size.height / 2
    val radius = min(cx, cy)
    val proj = MapProjection(subject.lat, subject.lng, subject.trackTrue, MapProjection.pxPerNmForRange(rangeNm, radius), cx, cy, northUp)

    // The chart: each tile mapped by three of its corners onto the track-up face.
    if (tiles != null) {
        val m = Matrix()
        val src = floatArrayOf(0f, 0f, TILE_F, 0f, 0f, TILE_F)
        drawIntoCanvas { c ->
            for (k in inView) {
                // This tile, or the piece of the nearest coarser one here that covers its ground.
                var img = tiles.get(k)
                var piece: Triple<Float, Float, Float>? = null
                if (img == null) {
                    for (up in 1..TileMath.FALLBACK_LEVELS) {
                        if (k.z - up < TileMath.MIN_ZOOM) break
                        val p = tiles.get(TileMath.ancestor(k, up)) ?: continue
                        img = p
                        piece = TileMath.pieceOf(k, up, p.width)
                        break
                    }
                }
                if (img == null) continue
                val (aLat, aLng) = TileMath.cornerLatLng(k.z, k.x, k.y)
                val (bLat, bLng) = TileMath.cornerLatLng(k.z, k.x + 1, k.y)
                val (dLat, dLng) = TileMath.cornerLatLng(k.z, k.x, k.y + 1)
                val a = proj.toScreen(aLat, aLng)
                val b = proj.toScreen(bLat, bLng)
                val d = proj.toScreen(dLat, dLng)
                val bmp = img.asAndroidBitmap()
                val (l, t, sz) = piece ?: Triple(0f, 0f, bmp.width.toFloat())
                src[0] = l; src[1] = t; src[2] = l + sz; src[3] = t; src[4] = l; src[5] = t + sz
                m.setPolyToPoly(src, 0, floatArrayOf(a.first, a.second, b.first, b.second, d.first, d.second), 0, 3)
                c.nativeCanvas.drawBitmap(bmp, m, tilePaint)
            }
        }
        // Dimmed a little: the route and the aircraft must stand out from a busy chart.
        drawRect(Color.Black.copy(alpha = st.chartDim))
    }

    // Range ring at the zoom's fit distance: a sense of scale without numbers.
    drawCircle(if (tiles != null) Color(0x66000000) else Color(0x33FFFFFF), radius = radius * 0.7f, center = Offset(cx, cy), style = Stroke(width = 1.5f))

    val pts = route?.points.orEmpty().map { proj.toScreen(it.lat, it.lng) }
    if (pts.size >= 2) {
        val line = Path().apply {
            moveTo(pts[0].first, pts[0].second)
            for (i in 1 until pts.size) lineTo(pts[i].first, pts[i].second)
        }
        drawPath(line, Color(st.routeColor), style = Stroke(width = st.routeWidthPx, cap = StrokeCap.Round))
    }
    // Every waypoint: a dot inside a dark ring, wider than the line, so it shows on the line it
    // sits on. The next one: its own colour, with a ring round it.
    pts.forEachIndexed { i, (x, y) ->
        if (i == nextIdx) {
            drawCircle(Color(st.nextWaypointColor), radius = st.nextWaypointRadiusPx, center = Offset(x, y))
            drawCircle(Color(st.nextRingColor), radius = st.nextWaypointRadiusPx + 4f, center = Offset(x, y), style = Stroke(width = 3f))
        } else {
            if (st.waypointOutlinePx > 0f) {
                drawCircle(Color(st.waypointOutlineColor), radius = st.waypointRadiusPx + st.waypointOutlinePx, center = Offset(x, y))
            }
            drawCircle(Color(st.waypointColor), radius = st.waypointRadiusPx, center = Offset(x, y))
        }
    }

    // The aircraft: pointing up when the map turns with its track, along its track when north-up.
    // The app's own blue with a white halo. At the centre unless the map was dragged; none while
    // browsing.
    if (!subject.ownship || subject.ownLat == null || subject.ownLng == null) return
    val (ox, oy) = proj.toScreen(subject.ownLat, subject.ownLng)
    val s = radius * 0.11f
    val own = Path().apply {
        moveTo(ox, oy - s)
        lineTo(ox + s * 0.75f, oy + s * 0.8f)
        lineTo(ox, oy + s * 0.4f)
        lineTo(ox - s * 0.75f, oy + s * 0.8f)
        close()
    }
    rotate(MapProjection.ownshipRotation(subject.trackTrue, northUp), pivot = Offset(ox, oy)) {
        drawPath(own, Halo, style = Stroke(width = 5f))
        drawPath(own, Color(st.ownshipColor))
    }
}

// This watch's own magnetic variation at a fix (M = T + magVar, so east declination is negative),
// for a true track from its GPS when the phone has never sent one. null if the model is not
// available: the track then stays true rather than showing a guessed magnetic figure.
internal fun ownMagVar(f: org.supino.navaid.wear.OwnFix): Double? = try {
    -android.hardware.GeomagneticField(f.lat.toFloat(), f.lng.toFloat(),
        ((f.alt ?: 0) / 3.28084).toFloat(), f.at).declination.toDouble()
} catch (e: RuntimeException) {
    null
}
