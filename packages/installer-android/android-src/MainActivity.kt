// SPDX-License-Identifier: GPL-3.0-only
// The installer's one activity: native screens (Screens.kt) over the engine, which runs headless in
// Capacitor's WebView underneath them and is never shown.
package io.github.tizenshelf.tizenshelf.installer

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.ui.platform.ComposeView
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.lifecycleScope
import com.getcapacitor.BridgeActivity
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.WebViewListener
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.launch

class MainActivity : BridgeActivity() {
    /** The page sends the engine's state here as JSON, on every change. */
    @CapacitorPlugin(name = "Ui")
    class UiPlugin : Plugin() {
        @PluginMethod
        fun state(call: PluginCall) {
            call.getString("json")?.let { Engine.receive(it, bridge.webView) }
            call.resolve()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The splash stays until the engine's first state, so a resumed step is the first thing shown.
        val splash = installSplashScreen()
        val shown = SystemClock.uptimeMillis()
        splash.setKeepOnScreenCondition {
            Engine.state.value == null && SystemClock.uptimeMillis() - shown < SPLASH_WAIT_MS
        }
        // Only the splash fades; the system's own exit moves the window, which reads as a jump.
        splash.setOnExitAnimationListener { view ->
            view.view.animate().alpha(0f).setDuration(150).withEndAction(view::remove).start()
        }
        registerPlugin(TcpSocketPlugin::class.java)
        registerPlugin(UiPlugin::class.java)
        registerPlugin(KeyLockPlugin::class.java)
        super.onCreate(savedInstanceState)
        edgeToEdge()
        val webView = bridge.webView
        // The engine's page is an empty document: nothing in it for TalkBack or for focus.
        webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        webView.isFocusable = false
        // Nor anything to draw: the screens cover it, and at alpha 0 the GPU skips it (it still runs).
        webView.alpha = 0f
        Engine.attach(webView) { script -> webView.post { webView.evaluateJavascript(script, null) } }
        bridge.addWebViewListener(EngineEnd())
        addContentView(
            ComposeView(this).apply {
                setContent { InstallerApp(open = ::openUrl, leave = ::finish) }
            },
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        // While the install writes to the TV, a foreground service keeps the process alive.
        lifecycleScope.launch {
            Engine.state.collect { state -> if (state?.writing == true) InstallService.start(this@MainActivity) }
        }
        debugIntent(intent)
        // An activity made again, or opened from the recent apps, has its old link: it was followed.
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) follow(intent)
    }

    /**
     * Android ends the engine's process when it needs memory or updates WebView, and the whole app with
     * it unless someone answers for that. The page starts again instead, at the step the engine saved.
     * One that ended before its first state would only end again.
     */
    private inner class EngineEnd : WebViewListener() {
        override fun onRenderProcessGone(webView: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (Engine.state.value == null) return false
            recreate()
            return true
        }
    }

    /** The code on the TV: a link that names the TV. The engine checks it (lan.ts, linkedTv). */
    private fun follow(intent: Intent) {
        if (intent.action == Intent.ACTION_VIEW) intent.dataString?.let { LocalNetwork.open(this, it) }
    }

    /** Transparent bars whose icons follow light or dark, and one ground: the one the screens paint. */
    private fun edgeToEdge() {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(0, 0),
            navigationBarStyle = SystemBarStyle.auto(0, 0),
        )
        // The words run on under the three buttons too: the screens dim them there themselves.
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        // Posted: Capacitor's SystemBars plugin posts the window's colour, a second full-screen paint.
        Handler(Looper.getMainLooper()).post { window.setBackgroundDrawable(null) }
    }

    // The activity handles a light/dark switch itself (configChanges uiMode): the bar icons must
    // be told, or they stay light on a light screen.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        edgeToEdge()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        debugIntent(intent)
        follow(intent)
    }

    override fun onStart() {
        super.onStart()
        InstallService.visible = true
    }

    override fun onStop() {
        InstallService.visible = false
        super.onStop()
    }

    override fun onDestroy() {
        Engine.detach(bridge.webView)
        super.onDestroy()
    }

    /** Samsung's sign-in and the help pages in a Custom Tab: saved passwords work, the app stays behind it. */
    private fun openUrl(url: String) {
        val colours = CustomTabColorSchemeParams.Builder().setToolbarColor(getColor(R.color.tizenshelf_surface)).build()
        val tab = CustomTabsIntent.Builder()
            .setShowTitle(true)
            .setDefaultColorSchemeParams(colours)
            .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
            .build()
        // With the browser in front the installer is cached and soon frozen: Samsung's redirect to
        // localhost would then time out. A foreground service keeps it runnable until the answer.
        val signIn = url == Engine.state.value?.signInUrl
        if (signIn) InstallService.waitForSignIn(this)
        try {
            tab.launchUrl(this, Uri.parse(url))
        } catch (error: ActivityNotFoundException) {
            InstallService.stopWaiting()
            Engine.act("sign-in-blocked")
        }
    }

    /**
     * Debug builds only, for the screens without a TV: `--es fake <base64 state JSON>` replaces the
     * engine's state; `--es tabThenReturn <url>` opens a Custom Tab and comes back as a sign-in would.
     */
    private fun debugIntent(intent: Intent?) {
        if (intent == null || applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return
        intent.getStringExtra("fake")?.let { Engine.inject(String(Base64.decode(it, Base64.DEFAULT))) }
        intent.getStringExtra("tabThenReturn")?.let { url ->
            intent.removeExtra("tabThenReturn")
            openUrl(url)
            Handler(Looper.getMainLooper()).postDelayed({ bringToFront(applicationContext) }, 6000)
        }
    }

    companion object {
        /** The longest the splash waits for the engine, should its page never answer. */
        private const val SPLASH_WAIT_MS = 3000L

        /**
         * Brings the installer back over the sign-in tab once Samsung's answer is caught. The tab is
         * in this app's task, which is in front, so Android lets the app start its own activity;
         * singleTask closes the tab above it.
         */
        fun bringToFront(context: Context) {
            val intent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            try {
                context.startActivity(intent)
            } catch (ignored: RuntimeException) {
                // The page in the tab still links back to the app.
            }
        }
    }
}
