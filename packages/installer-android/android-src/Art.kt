// SPDX-License-Identifier: GPL-3.0-only
// The TV, close: a window onto its screen, drawn in the TV's own 1648 x 948 units at one scale. What
// is on the screen follows the engine's state (Home, Apps, the Developer mode dialog with its four
// boxes, the restart, the new tile), and a camera pans the window to what matters. The camera only
// translates, one ease-out per move, never back the way it came; nothing settles from a larger
// scale; nothing moves by itself while the installer waits. All motion is transform and opacity.
package io.github.tizenshelf.tizenshelf.installer

import android.graphics.ComposeShader
import android.graphics.PorterDuff
import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.max

/** What the TV's screen shows. */
enum class Scene { HOME, APPS, DIALOG, BLACK }

/** The Developer mode dialog's focus: the On/Off switch, or a box of the address. */
const val FOCUS_SWITCH = -1
const val FOCUS_NONE = -2

/**
 * The TV as the person should see it. [boxes]: the four boxes of the Host PC IP; [typed]: which of
 * them this device typed (drawn bright, the others as the TV had them). [shelf]: the TizenShelf tile
 * is on Home, [share] how much of it is installed, [focused] whether the TV's focus is on it.
 */
@Immutable
data class TvView(
    val scene: Scene,
    val on: Boolean = false,
    val boxes: List<String> = EMPTY_BOXES,
    val typed: List<Boolean> = NONE_TYPED,
    val focus: Int = FOCUS_NONE,
    val shelf: Boolean = false,
    val share: Float = 1f,
    val failed: Boolean = false,
    val focused: Boolean = false,
    val dim: Boolean = false,
)

val EMPTY_BOXES = listOf("0", "0", "0", "0")
private val NONE_TYPED = listOf(false, false, false, false)

/** The four boxes of an address the TV reported ("0" where it has none). */
fun boxesOf(address: String?): List<String> = address?.split(".")?.takeIf { it.size == 4 } ?: EMPTY_BOXES

/** Expo out, as the page on a computer: confident, no overshoot. */
private val Expo = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)

// The TV's own colours: a TV screen is dark in any room.
private val Glass = Color(0xFF050506)
private val Body = Color(0xFF0A0A0B)
private val Rim = Color(0xFF2C2C2E)
private val Ink = Color(0xFFF4F4F4)
private val Ink2 = Color(0xFFE4E6EA)
private val Ink3 = Color(0xFFB9BDC5)
private val Zero = Color(0xFF6B717C)
private val DialogGround = Color(0xFF2B2F36)
private val Well = Color(0xFF1A1D23)
private val Key = Color(0xFF3B4049)
private val AppTile = Color(0xFF262A31)
private val Focus = Color(0xFFFF8A4C)
private val Bad = Color(0xFFFF9B8F)

/** The TV in its own units: the body, and the screen inside it at (24, 24). */
private const val TV_W = 1648f
private const val TV_H = 948f
private const val SCREEN = 24f

/** The four boxes' left edges in the dialog, and the dialog's place on the screen. */
private val BOX = listOf(64f, 278f, 492f, 706f)
private const val DLG_X = 330f
private const val DLG_Y = 120f

/** The Home row: six tiles of 150, 178 apart; TizenShelf takes the fourth place. */
private fun tileX(i: Int) = 96f + i * 178f
private const val TILE_Y = 650f
private const val SHELF = 3

/**
 * Where the camera looks (TV units, the body's corner at 0, 0) for each state. In the dialog it
 * leans towards the focused box, always to the right as the typing goes, and never so far that the
 * dialog leaves the window: the person compares all four boxes with the TV.
 */
private fun cameraOf(view: TvView, windowUnits: Float): Offset = when (view.scene) {
    // Home: the row of tiles, the TV's lower edge kept out; Apps: its title and the first tiles.
    Scene.HOME -> if (view.shelf) Offset(754f, 500f) else Offset(724f, 500f)
    Scene.APPS -> Offset(615f, 440f)
    // The restart: the dark screen and, under it, the TV's standby light.
    Scene.BLACK -> Offset(824f, 660f)
    Scene.DIALOG -> {
        // The dialog's middle is at 824; it is 940 wide.
        val room = maxOf(0f, (windowUnits - 940f) / 2 - 8f)
        if (view.focus < 0) {
            Offset(824f, 474f)
        } else {
            Offset(824f + minOf(room, max(0f, BOX[view.focus] + 85f - 470f) * 0.35f), 494f)
        }
    }
}

