package org.supino.navaid.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.wear.compose.material3.ScrollIndicator
import androidx.wear.compose.material3.Text
import org.supino.navaid.wear.ChartLayer
import org.supino.navaid.wear.R

// The watch's chart: as on the phone, or one of the app's own charts. choice: a phone layer
// name, null = as on the phone. The selected row is the app's selected blue.
@Composable
internal fun LayerPicker(choice: String?, scroll: androidx.compose.foundation.ScrollState = rememberScrollState(), onPick: (String?) -> Unit) {
    val rows = listOf<Pair<String?, String>>(null to stringResource(R.string.layer_follow)) +
        ChartLayer.CHOICES.map { it to layerLabel(it) }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        // Scrolls (finger, or the crown through the app's crown handler): five 48 dp rows are
        // taller than the round face.
        Column(
            Modifier.fillMaxSize()
                .verticalScroll(scroll)
                .padding(start = 28.dp, end = 28.dp, top = 22.dp, bottom = 40.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(stringResource(R.string.layers), color = Dim, fontSize = 13.sp, modifier = Modifier.fitRound())
            rows.forEach { (value, label) ->
                run {
                    val on = value == choice
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).fitRound()
                            .background(if (on) SelectedBlue else Color(0xFF222222), RoundedCornerShape(24.dp))
                            .clickable { onPick(value) }
                            .semantics { selected = on }
                            .padding(horizontal = 16.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        // One line: a long name ("OpenStreetMap") a size smaller, not broken mid-word.
                        Text(label, color = Color.White, fontSize = if (label.length > 11) 13.sp else 15.sp,
                            maxLines = 1, softWrap = false, modifier = Modifier.fitWidth(),
                            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
            }
        }
        // The list runs past the face: the curved bar at the edge shows there is more and where
        // you are in it (Wear app quality: a scrolling screen shows a scrollbar).
        ScrollIndicator(state = scroll, modifier = Modifier.align(Alignment.CenterEnd))
    }
}

// The app's own labels for its charts (core.js / he strings.js layerLabels).
@Composable
private fun layerLabel(phoneName: String): String = when (phoneName) {
    "Navigation" -> stringResource(R.string.layer_navigation)
    "Low Alt" -> stringResource(R.string.layer_low_alt)
    "Helicopters" -> stringResource(R.string.layer_helicopters)
    "Satellite" -> stringResource(R.string.layer_satellite)
    "OpenStreetMap" -> "OpenStreetMap"
    else -> "CVFR"
}
