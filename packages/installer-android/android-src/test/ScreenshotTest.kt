// SPDX-License-Identifier: GPL-3.0-only
// Every screen state, drawn on the JVM in light and dark, at text size 1.0 and 2.0. The fallback
// class runs on Android 11 (the installer's own colours), the dynamic one on Android 15.
package io.github.tizenshelf.tizenshelf.installer

import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val TV = JSONObject().put("ip", "192.0.2.31").put("name", "Living room").put("model", "QE55QN90C")

private fun state(step: String, build: JSONObject.() -> Unit = {}): String =
    JSONObject().put("device", "phone").put("step", step).put("tvs", JSONArray()).put("rows", JSONArray())
        .put("notices", JSONArray()).apply(build).toString()

private fun JSONObject.atTv(): JSONObject =
    put("tv", TV).put("tvs", JSONArray().put(TV)).put("hostIp", "192.0.2.24")

private fun JSONObject.problem(code: String, message: String = ""): JSONObject =
    put("problem", JSONObject().put("code", code).put("message", message))

private fun JSONObject.signed(): JSONObject = atTv().put("duid", "D").put("identity", JSONObject())

/** The states the screens draw differently; the same list the phone sweep fakes. */
val STATES: Map<String, String> = linkedMapOf(
    "find-one" to state("find") { put("tvs", JSONArray().put(TV)) },
    "find-none" to state("find") { problem("NO_TV", "No Samsung TV answered.") },
    "dev" to state("developer-mode") { atTv() },
    "dev-paused" to state("developer-mode") { atTv().put("paused", true) },
    "dev-restart" to state("developer-mode") { atTv().problem("TV_NOT_RESTARTED") },
    "dev-problem" to state("developer-mode") { atTv().problem("HOST_IP_OTHER") },
    "ready" to state("sign-in") { atTv().put("duid", "D") },
    "sending" to state("install") {
        signed().put("busy", "Sending TizenShelf to the TV")
            .put("progress", JSONObject().put("sent", 7340032).put("total", 16777216))
    },
    "installing" to state("install") { signed().put("busy", "Installing on the TV") },
    "cancelled" to state("install") { signed().problem("INSTALL_CANCELLED") },
    "other-cert" to state("install") { signed().problem("INSTALL_REFUSED_AUTHOR") },
    "lock" to state("lock") {
        signed().problem("LOCK_NOT_SET", "The TV's Host PC IP is still 192.0.2.24. Set it to 127.0.0.1.")
    },
    "lock-restart" to state("lock") { signed().problem("LOCK_NOT_RESTARTED") },
    "lock-off" to state("lock") { signed().problem("LOCK_OFF") },
    "done" to state("done") { atTv().put("duid", "D") },
)

/** Robolectric knows only the manifest's activities: the compose rule's empty one joins them. */
private object EmptyActivity : TestRule {
    override fun apply(base: Statement, description: Description) = object : Statement() {
        override fun evaluate() {
            val app = RuntimeEnvironment.getApplication()
            shadowOf(app.packageManager).addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
            base.evaluate()
        }
    }
}

abstract class ScreenshotTest(private val colour: String) {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule val rules: RuleChain = RuleChain.outerRule(EmptyActivity).around(compose)

    /** Every state at text size 1.0 and 2.0; each capture starts a new composition, as the app does. */
    private fun everyState(theme: String) {
        val dir = System.getProperty("screenshots.dir") ?: error("screenshots.dir is not set")
        var shot by mutableStateOf(0)
        var scale by mutableStateOf(1f)
        compose.setContent {
            key(shot) {
                val density = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(density.density, scale)) {
                    InstallerApp(open = {}, leave = {})
                }
            }
        }
        for (size in listOf(1f, 2f)) {
            for ((name, json) in STATES) {
                compose.runOnUiThread {
                    Engine.inject(json)
                    scale = size
                    shot++
                }
                compose.onRoot().captureRoboImage("$dir/$name-$colour-$theme-${size}x.png")
            }
        }
    }

    @Test fun light() = everyState("light")

    @Test @Config(qualifiers = "+night") fun dark() = everyState("dark")
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30], qualifiers = "w393dp-h852dp-mdpi")
class FallbackColourScreenshotTest : ScreenshotTest("fallback")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-mdpi")
class DynamicColourScreenshotTest : ScreenshotTest("dynamic")