/** A size in the drawing's units: text in it does not grow with the phone's text size. */
private class Units(val z: Float, val fontScale: Float) {
    operator fun invoke(v: Float): Dp = (v * z).dp
    fun sp(v: Float) = androidx.compose.ui.unit.TextUnit(v * z / fontScale, androidx.compose.ui.unit.TextUnitType.Sp)
}

private fun Modifier.at(u: Units, x: Float, y: Float, w: Float, h: Float) =
    this.offset(u(x), u(y)).requiredSize(u(w), u(h))

/**
 * The window onto the TV. [wide]: the computer-sized window, which shows a little more of the TV
 * at a larger scale. [description] is what TalkBack reads for it.
 */
@Composable
fun TvWindow(view: TvView, description: String, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(28.dp)
    BoxWithConstraints(
        modifier.clip(shape).border(1.dp, Color.White.copy(alpha = 0.08f), shape)
            .clearAndSetSemantics { contentDescription = description },
    ) {
        // The window shows 970 units across on a phone, 1047 on a wide window: the dialog fits.
        val across = if (maxWidth >= 560.dp) 1047f else 970f
        val z = maxWidth.value / across
        val density = LocalDensity.current
        val u = remember(z, density.fontScale) { Units(z, density.fontScale) }
        val pxPerUnit = with(density) { z.dp.toPx() }
        val target = cameraOf(view, across)
        val camera = remember { Animatable(target, Offset.VectorConverter) }
        LaunchedEffect(target) {
            // One move per change, from where the camera is: a change that comes during a move turns it, never reverses a whole pan.
            camera.animateTo(target, tween(760, easing = Expo))
        }
        val dimmed by animateFloatAsState(if (view.dim) 0.5f else 1f, tween(320), label = "dim")
        val widthPx = with(density) { maxWidth.toPx() }
        val heightPx = with(density) { maxHeight.toPx() }
        // The wall behind the TV, painted only where the TV does not cover it: under it, or through a dimmed one.
        Box(
            Modifier.fillMaxSize().drawBehind {
                val foot = if (dimmed < 1f) 0f else size.height / 2 + (TV_H - camera.value.y) * pxPerUnit - 1f
                if (foot < size.height) drawRect(Glass, Offset(0f, foot), Size(size.width, size.height - foot))
            },
        )
        Box(
            Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).requiredSize(u(TV_W), u(TV_H)).graphicsLayer {
                translationX = widthPx / 2 - camera.value.x * pxPerUnit
                translationY = heightPx / 2 - camera.value.y * pxPerUnit
                alpha = dimmed
            },
        ) { Tv(view, u) }
    }
}

