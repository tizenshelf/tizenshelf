// SPDX-License-Identifier: GPL-3.0-only
// What the app stores of a TV's key: sealed for one lock, whole or not at all.
package io.github.tizenshelf.tizenshelf.installer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.KeyPairGenerator

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class KeyLockTest {
    // The JVM has no Android Keystore: a pair of its own stands in for the phone's.
    private fun pair() = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()

    @Test
    fun eachTvHasALockOfItsOwn() {
        assertNotEquals(aliasFor("TV1"), aliasFor("TV2"))
        assertEquals(aliasFor("TV1"), aliasFor("TV1"))
        assertFalse("TV1" in aliasFor("TV1"))
    }

    @Test
    fun onlyTheLockItWasSealedForOpensIt() {
        val lock = pair()
        // Longer than RSA alone could seal.
        val text = "{\"author\":{\"key\":\"-----BEGIN PRIVATE KEY-----\"}}".repeat(200)
        val sealed = seal(text, lock.public)
        assertEquals(text, unseal(sealed, lock.private))
        assertFalse("PRIVATE" in sealed)
        assertNotEquals("a new key each time", sealed, seal(text, lock.public))
        assertThrows(Exception::class.java) { unseal(sealed, pair().private) }
        val changed = sealed.dropLast(6) + (if (sealed[sealed.length - 6] == 'A') 'B' else 'A') + sealed.takeLast(5)
        assertThrows(Exception::class.java) { unseal(changed, lock.private) }
    }
}
