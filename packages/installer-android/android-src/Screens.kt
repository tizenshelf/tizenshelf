// SPDX-License-Identifier: GPL-3.0-only
// The installer's screens: one per step, drawn from the engine's state, with a fade through
// between steps (as the installer's page on a computer) and predictive back between them.
package io.github.tizenshelf.tizenshelf.installer

import android.Manifest
import android.app.KeyguardManager
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.text.format.Formatter
import java.text.NumberFormat
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.BorderStroke
import androidx.compose.material3.OutlinedButton
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.animation.core.snap
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.fromHtml
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** The screen's density, for the transitions, which are built outside composition. Set by InstallerApp. */
private var pxPerDp = 1f

/** Material 3's emphasized curves. */
val Emphasized = CubicBezierEasing(0.2f, 0f, 0f, 1f)
private val BackEasing = CubicBezierEasing(0.1f, 0.1f, 0f, 1f)

private const val HELP_URL = "https://tizenshelf.github.io/tizenshelf/docs/troubleshooting.html"

/** The part of the troubleshooting page (docs/troubleshooting.md, "The Android installer") for each screen. */
private fun helpFor(page: Page): String = HELP_URL + when (page) {
    Page.FIND -> "#find-your-tv"
    Page.THERE, Page.REPAIR, Page.WARNING -> "#tizenshelf-is-already-on-the-tv"
    Page.DEVELOPER, Page.READY -> "#turn-on-developer-mode"
    Page.SIGN_IN -> "#sign-in-to-samsung"
    Page.INSTALL, Page.COMPARE -> "#installing-tizenshelf"
    Page.LOCK, Page.DONE -> "#point-developer-mode-back-at-the-tv"
}
/** The Host PC IP the store needs: the TV itself. */
private const val LOCAL_IP = "127.0.0.1"

/** The wait checks by itself: a button to check appears only once it has run this long. */
private const val LATE_MS = 30 * 1000L

/** Work shows only once it has run this long: work that ends sooner changes nothing on the screen. */
private const val HOLD_MS = 400L

/** How long the words take to grow or shrink to what they hold. */
private const val GROW_MS = 300

/** After this long on Developer Mode without an answer, the screen says what usually went wrong. */
private const val STILL_WAITING_MS = 3 * 60 * 1000L

/** Back from the sign-in tab, Samsung's answer brings the app forward within this; after it, it is not coming. */
private const val RETURN_WAIT_MS = 3000L

/** The screens, in order; the engine's steps map onto them (pageFor). */
enum class Page { FIND, THERE, REPAIR, DEVELOPER, READY, WARNING, SIGN_IN, INSTALL, COMPARE, LOCK, DONE }

/** What the screens remember beyond the engine's state. */
@Stable
class Memory {
    var chosenIp by mutableStateOf<String?>(null)
    var addressOpen by mutableStateOf(false)
    var pasteOpen by mutableStateOf(false)
    var stillWaiting by mutableStateOf(false)
    /** No answer for LATE_MS: the wait line asks the likeliest question and Check again shows. */
    var late by mutableStateOf(false)
    /** The sign-in tab is out; and, once back, whether Samsung's answer failed to come with the person. */
    var tabOpen by mutableStateOf(false)
    var noAnswer by mutableStateOf(false)
    /** The phone's address when the Developer Mode step opened, to tell when it changes. */
    var firstHostIp by mutableStateOf<String?>(null)
}

fun pageFor(state: EngineState, acked: Boolean): Page = when (state.step) {
    "find" -> Page.FIND
    "there" -> Page.THERE
    "repair" -> Page.REPAIR
    "warning" -> Page.WARNING
    "developer-mode" -> Page.DEVELOPER
    "sign-in" -> if (acked && state.locked == null) Page.SIGN_IN else Page.READY
    "install" -> if (acked || state.busy != null || state.problem != null) Page.INSTALL else Page.READY
    "handoff" -> if (state.compare != null) Page.COMPARE else Page.INSTALL
    "lock" -> Page.LOCK
    else -> Page.DONE
}

/** The find step's state: 0 looking, 1 no TV found, 2 no Wi-Fi, 3 TVs found. */
private fun findState(state: EngineState): Int = when {
    state.busy?.key == "find_looking" -> 0
    state.problem?.code == "NO_HOST_IP" -> 2
    state.tvs.isNotEmpty() -> 3
    state.problem != null -> 1
    else -> 0
}

/** The problems the Developer Mode step shows as a problem screen rather than while waiting. */
private val developerProblems = setOf("TV_NO_ANSWER", "NO_HOST_IP", "FAILED")

/** The problems that deserve a buzz: the person has to act. Waiting for the TV does not. */
private fun rejects(code: String): Boolean =
    code !in setOf("DEVELOPER_MODE_OFF", "TV_NOT_RESTARTED", "TV_CLOSES", "TV_SILENT", "CALLBACK_PORT_BUSY", "INSTALL_CANCELLED")

private fun View.buzz(confirm: Boolean) {
    val kind = when {
        Build.VERSION.SDK_INT >= 30 -> if (confirm) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.REJECT
        else -> if (confirm) HapticFeedbackConstants.VIRTUAL_KEY else HapticFeedbackConstants.LONG_PRESS
    }
    performHapticFeedback(kind)
}

@Composable
fun InstallerApp(open: (String) -> Unit, leave: () -> Unit) {
    val live = Engine.state.collectAsState().value ?: return
    // The state the screens draw: work that starts is shown once it has lasted HOLD_MS, as on the
    // page on a computer (installer-desktop/src/app.ts); anything else at once.
    var state by remember { mutableStateOf(live) }
    // When the hold of the work that started ends: later states of the same work (progress, a new
    // busy line) do not start it again, or a stream of them would hold the screen back.
    val holdEnds = remember { LongArray(1) }
    LaunchedEffect(live) {
        if (live.busy != null && state.busy == null) {
            if (holdEnds[0] == 0L) holdEnds[0] = SystemClock.uptimeMillis() + HOLD_MS
            delay(holdEnds[0] - SystemClock.uptimeMillis())
        }
        holdEnds[0] = 0L
        state = live
    }
    pxPerDp = LocalDensity.current.density
    InstallerTheme {
        // The Surface is the one ground, and gives every text and icon its colour on it, light or dark.
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
            Flow(state, open, leave)
        }
    }
}

@Composable
private fun Flow(state: EngineState, open: (String) -> Unit, leave: () -> Unit) {
    val memory = remember { Memory() }
    var acked by rememberSaveable { mutableStateOf(false) }
    val page = pageFor(state, acked)
    val view = LocalView.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val blockedInstall = stringResource(R.string.install_back_tv_installs)
    val blockedRemove = stringResource(R.string.install_back_removing)
    val blockedHandoff = stringResource(R.string.install_back_handoff)

    // What follows the engine by itself: the scan on open, the install once the certificate is there.
    LaunchedEffect(state.step) {
        if (state.step == "find" || state.step == "developer-mode") acked = false
        if (state.step == "find" && state.tvs.isEmpty() && state.busy == null && state.problem == null &&
            !LocalNetwork.missing(context)
        ) {
            Engine.act("scan")
        }
    }
    LaunchedEffect(page, state.busy, state.problem, state.progress) {
        if (page == Page.INSTALL && state.step == "install" && state.busy == null && state.problem == null && state.progress == null) {
            Engine.act("install")
        }
    }
    var lastPage by remember { mutableStateOf(page) }
    LaunchedEffect(page) {
        if (page != lastPage && (page == Page.READY || state.proven)) view.buzz(confirm = true)
        if ((page == Page.DEVELOPER || page == Page.LOCK) && lastPage != page) {
            memory.firstHostIp = state.hostIp
            memory.stillWaiting = false
            memory.late = false
        }
        lastPage = page
    }
    LaunchedEffect(state.problem?.code) {
        val code = state.problem?.code ?: return@LaunchedEffect
        if (rejects(code)) view.buzz(confirm = false)
    }
    LaunchedEffect(state.step) { if (state.step != "sign-in") memory.pasteOpen = false }
    // Eyes on the TV: the phone stays awake while Developer Mode is set up and the numbers are compared.
    val eyesOnTv = page == Page.DEVELOPER || page == Page.COMPARE || page == Page.LOCK
    // The wait for the TV starts once the address is typed; paused after a back, the phone is not
    // waiting for the TV: no "still no answer" either.
    val waiting = page == Page.DEVELOPER && !state.paused && state.remote == "sent"
    DisposableEffect(eyesOnTv) {
        view.keepScreenOn = eyesOnTv
        onDispose { view.keepScreenOn = false }
    }
    // A TV that is off is restarting, which takes longer than LATE_MS: nothing is asked meanwhile.
    val off = state.problem?.code == "TV_SILENT"
    LaunchedEffect(waiting, off) {
        memory.late = false
        memory.stillWaiting = false
        if (waiting && off) {
            delay(STILL_WAITING_MS)
            memory.late = true
            memory.stillWaiting = true
        } else if (waiting) {
            delay(LATE_MS)
            memory.late = true
            delay(STILL_WAITING_MS - LATE_MS)
            memory.stillWaiting = true
        }
    }
    // Back on the sign-in step from the tab: the service that kept the app runnable is not needed on
    // screen, and an answer that has not arrived in a few seconds is not coming by itself.
    LifecycleResumeEffect(page) {
        val check = if (page == Page.SIGN_IN && memory.tabOpen) {
            scope.launch {
                delay(RETURN_WAIT_MS)
                memory.tabOpen = false
                InstallService.stopWaiting()
                val now = Engine.state.value
                if (now?.step == "sign-in" && now.busy == null && now.problem == null) memory.noAnswer = true
            }
        } else {
            null
        }
        onPauseOrDispose { check?.cancel() }
    }
    val notifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(page == Page.INSTALL) {
        if (page == Page.INSTALL && Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    val back: (() -> Unit)? = when (page) {
        Page.THERE, Page.REPAIR, Page.DEVELOPER, Page.READY, Page.WARNING -> { { Engine.act("back") } }
        Page.SIGN_IN -> if (state.keyWaits) { { Engine.act("back") } } else { { acked = false } }
        Page.LOCK -> if (state.store != null) { { Engine.act("back") } } else null
        Page.INSTALL -> if (!state.writing && previousStep(state.step, state.store != null) != null) { { Engine.act("back") } } else null
        else -> null
    }
    val backPage = if (back == null) null else when (page) {
        Page.THERE -> Page.FIND
        Page.REPAIR -> if (state.store != null) Page.THERE else Page.DEVELOPER
        Page.DEVELOPER -> if (state.store != null) Page.REPAIR else Page.FIND
        Page.WARNING -> if (state.store != null) Page.THERE else Page.DEVELOPER
        Page.READY, Page.INSTALL -> Page.DEVELOPER
        Page.SIGN_IN -> Page.READY
        Page.LOCK -> Page.THERE
        else -> null
    }

    // Predictive back: the whole step shrinks towards the finger and the one before shows behind it.
    val drag = remember { Animatable(0f) }
    val shown = remember { Animatable(1f) }
    var dragged by remember { mutableStateOf<Page?>(null) }
    var behind by remember { mutableStateOf<Page?>(null) }
    var fromLeft by remember { mutableStateOf(true) }
    var committed by remember { mutableStateOf(false) }
    // The step a committed gesture leaves, as it was: it fades with its own words, not with the next ones.
    var left by remember { mutableStateOf<Pair<Page, EngineState>?>(null) }
    val pageNow by rememberUpdatedState(page)
    PredictiveBackHandler(enabled = back != null || state.writing) { events ->
        val leaving = page
        val target = backPage
        try {
            events.collect { event ->
                dragged = leaving
                behind = target
                fromLeft = event.swipeEdge == BackEventCompat.EDGE_LEFT
                drag.snapTo(event.progress)
            }
        } catch (cancelled: CancellationException) {
            scope.launch {
                drag.animateTo(0f, spring(stiffness = Spring.StiffnessMediumLow))
                dragged = null
                behind = null
            }
            throw cancelled
        }
        if (target == null) {
            scope.launch {
                drag.animateTo(0f, spring(stiffness = Spring.StiffnessMediumLow))
                dragged = null
            }
            val now = Engine.state.value ?: state
            if (stoppable(now)) {
                // Nothing is on the TV yet: back stops the install, as the Stop button does.
                Engine.act("cancel")
                return@PredictiveBackHandler
            }
            // The TV is at work: back holds, and says why.
            view.buzz(confirm = false)
            val why = when {
                now.step == "handoff" -> blockedHandoff
                now.busy?.key == "install_removing" -> blockedRemove
                else -> blockedInstall
            }
            scope.launch { snackbar.showSnackbar(why) }
            return@PredictiveBackHandler
        }
        committed = true
        left = leaving to state
        back?.invoke()
        scope.launch {
            // The shrunken step fades off the copy of the one behind; once the engine is there too
            // and the camera of its own screen has settled, that screen takes the copy's place unseen.
            shown.animateTo(0f, tween(200, easing = FastOutLinearInEasing))
            left = null
            val arrived = withTimeoutOrNull(1500) { snapshotFlow { pageNow }.first { it == target } } != null
            if (arrived) {
                delay(CAMERA_MS.toLong())
                shown.snapTo(1f)
                drag.snapTo(0f)
            } else {
                launch { shown.animateTo(1f, tween(200)) }
                drag.animateTo(0f, spring())
            }
            committed = false
            dragged = null
            behind = null
        }
    }

    val frame: @Composable (Page, EngineState, Boolean) -> Unit = { shownPage, shownState, animated ->
        Stack(shownPage, shownState, memory, open, leave, onAck = { acked = true }, animated = animated, still = !animated || committed)
    }
    val ground = MaterialTheme.colorScheme.surface
    val edge = LocalExtra.current.hair
    Box(Modifier.fillMaxSize()) {
        val under = behind
        if (under != null && dragged != null) {
            Box(Modifier.fillMaxSize().drawWithContent {
                drawContent()
                drawRect(Color.Black, alpha = 0.5f * BackEasing.transform(drag.value) * shown.value)
            }) { frame(under, state, false) }
        }
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                alpha = shown.value
                // Material's predictive back curve: most of the shrink comes early in the gesture.
                val v = if (dragged != null) BackEasing.transform(drag.value) else 0f
                if (v == 0f) return@graphicsLayer
                val shrink = 1f - (if (behind == null) 0.02f else 0.1f) * v
                scaleX = shrink
                scaleY = shrink
                // Nothing behind it (the install stops where it is): it only gives a little.
                if (behind != null) translationX = (if (fromLeft) 1f else -1f) * 18.dp.toPx() * v
                shape = RoundedCornerShape(32.dp * v)
                clip = true
                shadowElevation = 12.dp.toPx() * v
            }.drawWithContent {
                // Only while a step stands over the one behind it does it need a ground and an edge of its own.
                if (dragged != null) drawRect(ground)
                drawContent()
                if (behind != null) {
                    val round = CornerRadius(32.dp.toPx() * BackEasing.transform(drag.value))
                    drawRoundRect(edge, cornerRadius = round, style = Stroke(3.dp.toPx()))
                }
            },
        ) { frame(left?.first ?: page, left?.second ?: state, true) }
        SnackbarHost(
            snackbar,
            Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = 72.dp),
        )
    }
}

