// SPDX-License-Identifier: GPL-3.0-only
// No sentence of the installer is cut: every screen state in every language at the largest text, on a
// small phone. At the normal size each step ends above its presses. The words of a step start at their
// title until something asks for the person.
package io.github.tizenshelf.tizenshelf.installer

import android.content.res.Configuration
import android.os.LocaleList
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w360dp-h640dp-mdpi")
class WholeTextTest {
    private val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule val rules: RuleChain = RuleChain.outerRule(EmptyActivity).around(compose)

    private var shot by mutableStateOf(0)
    private var scale by mutableStateOf(1f)
    private var language by mutableStateOf("en")

    /** Words left out, or a line wider than its box; `hasVisualOverflow` also counts parts of a pixel. */
    private fun TextLayoutResult.isCut(): Boolean {
        val words = layoutInput.text.text.trimEnd()
        val shown = getLineEnd(lineCount - 1, visibleEnd = true)
        return shown < words.length || (0 until lineCount).any { isLineEllipsized(it) || getLineRight(it) - getLineLeft(it) > size.width + 1.5f }
    }

    /** The words of a press, given in English, as the screen says them now. */
    private fun inLanguage(english: String): String {
        val app = RuntimeEnvironment.getApplication()
        val id = R.string::class.java.fields.map { it.getInt(null) }.first { app.getString(it) == english }
        val there = Configuration(app.resources.configuration).apply { setLocales(LocaleList(Locale.forLanguageTag(language))) }
        return app.createConfigurationContext(there).getString(id)
    }

    private fun start() {
        Settings.Global.putFloat(RuntimeEnvironment.getApplication().contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        compose.setContent {
            key(shot) {
                val configuration = Configuration(LocalConfiguration.current).apply { setLocales(LocaleList(Locale.forLanguageTag(language))) }
                val context = LocalContext.current.createConfigurationContext(configuration)
                CompositionLocalProvider(
                    LocalContext provides context,
                    LocalActivityResultRegistryOwner provides compose.activity,
                    LocalConfiguration provides configuration,
                    LocalResources provides context.resources,
                    LocalDensity provides Density(LocalDensity.current.density, scale),
                ) { InstallerApp(open = {}, leave = {}) }
            }
        }
    }

    private fun show(json: String, fresh: Boolean = true) {
        compose.runOnUiThread {
            Engine.inject(json)
            if (fresh) shot++
        }
        compose.waitForIdle()
    }

    @Test fun everyLanguageShowsWhole() {
        start()
        val cut = mutableListOf<String>()
        for (tag in LANGUAGES) {
            for ((name, it) in STATES) {
                compose.runOnUiThread {
                    language = tag
                    scale = 2f
                }
                show(it.json)
                for (english in it.tap) compose.onNodeWithText(inLanguage(english)).performClick()
                if (it.waitMs > 0) compose.mainClock.advanceTimeBy(it.waitMs)
                compose.waitForIdle()
                for (node in compose.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()) {
                    val layouts = mutableListOf<TextLayoutResult>()
                    node.config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
                    val text = layouts.firstOrNull() ?: continue
                    if (text.isCut()) cut += "$tag $name: ${text.layoutInput.text}"
                }
            }
        }
        assertEquals("", cut.distinct().joinToString("\n"))
    }

    /** At the normal text size on a usual phone nobody has to scroll to read a step to its end. */
    @Test @Config(qualifiers = "w393dp-h852dp-mdpi") fun everyLanguageEndsAboveTheActions() {
        start()
        val under = mutableListOf<String>()
        for (tag in LANGUAGES) {
            compose.runOnUiThread { language = tag }
            for ((name, it) in STATES) {
                if (it.tap.isNotEmpty() || it.localNetworkRefused) continue
                show(it.json)
                if (it.waitMs > 0) compose.mainClock.advanceTimeBy(it.waitMs)
                // The last line has a gap of its own under it, which may lie beneath the actions.
                if (compose.wordsUnderActions() > GAP) under += "$tag $name: ${compose.wordsUnderActions()} dp"
            }
        }
        assertEquals("", under.joinToString("\n"))
    }

    /** Where all of it is to be read, no press stands before the last word: the drawing goes, then the presses follow the words. */
    @Test fun nobodyPressesBeforeTheLastWord() {
        start()
        val hidden = mutableListOf<String>()
        for (tag in LANGUAGES) for (size in listOf(1f, 1.3f, 2f)) {
            compose.runOnUiThread {
                language = tag
                scale = size
            }
            for (name in ALL_READ) {
                show(STATES.getValue(name).json)
                if (compose.wordsUnderActions() > 1f) hidden += "$tag $name ${size}x"
            }
        }
        assertEquals("", hidden.joinToString("\n"))
    }

    @Test fun onlyWhatAsksForThePersonScrollsTheWords() {
        start()
        scale = 2f
        val lock = STATES.getValue("lock-sent").json
        fun offset(): ScrollAxisRange = compose.onNodeWithTag("words").fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        show(JSONObject(lock).put("lockLate", "restart").toString())
        assertTrue("asked whether the TV restarted: the line under the words is shown", offset().value() > 0f)
        show(lock, fresh = false)
        assertTrue(offset().maxValue() > 0f)
        assertEquals("answered: the title is back", 0f, offset().value())
        val silent = JSONObject().put("code", "LOCK_SILENT").put("words", JSONObject().put("key", "dev_waiting_restart"))
        show(JSONObject(lock).put("problem", silent).toString(), fresh = false)
        assertEquals("a wait asks nothing", 0f, offset().value())
    }

    @Test fun whatWasTypedWrongIsSaidInSight() {
        start()
        scale = 2f
        for ((name, code) in listOf("find-address" to "NO_TV_AT_ADDRESS", "signin-paste" to "BAD_ANSWER")) {
            val typing = STATES.getValue(name)
            show(typing.json)
            for (text in typing.tap) compose.onNodeWithText(text).performClick()
            val problem = JSONObject().put("code", code).put("words", JSONObject().put("key", "paste_wrong"))
            show(JSONObject(typing.json).put("problem", problem).toString(), fresh = false)
            assertTrue("$name: ${compose.wordsUnderActions()} dp under the presses", compose.wordsUnderActions() <= GAP)
        }
    }
}

/** Under a sentence (Body in Screens.kt), in dp. */
private const val GAP = 16f

/** The states that a person reads to the end (allRead in Screens.kt). */
private val ALL_READ = listOf("dev-no-dialog", "warning", "repair", "repair-keeps", "repair-refused", "repair-no-renewal", "compare", "compare-differs", "handoff-other-cert", "other-cert", "other-cert-tried")

private val LANGUAGES = listOf(
    "en", "it", "ar", "bs", "ca", "cs", "da", "de", "el", "es", "fi", "fr", "hr", "hu", "ja", "lt", "nl", "pl",
    "pt-BR", "pt-PT", "ru", "sr", "sr-Latn", "th", "tr", "vi", "zh",
)
