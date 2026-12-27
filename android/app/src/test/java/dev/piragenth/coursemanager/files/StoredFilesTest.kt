package dev.piragenth.coursemanager.files

import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.CLASS_FILE
import dev.piragenth.coursemanager.PretendServer.Companion.PDF
import dev.piragenth.coursemanager.PretendServer.Companion.attachment
import dev.piragenth.coursemanager.session.SavedCopyStore
import dev.piragenth.coursemanager.session.SessionStore
import dev.piragenth.coursemanager.session.Sessions
import dev.piragenth.coursemanager.waitUntil
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.random.Random
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.SocketEffect
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Fetching a file: our server says where it is, and [PretendServer.other] stands in for the storage. */
@RunWith(RobolectricTestRunner::class)
class StoredFilesTest {
    @get:Rule
    val server = PretendServer()

    @get:Rule
    val folder = TemporaryFolder()

    private val bytes = Random(1).nextBytes(300_000)
    private val pdf = StoredFile(FileKind.Attachment, PDF, "Trees, part 1.pdf")

    private fun start() {
        server.signedIn()
        server.pages[attachment(PDF)] = server.link()
    }

    private fun fetch(file: StoredFile = pdf, percent: (Int) -> Unit = {}) = runBlocking { server.parts.files.fetch(file, percent) }

    private fun ready(file: StoredFile = pdf) = (fetch(file) as Fetched.Ready).file

    private fun asked() = server.pagesRead.count { it == attachment(PDF) }

    private fun refuse(status: Int) = server.other.enqueue(server.page(status))

    @Test
    fun `the file is fetched whole, without the session, our Origin or a cookie`() {
        start()
        server.sendFile(bytes) { addHeader("Set-Cookie", "theirs=1") }
        val percents = mutableListOf<Int>()
        val file = (fetch { percents += it } as Fetched.Ready).file
        assertArrayEquals(bytes, file.readBytes())
        assertEquals("$PDF.pdf", file.name)
        assertEquals(100, percents.last())
        assertEquals(percents.sorted().distinct(), percents)
        val sent = server.other.takeRequest()
        assertEquals("GET /files/1?sp=r&sig=a%2Bb%3D", "${sent.method} ${sent.target}")
        for (header in listOf("Cookie", "Origin", "Authorization", "Referer")) assertNull(header, sent.headers[header])
    }

    @Test
    fun `a Class File has its own route`() {
        server.signedIn()
        server.pages[CLASS_FILE] = server.link()
        server.sendFile(bytes)
        assertArrayEquals(bytes, ready(StoredFile(FileKind.ClassFile, "00000000-0000-4000-8000-000000000801", "Example dates.pdf")).readBytes())
    }

    @Test
    fun `the second time only the link is asked for`() {
        start()
        server.sendFile(bytes)
        ready()
        assertArrayEquals(bytes, ready().readBytes())
        assertEquals(2, asked())
        assertEquals(1, server.other.requestCount)
    }

    @Test
    fun `a file Android removed is fetched again`() {
        start()
        server.sendFile(bytes)
        ready().delete()
        server.sendFile(bytes)
        assertArrayEquals(bytes, ready().readBytes())
    }

    @Test
    fun `a file deleted on the website doesn't open from the copy, and the copy goes`() {
        start()
        server.sendFile(bytes)
        ready()
        server.pages[attachment(PDF)] = server.page(404, """{"error":{"code":"NOT_FOUND","message":"x"}}""")
        assertEquals(Fetched.Gone, fetch())
        assertEquals(emptyList<File>(), server.openedFiles)
    }

    @Test
    fun `a link that ran out is asked for once more, and only once`() {
        start()
        refuse(403)
        server.sendFile(bytes)
        assertArrayEquals(bytes, ready().readBytes())
        assertEquals(2, asked())

        server.openedFiles.forEach { it.delete() }
        refuse(403)
        refuse(403)
        assertEquals(Fetched.Failed, fetch())
        assertEquals(4, asked())
        assertEquals(emptyList<File>(), server.openedFiles)
    }

    @Test
    fun `every way it can fail has its own answer, and leaves nothing`() {
        start()
        refuse(404)
        assertEquals(Fetched.Gone, fetch())
        refuse(500)
        assertEquals(Fetched.Failed, fetch())
        server.other.enqueue(server.page(302, "").newBuilder().addHeader("Location", server.other.url("/elsewhere")).build())
        assertEquals(Fetched.Failed, fetch())
        server.pages[attachment(PDF)] = server.page(500)
        assertEquals(Fetched.Failed, fetch())
        assertEquals("a redirect isn't followed", 3, server.other.requestCount)
        assertEquals(emptyList<File>(), server.openedFiles)
        server.disconnect()
        assertEquals(Fetched.NoConnection, fetch())
    }

