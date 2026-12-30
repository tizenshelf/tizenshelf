// SPDX-License-Identifier: GPL-3.0-only
// The motion of the header's line (Line.kt draws it): what stands on the shelf and the measures of each
// shape at each moment. A shape is built from its own width, height, corner and stand, never from the points
// of another one. Every measure starts from what it is now, so a change in the middle of a motion does not
// jump. The page on a computer moves the same way (packages/installer/src/ui/shelf.ts).
package io.github.tizenshelf.tizenshelf.installer

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Easing
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** What stands on the shelf. Screens.kt (artFor) names it from the engine's state. */
sealed interface Thing {
    /** Nothing: the line at rest. */
    data object Empty : Thing

    /** The TV was on and is off: its screen goes dark before it sinks. */
    data object Off : Thing

    /** TVs pass by. */
    data object Search : Thing

    /** The TVs found, each with its model; the [chosen] one is lit. */
    data class Found(val models: List<String>, val chosen: Int = 0) : Thing

    /** The TV near, with what its screen has: a [title] over the [parts]. */
    data class Near(val title: String?, val parts: List<Part>, val bar: Bar = Bar.None) : Thing

    /** The TV with a tick: it trusts this device. */
    data object Trusted : Thing
    data object Signature : Thing

    /** The install: [share] while it is known, [whole] while the TV installs and nobody knows it. */
    data class Install(val share: Float? = null, val whole: Boolean = false, val failed: Boolean = false) : Thing

    /** The app; not [full], only its outline. */
    data class App(val full: Boolean = true) : Thing
}

/** One box of the address, or a word. [room]: the text it will hold, for the size of the whole. */
data class Part(val text: String, val typed: Boolean = true, val room: String = text)

/** The bar under the part with the TV's focus, or in red under all of a wrong address. */
sealed interface Bar {
    data object None : Bar
    data object Wrong : Bar
    data class Under(val part: Int) : Bar
}

val InOut = CubicBezierEasing(0.65f, 0f, 0.15f, 1f)
private val Pan = CubicBezierEasing(0.55f, 0f, 0.2f, 1f)
private val Fall = CubicBezierEasing(0.6f, 0f, 0.35f, 1f)
private val Foot = CubicBezierEasing(0.5f, 0f, 0.6f, 1f)
private val Pen = CubicBezierEasing(0.35f, 0f, 0.3f, 1f)
val Soft = Easing { it * it * (3 - 2 * it) }
private val Even = Easing { it }

fun mix(a: Float, b: Float, t: Float) = a + (b - a) * t
fun unit(v: Float) = v.coerceIn(0f, 1f)

/** A measure on its way: [aim] it anywhere at any time, it leaves from where it is. */
class Value(start: Float) {
    private var from = start
    private var to = start
    private var begin = 0.0
    private var ms = 0f
    private var ease: Easing = Even

    fun at(now: Double): Float = when {
        now >= begin + ms -> to
        now <= begin -> from
        else -> mix(from, to, ease.transform(((now - begin) / ms).toFloat()))
    }

    fun set(value: Float) {
        from = value
        to = value
        ms = 0f
    }

    /** Whether it had to turn: a measure that goes there already goes on. */
    fun aim(target: Float, now: Double, ms: Float, ease: Easing, delay: Float): Boolean {
        if (target == to) return false
        from = at(now)
        to = target
        begin = now + delay
        this.ms = ms
        this.ease = ease
        return true
    }
}

/** What a TV's screen shows: a model, the title with its parts, or the tick. */
class Face(val key: Any, var near: Thing.Near? = null) {
    val alpha = Value(0f)
    /** How much of the tick is drawn. */
    val drawn = Value(0f)
    /** The bar's left end and width, in shares of the parts (0 to their count), and its strength. */
    val barFrom = Value(0f)
    val barTo = Value(1f)
    val bar = Value(0f)
    /** For each part the text it had, when it changed, and how much of the new text stood already. */
    val before = HashMap<Int, Part>()
    val changed = HashMap<Int, Double>()
    val kept = HashMap<Int, Int>()
    /** How many digits wide each part is: it opens for a new one. */
    val digits = HashMap<Int, Value>()
}

