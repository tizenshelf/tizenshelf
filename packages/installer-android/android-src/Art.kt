// SPDX-License-Identifier: GPL-3.0-only
// The TV, close: a window onto its screen, drawn in the TV's own 1648 x 948 units at one scale. What
// is on the screen follows the engine's state (Home, Apps, the Developer mode dialog with its four
// boxes, the restart, the certificate, the new tile), and a camera pans the window to what matters.
// The camera only translates, one ease-out per move; nothing settles from a larger scale; nothing
// moves by itself while the installer waits. All motion is transform and opacity.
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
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
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.max
import kotlin.math.min

/** What the TV's screen shows. */
enum class Scene { HOME, APPS, DIALOG, BLACK }

/** The Developer mode dialog's focus: the On/Off switch, or a box of the address. */
const val FOCUS_SWITCH = -1
const val FOCUS_NONE = -2

/**
 * The TV as the person should see it. [boxes]: the four boxes of the Host PC IP; [typed]: which of
 * them this device typed (drawn bright, the others as the TV had them). [shelf]: the TizenShelf tile
 * is on Home, [share] how much of it is installed, [focused] whether the TV's focus is on it.
 * [trusted]: a tick, the TV took this device; [certificate]: Samsung's certificate over Home, for the
 * TV of this model.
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
    val trusted: Boolean = false,
    val certificate: String? = null,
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
private val Trust = Color(0xFF82E09F)
private val Paper = Color(0xFFF4F1EC)
private val OnPaper = Color(0xFF151413)
private val PaperLine = Color(0xFFCFC9C1)
private val Seal = Color(0xFF3E5F9E)
private val SealDeep = Color(0xFF22386A)

/** The TV in its own units: the body, and the screen inside it at (24, 24). */
private const val TV_W = 1648f
private const val TV_H = 948f
private const val SCREEN = 24f

/** The four boxes' left edges in the dialog, and the dialog's place on the screen. */
private val BOX = listOf(64f, 278f, 492f, 706f)
private const val DLG_X = 330f
private const val DLG_Y = 120f

/** Home and Apps share one grid: columns 240 apart from 96, a tile 200 wide. TizenShelf takes the second place on Home. */
private const val COLUMN = 240f
private fun columnX(i: Int) = 96f + i * COLUMN
private const val TILE = 200f
private const val TILE_Y = 580f
private const val SHELF = 1

/**
 * What the window always holds: 1000 x 720 units, the dialog (940 x 660) with room on every side, or
 * four columns of the grid from their left margin. A window of another shape shows more, never less.
 */
private const val ACROSS = 1000f
private const val DOWN = 720f

/** How long the camera pans. */
const val CAMERA_MS = 760

/** The window's shape for that: its height over its width. */
const val WINDOW_RATIO = DOWN / ACROSS

/**
 * Where the camera looks (TV units, the body's corner at 0, 0) in a window [w] by [h] units: Home and
 * Apps from their left margin, Home down to its tiles' labels, Apps from its title; the dialog in the
 * middle; the restart with the standby light under the dark screen.
 */
private fun cameraOf(scene: Scene, w: Float, h: Float): Offset {
    val fromLeft = if (w >= TV_W) TV_W / 2 else min(76f + w / 2, TV_W - w / 2)
    return when (scene) {
        Scene.HOME -> Offset(fromLeft, 918f - h / 2)
        Scene.APPS -> Offset(fromLeft, max(392f, SCREEN + h / 2))
        Scene.DIALOG -> Offset(824f, 474f)
        Scene.BLACK -> Offset(824f, 660f)
    }
}

/** A size in the drawing's units: text in it does not grow with the phone's text size. */
private class Units(val z: Float, val fontScale: Float) {
    operator fun invoke(v: Float): Dp = (v * z).dp
    fun sp(v: Float) = androidx.compose.ui.unit.TextUnit(v * z / fontScale, androidx.compose.ui.unit.TextUnitType.Sp)
}

