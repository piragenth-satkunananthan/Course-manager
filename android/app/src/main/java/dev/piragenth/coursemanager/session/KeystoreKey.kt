package dev.piragenth.coursemanager.session

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * An AES-256-GCM key in Android Keystore, which can't be copied off the phone. It isn't tied to a fingerprint or an
 * unlocked screen: a reminder will have to be decrypted in the background (ADR-0009).
 */
object KeystoreKey : SessionKey {
    private const val PROVIDER = "AndroidKeyStore"
    private const val ALIAS = "session"
    private const val KEY_BITS = 256

    private fun keyStore() = KeyStore.getInstance(PROVIDER).apply { load(null) }

    override fun get(): SecretKey = keyStore().getKey(ALIAS, null) as SecretKey? ?: create()

    override fun delete() = keyStore().deleteEntry(ALIAS)

    private fun create(): SecretKey =
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(KEY_BITS)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }
}