/** Expo out: a confident arrival with no overshoot, as the page on a computer. */
val ExpoOut = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
private val EaseIn = CubicBezierEasing(0.4f, 0f, 1f, 1f)

/**
 * A change of state within a step: the old words leave 8 dp up in 120 ms, the new ones come from
 * 12 dp below in 320 ms, slowing down. With animations off, nothing moves or fades.
 */
private fun fadeThrough() = ContentTransform(
    fadeIn(tween(320, delayMillis = 100, easing = ExpoOut)) +
        slideInVertically(tween(320, delayMillis = 100, easing = ExpoOut)) { (12 * pxPerDp).toInt() },
    fadeOut(tween(120, easing = EaseIn)) + slideOutVertically(tween(120, easing = EaseIn)) { -(8 * pxPerDp).toInt() },
    sizeTransform = null,
)

/** A change of step: the old words leave as in [fadeThrough]; the new step's parts enter one after the other (StepFrame). */
private fun stepChange() = ContentTransform(
    EnterTransition.None,
    fadeOut(tween(120, easing = EaseIn)) + slideOutVertically(tween(120, easing = EaseIn)) { -(8 * pxPerDp).toInt() },
    sizeTransform = null,
)

/** The step behind a back gesture, and the one a gesture went back to, stand at rest from their first frame. */
private val LocalStill = staticCompositionLocalOf { false }

/** A part of a new step: from 12 dp below in 320 ms, 40 ms after the part before it. */
@Composable
private fun Modifier.entering(order: Int): Modifier {
    val still = LocalStill.current
    val shown = remember { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, tween(320, delayMillis = 100 + order * 40, easing = ExpoOut)) }
    return graphicsLayer {
        alpha = shown.value
        translationY = (1f - shown.value) * 12.dp.toPx()
    }
}

/** What the TV drawing shows for a step, worked out once so one drawing serves every step. */
private class ArtSpec(val view: TvView, val description: String)
/** While the install can stop and leave the TV as it was (install.ts, cancel): nothing is installed yet. */
private fun stoppable(state: EngineState): Boolean = state.step == "install" && state.busy?.key in setOf(
    "install_looking",
    "install_phase_signing",
    "install_phase_send",
)

/**
 * Signing, sending, then installing and the hand-off, from the engine's own busy lines; -1 for
 * work before them (looking at the TV's apps, removing the other TizenShelf).
 */
private fun installPhase(state: EngineState): Int = when {
    state.step == "handoff" || state.busy?.key == "install_phase_install" -> 2
    state.progress != null || state.busy?.key == "install_phase_send" -> 1
    state.busy == null || state.busy.key == "install_phase_signing" -> 0
    else -> -1
}

/**
 * The TV's dialog on the Developer Mode and last steps, from what the engine knows: before any key,
 * the Apps screen the person opens; once the open keys went, the dialog as the TV reported it, the
 * focus on the switch; while the address is typed, each key's box and digits (state.typed); typed,
 * the address in the boxes and the focus on the last box; the TV silent after it, the restart.
 */
private fun dialogView(state: EngineState, address: String, wrongAddress: String?): TvView {
    val reported = state.tv?.developerIp
    val typed = state.typed
    return when {
        state.problem?.code == "TV_SILENT" || state.problem?.code == "LOCK_SILENT" -> TvView(Scene.BLACK, on = true, boxes = boxesOf(address), typed = listOf(true, true, true, true), focus = 3)
        wrongAddress != null -> TvView(Scene.DIALOG, on = true, boxes = boxesOf(wrongAddress))
        state.remote == "sent" || state.problem?.code in setOf("TV_CLOSES", "TV_NOT_RESTARTED", "TV_NO_ANSWER") ->
            TvView(Scene.DIALOG, on = true, boxes = boxesOf(address), typed = listOf(true, true, true, true), focus = 3)
        state.remoteFor == "type" && typed != null -> {
            val before = boxesOf(reported)
            TvView(
                Scene.DIALOG, on = true,
                boxes = List(4) { typed.parts.getOrElse(it) { "" }.ifEmpty { before[it] } },
                typed = List(4) { typed.parts.getOrElse(it) { "" }.isNotEmpty() },
                focus = typed.focus,
            )
        }
        state.remote == "on" || state.remote == "no-dialog" || state.remoteFor == "type" ->
            // The open keys end with Enter on most TVs, which chooses On.
            TvView(Scene.DIALOG, on = true, boxes = boxesOf(reported), focus = FOCUS_SWITCH)
        else -> TvView(Scene.APPS)
    }
}

@Composable
private fun artFor(page: Page, state: EngineState, memory: Memory): ArtSpec {
    val code = state.problem?.code
    val hostIp = state.hostIp ?: memory.firstHostIp ?: ""
    return when (page) {
        Page.FIND -> ArtSpec(
            TvView(Scene.HOME, dim = memory.addressOpen || LocalNetwork.refused || findState(state) in setOf(0, 1, 2)),
            stringResource(R.string.art_find),
        )
        Page.DEVELOPER -> {
            val wrong = code == "HOST_IP_OTHER" || code == "HOST_IP_LOCAL"
            val restart = code == "TV_CLOSES" || code == "TV_NOT_RESTARTED" || code == "TV_SILENT"
            ArtSpec(
                when {
                    code == "NO_HOST_IP" -> TvView(Scene.HOME, dim = true)
                    state.firstCheck -> TvView(Scene.HOME)
                    else -> dialogView(state, hostIp, if (wrong) tvAddress(state).orEmpty() else null)
                },
                stringResource(
                    when {
                        wrong -> R.string.art_address_wrong
                        restart -> R.string.art_restart
                        code == "TV_NO_ANSWER" || state.remote == "sent" -> R.string.art_set
                        else -> R.string.art_developer
                    },
                    hostIp,
                ),
            )
        }
        Page.THERE, Page.REPAIR -> ArtSpec(TvView(Scene.HOME, shelf = true, focused = true), stringResource(R.string.art_done))
        // The TV came back from its restart: Home, as it is now.
        Page.READY -> ArtSpec(TvView(Scene.HOME, trusted = true), stringResource(R.string.art_trusted))
        Page.WARNING -> ArtSpec(TvView(Scene.HOME, shelf = true), stringResource(R.string.art_done))
        Page.SIGN_IN -> ArtSpec(TvView(Scene.HOME, certificate = state.tv?.model.orEmpty()), stringResource(R.string.art_sign_in))
        // Stopped before the TV had anything: the TV as it was.
        Page.INSTALL -> if (code == "INSTALL_CANCELLED") {
            ArtSpec(TvView(Scene.HOME, trusted = true), stringResource(R.string.art_trusted))
        } else {
            val share = when {
                state.step == "handoff" || installPhase(state) >= 2 -> 1f
                else -> state.progress?.takeIf { it.total > 0 }?.let { it.sent.toFloat() / it.total } ?: 0f
            }
            ArtSpec(TvView(Scene.HOME, shelf = true, share = share, failed = code != null && !state.writing), stringResource(R.string.art_installing_desc))
        }
        Page.COMPARE -> ArtSpec(TvView(Scene.HOME, shelf = true, share = 1f), stringResource(R.string.art_installing_desc))
        Page.LOCK -> ArtSpec(dialogView(if (afterRestart(state)) state.copy(remote = "sent") else state, LOCAL_IP, null), stringResource(R.string.art_lock))
        Page.DONE -> if (state.proven) {
            ArtSpec(TvView(Scene.HOME, shelf = true, focused = true), stringResource(R.string.art_done))
        } else {
            ArtSpec(dialogView(state.copy(remote = "sent"), LOCAL_IP, null), stringResource(R.string.art_lock))
        }
    }
}

/** The Host PC IP the TV has instead of this phone's, when the engine could read it. */
private fun tvAddress(state: EngineState): String? = when (state.problem?.code) {
    "HOST_IP_LOCAL", "HOST_IP_OTHER", "LOCK_NOT_SET" -> state.problem.words.values.firstOrNull()
    else -> null
}

