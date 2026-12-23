package dev.piragenth.coursemanager.session

import dev.piragenth.coursemanager.MemoryKey
import java.io.File
import java.security.ProviderException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SessionStoreTest {
    @get:Rule
    val folder = TemporaryFolder()
    private val key = MemoryKey()
    private val file by lazy { File(folder.root, "session") }
    private val store by lazy { SessionStore(file, key) }
    private val cookies = mapOf("any-name" to "made-up-token", "another" to "x%3D")

    @Test
    fun `reads back what it saved, also after a restart`() {
        assertTrue(store.write(cookies))
        assertEquals(cookies, SessionStore(file, key).read())
    }

    @Test
    fun `nothing readable is in the file`() {
        store.write(cookies)
        val text = file.readBytes().toString(Charsets.ISO_8859_1)
        assertFalse(text.contains("made-up-token"))
        assertFalse(text.contains("any-name"))
    }

    @Test
    fun `saving the same cookies twice never uses the same IV`() {
        store.write(cookies)
        val first = file.readBytes().take(12)
        store.write(cookies)
        assertFalse(first == file.readBytes().take(12))
    }

    @Test
    fun `no file means signed out, and the key isn't touched`() {
        assertNull(store.read())
        assertEquals(0, key.deleted)
    }

    @Test
    fun `a changed byte anywhere is unreadable, so the file is deleted`() {
        store.write(cookies)
        val good = file.readBytes()
        for (i in good.indices) {
            file.writeBytes(good.copyOf().also { it[i] = (it[i].toInt() xor 1).toByte() })
            // A new key each time would hide the changed byte, so this one keeps the key.
            val kept = object : SessionKey by key {
                override fun delete() = Unit
            }
            assertNull("byte $i", SessionStore(file, kept).read())
            assertFalse("byte $i", file.exists())
        }
    }

    @Test
    fun `an empty, short or foreign file is unreadable, not a crash`() {
        for (bytes in listOf(ByteArray(0), ByteArray(5), ByteArray(12), "not a session at all, but long enough".toByteArray())) {
            file.writeBytes(bytes)
            assertNull(store.read())
            assertFalse(file.exists())
        }
    }

    @Test
    fun `a lost key means sign in again, and the next sign-in is saved`() {
        store.write(cookies)
        key.delete()
        assertNull(store.read())
        assertFalse(file.exists())
        assertTrue(store.write(cookies))
        assertEquals(cookies, store.read())
    }

    @Test
    fun `a broken Keystore entry is thrown away and made again`() {
        val broken = object : SessionKey {
            var works = false

            override fun get() = if (works) key.get() else throw ProviderException("Keystore operation failed")

            override fun delete() {
                works = true
            }
        }
        assertTrue(SessionStore(file, broken).write(cookies))
        assertEquals(cookies, SessionStore(file, broken).read())
    }

    @Test
    fun `a Keystore that never works saves nothing and leaves no older sign-in`() {
        store.write(cookies)
        val dead = object : SessionKey {
            override fun get() = throw ProviderException("no Keystore")

            override fun delete() = throw ProviderException("no Keystore")
        }
        assertFalse(SessionStore(file, dead).write(mapOf("newer" to "one")))
        assertFalse(file.exists())
        assertNull(SessionStore(file, dead).read())
    }
}
