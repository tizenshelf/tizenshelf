// SPDX-License-Identifier: GPL-3.0-only
// The header of every step: one line across the width, a shelf. What stands on it says where the person is
// (Shelf.kt moves it): TVs that pass, the TV with its name, the address as it is typed, a signature, the
// install, the app. Drawn in units of a phone 412 wide, the shelf 58 above the foot. The drawing reads the
// clock as it draws: nothing is composed or laid out while it moves.
package io.github.tizenshelf.tizenshelf.installer

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.provider.Settings
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.Canvas
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.LayoutDirection
import androidx.core.content.res.ResourcesCompat
import java.text.NumberFormat
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/** The film's own size: 412 x 320, the shelf at 262. */
const val LINE_RATIO = 320f / 412f
private const val ACROSS = 412f
/** The least height at full size: a shorter window takes the empty space over the largest TV first. */
private const val DOWN = 284f
private const val BELOW = 58f
private const val STROKE = 3f

private class Ink(val line: Color, val screen: Color, val muted: Color, val bar: Color, val bad: Color)

/** What stands on the shelf; [description] is what TalkBack reads for it. [still]: at rest from its first frame. */
@Composable
fun Line(thing: Thing, description: String, still: Boolean, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val pens = remember(context) { Pens(context) }
    val shelf = remember { Shelf() }
    val frame = remember { mutableLongStateOf(0L) }
    remember(thing, still) { if (still) shelf.rest(thing) }
    LaunchedEffect(thing, still) {
        // With animations off the end picture comes at once, in a short fade.
        val scale = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        if (!still) if (scale == 0f) shelf.rest(thing, fades = true) else shelf.put(thing)
        val step = { nanos: Long ->
            shelf.frame(nanos, if (scale == 0f) 1f else 1f / scale)
            frame.longValue = nanos
        }
        withFrameNanos(step)
        while (shelf.moves) if (shelf.loops) withInfiniteAnimationFrameNanos(step) else withFrameNanos(step)
    }
    val extra = LocalExtra.current
    val ink = Ink(MaterialTheme.colorScheme.onSurface, extra.overlay.copy(alpha = 0.83f), extra.muted, extra.accent, extra.bad)
    // A layer of its own: a frame of the line draws the line only.
    Canvas(modifier.graphicsLayer().clearAndSetSemantics { contentDescription = description; role = Role.Image }) {
        frame.longValue
        Picture(this, shelf, ink, pens).draw()
    }
}

/** The fonts of the words on the TV and of the number, and the paths that do not change. */
private class Pens(context: Context) {
    private val heavy = ResourcesCompat.getFont(context, R.font.overpass_extrabold)
    private val strong = ResourcesCompat.getFont(context, R.font.overpass_bold)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    val path = Path()
    val signature = Signature()
    val percent: NumberFormat = NumberFormat.getPercentInstance()

    /** [tabular]: digits of one width, so that nothing moves when one takes the place of another. */
    fun text(size: Float, bold: Boolean = false, tabular: Boolean = false): Paint = paint.apply {
        typeface = if (bold) strong else heavy ?: Typeface.DEFAULT_BOLD
        textSize = size
        letterSpacing = 0f
        fontFeatureSettings = if (tabular) "tnum" else null
        textAlign = Paint.Align.LEFT
    }

    /** The app's mark in its 64 x 64 units: the bag, and its handle from the bag's top edge to its open end. */
    val bag = PathParser().parsePathString("M19.52 24.2H37.36V28.641A2.05 2.05 0 1 0 39.9 28.641V24.2H44.48Q46.04 24.2 46.23 25.76L47.99 49.16Q48.19 51.89 45.45 51.89H18.55Q15.81 51.89 16.01 49.16L17.77 25.76Q17.96 24.2 19.52 24.2ZM27.42 30.25A2.05 2.05 0 1 0 23.32 30.25A2.05 2.05 0 1 0 27.42 30.25Z").toPath()
    private val handle = PathParser().parsePathString("M38.63 24.2V19.52A6.63 6.63 0 0 0 25.37 19.52V20.11").toPath()
    private val measure = PathMeasure().apply { setPath(handle, false) }

    fun handle(share: Float): Path = path.apply {
        rewind()
        measure.getSegment(0f, measure.length * share, this)
    }
}