@Composable
private fun Tv(view: TvView, u: Units) {
    // The body is drawn as the frame around the screen only: the screen paints its own middle.
    Box(
        Modifier.at(u, 0f, 0f, TV_W, TV_H).drawBehind {
            val k = size.width / TV_W
            val frame = Path().apply {
                addRoundRect(RoundRect(0f, 0f, size.width, size.height, CornerRadius(22f * k)))
                addRect(Rect(SCREEN * k, SCREEN * k, (SCREEN + 1600f) * k, (SCREEN + 900f) * k))
                fillType = PathFillType.EvenOdd
            }
            drawPath(frame, Body)
        }.border(u(2f), Rim, RoundedCornerShape(u(22f))),
    )
    // Read in the layers' drawing only: a fade redraws, it does not compose the TV again.
    val home = animateFloatAsState(if (view.scene == Scene.HOME) 1f else 0f, tween(if (view.scene == Scene.HOME) 520 else 260), label = "home")
    val apps = animateFloatAsState(if (view.scene == Scene.APPS || view.scene == Scene.DIALOG) 1f else 0f, tween(380), label = "apps")
    val black = animateFloatAsState(if (view.scene == Scene.BLACK) 1f else 0f, tween(300, easing = FastOutLinearInEasing), label = "black")
    Box(
        Modifier.at(u, SCREEN, SCREEN, 1600f, 900f).clip(RoundedCornerShape(u(4f))).drawBehind {
            // The glass shows only where no picture covers it yet.
            if (maxOf(home.value, apps.value, black.value) < 1f) drawRect(Glass)
        },
    ) {
        Layer({ home.value }) { Home(view, u) }
        val dialog = animateFloatAsState(if (view.scene == Scene.DIALOG || view.scene == Scene.BLACK) 1f else 0f, tween(340, easing = Expo), label = "dialog")
        // Apps and the scrim are not painted under the open dialog, nor the dialog under the dark screen.
        Box(
            Modifier.fillMaxSize().graphicsLayer { alpha = if (black.value < 1f) 1f else 0f }.drawWithContent {
                val k = size.width / 1600f
                val under = Rect((DLG_X + 9f) * k, (DLG_Y + 9f) * k, (DLG_X + 931f) * k, (DLG_Y + 651f) * k)
                if (dialog.value == 1f) clipRect(under.left, under.top, under.right, under.bottom, ClipOp.Difference) { this@drawWithContent.drawContent() }
                else drawContent()
            },
        ) {
            Layer({ apps.value }) { Apps(u) }
            Scrim(view)
        }
        Layer({ if (black.value < 1f) 1f else 0f }) { Dialog(view, dialog, u) }
        // The restart: the picture goes dark, then Home comes back.
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = black.value; compositingStrategy = CompositingStrategy.ModulateAlpha }.background(Color(0xFF040405)))
        // A faint reflection on the glass, drawn only over the corner where it is not clear.
        Box(
            Modifier.fillMaxSize().drawBehind {
                val end = Offset(size.width, size.height * 1.6f)
                val reach = 0.38f * (end.x * end.x + end.y * end.y)
                val lit = Path().apply {
                    moveTo(0f, 0f)
                    lineTo(reach / end.x, 0f)
                    lineTo(0f, reach / end.y)
                    close()
                }
                drawPath(lit, Brush.linearGradient(0f to Color.White.copy(alpha = 0.05f), 0.38f to Color.Transparent, start = Offset.Zero, end = end))
            },
        )
    }
    // The standby light while the TV restarts: on, not blinking.
    val led by animateFloatAsState(if (view.scene == Scene.BLACK) 1f else 0f, tween(300), label = "led")
    Box(Modifier.at(u, 784f, 920f, 80f, 40f).graphicsLayer { alpha = led; compositingStrategy = CompositingStrategy.ModulateAlpha }.background(Brush.radialGradient(listOf(Color(0x66FF3B30), Color.Transparent))))
    Box(Modifier.at(u, 812f, 937f, 24f, 6f).graphicsLayer { alpha = led; compositingStrategy = CompositingStrategy.ModulateAlpha }.background(Color(0xFFFF3B30), RoundedCornerShape(u(3f))))
}

@Composable
private fun Layer(alpha: () -> Float, content: @Composable BoxScope.() -> Unit) {
    Box(Modifier.fillMaxSize().graphicsLayer { this.alpha = alpha() }, content = content)
}

/** The dark over Apps while the dialog is open. */
@Composable
private fun Scrim(view: TvView) {
    val shown = view.scene == Scene.DIALOG || view.scene == Scene.BLACK
    val scrim by animateFloatAsState(if (shown) 1f else 0f, tween(220), label = "scrim")
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = scrim; compositingStrategy = CompositingStrategy.ModulateAlpha }.background(Color(0xB8000000)))
}

/** A screen's ground: a cool gradient from the top, darker to the bottom right. */
private fun Modifier.ground(top: Color, bottom: Color, until: Float, lights: (Size) -> List<Brush> = { emptyList() }) = drawWithCache {
    val ground = Brush.linearGradient(0f to top, until to bottom, start = Offset(size.width * 0.4f, 0f), end = Offset(size.width * 0.6f, size.height * 1.1f))
    val all = listOf(ground) + lights(size)
    // One paint for the ground and its lights; before Android 9 the GPU cannot nest them.
    val paints = if (Build.VERSION.SDK_INT < 28) all else listOf(
        ShaderBrush(all.map { (it as ShaderBrush).createShader(size) }.reduce { under, over -> ComposeShader(under, over, PorterDuff.Mode.SRC_OVER) }),
    )
    onDrawBehind { paints.forEach { drawRect(it) } }
}