/** The step's place in the flow, for the app bar; Done has none. */
private fun stepNumber(page: Page): Int? = when (page) {
    Page.FIND, Page.THERE, Page.REPAIR -> 1
    Page.DEVELOPER, Page.READY -> 2
    Page.WARNING, Page.SIGN_IN -> 3
    Page.INSTALL, Page.COMPARE -> 4
    Page.LOCK -> 5
    Page.DONE -> null
}

private const val STEPS = 5

/** The version of a store built without a release (there.ts, UNRELEASED). */
private const val UNRELEASED = "0.0.1"

/** On a wide window the words stand beside the drawing, in the middle of its height. */
private val LocalWide = staticCompositionLocalOf { false }

/** The drawing of a page that is [allRead]: it [goes] when the words do not fit above the actions. */
private class Drawing {
    var goes by mutableStateOf(false)
    var gone by mutableStateOf(false)
}

private val LocalDrawing = compositionLocalOf<Drawing?> { null }

/** The pages that a person reads to the end: a press costs something, or each act is done by hand on the TV. */
private fun allRead(page: Page, state: EngineState): Boolean = when (page) {
    Page.WARNING, Page.REPAIR, Page.COMPARE -> true
    Page.DEVELOPER, Page.LOCK -> state.remote == "no-dialog"
    Page.INSTALL -> state.problem?.code in setOf("INSTALL_REFUSED_AUTHOR", "HANDOFF_OTHER_CERT", "HANDOFF_NOT_SAME")
    else -> false
}

/** Help is offered while the person can act on it: not while the TV installs, and not at the end. */
private fun helpShown(page: Page, state: EngineState): Boolean = when (page) {
    Page.INSTALL -> state.problem != null && !state.writing
    Page.DONE -> false
    else -> true
}

/**
 * A whole step: the bar with the step's place and Help, the 2 dp line of the steps done, the TV
 * drawing and the step's words with its actions right under them. The bar and the drawing stay
 * put from step to step (the drawing crossfades what the TV shows); only the words change. On a
 * wide window the drawing goes left. There is no back arrow: Android's back is the way back.
 */
@Composable
private fun Stack(
    page: Page,
    state: EngineState,
    memory: Memory,
    open: (String) -> Unit,
    leave: () -> Unit,
    onAck: () -> Unit,
    animated: Boolean,
    still: Boolean,
) {
    val spec = artFor(page, state, memory)
    val extra = LocalExtra.current
    BoxWithConstraints(
        Modifier.fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
    ) {
        val wide = maxWidth >= 600.dp && maxWidth > maxHeight
        // As high as its picture, one height for every step; large text needs the room more than the drawing does.
        val artHeight = minOf((maxWidth - 24.dp) * WINDOW_RATIO, maxHeight * if (LocalDensity.current.fontScale > 1.5f) 0.26f else 0.36f)
        val all = allRead(page, state)
        val drawing = remember(page, all, LocalConfiguration.current, LocalDensity.current, maxWidth, maxHeight) { Drawing() }
        val words = @Composable { shown: Page, own: EngineState ->
            CompositionLocalProvider(LocalWide provides wide, LocalStill provides still, LocalDrawing provides drawing.takeIf { all && shown == page }) {
                PageBody(shown, own, memory, open, leave, onAck)
            }
        }
        val body = @Composable {
            if (animated) {
                AnimatedContent(
                    targetState = page,
                    transitionSpec = { (if (still) ContentTransform(EnterTransition.None, ExitTransition.None) else stepChange()) using SizeTransform(clip = false) },
                    label = "steps",
                ) { shown ->
                    // A step on its way out keeps the state it had: the next step's is not for it, and
                    // drawing its words anew would cost the frame in which the new step is made.
                    val own = remember { arrayOf(state) }
                    if (shown == page) own[0] = state
                    words(shown, own[0])
                }
            } else {
                words(page, state)
            }
        }
        val top = @Composable { modifier: Modifier -> TopBar(page, state, open, modifier) }
        if (wide) {
            // Words on the left, a window onto the TV on the right.
            Box(Modifier.fillMaxSize()) {
                TvWindow(
                    spec.view, spec.description,
                    Modifier.align(Alignment.CenterEnd).padding(end = 16.dp).fillMaxWidth(0.54f).fillMaxHeight(0.7f),
                )
                Column(Modifier.fillMaxWidth(0.42f).fillMaxHeight()) {
                    top(Modifier)
                    Box(Modifier.weight(1f).fillMaxWidth().padding(start = 48.dp, end = 24.dp)) { body() }
                }
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                top(Modifier)
                val drawn by animateFloatAsState(if (drawing.goes) 0f else 1f, if (still) snap() else tween(GROW_MS, easing = ExpoOut), label = "drawing") { drawing.gone = drawing.goes }
                TvWindow(spec.view, spec.description, Modifier.givesRoom { drawn }.padding(start = 12.dp, end = 12.dp, top = 14.dp).fillMaxWidth().height(artHeight))
                Box(Modifier.weight(1f).fillMaxWidth()) { body() }
            }
        }
    }
}

/**
 * The drawing gives the keyboard its height, as the keyboard comes: the words and their field go up into its
 * room. It also gives the part of its height that is not [drawn] to words that need it.
 */
@Composable
private fun Modifier.givesRoom(drawn: () -> Float): Modifier {
    val keyboard = WindowInsets.ime
    return clipToBounds().layout { measurable, constraints ->
        val drawing = measurable.measure(constraints)
        val height = maxOf(0, (drawing.height * drawn()).toInt() - keyboard.getBottom(this))
        layout(drawing.width, height) { drawing.place(0, height - drawing.height) }
    }
}

/**
 * The bar: the step's place and Help, and under it one 2 dp segment per step, the steps done in the
 * text colour, the one under way in orange. A TV that has TizenShelf is no step of the set-up.
 */
@Composable
private fun TopBar(page: Page, state: EngineState, open: (String) -> Unit, modifier: Modifier) {
    val extra = LocalExtra.current
    val number = stepNumber(page)
    val there = page == Page.THERE || page == Page.REPAIR
    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 24.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (there) "" else if (number != null) stringResource(R.string.step_of, number.toString(), STEPS.toString()) else stringResource(R.string.done),
                style = MaterialTheme.typography.titleSmall.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            // A newer installer: its release page has the APK. It stays in its place on every
            // step, the install included: the install goes on while the page is open.
            val update = state.update
            if (update != null) {
                TextButton({ open(update.url) }, Modifier.weight(1.2f, fill = false).heightIn(min = 48.dp).focusRing(RoundedCornerShape(8.dp)), shape = RoundedCornerShape(8.dp)) {
                    Text(stringResource(R.string.update_out, update.version), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.End)
                }
            }
            // Help keeps its room when it goes, so the notice beside it does not move.
            Box(Modifier.widthIn(min = 64.dp), contentAlignment = Alignment.CenterEnd) {
                androidx.compose.animation.AnimatedVisibility(helpShown(page, state), enter = fadeIn(), exit = fadeOut()) {
                    TextButton(
                        onClick = { open(helpFor(page)) },
                        Modifier.heightIn(min = 48.dp).focusRing(RoundedCornerShape(8.dp)),
                        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                    ) {
                        Text(stringResource(R.string.nav_help), style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp), fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        // A segment fills from the side its step line starts on.
        val start = if (LocalLayoutDirection.current == LayoutDirection.Rtl) 1f else 0f
        Row(
            Modifier.padding(horizontal = 24.dp).fillMaxWidth().height(2.dp).graphicsLayer { alpha = if (there) 0f else 1f },
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            val now = number ?: (STEPS + 1)
            for (i in 1..STEPS) {
                // A segment fills from its start when its step begins, in 420 ms.
                val filled by animateFloatAsState(if (i <= now) 1f else 0f, tween(420, easing = ExpoOut), label = "segment")
                val colour = if (i == now) extra.accent else MaterialTheme.colorScheme.onSurface
                Box(Modifier.weight(1f).fillMaxHeight().background(extra.hair, RoundedCornerShape(1.dp))) {
                    Box(
                        Modifier.fillMaxSize().graphicsLayer {
                            scaleX = filled
                            transformOrigin = androidx.compose.ui.graphics.TransformOrigin(start, 0.5f)
                        }.background(colour, RoundedCornerShape(1.dp)),
                    )
                }
            }
        }
    }
}

@Composable
private fun PageBody(page: Page, state: EngineState, memory: Memory, open: (String) -> Unit, leave: () -> Unit, onAck: () -> Unit) {
    Box(Modifier.fillMaxSize()) {
        when (page) {
            Page.FIND -> FindPage(state, memory)
            Page.THERE -> TherePage(state, leave)
            Page.REPAIR -> RepairPage(state)
            Page.DEVELOPER -> DeveloperPage(state, memory, open)
            Page.READY -> ReadyPage(state, onAck)
            Page.WARNING -> WarningPage(onAck)
            Page.SIGN_IN -> SignInPage(state, memory, open)
            Page.INSTALL -> InstallPage(state, open)
            Page.COMPARE -> ComparePage(state.compare.orEmpty())
            Page.LOCK -> LockPage(state)
            Page.DONE -> DonePage(state, leave)
        }
    }
}

/**
 * The words of a step, the line of what is going on under them ([status]), and its actions. On a
 * phone the actions stand at the bottom, in reach of the thumb, the main one first; on a wide window
 * everything stands together, in the middle of the height. Large text scrolls. [news]: what the
 * status line has to tell the person now; it scrolls out from under the actions.
 */
@Composable
private fun StepFrame(
    actions: @Composable FlowRowScope.() -> Unit,
    status: (@Composable () -> Unit)? = null,
    news: Any? = null,
    part: Any? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val scroll = rememberScrollState()
    // [news] asks something of the person, under the words. Once it is answered, and with each new
    // [part] of the step, the words start at their title again.
    LaunchedEffect(news, part) {
        // The status line and the presses may both grow with the news: follow them until they stand.
        if (news != null) withTimeoutOrNull(700) { snapshotFlow { scroll.maxValue }.collectLatest { scroll.animateScrollTo(it) } }
        else scroll.animateScrollTo(0)
    }
    val wide = LocalWide.current
    val words = @Composable {
        Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().animateContentSize(tween(GROW_MS, easing = ExpoOut))) {
            Column(Modifier.entering(0)) { content() }
            Spacer(Modifier.testTag("end"))
            if (status != null) Box(Modifier.entering(1).padding(top = 6.dp)) { status() }
        }
    }
    if (wide) {
        Box(Modifier.fillMaxSize()) {
            Column(
                Modifier.align(Alignment.CenterStart).fillMaxWidth().verticalScroll(scroll).testTag("words")
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom)).padding(vertical = 32.dp),
            ) {
                words()
                ActionRow(Modifier.entering(2).widthIn(max = 560.dp).fillMaxWidth().padding(top = 32.dp).testTag("actions"), actions)
            }
        }
        return
    }
    // The actions stand on the page's ground over the words: the words scroll away beneath them, and
    // end the actions' height (navigation bar included) above it, so the last line clears.
    var bar by remember { mutableIntStateOf(0) }
    val drawing = LocalDrawing.current
    // Where all is to be read and does not fit without the drawing either, nobody can press before the last word.
    var actionsLast by remember(drawing) { mutableStateOf(false) }
    // Between the words' end and the first press lie 8 dp and the 28 dp over the actions (both below).
    val gap = with(LocalDensity.current) { 36.dp.roundToPx() }
    LaunchedEffect(drawing) {
        if (drawing == null) return@LaunchedEffect
        val hidden = snapshotFlow { scroll.maxValue }.filter { it in gap + 1 until Int.MAX_VALUE }
        hidden.first()
        drawing.goes = true
        snapshotFlow { drawing.gone }.first { it }
        withFrameNanos {} // the words get its room in the layout of that frame
        hidden.first()
        actionsLast = true
    }
    // Whether words run on beneath the presses; read as they are drawn (before the first measure, maxValue is Int.MAX_VALUE).
    val over = remember(scroll) { { scroll.maxValue in 1 until Int.MAX_VALUE } }
    val ground = MaterialTheme.colorScheme.surface
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier.fillMaxSize()
                .drawWithContent {
                    drawContent()
                    // Words that went up fade out under the drawing, not cut through a line.
                    val edge = 24.dp.toPx()
                    val gone = minOf(1f, scroll.value / edge)
                    if (gone > 0f) drawRect(Brush.verticalGradient(listOf(ground, ground.copy(alpha = 0f)), endY = edge), size = size.copy(height = edge), alpha = gone)
                }
                .verticalScroll(scroll).testTag("words")
                .padding(top = 28.dp),
        ) {
            Column {
                Box(Modifier.padding(start = 24.dp, end = 24.dp, bottom = 8.dp)) { words() }
                if (actionsLast) {
                    ActionRow(
                        Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom))
                            .padding(start = 24.dp, end = 24.dp, top = 28.dp, bottom = 20.dp).testTag("actions"),
                        actions,
                    )
                } else {
                    Spacer(Modifier.height(with(LocalDensity.current) { bar.toDp() }))
                }
            }
        }
        if (!actionsLast) CompositionLocalProvider(LocalLifted provides over) {
            ActionRow(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth().onSizeChanged { bar = it.height }
                    .drawBehind {
                        // The words end over the presses, in a short fade: a line cut there says that there is more.
                        if (over()) drawRect(Brush.verticalGradient(listOf(ground.copy(alpha = 0f), ground), endY = 28.dp.toPx()))
                    }
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom))
                    .entering(2).padding(start = 24.dp, end = 24.dp, top = 28.dp, bottom = 20.dp).testTag("actions"),
                actions,
            )
        }
    }
}