/** The signature's points, and how far along it each one is: the pen keeps a hand's speed. */
private class Signature {
    val x = FloatArray(POINTS)
    val up = FloatArray(POINTS)
    private val along = FloatArray(POINTS)
    private var width = 0f

    /** For a shelf [w] wide: the letters keep their size in the middle, the line runs on to both ends. */
    fun fit(w: Float) {
        if (w == width) return
        width = w
        val side = (w - ACROSS) / 2
        for (i in 0 until POINTS) {
            val u = i / (POINTS - 1f)
            if (u < WRITTEN_FROM) {
                x[i] = u / WRITTEN_FROM * (88f + side)
                up[i] = 0f
            } else if (u > WRITTEN_TO) {
                x[i] = mix(326f + side, w, (u - WRITTEN_TO) / (1 - WRITTEN_TO))
                up[i] = 0f
            } else {
                val v = (u - WRITTEN_FROM) / (WRITTEN_TO - WRITTEN_FROM)
                val letters = v * (HEIGHTS.size + 0.9f)
                val letter = min(HEIGHTS.size, floor(letters).toInt())
                val turn = (letters - letter) * 2 * PI.toFloat()
                val height = HEIGHTS.getOrElse(letter) { 0f } * (1 - cos(turn)) / 2
                x[i] = side + mix(88f, 326f, v) - WIDTHS.getOrElse(letter) { 0f } * sin(turn) * min(1f, v * 12) + height * 0.3f
                up[i] = height + if (letter == HEIGHTS.size) 9 * sin(turn / 2) else 0f
            }
            along[i] = if (i == 0) 0f else along[i - 1] + hypot(x[i] - x[i - 1], up[i] - up[i - 1])
        }
    }

    /** The line with the signature as far as it is [written] and not yet [pulled] straight, as one path. */
    fun trace(path: Path, written: Float, pulled: Float, w: Float, at: (Float, Float) -> Offset) {
        fit(w)
        val pen = written * (along[POINTS - 1] + 60) - 30
        path.rewind()
        for (i in 0 until POINTS) {
            val u = i / (POINTS - 1f)
            val k = Soft.transform(unit((pen - along[i]) / 26)) * (1 - InOut.transform(unit(pulled * 1.55f - u * 0.55f)))
            val point = at(mix(u * w, x[i], k), up[i] * k)
            if (i == 0) path.moveTo(point.x, point.y) else path.lineTo(point.x, point.y)
        }
    }

    companion object {
        private const val POINTS = 600
        private const val WRITTEN_FROM = 0.13f
        private const val WRITTEN_TO = 0.88f
        private val HEIGHTS = floatArrayOf(128f, 36f, 50f, 32f, 92f, 30f)
        private val WIDTHS = floatArrayOf(20f, 12f, 13f, 11f, 15f, 10f)
            }
}

private val TILE = Color(0xFFECE4D6)
private val INK = Color(0xFF1D1A17)

/** One frame of [shelf]. Right to left it is mirrored; an address and a number still read left to right. */
private class Picture(private val scope: DrawScope, private val shelf: Shelf, private val ink: Ink, private val pens: Pens) {
    private val k = min(scope.size.width / ACROSS, scope.size.height / DOWN)
    private val w = scope.size.width / k
    private val foot = scope.size.height - BELOW * k
    private val now = shelf.now
    private val alpha = shelf.fade.at(now)
    private val stroke = Stroke(STROKE * k, cap = StrokeCap.Round, join = StrokeJoin.Round)
    private val rtl = scope.layoutDirection == LayoutDirection.Rtl

    /** From units to pixels: [x] from the side the words start on, [up] from the shelf. */
    private fun at(x: Float, up: Float) = Offset((if (rtl) w - x else x) * k, foot - up * k)

    fun draw() {
        if (alpha < 1f) run(0f, w, 0f, ink.line, 1f - alpha)
        val pull = shelf.pull.at(now)
        val pen = shelf.pen.at(now)
        if (pen > 0f && pull < 1f) {
            pens.signature.trace(pens.path, pen, pull, w, ::at)
            scope.drawPath(pens.path, ink.line, alpha, stroke)
        } else {
            val gone = shelf.gone.at(now)
            val side = scope.size.width / 2 * gone
            if (gone < 1f) scope.clipRect(left = side, right = scope.size.width - side) { line() }
        }
        for (search in shelf.searches) for (box in search.boxes(now)) stand(box, 0f)
        val size = modelSize()
        for (tv in shelf.tvs) tv(tv, size)
        app()
        number()
    }