/** App tiles without names or logos: other apps' marks are not ours to draw. */
private val TileColours = listOf(
    listOf(Color(0xFF5B8DEF), Color(0xFF2F5BC4)),
    listOf(Color(0xFFE5484D), Color(0xFF9E2A2F)),
    listOf(Color(0xFF3FB68B), Color(0xFF1E7A5A)),
    listOf(Color(0xFF8E6BE8), Color(0xFF5A3DB3)),
    listOf(Color(0xFFF2B33D), Color(0xFFB9781B)),
    listOf(Color(0xFF4CC3D9), Color(0xFF237F93)),
)

@Composable
private fun Home(view: TvView, u: Units) {
    // The featured picture's light: cool from the top left, warm at the top right.
    Box(
        Modifier.fillMaxSize().ground(Color(0xFF1D2430), Color(0xFF0C0E12), 0.64f) { size ->
            listOf(
                Brush.radialGradient(listOf(Color(0x4D5A78BE), Color.Transparent), Offset(size.width * 0.12f, 0f), size.width * 0.62f),
                Brush.radialGradient(listOf(Color(0x33FF8A4C), Color.Transparent), Offset(size.width * 0.78f, size.height * 0.18f), size.width * 0.56f),
            )
        },
    )
    Text("20:14", Modifier.at(u, 96f, 70f, 200f, 40f), style = TextStyle(fontFamily = Overpass, fontSize = u.sp(30f), fontWeight = FontWeight.Bold, color = Ink2), maxLines = 1)
    val icons = if (view.shelf) 7 else 6
    var other = 0
    for (i in 0 until icons) {
        if (view.shelf && i == SHELF) continue
        val c = TileColours[other++ % TileColours.size]
        Box(Modifier.at(u, tileX(i), TILE_Y, 150f, 150f).background(Brush.linearGradient(c), RoundedCornerShape(u(30f))))
    }
    if (view.shelf) Shelf(view, u)
}

/** The new tile: the veil over it lifts as the install goes; with the TV's focus it grows and gets its ring. */
@Composable
private fun Shelf(view: TvView, u: Units) {
    val share by animateFloatAsState(view.share.coerceIn(0f, 1f), tween(260, easing = Expo), label = "share")
    val grow by animateFloatAsState(if (view.focused) 1.08f else 1f, tween(520, easing = Expo), label = "focus")
    val ring by animateFloatAsState(if (view.focused) 1f else 0f, tween(320), label = "ring")
    val label by animateFloatAsState(if (view.focused) 1f else 0f, tween(360, easing = Expo), label = "label")
    val x = tileX(SHELF)
    Box(Modifier.at(u, x, TILE_Y, 150f, 150f).graphicsLayer { scaleX = grow; scaleY = grow }) {
        Canvas(Modifier.fillMaxSize()) { units(64f) { mark() } }
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                scaleY = 1f - share
                transformOrigin = TransformOrigin(0.5f, 0f)
            }.background(Color(0xBD0A0C10), RoundedCornerShape(u(30f))),
        )
        if (view.failed) Box(Modifier.align(Alignment.TopEnd).offset(u(10f), u(-10f)).size(u(40f)).border(u(6f), Glass, RoundedCornerShape(50)).background(Bad, RoundedCornerShape(50)))
    }
    // The ring is drawn at the focused size from the start: it fades in, it does not shrink into place.
    Box(Modifier.at(u, x - 12f, TILE_Y - 12f, 174f, 174f).graphicsLayer { alpha = ring; compositingStrategy = CompositingStrategy.ModulateAlpha }.border(u(5f), Focus, RoundedCornerShape(u(40f))))
    Text(
        "TizenShelf",
        Modifier.at(u, x - 75f, 834f, 300f, 34f).graphicsLayer {
            alpha = label
            compositingStrategy = CompositingStrategy.ModulateAlpha
            translationY = (1f - label) * 8f * u.z * density
        },
        style = TextStyle(fontFamily = Overpass, fontSize = u.sp(24f), fontWeight = FontWeight.Bold, color = Ink, textAlign = TextAlign.Center),
        maxLines = 1,
    )
}