/** A shape's place and size on the shelf at one moment; [stem] is the height of its stand. */
class Box(val cx: Float, val w: Float, val h: Float, val r: Float, val stem: Float)

class ShelfTv(val passing: Passing? = null) {
    var model = ""
    val cx = Value(0f)
    val w = Value(0f)
    val h = Value(0f)
    val r = Value(0f)
    val stem = Value(0f)
    val grow = Value(0f)
    val foot = Value(0f)
    val lit = Value(0f)
    val faces = ArrayList<Face>()

    fun box(now: Double): Box {
        val grown = grow.at(now)
        val own = Box(cx.at(now), w.at(now) * mix(0.72f, 1f, grown), h.at(now) * grown, r.at(now), stem.at(now) * foot.at(now))
        return passing?.place(own, passing.stop!! - passing.position(now), now) ?: own
    }
}

private class Size(val w: Float, val h: Float, val r: Float, val stem: Float)

private val YOURS = Size(208f, 118f, 12f, 16f)
private val NEAR = Size(364f, 206f, 18f, 0f)
private val AGAIN = Size(232f, 132f, 13f, 16f)
private val TWO = Size(164f, 93f, 11f, 14f)
private val THREE = Size(118f, 67f, 9f, 12f)

/** The TVs of a house: each of the search's TVs has another size. */
private val HOUSE = listOf(Size(172f, 98f, 11f, 16f), Size(236f, 132f, 14f, 16f), Size(140f, 80f, 10f, 16f), YOURS)
private const val REST = 620f
private const val BEAT = 1300f
private const val GO = 1040f
private const val GAP = 250f

/** The TVs that pass by: each rises as it comes to the middle, rests there, and sinks as it goes. */
class Passing(private val begin: Double, private val runs: Boolean) {
    val up = Value(0f)
    /** The one that comes to rest in the middle, once the search is over; [taken] when a [ShelfTv] goes on from it. */
    var stop: Int? = null
    var taken = false

    fun position(now: Double): Float {
        val t = (now - begin - REST).toFloat()
        if (!runs || t <= 0f) return 0f
        val n = floor(t / BEAT)
        return min(n + Pan.transform(unit((t - n * BEAT) / GO)), stop?.toFloat() ?: Float.MAX_VALUE)
    }

    /** Ends the search at the TV that comes next, or that rests. How long until it stands there. */
    fun end(now: Double): Float {
        val at = position(now)
        val next = ceil(at).toInt()
        stop = next
        return if (at == next.toFloat()) 0f else (begin + REST + (next - 1) * BEAT + GO - now).toFloat()
    }

    /** A TV [away] places from the middle: smaller and lower the farther it is. */
    fun place(own: Box, away: Float, now: Double): Box {
        val near = 1f - abs(away)
        val e = Soft.transform(unit(near * 1.12f))
        val up = up.at(now)
        return Box(own.cx + away * GAP, own.w * mix(0.8f, 1f, e), own.h * e * up, own.r, own.stem * Soft.transform(unit((near - 0.55f) / 0.45f)) * up)
    }

    fun boxes(now: Double): List<Box> {
        val at = position(now)
        return (max(0, floor(at).toInt())..ceil(at).toInt()).filter { !(taken && it == stop) }.map { index ->
            val size = HOUSE[index % HOUSE.size]
            place(Box(0f, size.w, size.h, size.r, size.stem), index - at, now)
        }
    }
}

/** Something set down on the shelf sends a small ripple out to both sides. */
class Drop(val at: Double, val height: Float)

private const val RIPPLE_MS = 1400

