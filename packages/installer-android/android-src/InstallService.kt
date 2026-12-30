// SPDX-License-Identifier: GPL-3.0-only
// Keeps the installer runnable while it is not on screen: during Samsung's sign-in in the browser,
// so the callback on localhost is answered (a cached app is frozen, and the browser then times out),
// and while the install writes to the TV, with a progress notification, a wake lock and a Wi-Fi lock.
// It ends itself when neither is going on.
package io.github.tizenshelf.tizenshelf.installer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

class InstallService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        channel(this)
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        ServiceCompat.startForeground(this, ONGOING, notification(Engine.state.value), type)
        // The wait for Samsung's answer ends by itself, should neither the answer nor the person come back.
        scope.launch {
            signIn.collectLatest { waiting ->
                if (waiting) {
                    delay(SIGN_IN_WAIT_MS)
                    signIn.value = false
                }
            }
        }
        scope.launch {
            Engine.state.combine(signIn) { state, waiting -> state to waiting }.collect { (state, waiting) ->
                when {
                    // The page went, and its engine with it: no work is left to keep the app awake for.
                    state == null -> {
                        signIn.value = false
                        stopSelf()
                    }
                    state.writing -> {
                        wrote = true
                        hold()
                        getSystemService(NotificationManager::class.java).notify(ONGOING, notification(state))
                    }
                    waiting && state.step == "sign-in" ->
                        getSystemService(NotificationManager::class.java).notify(ONGOING, notification(state))
                    else -> {
                        if (wrote) finished(state)
                        signIn.value = false
                        stopSelf()
                    }
                }
            }
        }
    }

    private var wrote = false

    /** The locks, for the install only: the sign-in is the browser's work, not the radio's. */
    private fun hold() {
        if (wake != null) return
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tizenshelf:install")
            .apply { acquire(LOCK_LIMIT_MS) }
        @Suppress("DEPRECATION")
        wifi = applicationContext.getSystemService(WifiManager::class.java)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tizenshelf:install")
            .apply { acquire() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_NOT_STICKY

    override fun onDestroy() {
        running = false
        scope.cancel()
        wake?.takeIf { it.isHeld }?.release()
        wifi?.takeIf { it.isHeld }?.release()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun opener(): PendingIntent = PendingIntent.getActivity(
        this, 0,
        Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun notification(state: EngineState?): Notification {
        if (state?.writing != true) {
            return NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_tizenshelf)
                .setContentTitle(getString(R.string.sign_in_waiting_title))
                .setContentText(getString(R.string.sign_in_waiting_text))
                .setOngoing(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(opener())
                .build()
        }
        val progress = state.progress
        val name = state.tv?.name
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tizenshelf)
            .setContentTitle(getString(R.string.install_title))
            .setContentText(
                if (state.busy?.key == "install_phase_send" && name != null) getString(R.string.install_sending_to, name)
                else state.busy?.text(this) ?: getString(R.string.install_title),
            )
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(opener())
            .apply {
                if (progress != null && progress.total > 0) {
                    setProgress(1000, (progress.share * 1000).toInt(), false)
                } else {
                    setProgress(0, 0, true)
                }
            }
            .build()
    }

    /** The end, told in a notification when the person is not looking at the app. */
    private fun finished(state: EngineState) {
        if (visible) return
        val (title, text) = ending(this, state) ?: return
        val done = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_tizenshelf)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(opener())
            .build()
        getSystemService(NotificationManager::class.java).notify(FINISHED, done)
    }

    companion object {
        private const val CHANNEL = "install"
        private const val ONGOING = 1
        private const val FINISHED = 2
        /** The install takes minutes; the locks never outlive this, whatever happens. */
        private const val LOCK_LIMIT_MS = 15 * 60 * 1000L
        /** A sign-in with a password, a captcha and a second factor; nobody takes longer and comes back. */
        private const val SIGN_IN_WAIT_MS = 15 * 60 * 1000L

        /**
         * What the notification says when the install is over, its title and its text. On the TV only once
         * the TV proved it; until then the last step is left, and the app opens at it.
         */
        fun ending(context: Context, state: EngineState): Pair<String, String>? = when {
            state.proven -> context.getString(R.string.done_title) to context.getString(R.string.done_notification)
            state.step == "lock" || state.step == "done" ->
                context.getString(R.string.lock_notification_title) to context.getString(R.string.lock_notification)
            state.problem != null -> context.getString(R.string.install_stopped) to state.problem.words.text(context)
            else -> null
        }

        /** Whether the browser is out for Samsung's sign-in and the answer has yet to come. */
        private val signIn = MutableStateFlow(false)

        @Volatile private var running = false

        /** Whether the installer is on screen; set by MainActivity. */
        @Volatile var visible = false

        private fun channel(context: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.install_channel), NotificationManager.IMPORTANCE_LOW),
            )
        }

        /** Called as the sign-in tab opens, while the installer is still on screen and may start the service. */
        fun waitForSignIn(context: Context) {
            signIn.value = true
            start(context)
        }

        /** The person is back in the installer: the app is runnable again without the service. */
        fun stopWaiting() {
            signIn.value = false
        }

        fun start(context: Context) {
            if (running) return
            try {
                ContextCompat.startForegroundService(context, Intent(context, InstallService::class.java))
            } catch (refused: RuntimeException) {
                // Android refuses a start from the background; the install goes on without the service.
            }
        }
    }
}
