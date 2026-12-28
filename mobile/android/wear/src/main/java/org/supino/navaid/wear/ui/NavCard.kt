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
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.Text
import org.supino.navaid.wear.Fmt
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.R

// Page 1, the at-a-glance card: an arrow toward the next waypoint (relative to the track: straight
// up = dead ahead), its name and number, the distance and bearing, ETE and ETA; GS, altitude (and
// the planned one) and the destination below. A late picture (20..60 s) is dimmed under its age;
// off route says so instead of pointing at a waypoint that may be behind.
@Composable
internal fun NavCard(view: View, magnetic: Boolean = true, onToggleMagnetic: (() -> Unit)? = null) {
    when (view) {
        View.Waiting -> Message(stringResource(R.string.waiting))
        View.Connecting -> LogoOnly()
        View.Gone -> Message(stringResource(R.string.no_data), Warn, stringResource(R.string.location_hint))
        View.NoFix -> Message(stringResource(R.string.no_fix), Warn, stringResource(R.string.location_hint))
        is View.Locating, View.NoRoute -> OwnGpsMessage(view)
        is View.Live -> LiveCard(view, magnetic, onToggleMagnetic)
    }
}

// The watch on its own GPS with no figures yet: looking for a position, or on the ground with no route.
// noRoute: what this page shows once there is one (asked: "add what each screen would show if a route is
// loaded").
@Composable
internal fun OwnGpsMessage(view: View, noRoute: Int = R.string.with_route_card) {
    if (view == View.NoRoute) Message(stringResource(R.string.no_route), hint = stringResource(noRoute))
    else Message(stringResource(R.string.locating), hint = if ((view as? View.Locating)?.long == true) stringResource(R.string.locating_hint) else null)
}

// Under "No route" on a page with other things to show: where to set one (asked).
@Composable
internal fun SetRoute() =
    Text(stringResource(R.string.set_route), color = Dim, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 4.dp))

@Composable
internal fun Message(text: String, color: Color = Dim, hint: String? = null) {
    Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
        // Measured at its full height, then shrunk as one if that is more than the glass holds: at
        // the watch's largest font the longer hints lost their last lines.
        Column(Modifier.wrapContentHeight(unbounded = true).fitRound(fade = false), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(text, color = color, fontSize = 16.sp, textAlign = TextAlign.Center)
            // What to do about it: the pages fill once the phone sends a position.
            if (hint != null) Text(hint, color = Dim, fontSize = 13.sp, textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 6.dp))
        }
    }
}

// A fixed glance layout whose figures are already large (the distance is 32 sp): at the watch's
// larger font sizes its bottom lines ran off the round face, so it does not grow past 1.0. The
// message screens and the map keep the full font size.
@Composable
private fun LiveCard(view: View.Live, magnetic: Boolean, onToggleMagnetic: (() -> Unit)?) {
    val d = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale = minOf(d.fontScale, 1f))) {
        Box(Modifier.fillMaxSize()) {
            view.ageSec?.let { age ->
                Text(
                    stringResource(R.string.age, age), color = Warn, fontSize = 12.sp,
                    modifier = Modifier.align(Alignment.TopCenter).padding(top = 6.dp).fitRound(fade = false),
                )
            }
            // Below the age line, and faded: these are the last known figures, not current ones.
            Box(Modifier.fillMaxSize().padding(top = if (view.ageSec != null) 16.dp else 0.dp).alpha(if (view.ageSec != null) 0.5f else 1f)) {
                LiveCardBody(view.nav, view.now, magnetic, onToggleMagnetic)
            }
        }
    }
}

