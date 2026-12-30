// SPDX-License-Identifier: GPL-3.0-only
// The header's line, frame by frame: whatever comes in the middle of a motion starts from what is on screen.
package io.github.tizenshelf.tizenshelf.installer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

private const val FRAME_MS = 16L

/** The fastest motion by design, the small TV of three that comes near, grows 21 units in a frame. */
private const val STEP = 24f

class ShelfTest {
    private val searching = Thing.Search
    private val found = Thing.Found(listOf("QN90C"))
    private val apps = Thing.Near(null, listOf(Part("Apps")))
    private val typing = Thing.Near("Host PC IP", listOf(Part("192"), Part("0", typed = false), Part("0", typed = false), Part("0", typed = false)), Bar.Under(1))

    /** The shelf on a phone at 60 frames a second, each one compared with the one before it. */
    private class Film {
        val shelf = Shelf()
        private var ms = 0L
        private var last = shapes()

        private fun shapes(): List<Box> = shelf.searches.flatMap { it.boxes(shelf.now) } + shelf.tvs.map { it.box(shelf.now) } +
            Box(0f, 150f, shelf.app.grow.at(shelf.now) * 150f, 35f, 0f)

        fun play(thing: Thing, long: Long, name: String) {
            shelf.put(thing)
            repeat((long / FRAME_MS).toInt()) {
                ms += FRAME_MS
                shelf.frame(ms * 1_000_000, 1f)
                val now = shapes()
                compare(now, last, "$name, $thing: a shape appears")
                compare(last, now, "$name, $thing: a shape is gone")
                last = now
            }
        }

        private fun compare(these: List<Box>, those: List<Box>, what: String) {
            for (box in these) {
                if (box.h <= STEP) continue
                val near = those.any { abs(it.cx - box.cx) < STEP && abs(it.w - box.w) < STEP && abs(it.h - box.h) < STEP && abs(it.stem - box.stem) < STEP }
                assertTrue("$what at ${box.cx}, ${box.w} x ${box.h}", near)
            }
        }
    }

    @Test fun aTvFoundAtAnyMomentOfTheSearchComesToRestWithoutAJump() {
        for (begun in 0L..4000L step 50) {
            val film = Film()
            film.play(searching, begun, "after $begun ms")
            film.play(found, 2600, "after $begun ms")
            val tv = film.shelf.tvs.single().box(film.shelf.now)
            assertEquals("in the middle", 0f, tv.cx, 0f)
            assertEquals(208f, tv.w, 0f)
        }
    }

    @Test fun everyChangeMayComeInTheMiddleOfTheOneBefore() {
        val steps = listOf(
            searching, found, Thing.Found(listOf("QN90C", "Q60T", "UE43AU8000"), 1), apps, typing, Thing.Off, Thing.Trusted, Thing.Signature,
            Thing.Install(share = 0.4f), Thing.Trusted, Thing.Install(whole = true), Thing.App(), searching, Thing.Empty, apps, searching, typing,
        )
        for (long in 0L..1600L step 40) {
            val film = Film()
            for (step in steps) film.play(step, long, "every $long ms")
        }
    }

    @Test fun aStoppedInstallTakesItsNumberAwayBeforeTheTvRises() {
        val film = Film()
        film.play(Thing.Install(share = 0.4f), 1000, "install")
        assertEquals(0.4f, film.shelf.edge.at(film.shelf.now), 0f)
        film.play(Thing.Trusted, 160, "stopped")
        assertEquals(0f, film.shelf.numberShown.at(film.shelf.now), 0f)
        assertTrue(film.shelf.tvs.single().box(film.shelf.now).h < 1f)
        film.play(Thing.Trusted, 2600, "stopped")
        assertEquals("flat line", 0f, film.shelf.wave.at(film.shelf.now), 0f)
        assertEquals(132f, film.shelf.tvs.single().box(film.shelf.now).h, 0f)
    }

    @Test fun theShareClimbsHoweverOftenItComesAfterTheSignature() {
        val film = Film()
        film.play(Thing.Signature, 600, "signature")
        for (step in 1..16) film.play(Thing.Install(share = step / 100f), 100, "share $step")
        assertTrue("the line waits", film.shelf.edge.at(film.shelf.now) > 0.1f)
        assertEquals("the number waits", 1f, film.shelf.numberShown.at(film.shelf.now), 0f)
    }

    @Test fun onlyTheSearchAndTheInstallGoOn() {
        val rest = listOf(Thing.Empty, found, apps, Thing.Trusted, Thing.Signature, Thing.App(), Thing.Install(share = 0.4f, failed = true))
        for (thing in rest) {
            val film = Film()
            film.play(thing, 6000, "rest")
            assertTrue("$thing still moves", !film.shelf.moves)
        }
        for (thing in listOf(searching, Thing.Install(share = 0.4f), Thing.Install(whole = true))) {
            val film = Film()
            film.play(thing, 6000, "loop")
            assertTrue("$thing stands still", film.shelf.moves)
        }
    }
}
