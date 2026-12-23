package dev.piragenth.coursemanager.session

import dev.piragenth.coursemanager.MemoryKey
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SessionsTest {
    @get:Rule
    val folder = TemporaryFolder()
    private val key = MemoryKey()
    private val file by lazy { File(folder.root, "session") }
    private fun start() = Sessions(SessionStore(file, key), SavedCopyStore(File(folder.root, "copy"))).apply { load() }
    private val first = mapOf("name" to "first")

    @Test
    fun `starts at Sign in when nothing is saved, and signed in when something is`() {
        assertEquals(SessionState.Loading, Sessions(SessionStore(file, key), SavedCopyStore(File(folder.root, "copy"))).state.value)
        val sessions = start()
        assertEquals(SessionState.SignedOut(), sessions.state.value)
        sessions.signedIn(first)
        assertEquals(first, start().session?.cookies)
    }

    @Test
    fun `an unreadable session starts at Sign in`() {
        start().signedIn(first)
        file.writeText("damaged")
        assertEquals(SessionState.SignedOut(), start().state.value)
        assertFalse(file.exists())
    }

    @Test
    fun `a session the server ended is erased, and Sign in says so`() {
        val sessions = start().apply { signedIn(first) }
        sessions.ended(checkNotNull(sessions.session))
        assertEquals(SessionState.SignedOut(ended = true), sessions.state.value)
        assertFalse(file.exists())
    }

    @Test
    fun `a late 401 for an older sign-in leaves the newer one alone, even with the same cookies`() {
        val sessions = start().apply { signedIn(first) }
        val old = checkNotNull(sessions.session)
        sessions.signedOut(old)
        sessions.signedIn(first)
        val new = sessions.session
        sessions.ended(old)
        assertSame(new, sessions.session)
        assertTrue(file.exists())
    }

    @Test
    fun `renewed cookies are kept, and a 401 to the request before them still counts`() {
        val sessions = start().apply { signedIn(first) }
        val before = checkNotNull(sessions.session)
        sessions.renewed(before, mapOf("name" to "second", "extra" to "1"))
        assertEquals(mapOf("name" to "second", "extra" to "1"), start().session?.cookies)
        sessions.ended(before)
        assertEquals(SessionState.SignedOut(ended = true), sessions.state.value)
    }

    @Test
    fun `cookies that arrive after Sign out don't bring the session back`() {
        val sessions = start().apply { signedIn(first) }
        val old = checkNotNull(sessions.session)
        sessions.signedOut(old)
        sessions.renewed(old, mapOf("name" to "second"))
        assertEquals(SessionState.SignedOut(), sessions.state.value)
        assertFalse(file.exists())
    }

    @Test
    fun `printing a session or its state shows no cookie`() {
        val sessions = start().apply { signedIn(mapOf("a-name" to "a-token")) }
        for (text in listOf(sessions.session.toString(), sessions.state.value.toString())) {
            assertFalse(text, text.contains("a-token") || text.contains("a-name"))
        }
    }
}
