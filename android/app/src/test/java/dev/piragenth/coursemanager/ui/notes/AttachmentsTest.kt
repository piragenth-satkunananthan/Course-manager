package dev.piragenth.coursemanager.ui.notes

import android.app.Activity
import android.content.ClipData
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.PretendServer.Companion.NOTE
import dev.piragenth.coursemanager.PretendServer.Companion.PDF
import dev.piragenth.coursemanager.PretendServer.Companion.note
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.courses.COURSE
import dev.piragenth.coursemanager.ui.courses.COURSES_LIST
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import mockwebserver3.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Adding files to a Note with the phone's own picker, and deleting them. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class AttachmentsTest : OpenedApp() {
    private fun open() {
        openHome { it.replace("Trees, part 1.pdf", "Old name.pdf") } // so the reply's own name shows that it was added
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        waitFor("Week 5: Trees")
        tap("Week 5: Trees")
        waitForScreen(dev.piragenth.coursemanager.ui.notes.NOTE)
    }

    private fun file(name: String, size: Long? = null, read: () -> InputStream) = FilesApp.file(name, size, read)

    private fun file(name: String, bytes: ByteArray) = file(name, bytes.size.toLong()) { ByteArrayInputStream(bytes) }

    private fun pick(vararg files: Uri): Intent {
        tap("Add Attachment")
        return screen.activity.choose(*files)
    }

    private fun stored(status: Int = 201) = server.other.enqueue(server.page(status, ""))

    private fun sent(): RecordedRequest = checkNotNull(server.other.takeRequest(5, TimeUnit.SECONDS)) { "nothing was put in storage" }

    private fun gone(text: String) = screen.waitUntil("\"$text\" goes", WAIT) {
        screen.waitForIdle()
        !there(text)
    }

    @Test
    fun `a file goes straight to storage, without the session, and is on the Note once the server has checked it`() {
        open()
        server.answer(server.ticket())
        stored()
        server.answer(200, example("attachment"))
        val asked = pick(file("Trees, part 2.pdf", "%PDF-".toByteArray()))
        waitFor("Trees, part 1.pdf")
        gone("Trees, part 2.pdf") // the row of the one on its way

        assertEquals(Intent.ACTION_OPEN_DOCUMENT, asked.action)
        assertTrue(asked.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))
        assertTrue("application/pdf" in asked.getStringArrayExtra(Intent.EXTRA_MIME_TYPES)!!)
        val ask = server.request()
        assertEquals("POST /api/v1/notes/$NOTE/attachments", "${ask.method} ${ask.target}")
        assertEquals(Json.parseToJsonElement(example("attachment-request")), Json.parseToJsonElement(ask.body!!.utf8()))
        val put = sent()
        assertEquals("PUT /upload?sp=c&sig=a%2Bb%3D", "${put.method} ${put.target}")
        assertEquals("%PDF-", put.body!!.utf8())
        assertEquals("BlockBlob", put.headers["x-ms-blob-type"])
        assertEquals("5", put.headers["Content-Length"])
        assertNull(put.headers["Cookie"])
        assertEquals("/api/v1/attachments/$PDF/complete", server.request().target)
        assertFalse("listed twice", there("Old name.pdf"))
    }

    @Test
    fun `what the website refuses is refused in its words, and the next file still goes`() {
        open()
        server.answer(server.ticket())
        stored()
        server.answer(200, example("attachment"))
        val big = file("Film.pdf", 21L * 1024 * 1024) { throw IOException("not read") }
        val secretlyBig = file("Endless.pdf") { object : InputStream() { // its app doesn't say how big it is
            override fun read() = 1
            override fun read(b: ByteArray, off: Int, len: Int) = len
        } }
        pick(file("Notes.zip", byteArrayOf(1)), big, secretlyBig, file("Empty.pdf", byteArrayOf()), file("Good.PDF", byteArrayOf(1)))
        waitFor("Trees, part 1.pdf")
        assertEquals(1, screen.onAllNodes(hasText("Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added")).fetchSemanticsNodes().size)
        assertEquals(3, screen.onAllNodes(hasText("Attachments must be 20 MB or smaller")).fetchSemanticsNodes().size)
        assertFalse(there("Retry"))
        assertTrue("Good.PDF" in server.request().body!!.utf8())
        repeat(4) { screen.onAllNodes(hasText("Dismiss") and hasClickAction())[0].performClick() }
        gone("Film.pdf")
    }

    @Test
    fun `the server's own reason is shown`() {
        open()
        server.answer(server.ticket())
        stored()
        server.answer(400, example("attachment-refused").replace(Regex("\"file\": \"[^\"]*\""), "\"file\": \"This file isn't a real PDF file\""))
        pick(file("Fake.pdf", byteArrayOf(1)))
        waitFor("This file isn't a real PDF file")
    }

    @Test
    fun `when storage can't be reached, Retry sends it again from the start`() {
        open()
        server.answer(server.ticket())
        stored(503)
        pick(file("Part 2.pdf", byteArrayOf(1, 2)))
        waitFor("Couldn't add the Attachment. Check your connection and try again.")
        server.answer(server.ticket())
        stored()
        server.answer(200, example("attachment"))
        tap("Retry")
        waitFor("Trees, part 1.pdf")
        repeat(2) { assertEquals(2L, sent().bodySize) }
    }

    @Test
    fun `when only the last answer is lost, Retry doesn't send the file twice`() {
        open()
        server.answer(server.ticket())
        stored()
        server.answer(server.lostConnection())
        pick(file("Part 2.pdf", byteArrayOf(1, 2)))
        waitFor("Couldn't add the Attachment.")
        server.answer(200, example("attachment"))
        tap("Retry")
        waitFor("Trees, part 1.pdf")
        assertEquals(1, server.other.requestCount)
        val targets = List(3) { server.request().target }
        assertEquals(listOf("/api/v1/notes/$NOTE/attachments", "/api/v1/attachments/$PDF/complete", "/api/v1/attachments/$PDF/complete"), targets)
    }

    @Test
    fun `a file the phone can't read says so, also halfway`() {
        open()
        pick(file("Locked.pdf") { throw SecurityException("no access any more") })
        waitFor("The phone couldn't read this file.")
        tap("Dismiss")
        gone("Locked.pdf")
        pick(Uri.parse("content://${FilesApp.NAME}/unknown")) // its app fails when asked for the name
        waitFor("Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added")
        tap("Dismiss")
        gone("unknown")
        pick(file("Broken.pdf") { throw IllegalStateException("that app has a mistake") })
        waitFor("The phone couldn't read this file.")
        tap("Dismiss")
        gone("Broken.pdf")
        server.answer(server.ticket())
        var times = 0
        pick(file("Shrinks.pdf") { ByteArrayInputStream(ByteArray(if (times++ == 0) 5 else 2)) })
        waitFor("The phone couldn't read this file.")
    }

    @Test
    fun `leaving while a file is on its way asks first`() {
        open()
        server.answer(server.page(201, example("attachment-ticket"), delayMs = 3_000))
        pick(file("Part 2.pdf", byteArrayOf(1)))
        screen.waitUntil("it is on its way", WAIT) { screen.onAllNodes(androidx.compose.ui.test.hasContentDescription("Adding Part 2.pdf")).fetchSemanticsNodes().isNotEmpty() }
        back()
        waitFor("Stop adding Attachments?")
        tap("Keep adding")
        assertTrue(shows(dev.piragenth.coursemanager.ui.notes.NOTE))
        screen.onNodeWithContentDescription("Back").performClick()
        tap("Stop")
        waitForScreen(COURSE)
        assertEquals(0, server.other.requestCount)
    }

    private fun delete() {
        screen.onNodeWithContentDescription("Actions for Lab answers.docx").performClick()
        tap("Delete")
        waitFor("Delete Lab answers.docx?")
        assertTrue(there("The Attachment is deleted. It can't be undone."))
        screen.onNode(hasText("Delete") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
    }

    @Test
    fun `an Attachment is deleted after a question, also when it was gone already`() {
        open()
        server.answer(500, "oops")
        delete()
        waitFor("Couldn't delete the Attachment. Try again.")
        assertTrue(there("Lab answers.docx"))
        server.answer(404, example("attachment-gone"))
        delete()
        waitFor("Deleted Lab answers.docx")
        screen.waitUntil("its row goes", WAIT) { screen.onAllNodes(hasText("Lab answers.docx") and hasClickAction()).fetchSemanticsNodes().isEmpty() }
        assertEquals("DELETE", server.request().method)
    }

    @Test
    fun `an answer from before a change doesn't take it back`() {
        open()
        server.pages[note(NOTE)] = server.page(200, example("note"), delayMs = 1_000)
        val before = asked(note(NOTE))
        screen.onNodeWithContentDescription("Refresh").performClick()
        screen.waitUntil("asked", WAIT) { asked(note(NOTE)) > before }
        server.pages[note(NOTE)] = server.page(200, example("note").replace("Lab answers.docx", "Gone.docx").replace("Marks.xlsx", "Newest.xlsx"))
        server.answer(204, "")
        delete()
        waitFor("Newest.xlsx") // it asked again
        assertEquals(before + 2, asked(note(NOTE)))
    }
}

