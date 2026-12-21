// SPDX-License-Identifier: GPL-3.0-only
// Every screen state, drawn on the JVM in light and dark, at text size 1.0 and 2.0. The fallback
// class runs on Android 11 (the installer's own colours), the dynamic one on Android 15; a small
// phone at text size 1.3 draws the longest steps again.
package io.github.tizenshelf.tizenshelf.installer

import android.content.ComponentName
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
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

private const val SIGN_IN = "https://account.samsung.com/accounts/TDC/signInGate"

private val TV = JSONObject().put("ip", "192.0.2.31").put("name", "Living room").put("model", "QE55QN90C")

private fun state(step: String, build: JSONObject.() -> Unit = {}): String =
    JSONObject().put("device", "phone").put("step", step).put("tvs", JSONArray()).put("rows", JSONArray())
        .put("notices", JSONArray()).apply(build).toString()

private fun JSONObject.atTv(): JSONObject =
    put("tv", TV).put("tvs", JSONArray().put(TV)).put("hostIp", "192.0.2.24")

private fun words(key: String, vararg values: String): JSONObject =
    JSONObject().put("key", key).put("values", JSONArray(values.toList()))

private fun JSONObject.problem(code: String, vararg values: String): JSONObject =
    put("problem", JSONObject().put("code", code).put("words", if (values.isEmpty()) words("done") else words("lock_hint_not_set", *values)))

private fun JSONObject.there(now: String = "0.10.1", old: Boolean = true): JSONObject =
    atTv().put("store", JSONObject().put("version", now).put("before", "0.10.1").put("old", old))

private fun JSONObject.signed(): JSONObject = atTv().put("duid", "D").put("identity", JSONObject())

/**
 * A state as the engine sends it; [tap] is what the person presses first, [waitMs] how long passes,
 * [localNetworkRefused] whether the person said no to Android's nearby devices dialog.
 */
class Shot(val json: String, val tap: String? = null, val waitMs: Long = 0, val localNetworkRefused: Boolean = false)

/** The states the screens draw differently; the same list the phone sweep fakes. */
val STATES: Map<String, Shot> = linkedMapOf(
    "find-searching" to Shot(state("find") { put("busy", words("find_looking")) }),
    "find-one" to Shot(state("find") { put("tvs", JSONArray().put(TV)) }),
    "find-update" to Shot(
        state("find") {
            put("tvs", JSONArray().put(TV))
                .put("update", JSONObject().put("version", "v0.9.1").put("url", "https://github.com/tizenshelf/tizenshelf/releases/tag/v0.9.1"))
        },
    ),
    "find-none" to Shot(state("find") { problem("NO_TV") }),
    "find-no-wifi" to Shot(state("find") { problem("NO_HOST_IP") }),
    "find-not-allowed" to Shot(state("find"), localNetworkRefused = true),
    "there" to Shot(state("there") { there() }),
    "there-opening" to Shot(state("there") { there().put("opening", "opening") }),
    "there-failed" to Shot(state("there") { there().put("opening", "failed") }),
    "there-update" to Shot(state("there") { there().put("opening", "open") }),
    "there-current" to Shot(state("there") { there(old = false) }),
    "there-updated" to Shot(state("done") { there(now = "0.11.0") }),
    "warning" to Shot(state("warning") { there() }),
    "dev" to Shot(state("developer-mode") { atTv() }),
    "dev-connecting" to Shot(state("developer-mode") { atTv().put("remote", "connecting").put("remoteFor", "set-up") }),
    "dev-allow" to Shot(state("developer-mode") { atTv().put("remote", "allow").put("remoteFor", "set-up") }),
    "dev-silent" to Shot(state("developer-mode") { atTv().put("remote", "failed").put("remoteFor", "set-up") }),
    "dev-typed" to Shot(state("developer-mode") { atTv().put("remote", "sent").put("remoteFor", "set-up") }),
    "dev-on" to Shot(state("developer-mode") { atTv().put("remote", "sent").put("remoteFor", "set-up").put("remoteSeen", 1) }),
    "dev-saved" to Shot(state("developer-mode") { atTv().put("remote", "sent").put("remoteFor", "set-up").put("remoteSeen", 2) }),
    "dev-old" to Shot(state("developer-mode") { atTv().put("remoteStop", "old") }),
    "dev-late" to Shot(state("developer-mode") { atTv() }, waitMs = 31_000),
    "dev-paused" to Shot(state("developer-mode") { atTv().put("paused", true) }),
    "dev-restart" to Shot(state("developer-mode") { atTv().problem("TV_NOT_RESTARTED") }),
    "dev-problem" to Shot(state("developer-mode") { atTv().problem("HOST_IP_OTHER") }),
    "ready" to Shot(state("sign-in") { atTv().put("duid", "D") }),
    "signin" to Shot(state("sign-in") { atTv().put("duid", "D").put("signInUrl", SIGN_IN) }, tap = "Continue"),
    "signin-refused" to Shot(
        state("sign-in") {
            atTv().put("duid", "D").put("signInUrl", SIGN_IN)
                .problem("CERT_REQUEST_FAILED")
        },
        tap = "Continue",
    ),
    "sending" to Shot(
        state("install") {
            signed().put("busy", words("install_phase_send"))
                .put("progress", JSONObject().put("sent", 7340032).put("total", 16777216))
        },
    ),
    "installing" to Shot(state("install") { signed().put("busy", words("install_phase_install")) }),
    "install-tv-lost" to Shot(state("install") { signed().problem("SDB_UNREACHABLE") }),
    "install-no-space" to Shot(state("install") { signed().problem("INSTALL_STAGING_FAILED") }),
    "cancelled" to Shot(state("install") { signed().problem("INSTALL_CANCELLED") }),
    "other-cert" to Shot(state("install") { signed().problem("INSTALL_REFUSED_AUTHOR") }),
    "lock" to Shot(
        state("lock") {
            signed().problem("LOCK_NOT_SET", "192.0.2.24")
        },
    ),
    "lock-restart" to Shot(state("lock") { signed().problem("LOCK_NOT_RESTARTED") }),
    "lock-typing" to Shot(state("lock") { signed().problem("LOCK_NOT_SET", "192.0.2.24").put("remote", "sending").put("remoteFor", "set-up") }),
    "lock-sent" to Shot(state("lock") { signed().problem("LOCK_NOT_SET", "192.0.2.24").put("remote", "sent").put("remoteFor", "set-up").put("remoteSeen", 1) }),
    "lock-silent" to Shot(state("lock") { signed().problem("LOCK_NOT_SET", "192.0.2.24").put("remoteStop", "silent") }),
    "lock-restarting" to Shot(state("lock") { signed().problem("LOCK_RESTARTING") }),
    "lock-restart-late" to Shot(state("lock") { signed().problem("LOCK_NOT_RESTARTED").put("lockLate", "restart") }),
    "lock-off" to Shot(state("lock") { signed().problem("LOCK_OFF") }),
    "lock-offline" to Shot(state("lock") { signed().problem("NO_HOST_IP") }),
    "done" to Shot(state("done") { atTv().put("duid", "D").put("restartSeen", true) }),
    "done-unseen" to Shot(state("done") { atTv().put("duid", "D") }),
)