/** The actions of a step: the main one first, the links after it, wrapping under it on a phone. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ActionRow(modifier: Modifier = Modifier, actions: @Composable FlowRowScope.() -> Unit) {
    FlowRow(
        modifier,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
        content = actions,
    )
}

// ---- Parts --------------------------------------------------------------------------------

/** A step's heading; a new one fades through, unless [still] says the block around it already does. */
@Composable
private fun Headline(text: String, still: Boolean = false) {
    if (still) {
        HeadlineText(text)
        return
    }
    AnimatedContent(text, transitionSpec = { fadeThrough() }, label = "headline") { HeadlineText(it) }
}

@Composable
private fun HeadlineText(text: String) {
    Text(text, style = MaterialTheme.typography.headlineLarge, modifier = Modifier.padding(bottom = 10.dp).semantics { heading() })
}

@Composable
private fun Body(text: AnnotatedString) {
    Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.widthIn(max = 420.dp).padding(bottom = 16.dp))
}

@Composable
private fun Body(text: String) = Body(AnnotatedString(text))

@Composable
private fun html(id: Int): AnnotatedString {
    val text = stringResource(id)
    return remember(text) { AnnotatedString.fromHtml(text) }
}

/** A sentence the engine named (its busy line, a notice, a problem), or "" for none. */
@Composable
private fun say(words: Words?): String {
    // Read so that a change of the phone's language says it again.
    LocalConfiguration.current
    return words?.text(LocalContext.current).orEmpty()
}

/** A small line of text: what the screen adds beyond its acts. */
@Composable
private fun Mini(text: String, live: Boolean = false) {
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = LocalExtra.current.muted,
        modifier = Modifier.padding(bottom = 16.dp).then(if (live) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier),
    )
}

/**
 * A note in the flow of the words, not a box: a title and its text, with an icon only when the icon
 * says something (the error mark). Only the main button is loud on a screen.
 */
@Composable
private fun Note(title: String?, body: String, icon: ImageVector? = null, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Row(Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(top = 2.dp, bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        if (icon != null) Mark(Modifier.size(20.dp)) { Icon(icon, null, tint = tint) }
        Column {
            if (title != null) Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
            Text(body, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun ErrorCard(title: String?, body: String) = Box(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
    Note(title, body, Icons.error, LocalExtra.current.bad)
}

/** A numbered act. */
@Composable
private fun Act(
    number: Int,
    text: AnnotatedString? = null,
    inline: Map<String, InlineTextContent> = emptyMap(),
    lead: (@Composable () -> Unit)? = null,
    after: @Composable () -> Unit = {},
) {
    // The number grows with the text. It sits on the middle of the first line, or of the button.
    val (badge, line) = with(LocalDensity.current) {
        MaterialTheme.typography.bodyMedium.lineHeight.toDp() + 2.dp to MaterialTheme.typography.bodyLarge.lineHeight.toDp()
    }
    // One stop for TalkBack: the number and its sentence.
    Row(Modifier.fillMaxWidth().padding(bottom = 14.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(
            Modifier.offset(y = ((if (lead != null) 56.dp else line) - badge) / 2).size(badge).background(LocalExtra.current.raised, CircleShape),
            contentAlignment = Alignment.Center,
        ) { Text(number.toString(), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold) }
        Column {
            lead?.invoke()
            if (text != null) Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, inlineContent = inline)
            after()
        }
    }
}

/**
 * Where the person is on the TV (types.ts, remote): open the dialog with a press, say whether it
 * opened and have the address typed, then check it, choose OK and restart. The TV reports nothing of
 * its dialog, so each stage asks for an act, never claims a result. The check stage starts with the
 * first typed digit: the address lights part by part as the keys reach the TV.
 */
private enum class Stage { OPEN, ASK, CHECK }

private fun stage(state: EngineState): Stage = when {
    state.remote == "sent" || state.remote == "no-dialog" -> Stage.CHECK
    state.remoteFor == "type" && state.remote == "sending" && state.typed?.parts?.any { it.isNotEmpty() } == true -> Stage.CHECK
    state.remote == "on" || state.remoteFor == "type" -> Stage.ASK
    else -> Stage.OPEN
}

private val pressing = setOf("connecting", "allow", "sending")

/** What the TV did with a press that asks something of the person. */
private val needsPerson = setOf("allow", "denied", "failed", "elsewhere")

/**
 * The words of the stage the person is at. [title] and [above] head the open stage (a wrong address
 * says what the TV has there); [hint] is what the TV said about the restart, under its act.
 */
@Composable
private fun GuidedWords(state: EngineState, address: String, title: String, above: @Composable () -> Unit = {}) {
    val typing = state.remote in pressing
    AnimatedContent(Triple(stage(state), state.remote == "no-dialog", typing && stage(state) != Stage.CHECK), transitionSpec = { fadeThrough() }, label = "guided") { (shown, manual, busy) ->
        Column {
            when (shown) {
                Stage.OPEN -> {
                    Headline(title, still = true)
                    above()
                    Body(html(R.string.guided_apps))
                }
                // The question is answered while the address is typed: the step's own title stands then.
                Stage.ASK -> {
                    Headline(if (busy) title else stringResource(R.string.guided_ask_title), still = true)
                }
                Stage.CHECK -> {
                    // The dialog did not open: the same acts, with the one that opens it by hand.
                    Headline(stringResource(if (manual) R.string.guided_open else R.string.guided_check_title), still = true)
                    AddressParts(address, state)
                    // The person's acts come once the last key went.
                    AnimatedVisibility(manual || state.remote == "sent", enter = fadeIn(tween(320, easing = ExpoOut)), exit = fadeOut(tween(120))) {
                        Column(Modifier.padding(top = 6.dp)) {
                            if (manual) {
                                val (text, inline) = keys(stringResource(R.string.guided_manual))
                                Act(1, html(R.string.guided_apps))
                                Act(2, text, inline)
                                Act(3, AnnotatedString(stringResource(R.string.remote_type, address)))
                            }
                            Act(if (manual) 4 else 1, html(R.string.auto_check))
                            Act(if (manual) 5 else 2, AnnotatedString(stringResource(R.string.dev_step_restart)))
                        }
                    }
                }
            }
        }
    }
}

/**
 * The address to compare with the TV, the largest text on the screen: one line under each part, in
 * orange once the part is typed on the TV. TalkBack reads it as one address.
 */
@Composable
private fun AddressParts(address: String, state: EngineState) {
    val parts = address.split(".")
    val typed = state.typed?.parts
    val extra = LocalExtra.current
    // An address reads left to right in every language.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        BoxWithConstraints(Modifier.widthIn(max = 420.dp).fillMaxWidth()) {
            // 48 sp, or as large as the address fits on one line: by the font's own widths, as measuring shapes it twice.
            val ems = address.sumOf { if (it == '1') 0.42 else if (it == '.') 0.26 else 0.65 }.toFloat()
            val size = with(LocalDensity.current) { minOf(48.sp.toPx(), (maxWidth - 12.dp).toPx() / ems).toSp() }
            val style = AddressLargeStyle.copy(fontSize = size, lineHeight = size * 1.15f)
            Row(
                Modifier.padding(top = 2.dp, bottom = 10.dp).clearAndSetSemantics { contentDescription = address },
                verticalAlignment = Alignment.Bottom,
            ) {
                parts.forEachIndexed { index, part ->
                    if (index > 0) Text(".", style = style, color = extra.muted, modifier = Modifier.padding(horizontal = 2.dp).padding(bottom = 10.dp))
                    // A part lights once it is whole on the TV: the focus has moved on to the next box.
                    val done = state.remote == "sent" || state.remote == "no-dialog" || (typed?.getOrNull(index)?.isNotEmpty() == true && (state.typed?.focus ?: -1) > index)
                    val lit by animateFloatAsState(if (done) 1f else 0f, tween(360, easing = ExpoOut), label = "part")
                    Column(Modifier.width(IntrinsicSize.Max)) {
                        Text(part, style = style, modifier = Modifier.graphicsLayer { alpha = 0.22f + 0.78f * lit; compositingStrategy = CompositingStrategy.ModulateAlpha })
                        Box(Modifier.padding(top = 8.dp).fillMaxWidth().height(2.dp).background(extra.hair, RoundedCornerShape(1.dp))) {
                            Box(
                                Modifier.fillMaxSize().graphicsLayer {
                                    scaleX = lit
                                    transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0.5f)
                                }.background(extra.accent, RoundedCornerShape(1.dp)),
                            )
                        }
                    }
                }
            }
        }
    }
}

/** The presses of the stage; none while the keys go, and none to wait for the TV. */
@Composable
private fun FlowRowScope.GuidedButtons(state: EngineState, address: String) {
    val busy = state.remote in pressing
    if (busy) return
    when (stage(state)) {
        Stage.OPEN -> Primary(stringResource(R.string.guided_open), { Engine.act("tv-set-up") })
        Stage.ASK -> {
            Primary(stringResource(R.string.guided_yes, address), { Engine.act("tv-type-address") })
            Secondary(stringResource(R.string.guided_no), { Engine.act("tv-no-dialog") })
        }
        Stage.CHECK -> if (state.remote == "no-dialog") {
            Primary(stringResource(R.string.remote_type, address), { Engine.act("tv-type-address") })
            Secondary(stringResource(R.string.guided_open), { Engine.act("tv-set-up") })
        } else {
            Secondary(stringResource(R.string.guided_again), { Engine.act("tv-type-address") })
        }
    }
}

/**
 * The line of what is going on, under the words: what a press is doing, then (once the address is
 * typed, or with [always]) the [foot], the wait for the TV.
 */
@Composable
private fun GuidedStatus(state: EngineState, always: Boolean, foot: @Composable () -> Unit) {
    val said = when {
        state.remote == "connecting" -> R.string.remote_connecting
        state.remote == "allow" -> R.string.remote_allow
        state.remote == "sending" -> R.string.remote_sending
        state.remote == "denied" -> R.string.remote_denied
        state.remote == "elsewhere" -> R.string.remote_elsewhere
        state.remote == "failed" || state.remoteStop == "silent" -> R.string.remote_failed
        else -> null
    }
    val idle = if (stage(state) == Stage.OPEN) stringResource(R.string.guided_once) else null
    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        AnimatedContent(said, transitionSpec = { fadeThrough() }, label = "press") { shown ->
            when (shown) {
                null -> if (idle != null) Text(idle, style = MaterialTheme.typography.bodyMedium, color = LocalExtra.current.muted, modifier = Modifier.heightIn(min = 32.dp))
                R.string.remote_allow -> Answer(Icons.tv, shown, strong = true)
                R.string.remote_denied, R.string.remote_failed, R.string.remote_elsewhere -> Answer(Icons.error, shown, LocalExtra.current.bad)
                else -> Answer(null, shown)
            }
        }
        if (said == null && (always || stage(state) == Stage.CHECK)) foot()
    }
}

/** What the TV does with a press: a mark, a dot while it is under way, and a sentence. */
@Composable
private fun Answer(mark: ImageVector?, text: Int, tint: Color = LocalExtra.current.accent, strong: Boolean = false) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Mark(Modifier.size(18.dp)) {
            if (mark != null) Icon(mark, null, tint = tint) else Box(Modifier.size(8.dp).background(tint, CircleShape))
        }
        Text(html(text), style = MaterialTheme.typography.bodyLarge, fontWeight = if (strong) FontWeight.Medium else null)
    }
}

