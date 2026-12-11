// SPDX-License-Identifier: GPL-3.0-only
// The installer's screens: one per step, drawn from the engine's state, with Material's shared-axis
// motion between steps and predictive back between them.
package io.github.tizenshelf.tizenshelf.installer

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.text.format.Formatter
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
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
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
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
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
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
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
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
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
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
    Page.DEVELOPER, Page.READY -> "#turn-on-developer-mode"
    Page.SIGN_IN -> "#sign-in-to-samsung"
    Page.INSTALL -> "#installing-tizenshelf"
    Page.LOCK, Page.DONE -> "#point-developer-mode-back-at-the-tv"
}
/** The Host PC IP the store needs: the TV itself. */
private const val LOCAL_IP = "127.0.0.1"

/** The wait checks by itself: a button to check appears only once it has run this long. */
private const val LATE_MS = 30 * 1000L

/** After this long on Developer Mode without an answer, the screen says what usually went wrong. */
private const val STILL_WAITING_MS = 3 * 60 * 1000L

/** What the last step adds once the TV has given the same answer for STILL_WAITING_MS. */
enum class LockLate { UNSEEN, NOT_SET }

/**
 * Silent: the phone cannot see the outcome, so the person may say it is done. Still the old address:
 * the TV says the steps are not done, and the step says that instead. Other answers have their hint.
 */
fun lockLate(code: String?): LockLate? = when (code) {
    "LOCK_SILENT" -> LockLate.UNSEEN
    "LOCK_NOT_SET" -> LockLate.NOT_SET
    else -> null
}

/** Back from the sign-in tab, Samsung's answer brings the app forward within this; after it, it is not coming. */
private const val RETURN_WAIT_MS = 3000L

/** The screens, in order; the engine's steps map onto them (pageFor). */
enum class Page { FIND, DEVELOPER, READY, SIGN_IN, INSTALL, LOCK, DONE }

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
    /** "Search again" was pressed on "No TV found": that screen stays until a TV answers. */
    var searchAgain by mutableStateOf(false)
}

fun pageFor(state: EngineState, acked: Boolean): Page = when (state.step) {
    "find" -> Page.FIND
    "developer-mode" -> Page.DEVELOPER
    "sign-in" -> if (acked) Page.SIGN_IN else Page.READY
    "install" -> if (acked || state.busy != null || state.problem != null) Page.INSTALL else Page.READY
    "handoff" -> Page.INSTALL
    "lock" -> Page.LOCK
    else -> Page.DONE
}

