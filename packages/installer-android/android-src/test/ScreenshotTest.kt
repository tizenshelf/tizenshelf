// SPDX-License-Identifier: GPL-3.0-only
// Every screen state, drawn on the JVM in light and dark, at text size 1.0 and 2.0, on Android 11
// and on Android 15 (drawn edge to edge); a small phone at text size 1.3 draws the longest steps again.
package io.github.tizenshelf.tizenshelf.installer

import android.app.KeyguardManager
import android.content.ComponentName
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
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
 * A state as the engine sends it; [tap] is what the person presses first, in order, [waitMs] how long passes,
 * [localNetworkRefused] whether the person said no to Android's nearby devices dialog, [lock] whether the
 * phone has a screen lock.
 */
class Shot(
    val json: String,
    val tap: List<String> = emptyList(),
    val waitMs: Long = 0,
    val localNetworkRefused: Boolean = false,
    val lock: Boolean = true
)

/** The states the screens draw differently; the same list the phone sweep fakes. */
val STATES: Map<String, Shot> = linkedMapOf(
    "find-searching" to Shot(state("find") { put("busy", words("find_looking")) }),
    "find-one" to Shot(state("find") { put("tvs", JSONArray().put(TV)) }),
    "find-many" to Shot(
        state("find") {
            put("tvs", JSONArray().put(TV).put(JSONObject().put("ip", "192.0.2.32").put("name", "Bedroom").put("model", "UE43AU8000")))
        },
    ),
    "find-three" to Shot(
        state("find") {
            put("tvs", JSONArray().put(TV).put(JSONObject().put("ip", "192.0.2.32").put("name", "Bedroom").put("model", "UE43AU8000"))
                .put(JSONObject().put("ip", "192.0.2.33").put("name", "Kitchen").put("model", "Q60T")))
        },
    ),
    "find-address" to Shot(state("find") { problem("NO_TV") }, tap = listOf("Enter address")),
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
    "there-unreleased" to Shot(state("there") { there(old = false).put("store", JSONObject().put("version", "0.0.1").put("before", "0.0.1").put("old", false)) }),
    "there-refused" to Shot(state("there") { there().put("opening", "open").put("refused", true) }),
    "repair" to Shot(state("repair") { there().put("renews", true) }),
    "repair-keeps" to Shot(state("repair") { there().put("keeps", true) }),
    "repair-refused" to Shot(state("repair") { there().put("refused", true) }),
    "there-updated" to Shot(state("done") { there(now = "0.11.0") }),
    "repair-no-renewal" to Shot(state("repair") { there().put("keeps", true).put("problem", JSONObject().put("code", "RENEWAL_NO_ANSWER").put("words", words("repair_no_renewal"))) }),
    "warning" to Shot(state("warning") { there() }),
    "dev-checking" to Shot(state("developer-mode") { atTv().put("busy", words("dev_checking")).put("firstCheck", true) }),
    "dev" to Shot(state("developer-mode") { atTv() }),
    "dev-connecting" to Shot(state("developer-mode") { atTv().put("remote", "connecting").put("remoteFor", "set-up") }),
    "dev-allow" to Shot(state("developer-mode") { atTv().put("remote", "allow").put("remoteFor", "set-up") }),
    "dev-silent" to Shot(state("developer-mode") { atTv().put("remote", "failed").put("remoteFor", "set-up") }),
    "dev-elsewhere" to Shot(state("developer-mode") { atTv().put("remote", "elsewhere").put("remoteFor", "set-up") }),
    "dev-on" to Shot(state("developer-mode") { atTv().put("remote", "on").put("remoteFor", "set-up") }),
    "dev-no-dialog" to Shot(state("developer-mode") { atTv().put("remote", "no-dialog").put("remoteFor", "set-up") }),
    "dev-typing" to Shot(state("developer-mode") { atTv().put("remote", "sending").put("remoteFor", "type") }),
    "dev-typing-parts" to Shot(
        state("developer-mode") {
            atTv().put("remote", "sending").put("remoteFor", "type")
                .put("typed", JSONObject().put("focus", 2).put("parts", JSONArray(listOf("192", "0", "2", ""))))
        },
    ),
    "dev-typed" to Shot(state("developer-mode") { atTv().put("remote", "sent").put("remoteFor", "type") }),
    "dev-late" to Shot(state("developer-mode") { atTv().put("remote", "sent").put("remoteFor", "type") }, waitMs = 31_000),
    "dev-paused" to Shot(state("developer-mode") { atTv().put("paused", true) }),
    "dev-restart" to Shot(state("developer-mode") { atTv().problem("TV_NOT_RESTARTED").put("remote", "sent").put("remoteFor", "type") }),
    "dev-tv-off" to Shot(state("developer-mode") { atTv().problem("TV_SILENT").put("remote", "sent").put("remoteFor", "type") }),
    "dev-problem" to Shot(state("developer-mode") { atTv().problem("HOST_IP_OTHER") }),
    "dev-off" to Shot(state("developer-mode") { atTv().problem("DEVELOPER_MODE_OFF") }),
    "ready" to Shot(state("sign-in") { atTv().put("duid", "D") }),
    "ready-keeps" to Shot(state("sign-in") { atTv().put("duid", "D").put("keeps", true).put("forKept", true) }),
    "ready-kept-gone" to Shot(state("sign-in") { atTv().put("duid", "D").put("forKept", true) }),
    "ready-lock-first" to Shot(state("sign-in") { atTv().put("duid", "D").put("locked", "first") }),
    "ready-locked" to Shot(state("sign-in") { atTv().put("duid", "D").put("locked", "again") }),
    "signin" to Shot(state("sign-in") { atTv().put("duid", "D").put("signInUrl", SIGN_IN) }, tap = listOf("Continue")),
    "signin-no-lock" to Shot(
        state("sign-in") {
            atTv().put("duid", "D").put("signInUrl", SIGN_IN)
                .put("notices", JSONArray().put(words("sign_in_reinstall")))
        },
        tap = listOf("Continue"),
        lock = false
    ),
    "signin-paste" to Shot(state("sign-in") { atTv().put("duid", "D").put("signInUrl", SIGN_IN) }, tap = listOf("Continue", "Paste instead")),
    "signin-refused" to Shot(
        state("sign-in") {
            atTv().put("duid", "D").put("signInUrl", SIGN_IN)
                .problem("CERT_REFUSED")
        },
        tap = listOf("Continue"),
    ),
    "signin-offline" to Shot(
        state("sign-in") { atTv().put("duid", "D").put("signInUrl", SIGN_IN).problem("SAMSUNG_UNREACHABLE") },
        tap = listOf("Continue"),
    ),
    "signin-contested" to Shot(
        state("sign-in") { atTv().put("duid", "D").put("signInUrl", SIGN_IN).problem("HANDOFF_CONTESTED") },
        tap = listOf("Continue"),
    ),
    "signin-renewal-refused" to Shot(
        state("sign-in") { atTv().put("duid", "D").put("signInUrl", SIGN_IN).problem("RENEWAL_REFUSED") },
        tap = listOf("Continue"),
    ),
    "signing" to Shot(state("install") { signed().put("busy", words("install_phase_signing")) }),
    "sending" to Shot(
        state("install") {
            signed().put("busy", words("install_phase_send"))
                .put("progress", JSONObject().put("sent", 7340032).put("total", 16777216).put("share", 0.09))
        },
    ),
    "installing" to Shot(
        state("install") {
            signed().put("busy", words("install_phase_install"))
                .put("progress", JSONObject().put("sent", 16777216).put("total", 16777216).put("share", 0.64))
        },
    ),
    "handoff" to Shot(
        state("handoff") {
            signed().put("busy", words("handoff_waiting"))
                .put("progress", JSONObject().put("sent", 16777216).put("total", 16777216).put("share", 0.9))
        },
    ),
    "compare" to Shot(state("handoff") { signed().put("busy", words("handoff_waiting")).put("compare", "048213") }),
    "compare-differs" to Shot(state("handoff") { signed().problem("HANDOFF_NOT_SAME") }),
    "handoff-other-cert" to Shot(state("handoff") { signed().problem("HANDOFF_OTHER_CERT") }),
    "install-tv-lost" to Shot(state("install") { signed().problem("SDB_UNREACHABLE") }),
    "install-no-space" to Shot(state("install") { signed().problem("INSTALL_STAGING_FAILED") }),
    "cancelled" to Shot(state("install") { signed().problem("INSTALL_CANCELLED") }),
    "other-cert" to Shot(state("install") { signed().problem("INSTALL_REFUSED_AUTHOR").put("renews", true) }),
    "other-cert-tried" to Shot(state("install") { signed().problem("INSTALL_REFUSED_AUTHOR") }),
    "store-newer" to Shot(
        state("install") { there().put("problem", JSONObject().put("code", "STORE_NEWER").put("words", words("fail_newer_body", "0.12.0"))) },
    ),
    "lock" to Shot(
        state("lock") {
            signed().problem("LOCK_NOT_SET", "192.0.2.24")
        },
    ),
    "lock-on" to Shot(state("lock") { signed().put("remote", "on").put("remoteFor", "set-up") }),
    "lock-typing" to Shot(state("lock") { signed().problem("LOCK_NOT_SET", "192.0.2.24").put("remote", "sending").put("remoteFor", "set-up") }),
    "lock-sent" to Shot(state("lock") { signed().put("remote", "sent").put("remoteFor", "type") }),
    "lock-silent" to Shot(state("lock") { signed().problem("LOCK_NOT_SET", "192.0.2.24").put("remoteStop", "silent") }),
    "lock-restart-late" to Shot(state("lock") { signed().put("lockLate", "restart") }),
    "lock-asking" to Shot(state("lock") { signed().problem("LOCK_ASKING").put("remote", "sent").put("remoteFor", "type") }),
    "lock-open" to Shot(state("lock") { signed().problem("LOCK_OPEN").put("remote", "sent").put("remoteFor", "type") }),
    "lock-standby" to Shot(state("lock") { signed().problem("LOCK_STANDBY").put("remote", "sent").put("remoteFor", "type") }),
    "lock-unsaid" to Shot(state("lock") { signed().problem("LOCK_ASKING").put("remote", "sent").put("remoteFor", "type").put("lockLate", "unsaid") }),
    "lock-off" to Shot(state("lock") { signed().problem("LOCK_OFF") }),
    "lock-offline" to Shot(state("lock") { signed().problem("NO_HOST_IP") }),
    "done" to Shot(state("done") { atTv().put("duid", "D").put("restartSeen", true) }),
    "done-open" to Shot(state("done") { atTv().put("duid", "D").put("restartSeen", true).put("opening", "open") }),
    "done-unseen" to Shot(state("done") { atTv().put("duid", "D") }),
)