/** How much of the line waves while nobody knows the share. */
private const val SOME = 0.09f

class Shelf {
    var now = 0.0
        private set
    private var until = 0.0
    private var lastFrame = 0L

    /** When what went last is down: the next kind of thing rises then. */
    private var flat = 0.0
    var thing: Thing = Thing.Empty
        private set

    val searches = ArrayList<Passing>()
    val tvs = ArrayList<ShelfTv>()
    val drops = ArrayList<Drop>()

    /** The signature: how much is written, and how much of it is pulled straight again. */
    val pen = Value(0f)
    val pull = Value(1f)

    /** The install: the wave's end, the number, their strengths, the rest of the line muted, the failure. */
    val edge = Value(0f)
    val number = Value(0f)
    val numberShown = Value(0f)
    val wave = Value(0f)
    /** While the share is known the wave is born with the first bytes and flat again at the last. */
    val known = Value(0f)
    val rest = Value(0f)
    val bad = Value(0f)

    /** With animations off: how far the new picture has come. */
    val fade = Value(1f)

    /** The app takes the line in from both ends, until none is left under it. */
    val gone = Value(0f)
    val app = AppIcon()

    class AppIcon {
        val grow = Value(0f)
        val fill = Value(0f)
        val rim = Value(0f)
        val alpha = Value(0f)
        val bag = Value(0f)
        val handle = Value(0f)
    }

    /** The search and the wave move by themselves; anything else ends. */
    val loops: Boolean get() = runs && (thing == Thing.Search || (thing as? Thing.Install)?.failed == false)
    val moves: Boolean get() = loops || now < until
    private var runs = true

    /** Moves the clock to a frame; a frame that came late moves it by two at most, so that nothing leaps. */
    fun frame(nanos: Long, speed: Float) {
        if (lastFrame != 0L) now += min((nanos - lastFrame) / 1e6, 34.0) * speed
        lastFrame = if (moves) nanos else 0L
    }

    /** What stands there at the end, at once; another kind of thing [fades] in. */
    fun rest(next: Thing, fades: Boolean = false) {
        val other = next::class != thing::class
        put(next, runs = false)
        now = max(now, until)
        if (!fades || !other) return
        fade.set(0f)
        fade.go(1f, 180f, Even)
    }

    private fun Value.go(target: Float, ms: Float, ease: Easing, delay: Float = 0f) {
        if (aim(target, now, ms, ease, delay)) until = max(until, now + delay + ms)
    }

    private fun drop(delay: Float, height: Float) {
        drops.add(Drop(now + delay, height))
        until = max(until, now + delay + RIPPLE_MS)
    }

    fun put(next: Thing, runs: Boolean = true) {
        val same = next == thing && (runs == this.runs || next != Thing.Search)
        this.runs = runs
        if (same) return
        val before = thing
        thing = next
        tvs.removeAll { it.grow.at(now) == 0f && now >= flat }
        searches.removeAll { it.stop != null && (it.up.at(now) == 0f || it.taken && it.position(now) == it.stop!!.toFloat()) }
        drops.removeAll { it.at > now || now - it.at > RIPPLE_MS }
        val isTv = next is Thing.Found || next is Thing.Near || next == Thing.Trusted
        if (!isTv) lowerTvs(dark = next == Thing.Off)
        if (!isTv && next != Thing.Search) endSearch()
        if (next !is Thing.App) lowerApp()
        if (next !is Thing.Install) endInstall()
        if (before == Thing.Signature && next != Thing.Signature) pullSignature()
        val wait = max(0.0, flat - now).toFloat()
        when (next) {
            Thing.Empty, Thing.Off -> {}
            Thing.Search -> search(wait)
            is Thing.Found -> found(next, wait)
            is Thing.Near -> {
                val title = next.title ?: next.parts.first().text
                val face = Triple(title, next.bar == Bar.Wrong, next.parts.map { it.room })
                show(main(), NEAR, face, wait) { type(it, next) }
            }
            Thing.Trusted -> show(main(), AGAIN, Thing.Trusted, wait) {}
            Thing.Signature -> {
                if (pull.at(now) == 1f) pen.set(0f)
                if (pen.at(now) == 0f) pull.set(0f)
                pull.go(0f, 700f, InOut)
                pen.go(1f, 1750f, Pen, if (wait > 0f) wait + 40f else 0f)
            }
            is Thing.Install -> install(next, wait, pulled = before == Thing.Signature)
            is Thing.App -> raiseApp(next, wait)
        }
    }

