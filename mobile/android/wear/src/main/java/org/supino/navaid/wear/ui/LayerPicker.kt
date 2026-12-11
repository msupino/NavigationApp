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
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import kotlinx.coroutines.launch
import androidx.wear.compose.material3.Text
import org.supino.navaid.wear.ChartLayer
import org.supino.navaid.wear.R

// The watch's chart: as on the phone, or one of the app's own charts. choice: a phone layer
// name, null = as on the phone. The selected row is the app's selected blue.
@Composable
internal fun LayerPicker(choice: String?, onPick: (String?) -> Unit) {
    val rows = listOf<Pair<String?, String>>(null to stringResource(R.string.layer_follow)) +
        ChartLayer.CHOICES.map { it to layerLabel(it) }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        // Scrolls (finger or crown): five 48 dp rows are taller than the round face.
        val scroll = rememberScrollState()
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        val focus = androidx.compose.runtime.remember { androidx.compose.ui.focus.FocusRequester() }
        androidx.compose.runtime.LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
        Column(
            Modifier.fillMaxSize()
                .onRotaryScrollEvent { e -> scope.launch { scroll.scrollBy(e.verticalScrollPixels) }; true }
                .focusRequester(focus).focusable()
                .verticalScroll(scroll)
                .padding(start = 28.dp, end = 28.dp, top = 22.dp, bottom = 40.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(stringResource(R.string.layers), color = Dim, fontSize = 13.sp)
            rows.forEach { (value, label) ->
                run {
                    val on = value == choice
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .background(if (on) SelectedBlue else Color(0xFF222222), RoundedCornerShape(24.dp))
                            .clickable { onPick(value) }
                            .semantics { selected = on }
                            .padding(horizontal = 16.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(label, color = Color.White, fontSize = 15.sp,
                            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
            }
        }
    }
}

// The app's own labels for its charts (core.js / he strings.js layerLabels).
@Composable
private fun layerLabel(phoneName: String): String = when (phoneName) {
    "Navigation" -> stringResource(R.string.layer_navigation)
    "Low Alt" -> stringResource(R.string.layer_low_alt)
    "Helicopters" -> stringResource(R.string.layer_helicopters)
    else -> "CVFR"
}
