// SPDX-License-Identifier: GPL-3.0-only
// The one large drawing of each step: the TV in the state the person should see on it. Drawn in
// the design's 380 x 240 units; the TV body stays put while what is on its screen crossfades.
package io.github.tizenshelf.tizenshelf.installer

import android.animation.ValueAnimator
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** What the TV shows. */
enum class Art { FOUND, NO_TV, DEVELOPER, SET, RESTART, RESTART_NOW, RESTARTING, ADDRESS_WRONG, TRUSTED, SIGN_IN, INSTALLING, INSTALL_FAILED, DONE }

private const val W = 380f
private const val H = 240f

/** How strong the light on the key to press is. */
private const val LIGHT = 0.45f

private fun svg(d: String): Path = PathParser().parsePathString(d).toPath()

private val tick = svg("m174 104 11 11 22-23")
private val ribbon = svg("M114 66l-6 22 9-5 7 7 2-22z")
private val sealTick = svg("m113 64 5 5 9-9")
private val shelf = svg("M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30")

/**
 * The drawing, with a glow behind it. [address] is what the TV's Host PC IP field shows, [description] what TalkBack reads for it.
 */
@Composable
fun TvArt(art: Art, address: String, description: String, modifier: Modifier = Modifier) {
    val glow = LocalExtra.current.glow
    BoxWithConstraints(
        modifier
            .drawBehind {
                drawRect(Brush.radialGradient(listOf(glow, Color.Transparent), Offset(size.width / 2, size.height * 0.46f), size.minDimension / 2))
            }
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.widthIn(max = 412.dp).aspectRatio(W / H, matchHeightConstraintsFirst = maxWidth / maxHeight > W / H)) {
            val extra = LocalExtra.current
            Canvas(Modifier.fillMaxSize()) { units { body(extra.tvBody, extra.floor) } }
            Crossfade(art, animationSpec = tween(300, easing = EmphasizedDecelerate), label = "art") { shown ->
                Screen(shown, address)
            }
        }
    }
}

private inline fun DrawScope.units(block: DrawScope.() -> Unit) {
    val s = size.width / W
    scale(s, s, Offset.Zero) { block() }
}

private fun DrawScope.body(tvBody: Color, floor: Color) {
    // The floor shadow sits where the foot meets the floor.
    drawOval(floor, Offset(56f, 200f), Size(268f, 14f))
    drawRoundRect(Color(0xFF2D2B29), Offset(172f, 186f), Size(36f, 16f), CornerRadius(3f))
    drawRoundRect(Color(0xFF3D3A37), Offset(128f, 200f), Size(124f, 7f), CornerRadius(3.5f))
    drawRoundRect(tvBody, Offset(38f, 16f), Size(304f, 174f), CornerRadius(12f))
    drawRoundRect(Color(0xFF4A4744), Offset(38f, 16f), Size(304f, 174f), CornerRadius(12f), style = Stroke(1f))
}

private val screenOrigin = Offset(44f, 22f)
private val screenSize = Size(292f, 162f)

private fun DrawScope.screen(lit: Boolean) {
    val brush = if (lit) {
        Brush.radialGradient(listOf(Color(0xFF3A3F4A), Color(0xFF14161B)), Offset(190f, 95f), 160f)
    } else {
        Brush.verticalGradient(listOf(Color(0xFF2A2F38), Color(0xFF121418)), 22f, 184f)
    }
    drawRoundRect(brush, screenOrigin, screenSize, CornerRadius(7f))
}

private fun DrawScope.gloss() {
    drawRoundRect(
        Brush.linearGradient(0f to Color.White.copy(alpha = 0.10f), 0.4f to Color.Transparent, start = Offset(44f, 22f), end = Offset(336f, 184f)),
        screenOrigin, screenSize, CornerRadius(7f),
    )
}

/** A soft shadow under a rounded shape, the light coming from the top left like the screen's gloss. */
private fun DrawScope.shadow(size: Size, radius: Float, strength: Float = 1f) {
    drawRoundRect(Color.Black, Offset(1.5f, 3f), size, CornerRadius(radius), alpha = 0.16f * strength)
    drawRoundRect(Color.Black, Offset(3f, 6f), size, CornerRadius(radius), alpha = 0.12f * strength)
}

/** The TV's home: a row of app tiles, the TV on and doing nothing yet. */
private fun DrawScope.home() {
    for (i in 0 until 5) drawRoundRect(Color.White, Offset(104f + i * 36f, 146f), Size(28f, 28f), CornerRadius(7f), alpha = 0.10f + 0.03f * (i % 2))
}