private fun Modifier.at(u: Units, x: Float, y: Float, w: Float, h: Float) =
    this.offset(u(x), u(y)).requiredSize(u(w), u(h))

/** The window onto the TV, laid out as the TV shows it in every language. [description] is what TalkBack reads for it. */
@Composable
fun TvWindow(view: TvView, description: String, modifier: Modifier = Modifier) =
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) { Window(view, description, modifier) }

@Composable
private fun Window(view: TvView, description: String, modifier: Modifier) {
    val shape = RoundedCornerShape(28.dp)
    BoxWithConstraints(
        modifier.clip(shape).border(1.dp, Color.White.copy(alpha = 0.08f), shape)
            .clearAndSetSemantics { contentDescription = description },
    ) {
        // One scale for the window's size, whatever is on the TV: the camera pans, it does not zoom.
        val z = min(maxWidth.value / ACROSS, maxHeight.value / DOWN)
        val density = LocalDensity.current
        val u = remember(z, density.fontScale) { Units(z, density.fontScale) }
        val pxPerUnit = with(density) { z.dp.toPx() }
        val target = cameraOf(view.scene, maxWidth.value / z, maxHeight.value / z)
        val camera = remember { Animatable(target, Offset.VectorConverter) }
        LaunchedEffect(target) {
            // One move per change, from where the camera is: a change that comes during a move turns it, never reverses a whole pan.
            camera.animateTo(target, tween(CAMERA_MS, easing = Expo))
        }
        val dimmed by animateFloatAsState(if (view.dim) 0.5f else 1f, tween(320), label = "dim")
        val widthPx = with(density) { maxWidth.toPx() }
        val heightPx = with(density) { maxHeight.toPx() }
        val besides = maxWidth.value / z > TV_W
        WarmUp(u)
        // The wall behind the TV, painted only where the TV does not cover it: under it, beside it, or through a dimmed one.
        Box(
            Modifier.fillMaxSize().drawBehind {
                val foot = if (dimmed < 1f || besides) 0f else size.height / 2 + (TV_H - camera.value.y) * pxPerUnit - 1f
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

/** Every picture the TV shows later, for [WarmUp]. */
private val LATER = listOf(
    TvView(Scene.APPS),
    TvView(Scene.DIALOG, on = true, focus = FOCUS_SWITCH),
    TvView(Scene.HOME, shelf = true, share = 0.5f, focused = true, trusted = true, certificate = "Samsung"),
    TvView(Scene.HOME, shelf = true, share = 0.5f, focused = true),
)
private const val PASSES = 3
private var warm = false

/**
 * The GPU compiles a shader the first time something is drawn with it, 5 to 20 ms each: the dialog's
 * opening stood still for 60 ms on it, and most people run the installer once. So the app's first
 * frames also draw what comes later behind the wall, where nobody sees it: whole, as a layer that
 * fades, and as one that grows.
 */
@Composable
private fun WarmUp(u: Units) {
    var pass by remember { mutableIntStateOf(if (warm) PASSES else 0) }
    if (pass == PASSES) return
    LaunchedEffect(Unit) {
        warm = true
        while (pass < PASSES) withFrameNanos { pass++ }
    }
    Box(Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).requiredSize(u(TV_W), u(TV_H))) {
        for (view in LATER) {
            Box(
                Modifier.fillMaxSize().graphicsLayer {
                    alpha = if (pass == 0) 1f else 0.5f
                    if (pass == 2) scaleX = 0.97f
                    if (pass == 2) scaleY = 0.97f
                },
            ) { Tv(view, u) }
        }
    }
    Box(Modifier.fillMaxSize().background(Glass))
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
            Layer({ apps.value }) { Apps(dialog, u) }
            Scrim(view)
        }
        Layer({ if (black.value < 1f) 1f else 0f }) { Dialog(view, dialog, u) }
        // The restart: the picture goes dark, then Home comes back.
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = black.value; compositingStrategy = CompositingStrategy.ModulateAlpha }.background(Color(0xFF040405)))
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

/** App tiles for what a TV has apps for, not real apps: other apps' marks are not ours to draw. Quiet, so the new tile is the bright one. */
private class App(top: Long, bottom: Long, glyph: String) {
    val colours = listOf(Color(top), Color(bottom))
    val glyph: Path = PathParser().parsePathString(glyph).toPath()
}

private val APPS = listOf(
    App(0xFF3E5F9E, 0xFF22386A, "M8 5v14l11-7z"),
    App(0xFF8E3A44, 0xFF551F28, "M12 3v10.55a4 4 0 1 0 2 3.45V7h4V3z"),
    App(0xFF2F7A63, 0xFF184638, "M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5z"),
    App(0xFF65509E, 0xFF3A2C68, "M7.5 6h9a4 4 0 0 1 4 3.5l1 7A2.4 2.4 0 0 1 17.5 18.3L15 16H9l-2.5 2.3A2.4 2.4 0 0 1 2.5 16.5l1-7a4 4 0 0 1 4-3.5z"),
    App(0xFF2D7284, 0xFF17414D, "M19.35 10.04a7.5 7.5 0 0 0-14-2A6 6 0 0 0 6 20h13a5 5 0 0 0 .35-9.96z"),
)

/** An app's tile or its icon in Apps: its colours, corner to corner, and its glyph at half the size. */
private fun Modifier.app(app: App, radius: Float) = drawWithCache {
    val ground = Brush.linearGradient(app.colours, Offset.Zero, Offset(size.width, size.height))
    onDrawBehind {
        drawRoundRect(ground, cornerRadius = CornerRadius(size.width * radius))
        translate(size.width / 4, size.height / 4) {
            scale(size.width / 48f, size.width / 48f, Offset.Zero) { drawPath(app.glyph, Color.White, alpha = 0.92f) }
        }
    }
}

@Composable
private fun Home(view: TvView, u: Units) {
    val sheet = animateFloatAsState(if (view.certificate != null) 1f else 0f, tween(420, easing = Expo), label = "certificate")
    // What the certificate covers is not painted under it once it lies there.
    Box(
        Modifier.fillMaxSize().drawWithContent {
            val k = size.width / 1600f
            if (sheet.value == 1f) clipRect(256f * k, 356f * k, 856f * k, 712f * k, ClipOp.Difference) { this@drawWithContent.drawContent() }
            else drawContent()
        },
    ) {
        // The featured picture's light: cool from the top left, warm at the top right.
        Box(
            Modifier.fillMaxSize().ground(Color(0xFF1D2430), Color(0xFF0C0E12), 0.64f) { size ->
                listOf(
                    Brush.radialGradient(listOf(Color(0x4D5A78BE), Color.Transparent), Offset(size.width * 0.12f, 0f), size.width * 0.62f),
                    Brush.radialGradient(listOf(Color(0x40FF8A4C), Color.Transparent), Offset(size.width * 0.62f, size.height * 0.24f), size.width * 0.5f),
                )
            },
        )
        // The featured title gives way to the certificate over it.
        val text = TextStyle(fontFamily = Overpass, color = Ink, fontWeight = FontWeight.Bold)
        val title = Modifier.graphicsLayer { alpha = 1f - sheet.value; compositingStrategy = CompositingStrategy.ModulateAlpha }
        Text(stringResource(R.string.art_tonight), Modifier.at(u, 96f, 318f, 780f, 80f).then(title), style = text.copy(fontSize = u.sp(64f)), maxLines = 1)
        Text(stringResource(R.string.art_continue), Modifier.at(u, 96f, 410f, 780f, 44f).then(title), style = text.copy(fontSize = u.sp(32f), color = Ink3, fontWeight = FontWeight.Normal), maxLines = 1)
        // The new tile takes its place in the row: the ones after it make room once.
        val made = animateFloatAsState(if (view.shelf) 1f else 0f, tween(420, easing = Expo), label = "place")
        APPS.forEachIndexed { i, app ->
            Box(
                Modifier.at(u, columnX(i), TILE_Y, TILE, TILE).graphicsLayer {
                    translationX = if (i >= SHELF) made.value * COLUMN * u.z * density else 0f
                }.app(app, 0.2f),
            )
        }
        Layer({ made.value }) { Shelf(view, u) }
        val tick = animateFloatAsState(if (view.trusted) 1f else 0f, tween(320, easing = Expo), label = "trusted")
        Canvas(
            Modifier.at(u, 904f, 322f, 112f, 112f).graphicsLayer {
                alpha = tick.value
                translationY = (1f - tick.value) * 24f * u.z * density
            },
        ) {
            drawCircle(Trust)
            units(24f) { translate(3.6f, 3.6f) { scale(0.7f, 0.7f, Offset.Zero) { drawPath(check, OnPaper) } } }
        }
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = sheet.value; compositingStrategy = CompositingStrategy.ModulateAlpha }.background(Color(0x99000000)))
    }
    // The model stays on the sheet while it leaves.
    val model = remember { arrayOf("") }
    view.certificate?.let { model[0] = it }
    Certificate(model[0], sheet, u)
}

