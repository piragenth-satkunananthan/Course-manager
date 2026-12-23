package dev.piragenth.coursemanager.session

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.InputStream
import java.io.OutputStream
import java.security.Key
import java.security.KeyStoreSpi
import java.security.Provider
import java.security.SecureRandom
import java.security.Security
import java.security.cert.Certificate
import java.security.spec.AlgorithmParameterSpec
import java.util.Collections
import java.util.Date
import java.util.Enumeration
import javax.crypto.KeyGenerator
import javax.crypto.KeyGeneratorSpi
import javax.crypto.SecretKey
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The JVM has no Android Keystore, so this checks what the app asks of it. The real one is tried on the phone. */
@RunWith(RobolectricTestRunner::class)
class KeystoreKeyTest {
    @Before
    fun install() {
        PretendKeystore.keys.clear()
        PretendKeystore.asked = null
        Security.addProvider(PretendKeystore())
    }

    @After
    fun remove() = Security.removeProvider("AndroidKeyStore")

    @Test
    fun `asks for an AES-256-GCM key that works in the background`() {
        KeystoreKey("session").get()
        val asked = checkNotNull(PretendKeystore.asked)
        assertEquals(256, asked.keySize)
        assertArrayEquals(arrayOf(KeyProperties.BLOCK_MODE_GCM), asked.blockModes)
        assertArrayEquals(arrayOf(KeyProperties.ENCRYPTION_PADDING_NONE), asked.encryptionPaddings)
        assertEquals(KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT, asked.purposes)
        assertFalse(asked.isUserAuthenticationRequired)
        assertFalse(asked.isUnlockedDeviceRequired)
    }

    @Test
    fun `makes the key once, and a new one only after it is deleted`() {
        val key = KeystoreKey("session")
        val first = key.get()
        assertEquals(first, KeystoreKey("session").get())
        key.delete()
        assertNotEquals(first, key.get())
    }

    @Test
    fun `each use has its own key`() {
        val session = KeystoreKey("session").get()
        val phone = KeystoreKey("phone")
        assertNotEquals(session, phone.get())
        phone.delete()
        assertEquals(session, KeystoreKey("session").get())
    }
}

class PretendKeystore : Provider("AndroidKeyStore", 1.0, "a stand-in for tests") {
    init {
        put("KeyStore.AndroidKeyStore", Store::class.java.name)
        put("KeyGenerator.AES", Generator::class.java.name)
    }

    class Generator : KeyGeneratorSpi() {
        override fun engineInit(random: SecureRandom?) = error("not used")

        override fun engineInit(params: AlgorithmParameterSpec?, random: SecureRandom?) {
            asked = params as KeyGenParameterSpec
        }

        override fun engineInit(keysize: Int, random: SecureRandom?) = error("not used")

        override fun engineGenerateKey(): SecretKey {
            val other = Security.getProviders("KeyGenerator.AES").first { it.name != "AndroidKeyStore" }
            return KeyGenerator.getInstance("AES", other).run { init(256); generateKey() }.also { keys[checkNotNull(asked).keystoreAlias] = it }
        }
    }

    class Store : KeyStoreSpi() {
        override fun engineLoad(stream: InputStream?, password: CharArray?) = Unit

        override fun engineGetKey(alias: String, password: CharArray?): Key? = keys[alias]

        override fun engineDeleteEntry(alias: String) {
            keys.remove(alias)
        }

        override fun engineAliases(): Enumeration<String> = Collections.enumeration(keys.keys)

        override fun engineContainsAlias(alias: String) = alias in keys

        override fun engineSize() = keys.size

        override fun engineIsKeyEntry(alias: String) = alias in keys

        override fun engineIsCertificateEntry(alias: String) = false

        override fun engineGetCertificateChain(alias: String): Array<Certificate>? = null

        override fun engineGetCertificate(alias: String): Certificate? = null

        override fun engineGetCreationDate(alias: String): Date? = null

        override fun engineGetCertificateAlias(cert: Certificate?): String? = null

        override fun engineSetKeyEntry(alias: String, key: Key, password: CharArray?, chain: Array<Certificate>?) = error("not used")

        override fun engineSetKeyEntry(alias: String, key: ByteArray, chain: Array<Certificate>?) = error("not used")

        override fun engineSetCertificateEntry(alias: String, cert: Certificate) = error("not used")

        override fun engineStore(stream: OutputStream?, password: CharArray?) = error("not used")
    }

    companion object {
        val keys = mutableMapOf<String, SecretKey>()
        var asked: KeyGenParameterSpec? = null
    }
}
