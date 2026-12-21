// SPDX-License-Identifier: GPL-3.0-only
// The installer's screens: one per step, drawn from the engine's state, with a fade through
// between steps (as the installer's page on a computer) and predictive back between them.
package io.github.tizenshelf.tizenshelf.installer

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.text.format.Formatter
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.fromHtml
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** Material 3's emphasized curves. */
val EmphasizedDecelerate = CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)
val Emphasized = CubicBezierEasing(0.2f, 0f, 0f, 1f)
private val BackEasing = CubicBezierEasing(0.1f, 0.1f, 0f, 1f)

private const val HELP_URL = "https://tizenshelf.github.io/tizenshelf/docs/troubleshooting.html"

/** The part of the troubleshooting page (docs/troubleshooting.md, "The Android installer") for each screen. */
private fun helpFor(page: Page): String = HELP_URL + when (page) {
    Page.FIND -> "#find-your-tv"
    Page.THERE, Page.WARNING -> "#tizenshelf-is-already-on-the-tv"
    Page.DEVELOPER, Page.READY -> "#turn-on-developer-mode"
    Page.SIGN_IN -> "#sign-in-to-samsung"
    Page.INSTALL -> "#installing-tizenshelf"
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
enum class Page { FIND, THERE, DEVELOPER, READY, WARNING, SIGN_IN, INSTALL, LOCK, DONE }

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
    "warning" -> Page.WARNING
    "developer-mode" -> Page.DEVELOPER
    "sign-in" -> if (acked) Page.SIGN_IN else Page.READY
    "install" -> if (acked || state.busy != null || state.problem != null) Page.INSTALL else Page.READY
    "handoff" -> Page.INSTALL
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
private val developerProblems = setOf("HOST_IP_OTHER", "HOST_IP_LOCAL", "TV_NO_ANSWER", "NO_HOST_IP", "FAILED")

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
    InstallerTheme {
        // The Surface gives every text and icon its colour on the surface, light or dark.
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
        if (page != lastPage && (page == Page.READY || (page == Page.DONE && (state.restartSeen || state.updated)))) view.buzz(confirm = true)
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
        if (code == "CALLBACK_PORT_BUSY") memory.pasteOpen = true
    }
    // The remote in one hand, eyes on the TV: the phone stays awake while Developer Mode is set up.
    val remoteInHand = page == Page.DEVELOPER || page == Page.LOCK
    // Paused after a back, the phone is not waiting for the TV: no "still no answer" either.
    val waiting = page == Page.DEVELOPER && !state.paused
    DisposableEffect(remoteInHand) {
        view.keepScreenOn = remoteInHand
        onDispose { view.keepScreenOn = false }
    }
    LaunchedEffect(waiting) {
        if (waiting) {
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
        Page.THERE, Page.DEVELOPER, Page.READY, Page.WARNING -> { { Engine.act("back") } }
        Page.SIGN_IN -> { { acked = false } }
        Page.INSTALL -> if (!state.writing && previousStep(state.step, state.store != null) != null) { { Engine.act("back") } } else null
        else -> null
    }
    val backPage = if (back == null) null else when (page) {
        Page.THERE -> Page.FIND
        Page.DEVELOPER -> if (state.store != null) Page.THERE else Page.FIND
        Page.WARNING -> if (state.store != null) Page.THERE else Page.DEVELOPER
        Page.READY, Page.INSTALL -> Page.DEVELOPER
        Page.SIGN_IN -> Page.READY
        else -> null
    }

    // Predictive back: the whole step shrinks towards the finger and the one before shows behind it.
    val drag = remember { Animatable(0f) }
    val shown = remember { Animatable(1f) }
    var dragged by remember { mutableStateOf<Page?>(null) }
    var behind by remember { mutableStateOf<Page?>(null) }
    var fromLeft by remember { mutableStateOf(true) }
    var committed by remember { mutableStateOf(false) }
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
        back?.invoke()
        scope.launch {
            // The shrunken step fades off the copy of the one behind; once the engine is there too
            // and its own screen has settled, that screen takes the copy's place unseen.
            shown.animateTo(0f, tween(200, easing = FastOutLinearInEasing))
            val arrived = withTimeoutOrNull(1500) { snapshotFlow { pageNow }.first { it == target } } != null
            if (arrived) {
                delay(320)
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

    val frame: @Composable (Page, Boolean) -> Unit = { shownPage, animated ->
        Stack(shownPage, state, memory, open, leave, back, onAck = { acked = true }, animated = animated && !committed)
    }
    Box(Modifier.fillMaxSize()) {
        val under = behind
        if (under != null && dragged != null) {
            Box(Modifier.fillMaxSize().drawWithContent {
                drawContent()
                drawRect(Color.Black, alpha = 0.18f * drag.value * shown.value)
            }) { frame(under, false) }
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
                translationX = (if (fromLeft) 1f else -1f) * 18.dp.toPx() * v
                shape = RoundedCornerShape(32.dp * v)
                clip = true
                shadowElevation = 12.dp.toPx() * v
            },
        ) { frame(page, true) }
        SnackbarHost(
            snackbar,
            Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = 72.dp),
        )
    }
    if (memory.addressOpen) AddressDialog(state, memory)
    if (memory.pasteOpen && state.step == "sign-in") PasteSheet(state, memory)
}

/**
 * A change of step or of state: the old words fade out quickly, the new ones in after. Nothing
 * grows or slides, and the height follows at once; the words' column animates it.
 */
private fun fadeThrough() = ContentTransform(
    fadeIn(tween(210, delayMillis = 90, easing = LinearOutSlowInEasing)),
    fadeOut(tween(90, easing = FastOutLinearInEasing)),
    sizeTransform = null,
)

/** What the TV drawing shows for a step, worked out once so one drawing serves every step. */
private class ArtSpec(val art: Art, val address: String, val description: String)

/**
 * Signing, sending, then installing and the hand-off, from the engine's own busy lines; -1 for
 * work before them (looking at the TV's apps, removing the other TizenShelf).
 */
/** While the install can stop and leave the TV as it was (install.ts, cancel): nothing is installed yet. */
private fun stoppable(state: EngineState): Boolean = state.step == "install" && state.busy?.key in setOf(
    "install_looking",
    "install_phase_signing",
    "install_phase_send",
)

private fun installPhase(state: EngineState): Int = when {
    state.step == "handoff" || state.busy?.key == "install_phase_install" -> 2
    state.progress != null || state.busy?.key == "install_phase_send" -> 1
    state.busy == null || state.busy.key == "install_phase_signing" -> 0
    else -> -1
}

@Composable
private fun artFor(page: Page, state: EngineState, memory: Memory): ArtSpec {
    val code = state.problem?.code
    val hostIp = state.hostIp ?: memory.firstHostIp ?: ""
    return when (page) {
        Page.FIND -> {
            val none = findState(state) in setOf(1, 2)
            ArtSpec(if (none) Art.NO_TV else Art.FOUND, "", stringResource(R.string.art_find))
        }
        Page.DEVELOPER -> {
            val wrong = code == "HOST_IP_OTHER" || code == "HOST_IP_LOCAL"
            // On and set with this phone's address, the TV only needs its restart.
            val restart = code == "TV_CLOSES" || code == "TV_NOT_RESTARTED" || code == "TV_SILENT"
            ArtSpec(
                when {
                    wrong -> Art.ADDRESS_WRONG
                    restart -> Art.RESTART
                    // Developer mode is drawn on only once the TV reported it.
                    code == "TV_NO_ANSWER" || state.remoteSeen > 0 -> Art.SET
                    else -> Art.DEVELOPER
                },
                if (wrong) tvAddress(state).orEmpty() else hostIp,
                stringResource(
                    when {
                        wrong -> R.string.art_address_wrong
                        restart -> R.string.art_restart
                        code == "TV_NO_ANSWER" -> R.string.art_set
                        else -> R.string.art_developer
                    },
                    hostIp,
                ),
            )
        }
        Page.THERE -> ArtSpec(Art.DONE, "", stringResource(R.string.art_done))
        Page.READY -> ArtSpec(Art.TRUSTED, "", stringResource(R.string.art_trusted))
        Page.WARNING, Page.SIGN_IN -> ArtSpec(Art.SIGN_IN, "", stringResource(R.string.art_sign_in))
        // Stopped before the TV had anything: the TV as it was, still trusting this phone.
        Page.INSTALL -> if (code == "INSTALL_CANCELLED") ArtSpec(Art.TRUSTED, "", stringResource(R.string.art_trusted)) else ArtSpec(
            if (code != null && !state.writing) Art.INSTALL_FAILED else Art.INSTALLING, "", stringResource(R.string.art_installing_desc),
        )
        // The same drawing as the first Developer Mode step, now with the TV's own address.
        Page.LOCK -> when (code) {
            "LOCK_NOT_RESTARTED" -> ArtSpec(Art.RESTART_NOW, LOCAL_IP, stringResource(R.string.art_lock_restart))
            "LOCK_RESTARTING" -> ArtSpec(Art.RESTARTING, "", stringResource(R.string.art_restarting))
            else -> ArtSpec(Art.SET, LOCAL_IP, stringResource(R.string.art_lock))
        }
        Page.DONE -> if (state.restartSeen || state.updated) {
            ArtSpec(Art.DONE, "", stringResource(R.string.art_done))
        } else {
            ArtSpec(Art.RESTART_NOW, LOCAL_IP, stringResource(R.string.art_lock_restart))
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
    Page.FIND, Page.THERE -> 1
    Page.DEVELOPER, Page.READY -> 2
    Page.WARNING, Page.SIGN_IN -> 3
    Page.INSTALL -> 4
    Page.LOCK -> 5
    Page.DONE -> null
}

private const val STEPS = 5

/** A step's words call this when they do not fit under the full drawing. */
private val LocalOverflow = staticCompositionLocalOf<() -> Unit> { {} }

private class TopBar(val icon: ImageVector?, val label: Int, val onClick: () -> Unit, val help: Boolean)

private fun topFor(page: Page, state: EngineState, back: (() -> Unit)?, leave: () -> Unit): TopBar = when (page) {
    Page.FIND -> TopBar(Icons.close, R.string.nav_close, leave, help = true)
    Page.THERE, Page.DEVELOPER, Page.READY, Page.WARNING, Page.SIGN_IN -> TopBar(Icons.back, R.string.nav_back, { back?.invoke() }, help = true)
    Page.INSTALL -> if (state.problem != null && !state.writing && back != null) TopBar(Icons.back, R.string.nav_back, back, help = true) else TopBar(null, 0, {}, help = false)
    Page.LOCK -> TopBar(Icons.close, R.string.nav_close, leave, help = true)
    Page.DONE -> TopBar(null, 0, {}, help = false)
}

/**
 * A whole step: app bar, the TV drawing and the step's words with its actions under the thumb. The
 * app bar and the drawing stay put from step to step (the drawing crossfades what the TV shows);
 * only the words change, through a fade. On a wide window the drawing goes left.
 */
@Composable
private fun Stack(
    page: Page,
    state: EngineState,
    memory: Memory,
    open: (String) -> Unit,
    leave: () -> Unit,
    back: (() -> Unit)?,
    onAck: () -> Unit,
    animated: Boolean,
) {
    val top = topFor(page, state, back, leave)
    val spec = artFor(page, state, memory)
    BoxWithConstraints(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
    ) {
        val wide = maxWidth >= 600.dp && maxWidth > maxHeight
        // Large text needs the room more than the drawing does: the drawing gives a third of it back.
        val fullArt = minOf(292.dp, maxHeight * if (LocalDensity.current.fontScale > 1.5f) 0.24f else 0.36f)
        // Words that do not fit under the full drawing get the room of a smaller one, so the last
        // act is not cut by the actions; past that, they scroll.
        var tight by remember(page, maxWidth, maxHeight) { mutableStateOf(false) }
        val artHeight by animateDpAsState(if (tight) minOf(160.dp, fullArt) else fullArt, tween(300, easing = Emphasized), label = "art")
        val art = @Composable { modifier: Modifier -> TvArt(spec.art, spec.address, spec.description, modifier) }
        val words = @Composable { shown: Page, own: EngineState ->
            CompositionLocalProvider(LocalOverflow provides { if (shown == page && !wide) tight = true }) {
                PageBody(shown, own, memory, open, leave, onAck)
            }
        }
        val body = @Composable {
            if (animated) {
                AnimatedContent(
                    targetState = page,
                    transitionSpec = { fadeThrough() using SizeTransform(clip = false) },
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
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AnimatedContent(top.icon to top.label, transitionSpec = { fadeIn(tween(150, 50)) togetherWith fadeOut(tween(100)) }, label = "nav") { (icon, label) ->
                        if (icon != null) IconButton(onClick = top.onClick) { Icon(icon, stringResource(label)) } else Spacer(Modifier.size(48.dp))
                    }
                    val number = stepNumber(page)
                    AnimatedContent(number, Modifier.weight(1f).padding(start = 8.dp), transitionSpec = { fadeIn(tween(150, 50)) togetherWith fadeOut(tween(100)) }, label = "step") { shown ->
                        if (shown != null) {
                            Text(
                                stringResource(R.string.step_of, shown.toString(), STEPS.toString()),
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    // A newer installer: its release page has the APK. It stays in its place on every
                    // step, the install included: the install goes on while the page is open.
                    val update = state.update
                    if (update != null) {
                        TextButton({ open(update.url) }, Modifier.widthIn(max = 168.dp).heightIn(min = 48.dp)) {
                            Text(stringResource(R.string.update_out, update.version), textAlign = TextAlign.Center)
                        }
                    }
                    // Help keeps its room when it goes, so the notice beside it does not move.
                    Box(Modifier.size(48.dp)) {
                        androidx.compose.animation.AnimatedVisibility(top.help, enter = fadeIn(), exit = fadeOut()) {
                            IconButton(onClick = { open(helpFor(page)) }) { Icon(Icons.help, stringResource(R.string.nav_help)) }
                        }
                    }
                }
            }
            if (wide) {
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    art(Modifier.weight(1f).fillMaxHeight().padding(bottom = 24.dp))
                    Box(Modifier.weight(1f).fillMaxHeight()) { body() }
                }
            } else {
                art(Modifier.fillMaxWidth().height(artHeight).padding(bottom = 4.dp))
                Box(Modifier.weight(1f).fillMaxWidth()) { body() }
            }
        }
    }
}

@Composable
private fun PageBody(page: Page, state: EngineState, memory: Memory, open: (String) -> Unit, leave: () -> Unit, onAck: () -> Unit) {
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        when (page) {
            Page.FIND -> FindPage(state, memory)
            Page.THERE -> TherePage(state, leave)
            Page.DEVELOPER -> DeveloperPage(state, memory, open)
            Page.READY -> ReadyPage(state, onAck)
            Page.WARNING -> WarningPage(onAck)
            Page.SIGN_IN -> SignInPage(state, memory, open)
            Page.INSTALL -> InstallPage(state, open)
            Page.LOCK -> LockPage(state)
            Page.DONE -> DonePage(state, leave)
        }
    }
}

/** The words of a step, scrolling for large text, and its actions under the thumb. */
@Composable
private fun StepFrame(actions: @Composable FlowRowScope.() -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val scroll = rememberScrollState()
    val overflow by rememberUpdatedState(LocalOverflow.current)
    LaunchedEffect(scroll) {
        snapshotFlow { scroll.maxValue }.first { it > 0 }
        overflow()
    }
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).testTag("words"), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(horizontal = 24.dp).animateContentSize(tween(GROW_MS, easing = Emphasized)), content = content)
            Spacer(Modifier.height(16.dp).testTag("end"))
        }
        // More words under the actions: a hairline says so, as Material's bottom bars do.
        val edge by animateFloatAsState(if (scroll.canScrollForward) 1f else 0f, label = "edge")
        HorizontalDivider(Modifier.graphicsLayer { alpha = edge }, color = MaterialTheme.colorScheme.outlineVariant)
        ActionBar(actions)
    }
}