/** Samsung's certificate for this TV, as a sheet of paper with its seal: what the sign-in gets. */
@Composable
private fun Certificate(model: String, shown: State<Float>, u: Units) {
    Box(
        Modifier.at(u, 246f, 346f, 620f, 376f).graphicsLayer {
            alpha = shown.value
            translationY = (1f - shown.value) * 48f * u.z * density
        }.background(Paper, RoundedCornerShape(u(20f))),
    ) {
        val text = TextStyle(fontFamily = Overpass, fontWeight = FontWeight.Bold, color = OnPaper)
        Text("Samsung", Modifier.at(u, 52f, 46f, 500f, 60f), style = text.copy(fontSize = u.sp(48f)), maxLines = 1)
        Text(model, Modifier.at(u, 52f, 112f, 500f, 44f), style = text.copy(fontSize = u.sp(32f), fontWeight = FontWeight.Normal), maxLines = 1)
        for ((y, w) in listOf(208f to 330f, 244f to 290f, 280f to 180f)) {
            Box(Modifier.at(u, 52f, y, w, 14f).background(PaperLine, RoundedCornerShape(u(7f))))
        }
        // The seal: two ribbons, the disc and its tick.
        Canvas(Modifier.at(u, 440f, 188f, 132f, 164f)) {
            val k = size.width / 132f
            scale(k, k, Offset.Zero) {
                drawPath(ribbons, SealDeep)
                drawCircle(Seal, 60f, Offset(66f, 62f))
                drawCircle(Color.White, 48f, Offset(66f, 62f), alpha = 0.5f, style = Stroke(3f))
                translate(36f, 32f) { scale(2.5f, 2.5f, Offset.Zero) { drawPath(check, Color.White) } }
            }
        }
    }
}