/** The steps with the most words: their last line must never sit under the actions. */
private val LONGEST = listOf("dev", "dev-problem", "lock", "warning")

/** Robolectric knows only the manifest's activities: the compose rule's empty one joins them. */
internal object EmptyActivity : TestRule {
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

    /**
     * The [names] states at each text size; each capture starts a new composition, as the app does.
     * The longest steps must fit above the actions at text size 1.0, and stay reachable otherwise.
     */
    protected fun capture(theme: String, sizes: List<Float>, names: Collection<String> = STATES.keys, prefix: String = "") {
        val dir = System.getProperty("screenshots.dir") ?: error("screenshots.dir is not set")
        // Animations off, as a person may set them: the wave rests in the middle of its line, so
        // the images show it (a test clock never runs its loop) and the page's sheet can match it.
        Settings.Global.putFloat(RuntimeEnvironment.getApplication().contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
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
        for (size in sizes) {
            for (name in names) {
                val it = STATES.getValue(name)
                compose.runOnUiThread {
                    LocalNetwork.refused = it.localNetworkRefused
                    Engine.inject(it.json)
                    scale = size
                    shot++
                }
                if (it.tap != null) compose.onNodeWithText(it.tap).performClick()
                if (it.waitMs > 0) {
                    // The wait starts once the step is on screen.
                    compose.waitForIdle()
                    compose.mainClock.advanceTimeBy(it.waitMs)
                }
                compose.onRoot().captureRoboImage("$dir/$prefix$name-$colour-$theme-${size}x.png")
                if (name in LONGEST) lastActClear(name, mustFit = size == 1f)
            }
        }
    }

    /** The words end above the actions: at once when [mustFit], else once scrolled to the end. */
    private fun lastActClear(name: String, mustFit: Boolean) {
        val bar = compose.onNodeWithTag("actions").getBoundsInRoot().top
        val end = compose.onNodeWithTag("end")
        if (!mustFit) end.performScrollTo()
        val bottom = end.getBoundsInRoot().top
        assertTrue("$name: the words end at $bottom, under the actions at $bar", bottom <= bar)
    }

    @Test open fun light() = capture("light", listOf(1f, 2f))

    @Test @Config(qualifiers = "+night") open fun dark() = capture("dark", listOf(1f, 2f))
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30], qualifiers = "w393dp-h852dp-mdpi")
class FallbackColourScreenshotTest : ScreenshotTest("fallback")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-mdpi")
class DynamicColourScreenshotTest : ScreenshotTest("dynamic")

/** A small phone with larger text: the longest steps scroll, and nothing hides under the actions. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30], qualifiers = "w360dp-h640dp-mdpi")
class SmallPhoneScreenshotTest : ScreenshotTest("fallback") {
    @Test override fun light() = capture("light", listOf(1.3f), LONGEST, prefix = "small-")

    @Test @Config(qualifiers = "+night") override fun dark() = capture("dark", listOf(1.3f), LONGEST, prefix = "small-")
}
