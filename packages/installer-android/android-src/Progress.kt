// SPDX-License-Identifier: GPL-3.0-only
// The installer's one progress indicator, the store's own: a plain 4 dp bar inside the main button,
// shown only while the share done is known. Work without a number holds the button and its words.
package io.github.tizenshelf.tizenshelf.installer

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** [progress] is the share done; the bar follows it in 500 ms, at an even pace. */
@Composable
fun Bar(progress: Float, colour: Color, modifier: Modifier = Modifier) {
    val shown by animateFloatAsState(progress.coerceIn(0f, 1f), tween(500, easing = LinearEasing), label = "share")
    Canvas(
        modifier.fillMaxWidth().height(4.dp).semantics {
            // The real share, not the animated one: TalkBack gets one value per change, not one per frame.
            progressBarRangeInfo = ProgressBarRangeInfo(progress.coerceIn(0f, 1f), 0f..1f)
        },
    ) {
        val round = CornerRadius(size.height / 2)
        drawRoundRect(colour.copy(alpha = 0.18f), cornerRadius = round)
        if (shown > 0f) drawRoundRect(colour, Offset.Zero, Size(size.width * shown, size.height), round)
    }
}