/** The dot of a line that says what goes on (15 sp, aligned by its baseline): half a capital's height above it. */
@Composable
private fun RowScope.Dot() {
    val rise = with(LocalDensity.current) { 5.sp.roundToPx() }
    Box(Modifier.alignBy { it.measuredHeight / 2 + rise }.size(8.dp).background(LocalExtra.current.accent, CircleShape))
}

/** A mark on the middle of the first line of the text beside it, whatever the text size. */
@Composable
private fun Mark(modifier: Modifier, content: @Composable () -> Unit) {
    val line = with(LocalDensity.current) { MaterialTheme.typography.bodyLarge.lineHeight.toDp() }
    Box(Modifier.heightIn(min = line), contentAlignment = Alignment.Center) {
        Box(modifier, contentAlignment = Alignment.Center) { content() }
    }
}

/** A possible cause and what to do about it: a plain line, not a numbered act. */
@Composable
private fun Cause(text: String) {
    Text(text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp))
}

/** A text button in the flow of the words, its label in line with the text above it. */
@Composable
private fun InlineAction(text: String, enabled: Boolean = true, onClick: () -> Unit) = Secondary(text, onClick, enabled)

/**
 * "[1][2]..." in a string: each bracket a key cap, as on the remote. Caps that follow each other are
 * one piece of the line, so a row of keys never breaks between two of them.
 */
@Composable
private fun keys(text: String): Pair<AnnotatedString, Map<String, InlineTextContent>> {
    val container = LocalExtra.current.overlay
    return remember(text, container) { keys(text, container) }
}

private fun keys(text: String, container: Color): Pair<AnnotatedString, Map<String, InlineTextContent>> {
    val cap = Regex("\\[([^\\]]+)\\]")
    val matches = Regex("(\\[[^\\]]+\\])+").findAll(text).toList()
    val runs = matches.map { run -> cap.findAll(run.value).map { it.groupValues[1] }.toList() }
    val string = buildAnnotatedString {
        var at = 0
        matches.forEachIndexed { index, match ->
            append(text.substring(at, match.range.first))
            appendInlineContent("keys:" + runs[index].joinToString(","), runs[index].joinToString(" "))
            at = match.range.last + 1
        }
        append(text.substring(at))
    }
    val inline = runs.distinct().associate { caps ->
        val widths = caps.map { 0.6f + 0.62f * it.length }
        "keys:" + caps.joinToString(",") to InlineTextContent(Placeholder(widths.sum().em, 1.45.em, PlaceholderVerticalAlign.TextCenter)) {
            // The sentence already says the keys (the inline content's alternate text): the caps are drawn only,
            // in the order they are pressed, also in a right-to-left language.
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
                Row(Modifier.fillMaxSize().clearAndSetSemantics {}) {
                    caps.forEachIndexed { index, key ->
                        Box(
                            Modifier.weight(widths[index]).fillMaxHeight().padding(horizontal = 1.dp).background(container, RoundedCornerShape(6.dp)),
                            contentAlignment = Alignment.Center,
                        ) { Text(key, fontFamily = Overpass, fontSize = 14.sp, fontWeight = FontWeight.Bold) }
                    }
                }
            }
        }
    }
    return string to inline
}

/** Every press is a pill 56 dp high, as the store's. */
private val PillShape = RoundedCornerShape(28.dp)

/** Whether words run on beneath the presses: then a soft shadow lifts them, else they lie on the ground. */
private val LocalLifted = staticCompositionLocalOf { { false } }

@Composable
private fun Modifier.lifted(): Modifier {
    val over = LocalLifted.current
    return graphicsLayer {
        shape = PillShape
        shadowElevation = if (over()) 6.dp.toPx() else 0f
    }
}

/**
 * The one main action of a screen: a white plate (dark in the light theme), as wide as the words on
 * a phone. [held]: pressed and at work; the button gives way to the line that says what is going on
 * (a state is never shown inside a button).
 */
@Composable
private fun Primary(
    text: String,
    onClick: () -> Unit,
    enabled: Boolean = true,
    trailing: ImageVector? = null,
    trailingLabel: String? = null,
    held: Boolean = false,
) {
    if (held) {
        Waiting(text)
        return
    }
    val extra = LocalExtra.current
    val colours = ButtonDefaults.buttonColors(
        containerColor = extra.plate,
        contentColor = extra.onPlate,
        // Opaque, as words may lie under it.
        disabledContainerColor = extra.plate.copy(alpha = 0.38f).compositeOver(MaterialTheme.colorScheme.surface),
        disabledContentColor = extra.onPlate,
    )
    val width = if (LocalWide.current) Modifier.widthIn(min = 220.dp) else Modifier.fillMaxWidth()
    Button(
        onClick,
        enabled = enabled,
        colors = colours,
        shape = PillShape,
        modifier = width.heightIn(min = 56.dp).focusRing(PillShape).lifted(),
        contentPadding = PaddingValues(horizontal = 28.dp, vertical = 8.dp),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"), textAlign = TextAlign.Center)
        if (trailing != null) {
            Spacer(Modifier.width(10.dp))
            Icon(trailing, trailingLabel, Modifier.size(16.dp))
        }
    }
}

/**
 * Another answer: a pill of the main one's size on the raised ground, its edge in the muted colour
 * (3:1 or more on both grounds), so it reads as a button beside the plate.
 */
@Composable
private fun Secondary(text: String, onClick: () -> Unit, enabled: Boolean = true) {
    val extra = LocalExtra.current
    val width = if (LocalWide.current) Modifier.widthIn(min = 220.dp) else Modifier.fillMaxWidth()
    OutlinedButton(
        onClick,
        enabled = enabled,
        shape = PillShape,
        border = BorderStroke(1.5.dp, if (enabled) extra.muted else extra.hair),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = extra.raised, contentColor = MaterialTheme.colorScheme.onSurface, disabledContainerColor = extra.raised),
        modifier = width.heightIn(min = 56.dp).focusRing(PillShape).lifted(),
        contentPadding = PaddingValues(horizontal = 28.dp, vertical = 8.dp),
    ) {
        Text(text, style = MaterialTheme.typography.labelLarge, textAlign = TextAlign.Center)
    }
}

/** A page to read: a link with a 48 dp target. */
@Composable
private fun Reference(text: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(8.dp)
    val width = if (LocalWide.current) Modifier else Modifier.fillMaxWidth()
    TextButton(onClick, shape = shape, modifier = width.heightIn(min = 48.dp).focusRing(shape), contentPadding = PaddingValues(horizontal = 8.dp, vertical = 10.dp)) {
        Text(text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
    }
}

/** The ring a remote, D-pad or keyboard sees: 2 dp in the text colour, 3 dp outside the press. */
@Composable
private fun Modifier.focusRing(shape: androidx.compose.ui.graphics.Shape): Modifier {
    var focused by remember { mutableStateOf(false) }
    val ring = MaterialTheme.colorScheme.onSurface
    return onFocusChanged { focused = it.hasFocus }.drawWithContent {
        drawContent()
        if (focused) {
            val out = 3.dp.toPx()
            val outline = shape.createOutline(size.copy(size.width + 2 * out, size.height + 2 * out), layoutDirection, this)
            translate(-out, -out) { drawOutline(outline, ring, style = Stroke(2.dp.toPx())) }
        }
    }
}

// ---- 1. Find your TV --------------------------------------------------------------------------

@Composable
private fun FindPage(state: EngineState, memory: Memory) {
    val context = LocalContext.current
    // Android 17 asks before the app may reach the TV: the find step asks when it opens.
    val activity = LocalActivity.current
    // (the contract for several: a dialog that closed without an answer gives an empty map, not a no)
    val localNetwork = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        LocalNetwork.answered(activity, granted = it[LocalNetwork.PERMISSION] == true, closed = it.isEmpty())
    }
    val ask = { localNetwork.launch(arrayOf(LocalNetwork.PERMISSION)) }
    LaunchedEffect(Unit) { if (LocalNetwork.missing(context) && !LocalNetwork.refused) ask() }
    LifecycleResumeEffect(Unit) {
        LocalNetwork.recheck(context)
        onPauseOrDispose {}
    }
    // The address entry is a state of this step, closed by Android's back.
    BackHandler(memory.addressOpen) { memory.addressOpen = false }
    LaunchedEffect(state.step) { if (state.step != "find") memory.addressOpen = false }
    val shown = when {
        memory.addressOpen -> 5
        LocalNetwork.refused -> 4
        else -> findState(state)
    }
    val idle = state.busy == null
    val chosen = memory.chosenIp?.takeIf { ip -> state.tvs.any { it.ip == ip } } ?: state.tvs.firstOrNull()?.ip
    // A problem the four states do not name (a failed scan, a TV gone from the list) shows as is.
    val other = state.problem?.takeIf { it.code !in setOf("NO_TV", "NO_TV_AT_ADDRESS", "NO_HOST_IP") }
    var address by rememberSaveable { mutableStateOf("") }
    StepFrame(
        actions = {
            AnimatedContent(shown, transitionSpec = { fadeThrough() }, label = "find actions") { variant ->
                ActionRow(Modifier.fillMaxWidth()) {
                    when (variant) {
                        0 -> {
                            Primary(stringResource(R.string.find_searching), {}, held = true)
                            Secondary(stringResource(R.string.find_enter_address), { memory.addressOpen = true })
                        }
                        1 -> {
                            Primary(stringResource(R.string.find_search_again), { Engine.act("scan") }, enabled = idle)
                            Secondary(stringResource(R.string.find_enter_address), { memory.addressOpen = true }, enabled = idle)
                        }
                        2 -> Primary(stringResource(R.string.wifi_settings), { context.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) })
                        4 -> if (LocalNetwork.settingsOnly) {
                            Primary(stringResource(R.string.find_local_settings), { LocalNetwork.openSettings(context) })
                        } else {
                            Primary(stringResource(R.string.find_local_allow), ask)
                        }
                        5 -> {
                            val asking = state.busy != null
                            Primary(
                                if (asking) say(state.busy) else stringResource(R.string.address_go),
                                { Engine.act("address", "ip" to address.trim()) },
                                enabled = address.isNotBlank(),
                                held = asking,
                            )
                        }
                        else -> {
                            if (chosen != null) Primary(stringResource(R.string.find_next), { Engine.act("choose", "ip" to chosen) }, enabled = idle)
                            Secondary(stringResource(R.string.find_search_again), { Engine.act("scan") }, enabled = idle)
                        }
                    }
                }
            }
        },
        // The keyboard may leave no room under the field.
        news = state.problem?.code.takeIf { shown == 5 && it == "NO_TV_AT_ADDRESS" },
    ) {
        AnimatedContent(shown, transitionSpec = { fadeThrough() }, label = "find state") { variant ->
            Column {
                when (variant) {
                    0 -> {
                        Headline(stringResource(R.string.find_looking))
                        Body(stringResource(R.string.find_body))
                    }
                    1 -> {
                        Headline(stringResource(R.string.find_none_title))
                        Body(stringResource(R.string.find_none_body))
                        if (other != null) ErrorCard(stringResource(R.string.problem_generic_title), say(other.words))
                    }
                    2 -> {
                        Headline(stringResource(R.string.find_wifi_title))
                        Body(stringResource(R.string.find_wifi_body))
                    }
                    4 -> {
                        Headline(stringResource(R.string.find_local_title))
                        Body(stringResource(R.string.find_local_body))
                    }
                    5 -> AddressEntry(state, address) { address = it }
                    else -> {
                        Headline(stringResource(if (state.tvs.size == 1) R.string.find_one_title else R.string.find_many_title))
                        if (state.tvs.size == 1) OneTv(state.tvs.first()) else TvList(state.tvs, chosen) { memory.chosenIp = it }
                        if (other != null) ErrorCard(stringResource(R.string.problem_generic_title), say(other.words))
                    }
                }
            }
        }
    }
}

