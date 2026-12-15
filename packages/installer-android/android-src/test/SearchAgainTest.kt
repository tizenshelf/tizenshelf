// SPDX-License-Identifier: GPL-3.0-only
// Work that starts shows only after 400 ms, as on the page on a computer: "Search again" on
// "No TV found", where a search that ends at once changes nothing on the screen, and "Check now"
// on Developer Mode.
package io.github.tizenshelf.tizenshelf.installer

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30], qualifiers = "w393dp-h852dp-mdpi")
class SearchAgainTest {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule val rules: RuleChain = RuleChain.outerRule(EmptyActivity).around(compose)

    private fun find(build: JSONObject.() -> Unit): String =
        JSONObject().put("device", "phone").put("step", "find").put("tvs", JSONArray()).put("rows", JSONArray())
            .put("notices", JSONArray()).apply(build).toString()

    private val none = find { put("problem", JSONObject().put("code", "NO_TV").put("words", JSONObject().put("key", "find_none_body").put("values", JSONArray()))) }
    private val searching = find { put("busy", JSONObject().put("key", "find_looking").put("values", JSONArray())) }

    private val app = RuntimeEnvironment.getApplication()
    private val again = app.getString(R.string.find_search_again)

    private lateinit var button: DpRect

    private fun showNone() {
        compose.runOnUiThread { Engine.inject(none) }
        compose.setContent { InstallerApp(open = {}, leave = {}) }
        compose.waitForIdle()
        button = compose.onNodeWithText(again).getBoundsInRoot()
    }

    /** The screen as pixels, the button left out (mdpi: one dp is one pixel). */
    private fun screen(): List<Int> {
        // Drawn by hand: captureToImage waits for an idle screen, and the paused clock never gives one.
        val view = compose.activity.window.decorView
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { view.draw(Canvas(bitmap)) }
        val ys = button.top.value.toInt() - 4..button.bottom.value.toInt() + 4
        val xs = button.left.value.toInt() - 4..button.right.value.toInt() + 4
        return (0 until bitmap.height).flatMap { y ->
            (0 until bitmap.width).map { x -> if (y in ys && x in xs) 0 else bitmap.getPixel(x, y) }
        }
    }

    @Test
    fun aSearchThatEndsAtOnceMovesNothing() {
        val dir = System.getProperty("screenshots.dir") ?: error("screenshots.dir is not set")
        showNone()
        val rest = screen()
        compose.onRoot().captureRoboImage("$dir/find-search-again-rest.png")

        compose.mainClock.autoAdvance = false
        compose.onNodeWithText(again).performClick()
        // A search that ends at once, as with no Wi-Fi: 100 ms busy, then no TV again.
        compose.runOnUiThread { Engine.inject(searching) }
        val pressed = (1..20).map { frame ->
            if (frame == 3) compose.runOnUiThread { Engine.inject(none) }
            compose.mainClock.advanceTimeBy(50)
            if (frame == 4) compose.onRoot().captureRoboImage("$dir/find-search-again-pressed.png")
            screen()
        }
        // The screen at rest in every frame: only the button shows the press.
        pressed.forEachIndexed { index, frame -> assertTrue("frame ${index + 1} moves", frame == rest) }
    }

    @Test
    fun checkNowShowsItsWorkAfter400Ms() {
        val tv = JSONObject().put("ip", "192.0.2.31").put("name", "Living room").put("model", "QE55QN90C")
        fun dev(build: JSONObject.() -> Unit): String =
            JSONObject().put("device", "phone").put("step", "developer-mode").put("tv", tv).put("tvs", JSONArray().put(tv))
                .put("hostIp", "192.0.2.24").put("rows", JSONArray()).put("notices", JSONArray()).apply(build).toString()
        val checkNow = app.getString(R.string.dev_check_now)
        compose.runOnUiThread { Engine.inject(dev { put("paused", true) }) }
        compose.setContent { InstallerApp(open = {}, leave = {}) }
        compose.waitForIdle()
        button = compose.onNodeWithText(checkNow).getBoundsInRoot()
        val rest = screen()
        compose.mainClock.autoAdvance = false
        compose.onNodeWithText(checkNow).performClick()
        compose.runOnUiThread { Engine.inject(dev { put("busy", JSONObject().put("key", "dev_checking").put("values", JSONArray())) }) }
        // The hold counts from the frame that took the press, a little before this clock's start.
        (1..6).forEach { frame ->
            compose.mainClock.advanceTimeBy(50)
            assertTrue("moved ${frame * 50} ms after the check started", screen() == rest)
        }
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithText(app.getString(R.string.dev_checking)).assertIsDisplayed()
    }

    @Test
    fun aLongerSearchShowsAfter400Ms() {
        showNone()
        compose.mainClock.autoAdvance = false
        compose.onNodeWithText(again).performClick()
        compose.runOnUiThread { Engine.inject(searching) }
        compose.mainClock.advanceTimeBy(50)
        val pressed = screen()
        // Held: the pressed "No TV found" for 400 ms, then the search fades in with its wave.
        // The hold counts from the frame that took the press, a little before this clock's start.
        (1..5).forEach { frame ->
            compose.mainClock.advanceTimeBy(50)
            assertTrue("moved ${frame * 50 + 50} ms after the search started", screen() == pressed)
        }
        compose.mainClock.advanceTimeBy(600)
        compose.onNodeWithText(app.getString(R.string.find_looking)).assertIsDisplayed()
    }
}
