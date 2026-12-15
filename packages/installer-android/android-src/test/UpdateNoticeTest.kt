// SPDX-License-Identifier: GPL-3.0-only
// The notice of a newer installer stays in one place through the install: it does not go while the
// install writes to the TV and come back between its parts.
package io.github.tizenshelf.tizenshelf.installer

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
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
class UpdateNoticeTest {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule val rules: RuleChain = RuleChain.outerRule(EmptyActivity).around(compose)

    private fun state(step: String, busy: String?): String {
        val tv = JSONObject().put("ip", "192.0.2.31").put("name", "Living room").put("model", "QE55QN90C")
        return JSONObject().put("device", "phone").put("step", step).put("tv", tv).put("tvs", JSONArray().put(tv))
            .put("hostIp", "192.0.2.24").put("duid", "D").put("identity", JSONObject())
            .put("rows", JSONArray()).put("notices", JSONArray()).put("busy", busy ?: JSONObject.NULL)
            .put("update", JSONObject().put("version", "v0.9.1").put("url", "https://github.com/tizenshelf/tizenshelf/releases/tag/v0.9.1"))
            .toString()
    }

    @Test
    fun theNoticeStaysInItsPlaceThroughTheInstall() {
        // The states of an install as the engine sends them: it writes, stops between its parts, writes again.
        val install = listOf(
            state("install", null),
            state("install", "Sending TizenShelf to the TV"),
            state("install", "Installing on the TV"),
            state("handoff", null),
            state("handoff", "Leaving the certificate for the TV"),
            state("lock", null),
        )
        val notice = RuntimeEnvironment.getApplication().getString(R.string.update_out, "v0.9.1")
        compose.runOnUiThread { Engine.inject(install.first()) }
        compose.setContent { InstallerApp(open = {}, leave = {}) }
        compose.waitForIdle()
        val place = compose.onNodeWithText(notice).getBoundsInRoot()
        for (json in install) {
            compose.runOnUiThread { Engine.inject(json) }
            // Work shows once it has lasted 400 ms (HOLD_MS in Screens.kt).
            compose.mainClock.advanceTimeBy(1000)
            compose.waitForIdle()
            compose.onNodeWithText(notice).assertIsDisplayed()
            assertEquals(json, place, compose.onNodeWithText(notice).getBoundsInRoot())
        }
    }
}
