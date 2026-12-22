// SPDX-License-Identifier: GPL-3.0-only
// From Android 17 (API 37), an app that targets it reaches the home network only with
// ACCESS_LOCAL_NETWORK, a runtime permission in the "Nearby devices" group. Without it every
// connection to the TV, and the TV's to the phone, times out. Older Android gives it with INTERNET.
package io.github.tizenshelf.tizenshelf.installer

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

object LocalNetwork {
    const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"

    /** The person said no: the find step asks again instead of searching. */
    var refused by mutableStateOf(false)

    /** Android no longer shows its dialog: only the app's settings can allow it. */
    var settingsOnly by mutableStateOf(false)

    /** The link that opened the app before the person allowed it: it goes to its TV after the yes. */
    private var link: String? = null

    fun open(context: Context, uri: String) {
        if (missing(context)) link = uri else Engine.act("link", "link" to uri)
    }

    fun missing(context: Context): Boolean = Build.VERSION.SDK_INT >= 37 && !granted(context)

    private fun granted(context: Context): Boolean =
        context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

    /**
     * Android's answer to its dialog; a yes starts the search, or goes to the TV of the link.
     * [closed]: the person left the app with the dialog open, so Android can show it again.
     */
    fun answered(activity: Activity?, granted: Boolean, closed: Boolean = false) {
        refused = !granted
        settingsOnly = !granted && !closed && activity?.shouldShowRequestPermissionRationale(PERMISSION) == false
        if (!granted) return
        link?.let { Engine.act("link", "link" to it) } ?: Engine.act("scan")
        link = null
    }

    /** Back from the app's settings: a permission given there starts the search. */
    fun recheck(context: Context) {
        if (refused && granted(context)) answered(null, true)
    }

    fun openSettings(context: Context) = context.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
}