    // ---- The line -----------------------------------------------------------------------------

    private fun line() {
        val rest = shelf.rest.at(now)
        val wave = shelf.wave.at(now)
        val edge = shelf.edge.at(now)
        if (rest == 0f && wave == 0f) return run(0f, w, 0f, ink.line, alpha)
        val end = w * edge
        val known = shelf.known.at(now)
        val height = 4.5f * wave * mix(1f, Soft.transform(unit(edge / 0.06f)) * (1 - Soft.transform(unit((edge - 0.92f) / 0.08f))), known)
        val from = min(w, end + if (edge < 0.985f) 9 * rest else 0f)
        if (from < w) run(from, w, 0f, ink.line, alpha * mix(1f, 0.2f, rest))
        if (end > 0f) run(0f, end, height, lerp(ink.line, ink.bad, shelf.bad.at(now)), alpha)
    }

    /** The line between two places, with its ripples, and with a wave that moves along it. */
    private fun run(from: Float, to: Float, wave: Float, colour: Color, alpha: Float) {
        val ripples = shelf.ripples
        if (wave == 0f && !ripples) return scope.drawLine(colour, at(from, 0f), at(to, 0f), stroke.width, StrokeCap.Round, alpha = alpha)
        val phase = (now * 0.045 % (6.4 * 2 * PI)).toFloat()
        val path = pens.path
        path.rewind()
        var x = from
        while (true) {
            var down = if (ripples) shelf.ripple(x, w / 2) else 0f
            if (wave > 0f) down += wave * sin((x - phase) / 6.4f) * min(1f, (to - x) / 18f)
            val point = at(x, -down)
            if (x == from) path.moveTo(point.x, point.y) else path.lineTo(point.x, point.y)
            if (x == to) break
            x = min(to, x + 2f)
        }
        scope.drawPath(path, colour, alpha, stroke)
    }

    // ---- TVs ----------------------------------------------------------------------------------

    private fun rect(box: Box): RoundRect {
        val middle = at(w / 2 + box.cx, box.stem)
        val r = min(box.r, min(box.h, box.w) / 2) * k
        return RoundRect(middle.x - box.w / 2 * k, middle.y - box.h * k, middle.x + box.w / 2 * k, middle.y, CornerRadius(r))
    }

    private fun stand(box: Box, lit: Float) {
        if (box.h < 0.4f) return
        val rect = rect(box)
        val size = Size(rect.width, rect.height)
        val corner = Offset(rect.left, rect.top)
        if (lit > 0f) scope.drawRoundRect(ink.screen, corner, size, rect.topLeftCornerRadius, alpha = alpha * lit)
        scope.drawRoundRect(ink.line, corner, size, rect.topLeftCornerRadius, stroke, alpha)
        if (box.stem > 0f) scope.drawLine(ink.line, at(w / 2 + box.cx, 0f), at(w / 2 + box.cx, box.stem), stroke.width, alpha = alpha)
    }

    private fun tv(tv: ShelfTv, size: Float) {
        val box = tv.box(now)
        if (box.h < 0.4f) return
        stand(box, tv.lit.at(now))
        for (face in tv.faces) {
            val shown = face.alpha.at(now) * alpha
            if (shown == 0f) continue
            val near = face.near
            if (near != null) near(face, near, box, shown)
            else if (face.key == Thing.Trusted) tick(box, face.drawn.at(now), shown)
            else model(face.key as String, box, size, shown)
        }
    }

    private fun words(text: String, x: Float, y: Float, paint: Paint, colour: Color, alpha: Float) {
        paint.color = colour.copy(alpha = colour.alpha * alpha).toArgb()
        scope.drawIntoCanvas { it.nativeCanvas.drawText(text, x, y, paint) }
    }

