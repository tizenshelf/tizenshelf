// SPDX-License-Identifier: GPL-3.0-only
// The one drawing of each step: the TV in the state the person should see on it. The panel and its
// stand stay put while what is on the screen crossfades. Nothing in it moves by itself.
package io.github.tizenshelf.tizenshelf.installer

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** What the TV shows. */
enum class Art { SEARCH, FOUND, NO_TV, WIFI, DEVELOPER, SWITCH, SET, ADDRESS_WRONG, TRUSTED, SIGN_IN, INSTALLING, INSTALL_FAILED, STOPPED, DONE }

/** The TV's own colours: a TV screen is dark in any room. */
private val Bezel = Color(0xFF1D1B1A)
private val Stand = Color(0xFF2B2826)
private val Tile = Color(0xFF3A3633)
private val TileBack = Color(0xFF2B2826)
private val Dialog = Color(0xFF2F3238)
private val DialogText = Color(0xFFF5F5F7)
private val DialogLabel = Color(0xFFD6D5D8)
private val Field = Color(0xFF1A1C20)
private val Focus = Color(0xFFFF8A4C)
private val SwitchOff = Color(0xFF4A4D55)
private val Dim = Color(0xFF9D9C9F)
private val Ok = Color(0xFF82E09F)
private val Bad = Color(0xFFFF9B8F)

private fun svg(d: String): Path = PathParser().parsePathString(d).toPath()

private val tick = svg("M5 12.5l4.5 4.5L19 7.5")
private val certTick = svg("M8 12.5l3 3 5-6")
private val shelfLine = svg("M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30")
private val tvOutline = svg("M9 10h30a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3zM17 41h14")
private val wifiArcs = svg("M6 19a26 26 0 0 1 36 0M12 26a17 17 0 0 1 24 0M18.5 33a8 8 0 0 1 11 0")

/** The panel and its stand, [address] in the Host PC IP field, [description] what TalkBack reads for it. */
@Composable
fun TvArt(art: Art, address: String, description: String, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.semantics { contentDescription = description }, contentAlignment = Alignment.Center) {
        // The panel is 16:9 with its stand under it; it fits the room it has, never wider than 560.
        val stand = 18.dp
        val width = minOf(maxWidth, (maxHeight - stand) * (16f / 9f), 560.dp)
        Column(Modifier.width(width), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier.fillMaxWidth().aspectRatio(16f / 9f)
                    .shadow(24.dp, RoundedCornerShape(12.dp), ambientColor = Color.Black, spotColor = Color.Black)
                    .background(Bezel, RoundedCornerShape(12.dp))
                    .padding(8.dp)
                    .background(Brush.linearGradient(listOf(Color(0xFF262A31), Color(0xFF121316)), Offset(0f, 0f), Offset(Float.POSITIVE_INFINITY, Float.POSITIVE_INFINITY)), RoundedCornerShape(5.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Crossfade(art, animationSpec = tween(300, easing = EmphasizedDecelerate), label = "art") { shown ->
                    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Screen(shown, address, maxWidth) }
                }
            }
            Spacer(Modifier.height(12.dp))
            Box(Modifier.fillMaxWidth(0.3f).height(6.dp).background(Stand, RoundedCornerShape(3.dp)))
        }
    }
}