    // ---- TVs ----------------------------------------------------------------------------------

    private fun search(wait: Float) {
        // One that stood still starts to pass from where it is.
        val still = searches.firstOrNull { it.stop == null }?.also(searches::remove)
        searches.add(Passing(now + wait, runs).apply { if (still == null) up.go(1f, 900f, ExpoOut, wait) else up.set(1f) })
    }

    /** The search that goes on; one that has not begun to show is dropped. */
    private fun search(): Passing? {
        val search = searches.lastOrNull { it.stop == null } ?: return null
        if (search.up.at(now) > 0f) return search
        searches.remove(search)
        return null
    }

    private fun endSearch() {
        val search = search() ?: return
        search.end(now)
        search.up.go(0f, 470f, Fall, 90f)
        flat = max(flat, now + 560)
    }

    private fun lowerTvs(dark: Boolean) = tvs.forEach { lower(it, dark) }

    private fun lower(tv: ShelfTv, dark: Boolean = false) {
        val delay = if (dark) 230f else 0f
        tv.faces.forEach { it.alpha.go(0f, if (dark) 170f else 130f, Even) }
        tv.lit.go(0f, 130f, Even, if (dark) 140f else 0f)
        tv.foot.go(0f, 240f, Foot, delay)
        tv.grow.go(0f, 470f, Fall, 90f + delay)
        flat = max(flat, now + delay + 560)
    }

    /** The TV that passes, brought to rest: it is his now. How long until it stands in the middle. */
    private fun take(): Pair<ShelfTv, Float>? {
        val search = search() ?: return null
        val arrives = search.end(now)
        search.taken = true
        val size = HOUSE[search.stop!! % HOUSE.size]
        val tv = ShelfTv(search)
        tv.w.set(size.w)
        tv.h.set(size.h)
        tv.r.set(size.r)
        tv.stem.set(size.stem)
        tv.grow.set(1f)
        tv.foot.set(1f)
        tvs.add(tv)
        return tv to arrives
    }

    private fun found(next: Thing.Found, wait: Float) {
        val models = next.models.take(3)
        val chosen = min(next.chosen, models.lastIndex)
        val taken = take()
        val free = tvs.sortedByDescending { it.lit.at(now) }.toMutableList()
        val size = listOf(YOURS, TWO, THREE)[models.lastIndex]
        val middle = models.lastIndex / 2
        // Each TV keeps its shape; the one that came in the search, or that stood alone, takes a middle place.
        val places = models.map { model -> free.firstOrNull { it.model == model }?.also(free::remove) }.toMutableList()
        if (places[middle] == null) places[middle] = free.firstOrNull { it.model == "" || models.size == 1 }?.also(free::remove)
        free.forEach { lower(it) }
        models.forEachIndexed { index, model ->
            val tv = places[index] ?: ShelfTv().also(tvs::add)
            tv.model = model
            val across = if (models.size == 1) 0f else (index - models.lastIndex / 2f) * (size.w + if (models.size == 2) 28f else 16f)
            show(tv, size, model, if (taken?.first === tv) max(0f, taken.second - 150f) else if (taken != null) taken.second else wait, across, index == chosen) {}
        }
    }