    /** The models in a row have one size, the smallest that any needs; a TV that comes brings it with it. */
    private fun modelSize(): Float {
        val paint = pens.text(26 * k)
        var fits = 1f
        for (tv in shelf.tvs) for (face in tv.faces) {
            val model = face.key as? String ?: continue
            val own = min(1f, (tv.box(now).w - 24) * k / paint.measureText(model))
            fits = min(fits, mix(1f, own, tv.grow.at(now)))
        }
        return 26 * k * fits
    }

    private fun model(model: String, box: Box, size: Float, shown: Float) {
        val paint = pens.text(size)
        val middle = at(w / 2 + box.cx, box.stem + box.h / 2)
        words(model, middle.x - paint.measureText(model) / 2, middle.y + paint.textSize * 0.35f + (1 - shown / alpha) * 6 * k, paint, ink.line, shown)
    }

    private fun tick(box: Box, drawn: Float, shown: Float) {
        if (drawn == 0f) return
        val middle = at(w / 2 + box.cx, 82f)
        val points = TICK.map { middle + it * k }
        val first = (points[1] - points[0]).getDistance()
        val second = (points[2] - points[1]).getDistance()
        val length = (first + second) * drawn
        val path = pens.path
        path.rewind()
        path.moveTo(points[0].x, points[0].y)
        val turn = points[0] + (points[1] - points[0]) * min(1f, length / first)
        path.lineTo(turn.x, turn.y)
        if (length > first) (points[1] + (points[2] - points[1]) * ((length - first) / second)).let { path.lineTo(it.x, it.y) }
        scope.drawPath(path, ink.line, shown, Stroke(5 * k, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }

    /** A title over the address (or over a word), and the bar under the part that is typed. */
    private fun near(face: Face, near: Thing.Near, box: Box, shown: Float) {
        val middle = at(w / 2 + box.cx, 0f)
        near.title?.let { title ->
            val paint = pens.text(16 * k, bold = true)
            words(title, middle.x - paint.measureText(title) / 2, middle.y - 146 * k, paint, ink.muted, shown)
        }
        var size = 39 * k
        size *= min(1f, (NEAR_WIDTH - 32) * k / sum(FloatArray(near.parts.size) { max(first(near.parts[it].room, size), first(near.parts[it].text, size)) }, size))
        val widths = FloatArray(near.parts.size) {
            val digits = face.digits.getValue(it).at(now)
            val whole = digits.toInt()
            mix(first(near.parts[it].text, size, whole), first(near.parts[it].text, size, whole + 1), digits - whole)
        }
        val y = middle.y - (if (near.title == null) 90 else 84) * k
        var x = middle.x - sum(widths, size) / 2
        val starts = FloatArray(widths.size)
        near.parts.forEachIndexed { index, part ->
            starts[index] = x
            part(face, index, part, x, widths[index], y, size, shown)
            x += widths[index]
            if (index < widths.lastIndex) {
                val paint = pens.text(size, tabular = true)
                words(".", x + (size * DOT - paint.measureText(".")) / 2, y, paint, ink.muted, shown)
            }
            x += size * DOT
        }
        val bar = face.bar.at(now) * shown
        if (bar == 0f) return
        // The bar's ends walk over the parts: a whole step is a part and the dot after it.
        fun start(of: Float): Float = floor(of).toInt().coerceIn(0, starts.lastIndex).let { mix(starts[it], starts[min(it + 1, starts.lastIndex)], unit(of - it)) }
        fun end(of: Float): Float = start(of - 1).let { from ->
            val part = floor(of - 1).toInt().coerceIn(0, widths.lastIndex)
            from + mix(widths[part], widths[min(part + 1, widths.lastIndex)], unit(of - 1 - part))
        }
        val from = start(face.barFrom.at(now))
        scope.drawRoundRect(if (near.bar == Bar.Wrong) ink.bad else ink.bar, Offset(from, middle.y - 64 * k), Size(end(face.barTo.at(now)) - from, 3 * k), CornerRadius(1.5f * k), alpha = bar)
    }

    /** The width of a text's first [digits]; one that is not there yet counts as a "0". */
    private fun first(text: String, size: Float, digits: Int = text.length): Float {
        val paint = pens.text(size, tabular = true)
        return paint.measureText(text, 0, min(digits, text.length)) + max(0, digits - text.length) * paint.measureText("0")
    }

    private fun sum(widths: FloatArray, size: Float) = widths.sum() + size * DOT * (widths.size - 1)

    /** A part's digits: a new one drops in, what the TV had before goes. */
    private fun part(face: Face, index: Int, part: Part, x: Float, width: Float, y: Float, size: Float, shown: Float) {
        val paint = pens.text(size, tabular = true)
        val since = face.changed[index]?.let { ((now - it) / Shelf.DIGIT_MS).toFloat() } ?: 1f
        val before = face.before[index]
        if (before != null && !before.typed && part.typed && since < 1f) {
            words(before.text, x, y, paint, ink.muted, shown * (1 - since))
        }
        val kept = if (since < 1f) face.kept.getValue(index) else part.text.length
        val colour = if (part.typed) ink.line else ink.muted
        if (kept > 0) words(part.text.substring(0, kept), x, y, paint, colour, shown)
        if (kept < part.text.length) {
            val new = ExpoOut.transform(unit(since))
            val old = paint.measureText(part.text, 0, kept)
            // It shows as its place opens, so it never stands on the dot after it.
            val open = unit((width - old) / paint.measureText(part.text, kept, part.text.length))
            words(part.text.substring(kept), x + old, y + (1 - new) * 7 * k, paint, colour, shown * new * open)
        }
    }

    // ---- The app and the number ------------------------------------------------------------------------

    private fun app() {
        val app = shelf.app
        val grow = app.grow.at(now)
        val rect = rect(Box(0f, 150 * mix(0.72f, 1f, grow), 150 * grow, 35.2f, 0f))
        if (rect.height < 0.4f * k) return
        val whole = at(w / 2, 75f)
        val half = 75 * k
        val fill = app.fill.at(now)
        if (fill > 0f) {
            pens.path.rewind()
            pens.path.addRoundRect(rect)
            scope.clipPath(pens.path) { drawRect(TILE, Offset(rect.left, rect.bottom - rect.height * fill), Size(rect.width, rect.height * fill), alpha) }
        }
        val corner = Offset(rect.left, rect.top)
        val size = Size(rect.width, rect.height)
        val rim = app.rim.at(now)
        // Under a whole rim the line would still show as a hair at both its edges.
        if (rim < 1f) scope.drawRoundRect(ink.line, corner, size, rect.topLeftCornerRadius, stroke, alpha)
        if (rim > 0f) scope.drawRoundRect(TILE, corner, size, rect.topLeftCornerRadius, Stroke((STROKE + 0.8f) * k), alpha * rim)
        val shown = app.alpha.at(now) * alpha
        val bag = app.bag.at(now)
        if (shown == 0f || bag == 0f) return
        val colour = lerp(ink.line, INK, fill)
        val m = 150 * k / 64
        val canvas = scope.drawContext.canvas
        canvas.save()
        scope.drawContext.transform.translate(whole.x - half, whole.y - half)
        scope.drawContext.transform.scale(m, m, Offset.Zero)
        scope.translate(0f, (bag - 1) * 10) { drawPath(pens.bag, colour, shown * unit(bag * 5)) }
        val handle = app.handle.at(now)
        if (handle > 0f) {
            // It ends flat on the bag's top edge, and round where it is open.
            canvas.clipRect(0f, 0f, 64f, 24.2f)
            scope.drawPath(pens.handle(handle), colour, shown, Stroke(2.54f, cap = StrokeCap.Round))
        }
        canvas.restore()
    }

    private fun number() {
        val shown = shelf.numberShown.at(now)
        if (shown == 0f) return
        val paint = pens.text(104 * k)
        paint.letterSpacing = -4 / 104f
        // The line's words start at the same margin.
        val margin = MARGIN_DP * scope.density
        val text = pens.percent.format(shelf.number.at(now).toDouble())
        val x = if (rtl) scope.size.width - margin - paint.measureText(text) else margin
        words(text, x, foot - 48 * k + (1 - shown) * 10 * k, paint, ink.line, shown * alpha)
    }

    private companion object {
        const val NEAR_WIDTH = 364f
        const val DOT = 0.52f
        const val MARGIN_DP = 24f
        val TICK = listOf(Offset(-23f, 1f), Offset(-7f, 17f), Offset(24f, -16f))
    }
}
