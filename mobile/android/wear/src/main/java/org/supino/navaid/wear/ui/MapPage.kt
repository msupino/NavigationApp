package org.supino.navaid.wear.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import androidx.wear.compose.material3.Text
import org.supino.navaid.wear.Fmt
import org.supino.navaid.wear.MapProjection
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.R
import org.supino.navaid.wear.RouteState
import kotlin.math.min

// Page 2, the map: the route around the aircraft, track-up, zoomed so the next waypoint sits near
// the edge. No chart underneath -- lines and points only, readable at a glance on a small face.
@Composable
internal fun MapPage(view: View, route: RouteState?) {
    if (view !is View.Live) {
        NavCard(view)
        return
    }
    val nav = view.nav
    val desc = stringResource(R.string.map_desc)
    Box(Modifier.fillMaxSize()) {
        Canvas(Modifier.fillMaxSize().semantics { contentDescription = desc }) {
            drawMap(nav, route)
        }
        // Track on top, where it points (track-up); the next waypoint and its distance at the bottom.
        Text(
            Fmt.heading(nav.trkMag) + "°",
            color = Dim, fontSize = 12.sp,
            modifier = Modifier.align(Alignment.TopCenter).padding(top = 8.dp),
        )
        nav.next?.let { n ->
            Text(
                Fmt.name(n.name) + "  " + Fmt.distNm(n.distNm) + " " + stringResource(R.string.unit_nm),
                color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp),
            )
        }
    }
}

private fun DrawScope.drawMap(nav: NavState, route: RouteState?) {
    val lat = nav.lat ?: return
    val lng = nav.lng ?: return
    val cx = size.width / 2
    val cy = size.height / 2
    val radius = min(cx, cy)
    val proj = MapProjection(lat, lng, nav.trkTrue, MapProjection.pxPerNmFor(nav.next?.distNm, radius), cx, cy)

    // Range ring at the zoom's fit distance: a sense of scale without numbers.
    drawCircle(Color(0x33FFFFFF), radius = radius * 0.7f, center = Offset(cx, cy), style = Stroke(width = 1.5f))

    val pts = route?.points.orEmpty().map { proj.toScreen(it.lat, it.lng) }
    if (pts.size >= 2) {
        val line = Path().apply {
            moveTo(pts[0].first, pts[0].second)
            for (i in 1 until pts.size) lineTo(pts[i].first, pts[i].second)
        }
        drawPath(line, RouteMagenta, style = Stroke(width = 5f, cap = StrokeCap.Round))
    }
    val nextIdx = nav.next?.idx ?: -1
    pts.forEachIndexed { i, (x, y) ->
        val isNext = i == nextIdx
        drawCircle(if (isNext) Color.White else RouteMagenta, radius = if (isNext) 9f else 6f, center = Offset(x, y))
        if (isNext) drawCircle(RouteMagenta, radius = 13f, center = Offset(x, y), style = Stroke(width = 3f))
    }

    // Ownship at the centre, pointing up (track-up): the app's own blue with a white halo.
    val s = radius * 0.11f
    val own = Path().apply {
        moveTo(cx, cy - s)
        lineTo(cx + s * 0.75f, cy + s * 0.8f)
        lineTo(cx, cy + s * 0.4f)
        lineTo(cx - s * 0.75f, cy + s * 0.8f)
        close()
    }
    drawPath(own, Halo, style = Stroke(width = 5f))
    drawPath(own, OwnshipBlue)
}

