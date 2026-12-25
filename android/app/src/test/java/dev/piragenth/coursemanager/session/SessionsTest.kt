package dev.piragenth.coursemanager.session

import dev.piragenth.coursemanager.MemoryKey
import java.io.File
import dev.piragenth.coursemanager.files.OpenedFiles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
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
    private val phoneFile by lazy { File(folder.root, "phone") }
    private val phoneKey = MemoryKey()
    private val opened get() = File(folder.root, "opened")

    private fun sessions() = Sessions(SessionStore(file, key), SavedCopyStore(File(folder.root, "copy")), SessionStore(phoneFile, phoneKey), OpenedFiles(opened))
    private fun start() = sessions().apply { load() }
    private val first = mapOf("name" to "first")

    @Test
    fun `starts at Sign in when nothing is saved, and signed in when something is`() {
        assertEquals(SessionState.Loading, sessions().state.value)
        val sessions = start()
        assertEquals(SessionState.SignedOut(), sessions.state.value)
        sessions.signedIn(first)
        assertEquals(first, start().session?.cookies)
    }

    @Test
    fun `an unreadable session starts at Sign in, and is told from none`() {
        start().signedIn(first)
        file.writeText("damaged")
        assertEquals(SessionState.SignedOut(unreadable = true), start().state.value)
        assertFalse(file.exists())
        assertEquals(SessionState.SignedOut(), start().state.value)
    }

    @Test
    fun `ending a sign-in erases what the phone kept for reminders, but not that they are off`() {
        val ways = listOf<(Sessions) -> Sessions>(
            { it.apply { ended(checkNotNull(session)) } },
            { it.apply { signedOut(checkNotNull(session)) } },
            { file.writeText("damaged"); start() },
            { it.apply { signedIn(first) } },
        )
        for (end in ways) {
            val sessions = start().apply { signedIn(first) }
            sessions.changePhone { mapOf("key" to "a", "asked" to "yes", "shown" to "b") }
            assertEquals("a", start().phone()?.get("key"))
            val after = end(sessions)
            assertFalse(phoneFile.exists())
            assertNull(after.changePhone { mapOf("key" to "late") }.takeIf { after.session == null })
            after.signedIn(first)
            after.changePhone { mapOf("key" to "a", "off" to "yes") }
            val signedInAgain = end(after).apply { signedIn(first) }
            assertEquals(mapOf("off" to "yes"), signedInAgain.phone())
            signedInAgain.changePhone { emptyMap() }
        }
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
    fun `every way a sign-in ends erases the opened files, and so does the next sign-in`() {
        val ways = listOf<(Sessions) -> Unit>(
            { it.ended(checkNotNull(it.session)) },
            { it.signedOut(checkNotNull(it.session)) },
            { it.signedIn(first) },
            { file.writeText("damaged").also { start() } },
        )
        for (end in ways) {
            val sessions = start().apply { signedIn(first) }
            val used = checkNotNull(sessions.session)
            val kept = checkNotNull(sessions.keepFile(used, checkNotNull(sessions.newFile(used)), "1.pdf"))
            assertTrue(kept.isFile)
            end(sessions)
            assertFalse(kept.exists())
        }
    }

    @Test
    fun `a file that arrives after its sign-in ended isn't kept`() {
        val sessions = start().apply { signedIn(first) }
        val old = checkNotNull(sessions.session)
        val new = checkNotNull(sessions.newFile(old))
        sessions.signedOut(old)
        sessions.signedIn(first)
        assertNull(sessions.keepFile(old, new, "1.pdf"))
        assertNull(sessions.newFile(old))
        assertEquals(emptyList<File>(), opened.listFiles().orEmpty().toList())
    }

    @Test
    fun `printing a session or its state shows no cookie`() {
        val sessions = start().apply { signedIn(mapOf("a-name" to "a-token")) }
        for (text in listOf(sessions.session.toString(), sessions.state.value.toString())) {
            assertFalse(text, text.contains("a-token") || text.contains("a-name"))
        }
    }
}
