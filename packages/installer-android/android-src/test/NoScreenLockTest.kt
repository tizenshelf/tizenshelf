// SPDX-License-Identifier: GPL-3.0-only
// A phone without a screen lock keeps no key (KeyLockPlugin.kt): "Sign in to Samsung" says so, until
// the person comes back with a lock.
package io.github.tizenshelf.tizenshelf.installer

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30], qualifiers = "w393dp-h852dp-mdpi")
class NoScreenLockTest {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule val rules: RuleChain = RuleChain.outerRule(EmptyActivity).around(compose)

    @Test
    fun theNoticeGoesWithALock() {
        val app = RuntimeEnvironment.getApplication()
        val tv = JSONObject().put("ip", "192.0.2.31").put("name", "Living room").put("model", "QE55QN90C")
        val state = JSONObject().put("device", "phone").put("step", "sign-in").put("tv", tv).put("tvs", JSONArray().put(tv))
            .put("hostIp", "192.0.2.24").put("duid", "D").put("signInUrl", "https://account.samsung.com/")
            .put("rows", JSONArray()).put("notices", JSONArray())
        setScreenLock(false)
        compose.runOnUiThread { Engine.inject(state.toString()) }
        compose.setContent { InstallerApp(open = {}, leave = {}) }
        compose.onNodeWithText(app.getString(R.string.continue_)).performClick()
        val notice = compose.onNodeWithText(app.getString(R.string.sign_in_no_lock))
        notice.assertExists()
        compose.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        setScreenLock(true)
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        notice.assertDoesNotExist()
    }
}
