package org.supino.navaid.wear.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import app.cash.paparazzi.Snapshot
import app.cash.paparazzi.SnapshotHandler
import com.android.resources.Density
import com.android.resources.LayoutDirection
import com.android.resources.ScreenRound
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.OwnFix
import org.supino.navaid.wear.R
import org.supino.navaid.wear.TileKey
import org.supino.navaid.wear.TileSource

// Google Play rejected 1.50 (Wear App Quality, watch shapes): the Divert list's rows ran off a round
// screen's edge. Every page, at rest and scrolled, on the smallest and a large watch, in English and
// Hebrew: nothing may be drawn outside the round glass. Rendered on a SQUARE screen of the same
// size, so what the glass would cut off is still in the picture to be found.
// Rejected again on Dec 28 ("Texts are cut off when a large font size is selected"): the same pages
// at the largest font, where no text may be cut short, by its own box or by the screen.
@RunWith(Parameterized::class)
class RoundFitTest(private val px: Int, private val he: Boolean, private val font: Float) {
    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "{0}px he={1} font={2}")
        fun sizes() = listOf(1f, LARGEST).flatMap { font ->
            listOf(384, 456).flatMap { px -> listOf(false, true).map { he -> arrayOf<Any>(px, he, font) } }
        }
        // Past Wear OS's own largest (1.24), for the makers that go further.
        private const val LARGEST = 1.3f
        private const val LIT = 24
    }

    private val outside = mutableListOf<String>()
    private val handler = object : SnapshotHandler {
        // A proxy: the frame is a java.awt image, a class Android's own library (and so this
        // compiler) does not have.
        override fun newFrameHandler(snapshot: Snapshot, frameCount: Int, fps: Int): SnapshotHandler.FrameHandler {
            val type = SnapshotHandler.FrameHandler::class.java
            return java.lang.reflect.Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, args ->
                if (method.name == "handle") {
                    val n = countOutside(args[0])
                    if (n > 0) outside += "${snapshot.name}: $n px"
                }
                null
            } as SnapshotHandler.FrameHandler
        }
        override fun close() {}
    }

    @get:Rule
    val paparazzi = Paparazzi(
        deviceConfig = DeviceConfig.WEAR_OS_SMALL_ROUND.copy(
            screenWidth = px, screenHeight = px, density = Density.XHIGH, xdpi = 320, ydpi = 320,
            screenRound = ScreenRound.NOTROUND, fontScale = font,
            locale = if (he) "iw" else null, layoutDirection = if (he) LayoutDirection.RTL else LayoutDirection.LTR,
        ),
        snapshotHandler = handler,
    )

    // Lit pixels beyond the glass. The scroll bar's strip at either side is left out: on a round
    // screen the library curves it along the edge, on this square one it is straight.
    private fun countOutside(im: Any): Int {
        val int = Int::class.javaPrimitiveType
        val w = im.javaClass.getMethod("getWidth").invoke(im) as Int
        val h = im.javaClass.getMethod("getHeight").invoke(im) as Int
        val rgb = im.javaClass.getMethod("getRGB", int, int, int, int, IntArray::class.java, int, int)
            .invoke(im, 0, 0, w, h, null, 0, w) as IntArray
        assertTrue("A blank picture proves nothing", rgb.any { lit(it) })
        val r = w / 2.0
        var n = 0
        for (y in 0 until h) for (x in w / 14 until w - w / 14) {
            val dx = x + 0.5 - r
            val dy = y + 0.5 - r
            if (dx * dx + dy * dy > r * r && lit(rgb[y * w + x])) n++
        }
        return n
    }
    private fun lit(p: Int) = ((p shr 16) and 255) > LIT || ((p shr 8) and 255) > LIT || (p and 255) > LIT

    private val now = 1_765_457_063_000L
    private val nav = NavState(
        fix = true, t = now, lat = 32.205, lng = 34.880, trkTrue = 58, trkMag = 53, gs = 98, alt = 12480,
        next = NavState.Target("KIRYAT SHMONA", 125.0, brgMag = 61, eteSec = 187, idx = 11, etaUtc = now + 187_000),
        dest = NavState.Target("KIRYAT SHMONA", 124.6, brgMag = null, eteSec = 9030, etaUtc = now + 9_030_000),
        count = 13, altPlan = 12500, legStartAt = now - 4_030_000,
        cdi = NavState.Cdi(53, 58, 0.42),
        freq = NavState.Freq("122.20", "120.50", "KIRYAT SHMONA"),
        destFreq = NavState.DestFreq("118.40", "132.50"),
        wx = NavState.Wx(275, 12, 22, 8.0, 1200, "26", 6, "L", true, 35),
        nearest = listOf(
            NavState.Field("LLFK", "פיק", 303, 2585.0, null),
            NavState.Field("LLIB", "ראש פינה", 303, 2596.0, null),
            NavState.Field("LLKS", "קרית שמונה", 303, 2599.0, 1010),
        ),
        flight = NavState.Flight(now - 42 * 60_000L, null),
        log = listOf(NavState.LogEntry(now - 86_400_000L, now - 82_000_000L, "LLHZ", "LLMG")),
        fuel = NavState.Fuel(30, now + 18 * 60_000L),
        airspace = NavState.Airspace("LLP172 KIRYAT", "prohibited", 95, true),
    )
    private val live = View.Live(nav, null, now)
    private val noTiles = object : TileSource {
        override val version = MutableStateFlow(0)
        override fun want(keys: Collection<TileKey>) {}
        override fun get(key: TileKey): androidx.compose.ui.graphics.ImageBitmap? = null
    }
    // scrolled: a page that scrolls may have text above or below the screen, never beside it.
    private fun shoot(name: String, scrolled: Boolean = false, content: @Composable () -> Unit) = paparazzi.snapshot(name) {
        val root = LocalView.current as RootForTest
        Box(Modifier.fillMaxSize().drawWithContent {
            drawContent()
            findCut(name, scrolled, root.semanticsOwner.unmergedRootSemanticsNode)
        }) { NavAidTheme { content() } }
    }
    private val cut = mutableSetOf<String>()
    private var texts = 0
    private fun findCut(name: String, scrolled: Boolean, node: SemanticsNode) {
        val found = mutableListOf<TextLayoutResult>()
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(found)
        found.forEach { t ->
            texts++
            val at = node.layoutInfo.coordinates
            val box = at.findRootCoordinates().localBoundingBoxOf(at, clipBounds = false)
            val short = t.hasVisualOverflow || (0 until t.lineCount).any { t.isLineEllipsized(it) }
            val off = box.left < -1 || box.right > px + 1 || (!scrolled && (box.top < -1 || box.bottom > px + 1))
            if (short || off) cut += "$name: \"${t.layoutInput.text}\""
        }
        node.children.forEach { findCut(name, scrolled, it) }
    }
    private fun allInside() {
        assertTrue("Drawn outside the round screen: $outside", outside.isEmpty())
        assertTrue("No text was looked at", texts > 0)
        assertTrue("Text cut short: $cut", cut.isEmpty())
    }
    private val scrolls = listOf(0, 40, 90, 150, 10_000)

    @Test fun divertList() {
        scrolls.forEach { s -> shoot("divert $s", scrolled = true) { NearestPage(live, ScrollState(s)) } }
        allInside()
    }
    @Test fun chartList() {
        scrolls.forEach { s -> shoot("charts $s", scrolled = true) { LayerPicker(null, ScrollState(s)) {} } }
        allInside()
    }
    @Test fun infoPage() {
        scrolls.forEach { s -> shoot("info $s", scrolled = true) { InfoPage(live, ScrollState(s)) } }
        allInside()
    }
    @Test fun cards() {
        shoot("card") { NavCard(live) }
        shoot("card late") { NavCard(View.Live(nav, 34, now)) }
        shoot("off route") { NavCard(View.Live(nav.copy(offRoute = true), null, now)) }
        shoot("needle") { CdiPage(live) }
        shoot("waiting") { NavCard(View.Waiting) }
        shoot("locating") { NavCard(View.Locating(true)) }
        shoot("no route") { NavCard(View.NoRoute) }
        shoot("no route, phone connected") { NavCard(View.Live(nav.copy(next = null, dest = null, flight = null))) }
        shoot("no route, needle, phone connected") { CdiPage(View.Live(nav.copy(next = null, dest = null, cdi = null))) }
        shoot("no route, needle") { CdiPage(View.NoRoute) }
        shoot("no route, info") { InfoPage(View.NoRoute) }
        shoot("no route, nearest") { NearestPage(View.NoRoute) }
        shoot("no data") { NavCard(View.Gone) }
        shoot("no position") { NavCard(View.NoFix) }
        shoot("divert?") { DivertConfirm(nav.nearest[2], {}, {}) }
        allInside()
    }
    @Test fun bands() {
        shoot("alert") {
            Box(Modifier.fillMaxSize()) {
                AlertBanner(NavState.Alert(4, now, "airspace", "LLP172 KIRYAT", sec = 95), Modifier.align(Alignment.TopCenter))
            }
        }
        shoot("note") {
            Box(Modifier.fillMaxSize()) { Note(stringResource(R.string.phone_unreachable), Modifier.align(Alignment.BottomCenter)) }
        }
        allInside()
    }
    // The labels and buttons over the map; no route and no tiles, which rightly fill the glass.
    @Test fun mapLabels() {
        val own = OwnFix(32.205, 34.880, 58, 95, 12400, now)
        listOf("live" to live, "own" to View.Waiting).forEach { (name, v) ->
            shoot("map $name") {
                MapPage(v, null, noTiles, own = own, layer = "OSM", rangeNm = 1.5, pan = Pair(32.21, 34.89), onLayers = {},
                    onToggleOrientation = {}, onRange = {}, onNext = {}, onToggleMagnetic = {})
            }
        }
        allInside()
    }
}