/** The steps with the most words: their last line must never sit under the actions. */
private val LONGEST = listOf("dev", "dev-no-dialog", "dev-problem", "dev-off", "lock", "warning", "repair", "repair-refused", "repair-no-renewal", "compare", "compare-differs", "handoff-other-cert", "other-cert", "other-cert-tried")

private val SITE = listOf("find-one", "dev-typed", "sending", "done")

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

internal fun ComposeTestRule.scrollWordsToEnd() {
    onNodeWithTag("words").performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
    waitForIdle()
}

/**
 * How far the words of the step run on beneath the actions, in dp; not above 0 when they end over them. The
 * place, not the bounds: those are empty, so at the top of the screen, for a mark without a size.
 */
internal fun ComposeTestRule.wordsUnderActions(): Float {
    val end = onNodeWithTag("end").fetchSemanticsNode().positionInRoot.y
    return (end - onNodeWithTag("actions").fetchSemanticsNode().positionInRoot.y) / density.density
}

internal fun setScreenLock(on: Boolean) =
    shadowOf(RuntimeEnvironment.getApplication().getSystemService(KeyguardManager::class.java)).setIsDeviceSecure(on)

abstract class ScreenshotTest(private val android: String) {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule val rules: RuleChain = RuleChain.outerRule(EmptyActivity).around(compose)