@Composable
private fun ActionBar(actions: @Composable FlowRowScope.() -> Unit) {
    ActionRow(
        Modifier.fillMaxWidth().testTag("actions").windowInsetsPadding(WindowInsets.navigationBars).padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 14.dp).heightIn(min = 48.dp),
        actions,
    )
}

/** Actions side by side; with large text, the main one goes under the others rather than wrap. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ActionRow(modifier: Modifier = Modifier, actions: @Composable FlowRowScope.() -> Unit) {
    FlowRow(
        modifier,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
        content = actions,
    )
}

// ---- Parts --------------------------------------------------------------------------------

@Composable
private fun Headline(text: String) {
    AnimatedContent(text, transitionSpec = { fadeThrough() }, label = "headline") { shown ->
        Text(
            shown,
            style = MaterialTheme.typography.headlineLarge,
            modifier = Modifier.padding(top = 8.dp, bottom = 8.dp).semantics { heading() },
        )
    }
}

@Composable
private fun Body(text: AnnotatedString) {
    Text(text, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 16.dp))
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
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(bottom = 16.dp).then(if (live) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier),
    )
}

/**
 * A note in the flow of the words, not a box: a title and its text, with an icon only when the icon
 * says something (the error mark). Only the main button is loud on a screen.
 */