/** A TV as a card; the chosen one has a ring. */
@Composable
private fun TvCard(tv: Tv, chosen: Boolean, modifier: Modifier = Modifier) {
    val ring = if (chosen) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, RoundedCornerShape(14.dp)) else Modifier
    Column(
        modifier.widthIn(max = 420.dp).fillMaxWidth().background(LocalExtra.current.raised, RoundedCornerShape(14.dp)).then(ring)
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Text(tv.name, style = MaterialTheme.typography.titleMedium)
        Text(stringResource(R.string.tv_model, tv.model), style = MaterialTheme.typography.bodyMedium, color = LocalExtra.current.muted)
    }
}

@Composable
private fun OneTv(tv: Tv) = TvCard(tv, chosen = true, Modifier.semantics(mergeDescendants = true) {})

@Composable
private fun TvList(tvs: List<Tv>, chosen: String?, choose: (String) -> Unit) {
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (tv in tvs) {
            TvCard(
                tv, tv.ip == chosen,
                Modifier.clip(RoundedCornerShape(14.dp)).selectable(tv.ip == chosen, role = Role.RadioButton) { choose(tv.ip) },
            )
        }
    }
}

/** The TV's address, typed by hand: where to read it on the TV, the field, and what the TV there said. */
@Composable
private fun AddressEntry(state: EngineState, text: String, change: (String) -> Unit) {
    val wrong = state.problem?.takeIf { it.code == "NO_TV_AT_ADDRESS" }
    Headline(stringResource(R.string.address_title))
    if (wrong == null) Body(stringResource(R.string.address_where))
    Field(text, change, stringResource(R.string.address_label), error = wrong != null, enabled = state.busy == null, keyboard = KeyboardType.Decimal)
    if (wrong != null) ErrorCard(null, say(wrong.words))
}

/** A field on a raised ground: a hairline at rest, a ring in the text colour when focused, in red when wrong. */
@Composable
private fun Field(text: String, change: (String) -> Unit, placeholder: String, error: Boolean = false, enabled: Boolean = true, keyboard: KeyboardType = KeyboardType.Text, lines: Int = 1) {
    val extra = LocalExtra.current
    OutlinedTextField(
        text,
        change,
        placeholder = { Text(placeholder, color = extra.muted) },
        singleLine = lines == 1,
        minLines = lines,
        maxLines = if (lines == 1) 1 else lines + 2,
        isError = error,
        enabled = enabled,
        keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        textStyle = MaterialTheme.typography.bodyLarge.copy(fontFeatureSettings = "tnum"),
        shape = RoundedCornerShape(14.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = extra.raised, unfocusedContainerColor = extra.raised, disabledContainerColor = extra.raised, errorContainerColor = extra.raised,
            unfocusedBorderColor = extra.hair, focusedBorderColor = MaterialTheme.colorScheme.onSurface, errorBorderColor = extra.bad,
        ),
        modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(bottom = 16.dp),
    )
}

// ---- TizenShelf is on the TV already ----------------------------------------------------------------

/**
 * Open it on the TV, where it updates itself. Once an older one is open, the page says where its
 * update is; the way to set it up again stays beside it.
 */
@Composable
private fun TherePage(state: EngineState, leave: () -> Unit) {
    val open = state.opening == "open"
    val old = state.store?.old == true
    StepFrame(
        actions = {
            if (state.refused) {
                Primary(stringResource(R.string.there_finish), { Engine.act("point-back") })
            } else if (open) {
                Primary(stringResource(R.string.done), leave)
            } else if (state.opening != "opening") {
                Primary(stringResource(R.string.there_open), { Engine.act("open-store") })
            }
            Secondary(stringResource(R.string.there_broken), { Engine.act("set-up-again") })
        },
    ) {
        AnimatedContent(open && old && !state.refused, transitionSpec = { fadeThrough() }, label = "there state") { update ->
            Column {
                if (update) {
                    Headline(stringResource(R.string.update_title))
                    Body(stringResource(R.string.update_body))
                    Act(1, html(R.string.update_list))
                    Act(2, html(R.string.update_go))
                    Spacer(Modifier.height(4.dp))
                    Mini(stringResource(R.string.update_none))
                } else {
                    Headline(stringResource(R.string.fail_other_cert_title))
                    if (state.refused) {
                        Note(null, stringResource(R.string.there_refused), Icons.error, LocalExtra.current.bad)
                        return@Column
                    }
                    val version = state.store?.version
                    // A store built without a release says nothing of its version.
                    Body(
                        if (version == null || version == UNRELEASED) stringResource(R.string.there_nothing)
                        else stringResource(if (old) R.string.there_body else R.string.there_current, version),
                    )
                    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
                        when (state.opening) {
                            "opening" -> Answer(null, R.string.there_opening)
                            "failed" -> Answer(Icons.error, R.string.there_failed, LocalExtra.current.bad)
                            "open" -> Answer(Icons.check, R.string.there_opened, LocalExtra.current.ok)
                        }
                    }
                }
            }
        }
    }
}

/**
 * The ways to repair the TizenShelf on the TV, the one that deletes nothing first: a renewal, unless this
 * phone has its key. Where the TV refuses the store, the set-up left over comes first.
 */
@Composable
private fun RepairPage(state: EngineState) {
    StepFrame(
        actions = {
            if (state.refused) {
                Primary(stringResource(R.string.there_finish), { Engine.act("point-back") })
                Secondary(stringResource(R.string.install_again), { Engine.act("set-up-again") })
            } else if (state.renews) {
                Primary(stringResource(R.string.repair_renew), { Engine.act("renew") })
                Secondary(stringResource(R.string.install_again), { Engine.act("set-up-again") })
            } else {
                Primary(stringResource(R.string.install_again), { Engine.act("set-up-again") })
            }
        },
    ) {
        Headline(stringResource(R.string.repair_title))
        if (state.refused) Note(null, stringResource(R.string.there_refused), Icons.error, LocalExtra.current.bad)
        // Chosen just before: the renewal that did not come.
        if (state.problem?.code == "RENEWAL_NO_ANSWER") Note(null, say(state.problem.words), Icons.error, LocalExtra.current.bad)
        if (state.renews && !state.refused) Body(stringResource(R.string.repair_renew_hint))
        Body(stringResource(if (state.keeps) R.string.repair_keeps else R.string.repair_new))
        if (!state.keeps) LostByRemoving()
    }
}

/** What goes with the TizenShelf on the TV when another certificate replaces it. */
@Composable
private fun LostByRemoving() {
    Text(html(R.string.replace_lost_body), style = MaterialTheme.typography.bodyMedium, color = LocalExtra.current.muted, modifier = Modifier.widthIn(max = 420.dp))
}

/** A new certificate deletes what the TizenShelf on the TV has: said before the sign-in, the way back first. */
@Composable
private fun WarningPage(onAck: () -> Unit) {
    StepFrame(
        actions = {
            Primary(stringResource(R.string.nav_back), { Engine.act("back") })
            // Read and chosen here: the sign-in opens at once, without "Your TV trusts this phone".
            Secondary(stringResource(R.string.warn_go), {
                onAck()
                Engine.act("set-up-again")
            })
        },
    ) {
        Headline(stringResource(R.string.warn_title))
        Body(stringResource(R.string.warn_body))
        for (lost in listOf(R.string.warn_settings, R.string.warn_apps)) {
            Seen(Icons.error, LocalExtra.current.bad, stringResource(lost), strong = true)
        }
        Spacer(Modifier.height(16.dp))
        Body(stringResource(R.string.warn_ask))
    }
}

// ---- 2. Developer Mode --------------------------------------------------------------------------

