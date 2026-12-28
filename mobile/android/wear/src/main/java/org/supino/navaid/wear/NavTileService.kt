package org.supino.navaid.wear

import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.sp
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.ListenableFuture

// One swipe from the watch face: the next waypoint, distance and bearing, ETE and ETA, GS and
// altitude -- or "Off route". With no flight, the home base at a glance (HomeGlance: open or
// closed, wind and ceiling, new NOTAMs) -- or "No data from phone" before the phone has sent one.
// A late picture is dimmed under its age. NavAid's logo on top (ic_navaid_logo), as on its face.
// Redrawn on every picture (NavListenerService); tap opens the app.
class NavTileService : TileService() {
    override fun onTileRequest(request: RequestBuilders.TileRequest): ListenableFuture<TileBuilders.Tile> =
        CallbackToFutureAdapter.getFuture { c ->
            c.set(TileBuilders.Tile.Builder()
                .setResourcesVersion(RES)
                // Fallback for the ETE countdown and the age between pictures.
                .setFreshnessIntervalMillis(10_000)
                .setTileTimeline(TimelineBuilders.Timeline.fromLayoutElement(layout()))
                .build())
            "navaid-tile"
        }

    override fun onTileResourcesRequest(request: RequestBuilders.ResourcesRequest): ListenableFuture<ResourceBuilders.Resources> =
        CallbackToFutureAdapter.getFuture { c ->
            c.set(ResourceBuilders.Resources.Builder().setVersion(RES)
                .addIdToImageMapping(LOGO, ResourceBuilders.ImageResource.Builder()
                    .setAndroidResourceByResId(ResourceBuilders.AndroidImageResourceByResId.Builder()
                        .setResourceId(R.drawable.ic_navaid_logo).build())
                    .build())
                .build())
            "navaid-tile-res"
        }

    private fun lines(g: Glance?): List<Pair<String, Float>> {
        if (g == null) return listOf(getString(R.string.no_data) to 15f)
        val out = mutableListOf<Pair<String, Float>>()
        g.ageSec?.let { out += getString(R.string.age, it) to 13f }
        if (g.offRoute) out += getString(R.string.off_route) to 18f
        else {
            out += Fmt.name(g.name.orEmpty()) to 16f
            out += Fmt.name(Fmt.distNm(g.distNm ?: 0.0) + " " + getString(R.string.unit_nm) + "  " + Fmt.heading(g.brgMag) + "°") to 22f
            out += Fmt.name(getString(R.string.ete) + " " + Fmt.ete(g.eteSec) + "  " + Fmt.zulu(g.etaUtc)) to 14f
        }
        out += Fmt.name(getString(R.string.gs) + " " + (g.gs?.toString() ?: "--") + " " + getString(R.string.unit_kt) +
            "  " + (g.alt?.toString() ?: "--") + " " + getString(R.string.unit_ft)) to 13f
        return out
    }

    private fun homeLines(h: HomeGlance.Home): List<Triple<String, Float, Int>> =
        HomeGlance.lines(h).map { l ->
            when (l.tone) {
                HomeGlance.Tone.TITLE -> Triple(l.text, 16f, 0xFFFFFFFF.toInt())
                HomeGlance.Tone.OPEN -> Triple(l.text, 15f, 0xFF8BD88F.toInt())
                HomeGlance.Tone.CLOSED -> Triple(l.text, 15f, 0xFFFF8A80.toInt())
                HomeGlance.Tone.UNKNOWN -> Triple(l.text, 14f, 0xFFB0B8C4.toInt())
                HomeGlance.Tone.TEXT -> Triple(l.text, 13f, 0xFFE3E7EC.toInt())
                HomeGlance.Tone.WARN -> Triple(l.text, 13f, 0xFFFFB300.toInt())
                HomeGlance.Tone.DIM -> Triple(l.text, 12f, 0xFF8A8A8A.toInt())
            }
        }

    private fun layout(): LayoutElementBuilders.LayoutElement {
        val g = NavStore.glance(this)
        val home = if (g == null) HomeStore.read(this) else null
        val late = g?.ageSec != null
        val col = LayoutElementBuilders.Column.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .setModifiers(ModifiersBuilders.Modifiers.Builder()
                .setClickable(ModifiersBuilders.Clickable.Builder()
                    .setId("open")
                    .setOnClick(ActionBuilders.LaunchAction.Builder()
                        .setAndroidActivity(ActionBuilders.AndroidActivity.Builder()
                            .setPackageName(packageName)
                            .setClassName(MainActivity::class.java.name)
                            .build())
                        .build())
                    .build())
                .build())
        val rows = if (home != null) homeLines(home) else lines(g).mapIndexed { i, (text, size) ->
            val color = when {
                g == null || (late && i == 0) || (g.offRoute && i == (if (late) 1 else 0)) -> 0xFFFFB300.toInt()
                late -> 0xFF8A8A8A.toInt()
                else -> 0xFFFFFFFF.toInt()
            }
            Triple(text, size, color)
        }
        col.addContent(LayoutElementBuilders.Image.Builder()
            .setResourceId(LOGO).setWidth(dp(24f)).setHeight(dp(24f)).build())
        col.addContent(LayoutElementBuilders.Spacer.Builder().setHeight(dp(4f)).build())
        val screen = resources.configuration
        val paint = android.graphics.Paint()
        val sizes = TileFit.sizes(rows.map { it.second }, 28f, screen.fontScale, minOf(screen.screenWidthDp, screen.screenHeightDp).toFloat()) { i, dp ->
            paint.textSize = dp
            paint.measureText(rows[i].first) * 1.05f // the tile's own font may run a little wider
        }
        rows.forEachIndexed { i, (text, _, color) ->
            col.addContent(LayoutElementBuilders.Text.Builder()
                .setText(text)
                .setMaxLines(1)
                .setFontStyle(LayoutElementBuilders.FontStyle.Builder().setSize(sp(sizes[i])).setColor(argb(color)).build())
                .build())
        }
        return LayoutElementBuilders.Box.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
            .addContent(col.build())
            .build()
    }

    // RES changes whenever the images do, so the watch fetches them again.
    private companion object { const val RES = "2"; const val LOGO = "logo" }
}