@Composable
private fun Note(title: String?, body: String, icon: ImageVector? = null, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Row(Modifier.fillMaxWidth().padding(bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (icon != null) Icon(icon, null, Modifier.padding(top = 1.dp).size(20.dp), tint = tint)
        Column {
            if (title != null) Text(title, style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(bottom = 2.dp))
            Text(body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun ErrorCard(title: String?, body: String) = Box(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
    Note(title, body, Icons.error, MaterialTheme.colorScheme.error)
}

/** The phone's address, large, with the system clipboard one tap away; a new address rolls in. */
@Composable
private fun AddressBox(label: String?, address: String, indent: Dp) {
    val context = LocalContext.current
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        contentColor = MaterialTheme.colorScheme.onSurface,
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().padding(start = indent, bottom = 16.dp),
    ) {
        Row(Modifier.padding(start = 20.dp, end = 8.dp, top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                if (label != null) Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                AnimatedContent(
                    address,
                    transitionSpec = { fadeThrough() },
                    label = "address",
                ) { Text(it, style = AddressStyle) }
            }
            IconButton(onClick = {
                context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(label, address))
            }) { Icon(Icons.copy, stringResource(R.string.copy_address)) }
        }
    }
}

/** A numbered act; [attention] puts a line under it when the TV says this act is the one left. */
@Composable
private fun Act(
    number: Int,
    text: AnnotatedString? = null,
    attention: String? = null,
    inline: Map<String, InlineTextContent> = emptyMap(),
    lead: (@Composable () -> Unit)? = null,
    after: @Composable () -> Unit = {},
) {
    // The number grows with the text. It sits on the middle of the first line, or of the button.
    val (badge, line) = with(LocalDensity.current) {
        MaterialTheme.typography.labelLarge.lineHeight.toDp() + 8.dp to MaterialTheme.typography.bodyLarge.lineHeight.toDp()
    }
    // One stop for TalkBack: the number and its sentence.
    Row(Modifier.fillMaxWidth().padding(bottom = 12.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Box(
            Modifier.offset(y = ((if (lead != null) 48.dp else line) - badge) / 2).size(badge).background(MaterialTheme.colorScheme.surfaceContainerHighest, CircleShape),
            contentAlignment = Alignment.Center,
        ) { Text(number.toString(), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) }
        Column {
            lead?.invoke()
            if (text != null) Text(text, style = MaterialTheme.typography.bodyLarge, inlineContent = inline)
            AnimatedVisibility(attention != null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                Text(
                    attention.orEmpty(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
            after()
        }
    }
}

/** Why the set-up stopped, said above the steps with the remote (types.ts, remoteStop). */
private fun stopWords(stop: String?): Int = when (stop) {
    "old" -> R.string.auto_old
    "not-taken" -> R.string.auto_not_taken
    else -> R.string.auto_silent
}

/** The smaller press that only types [address], into a dialog the person opened. */
@Composable
private fun TypePress(state: EngineState, address: String) {
    val working = state.remote in setOf("connecting", "allow", "sending")
    Tonal(
        stringResource(R.string.remote_type, address),
        { Engine.act("tv-type-address") },
        enabled = !working && address.isNotEmpty(),
        held = working && state.remoteFor == "type",
    )
}

/**
 * The press that sets Developer mode up on the TV, and under it what the TV did: each line only once
 * the TV reported it. Before the press, and after a refusal, [intro] says what it does. Once the
 * address is typed, the way on for a TV where the dialog did not open stands below.
 */
@Composable
private fun SetUp(state: EngineState, address: String, intro: Int) {
    val remote = state.remote
    val working = remote in setOf("connecting", "allow", "sending")
    Column {
        Tonal(stringResource(R.string.auto_press), { Engine.act("tv-set-up") }, enabled = !working, held = working && state.remoteFor == "set-up")
        // With large text the answer may stand under the edge of the screen: it comes into view, once
        // the words' column has grown to hold it (animateContentSize in StepFrame).
        val view = remember { BringIntoViewRequester() }
        LaunchedEffect(remote, state.remoteSeen) {
            if (remote == null) return@LaunchedEffect
            delay(GROW_MS.toLong())
            view.bringIntoView()
        }
        Column(
            Modifier.padding(top = 8.dp).bringIntoViewRequester(view).semantics { liveRegion = LiveRegionMode.Polite },
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            when (remote) {
                "connecting" -> Answer(null, R.string.remote_connecting)
                "allow" -> Answer(Icons.tv, R.string.remote_allow, strong = true)
                "sending" -> Answer(null, R.string.remote_sending)
                "on", "sent" -> {
                    if (state.remoteSeen > 0) Answer(Icons.check, R.string.auto_on, LocalExtra.current.ok)
                    if (state.remoteSeen == 2) {
                        AutoLine(Icons.check, LocalExtra.current.ok, stringResource(R.string.auto_address, address))
                    } else {
                        Answer(Icons.tv, if (remote == "on") R.string.auto_choose_on else R.string.auto_choose_ok, strong = true)
                        // A TV where the dialog did not open: the person opens it, and the smaller press types.
                        val (noDialog, inline) = keys(stringResource(R.string.auto_no_dialog))
                        OrElse(noDialog, inline)
                        TypePress(state, address)
                    }
                }
                "denied", "failed" -> {
                    Answer(Icons.error, if (remote == "denied") R.string.remote_denied else R.string.remote_failed, MaterialTheme.colorScheme.error)
                    OrElse(html(intro))
                }
                else -> OrElse(html(intro))
            }
        }
    }
}

@Composable
private fun AutoLine(mark: ImageVector, tint: Color, text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Mark(Modifier.size(20.dp)) { Icon(mark, null, tint = tint) }
        Text(text, style = MaterialTheme.typography.bodyLarge)
    }
}

/**
 * The steps with the remote, where the installer cannot see the TV's screen: Apps, the keys, the
 * dialog ([switch]), where the press types the address or the person enters it ([enter]).
 */
@Composable
private fun ByHand(state: EngineState, address: String, switch: Int, enter: AnnotatedString, attention: String? = null) {
    Act(1, html(R.string.dev_step_apps))
    val (keyText, inline) = keys(stringResource(R.string.dev_step_keys))
    Act(2, keyText, inline = inline)
    val (switchText, switchInline) = keys(stringResource(switch))
    Act(
        3,
        switchText,
        inline = switchInline,
        attention = attention,
        after = {
            Spacer(Modifier.height(8.dp))
            TypePress(state, address)
            Spacer(Modifier.height(8.dp))
            OrElse(enter)
            if (address != LOCAL_IP) {
                Spacer(Modifier.height(8.dp))
                AddressBox(null, address, indent = 0.dp)
            }
        },
    )
}

/** What the TV does with a press: a mark, a dot while it is under way, and a sentence. */
@Composable
private fun Answer(mark: ImageVector?, text: Int, tint: Color = MaterialTheme.colorScheme.primary, strong: Boolean = false) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Mark(Modifier.size(20.dp)) {
            if (mark != null) Icon(mark, null, tint = tint) else Box(Modifier.size(10.dp).background(tint, CircleShape))
        }
        Text(html(text), style = MaterialTheme.typography.bodyLarge, fontWeight = if (strong) FontWeight.Medium else null)
    }
}

/** A mark on the middle of the first line of the text beside it, whatever the text size. */
@Composable
private fun Mark(modifier: Modifier, content: @Composable () -> Unit) {
    val line = with(LocalDensity.current) { MaterialTheme.typography.bodyLarge.lineHeight.toDp() }
    Box(Modifier.heightIn(min = line), contentAlignment = Alignment.Center) {
        Box(modifier, contentAlignment = Alignment.Center) { content() }
    }
}

/** The other way to do what the button above it does: with the remote, or by hand. */
@Composable
private fun OrElse(text: AnnotatedString, inline: Map<String, InlineTextContent> = emptyMap()) {
    Text(text, style = MaterialTheme.typography.bodyLarge, inlineContent = inline)
}

/** [held]: pressed and at work, so it keeps its words in full strength while it cannot be pressed. */
@Composable
private fun Tonal(text: String, onClick: () -> Unit, enabled: Boolean = true, held: Boolean = false) {
    val colours = if (held) {
        ButtonDefaults.filledTonalButtonColors(
            disabledContainerColor = MaterialTheme.colorScheme.surfaceContainerHighest,
            disabledContentColor = MaterialTheme.colorScheme.onSurface,
        )
    } else {
        ButtonDefaults.filledTonalButtonColors()
    }
    FilledTonalButton(onClick, enabled = enabled, colors = colours, modifier = Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 24.dp)) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontSize = 15.sp))
    }
}

