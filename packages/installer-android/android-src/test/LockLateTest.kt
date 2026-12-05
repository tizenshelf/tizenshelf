// SPDX-License-Identifier: GPL-3.0-only
// What the last step adds once the same answer has held for a while.
package io.github.tizenshelf.tizenshelf.installer

import org.junit.Assert.assertEquals
import org.junit.Test

class LockLateTest {
    @Test
    fun onlyATvThatCannotBeSeenGetsDoneOnTheTv() {
        // Silent: the phone cannot see the outcome, so the person may say it is done.
        assertEquals(LockLate.UNSEEN, lockLate("LOCK_SILENT"))
        // Still the old address: the TV says the steps are not done; it says so, with no way past.
        assertEquals(LockLate.NOT_SET, lockLate("LOCK_NOT_SET"))
        // Every other answer is already said by its own hint.
        for (code in listOf(null, "LOCK_OFF", "LOCK_NOT_RESTARTED")) assertEquals(null, lockLate(code))
    }
}
