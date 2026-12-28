// SPDX-License-Identifier: GPL-3.0-only
// Seals the key of a TV for its next set-up (src/kept-keys.ts). A random AES key seals the text, and an
// RSA key of the Android Keystore, one for each TV, wraps that AES key. The RSA key cannot leave the
// phone, and Android lets it unwrap only for 30 seconds after the person passed the phone's screen lock.
// To seal needs the public key only, so a set-up asks nothing. No error here says what the text was.
package io.github.tizenshelf.tizenshelf.installer

import android.app.Activity
import android.app.KeyguardManager
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.UnrecoverableKeyException
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

private const val KEYSTORE = "AndroidKeyStore"
private const val UNLOCKED_SECONDS = 30
private const val TAG_BITS = 128
/** The key is gone for good (src/kept-keys.ts). */
private const val ENDED = "ended"

/** The name of a TV's own lock. The Keystore shows its names to no other app; the TV's id is in it as a hash still. */
internal fun aliasFor(duid: String): String =
    "tizenshelf-kept-key-" + MessageDigest.getInstance("SHA-256").digest(duid.toByteArray()).joinToString("") { "%02x".format(it) }

// The Keystore's OAEP hashes its mask with SHA-1, whatever the digest is.
private val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)

private fun rsa(mode: Int, key: java.security.Key): Cipher =
    Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding").apply { init(mode, key, OAEP) }

private fun encode(data: ByteArray): String = Base64.encodeToString(data, Base64.NO_WRAP)

private fun decode(text: String): ByteArray = Base64.decode(text, Base64.NO_WRAP)

/** The wrapped AES key, the nonce and the sealed text, each in base64, with dots between. */
internal fun seal(text: String, lock: PublicKey): String {
    val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
    val sealed = cipher.doFinal(text.toByteArray())
    return listOf(rsa(Cipher.ENCRYPT_MODE, lock).doFinal(key.encoded), cipher.iv, sealed).joinToString(".", transform = ::encode)
}

internal fun unseal(sealed: String, lock: PrivateKey): String {
    val (wrapped, nonce, data) = sealed.split(".").map(::decode)
    val key = SecretKeySpec(rsa(Cipher.DECRYPT_MODE, lock).doFinal(wrapped), "AES")
    val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, nonce)) }
    return String(cipher.doFinal(data))
}

@CapacitorPlugin(name = "KeyLock")
class KeyLockPlugin : Plugin() {
    private val keyguard get() = context.getSystemService(KeyguardManager::class.java)
    private val store get() = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    /** False when there is no key, or when Android ended it because the screen lock was taken away. */
    private fun usable(alias: String): Boolean = try {
        store.getKey(alias, null)?.let { rsa(Cipher.DECRYPT_MODE, it) } != null
    } catch (locked: UserNotAuthenticatedException) {
        true
    } catch (ended: KeyPermanentlyInvalidatedException) {
        false
    } catch (ended: UnrecoverableKeyException) {
        false
    }

    // From Android 11 this takes the screen lock or a strong fingerprint or face, as the prompt does.
    @Suppress("DEPRECATION")
    private fun generate(alias: String) {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setUserAuthenticationValidityDurationSeconds(UNLOCKED_SECONDS)
            .build()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE).apply { initialize(spec) }.generateKeyPair()
    }

    @PluginMethod
    fun seal(call: PluginCall) {
        try {
            check(keyguard.isDeviceSecure)
            val alias = aliasFor(call.getString("duid")!!)
            if (!usable(alias)) generate(alias)
            // Read out of the Keystore: a public key that stays in it asks for the screen lock on some phones.
            val encoded = store.getCertificate(alias).publicKey.encoded
            val lock = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(encoded))
            call.resolve(JSObject().put("sealed", seal(call.getString("text")!!, lock)))
        } catch (error: Exception) {
            call.reject("This phone cannot keep the key")
        }
    }

    /** The key of this TV is not to be used again: what may be left of its text opens no more. */
    @PluginMethod
    fun forget(call: PluginCall) {
        runCatching { store.deleteEntry(aliasFor(call.getString("duid")!!)) }
        call.resolve()
    }

    @Suppress("DEPRECATION")
    @PluginMethod
    fun open(call: PluginCall) {
        // Android ends the key when the screen lock is taken away; a new lock does not bring it back.
        // What the Keystore cannot say now is no end: the text stays.
        if (runCatching { !usable(aliasFor(call.getString("duid")!!)) }.getOrDefault(false)) {
            call.reject("The key has ended", ENDED)
            return
        }
        val prompt = keyguard.createConfirmDeviceCredentialIntent(context.getString(R.string.ready_title), context.getString(R.string.unlock_reason))
        if (prompt == null) call.reject("No screen lock", ENDED) else startActivityForResult(call, prompt, "unlocked")
    }

    @ActivityCallback
    private fun unlocked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        if (result.resultCode != Activity.RESULT_OK) {
            call.reject("Not unlocked")
            return
        }
        try {
            val lock = store.getKey(aliasFor(call.getString("duid")!!), null) as PrivateKey
            val texts = call.getArray("sealed").toList<String>().map { unseal(it, lock) }
            call.resolve(JSObject().put("texts", JSArray(texts)))
        } catch (error: Exception) {
            call.reject("The kept key does not open")
        }
    }
}