/** A possible cause and what to do about it: a plain line, not a numbered act. */
@Composable
private fun Cause(text: String) {
    Text(text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp))
}

/** A text button in the flow of the words, its label in line with the text above it. */
@Composable
private fun InlineAction(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    TextButton(onClick, enabled = enabled, modifier = Modifier.offset(x = (-12).dp).heightIn(min = 48.dp)) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontSize = 15.sp))
    }
}

/**
 * "[1][2]..." in a string: each bracket a key cap, as on the remote. Caps that follow each other are
 * one piece of the line, so a row of keys never breaks between two of them.
 */
@Composable
private fun keys(text: String): Pair<AnnotatedString, Map<String, InlineTextContent>> {
    val container = MaterialTheme.colorScheme.surfaceContainerHighest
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
                        ) { Text(key, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) }
                    }
                }
            }
        }
    }
    return string to inline
}

/** [held]: as for [Tonal]. */
@Composable
private fun Primary(
    text: String,
    onClick: () -> Unit,
    enabled: Boolean = true,
    trailing: ImageVector? = null,
    trailingLabel: String? = null,
    held: Boolean = false,
) {
    val colours = if (held) {
        ButtonDefaults.buttonColors(
            disabledContainerColor = MaterialTheme.colorScheme.surfaceContainerHighest,
            disabledContentColor = MaterialTheme.colorScheme.onSurface,
        )
    } else {
        ButtonDefaults.buttonColors()
    }
    Button(onClick, enabled = enabled && !held, colors = colours, modifier = Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 24.dp)) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontSize = 15.sp))
        if (trailing != null) {
            Spacer(Modifier.width(8.dp))
            Icon(trailing, trailingLabel, Modifier.size(18.dp))
        }
    }
}