    /** The one TV that the steps are about; the others sink. */
    private fun main(): ShelfTv {
        val main = take()?.first ?: tvs.maxByOrNull { it.lit.at(now) } ?: ShelfTv().also(tvs::add)
        tvs.forEach { if (it !== main) lower(it) }
        return main
    }

    /**
     * Puts [tv] at its [size] and its place [across] the shelf, lit or not, with the face [key] on it. One that stands
     * changes from what it is, the width first and the height after it; one that does not rises after [wait].
     */
    private fun show(tv: ShelfTv, size: Size, key: Any, wait: Float, across: Float = 0f, lit: Boolean = true, update: (Face) -> Unit) {
        val stands = tv.grow.at(now) > 0f
        val sized = tv.w.at(now) == size.w
        if (stands) {
            tv.cx.go(across, 760f, InOut)
            tv.w.go(size.w, 760f, InOut)
            tv.r.go(size.r, 760f, InOut)
            tv.h.go(size.h, 760f, InOut, 70f)
            tv.stem.go(size.stem, 760f, InOut, 70f)
            tv.grow.go(1f, 720f, InOut)
            tv.foot.go(1f, 620f, InOut)
            // It came with the search: set down now.
            if (tv.faces.isEmpty()) drop(wait + 210f, 5f)
        } else {
            tv.cx.set(across)
            tv.w.set(size.w)
            tv.r.set(size.r)
            tv.h.set(size.h)
            tv.stem.set(size.stem)
            tv.grow.go(1f, 720f, InOut, wait)
            tv.foot.go(1f, 620f, InOut, wait + 170f)
            if (size.stem > 0f) drop(wait + 700f, 5f)
        }
        val light = if (!stands) wait + 600f else if (tv.faces.isEmpty()) wait else 0f
        tv.lit.go(if (lit) 1f else 0f, if (stands) 500f else 420f, ExpoOut, light)
        tv.faces.removeAll { it.key != key && it.alpha.at(now) == 0f }
        tv.faces.forEach { if (it.key != key) it.alpha.go(0f, 150f, Even) }
        val known = tv.faces.firstOrNull { it.key == key }
        val face = known ?: Face(key).also(tv.faces::add)
        update(face)
        // On a TV that grows, the words wait until it has room for them.
        val after = if (!stands) wait + 730f else if (light > 0f || tv.faces.size == 1) light + 120f else if (sized) 120f else 470f
        if (key == Thing.Trusted) {
            face.alpha.set(max(face.alpha.at(now), if (known == null) 1f else 0f))
            face.alpha.go(1f, 130f, Even)
            face.drawn.go(1f, 460f, InOut, after)
        } else {
            face.alpha.go(1f, if (key is String) 460f else 360f, ExpoOut, if (known == null) after else 0f)
        }
    }

    /** What the engine reports of the typing: the new digits drop in, the bar walks to the part with the focus. */
    private fun type(face: Face, next: Thing.Near) {
        val had = face.near
        face.near = next
        if (had != null) {
            next.parts.forEachIndexed { index, part ->
                val old = had.parts[index]
                if (old == part) return@forEachIndexed
                face.before[index] = old
                face.changed[index] = now
                face.kept[index] = if (old.typed) old.text.commonPrefixWith(part.text).length else 0
                until = max(until, now + DIGIT_MS)
            }
        }
        next.parts.forEachIndexed { index, part ->
            val digits = part.text.length.toFloat()
            face.digits.getOrPut(index) { Value(digits) }.go(digits, 255f, InOut)
        }
        val (from, to) = when (val bar = next.bar) {
            Bar.None -> null
            Bar.Wrong -> 0f to next.parts.size.toFloat()
            is Bar.Under -> bar.part.toFloat() to bar.part + 1f
        } ?: return face.bar.go(0f, 250f, Even)
        if (face.bar.at(now) == 0f) {
            face.barFrom.set(from)
            face.barTo.set(to)
        }
        face.barFrom.go(from, 255f, InOut)
        face.barTo.go(to, 255f, InOut)
        face.bar.go(1f, 250f, Even)
    }

