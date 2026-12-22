package org.supino.navaid.wear.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import org.supino.navaid.wear.R
import kotlin.math.cos
import kotlin.math.sin

// The opening screen: NavAid's logo with the plane circling it on a dashed route, as the web app's
// boot screen (docs/index.html #boot-loading). Over the map while the watch reads what it keeps
// (the last route and picture), at least long enough to be seen and never long enough to hold up a
// pilot; then it fades and the map is already there underneath. The Apple Watch app's is the same
// (NavAidWatchKit OpeningView).
internal const val OPENING_MIN_MS = 900L
internal const val OPENING_MAX_MS = 2_500L
internal const val ORBIT_MS = 1_500L

internal fun openingShown(elapsedMs: Long, loaded: Boolean): Boolean =
    elapsedMs < OPENING_MIN_MS || (!loaded && elapsedMs < OPENING_MAX_MS)

// Just NavAid's logo, on black: the screen while the phone's first message is on its way.
@Composable
internal fun LogoOnly() {
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        Image(painterResource(R.drawable.ic_navaid_logo), contentDescription = "NavAid", modifier = Modifier.size(64.dp))
    }
}

// The plane's place on its circle, clockwise from the top.
internal fun orbitDegrees(elapsedMs: Long): Float = (elapsedMs % ORBIT_MS) * 360f / ORBIT_MS

private val RouteBlue = Color(0xFF3C6D99)

@Composable
internal fun Opening(elapsedMs: Long, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        val deg = orbitDegrees(elapsedMs)
        Canvas(Modifier.size(132.dp)) {
            val r = size.minDimension / 2 - 10.dp.toPx()
            // The route the plane flies: dashed all round, solid where it has been this turn.
            drawCircle(RouteBlue.copy(alpha = 0.55f), r, style = Stroke(2.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx()))))
            drawArc(RouteBlue, -90f, deg, false, topLeft = Offset(center.x - r, center.y - r),
                size = androidx.compose.ui.geometry.Size(2 * r, 2 * r),
                style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round))
        }
        Image(painterResource(R.drawable.ic_navaid_logo), contentDescription = "NavAid", modifier = Modifier.size(64.dp))
        // The plane on the circle, nose along the way it flies.
        val rad = Math.toRadians((deg - 90).toDouble())
        val rDp = 56f
        Image(
            painterResource(R.drawable.ic_navaid_plane), contentDescription = null,
            modifier = Modifier.size(20.dp)
                .offset((rDp * cos(rad)).toFloat().dp, (rDp * sin(rad)).toFloat().dp)
                .rotate(deg + 90f),
        )
    }
}

// Over the app's content: shown while openingShown() says so, then faded out for good.
@Composable
internal fun OpeningOverlay(loaded: Boolean) {
    val start = androidx.compose.runtime.remember { System.currentTimeMillis() }
    val elapsed by produceState(0L) {
        while (true) {
            value = System.currentTimeMillis() - start
            if (!openingShown(value, true) && value >= OPENING_MAX_MS) break
            kotlinx.coroutines.delay(16)
        }
    }
    AnimatedVisibility(visible = openingShown(elapsed, loaded), exit = fadeOut()) {
        Opening(elapsed)
    }
}