@Composable
private fun Secondary(text: String, onClick: () -> Unit, enabled: Boolean = true) {
    TextButton(onClick, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp)) {
        Text(text, style = MaterialTheme.typography.labelLarge.copy(fontSize = 15.sp))
    }
}

/** Work going on: the wave, and under it what is happening; [amount] at the end when it is known. */
@Composable
private fun Working(text: String, modifier: Modifier = Modifier, progress: Float? = null, amount: String? = null, spoken: String? = null) {
    // [spoken]: what TalkBack says when the line itself shows less.
    Column(
        modifier.semantics(mergeDescendants = true) {
            // A new busy line is announced; the bytes, four times a second, are not: TalkBack reads the
            // wave's own value (progressBarRangeInfo) when it is focused.
            if (progress == null) liveRegion = LiveRegionMode.Polite
            if (spoken != null) contentDescription = spoken
        },
    ) {
        Wave(progress)
        if (text.isNotEmpty() || amount != null) Row(Modifier.fillMaxWidth().padding(top = 8.dp)) {
            Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            if (amount != null) {
                Text(amount, style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

// ---- 1. Find your TV --------------------------------------------------------------------------

@Composable
private fun FindPage(state: EngineState, memory: Memory) {
    val context = LocalContext.current
    // Android 17 asks before the app may reach the TV: the find step asks when it opens.
    val activity = LocalActivity.current
    val localNetwork = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        LocalNetwork.answered(activity, it)
    }
    LaunchedEffect(Unit) { if (LocalNetwork.missing(context) && !LocalNetwork.refused) localNetwork.launch(LocalNetwork.PERMISSION) }
    LifecycleResumeEffect(Unit) {
        LocalNetwork.recheck(context)
        onPauseOrDispose {}
    }
    val shown = if (LocalNetwork.refused) 4 else findState(state)
    val idle = state.busy == null
    val chosen = memory.chosenIp?.takeIf { ip -> state.tvs.any { it.ip == ip } } ?: state.tvs.firstOrNull()?.ip
    // A problem the four states do not name (a failed scan, a TV gone from the list) shows as is.
    val other = state.problem?.takeIf { it.code !in setOf("NO_TV", "NO_TV_AT_ADDRESS", "NO_HOST_IP") }
    StepFrame(
        actions = {
            AnimatedContent(shown, transitionSpec = { fadeThrough() }, label = "find actions", modifier = Modifier.weight(1f)) { variant ->
                ActionRow(Modifier.fillMaxWidth()) {
                    when (variant) {
                        0 -> {
                            Secondary(stringResource(R.string.find_enter_address), { memory.addressOpen = true })
                            Spacer(Modifier.weight(1f))
                        }
                        1 -> {
                            Spacer(Modifier.weight(1f))
                            Primary(stringResource(R.string.find_search_again), { Engine.act("scan") }, enabled = idle)
                        }
                        2 -> {
                            Spacer(Modifier.weight(1f))
                            Primary(stringResource(R.string.wifi_settings), { context.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) })
                        }
                        4 -> {
                            Spacer(Modifier.weight(1f))
                            if (LocalNetwork.settingsOnly) {
                                Primary(stringResource(R.string.find_local_settings), { LocalNetwork.openSettings(context) })
                            } else {
                                Primary(stringResource(R.string.find_local_allow), { localNetwork.launch(LocalNetwork.PERMISSION) })
                            }
                        }
                        else -> {
                            Secondary(stringResource(R.string.find_search_again), { Engine.act("scan") }, enabled = idle)
                            Spacer(Modifier.weight(1f))
                            if (chosen != null) Primary(stringResource(R.string.find_next), { Engine.act("choose", "ip" to chosen) }, enabled = idle)
                        }
                    }
                }
            }
        },
    ) {
        AnimatedContent(shown, transitionSpec = { fadeThrough() }, label = "find state") { variant ->
            Column {
                when (variant) {
                    0 -> {
                        Headline(stringResource(R.string.find_looking))
                        Body(stringResource(R.string.find_body))
                        if (state.busy?.key == "find_looking") {
                            Working("", Modifier.padding(top = 16.dp), spoken = stringResource(R.string.find_looking))
                        }
                    }
                    1 -> {
                        Headline(stringResource(R.string.find_none_title))
                        Body(stringResource(R.string.find_none_body))
                        if (other != null) ErrorCard(stringResource(R.string.problem_generic_title), say(other.words))
                        InlineAction(stringResource(R.string.address_title), enabled = idle) { memory.addressOpen = true }
                    }
                    2 -> {
                        Headline(stringResource(R.string.find_wifi_title))
                        Body(stringResource(R.string.find_wifi_body))
                    }
                    4 -> {
                        Headline(stringResource(R.string.find_local_title))
                        Body(stringResource(R.string.find_local_body))
                    }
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

@Composable
private fun OneTv(tv: Tv) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp).semantics(mergeDescendants = true) {}) {
            Text(tv.name, style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.tv_model, tv.model), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun TvList(tvs: List<Tv>, chosen: String?, choose: (String) -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        Column(Modifier.selectableGroup()) {
            tvs.forEachIndexed { index, tv ->
                if (index > 0) HorizontalDivider(Modifier.padding(start = 64.dp), color = MaterialTheme.colorScheme.outlineVariant)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .selectable(tv.ip == chosen, role = Role.RadioButton) { choose(tv.ip) }
                        .padding(start = 8.dp, end = 20.dp, top = 8.dp, bottom = 8.dp)
                        .heightIn(min = 48.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    RadioButton(tv.ip == chosen, onClick = null, Modifier.size(48.dp))
                    Column(Modifier.weight(1f)) {
                        Text(tv.name, style = MaterialTheme.typography.titleMedium)
                        Text(stringResource(R.string.tv_model, tv.model), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
private fun AddressDialog(state: EngineState, memory: Memory) {
    var text by rememberSaveable { mutableStateOf("") }
    val asking = state.busy != null && state.step == "find"
    val wrong = state.problem?.takeIf { it.code == "NO_TV_AT_ADDRESS" }
    LaunchedEffect(state.step) { if (state.step != "find") memory.addressOpen = false }
    AlertDialog(
        onDismissRequest = { memory.addressOpen = false },
        title = { Text(stringResource(R.string.address_title)) },
        text = {
            OutlinedTextField(
                text,
                { text = it },
                label = { Text(stringResource(R.string.address_label)) },
                singleLine = true,
                isError = wrong != null,
                supportingText = { Text(if (wrong != null) say(wrong.words) else stringResource(R.string.address_where)) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                enabled = !asking,
            )
        },
        confirmButton = {
            TextButton({ Engine.act("address", "ip" to text) }, enabled = text.isNotBlank() && !asking) {
                if (asking) Wave(null, Modifier.width(48.dp)) else Text(stringResource(R.string.address_go))
            }
        },
        dismissButton = { TextButton({ memory.addressOpen = false }) { Text(stringResource(R.string.cancel)) } },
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
            Secondary(stringResource(R.string.there_broken), { Engine.act("set-up-again") })
            Spacer(Modifier.weight(1f))
            if (open) {
                Primary(stringResource(R.string.done), leave)
            } else {
                Primary(stringResource(R.string.there_open), { Engine.act("open-store") }, held = state.opening == "opening")
            }
        },
    ) {
        AnimatedContent(open && old, transitionSpec = { fadeThrough() }, label = "there state") { update ->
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
                    Body(stringResource(if (old) R.string.there_body else R.string.there_current, state.store?.version.orEmpty()))
                    Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
                        when (state.opening) {
                            "opening" -> Answer(null, R.string.there_opening)
                            "failed" -> Answer(Icons.error, R.string.there_failed, MaterialTheme.colorScheme.error)
                            "open" -> Answer(Icons.check, R.string.there_opened, LocalExtra.current.ok)
                        }
                    }
                }
            }
        }
    }
}

/** A new certificate deletes what the TizenShelf on the TV has: said before the sign-in, the way back first. */
@Composable
private fun WarningPage(onAck: () -> Unit) {
    StepFrame(
        actions = {
            // Read and chosen here: the sign-in opens at once, without "Your TV trusts this phone".
            Secondary(stringResource(R.string.warn_go), {
                onAck()
                Engine.act("set-up-again")
            })
            Spacer(Modifier.weight(1f))
            Primary(stringResource(R.string.nav_back), { Engine.act("back") })
        },
    ) {
        Headline(stringResource(R.string.warn_title))
        Body(stringResource(R.string.warn_body))
        for (lost in listOf(R.string.warn_settings, R.string.warn_apps)) {
            Seen(Icons.error, MaterialTheme.colorScheme.primary, stringResource(lost), strong = true)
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
    StepFrame(
        actions = {
            AnimatedContent(problem, transitionSpec = { fadeThrough() }, label = "dev actions", modifier = Modifier.weight(1f)) { isProblem ->
                ActionRow(Modifier.fillMaxWidth()) {
                    if (isProblem) {
                        if (code == "NO_HOST_IP") {
                            Secondary(stringResource(R.string.wifi_settings), { context.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) })
                        } else {
                            Secondary(stringResource(R.string.get_help), { open(helpFor(Page.DEVELOPER)) })
                        }
                        Spacer(Modifier.weight(1f))
                        Primary(stringResource(R.string.try_again), { Engine.act("check") }, enabled = !checking)
                    } else if (state.paused && !checking) {
                        // Back from a TV that answered: nothing is checked until the person asks.
                        Spacer(Modifier.weight(1f))
                        Primary(stringResource(R.string.dev_check_now), { Engine.act("check") })
                    } else {
                        WaitLine(state.busy, memory.late)
                    }
                }
            }
        },
    ) {
        AnimatedContent(
            if (problem) code else null,
            transitionSpec = { fadeThrough() },
            label = "dev state",
        ) { shownCode ->
            Column {
                when (shownCode) {
                    null -> {
                        Headline(stringResource(R.string.dev_title))
                        // Once the TV reported the saved address, the tick above says it.
                        val restartAttention = when {
                            state.remoteSeen == 2 -> null
                            code == "TV_NOT_RESTARTED" || code == "TV_CLOSES" -> stringResource(R.string.dev_hint_restart)
                            code == "TV_SILENT" -> stringResource(R.string.dev_hint_silent)
                            else -> null
                        }
                        if (state.remoteStop != null) {
                            Body(stringResource(stopWords(state.remoteStop)))
                            Spacer(Modifier.height(8.dp))
                            ByHand(state, hostIp, R.string.dev_step_switch, AnnotatedString(stringResource(R.string.dev_or_enter)))
                            Act(4, AnnotatedString(stringResource(R.string.dev_step_restart)), attention = restartAttention)
                        } else {
                            Act(1, lead = { SetUp(state, hostIp, R.string.auto_intro) })
                            Act(2, AnnotatedString(stringResource(R.string.dev_step_restart)), attention = restartAttention)
                        }
                        AnimatedVisibility(memory.stillWaiting, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                            Mini(stringResource(R.string.dev_still_waiting), live = true)
                        }
                    }
                    "HOST_IP_OTHER", "HOST_IP_LOCAL" -> {
                        Headline(stringResource(R.string.problem_address_title))
                        // Name the TV's wrong number only when the engine read it.
                        val tvHas = tvAddress(state)
                        Body(if (tvHas != null) stringResource(R.string.problem_address_has, tvHas) else stringResource(R.string.problem_address_unknown))
                        // The same press as the step: it types the right address over the wrong one.
                        Spacer(Modifier.height(8.dp))
                        if (state.remoteStop != null) {
                            ByHand(state, hostIp, R.string.lock_step_address, AnnotatedString(stringResource(R.string.dev_or_enter)))
                        } else {
                            Act(1, lead = { SetUp(state, hostIp, R.string.auto_intro) })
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

/**
 * The wait for the TV, which checks by itself: only its line at first; once it has run a while,
 * the line asks the likeliest question and a quiet Check again appears.
 */
@Composable
private fun FlowRowScope.WaitLine(busy: Words?, late: Boolean) {
    Working(
        // At work, the engine says on what: the check, or TizenShelf asked for its certificate.
        if (busy != null) say(busy) else stringResource(if (late) R.string.dev_late else R.string.dev_waiting),
        // Room for the question beside Check again, or Check again goes under it.
        Modifier.weight(1f).widthIn(min = 200.dp),
    )
    AnimatedVisibility(late, enter = fadeIn(), exit = fadeOut()) {
        Secondary(stringResource(R.string.check_again), { Engine.act("check") }, enabled = busy == null)
    }
}

// ---- Ready: the TV answered -----------------------------------------------------------------------

@Composable
private fun ReadyPage(state: EngineState, onAck: () -> Unit) {
    val installNext = state.step == "install"
    StepFrame(
        actions = {
            if (installNext) Secondary(stringResource(R.string.new_certificate), { Engine.act("new-certificate") })
            Spacer(Modifier.weight(1f))
            Primary(stringResource(R.string.continue_), onAck)
        },
    ) {
        Headline(stringResource(R.string.ready_title))
        Body(stringResource(R.string.ready_body))
        if (installNext) {
            val until = state.identityValidUntil?.take(10)
            Body(if (until != null) stringResource(R.string.ready_cert_until, until) else stringResource(R.string.ready_cert))
        }
    }
}

// ---- 3. Samsung sign-in ---------------------------------------------------------------------------

@Composable
private fun SignInPage(state: EngineState, memory: Memory, open: (String) -> Unit) {
    val asking = state.busy != null
    val code = state.problem?.code
    val noAnswer = memory.noAnswer && !asking && code == null
    val signIn = {
        memory.tabOpen = true
        memory.noAnswer = false
        state.signInUrl?.let(open)
    }
    StepFrame(
        actions = {
            AnimatedContent(asking, transitionSpec = { fadeThrough() }, label = "sign-in actions", modifier = Modifier.weight(1f)) { busy ->
                ActionRow(Modifier.fillMaxWidth()) {
                    if (busy) {
                        Spacer(Modifier.height(48.dp))
                    } else if (noAnswer) {
                        Secondary(stringResource(R.string.sign_in_again), { signIn() }, enabled = state.signInUrl != null)
                        Spacer(Modifier.weight(1f))
                        Primary(stringResource(R.string.sign_in_paste), { memory.pasteOpen = true })
                    } else {
                        Secondary(stringResource(R.string.sign_in_paste_instead), { memory.pasteOpen = true })
                        Spacer(Modifier.weight(1f))
                        Primary(
                            stringResource(if (code != null && code != "CALLBACK_PORT_BUSY" && code != "BAD_ANSWER") R.string.try_again else R.string.sign_in_go),
                            { signIn() },
                            enabled = state.signInUrl != null,
                            trailing = Icons.external,
                            trailingLabel = stringResource(R.string.sign_in_opens),
                        )
                    }
                }
            }
        },
    ) {
        Headline(stringResource(R.string.sign_in_title))
        AnimatedVisibility(asking, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Working(say(state.busy), Modifier.padding(top = 4.dp, bottom = 16.dp))
        }
        when {
            noAnswer -> Note(stringResource(R.string.sign_in_no_answer_title), stringResource(R.string.sign_in_no_answer_body))
            code == null -> Body(stringResource(R.string.sign_in_body))
            code == "CALLBACK_PORT_BUSY" -> Note(stringResource(R.string.sign_in_port_title), stringResource(R.string.sign_in_port_body))
            code == "BAD_ANSWER" -> ErrorCard(stringResource(R.string.paste_title), say(state.problem?.words))
            code == "RENEWAL_REFUSED" -> ErrorCard(stringResource(R.string.renew_refused_title), stringResource(R.string.renew_refused_body))
            // What Samsung did, without its status codes; the line under it says what is kept.
            else -> ErrorCard(stringResource(R.string.sign_in_refused_title), stringResource(R.string.sign_in_refused_body))
        }
        for (notice in state.notices) Mini(say(notice))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PasteSheet(state: EngineState, memory: Memory) {
    val context = LocalContext.current
    var text by rememberSaveable { mutableStateOf("") }
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val close: () -> Unit = { scope.launch { sheet.hide() }.invokeOnCompletion { memory.pasteOpen = false } }
    val asking = state.busy != null
    LaunchedEffect(state.step) { if (state.step != "sign-in") memory.pasteOpen = false }
    val send: (String) -> Unit = { answer -> if (answer.isNotBlank()) Engine.act("answer", "text" to answer.trim()) }
    ModalBottomSheet(onDismissRequest = { memory.pasteOpen = false }, sheetState = sheet) {
        Column(Modifier.padding(horizontal = 24.dp).padding(bottom = 24.dp).imePadding()) {
            Text(stringResource(R.string.paste_title), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(bottom = 8.dp).semantics { heading() })
            Text(stringResource(R.string.paste_body), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 16.dp))
            val wrong = state.problem?.takeIf { it.code == "BAD_ANSWER" }
            val portBusy = state.problem?.takeIf { it.code == "CALLBACK_PORT_BUSY" }
            if (portBusy != null) Note(stringResource(R.string.sign_in_port_title), stringResource(R.string.sign_in_port_body))
            OutlinedTextField(
                text,
                { text = it },
                label = { Text(stringResource(R.string.paste_field)) },
                isError = wrong != null,
                supportingText = wrong?.let { { Text(say(it.words)) } },
                minLines = 3,
                maxLines = 5,
                enabled = !asking,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilledTonalButton(
                    {
                        val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                        val pasted = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
                        text = pasted
                        send(pasted)
                    },
                    enabled = !asking,
                    modifier = Modifier.heightIn(min = 48.dp),
                ) {
                    Icon(Icons.paste, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.paste_from_clipboard))
                }
                Spacer(Modifier.weight(1f))
                if (asking) Wave(null, Modifier.width(96.dp))
                else Primary(stringResource(R.string.paste_send), { send(text) }, enabled = text.isNotBlank())
            }
        }
    }
    LaunchedEffect(state.step, state.busy) { if (state.step != "sign-in") close() }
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
            if (!failed && stoppable(state)) {
                Spacer(Modifier.weight(1f))
                Secondary(stringResource(R.string.install_stop), { Engine.act("cancel") })
            }
            if (failed) {
                Secondary(stringResource(R.string.get_help), { open(helpFor(Page.INSTALL)) })
                Spacer(Modifier.weight(1f))
                when (code) {
                    "INSTALL_REFUSED_CERT", "HANDOFF_CONTESTED" -> Primary(stringResource(R.string.new_certificate), { Engine.act("new-certificate") })
                    // The one yes: the engine removes the old copy and goes on with the install.
                    "INSTALL_REFUSED_AUTHOR" -> Primary(stringResource(R.string.replace_action), { Engine.act("replace") })
                    "REMOVE_FAILED" -> Primary(stringResource(R.string.try_again), { Engine.act("replace") })
                    "INSTALL_CANCELLED" -> Primary(stringResource(R.string.install_again), { Engine.act("install") })
                    else -> Primary(stringResource(R.string.try_again), { if (state.step == "handoff") Engine.act("handoff") else Engine.act("install") })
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
                        "INSTALL_REFUSED_PLATFORM" -> R.string.fail_platform_title to R.string.fail_platform_body
                        "HANDOFF_CONTESTED" -> R.string.fail_contested_title to R.string.fail_contested_body
                        "REMOVE_FAILED" -> R.string.fail_remove_title to R.string.fail_remove_body
                        "INSTALL_CANCELLED" -> R.string.fail_cancelled_title to R.string.fail_cancelled_body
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
                        Body(stringResource(R.string.fail_other_cert_body))
                        Note(stringResource(R.string.replace_lost_title), stringResource(R.string.replace_lost_body))
                    } else {
                        ErrorCard(null, if (body != null) stringResource(body) else say(state.problem?.words))
                    }
                } else {
                    // A renewal signs, sends and installs nothing: only the certificate goes to the TV.
                    Headline(stringResource(if (state.renewal) R.string.renew_title else R.string.install_title))
                    // Only the sending has a number; signing and installing are shown as going on, never as a
                    // share. The rows below name the phase, so the line under the wave says only what they
                    // do not: the bytes, or the work before them.
                    Working(
                        if (phase < 0 || state.renewal) say(state.busy) else "",
                        Modifier.padding(top = 4.dp, bottom = 18.dp),
                        spoken = state.busy?.let { say(it) },
                        progress = progress?.let { it.sent.toFloat() / it.total },
                        amount = progress?.let { stringResource(R.string.install_sent, Formatter.formatShortFileSize(context, it.sent), Formatter.formatShortFileSize(context, it.total)) },
                    )
                    if (!state.renewal) {
                        Phase(0, phase, stringResource(if (phase > 0) R.string.install_phase_signed else R.string.install_phase_signing))
                        Phase(1, phase, stringResource(if (phase > 1) R.string.install_phase_sent else R.string.install_phase_send))
                        Phase(2, phase, stringResource(R.string.install_phase_install))
                    }
                    Spacer(Modifier.height(14.dp))
                    Mini(stringResource(R.string.install_leave))
                }
            }
        }
    }
}

@Composable
private fun Phase(index: Int, current: Int, text: String) {
    val done = index < current
    val now = index == current
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) {
            AnimatedContent(if (done) 0 else if (now) 1 else 2, transitionSpec = { fadeThrough() }, label = "phase") { kind ->
                when (kind) {
                    0 -> Icon(Icons.check, null, tint = LocalExtra.current.ok, modifier = Modifier.size(22.dp))
                    // Now: a still dot. The wave above is the only thing that moves.
                    1 -> Box(Modifier.size(10.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                    else -> {
                        val ring = MaterialTheme.colorScheme.outline
                        Box(Modifier.size(16.dp).drawWithContent {
                            drawCircle(
                                ring, size.minDimension / 2 - 1.dp.toPx(),
                                style = androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.3.dp.toPx()))),
                            )
                        })
                    }
                }
            }
        }
        Text(
            text,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = if (now) FontWeight.Medium else FontWeight.Normal,
            color = if (done || now) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
        )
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
                Spacer(Modifier.weight(1f))
                Primary(stringResource(R.string.done), leave)
            } else {
                Secondary(stringResource(R.string.done), leave)
                Spacer(Modifier.weight(1f))
                Primary(stringResource(R.string.unproven_back), { Engine.act("back") })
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
        if (!state.updated) Body(html(if (!seen) R.string.unproven_body else if (renewed) R.string.renewed_body else R.string.done_body))
        val version = state.store?.version
        Seen(Icons.check, LocalExtra.current.ok, if (version != null) stringResource(R.string.updated_version, version) else stringResource(R.string.done_on_tv))
        if (seen) {
            Seen(Icons.check, LocalExtra.current.ok, stringResource(R.string.done_restarted))
        } else if (!over) {
            Seen(Icons.error, MaterialTheme.colorScheme.primary, stringResource(R.string.unproven_row), strong = true)
            Spacer(Modifier.height(16.dp))
            Body(html(R.string.unproven_check))
        }
    }
}

/** One line of what the installer saw. */
@Composable
private fun Seen(mark: ImageVector, tint: Color, text: String, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Mark(Modifier.size(22.dp)) { Icon(mark, null, tint = tint) }
        Text(text, style = MaterialTheme.typography.bodyLarge, fontWeight = if (strong) FontWeight.Medium else null)
    }
}

// ---- 6. Developer Mode back to the TV ---------------------------------------------------------

/**
 * The last step has three moments, each with its own words: the address, the restart, and the TV on
 * its way back. Where the engine cannot see the restart, the person may say that there was one.
 */
@Composable
private fun LockPage(state: EngineState) {
    val code = state.problem?.code
    val moment = code.takeIf { it == "LOCK_NOT_RESTARTED" || it == "LOCK_RESTARTING" }
    val missed = when (state.lockLate) {
        "restart" -> R.string.restart_missed
        "unseen" -> R.string.lock_still_waiting
        else -> null
    }
    StepFrame(
        actions = {
            if (missed != null) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        stringResource(missed),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                    Tonal(stringResource(R.string.lock_restarted), { Engine.act("locked") })
                }
            } else {
                Working(
                    stringResource(
                        when (moment) {
                            "LOCK_NOT_RESTARTED" -> R.string.restart_waiting
                            "LOCK_RESTARTING" -> R.string.restarting_waiting
                            // Off the network the steps above wait for nothing: the foot says so.
                            else -> if (code == "NO_HOST_IP") R.string.wifi_body else R.string.lock_waiting
                        },
                    ),
                    Modifier.weight(1f),
                )
            }
        },
    ) {
        AnimatedContent(moment, transitionSpec = { fadeThrough() }, label = "lock state") { shown ->
            Column {
                when (shown) {
                    "LOCK_NOT_RESTARTED" -> {
                        Headline(stringResource(R.string.restart_title))
                        Body(stringResource(R.string.restart_body))
                        Act(1, html(R.string.restart_hold))
                        Act(2, AnnotatedString(stringResource(R.string.restart_release)))
                    }
                    "LOCK_RESTARTING" -> {
                        Headline(stringResource(R.string.restarting_title))
                        Body(stringResource(R.string.restarting_body))
                    }
                    else -> LockAddress(state, code)
                }
            }
        }
    }
}

@Composable
private fun LockAddress(state: EngineState, code: String?) {
    Headline(stringResource(R.string.lock_title))
    Body(stringResource(R.string.lock_body))
    val hint = when (code) {
        "LOCK_OFF" -> stringResource(R.string.lock_hint_off)
        "LOCK_SILENT" -> stringResource(R.string.dev_hint_silent)
        // Still this phone's address is what waiting looks like, until it has been a while: then
        // the TV still having it is worth saying.
        "LOCK_NOT_SET" -> tvAddress(state)?.takeIf { it != state.hostIp || state.lockLate == "not-set" }
            ?.let { stringResource(R.string.lock_hint_not_set, it) }
        else -> null
    }
    Spacer(Modifier.height(8.dp))
    if (state.remoteStop != null) {
        Body(stringResource(stopWords(state.remoteStop)))
        Spacer(Modifier.height(8.dp))
        ByHand(state, LOCAL_IP, R.string.lock_step_address, html(R.string.lock_or_enter), hint)
    } else {
        SetUp(state, LOCAL_IP, R.string.auto_lock_intro)
        if (hint != null) {
            Text(hint, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 8.dp))
        }
    }
}