@Composable
private fun DeveloperPage(state: EngineState, memory: Memory, open: (String) -> Unit) {
    val context = LocalContext.current
    val code = state.problem?.code
    val problem = code != null && code in developerProblems
    val hostIp = state.hostIp ?: memory.firstHostIp ?: ""
    val checking = state.busy != null
    // Until the first check answered, no steps: a TV that trusts this phone goes on.
    val first = state.firstCheck
    val wrong = code == "HOST_IP_OTHER" || code == "HOST_IP_LOCAL"
    val late = memory.late && !checking
    StepFrame(
        actions = {
            when {
                first -> {}
                !problem -> {
                    GuidedButtons(state, hostIp)
                    // Back from a TV that answered: nothing is checked until the person asks.
                    if (state.paused && !checking) Secondary(stringResource(R.string.dev_check_now), { Engine.act("check") })
                    else if (late && stage(state) == Stage.CHECK) Secondary(stringResource(R.string.check_again), { Engine.act("check") })
                }
                code == "NO_HOST_IP" -> Primary(stringResource(R.string.wifi_settings), { context.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) })
                else -> {
                    Primary(stringResource(R.string.try_again), { Engine.act("check") }, enabled = !checking)
                    Reference(stringResource(R.string.get_help), { open(helpFor(Page.DEVELOPER)) })
                }
            }
        },
        status = when {
            first -> { { Waiting(stringResource(R.string.dev_checking)) } }
            problem -> null
            else -> {
                {
                    GuidedStatus(state, always = checking) {
                        when {
                            checking -> Waiting(say(state.busy))
                            // Back from a TV that answered: nothing waits until the person asks.
                            state.paused -> {}
                            late -> Text(stringResource(R.string.dev_late), style = MaterialTheme.typography.bodyMedium, color = LocalExtra.current.muted, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                            else -> Waiting(stringResource(if (code == "TV_SILENT") R.string.dev_waiting_restart else R.string.dev_waiting))
                        }
                    }
                }
            }
        },
        news = if (late) "late" else state.remote.takeIf { it in needsPerson },
        part = stage(state),
    ) {
        AnimatedContent(
            if (problem) code else if (first) "first" else null,
            transitionSpec = { fadeThrough() },
            label = "dev state",
        ) { shownCode ->
            Column {
                when (shownCode) {
                    "first" -> Headline(stringResource(R.string.dev_title))
                    null -> {
                        GuidedWords(
                            state,
                            hostIp,
                            stringResource(if (wrong) R.string.problem_address_title else R.string.dev_title),
                        ) {
                            if (wrong) {
                                // Name the TV's wrong number only when the engine read it.
                                val tvHas = tvAddress(state)
                                Body(if (tvHas != null) stringResource(R.string.problem_address_has, tvHas) else stringResource(R.string.problem_address_unknown))
                            }
                            if (code == "DEVELOPER_MODE_OFF") Note(null, stringResource(R.string.lock_hint_off), Icons.error, LocalExtra.current.bad)
                        }
                        AnimatedVisibility(memory.stillWaiting, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                            Mini(stringResource(R.string.dev_still_waiting), live = true)
                        }
                    }
                    "TV_NO_ANSWER" -> {
                        Headline(stringResource(R.string.problem_network_title))
                        ErrorCard(null, stringResource(R.string.problem_network_body))
                    }
                    "NO_HOST_IP" -> {
                        Headline(stringResource(R.string.wifi_title))
                        Body(stringResource(R.string.wifi_body))
                    }
                    else -> {
                        Headline(stringResource(R.string.problem_generic_title))
                        ErrorCard(null, say(state.problem?.words))
                    }
                }
            }
        }
    }
}

/** A wait that ends by itself: the line under way, a still dot and what it waits for. */
@Composable
private fun Waiting(text: String) {
    Row(Modifier.fillMaxWidth().heightIn(min = 32.dp).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Dot()
        Text(text, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.alignByBaseline())
    }
}

// ---- Ready: the TV answered -----------------------------------------------------------------------

@Composable
private fun ReadyPage(state: EngineState, onAck: () -> Unit) {
    val installNext = state.step == "install"
    StepFrame(
        actions = {
            Primary(
                stringResource(if (state.locked == "again") R.string.try_again else R.string.continue_),
                {
                    // Android asks for the phone's lock only now that the person read why.
                    if (state.locked != null) Engine.act("check")
                    onAck()
                },
            )
            if (installNext || state.forKept || state.locked != null) {
                Secondary(stringResource(R.string.new_certificate), {
                    Engine.act("new-certificate")
                    // Read here: the sign-in opens at once. The other two show what they leave until the engine answers.
                    if (state.locked != null) onAck()
                })
            }
        },
    ) {
        Headline(stringResource(R.string.ready_title))
        Body(stringResource(R.string.ready_body))
        if (installNext) {
            val until = state.identityValidUntil?.take(10)
            Body(if (until != null) stringResource(R.string.ready_cert_until, until) else stringResource(R.string.ready_cert))
        } else if (state.locked != null) {
            Body(stringResource(R.string.unlock_reason))
        } else if (state.keeps) {
            // Its certificate ran out: the sign-in makes a new one for the kept key.
            Body(stringResource(R.string.repair_keeps))
        }
    }
}

// ---- 3. Samsung sign-in ---------------------------------------------------------------------------

@Composable
private fun SignInPage(state: EngineState, memory: Memory, open: (String) -> Unit) {
    val context = LocalContext.current
    val keyguard = context.getSystemService(KeyguardManager::class.java)
    var locks by remember { mutableStateOf(keyguard.isDeviceSecure) }
    LifecycleResumeEffect(Unit) {
        locks = keyguard.isDeviceSecure
        onPauseOrDispose {}
    }
    val asking = state.busy != null
    val code = state.problem?.code
    val noAnswer = memory.noAnswer && !asking && code == null
    // Samsung's page is out: the installer waits for its answer. Back from it, the answer comes or not.
    val waiting = memory.tabOpen && !asking && code == null
    val signIn = {
        memory.tabOpen = true
        memory.noAnswer = false
        state.signInUrl?.let(open)
    }
    // Pasting Samsung's answer is a state of this step, closed by Android's back.
    BackHandler(memory.pasteOpen) { memory.pasteOpen = false }
    LaunchedEffect(code) { if (code == "CALLBACK_PORT_BUSY") memory.pasteOpen = true }
    var answer by rememberSaveable { mutableStateOf("") }
    val send: (String) -> Unit = { text -> if (text.isNotBlank()) Engine.act("answer", "text" to text.trim()) }
    val pasting = memory.pasteOpen
    StepFrame(
        actions = {
            when {
                asking -> Primary(say(state.busy), {}, held = true)
                pasting -> {
                    Primary(stringResource(R.string.paste_send), { send(answer) }, enabled = answer.isNotBlank())
                    Secondary(stringResource(R.string.paste_from_clipboard), {
                        val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                        val pasted = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
                        answer = pasted
                        send(pasted)
                    })
                }
                // No sign-in is open: the check asks TizenShelf on the TV again, then opens one.
                state.signInUrl == null -> Primary(stringResource(R.string.try_again), { Engine.act("check") })
                noAnswer -> {
                    Primary(stringResource(R.string.sign_in_paste), { memory.pasteOpen = true })
                    Secondary(stringResource(R.string.sign_in_again), { signIn() })
                }
                waiting -> {
                    Primary(stringResource(R.string.sign_in_waiting), {}, held = true)
                    Secondary(stringResource(R.string.sign_in_paste_instead), { memory.pasteOpen = true })
                }
                else -> {
                    Primary(
                        stringResource(
                            when (code) {
                                null, "CALLBACK_PORT_BUSY", "BAD_ANSWER" -> R.string.sign_in_go
                                "HANDOFF_CONTESTED", "RENEWAL_REFUSED" -> R.string.sign_in_again
                                else -> R.string.try_again
                            },
                        ),
                        { signIn() },
                        trailing = Icons.external,
                        trailingLabel = stringResource(R.string.sign_in_opens),
                    )
                    Secondary(stringResource(R.string.sign_in_paste_instead), { memory.pasteOpen = true })
                }
            }
        },
        // The keyboard may leave no room under the field.
        news = code.takeIf { pasting && it == "BAD_ANSWER" },
    ) {
        val wrong = state.problem?.takeIf { it.code == "BAD_ANSWER" }
        when {
            pasting -> {
                Headline(stringResource(R.string.paste_title))
                if (code == "CALLBACK_PORT_BUSY") Note(stringResource(R.string.sign_in_port_title), stringResource(R.string.sign_in_port_body))
                else Body(stringResource(R.string.paste_body))
                Field(answer, { answer = it }, stringResource(R.string.paste_field), error = wrong != null, enabled = !asking, lines = 3)
                if (wrong != null) ErrorCard(null, say(wrong.words))
            }
            noAnswer -> {
                Headline(stringResource(R.string.sign_in_no_answer_title))
                Body(stringResource(R.string.sign_in_no_answer_body))
            }
            waiting -> {
                Headline(stringResource(R.string.sign_in_waiting_title))
                Body(stringResource(R.string.sign_in_waiting_text))
            }
            else -> {
                Headline(stringResource(R.string.sign_in_title))
                when (code) {
                    null -> Body(stringResource(R.string.sign_in_body))
                    "CALLBACK_PORT_BUSY" -> Note(stringResource(R.string.sign_in_port_title), stringResource(R.string.sign_in_port_body))
                    "BAD_ANSWER" -> ErrorCard(stringResource(R.string.paste_title), say(state.problem?.words))
                    "HANDOFF_CONTESTED" -> ErrorCard(stringResource(R.string.fail_contested_title), stringResource(R.string.fail_contested_body))
                    "RENEWAL_REFUSED" -> ErrorCard(stringResource(R.string.renew_refused_title), stringResource(R.string.renew_refused_body))
                    "SAMSUNG_UNREACHABLE" ->
                        ErrorCard(stringResource(R.string.sign_in_unreachable_title), stringResource(R.string.sign_in_unreachable_body))
                    // What Samsung did, without its status codes; the line under it says what is kept.
                    else -> ErrorCard(stringResource(R.string.sign_in_refused_title), stringResource(R.string.sign_in_refused_body))
                }
            }
        }
        for (notice in state.notices) Mini(say(notice))
        // Without a screen lock the next set-up needs a new certificate (KeyLockPlugin.kt).
        if (!locks) Mini(stringResource(R.string.sign_in_no_lock))
    }
}

// ---- 4. Install -------------------------------------------------------------------------------