/** The TizenShelf mark: a warm tile, a shelf and a box. */
private fun DrawScope.mark(x: Float, y: Float, side: Float, alpha: Float = 1f) {
    translate(x, y) {
        scale(side / 64f, side / 64f, Offset.Zero) {
            val tile = Brush.linearGradient(
                0f to Color(0xFFFFC58A), 0.55f to Color(0xFFFF8A4C), 1f to Color(0xFFE5532E),
                start = Offset.Zero, end = Offset(64f, 64f),
            )
            drawRoundRect(tile, Offset.Zero, Size(64f, 64f), CornerRadius(15f), alpha = alpha)
            drawPath(shelf, Color.White, alpha = alpha, style = Stroke(5.5f, cap = StrokeCap.Round))
            drawRoundRect(Color.White, Offset(24.5f, 15f), Size(15f, 15f), CornerRadius(4f), alpha = alpha)
        }
    }
}

private fun DrawScope.label(measurer: TextMeasurer, text: String, x: Float, baseline: Float, style: TextStyle, center: Boolean = false) {
    val layout = measurer.measure(text, style)
    val left = if (center) x - layout.size.width / 2f else x
    drawText(layout, topLeft = Offset(left, baseline - layout.firstBaseline))
}

@Composable
private fun Screen(art: Art, address: String) {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    // Text in drawing units: the canvas is scaled already, so it must not scale twice.
    fun unit(size: Float, weight: FontWeight = FontWeight.Normal, colour: Color) =
        TextStyle(fontSize = (size / (density.density * density.fontScale)).sp, fontWeight = weight, color = colour)
    val primary = MaterialTheme.colorScheme.primary
    val onPrimary = MaterialTheme.colorScheme.onPrimary
    val outlineVariant = MaterialTheme.colorScheme.outlineVariant
    val onSurface = MaterialTheme.colorScheme.onSurface
    val extra = LocalExtra.current
    val panelTitle = stringResource(R.string.art_developer_mode)
    val hostLabel = stringResource(R.string.art_host_pc_ip)
    val apps = stringResource(R.string.art_apps)
    val appName = stringResource(R.string.app_short_name)

    // Only the drawings with a key left to press have a light on it. It comes and goes, and stands
    // still on a phone with animations turned off.
    val pulse = if (art in setOf(Art.DEVELOPER, Art.RESTART, Art.RESTART_NOW) && ValueAnimator.areAnimatorsEnabled()) {
        rememberInfiniteTransition(label = "art loop")
            .animateFloat(LIGHT, 0f, infiniteRepeatable(tween(1200, easing = LinearEasing), RepeatMode.Reverse), label = "pulse")
    } else {
        null
    }
    // One-time entrances: the tick draws itself, the app drops onto the shelf.
    val entrance = remember(art) { Animatable(0f) }
    LaunchedEffect(art) {
        entrance.animateTo(1f, if (art == Art.DONE) spring(0.55f, Spring.StiffnessLow) else tween(700, easing = EmphasizedDecelerate))
    }

    Canvas(Modifier.fillMaxSize()) {
        units {
            when (art) {
                Art.FOUND, Art.NO_TV -> {
                    screen(lit = art != Art.NO_TV)
                    if (art != Art.NO_TV) home()
                    // The phone leans towards the TV, in front of it; its signal leaves the middle of its
                    // top edge as three arcs around that one point, 10 apart, aimed up into the screen.
                    withTransform({ translate(28f, 122f); rotate(6f, Offset.Zero) }) {
                        for (index in 0..2) {
                            // The arcs rest: the search shows as the wave under the title, not here.
                            val base = listOf(0.9f, 0.6f, 0.35f)[index]
                            val alpha = if (art == Art.NO_TV) base * 0.35f else base
                            val radius = 14f + 10f * index
                            drawArc(
                                primary, -66f, 50f, false, Offset(23f - radius, -radius), Size(radius * 2, radius * 2),
                                alpha = alpha, style = Stroke(4f, cap = StrokeCap.Round),
                            )
                        }
                        shadow(Size(46f, 98f), 10f)
                        drawRoundRect(Color(0xFF1F1D1C), Offset.Zero, Size(46f, 98f), CornerRadius(10f))
                        drawRoundRect(extra.paper, Offset(3.5f, 3.5f), Size(39f, 91f), CornerRadius(7f))
                        drawRoundRect(primary, Offset(9f, 16f), Size(28f, 5f), CornerRadius(2.5f), alpha = 0.8f)
                        drawRoundRect(outlineVariant, Offset(9f, 27f), Size(20f, 4f), CornerRadius(2f))
                        drawRoundRect(primary, Offset(9f, 76f), Size(28f, 10f), CornerRadius(5f))
                    }
                }
                Art.DEVELOPER, Art.SET, Art.RESTART, Art.RESTART_NOW, Art.ADDRESS_WRONG -> {
                    // DEVELOPER: still off, the switch is the next thing to press and the address waits
                    // to be typed. SET: on, with this phone's address. RESTART: the same, and the power
                    // button is left to press. RESTART_NOW: that is all that is left, so the remote comes
                    // nearer. ADDRESS_WRONG: on, with the TV's own wrong address.
                    val wrong = art == Art.ADDRESS_WRONG
                    val off = art == Art.DEVELOPER
                    screen(lit = false)
                    gloss()
                    drawRoundRect(Color(0xFF2D323B), Offset(88f, 44f), Size(204f, 118f), CornerRadius(12f))
                    label(measurer, panelTitle, 106f, 70f, unit(13f, FontWeight.SemiBold, Color(0xFFF4F4F4)))
                    label(measurer, panelTitle, 106f, 97f, unit(10.5f, colour = Color(0xFFB9BDC5)))
                    if (off) {
                        drawRoundRect(Color(0xFF4A505B), Offset(246f, 87f), Size(30f, 16f), CornerRadius(8f))
                        drawCircle(Color(0xFFB9BDC5), 6f, Offset(254f, 95f))
                        drawRoundRect(primary, Offset(241f, 82f), Size(40f, 26f), CornerRadius(13f), alpha = pulse?.value ?: LIGHT, style = Stroke(2f))
                    } else {
                        drawRoundRect(if (wrong) Color(0xFFE0703A) else primary, Offset(246f, 87f), Size(30f, 16f), CornerRadius(8f))
                        drawCircle(Color.White, 6f, Offset(268f, 95f))
                    }
                    drawLine(Color(0xFF424852), Offset(106f, 113f), Offset(276f, 113f), 1f)
                    label(measurer, hostLabel, 106f, 139f, unit(10.5f, colour = Color(0xFFB9BDC5)))
                    val field = when {
                        wrong -> Color(0xFFFF6B5E)
                        off -> Color(0xFF4A505B)
                        else -> primary
                    }
                    drawRoundRect(if (wrong) Color(0xFF2A1A1A) else Color(0xFF1A1D23), Offset(168f, 122f), Size(108f, 26f), CornerRadius(6f))
                    drawRoundRect(field, Offset(168f, 122f), Size(108f, 26f), CornerRadius(6f), style = Stroke(if (off) 1f else 2f))
                    val text = when {
                        wrong -> Color(0xFFFF9D94)
                        off -> Color(0xFF8A909A)
                        else -> Color.White
                    }
                    // A long address (192.168.100.200) still fits beside the alert.
                    label(measurer, address, 177f, 140f, unit(if (address.length > 12) 9f else 12f, FontWeight.SemiBold, text))
                    if (wrong) {
                        // The alert sits inside the field it is about.
                        drawCircle(Color(0xFFFF6B5E), 7f, Offset(265f, 135f))
                        drawRect(Color(0xFF2A0D0B), Offset(264f, 130.5f), Size(2f, 5f))
                        drawRect(Color(0xFF2A0D0B), Offset(264f, 137f), Size(2f, 2f))
                    } else if (art != Art.SET) {
                        remote(primary, power = !off, pulse = pulse?.value ?: LIGHT, near = art == Art.RESTART_NOW)
                    }
                }
                Art.RESTARTING -> {
                    drawRoundRect(Color(0xFF08090B), screenOrigin, screenSize, CornerRadius(7f))
                    drawCircle(Color(0xFF3A3F4A), 20f, Offset(190f, 103f), style = Stroke(4f))
                    drawArc(primary, -90f, 120f, false, Offset(170f, 83f), Size(40f, 40f), style = Stroke(4f, cap = StrokeCap.Round))
                }
                Art.TRUSTED -> {
                    screen(lit = false)
                    val grow = entrance.value
                    drawCircle(Color(0xFF82E09F), 64f * (0.7f + 0.3f * grow), Offset(190f, 103f), alpha = 0.10f * grow)
                    drawCircle(Color(0xFF82E09F), 46f * (0.8f + 0.2f * grow), Offset(190f, 103f), alpha = 0.14f * grow)
                    drawCircle(Color(0xFF3F8F57), 32f, Offset(190f, 103f))
                    drawPath(trimmed(tick, grow), Color.White, style = Stroke(6f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
                Art.SIGN_IN -> {
                    screen(lit = true)
                    withTransform({ translate(116f, 70f); rotate(-5f, Offset.Zero) }) {
                        shadow(Size(150f, 98f), 12f)
                        drawRoundRect(extra.paper, Offset.Zero, Size(150f, 98f), CornerRadius(12f))
                        drawRoundRect(outlineVariant, Offset.Zero, Size(150f, 98f), CornerRadius(12f), style = Stroke(1f))
                        drawRoundRect(onSurface, Offset(16f, 18f), Size(70f, 7f), CornerRadius(3.5f), alpha = 0.75f)
                        drawRoundRect(outlineVariant, Offset(16f, 33f), Size(96f, 5f), CornerRadius(2.5f))
                        drawRoundRect(outlineVariant, Offset(16f, 44f), Size(84f, 5f), CornerRadius(2.5f))
                        drawRoundRect(outlineVariant, Offset(16f, 55f), Size(60f, 5f), CornerRadius(2.5f))
                        drawPath(ribbon, primary, alpha = 0.75f)
                        drawCircle(primary, 16f, Offset(120f, 64f))
                        drawPath(sealTick, onPrimary, style = Stroke(3f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                    }
                }
                Art.INSTALLING, Art.INSTALL_FAILED -> {
                    screen(lit = true)
                    val failed = art == Art.INSTALL_FAILED
                    // The app on its way to the TV: the mark, lit; how far it is shows once, under the title.
                    translate(166f, 79f) { shadow(Size(48f, 48f), 11f) }
                    mark(166f, 79f, 48f)
                    if (failed) {
                        // At the mark's top right corner.
                        drawCircle(Color(0xFFFF6B5E), 11f, Offset(213f, 80f))
                        drawRect(Color(0xFF2A0D0B), Offset(211.6f, 74f), Size(2.8f, 7.5f))
                        drawRect(Color(0xFF2A0D0B), Offset(211.6f, 83f), Size(2.8f, 2.8f))
                    }
                }
                Art.DONE -> {
                    screen(lit = true)
                    drawRoundRect(Color(0xFFFF8A4C), screenOrigin, Size(292f, 92f), CornerRadius(7f), alpha = 0.10f)
                    label(measurer, apps, 64f, 58f, unit(15f, FontWeight.SemiBold, Color(0xFFF4F4F4)))
                    // Four tiles 40 wide, 8 apart; the new app takes the middle slot, focused and so a
                    // little larger (48), still clear of its neighbours.
                    drawRoundRect(Color(0xFF3A3F49), Offset(64f, 120f), Size(40f, 40f), CornerRadius(9f))
                    drawRoundRect(Color(0xFF454A55), Offset(112f, 120f), Size(40f, 40f), CornerRadius(9f))
                    drawRoundRect(Color(0xFF3D424C), Offset(208f, 120f), Size(40f, 40f), CornerRadius(9f))
                    drawRoundRect(Color(0xFF4A4F5A), Offset(256f, 120f), Size(40f, 40f), CornerRadius(9f))
                    val landed = entrance.value.coerceIn(0f, 1f)
                    val drop = (1f - entrance.value) * -36f
                    translate(156f, 116f) { shadow(Size(48f, 48f), 11f, landed) }
                    mark(156f, 116f + drop, 48f, landed)
                    label(measurer, appName, 180f, 177f, unit(10f, colour = Color(0xFFE4E6EA)), center = true)
                }
            }
        }
    }
}

/**
 * The remote, about as long as the phone and a third as wide as it is long. [power]: the power
 * button is the key left to press; otherwise keys 1 to 5 are. [near]: the power button is all that
 * the page is about.
 */
private fun DrawScope.remote(primary: Color, power: Boolean, pulse: Float, near: Boolean) {
    withTransform({
        if (near) {
            translate(296f, 34f)
            rotate(10f, Offset.Zero)
            scale(1.62f, 1.62f, Offset.Zero)
        } else {
            translate(306f, 118f)
            rotate(12f, Offset.Zero)
        }
    }) {
        val size = Size(32f, 100f)
        shadow(size, 16f)
        val shell = Brush.horizontalGradient(listOf(Color(0xFFF4F1EC), Color(0xFFD9D4CC)), 0f, 32f)
        drawRoundRect(shell, Offset.Zero, size, CornerRadius(16f))
        drawRoundRect(Color(0xFFC4BEB5), Offset.Zero, size, CornerRadius(16f), style = Stroke(1f))
        drawCircle(Color(0xFFD9483B), 4f, Offset(16f, 15f))
        if (power) drawCircle(primary, 8f, Offset(16f, 15f), alpha = pulse, style = Stroke(2f))
        val grey = Color(0xFFA49E95)
        var n = 0
        for (y in listOf(30f, 38f, 46f, 54f)) for (x in listOf(9f, 16f, 23f)) {
            drawCircle(if (!power && n < 5) primary else grey, 2.6f, Offset(x, y))
            n++
        }
        drawCircle(grey, 8f, Offset(16f, 78f), style = Stroke(1.6f))
        drawCircle(grey, 3f, Offset(16f, 78f))
    }
}

/** The first [share] of a path, for a tick that draws itself. */
private fun trimmed(path: Path, share: Float): Path {
    val measure = PathMeasure()
    measure.setPath(path, false)
    val out = Path()
    measure.getSegment(0f, measure.length * share.coerceIn(0f, 1f), out, true)
    return out
}