@Composable
private fun Screen(art: Art, address: String, width: Dp) {
    when (art) {
        Art.SEARCH, Art.STOPPED -> Shelf(width, dim = true)
        Art.FOUND -> Shelf(width)
        Art.NO_TV -> Glyph(width) { drawPath(tvOutline, Dim, style = Stroke(3.5f, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
        Art.WIFI -> Glyph(width) {
            drawPath(wifiArcs, Dim, style = Stroke(3.5f, cap = StrokeCap.Round))
            drawCircle(Dim, 2.2f, Offset(24f, 39.5f))
        }
        Art.DEVELOPER -> DeveloperDialog(width, on = false, address = address, focus = null)
        Art.SWITCH -> DeveloperDialog(width, on = false, address = address, focus = "switch")
        Art.SET, Art.ADDRESS_WRONG -> DeveloperDialog(width, on = true, address = address, focus = "address")
        Art.TRUSTED -> Box(Modifier.width(width * 0.22f).aspectRatio(1f).background(Ok.copy(alpha = 0.14f), CircleShape), contentAlignment = Alignment.Center) {
            Canvas(Modifier.fillMaxSize(0.46f)) { units(24f) { drawPath(tick, Ok, style = Stroke(2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round)) } }
        }
        Art.SIGN_IN -> Certificate(width)
        Art.INSTALLING -> Shelf(width, mine = 2)
        Art.INSTALL_FAILED -> Shelf(width, mine = 2, failed = true)
        Art.DONE -> Column(Modifier.width(width * 0.76f)) {
            Text(stringResource(R.string.art_apps), style = TextStyle(fontFamily = Overpass, fontSize = fixed(width * 0.034f), color = Dim))
            Spacer(Modifier.height(width * 0.023f))
            Shelf(width * (0.76f / 0.70f), mine = 2)
        }
    }
}

/** A size in the drawing's own scale: text in it does not grow with the phone's text size. */
@Composable
private fun fixed(size: Dp) = with(LocalDensity.current) { size.toSp() }

/** An icon a fifth as wide as the screen, drawn in a 48 x 48 box. */
@Composable
private fun Glyph(width: Dp, draw: DrawScope.() -> Unit) {
    Canvas(Modifier.width(width * 0.22f).aspectRatio(1f)) { units(48f, draw) }
}

private inline fun DrawScope.units(side: Float, block: DrawScope.() -> Unit) {
    val s = size.width / side
    scale(s, s, Offset.Zero) { block() }
}

/** Five app tiles; [mine] is TizenShelf, focused; [failed] puts an alert on it. */
@Composable
private fun Shelf(width: Dp, dim: Boolean = false, mine: Int = -1, failed: Boolean = false) {
    // The gap is 6 % of the row, as the store's shelf; five tiles share the rest.
    val gap = width * 0.70f * 0.06f
    val tile = (width * 0.70f - gap * 4) / 5
    Row(Modifier.alpha(if (dim) 0.55f else 1f), horizontalArrangement = Arrangement.spacedBy(gap)) {
        for (i in 0 until 5) {
            if (i == mine) {
                Box(Modifier.size(tile).scale(1.12f)) {
                    Box(
                        Modifier.fillMaxSize().border(3.dp, DialogText, RoundedCornerShape(tile * 0.16f + 3.dp)).padding(0.dp)
                            .background(TileBack, RoundedCornerShape(tile * 0.16f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Canvas(Modifier.fillMaxSize(0.7f)) { units(64f) { mark() } }
                    }
                    if (failed) {
                        Box(
                            Modifier.align(Alignment.TopEnd).padding(0.dp).size(tile * 0.28f)
                                .border(3.dp, Field, CircleShape).padding(2.dp).background(Bad, CircleShape),
                        )
                    }
                }
            } else {
                Box(Modifier.size(tile).background(Tile, RoundedCornerShape(tile * 0.16f)))
            }
        }
    }
}

/** The TizenShelf mark: a warm tile, a shelf and a box, in its 64 x 64 units. */
private fun DrawScope.mark() {
    val warm = Brush.linearGradient(
        0f to Color(0xFFFFC58A), 0.55f to Color(0xFFFF8A4C), 1f to Color(0xFFE5532E),
        start = Offset.Zero, end = Offset(64f, 64f),
    )
    drawRoundRect(warm, Offset.Zero, Size(64f, 64f), CornerRadius(15f))
    drawPath(shelfLine, Color.White, style = Stroke(5.5f, cap = StrokeCap.Round))
    drawRoundRect(Color.White, Offset(24.5f, 15f), Size(15f, 15f), CornerRadius(4f))
}

/** The TV's Developer mode box: the switch, and the Host PC IP with [address]; [focus] is where the TV's focus is. */
@Composable
private fun DeveloperDialog(width: Dp, on: Boolean, address: String, focus: String?) {
    val text = fixed(width * 0.036f)
    val em = width * 0.036f
    val label = TextStyle(fontFamily = Overpass, fontSize = text, color = DialogLabel)
    Column(
        Modifier.width(width * 0.62f).background(Dialog, RoundedCornerShape(14.dp))
            .padding(horizontal = width * 0.62f * 0.07f, vertical = width * 0.62f * 0.05f),
    ) {
        Text(stringResource(R.string.art_developer_mode), style = TextStyle(fontFamily = Overpass, fontSize = text * 1.15f, fontWeight = FontWeight.Bold, color = DialogText))
        Spacer(Modifier.height(width * 0.62f * 0.06f))
        val row = Modifier.fillMaxWidth().padding(vertical = width * 0.62f * 0.04f)
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color.White.copy(alpha = 0.1f)))
        Row(row, verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.art_developer_mode), Modifier.weight(1f), style = label)
            Box(
                Modifier.width(em * 2.6f).height(em * 1.4f)
                    .then(if (focus == "switch") Modifier.border(2.dp, Focus, RoundedCornerShape(em)) else Modifier)
                    .background(if (on) Focus else SwitchOff, RoundedCornerShape(em))
                    .padding(em * 0.2f),
                contentAlignment = if (on) Alignment.CenterEnd else Alignment.CenterStart,
            ) { Box(Modifier.size(em).background(Color.White, CircleShape)) }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color.White.copy(alpha = 0.1f)))
        Row(row, verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.art_host_pc_ip), Modifier.weight(1f), style = label)
            Text(
                address,
                Modifier.padding(start = em * 0.8f).widthIn(min = em * 4f)
                    .then(if (focus == "address") Modifier.border(2.dp, Focus, RoundedCornerShape(em * 0.4f)) else Modifier)
                    .background(Field, RoundedCornerShape(em * 0.4f))
                    .padding(horizontal = em * 0.7f, vertical = em * 0.3f),
                style = label.copy(color = DialogText, fontFeatureSettings = "tnum"),
                maxLines = 1,
            )
        }
    }
}

/** Samsung's certificate: a card with three lines of text and its tick, a little turned. */
@Composable
private fun Certificate(width: Dp) {
    val card = width * 0.34f
    Column(
        Modifier.width(card).aspectRatio(1.55f).rotate(-3f).background(Dialog, RoundedCornerShape(12.dp)).padding(card * 0.07f),
        verticalArrangement = Arrangement.spacedBy(card * 0.08f / 1.55f),
    ) {
        for (share in listOf(1f, 0.7f, 0.45f)) Box(Modifier.fillMaxWidth(share).height(6.dp).background(Color(0xFF5B5F69), RoundedCornerShape(3.dp)))
        Canvas(Modifier.align(Alignment.End).width(card * 0.24f).aspectRatio(1f)) {
            units(24f) {
                drawCircle(Ok, 9f, Offset(12f, 12f), style = Stroke(2.2f))
                drawPath(certTick, Ok, style = Stroke(2.2f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
    }
}