@Composable
private fun LiveCardBody(nav: NavState, now: Long, magnetic: Boolean, onToggleMagnetic: (() -> Unit)?) {
    val next = nav.next
    Column(
        // Extra room at the bottom: the page dots sit there.
        Modifier.fillMaxSize().padding(start = 20.dp, end = 20.dp, top = 4.dp, bottom = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        if (nav.offRoute) {
            Text(stringResource(R.string.off_route), color = Warn, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            Figures(nav, now)
            return@Column
        }
        // The arrow is relative to the track; the track itself is on the map page.
        if (next == null && nav.dest == null && nav.airborne) {
            FreeFigures(nav, magnetic)
            return@Column
        }
        if (next == null) {
            Text(stringResource(R.string.no_route), color = Dim, fontSize = 18.sp)
            if (nav.dest == null) SetRoute()
            Spacer(Modifier.height(8.dp))
            Figures(nav, now)
            return@Column
        }
        val rel = next.brgMag?.let { Fmt.relativeBearing(it, nav.trkMag) }
        val arrowDesc = stringResource(R.string.arrow_desc, next.name, rel ?: 0)
        Arrow(rel, Modifier.size(36.dp).semantics { contentDescription = arrowDesc })
        // The name, then "waypoint n of m" -- isolated, so a Hebrew name does not swap them.
        Text(
            Fmt.name(next.name) + (if (next.idx != null && nav.count != null) "  " + Fmt.name("${next.idx}/${nav.count}") else ""),
            color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold,
            maxLines = 1, modifier = Modifier.fitWidth(),
        )
        // The bearing, magnetic or true as on the map (one choice for both); a tap on the
        // distance and bearing switches (asked: "And pressing the azimuth changes it to true and
        // magnetic?").
        val brg = Fmt.track(next.brgTrue, next.brgMag, nav.magVar, magnetic)
        val canSwitch = brg?.second == true && onToggleMagnetic != null
        val switchDesc = stringResource(if (magnetic) R.string.track_to_true else R.string.track_to_magnetic)
        Row(
            verticalAlignment = Alignment.Bottom,
            modifier = if (canSwitch) Modifier.clickable { onToggleMagnetic?.invoke() }
                .semantics { contentDescription = switchDesc } else Modifier,
        ) {
            Text(Fmt.distNm(next.distNm), color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(4.dp))
            Text(
                stringResource(R.string.unit_nm) + "  " + (brg?.first ?: (Fmt.heading(null) + "°")),
                color = Dim, fontSize = 14.sp, modifier = Modifier.padding(bottom = 6.dp),
            )
        }
        // Counted down on the watch between messages, from the phone's ETA.
        Text(
            stringResource(R.string.ete) + " " + Fmt.ete(Fmt.eteNow(next.etaUtc, now) ?: next.eteSec) +
                "   " + Fmt.zulu(next.etaUtc),
            color = Color.White, fontSize = 15.sp,
        )
        Spacer(Modifier.height(2.dp))
        Figures(nav, now)
    }
}

// In the air with no route: track, speed and altitude, large -- all there is to say, and what the
// dimmed screen shows.
@Composable
private fun FreeFigures(nav: NavState, magnetic: Boolean) {
    val trk = Fmt.track(nav.trkTrue, nav.trkMag, nav.magVar, magnetic)?.first ?: (Fmt.heading(null) + "°")
    // "TRK 053°" reads left to right in Hebrew too.
    CompositionLocalProvider(androidx.compose.ui.platform.LocalLayoutDirection provides androidx.compose.ui.unit.LayoutDirection.Ltr) {
        for ((name, value, unit) in listOf(
            Triple(stringResource(R.string.trk), trk, ""),
            Triple(stringResource(R.string.gs), nav.gs?.toString() ?: "--", stringResource(R.string.unit_kt)),
            Triple(stringResource(R.string.alt), nav.alt?.toString() ?: "--", stringResource(R.string.unit_ft)),
        )) Row(verticalAlignment = Alignment.Bottom) {
            Text(name, color = Dim, fontSize = 14.sp, modifier = Modifier.padding(bottom = 4.dp))
            Spacer(Modifier.width(8.dp))
            Text(value, color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(4.dp))
            Text(unit, color = Dim, fontSize = 14.sp, modifier = Modifier.padding(bottom = 4.dp))
        }
    }
}

// GS and altitude (with the planned one), then the destination.
@Composable
private fun Figures(nav: NavState, now: Long) {
    val alt = (nav.alt?.toString() ?: "--") + (nav.altPlan?.let { "/$it" } ?: "")
    Text(
        stringResource(R.string.gs) + " " + (nav.gs?.toString() ?: "--") + " " + stringResource(R.string.unit_kt) +
            "   " + alt + " " + stringResource(R.string.unit_ft),
        color = Dim, fontSize = 13.sp, modifier = Modifier.fitRound(fade = false),
    )
    nav.dest?.let { d ->
        Text(
            stringResource(R.string.dest) + " " + Fmt.name(d.name) + " " + Fmt.distNm(d.distNm) + " · " +
                Fmt.ete(Fmt.eteNow(d.etaUtc, now) ?: d.eteSec),
            color = Dim, fontSize = 12.sp, maxLines = 1,
            modifier = Modifier.fitRound(fade = false).fitWidth(),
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
        drawPath(p, RouteGreen)
        drawPath(p, Halo, style = Stroke(width = 2f))
    }
}