    // ---- The signature, the install, the app ---------------------------------------------------------

    private fun pullSignature() {
        if (pen.at(now) == 0f) {
            pen.set(0f)
            pull.set(1f)
        } else if (pull.at(now) < 1f) {
            pull.go(1f, 900f, Even)
            flat = max(flat, now + 900)
        }
    }

    private fun install(next: Thing.Install, wait: Float, pulled: Boolean) {
        // The number comes while the signature is still pulled straight.
        val words = if (pulled) max(0f, wait - 280f) else wait
        if (rest.at(now) == 0f) {
            edge.set(0f)
            number.set(0f)
        }
        val share = next.share
        if (next.whole) edge.go(1f, 700f, InOut, wait)
        else if (share != null) edge.go(share, 260f, ExpoOut, wait)
        else if (!next.failed || edge.at(now) == 0f) edge.go(SOME, 500f, ExpoOut, wait)
        rest.go(1f, 260f, Soft, wait)
        known.go(if (share != null) 1f else 0f, 300f, Soft, wait)
        wave.go(if (next.failed) 0f else 1f, 400f, ExpoOut, wait)
        bad.go(if (next.failed) 1f else 0f, 260f, Soft, wait)
        if (share != null && !next.failed) {
            if (numberShown.at(now) == 0f) number.set(0f)
            number.go(share, 260f, ExpoOut, wait)
            numberShown.go(1f, 460f, ExpoOut, words)
        } else {
            numberShown.go(0f, 150f, Even)
        }
    }

    private fun endInstall() {
        if (rest.at(now) > 0f) flat = max(flat, now + 150)
        numberShown.go(0f, 150f, Even)
        wave.go(0f, 260f, Soft)
        rest.go(0f, 260f, Soft)
        bad.go(0f, 260f, Soft)
    }

    private fun raiseApp(next: Thing.App, wait: Float) {
        val stands = app.grow.at(now) > 0f
        val from = if (stands) -430f else wait
        app.grow.go(1f, 720f, InOut, max(0f, from))
        app.fill.go(if (next.full) 1f else 0f, 620f, ExpoOut, from + 430f)
        app.rim.go(if (next.full) 1f else 0f, 320f, Soft, max(0f, from + 760f))
        if (!stands) {
            app.alpha.set(1f)
            app.bag.set(0f)
            app.handle.set(0f)
        }
        gone.go(1f, 720f, InOut, max(0f, from + 360f))
        app.alpha.go(1f, 130f, Even)
        app.bag.go(1f, 620f, ExpoOut, max(0f, from + 820f))
        app.handle.go(1f, 700f, ExpoOut, max(0f, from + 1070f))
    }

    private fun lowerApp() {
        if (app.grow.at(now) == 0f) {
            app.grow.set(0f)
            app.fill.set(0f)
            app.rim.set(0f)
            gone.set(0f)
            return
        }
        app.alpha.go(0f, 130f, Even)
        app.rim.go(0f, 130f, Even)
        app.grow.go(0f, 470f, Fall, 90f)
        gone.go(0f, 560f, InOut)
        flat = max(flat, now + 560)
    }

    /** How far the line lies below its place at [x], [middle] being where things are set down. */
    fun ripple(x: Float, middle: Float): Float {
        var y = 0f
        for (drop in drops) {
            val s = ((now - drop.at) / 1000).toFloat()
            if (s <= 0f || s > RIPPLE_MS / 1000f) continue
            val d = abs(x - middle)
            val off = (d - s * 420f) / 34f
            y += drop.height * kotlin.math.exp(-s * 3.4f - off * off) * Soft.transform(unit(d / 70f))
        }
        return y
    }

    val ripples: Boolean get() = drops.any { now > it.at && now - it.at < RIPPLE_MS }

    companion object {
        const val DIGIT_MS = 160
    }
}
