package dev.piragenth.coursemanager.session

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * An AES-256-GCM key in Android Keystore, which can't be copied off the phone. It isn't tied to a fingerprint or an
 * unlocked screen: a reminder is decrypted in the background (ADR-0009). Each use has its own [alias], because a store that
 * can't read its file deletes the key.
 */
class KeystoreKey(private val alias: String) : SessionKey {
    private fun keyStore() = KeyStore.getInstance(PROVIDER).apply { load(null) }

    override fun get(): SecretKey = keyStore().getKey(alias, null) as SecretKey? ?: create()

    override fun delete() = keyStore().deleteEntry(alias)

    private fun create(): SecretKey =
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).run {
            init(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(KEY_BITS)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val KEY_BITS = 256
    }
}
