package org.supino.navaid.wear.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.ScrollIndicator
import androidx.wear.compose.material3.Text
import org.supino.navaid.wear.Alerts
import org.supino.navaid.wear.Fmt
import org.supino.navaid.wear.NavState
import org.supino.navaid.wear.R

// The pages after the map (docs/app/watch-extras.js sends their figures): the course needle, the
// radio / weather / flight-time page, and the nearest fields with Divert. Plus the alert banner
// over every page, and the Divert confirmation.

// A page that only makes sense with a live picture says why it is empty otherwise.
@Composable
private fun LiveOnly(view: View, noRoute: Int, content: @Composable (View.Live) -> Unit) {
    when (view) {
        View.Waiting -> Message(stringResource(R.string.waiting))
        View.Connecting -> LogoOnly()
        View.Gone -> Message(stringResource(R.string.no_data), Warn, stringResource(R.string.location_hint))
        View.NoFix -> Message(stringResource(R.string.no_fix), Warn, stringResource(R.string.location_hint))
        is View.Locating, View.NoRoute -> OwnGpsMessage(view, noRoute)
        is View.Live -> content(view)
    }
}

// Page 3: the course needle. The desired track on top; the needle shows where the leg is (right
// of it, it swings left: fly toward the needle), five dots a side, CDI_FULL_NM at full scale;
// the cross-track distance, track and altitude against the plan below; and the airspace ahead.
@Composable
internal fun CdiPage(view: View) = LiveOnly(view, R.string.with_route_cdi) { live ->
    val nav = live.nav
    val cdi = nav.cdi
    Column(
        Modifier.fillMaxSize().padding(horizontal = 22.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        if (cdi == null) {
            Text(stringResource(if (nav.offRoute) R.string.off_route else R.string.no_route),
                color = if (nav.offRoute) Warn else Dim, fontSize = 18.sp)
            if (!nav.offRoute && nav.dest == null) SetRoute()
            AirspaceLine(nav)
            return@Column
        }
        Text(stringResource(R.string.dtk) + " " + Fmt.heading(cdi.crsMag) + "°", color = Color.White,
            fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(8.dp))
        val desc = stringResource(R.string.cdi_desc, Fmt.xte(cdi.xteNm))
        Needle(Fmt.needle(cdi.xteNm), Modifier.fillMaxWidth().height(34.dp).semantics { contentDescription = desc })
        Spacer(Modifier.height(6.dp))
        Text(stringResource(R.string.xtk) + " " + Fmt.ltr(Fmt.xte(cdi.xteNm)),
            color = if (kotlin.math.abs(cdi.xteNm) >= 1.0) Warn else Color.White, fontSize = 16.sp)
        // The altitude against the plan when there is one ("+200"), else the altitude.
        val dev = if (nav.alt != null && nav.altPlan != null) nav.alt - nav.altPlan else null
        Text(stringResource(R.string.trk) + " " + Fmt.ltr(Fmt.heading(nav.trkMag) + "°") + " · " + stringResource(R.string.alt) + " " +
            Fmt.ltr(dev?.let { (if (it >= 0) "+" else "") + it } ?: (nav.alt?.toString() ?: "--")),
            color = Dim, fontSize = 13.sp, maxLines = 1, modifier = Modifier.fitWidth())
        AirspaceLine(nav)
    }
}

@Composable
private fun AirspaceLine(nav: NavState) {
    val a = nav.airspace ?: return
    Spacer(Modifier.height(4.dp))
    Text(
        if (a.inSec <= 0) stringResource(R.string.alert_airspace_inside, Fmt.name(a.name))
        else stringResource(R.string.alert_airspace_ahead, Fmt.name(a.name), Fmt.ltr(Fmt.ete(a.inSec))),
        color = Warn, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
        modifier = Modifier.fitRound(fade = false).fitWidth(),
    )
}

// The needle across a row of dots. pos: -1 (full left) .. 1 (full right). Drawn the same way round
// in a right-to-left language: left and right on a needle are the aircraft's, not the text's.
@Composable
private fun Needle(pos: Float, modifier: Modifier) {
    Canvas(modifier) {
        val cy = size.height / 2
        val half = size.width / 2 - 6f
        val cx = size.width / 2
        for (i in -5..5) {
            if (i == 0) continue
            drawCircle(Dim, radius = 3.5f, center = Offset(cx + half * i / 5f, cy))
        }
        drawLine(Color.White, Offset(cx, cy - 12f), Offset(cx, cy + 12f), strokeWidth = 2f)
        val x = cx + half * pos
        val full = kotlin.math.abs(pos) >= 1f
        drawLine(if (full) Warn else RouteGreen, Offset(x, 0f), Offset(x, size.height), strokeWidth = 7f)
    }
}

// Page 4: the radio, the destination's weather, and the flight's times. Scrolls with the crown.
@Composable
internal fun InfoPage(view: View, scroll: ScrollState = rememberScrollState()) = LiveOnly(view, R.string.with_route_info) { live ->
    Scrolling(scroll) { InfoBody(live, scroll) }
}

// A scrolling page with its scroll bar at the edge, as every scrolling Wear screen has.
@Composable
private fun Scrolling(scroll: ScrollState, content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize()) {
        content()
        ScrollIndicator(state = scroll, modifier = Modifier.align(Alignment.CenterEnd))
    }
}