@Composable
private fun InstallPage(state: EngineState, open: (String) -> Unit) {
    val context = LocalContext.current
    val code = state.problem?.code
    val failed = code != null && !state.writing
    val progress = state.progress?.takeIf { it.total > 0 }
    val phase = installPhase(state)
    StepFrame(
        actions = {
            if (failed) {
                when (code) {
                    "INSTALL_REFUSED_CERT", "HANDOFF_OTHER_CERT" -> Primary(stringResource(R.string.new_certificate), { Engine.act("new-certificate") })
                    // The way that deletes nothing first; the other yes removes the old copy and installs.
                    "INSTALL_REFUSED_AUTHOR" -> if (state.renews) {
                        Primary(stringResource(R.string.repair_renew), { Engine.act("renew") })
                        Secondary(stringResource(R.string.replace_action), { Engine.act("replace") })
                        Secondary(stringResource(R.string.nav_back), { Engine.act("back") })
                    } else {
                        Primary(stringResource(R.string.replace_action), { Engine.act("replace") })
                        Secondary(stringResource(R.string.nav_back), { Engine.act("back") })
                    }
                    // Another installer has to run: this one can only go back.
                    "STORE_NEWER" -> Primary(stringResource(R.string.nav_back), { Engine.act("back") })
                    "REMOVE_FAILED" -> Primary(stringResource(R.string.try_again), { Engine.act("replace") })
                    "INSTALL_CANCELLED" -> Primary(stringResource(R.string.install_again), { Engine.act("install") })
                    else -> Primary(stringResource(R.string.try_again), { if (state.step == "handoff") Engine.act("handoff") else Engine.act("install") })
                }
                Reference(stringResource(R.string.get_help), { open(helpFor(Page.INSTALL)) })
            } else if (stoppable(state)) {
                // Nothing is on the TV yet: the install can stop and leave the TV as it was.
                Secondary(stringResource(R.string.install_stop), { Engine.act("cancel") })
            }
        },
        status = if (failed) null else {
            {
                // Only the sending has a number: the bar shows only then. The well says the phase.
                val share = progress?.let { it.sent.toFloat() / it.total }
                val words = when {
                    phase < 0 || state.renewal || state.step == "handoff" -> say(state.busy)
                    else -> stringResource(listOf(R.string.install_phase_signing, R.string.install_phase_send, R.string.install_phase_install)[phase])
                }.ifEmpty { stringResource(R.string.install_title) }
                Column {
                    ProgressWell(
                        words,
                        share,
                        spoken = if (progress != null) words + ", " + stringResource(R.string.install_sent, Formatter.formatShortFileSize(context, progress.sent), Formatter.formatShortFileSize(context, progress.total)) else words,
                    )
                    if (!state.renewal && state.step != "handoff") Stages(phase)
                }
            }
        },
    ) {
        AnimatedContent(failed, transitionSpec = { fadeThrough() }, label = "install state") { isFailed ->
            Column {
                if (isFailed) {
                    // A known failure: one statement, then what to do. Otherwise the engine's own words.
                    val (title, body) = when (code) {
                        "SDB_UNREACHABLE" -> R.string.fail_unreachable_title to R.string.fail_unreachable_body
                        "SDB_TIMEOUT" -> R.string.fail_timeout_title to R.string.fail_timeout_body
                        "SDB_CLOSED" -> R.string.fail_closed_title to R.string.fail_closed_body
                        "INSTALL_STAGING_FAILED" -> R.string.fail_space_title to R.string.fail_space_body
                        "INSTALL_REFUSED_AUTHOR" -> R.string.fail_other_cert_title to R.string.fail_other_cert_body
                        "INSTALL_REFUSED_CERT" -> R.string.fail_cert_title to R.string.fail_cert_body
                        "STORE_NEWER" -> R.string.fail_newer_title to null
                        "INSTALL_REFUSED_PLATFORM" -> R.string.fail_platform_title to R.string.fail_platform_body
                        "REMOVE_FAILED" -> R.string.fail_remove_title to R.string.fail_remove_body
                        "INSTALL_CANCELLED" -> R.string.fail_cancelled_title to R.string.fail_cancelled_body
                        "HANDOFF_OTHER_CERT" -> R.string.fail_other_store_title to R.string.fail_other_store_body
                        "HANDOFF_NOT_SAME" -> R.string.compare_differs_title to R.string.compare_differs_body
                        "HANDOFF_FAILED" -> R.string.fail_handoff_title to R.string.fail_handoff_body
                        "HANDOFF_TIMEOUT", "HANDOFF_ADDRESS" -> R.string.fail_handoff_title to null
                        else -> R.string.fail_generic_title to null
                    }
                    Headline(stringResource(title))
                    if (code == "INSTALL_CANCELLED") {
                        // The person's own choice, not a failure.
                        Body(stringResource(R.string.fail_cancelled_body))
                    } else if (code == "INSTALL_REFUSED_AUTHOR") {
                        // A question, not a failure: what happens, then what it costs.
                        Body(stringResource(if (state.renews) R.string.repair_renew_hint else R.string.fail_other_cert_body))
                        LostByRemoving()
                    } else {
                        ErrorCard(null, if (body != null) stringResource(body) else say(state.problem?.words))
                    }
                } else {
                    // A renewal signs, sends and installs nothing: only the certificate goes to the TV.
                    Headline(stringResource(if (state.renewal) R.string.renew_title else R.string.install_title))
                    Body(stringResource(if (phase >= 2 || state.step == "handoff") R.string.install_keep_on else R.string.install_leave))
                }
            }
        }
    }
}

/**
 * The certificate that this phone kept is about to go to a TV that has none: only the person can see
 * whether the device that asks is the TV in the room.
 */
@Composable
private fun ComparePage(number: String) {
    StepFrame(
        actions = {
            Primary(stringResource(R.string.compare_same), { Engine.act("same") })
            Secondary(stringResource(R.string.compare_not_same), { Engine.act("not-same") })
        },
    ) {
        Headline(stringResource(R.string.compare_title))
        Body(stringResource(R.string.compare_body))
        // A digit at a time, as the TV says it too.
        Text(
            number,
            style = AddressLargeStyle.copy(fontSize = 48.sp, lineHeight = 56.sp, letterSpacing = 0.08.em, textDirection = TextDirection.Ltr),
            maxLines = 1,
            modifier = Modifier.semantics { contentDescription = number.toList().joinToString(" ") },
        )
    }
}

/**
 * The install's progress, a line under the words and nothing that looks pressable: the phase and
 * its share, a 4 dp bar under them while the share is known. TalkBack reads the phase and the bytes
 * sent, once per change.
 */
@Composable
private fun ProgressWell(words: String, share: Float?, spoken: String) {
    Column(
        Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(top = 18.dp)
            .clearAndSetSemantics {
                contentDescription = spoken
                liveRegion = LiveRegionMode.Polite
                if (share != null) progressBarRangeInfo = ProgressBarRangeInfo(share.coerceIn(0f, 1f), 0f..1f)
            },
    ) {
        Row {
            Dot()
            Spacer(Modifier.width(10.dp))
            Text(words, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f).alignByBaseline())
            if (share != null) {
                Text(NumberFormat.getPercentInstance().format(share), style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.alignByBaseline())
            }
        }
        if (share != null) Bar(share, MaterialTheme.colorScheme.onSurface, Modifier.padding(top = 10.dp))
    }
}

/** Signed, sent, installing: the ones done with a tick, the phase under way in the text colour. Large text wraps between them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Stages(current: Int) {
    FlowRow(
        Modifier.fillMaxWidth().padding(top = 14.dp).clearAndSetSemantics {},
        horizontalArrangement = Arrangement.spacedBy(20.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val words = listOf(
            if (current > 0) R.string.install_phase_signed else R.string.install_phase_signing,
            if (current > 1) R.string.install_stage_sent else R.string.install_stage_sending,
            R.string.install_stage_installing,
        )
        words.forEachIndexed { index, id ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (index < current) Icon(Icons.check, null, Modifier.padding(end = 4.dp).size(14.dp), tint = LocalExtra.current.ok)
                Text(
                    stringResource(id),
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold),
                    color = when {
                        index == current -> MaterialTheme.colorScheme.onSurface
                        index < current -> MaterialTheme.colorScheme.onSurfaceVariant
                        else -> LocalExtra.current.muted
                    },
                )
            }
        }
    }
}

// ---- Done -----------------------------------------------------------------------------------

/**
 * What was seen: the version the TV names, and its restart. A restart that was not seen comes first,
 * with the way back; an update on the TV needed none.
 */
@Composable
private fun DonePage(state: EngineState, leave: () -> Unit) {
    val seen = state.restartSeen
    val over = seen || state.updated
    // A renewal installs nothing: without the TV's word for its version it is not "ready".
    val renewed = state.renewal && state.store == null
    StepFrame(
        actions = {
            if (over) {
                Primary(stringResource(R.string.done), leave)
            } else {
                Primary(stringResource(R.string.unproven_back), { Engine.act("back") })
                Secondary(stringResource(R.string.done), leave)
            }
        },
    ) {
        Headline(
            stringResource(
                when {
                    state.updated -> R.string.updated_title
                    !seen -> R.string.unproven_title
                    renewed -> R.string.renewed_title
                    else -> R.string.done_title
                },
            ),
        )
        if (!state.updated) Body(html(if (!seen) R.string.unproven_body else if (renewed) R.string.renewed_body else if (state.opening == "open") R.string.there_opened else R.string.done_body))
        if (state.atOnce && !state.updated) Body(html(R.string.done_at_once))
        val version = state.store?.version
        if (state.updated && version != null) Seen(Icons.check, LocalExtra.current.ok, stringResource(R.string.updated_version, version))
        if (!over) {
            Seen(Icons.error, LocalExtra.current.bad, stringResource(R.string.unproven_row), strong = true)
            Spacer(Modifier.height(16.dp))
            Body(html(R.string.unproven_check))
        }
    }
}

/** One line of what the installer saw. */
@Composable
private fun Seen(mark: ImageVector, tint: Color, text: String, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Mark(Modifier.size(18.dp)) { Icon(mark, null, tint = tint) }
        Text(text, style = MaterialTheme.typography.bodyLarge, fontWeight = if (strong) FontWeight.Medium else null)
    }
}

// ---- 6. Developer Mode back to the TV ---------------------------------------------------------

/** The TV came back with its own address, and only TizenShelf there can say whether it restarted. */
private fun afterRestart(state: EngineState): Boolean =
    state.lockLate == "unsaid" || state.problem?.code in setOf("LOCK_ASKING", "LOCK_OPEN", "LOCK_STANDBY")

/** What TizenShelf on the TV says of the step, or the one act left. */
@Composable
private fun AfterRestartPage(state: EngineState) {
    val unsaid = state.lockLate == "unsaid"
    val standby = !unsaid && state.problem?.code == "LOCK_STANDBY"
    val missed = state.lockLate == "unseen"
    StepFrame(
        actions = {
            if (unsaid) {
                Primary(stringResource(R.string.no), { Engine.act("locked") })
                Secondary(stringResource(R.string.yes), { Engine.act("still-asks") })
            } else if (missed) {
                Primary(stringResource(R.string.lock_restarted), { Engine.act("locked") })
            }
        },
        status = {
            if (missed) {
                Mini(stringResource(R.string.lock_still_waiting), live = true)
            } else if (!unsaid) {
                Waiting(stringResource(if (standby) R.string.dev_waiting_restart else R.string.lock_asking))
            }
        },
        news = state.lockLate.takeIf { missed },
        part = state.problem?.code to unsaid,
    ) {
        Headline(stringResource(if (unsaid) R.string.lock_unsaid_title else if (standby) R.string.lock_standby_title else if (state.problem?.code == "LOCK_OPEN") R.string.lock_open else R.string.dev_checking))
        if (unsaid) Body(stringResource(R.string.lock_unsaid_body))
        if (standby) {
            Body(stringResource(R.string.lock_standby_body))
            Body(stringResource(R.string.dev_step_restart))
        }
    }
}

/**
 * The last step: the address and the restart, the same stages as Developer Mode. Where the engine
 * cannot see the restart, the person may say that there was one.
 */
@Composable
private fun LockPage(state: EngineState) {
    if (afterRestart(state)) {
        AfterRestartPage(state)
        return
    }
    val code = state.problem?.code
    val missed = when (state.lockLate) {
        "restart" -> R.string.restart_missed
        "unseen" -> R.string.lock_still_waiting
        else -> null
    }
    // What the TV started with after a restart in this step, or its silence: the engine names it.
    val hint = when (code) {
        "LOCK_OFF" -> stringResource(R.string.lock_hint_off)
        "LOCK_NOT_SET" -> tvAddress(state)?.takeIf { it != state.hostIp }?.let { stringResource(R.string.lock_hint_not_set, it) }
            ?: stringResource(R.string.lock_hint_still_here)
        else -> null
    }
    StepFrame(
        actions = {
            GuidedButtons(state, LOCAL_IP)
            // A restart the installer did not see is the person's to say, at any stage: the main press
            // after the typing, beside an earlier stage's press the quiet way.
            if (missed != null && state.remote !in pressing) {
                if (state.remote == "sent") Primary(stringResource(R.string.lock_restarted), { Engine.act("locked") })
                else Secondary(stringResource(R.string.lock_restarted), { Engine.act("locked") })
            }
        },
        status = {
            GuidedStatus(state, always = missed != null) {
                if (missed != null) {
                    Text(stringResource(missed), style = MaterialTheme.typography.bodyMedium, color = LocalExtra.current.muted, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                } else {
                    // Off the network the steps above wait for nothing: the line says so.
                    Waiting(stringResource(when (code) {
                        "NO_HOST_IP" -> R.string.wifi_body
                        "LOCK_SILENT" -> R.string.dev_waiting_restart
                        else -> R.string.lock_waiting
                    }))
                }
            }
        },
        news = missed ?: state.remote.takeIf { it in needsPerson },
        part = stage(state),
    ) {
        GuidedWords(state, LOCAL_IP, stringResource(R.string.lock_title)) {
            if (hint != null) Note(null, hint, Icons.error, LocalExtra.current.bad)
            else Body(stringResource(R.string.lock_body))
        }
    }
}