private val gear = PathParser().parsePathString(
    "M15 4.5l2 .4.6 2.4 1.9.8 2.1-1.3 1.6 1.6-1.3 2.1.8 1.9 2.4.6.4 2-.4 2-2.4.6-.8 1.9 1.3 2.1-1.6 1.6-2.1-1.3-1.9.8-.6 2.4-2 .4-2-.4-.6-2.4-1.9-.8-2.1 1.3-1.6-1.6 1.3-2.1-.8-1.9-2.4-.6-.4-2 .4-2 2.4-.6.8-1.9-1.3-2.1 1.6-1.6 2.1 1.3 1.9-.8.6-2.4zM15 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
).toPath()

@Composable
private fun Apps(u: Units) {
    Box(Modifier.fillMaxSize().ground(Color(0xFF1A1F27), Color(0xFF0B0D11), 0.7f))
    Text(stringResource(R.string.art_apps), Modifier.at(u, 96f, 76f, 700f, 66f), style = TextStyle(fontFamily = Overpass, fontSize = u.sp(52f), fontWeight = FontWeight.Bold, color = Ink), maxLines = 1)
    // App settings, where newer TVs open Developer mode: its gear, as on the TV.
    Box(Modifier.at(u, 1600f - 96f - 64f, 80f, 64f, 64f).background(Color(0xFF2B2F36), RoundedCornerShape(u(32f))), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(u(30f))) { units(30f) { drawPath(gear, Ink) } }
    }
    for (r in 0 until 3) for (c in 0 until 6) {
        val k = r * 6 + c
        Box(Modifier.at(u, 96f + c * 238f, 220f + r * 156f, 214f, 128f).background(AppTile, RoundedCornerShape(u(20f))), contentAlignment = Alignment.Center) {
            if (k % 4 != 3) Box(Modifier.size(u(72f)).background(Brush.linearGradient(TileColours[k % 6]), RoundedCornerShape(u(16f))))
        }
    }
}

/** Samsung's Developer mode dialog, as Tizen draws it: the switch, the four boxes, OK and Cancel. */
@Composable
private fun Dialog(view: TvView, opened: State<Float>, u: Units) {
    val open by opened
    Box(
        Modifier.at(u, DLG_X, DLG_Y, 940f, 660f).graphicsLayer {
            alpha = open
            val s = 0.94f + 0.06f * open
            scaleX = s
            scaleY = s
        }.background(DialogGround, RoundedCornerShape(u(28f))),
    ) {
        val title = TextStyle(fontFamily = Overpass, fontSize = u.sp(44f), fontWeight = FontWeight.Bold, color = Ink)
        val row = TextStyle(fontFamily = Overpass, fontSize = u.sp(30f), color = Ink2)
        Text(stringResource(R.string.art_developer_mode), Modifier.at(u, 56f, 48f, 820f, 60f), style = title, maxLines = 1)
        Text(stringResource(R.string.art_developer_mode), Modifier.at(u, 56f, 150f, 500f, 44f), style = row, maxLines = 1)
        Switch(view.on, u)
        // The line under the switch, as two lines of the TV's grey text.
        Box(Modifier.at(u, 56f, 244f, 780f, 18f).background(Color(0xFF4A505B), RoundedCornerShape(u(9f))))
        Box(Modifier.at(u, 56f, 278f, 420f, 18f).background(Color(0xFF4A505B), RoundedCornerShape(u(9f))))
        Text(stringResource(R.string.art_host_pc_ip), Modifier.at(u, 56f, 326f, 600f, 40f), style = TextStyle(fontFamily = Overpass, fontSize = u.sp(28f), color = Ink2), maxLines = 1)
        for (i in 0 until 4) {
            AddressBox(view.boxes.getOrElse(i) { "0" }, view.typed.getOrElse(i) { false }, BOX[i], u)
            if (i < 3) Box(Modifier.at(u, BOX[i] + 188f, 452f, 8f, 8f).background(Color(0xFF8A909A), RoundedCornerShape(50)))
        }
        val key = TextStyle(fontFamily = Overpass, fontSize = u.sp(28f), fontWeight = FontWeight.Bold, color = Ink, textAlign = TextAlign.Center)
        for ((x, word) in listOf(198f to "OK", 482f to "Cancel")) {
            Box(Modifier.at(u, x, 528f, 260f, 72f).background(Key, RoundedCornerShape(u(36f))), contentAlignment = Alignment.Center) {
                Text(word, style = key, maxLines = 1)
            }
        }
        Rings(view.focus, u)
    }
}

