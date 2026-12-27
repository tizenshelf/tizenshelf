// SPDX-License-Identifier: GPL-3.0-only
// How an install ends for the phone: the notification says that TizenShelf is on the TV only where the
// TV proved it, and the service does not outlive the page that did the work.
package io.github.tizenshelf.tizenshelf.installer

import android.os.Looper
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class EndingTest {
    private val context = RuntimeEnvironment.getApplication()

    private fun title(step: String, restartSeen: Boolean = false, before: String? = null): String? {
        val store = JSONObject().put("version", "0.11.0").put("before", before ?: "0.11.0")
        val json = JSONObject().put("step", step).put("restartSeen", restartSeen).put("store", store)
        return InstallService.ending(context, EngineState.parse(json.toString()))?.first
    }

    @Test
    fun onlyAProvenEndIsDone() {
        val done = context.getString(R.string.done_title)
        val left = context.getString(R.string.lock_notification_title)
        assertEquals(left, title("lock"))
        assertEquals("the person said it, the TV did not", left, title("done"))
        assertEquals(done, title("done", restartSeen = true))
        assertEquals("an update needs no restart", done, title("done", before = "0.10.0"))
        assertEquals(null, title("sign-in"))
    }

    @Test
    fun theServiceEndsWithThePageThatDidTheWork() {
        val page = Any()
        Engine.attach(page) {}
        Engine.receive("""{"step":"install","busy":{"key":"install_phase_install","values":[]}}""", page)
        val service = Robolectric.buildService(InstallService::class.java).create()
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse("the TV installs", shadowOf(service.get()).isStoppedBySelf)
        Engine.detach(page)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("the page is gone", shadowOf(service.get()).isStoppedBySelf)
        service.destroy()
    }
}
