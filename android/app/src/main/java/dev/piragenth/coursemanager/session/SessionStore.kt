package dev.piragenth.coursemanager.session

import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.json.Json

/** Where the key that encrypts the session comes from. */
interface SessionKey {
    /** The key, made on first use. */
    fun get(): SecretKey

    fun delete()
}

/**
 * The session's cookies in one file, encrypted with AES-256-GCM: 12 bytes of IV, then the text with its tag. What the phone
 * keeps for its reminders is in another one.
 * Every function reads or writes a file and may ask Keystore, so none belongs on the main thread.
 */
class SessionStore(file: File, private val key: SessionKey) {
    private val file = AtomicFile(file)

    /** Whether something is saved, readable or not. */
    val exists get() = file.baseFile.exists()

    /**
     * The saved cookies, or null when there are none or they can't be read. Unreadable ones are deleted (ADR-0009).
     * It catches everything: Keystore also fails with unchecked exceptions, and each one means "sign in again".
     */
    fun read(): Map<String, String>? =
        try {
            val saved = file.readFully()
            val cipher = Cipher.getInstance(CIPHER)
            cipher.init(Cipher.DECRYPT_MODE, key.get(), GCMParameterSpec(TAG_BITS, saved, 0, IV_BYTES))
            val text = cipher.doFinal(saved, IV_BYTES, saved.size - IV_BYTES)
            Json.decodeFromString<Map<String, String>>(text.decodeToString()).takeIf { it.isNotEmpty() }
        } catch (_: FileNotFoundException) {
            null
        } catch (_: Exception) {
            delete()
            forgetKey() // it may be the key that is broken, and then the next sign-in couldn't be saved either
            null
        }

    /** Saves the cookies. False when this phone can't: the sign-in then lasts until the app is closed. */
    fun write(cookies: Map<String, String>): Boolean = tryWrite(cookies) || run { forgetKey(); tryWrite(cookies) }

    fun delete() = file.delete()

    private fun tryWrite(cookies: Map<String, String>): Boolean =
        try {
            val cipher = Cipher.getInstance(CIPHER)
            cipher.init(Cipher.ENCRYPT_MODE, key.get()) // Keystore picks a new IV each time and refuses one of ours
            val text = cipher.doFinal(Json.encodeToString(cookies).encodeToByteArray())
            check(cipher.iv.size == IV_BYTES)
            val out = file.startWrite()
            try {
                out.write(cipher.iv + text)
                file.finishWrite(out)
            } catch (e: Exception) {
                file.failWrite(out)
                throw e
            }
            true
        } catch (_: Exception) {
            delete() // never leave an older sign-in behind
            false
        }

    private fun forgetKey() {
        try {
            key.delete()
        } catch (_: Exception) {
            // Nothing more to try: writing then fails too, and the sign-in isn't kept.
        }
    }

    private companion object {
        const val CIPHER = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