/** Nothing found: neither the scan nor a typed address gave a TV, and a search again has not yet. */
private fun noTv(state: EngineState, memory: Memory): Boolean =
    state.tvs.isEmpty() && (state.problem?.code == "NO_TV" || state.problem?.code == "NO_TV_AT_ADDRESS" || memory.searchAgain)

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
    val state = Engine.state.collectAsState().value ?: return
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
        if (state.step == "find" && state.tvs.isEmpty() && state.busy == null && state.problem == null) Engine.act("scan")
    }
    LaunchedEffect(page, state.busy, state.problem, state.progress) {
        if (page == Page.INSTALL && state.step == "install" && state.busy == null && state.problem == null && state.progress == null) {
            Engine.act("install")
        }
    }
    var lastPage by remember { mutableStateOf(page) }
    LaunchedEffect(page) {
        if (page != lastPage && (page == Page.READY || page == Page.DONE)) view.buzz(confirm = true)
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
    val waiting = remoteInHand && !state.paused
    DisposableEffect(remoteInHand) {
        view.keepScreenOn = remoteInHand
        onDispose { view.keepScreenOn = false }
    }
    // On the last step the wait counts only while the TV gives the same answer: a new one starts it over.
    LaunchedEffect(waiting, if (page == Page.LOCK) state.problem?.code else null) {
        if (page == Page.LOCK) {
            memory.stillWaiting = false
            memory.late = false
        }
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
        Page.DEVELOPER, Page.READY -> { { Engine.act("back") } }
        Page.SIGN_IN -> { { acked = false } }
        Page.INSTALL -> if (!state.writing && previousStep(state.step) != null) { { Engine.act("back") } } else null
        else -> null
    }
    val backPage = if (back == null) null else when (page) {
        Page.DEVELOPER -> Page.FIND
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
                now.busy == "Removing the old TizenShelf from the TV" -> blockedRemove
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

    val axis = with(LocalDensity.current) { 30.dp.roundToPx() }
    val frame: @Composable (Page, Boolean) -> Unit = { shownPage, animated ->
        Stack(shownPage, state, memory, open, leave, back, onAck = { acked = true }, animated = animated && !committed, axis = axis)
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

/** Material's shared axis X: 30 dp of travel, the old step fades out quickly, the new one in after. */
private fun sharedAxis(forward: Boolean, axis: Int): ContentTransform {
    val sign = if (forward) 1 else -1
    return (
        slideInHorizontally(tween(300, easing = Emphasized)) { sign * axis } +
            fadeIn(tween(210, delayMillis = 90, easing = LinearOutSlowInEasing))
        ) togetherWith (
        slideOutHorizontally(tween(300, easing = Emphasized)) { -sign * axis } +
            fadeOut(tween(90, easing = FastOutLinearInEasing))
        )
}

/**
 * A change of state on one screen: the old words fade out quickly, the new ones in after. Nothing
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
private fun stoppable(state: EngineState): Boolean = state.step == "install" && state.busy in setOf(
    "Looking at what the TV has installed",
    "Signing TizenShelf for your TV",
    "Sending TizenShelf to the TV",
)

private fun installPhase(state: EngineState): Int = when {
    state.step == "handoff" || state.busy == "Installing on the TV" -> 2
    state.progress != null || state.busy == "Sending TizenShelf to the TV" -> 1
    state.busy == null || state.busy == "Signing TizenShelf for your TV" -> 0
    else -> -1
}

@Composable
private fun artFor(page: Page, state: EngineState, memory: Memory): ArtSpec {
    val code = state.problem?.code
    val hostIp = state.hostIp ?: memory.firstHostIp ?: ""
    return when (page) {
        Page.FIND -> {
            val none = noTv(state, memory) || code == "NO_HOST_IP"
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
                    code == "TV_NO_ANSWER" -> Art.SET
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
        Page.READY -> ArtSpec(Art.TRUSTED, "", stringResource(R.string.art_trusted))
        Page.SIGN_IN -> ArtSpec(Art.SIGN_IN, "", stringResource(R.string.art_sign_in))
        // Stopped before the TV had anything: the TV as it was, still trusting this phone.
        Page.INSTALL -> if (code == "INSTALL_CANCELLED") ArtSpec(Art.TRUSTED, "", stringResource(R.string.art_trusted)) else ArtSpec(
            if (code != null && !state.writing) Art.INSTALL_FAILED else Art.INSTALLING, "", stringResource(R.string.art_installing_desc),
        )
        Page.LOCK -> {
            // The same drawing as the first Developer Mode step, now with the TV's own address.
            val restart = code == "LOCK_NOT_RESTARTED" || code == "LOCK_SILENT"
            ArtSpec(
                if (restart) Art.RESTART else Art.SET,
                LOCAL_IP,
                stringResource(if (restart) R.string.art_lock_restart else R.string.art_lock),
            )
        }
        Page.DONE -> ArtSpec(Art.DONE, "", stringResource(R.string.art_done))
    }
}

/** The Host PC IP the TV has instead of this phone's, when the engine could read it. */
private fun tvAddress(state: EngineState): String? = when (state.problem?.code) {
    "HOST_IP_LOCAL" -> "127.0.0.1"
    "LOCK_NOT_SET" -> Regex("still ([0-9.]+)\\.").find(state.problem?.message.orEmpty())?.groupValues?.get(1)
    else -> Regex("another address: ([0-9.]+)\\.").find(state.problem?.message.orEmpty())?.groupValues?.get(1)
}

/** The step's place in the flow, for the app bar; Done has none. */
private fun stepNumber(page: Page): Int? = when (page) {
    Page.FIND -> 1
    Page.DEVELOPER, Page.READY -> 2
    Page.SIGN_IN -> 3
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
    Page.DEVELOPER, Page.READY, Page.SIGN_IN -> TopBar(Icons.back, R.string.nav_back, { back?.invoke() }, help = true)
    Page.INSTALL -> if (state.problem != null && !state.writing && back != null) TopBar(Icons.back, R.string.nav_back, back, help = true) else TopBar(null, 0, {}, help = false)
    Page.LOCK -> TopBar(Icons.close, R.string.nav_close, leave, help = true)
    Page.DONE -> TopBar(null, 0, {}, help = false)
}

/**
 * A whole step: app bar, the TV drawing and the step's words with its actions under the thumb. The
 * app bar and the drawing stay put from step to step (the drawing crossfades what the TV shows);
 * only the words move, along Material's shared axis. On a wide window the drawing goes left.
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
    axis: Int,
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
        val words = @Composable { shown: Page ->
            CompositionLocalProvider(LocalOverflow provides { if (shown == page && !wide) tight = true }) {
                PageBody(shown, state, memory, open, leave, onAck)
            }
        }
        val body = @Composable {
            if (animated) {
                AnimatedContent(
                    targetState = page,
                    transitionSpec = { sharedAxis(targetState.ordinal > initialState.ordinal, axis) using SizeTransform(clip = false) },
                    label = "steps",
                ) { words(it) }
            } else {
                words(page)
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
                    androidx.compose.animation.AnimatedVisibility(top.help, enter = fadeIn(), exit = fadeOut()) {
                        IconButton(onClick = { open(helpFor(page)) }) { Icon(Icons.help, stringResource(R.string.nav_help)) }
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
            Page.DEVELOPER -> DeveloperPage(state, memory, open)
            Page.READY -> ReadyPage(state, onAck)
            Page.SIGN_IN -> SignInPage(state, memory, open)
            Page.INSTALL -> InstallPage(state, open)
            Page.LOCK -> LockPage(state, memory, open)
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
            Column(Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(horizontal = 24.dp).animateContentSize(tween(300, easing = Emphasized)), content = content)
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
private fun html(id: Int): AnnotatedString = AnnotatedString.fromHtml(stringResource(id))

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
private fun AddressBox(label: String, address: String, indent: Dp) {
    val context = LocalContext.current
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        contentColor = MaterialTheme.colorScheme.onSurface,
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth().padding(start = indent, bottom = 16.dp),
    ) {
        Row(Modifier.padding(start = 20.dp, end = 8.dp, top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                AnimatedContent(
                    address,
                    transitionSpec = { (slideInVertically { it } + fadeIn()) togetherWith (slideOutVertically { -it } + fadeOut()) },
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
private fun Act(number: Int, text: AnnotatedString, attention: String? = null, inline: Map<String, InlineTextContent> = emptyMap()) {
    // One stop for TalkBack: the number and its sentence.
    Row(Modifier.fillMaxWidth().padding(bottom = 12.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Box(
            Modifier.offset(y = (-2).dp).size(28.dp).background(MaterialTheme.colorScheme.surfaceContainerHighest, CircleShape),
            contentAlignment = Alignment.Center,
        ) { Text(number.toString(), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) }
        Column {
            Text(text, style = MaterialTheme.typography.bodyLarge, inlineContent = inline)
            AnimatedVisibility(attention != null, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                Text(
                    attention.orEmpty(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
        }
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
    val container = MaterialTheme.colorScheme.surfaceContainerHighest
    val inline = runs.distinct().associate { caps ->
        val widths = caps.map { 0.6f + 0.62f * it.length }
        "keys:" + caps.joinToString(",") to InlineTextContent(Placeholder(widths.sum().em, 1.45.em, PlaceholderVerticalAlign.TextCenter)) {
            // The sentence already says the keys (the inline content's alternate text): the caps are drawn only.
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
    return string to inline
}

@Composable
private fun Primary(text: String, onClick: () -> Unit, enabled: Boolean = true, trailing: ImageVector? = null, trailingLabel: String? = null) {
    Button(onClick, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp), contentPadding = PaddingValues(horizontal = 24.dp)) {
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
    val searching = state.step == "find" && state.busy != null && !memory.addressOpen
    val code = state.problem?.code
    // Held from the press until the search ends, and at least 600 ms, so a search that ends at once
    // still shows that the press was taken, and the screen does not flash the searching one.
    val busy by rememberUpdatedState(state.busy != null)
    LaunchedEffect(memory.searchAgain) {
        if (memory.searchAgain) {
            delay(600)
            snapshotFlow { busy }.first { !it }
            memory.searchAgain = false
        }
    }
    val none = noTv(state, memory)
    val noWifi = code == "NO_HOST_IP"
    val chosen = memory.chosenIp?.takeIf { ip -> state.tvs.any { it.ip == ip } } ?: state.tvs.firstOrNull()?.ip
    StepFrame(
        actions = {
            // With no TV found, the address is the last line of the causes, not an action here.
            if (!none) Secondary(stringResource(R.string.find_enter_address), { memory.addressOpen = true }, enabled = state.busy == null)
            Spacer(Modifier.weight(1f))
            AnimatedContent(none || noWifi, transitionSpec = { fadeThrough() }, label = "find action") { retry ->
                if (retry && noWifi) {
                    Primary(stringResource(R.string.wifi_settings), { context.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) })
                } else if (retry) {
                    Primary(
                        stringResource(R.string.find_search_again),
                        {
                            memory.searchAgain = true
                            Engine.act("scan")
                        },
                        enabled = state.busy == null && !memory.searchAgain,
                    )
                } else if (chosen != null) {
                    // Next only once there is a TV to go on with.
                    Primary(stringResource(R.string.find_next), { Engine.act("choose", "ip" to chosen) }, enabled = state.busy == null)
                }
            }
        },
    ) {
        AnimatedContent(
            when {
                noWifi -> 2
                none -> 1
                else -> 0
            },
            transitionSpec = { fadeThrough() },
            label = "find state",
        ) { variant ->
            Column {
                when (variant) {
                    2 -> {
                        Headline(stringResource(R.string.wifi_title))
                        Body(stringResource(R.string.wifi_body))
                    }
                    1 -> {
                        Headline(stringResource(R.string.find_none_title))
                        // Causes, not acts: plain lines, likeliest first, each with what to do. What is known
                        // without the network's name is the start every address on it shares.
                        val prefix = state.hostIp?.substringBeforeLast('.', "")?.takeIf { it.isNotEmpty() }
                        Cause(if (prefix != null) stringResource(R.string.find_none_wifi_at, "$prefix.") else stringResource(R.string.find_none_wifi))
                        Cause(stringResource(R.string.find_none_standby))
                        Cause(stringResource(R.string.find_none_vpn))
                        Cause(stringResource(R.string.find_none_router))
                        InlineAction(stringResource(R.string.address_title), enabled = state.busy == null && !memory.searchAgain) { memory.addressOpen = true }
                    }
                    else -> {
                        // One TV is the answer; choosing only when there is a choice.
                        Headline(
                            stringResource(
                                when (state.tvs.size) {
                                    0 -> R.string.find_title
                                    1 -> R.string.find_one_title
                                    else -> R.string.find_many_title
                                },
                            ),
                        )
                        when (state.tvs.size) {
                            0 -> Body(stringResource(R.string.find_body))
                            1 -> OneTv(state.tvs.first())
                            else -> TvList(state.tvs, chosen) { memory.chosenIp = it }
                        }
                        // The search says it runs, under what it has found so far.
                        AnimatedVisibility(searching, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                            Working(stringResource(R.string.find_looking), Modifier.padding(top = 4.dp, bottom = 16.dp))
                        }
                        val other = state.problem?.takeIf { it.code != "NO_TV" && it.code != "NO_TV_AT_ADDRESS" }
                        if (other != null) ErrorCard(stringResource(R.string.problem_generic_title), other.message)
                        if (state.tvs.isNotEmpty() && !searching) {
                            InlineAction(stringResource(R.string.find_search_again), enabled = state.busy == null) { Engine.act("scan") }
                        }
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
                supportingText = { Text(wrong?.message ?: stringResource(R.string.address_where)) },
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
                        WaitLine(checking, memory.late)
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
                        Act(1, html(R.string.dev_step_apps))
                        val (keyText, inline) = keys(stringResource(R.string.dev_step_keys))
                        Act(2, keyText, inline = inline)
                        Act(
                            3,
                            html(R.string.dev_step_switch),
                            // Developer mode still off is what waiting looks like: no line for it.
                            attention = if (memory.firstHostIp != null && state.hostIp != null && state.hostIp != memory.firstHostIp) {
                                stringResource(R.string.dev_address_changed)
                            } else {
                                null
                            },
                        )
                        AddressBox(stringResource(R.string.dev_address_label), hostIp, indent = 44.dp)
                        Act(
                            4,
                            AnnotatedString(stringResource(R.string.dev_step_restart)),
                            attention = when (code) {
                                "TV_NOT_RESTARTED", "TV_CLOSES" -> stringResource(R.string.dev_hint_restart)
                                "TV_SILENT" -> stringResource(R.string.dev_hint_silent)
                                else -> null
                            },
                        )
                        AnimatedVisibility(memory.stillWaiting, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                            Mini(stringResource(R.string.dev_still_waiting), live = true)
                        }
                    }
                    "HOST_IP_OTHER", "HOST_IP_LOCAL" -> {
                        Headline(stringResource(R.string.problem_address_title))
                        // Name the TV's wrong number only when the engine read it.
                        val tvHas = tvAddress(state)
                        Body(if (tvHas != null) stringResource(R.string.problem_address_has, tvHas) else stringResource(R.string.problem_address_unknown))
                        AddressBox(stringResource(R.string.dev_address_label), hostIp, indent = 0.dp)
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
                        ErrorCard(null, state.problem?.message.orEmpty())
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
private fun FlowRowScope.WaitLine(checking: Boolean, late: Boolean) {
    Working(
        stringResource(
            when {
                checking -> R.string.dev_checking
                late -> R.string.dev_late
                else -> R.string.dev_waiting
            },
        ),
        // Room for the question beside Check again, or Check again goes under it.
        Modifier.weight(1f).widthIn(min = 200.dp),
    )
    AnimatedVisibility(late, enter = fadeIn(), exit = fadeOut()) {
        Secondary(stringResource(R.string.check_again), { Engine.act("check") }, enabled = !checking)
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
            Working(state.busy.orEmpty(), Modifier.padding(top = 4.dp, bottom = 16.dp))
        }
        when {
            noAnswer -> Note(stringResource(R.string.sign_in_no_answer_title), stringResource(R.string.sign_in_no_answer_body))
            code == null -> Body(stringResource(R.string.sign_in_body))
            code == "CALLBACK_PORT_BUSY" -> Note(stringResource(R.string.sign_in_port_title), stringResource(R.string.sign_in_port_body))
            code == "BAD_ANSWER" -> ErrorCard(stringResource(R.string.paste_title), state.problem?.message.orEmpty())
            // What Samsung did, without its status codes; the line under it says what is kept.
            else -> ErrorCard(stringResource(R.string.sign_in_refused_title), stringResource(R.string.sign_in_refused_body))
        }
        for (notice in state.notices) Mini(notice)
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
                supportingText = wrong?.let { { Text(it.message) } },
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
                        ErrorCard(null, if (body != null) stringResource(body) else state.problem?.message.orEmpty())
                    }
                } else {
                    Headline(stringResource(R.string.install_title))
                    // Only the sending has a number; signing and installing are shown as going on, never as a
                    // share. The rows below name the phase, so the line under the wave says only what they
                    // do not: the bytes, or the work before them.
                    Working(
                        if (phase < 0) state.busy.orEmpty() else "",
                        Modifier.padding(top = 4.dp, bottom = 18.dp),
                        spoken = state.busy,
                        progress = progress?.let { it.sent.toFloat() / it.total },
                        amount = progress?.let { stringResource(R.string.install_sent, Formatter.formatShortFileSize(context, it.sent), Formatter.formatShortFileSize(context, it.total)) },
                    )
                    Phase(0, phase, stringResource(if (phase > 0) R.string.install_phase_signed else R.string.install_phase_signing))
                    Phase(1, phase, stringResource(if (phase > 1) R.string.install_phase_sent else R.string.install_phase_send))
                    Phase(2, phase, stringResource(R.string.install_phase_install))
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
            AnimatedContent(if (done) 0 else if (now) 1 else 2, transitionSpec = { scaleIn(tween(250, easing = EmphasizedDecelerate)) + fadeIn() togetherWith fadeOut(tween(90)) }, label = "phase") { kind ->
                when (kind) {
                    0 -> Icon(Icons.check, null, tint = LocalExtra.current.ok, modifier = Modifier.size(22.dp))
                    // Now: a still dot. The wave above is the only thing that moves.
                    1 -> Box(Modifier.size(10.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                    else -> Box(Modifier.size(16.dp).drawWithContent {
                        drawCircle(
                            Color.Gray, size.minDimension / 2 - 1.dp.toPx(),
                            style = androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx(), pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.3.dp.toPx()))),
                        )
                    })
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

@Composable
private fun DonePage(state: EngineState, leave: () -> Unit) {
    StepFrame(
        actions = {
            Spacer(Modifier.weight(1f))
            Primary(stringResource(R.string.done), leave)
        },
    ) {
        Headline(stringResource(R.string.done_title))
        Body(html(R.string.done_body))
        // What the engine adds: a new certificate's cost, or that the last step was not seen.
        state.notices.forEach { Mini(it) }
    }
}

// ---- 6. Developer Mode back to the TV ---------------------------------------------------------

@Composable
private fun LockPage(state: EngineState, memory: Memory, open: (String) -> Unit) {
    val code = state.problem?.code
    val checking = state.busy != null
    val late = if (memory.stillWaiting) lockLate(code) else null
    val unseen = late == LockLate.UNSEEN
    StepFrame(
        actions = {
            ActionRow(Modifier.weight(1f)) {
                if (unseen) {
                    // Only when the TV could not be seen: the person says so, and the store checks it too.
                    Secondary(stringResource(R.string.lock_by_hand), { Engine.act("locked") })
                    Spacer(Modifier.weight(1f))
                    Secondary(stringResource(R.string.check_again), { Engine.act("check") }, enabled = !checking)
                } else {
                    WaitLine(checking, memory.late)
                }
            }
        },
    ) {
        Headline(stringResource(R.string.lock_title))
        Body(stringResource(R.string.lock_body))
        Act(1, html(R.string.dev_step_apps))
        val (keyText, inline) = keys(stringResource(R.string.dev_step_keys))
        Act(2, keyText, inline = inline)
        Act(
            3,
            html(R.string.lock_step_address),
            attention = when (code) {
                "LOCK_OFF" -> stringResource(R.string.lock_hint_off)
                // Still this phone's address is what waiting looks like: a line only for another one.
                // ...until it has been a while: then the TV still having it is worth saying.
                "LOCK_NOT_SET" -> tvAddress(state)?.takeIf { it != state.hostIp || late == LockLate.NOT_SET }
                    ?.let { stringResource(R.string.lock_hint_not_set, it) }
                else -> null
            },
        )
        Act(
            4,
            AnnotatedString(stringResource(R.string.dev_step_restart)),
            attention = when (code) {
                "LOCK_NOT_RESTARTED" -> stringResource(R.string.lock_hint_restart)
                "LOCK_SILENT" -> stringResource(R.string.dev_hint_silent)
                else -> null
            },
        )
        AnimatedVisibility(unseen, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Mini(stringResource(R.string.lock_still_waiting), live = true)
        }
    }
}
