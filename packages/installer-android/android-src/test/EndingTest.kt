// SPDX-License-Identifier: GPL-3.0-only
// The notification at the end of an install says that TizenShelf is on the TV only where the TV proved it.
package io.github.tizenshelf.tizenshelf.installer

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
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
}
