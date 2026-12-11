package org.supino.navaid.wear

import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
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
// altitude -- or "Off route", or "No data from phone". A late picture is dimmed under its age.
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
            c.set(ResourceBuilders.Resources.Builder().setVersion(RES).build())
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

    private fun layout(): LayoutElementBuilders.LayoutElement {
        val g = NavStore.glance(this)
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
        lines(g).forEachIndexed { i, (text, size) ->
            val color = when {
                g == null || (late && i == 0) || (g.offRoute && i == (if (late) 1 else 0)) -> 0xFFFFB300.toInt()
                late -> 0xFF8A8A8A.toInt()
                else -> 0xFFFFFFFF.toInt()
            }
            col.addContent(LayoutElementBuilders.Text.Builder()
                .setText(text)
                .setMaxLines(1)
                .setFontStyle(LayoutElementBuilders.FontStyle.Builder().setSize(sp(size)).setColor(argb(color)).build())
                .build())
        }
        return LayoutElementBuilders.Box.Builder()
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
            .addContent(col.build())
            .build()
    }

    private companion object { const val RES = "1" }
}