/** The new tile: the veil over it lifts as the install goes; with the TV's focus it grows and gets its ring. */
@Composable
private fun Shelf(view: TvView, u: Units) {
    val share by animateFloatAsState(view.share.coerceIn(0f, 1f), tween(260, easing = Expo), label = "share")
    val grow by animateFloatAsState(if (view.focused) 1.08f else 1f, tween(520, easing = Expo), label = "focus")
    val ring by animateFloatAsState(if (view.focused) 1f else 0f, tween(320), label = "ring")
    val label by animateFloatAsState(if (view.focused) 1f else 0f, tween(360, easing = Expo), label = "label")
    val x = columnX(SHELF)
    Box(Modifier.at(u, x, TILE_Y, TILE, TILE).graphicsLayer { scaleX = grow; scaleY = grow }) {
        Canvas(Modifier.fillMaxSize()) { units(64f) { mark() } }
        // Clipped to the tile, so its lower edge stays straight while it lifts.
        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(u(47f)))) {
            Box(
                Modifier.fillMaxSize().graphicsLayer {
                    scaleY = 1f - share
                    transformOrigin = TransformOrigin(0.5f, 0f)
                }.background(Color(0xBD0A0C10)),
            )
        }
        if (view.failed) Box(Modifier.align(Alignment.TopEnd).offset(u(12f), u(-12f)).size(u(48f)).border(u(7f), Glass, RoundedCornerShape(50)).background(Bad, RoundedCornerShape(50)))
    }
    // The ring is drawn at the focused size from the start: it fades in, it does not shrink into place.
    Box(Modifier.at(u, x - 20f, TILE_Y - 20f, TILE + 40f, TILE + 40f).graphicsLayer { alpha = ring; compositingStrategy = CompositingStrategy.ModulateAlpha }.border(u(6f), Focus, RoundedCornerShape(u(63f))))
    Text(
        "TizenShelf",
        Modifier.at(u, x - 75f, 816f, TILE + 150f, 38f).graphicsLayer {
            alpha = label
            compositingStrategy = CompositingStrategy.ModulateAlpha
            translationY = (1f - label) * 8f * u.z * density
        },
        style = TextStyle(fontFamily = Overpass, fontSize = u.sp(30f), fontWeight = FontWeight.Bold, color = Ink, textAlign = TextAlign.Center),
        maxLines = 1,
    )
}

