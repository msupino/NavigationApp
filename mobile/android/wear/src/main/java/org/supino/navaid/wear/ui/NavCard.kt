package org.supino.navaid.wear.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.Text
import org.supino.navaid.wear.Fmt
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.R

// Page 1, the at-a-glance card: an arrow toward the next waypoint (relative to the track: straight
// up = dead ahead), its name, the distance, then ETE and GS; altitude and destination below.
@Composable
internal fun NavCard(view: View) {
    when (view) {
        View.Waiting -> Message(stringResource(R.string.waiting))
        View.Stale -> Message(stringResource(R.string.stale), Warn)
        View.NoFix -> Message(stringResource(R.string.no_fix), Warn)
        is View.Live -> LiveCard(view.nav)
    }
}

@Composable
internal fun Message(text: String, color: Color = Dim) {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        Text(text, color = color, fontSize = 16.sp, textAlign = TextAlign.Center)
    }
}

// A fixed glance layout whose figures are already large (the distance is 32 sp): at the watch's
// larger font sizes its bottom lines ran off the round face, so it does not grow past 1.0. The
// message screens and the map keep the full font size.
@Composable
private fun LiveCard(nav: NavState) {
    val d = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = minOf(d.fontScale, 1f))) {
        LiveCardBody(nav)
    }
}

@Composable
private fun LiveCardBody(nav: NavState) {
    val next = nav.next
    Column(
        // Extra room at the bottom: the page dots sit there.
        Modifier.fillMaxSize().padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        // The arrow is relative to the track; the track itself is on the map page.
        if (next == null) {
            Text(stringResource(R.string.no_route), color = Dim, fontSize = 18.sp)
            Spacer(Modifier.height(8.dp))
            Figures(nav)
            return@Column
        }
        val rel = next.brgMag?.let { Fmt.relativeBearing(it, nav.trkMag) }
        val arrowDesc = stringResource(R.string.arrow_desc, next.name, rel ?: 0)
        Arrow(rel, Modifier.size(36.dp).semantics { contentDescription = arrowDesc })
        Text(
            next.name, color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Row(verticalAlignment = Alignment.Bottom) {
            Text(Fmt.distNm(next.distNm), color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(4.dp))
            Text(stringResource(R.string.unit_nm), color = Dim, fontSize = 14.sp, modifier = Modifier.padding(bottom = 6.dp))
        }
        Text(
            stringResource(R.string.ete) + " " + Fmt.ete(next.eteSec) + "   " + Fmt.heading(next.brgMag) + "°",
            color = Color.White, fontSize = 15.sp,
        )
        Spacer(Modifier.height(2.dp))
        Figures(nav)
    }
}

// GS and altitude, then the destination.
@Composable
private fun Figures(nav: NavState) {
    Text(
        stringResource(R.string.gs) + " " + (nav.gs?.toString() ?: "--") + " " + stringResource(R.string.unit_kt) +
            "   " + (nav.alt?.toString() ?: "--") + " " + stringResource(R.string.unit_ft),
        color = Dim, fontSize = 13.sp,
    )
    nav.dest?.let { d ->
        Text(
            stringResource(R.string.dest) + " " + Fmt.name(d.name) + " " + Fmt.distNm(d.distNm) + " · " + Fmt.ete(d.eteSec),
            color = Dim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

// An arrow pointing `rel` degrees right of straight up. Unknown bearing: a ring, no direction.
@Composable
private fun Arrow(rel: Int?, modifier: Modifier) {
    Canvas(modifier.rotate((rel ?: 0).toFloat())) {
        val w = size.width
        val h = size.height
        if (rel == null) {
            drawCircle(Dim, radius = w / 3, style = Stroke(width = 3f))
            return@Canvas
        }
        val p = Path().apply {
            moveTo(w / 2, 0f)
            lineTo(w * 0.9f, h * 0.85f)
            lineTo(w / 2, h * 0.65f)
            lineTo(w * 0.1f, h * 0.85f)
            close()
        }
        drawPath(p, RouteMagenta)
        drawPath(p, Halo, style = Stroke(width = 2f))
    }
}
