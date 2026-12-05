// SPDX-License-Identifier: GPL-3.0-only
// The installer's one progress indicator. Material 3 Expressive's wavy line (4 dp stroke, 3 dp
// amplitude, 40 dp waves when the share is known, 20 dp when not, a 4 dp gap to the track and a
// stop dot at its end), drawn here because Material 3 1.4 does not ship it; with its own turn:
// the wave lives only at the head, behind it the line settles flat and dims, like a signal that
// has arrived. Determinate only where the number is real.
package io.github.tizenshelf.tizenshelf.installer

import android.provider.Settings
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** How far behind the head the wave reaches, in wavelengths, before the line is flat. */
private const val WAKE = 2f

/**
 * [progress] is the share done, or null while it is not known. The line is 10 dp tall, as
 * Material's; with the system's animations off it stands still and keeps its shape.
 */
@Composable
fun Wave(progress: Float?, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val still = remember { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
    val active = MaterialTheme.colorScheme.primary
    val track = MaterialTheme.colorScheme.secondaryContainer
    val loop = rememberInfiniteTransition(label = "wave")
    // One wavelength a second, as Material's; the unknown share glides across in 2 s.
    val phase by loop.animateFloat(0f, 1f, infiniteRepeatable(tween(1000, easing = LinearEasing)), label = "phase")
    val glide by loop.animateFloat(0f, 1f, infiniteRepeatable(tween(2000, easing = FastOutSlowInEasing)), label = "glide")
    val shown by animateFloatAsState((progress ?: 0f).coerceIn(0f, 1f), tween(500, easing = LinearEasing), label = "share")
    // The wave flattens near the start and the end, where it would read as noise (Material: under
    // 10 % and over 95 %); the unknown share always waves.
    val swell by animateFloatAsState(if (progress == null || (progress > 0.1f && progress < 0.95f)) 1f else 0f, tween(500), label = "swell")
    Canvas(
        modifier.fillMaxWidth().height(10.dp).semantics {
            // The real share, not the animated one: TalkBack gets one value per change, not one per frame.
            progressBarRangeInfo = if (progress == null) ProgressBarRangeInfo.Indeterminate else ProgressBarRangeInfo(progress.coerceIn(0f, 1f), 0f..1f)
        },
    ) {
        val stroke = 4.dp.toPx()
        val gap = 4.dp.toPx() + stroke
        val amplitude = 3.dp.toPx()
        val ends = stroke / 2
        val width = size.width - 2 * ends
        if (progress != null) {
            val head = ends + width * shown
            val wavelength = 40.dp.toPx()
            if (shown > 0f) wave(ends, head, head, wavelength, amplitude * swell, if (still) 0f else phase, active, stroke)
            if (head + gap < size.width - ends) {
                drawLine(track, Offset(head + gap, center.y), Offset(size.width - ends, center.y), stroke, StrokeCap.Round)
            }
            // The stop dot: where the line ends, so the share left reads at a glance.
            drawCircle(active, stroke / 2, Offset(size.width - ends, center.y))
        } else {
            // A third of the width travels across; it waves at its head and both ends taper.
            val length = width * 0.34f
            val at = if (still) 0.5f else glide
            val tail = ends - length + (width + length) * at
            val head = tail + length
            val from = max(ends, tail)
            val to = min(size.width - ends, head)
            if (from > ends + gap) drawLine(track, Offset(ends, center.y), Offset(from - gap, center.y), stroke, StrokeCap.Round)
            if (to < size.width - ends - gap) drawLine(track, Offset(to + gap, center.y), Offset(size.width - ends, center.y), stroke, StrokeCap.Round)
            if (to > from) wave(from, to, head, 20.dp.toPx(), amplitude, if (still) 0f else phase, active, stroke)
        }
    }
}

/** The line from [from] to [to], waving behind [head] and flat further back, dimmer at its tail. */
private fun DrawScope.wave(from: Float, to: Float, head: Float, wavelength: Float, amplitude: Float, phase: Float, colour: androidx.compose.ui.graphics.Color, stroke: Float) {
    val path = Path()
    val wake = wavelength * WAKE
    var x = from
    while (true) {
        // Smoothstep from flat (a wake behind the head) to full height at the head.
        val t = ((x - (head - wake)) / wake).coerceIn(0f, 1f)
        val envelope = t * t * (3 - 2 * t)
        val y = center.y + amplitude * envelope * sin(2 * PI.toFloat() * (x / wavelength - phase))
        if (x == from) path.moveTo(x, y) else path.lineTo(x, y)
        if (x >= to) break
        x = min(to, x + 1.5f)
    }
    val brush = Brush.horizontalGradient(listOf(colour.copy(alpha = 0.55f), colour), startX = min(from, head - wake), endX = head)
    drawPath(path, brush, style = Stroke(stroke, cap = StrokeCap.Round))
}