private val gear = PathParser().parsePathString(
    "M15 4.5l2 .4.6 2.4 1.9.8 2.1-1.3 1.6 1.6-1.3 2.1.8 1.9 2.4.6.4 2-.4 2-2.4.6-.8 1.9 1.3 2.1-1.6 1.6-2.1-1.3-1.9.8-.6 2.4-2 .4-2-.4-.6-2.4-1.9-.8-2.1 1.3-1.6-1.6 1.3-2.1-.8-1.9-2.4-.6-.4-2 .4-2 2.4-.6.8-1.9-1.3-2.1 1.6-1.6 2.1 1.3 1.9-.8.6-2.4zM15 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
).toPath()

@Composable
private fun Apps(dialog: State<Float>, u: Units) {
    Box(Modifier.fillMaxSize().ground(Color(0xFF1A1F27), Color(0xFF0B0D11), 0.7f))
    // The title goes under the open dialog, or a long one shows a piece of a word beside it.
    Text(stringResource(R.string.art_apps), Modifier.at(u, 96f, 76f, 700f, 66f).graphicsLayer { alpha = 1f - dialog.value; compositingStrategy = CompositingStrategy.ModulateAlpha }, style = TextStyle(fontFamily = Overpass, fontSize = u.sp(52f), fontWeight = FontWeight.Bold, color = Ink), maxLines = 1)
    // App settings, where newer TVs open Developer mode: its gear, as on the TV.
    Box(Modifier.at(u, 1600f - 96f - 64f, 80f, 64f, 64f).background(Color(0xFF2B2F36), RoundedCornerShape(u(32f))), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(u(30f))) { units(30f) { drawPath(gear, Ink) } }
    }
    for (r in 0 until 3) for (c in 0 until 6) {
        val k = r * 6 + c
        Box(Modifier.at(u, columnX(c), 220f + r * 156f, TILE, 128f).background(AppTile, RoundedCornerShape(u(20f))), contentAlignment = Alignment.Center) {
            if (k % 4 != 3) Box(Modifier.size(u(72f)).app(APPS[k % APPS.size], 0.22f))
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
        // A new part starts above its box in the frame it comes in; the first one stands already.
        val first = remember { text }
        val land = remember(text) { Animatable(if (text == first) 1f else 0f) }
        LaunchedEffect(land) { land.animateTo(1f, tween(220, easing = Expo)) }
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
private val check = svg("M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z")
private val ribbons = svg("M30 90v74l20-14 14 14V100zM102 90v74l-20-14-14 14V100z")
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