/** The phone's picker gives back [files], or nothing. Returns what the app asked it. */
fun ComponentActivity.choose(vararg files: Uri): Intent {
    val asked = shadowOf(this).nextStartedActivityForResult.intent
    val chosen = Intent()
    if (files.isNotEmpty()) chosen.clipData = ClipData.newRawUri("", files.first()).apply { files.drop(1).forEach { addItem(ClipData.Item(it)) } }
    runOnUiThread { shadowOf(this).receiveResult(asked, if (files.isEmpty()) Activity.RESULT_CANCELED else Activity.RESULT_OK, chosen) }
    return asked
}

/** Another app's files: their names and sizes. */
class FilesApp : ContentProvider() {
    override fun onCreate() = true

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor {
        val (name, size) = about.getValue(uri)
        return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf<Any?>(name, size)) }
    }

    override fun getType(uri: Uri): String? = null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0

    companion object {
        const val NAME = "files.example"
        private val about = mutableMapOf<Uri, Pair<String, Long?>>()

        /** A file to choose: [read] is what its app does when it is opened. */
        fun file(name: String, size: Long?, read: () -> InputStream): Uri {
            Robolectric.buildContentProvider(FilesApp::class.java).create(NAME)
            val address = Uri.parse("content://$NAME/${about.size}")
            about[address] = name to size
            shadowOf(RuntimeEnvironment.getApplication().contentResolver).registerInputStreamSupplier(address) { read() }
            return address
        }
    }
}