    @Test
    fun `half a file is never kept`() {
        start()
        server.sendFile(bytes) { onResponseBody(SocketEffect.CloseSocket()) }
        assertEquals(Fetched.NoConnection, fetch())
        assertEquals(emptyList<File>(), server.openedFiles)
    }

    @Test
    fun `leaving stops the download and leaves nothing`() {
        start()
        server.sendFile(bytes, slowly)
        runBlocking {
            val job = launch(Dispatchers.Default) { server.parts.files.fetch(pdf) {} }
            waitUntil("it is on its way") { server.openedFiles.isNotEmpty() && server.other.requestCount == 1 }
            job.cancelAndJoin()
        }
        assertEquals(emptyList<File>(), server.openedFiles)
    }

    @Test
    fun `a download that ends after sign-out leaves nothing for the next Student`() {
        start()
        server.sendFile(bytes) { bodyDelay(5, TimeUnit.SECONDS) } // longer than a slow machine takes to sign out
        runBlocking {
            val result = async(Dispatchers.Default) { server.parts.files.fetch(pdf) {} }
            waitUntil("it is on its way") { server.other.requestCount == 1 }
            server.parts.sessions.signedOut(checkNotNull(server.parts.sessions.session))
            server.signedIn()
            assertNull(result.await())
        }
        assertEquals(emptyList<File>(), server.openedFiles)
    }

    @Test
    fun `signing out while the file arrives isn't taken for a full phone`() {
        start()
        server.sendFile(bytes)
        val sessions = server.parts.sessions
        val session = checkNotNull(sessions.session)
        var leaving: Thread? = null
        // Signing out erases the folder first, so there is no space to measure, and ends the session a moment later.
        val files = StoredFiles(server.parts.api, sessions, OpenedFiles(server.openedFolder), server.http, free = {
            val erasing = CountDownLatch(1)
            leaving = leaving ?: thread {
                synchronized(sessions) {
                    erasing.countDown()
                    Thread.sleep(300)
                    sessions.signedOut(session)
                }
            }.also { erasing.await() }
            0
        })
        assertNull(runBlocking { files.fetch(pdf) {} })
        leaving?.join()
        assertEquals(emptyList<File>(), server.openedFiles)
    }

    @Test
    fun `it is saved as its id, whatever the file is called`() {
        val names = mapOf(
            "../../session" to "1", "ம".repeat(200) + ".pdf" to "1.pdf", "no extension" to "1", "Whiteboard.PNG" to "1.png",
            "a.b/../c" to "1", "x.verylongextension" to "1", "x." to "1", "archive.tar.gz" to "1.gz",
        )
        for ((name, disk) in names) assertEquals(name, disk, StoredFile(FileKind.Attachment, "1", name).diskName)
        assertFalse(pdf.toString().contains("Trees"))
    }

    @Test
    fun `a full phone says so before it fetches, once our own older files are gone`() {
        start()
        server.sendFile(bytes)
        ready()
        server.pages[attachment("2")] = server.link()
        server.free = 1000
        server.sendFile(bytes)
        assertEquals(Fetched.NoSpace, fetch(StoredFile(FileKind.Attachment, "2", "2.pdf")))
        assertEquals("ours went first", emptyList<File>(), server.openedFiles)
        server.free = 300_000
        server.sendFile(bytes)
        assertTrue(ready(StoredFile(FileKind.Attachment, "2", "2.pdf")).isFile)
    }

    @Test
    fun `and it says so when no file can be made`() {
        val inTheWay = folder.newFile("files") // where the folder should be
        server.signedIn()
        server.pages[attachment(PDF)] = server.link()
        val kept = OpenedFiles(inTheWay)
        val sessions = Sessions(SessionStore(server.sessionFile, server.key), SavedCopyStore(server.copyFile), SessionStore(server.phoneFile, server.phoneKey), kept)
        sessions.load()
        val files = StoredFiles(server.parts.api, sessions, kept, server.http)
        assertEquals(Fetched.NoSpace, runBlocking { files.fetch(pdf) {} })
    }

    @Test
    fun `the oldest go when there is more than 100 MB, and the new one stays`() {
        val files = OpenedFiles(folder.root)
        fun keep(name: String, megabytes: Long, age: Long): File {
            val new = files.new()
            RandomAccessFile(new, "rw").use { it.setLength(megabytes * 1024 * 1024) }
            return checkNotNull(files.keep(new, name)).also { it.setLastModified(System.currentTimeMillis() - age * 60_000) }
        }
        keep("oldest", 40, 30)
        keep("older", 40, 20)
        keep("old", 15, 10)
        files.find("oldest") // opened again just now
        keep("new", 20, 0)
        assertEquals(setOf("oldest", "old", "new"), folder.root.list().orEmpty().toSet())
        keep("huge", 120, 0)
        assertEquals(setOf("huge"), folder.root.list().orEmpty().toSet())
    }

    private val slowly: MockResponse.Builder.() -> Unit = { throttleBody(1000, 100, TimeUnit.MILLISECONDS) }
}