/** On and Off; the white plate slides to the side that is chosen. */
@Composable
private fun Switch(on: Boolean, u: Units) {
    val side by animateFloatAsState(if (on) 0f else 1f, tween(240, easing = Expo), label = "switch")
    Box(Modifier.at(u, 584f, 136f, 300f, 68f).background(Well, RoundedCornerShape(u(34f)))) {
        Box(Modifier.at(u, 5f, 5f, 145f, 58f).graphicsLayer { translationX = side * 145f * u.z * density }.background(Ink, RoundedCornerShape(u(29f))))
        val word = TextStyle(fontFamily = Overpass, fontSize = u.sp(28f), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Box(Modifier.at(u, 0f, 0f, 150f, 68f), contentAlignment = Alignment.Center) { Text("On", style = word.copy(color = if (on) Color(0xFF151413) else Ink3), maxLines = 1) }
        Box(Modifier.at(u, 150f, 0f, 150f, 68f), contentAlignment = Alignment.Center) { Text("Off", style = word.copy(color = if (on) Ink3 else Color(0xFF151413)), maxLines = 1) }
    }
}

/** A box of the address; a part typed into it drops in from above. */
@Composable
private fun AddressBox(text: String, typed: Boolean, x: Float, u: Units) {
    Box(Modifier.at(u, x, 384f, 170f, 88f).background(Well, RoundedCornerShape(u(14f))).clip(RoundedCornerShape(u(14f))), contentAlignment = Alignment.Center) {
        val land = remember { Animatable(1f) }
        val seen = remember { arrayOf(text) }
        LaunchedEffect(text) {
            if (text != seen[0]) {
                seen[0] = text
                land.snapTo(0f)
                land.animateTo(1f, tween(220, easing = Expo))
            }
        }
        Text(
            text,
            Modifier.graphicsLayer {
                alpha = land.value
                compositingStrategy = CompositingStrategy.ModulateAlpha
                translationY = -(1f - land.value) * 14f * u.z * density
            },
            style = TextStyle(fontFamily = Overpass, fontSize = u.sp(44f), fontWeight = FontWeight.Bold, color = if (typed || text != "0") Ink else Zero),
            maxLines = 1,
        )
    }
}

/** The TV's focus: one ring on the switch, one that walks the boxes. */
@Composable
private fun Rings(focus: Int, u: Units) {
    val onSwitch by animateFloatAsState(if (focus == FOCUS_SWITCH) 1f else 0f, tween(160), label = "switch ring")
    val onBox by animateFloatAsState(if (focus >= 0) 1f else 0f, tween(160), label = "box ring")
    val walk = remember { Animatable(BOX[maxOf(0, focus)]) }
    LaunchedEffect(focus) { if (focus >= 0) walk.animateTo(BOX[focus], tween(220, easing = Expo)) }
    Box(Modifier.at(u, 583f, 135f, 157f, 70f).graphicsLayer { alpha = onSwitch; compositingStrategy = CompositingStrategy.ModulateAlpha }.border(u(5f), Focus, RoundedCornerShape(u(35f))))
    Box(
        Modifier.at(u, -8f, 376f, 186f, 104f).graphicsLayer {
            alpha = onBox
            compositingStrategy = CompositingStrategy.ModulateAlpha
            translationX = walk.value * u.z * density
        }.border(u(5f), Focus, RoundedCornerShape(u(20f))),
    )
}

private inline fun DrawScope.units(side: Float, block: DrawScope.() -> Unit) {
    val s = size.width / side
    scale(s, s, Offset.Zero) { block() }
}

private fun svg(d: String): Path = PathParser().parsePathString(d).toPath()
private val shelfLine = svg("M16 30v10a7 7 0 0 0 7 7h18a7 7 0 0 0 7-7V30")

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