@Composable
private fun InfoBody(live: View.Live, scroll: ScrollState) {
    val nav = live.nav
    val now = live.now
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).padding(start = 24.dp, end = 24.dp, top = 22.dp, bottom = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        nav.freq?.let { f ->
            if (f.now.isNotEmpty()) Text(stringResource(R.string.com) + " " + Fmt.ltr(Fmt.freq(f.now)), color = Color.White,
                fontSize = 22.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            if (f.next.isNotEmpty()) Text(stringResource(R.string.freq_next, Fmt.ltr(Fmt.freq(f.next)), Fmt.name(f.nextAt)),
                color = Dim, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
        }
        nav.destFreq?.let { d ->
            val parts = listOfNotNull(
                d.twr.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.twr) + " " + Fmt.ltr(it) },
                d.atis.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.atis) + " " + Fmt.ltr(it) },
            )
            Text(stringResource(R.string.dest) + " " + nav.dest?.name?.let { Fmt.name(it) + " " }.orEmpty() + parts.joinToString(" · "),
                color = Dim, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
        }
        Spacer(Modifier.height(6.dp))
        val w = nav.wx
        if (w == null) {
            if (nav.dest != null) Text(stringResource(R.string.no_wx), color = Dim, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
        } else {
            val col = if (w.below) Warn else Color.White
            // The report's figures, one left-to-right run under the label.
            val line1 = listOfNotNull(
                Fmt.wind(w.dirMag, w.kt, w.gust),
                w.visKm?.let { Fmt.vis(it) },
                w.ceilFt?.let { "CIG $it" },
            ).joinToString(" · ")
            Text(stringResource(R.string.wx), color = Dim, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            Text(Fmt.ltr(line1), color = col, fontSize = 14.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            if (w.rwy != null) {
                Text(stringResource(R.string.rwy) + " " + Fmt.ltr(w.rwy) + " · " + stringResource(R.string.xw) + " " +
                    Fmt.ltr((w.xwKt ?: 0).toString() + " " + stringResource(R.string.unit_kt) + (if (w.xwSide.isNotEmpty()) " " + w.xwSide else "")),
                    color = col, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            }
            if (w.below) Text(stringResource(R.string.wx_below), color = Warn, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            w.ageMin?.let { Text(stringResource(R.string.wx_age, it), color = Dim, fontSize = 11.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound()) }
        }
        Spacer(Modifier.height(6.dp))
        nav.flight?.let { f ->
            if (f.onAt == null) {
                Text(stringResource(R.string.airborne) + " " + Fmt.ltr(Fmt.hm(now - f.offAt) + "  (" + Fmt.zulu(f.offAt) + ")"),
                    color = Color.White, fontSize = 14.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            } else {
                Text(stringResource(R.string.landed) + " " + Fmt.ltr(Fmt.zulu(f.onAt) + " · " + Fmt.hm(f.onAt - f.offAt)),
                    color = Dim, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            }
        }
        nav.fuel?.let { f ->
            val due = ((f.nextAt - now) / 60_000).toInt().coerceAtLeast(0)
            Text(stringResource(R.string.fuel_check) + " " + Fmt.ltr(Fmt.zulu(f.nextAt) + " (" + due + "′)"), color = Dim, fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
        }
        if (nav.log.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Text(stringResource(R.string.flights), color = Dim, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, modifier = Modifier.fitRound())
            for (e in nav.log) {
                Text(
                    Fmt.ltr(e.from.ifEmpty { "?" } + "→" + e.to.ifEmpty { "?" } + "  " + Fmt.zulu(e.offAt) + "  " + Fmt.hm(e.onAt - e.offAt)),
                    color = Color.White, fontSize = 12.sp, maxLines = 1, textAlign = TextAlign.Center, modifier = Modifier.fitRound().fitWidth(),
                )
            }
        }
    }
}

// Page 5: the three nearest fields, like the phone's Divert list; a tap asks, then the phone
// re-routes straight there.
@Composable
internal fun NearestPage(view: View, scroll: ScrollState = rememberScrollState(), onPick: (NavState.Field) -> Unit = {}) =
    LiveOnly(view, R.string.with_route_nearest) { live -> Scrolling(scroll) { NearestBody(live, scroll, onPick) } }

@Composable
private fun NearestBody(live: View.Live, scroll: ScrollState, onPick: (NavState.Field) -> Unit) {
        val nav = live.nav
        Column(
            Modifier.fillMaxSize().verticalScroll(scroll).padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 40.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(stringResource(R.string.divert), color = Dim, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.fitRound())
            if (nav.nearest.isEmpty()) {
                Spacer(Modifier.height(16.dp))
                Text(stringResource(R.string.no_fields), color = Dim, fontSize = 14.sp, modifier = Modifier.fitRound())
            }
            for (f in nav.nearest) {
                Spacer(Modifier.height(4.dp))
                Column(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).fitRound()
                        .background(Color(0xFF1C2430), RoundedCornerShape(14.dp))
                        .clickable { onPick(f) }.padding(horizontal = 10.dp, vertical = 4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                ) {
                    Text(Fmt.name(f.icao) + (if (f.name.isNotEmpty() && f.name != f.icao) " " + Fmt.name(f.name) else ""),
                        color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, modifier = Modifier.fitWidth())
                    Text(Fmt.ltr(Fmt.heading(f.brgMag) + "° · " + Fmt.distNm(f.distNm) + " " + stringResource(R.string.unit_nm) +
                        (f.eteSec?.let { " · " + Fmt.ete(it) } ?: "")), color = Dim, fontSize = 12.sp,
                        maxLines = 1, modifier = Modifier.fitWidth())
                }
            }
        }
    }

// The alert over every page: a dark-on-amber band near the top for a few seconds after it came.
@Composable
internal fun AlertBanner(a: NavState.Alert, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val text = Alerts.text(a) { id, args -> ctx.getString(id, *args) }
    if (text.isEmpty()) return
    Box(modifier.padding(top = 18.dp, start = 26.dp, end = 26.dp).fitRound(fade = false)
        .background(if (Alerts.urgent(a)) Warn else Color(0xFF2E7D32), RoundedCornerShape(12.dp))
        .padding(horizontal = 10.dp, vertical = 6.dp)) {
        Text(text, color = if (Alerts.urgent(a)) Color.Black else Color.White, fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

// "Divert to LLHZ?" with Divert and Cancel; then what became of it ("Sent to phone").
@Composable
internal fun DivertConfirm(field: NavState.Field, onGo: () -> Unit, onCancel: () -> Unit) {
    Box(Modifier.fillMaxSize().background(Color(0xEE000000)).clickable(onClick = onCancel), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(24.dp)) {
            Text(stringResource(R.string.divert_to, Fmt.name(field.icao)), color = Color.White, fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
            Spacer(Modifier.height(12.dp))
            Row {
                // Half the row each at most, so neither pushes the other off the screen.
                Pill(stringResource(R.string.cancel), Color(0xFF37474F), Modifier.weight(1f, fill = false), onCancel)
                Spacer(Modifier.width(8.dp))
                Pill(stringResource(R.string.divert_go), SelectedBlue, Modifier.weight(1f, fill = false), onGo)
            }
        }
    }
}

@Composable
private fun Pill(label: String, color: Color, modifier: Modifier, onClick: () -> Unit) {
    Box(modifier.heightIn(min = 48.dp).widthIn(min = 72.dp).background(color, RoundedCornerShape(24.dp)).clickable(onClick = onClick)
        .padding(horizontal = 10.dp, vertical = 12.dp), contentAlignment = Alignment.Center) {
        Text(label, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false,
            modifier = Modifier.fitWidth())
    }
}

@Composable
internal fun Note(text: String, modifier: Modifier = Modifier) {
    Box(modifier.padding(bottom = 26.dp).fitRound(fade = false).background(Color(0xFF263238), RoundedCornerShape(12.dp)).padding(horizontal = 10.dp, vertical = 6.dp)) {
        Text(text, color = Color.White, fontSize = 13.sp)
    }
}