    /**
     * The [names] states at each text size; each capture starts a new composition, as the app does.
     * The longest steps must fit above the actions at text size 1.0, and stay reachable otherwise.
     */
    protected fun capture(theme: String, sizes: List<Float>, names: Collection<String> = STATES.keys, prefix: String = "") {
        val dir = System.getProperty("screenshots.dir") ?: error("screenshots.dir is not set")
        // Animations off, as a person may set them: each image shows the screen at rest.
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
                    setScreenLock(it.lock)
                    Engine.inject(it.json)
                    scale = size
                    shot++
                }
                for (text in it.tap) compose.onNodeWithText(text).performClick()
                if (it.waitMs > 0) {
                    // The wait starts once the step is on screen.
                    compose.waitForIdle()
                    compose.mainClock.advanceTimeBy(it.waitMs)
                }
                compose.onRoot().captureRoboImage("$dir/$prefix$name-$android-$theme-${size}x.png")
                if (name in LONGEST) lastActClear(name, mustFit = size == 1f)
            }
        }
    }

    /** The words end above the actions: at once when [mustFit], else once scrolled to the end. */
    private fun lastActClear(name: String, mustFit: Boolean) {
        if (!mustFit) compose.scrollWordsToEnd()
        val under = compose.wordsUnderActions()
        assertTrue("$name: the words end $under dp under the actions", under <= 0f)
    }

    @Test open fun light() = capture("light", listOf(1f, 2f))

    @Test @Config(qualifiers = "+night") open fun dark() = capture("dark", listOf(1f, 2f))
}

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30], qualifiers = "w393dp-h852dp-mdpi")
class Android11ScreenshotTest : ScreenshotTest("android11")

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-mdpi")
class Android15ScreenshotTest : ScreenshotTest("android15")

/** Right to left: the line and what stands on it mirror, an address and a share do not. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "ar-w393dp-h852dp-mdpi")
class ArabicScreenshotTest : ScreenshotTest("android15") {
    private val turned = listOf("find-three", "dev-typing-parts", "signing", "sending")

    @Test override fun light() = capture("light", listOf(1f), turned, prefix = "ar-")

    @Test @Config(qualifiers = "+night") override fun dark() = capture("dark", listOf(1f), turned, prefix = "ar-")
}

/** A small phone with larger text: the longest steps scroll, and nothing hides under the actions. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [30], qualifiers = "w360dp-h640dp-mdpi")
class SmallPhoneScreenshotTest : ScreenshotTest("android11") {
    @Test override fun light() = capture("light", listOf(1.3f), LONGEST, prefix = "small-")

    @Test @Config(qualifiers = "+night") override fun dark() = capture("dark", listOf(1.3f), LONGEST, prefix = "small-")
}

/** The four steps that the website shows, at the pixels of a real phone (docs/screens/product.mjs). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
class SiteScreenshotTest : ScreenshotTest("android15") {
    @Test override fun light() = capture("light", listOf(1f), SITE, prefix = "site-")

    @Test @Config(qualifiers = "+night") override fun dark() = capture("dark", listOf(1f), SITE, prefix = "site-")
}
