package dev.piragenth.coursemanager.files

import android.content.Intent
import android.provider.OpenableColumns
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.CLASS_FILE
import dev.piragenth.coursemanager.PretendServer.Companion.PDF
import dev.piragenth.coursemanager.PretendServer.Companion.attachment
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.activity.ACTIVITY_LIST
import dev.piragenth.coursemanager.ui.courses.COURSE
import dev.piragenth.coursemanager.ui.courses.COURSES_LIST
import dev.piragenth.coursemanager.ui.notes.NOTE
import java.io.File
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A tapped file, from the tap to the phone's own viewer. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class OpenFileTest : OpenedApp() {
    private val bytes = ByteArray(5000) { it.toByte() }
    private val tamil = "00000000-0000-4000-8000-000000000624"

    @Before
    fun links() {
        // FileProvider remembers an app's folders for as long as the app runs, and each test's app has others.
        val folders = FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }
        (folders.get(null) as MutableMap<*, *>).clear()
        for (path in listOf(attachment(PDF), attachment(tamil), CLASS_FILE)) server.pages[path] = server.link()
    }

    private fun openNote() {
        openHome()
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        waitFor("Week 5: Trees")
        tap("Week 5: Trees")
        waitForScreen(NOTE)
    }

    private fun openActivity() {
        openHome()
        tab("Activity")
        waitForScreen(ACTIVITY_LIST)
        waitFor("Read Example dates.pdf")
    }

    private fun viewer(): Intent {
        var started: Intent? = null
        screen.waitUntil("a viewer starts", WAIT) {
            screen.waitForIdle()
            started = shadowOf(screen.activity).nextStartedActivity
            started != null
        }
        return checkNotNull(started)
    }

    private fun waitForOpening() = screen.waitUntil("it is on its way", WAIT) { screen.onAllNodes(hasContentDescription("Opening…")).fetchSemanticsNodes().isNotEmpty() }

    /** What is on the disk now. The app's own work goes on meanwhile. */
    private fun untilFiles(done: List<File>.() -> Boolean) = screen.waitUntil(WAIT) {
        screen.waitForIdle()
        server.openedFiles.done()
    }

    private fun noViewer() = assertNull(shadowOf(screen.activity).nextStartedActivity)

    private fun Intent.name(): String = screen.activity.contentResolver.query(checkNotNull(data), arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)!!.use {
        it.moveToFirst()
        it.getString(0)
    }

    private fun Intent.read() = screen.activity.contentResolver.openInputStream(checkNotNull(data))!!.use { it.readBytes() }

    private fun goAway() = screen.activityRule.scenario.moveToState(Lifecycle.State.STARTED)

    private fun comeBack() = screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)

    @Test
    fun `an Attachment opens in a viewer that may only read it`() {
        openNote()
        server.sendFile(bytes)
        tap("Trees, part 1.pdf")
        val started = viewer()
        assertEquals(Intent.ACTION_VIEW, started.action)
        assertEquals("application/pdf", started.type)
        assertEquals("content", started.data?.scheme)
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, started.flags)
        assertEquals("Trees, part 1.pdf", started.name())
        assertArrayEquals(bytes, started.read())
        assertEquals(0, screen.onAllNodes(hasContentDescription("Opening…")).fetchSemanticsNodes().size)
    }

    @Test
    fun `its real name reaches the viewer, whatever it is`() {
        openNote()
        server.sendFile(bytes)
        tap("மரங்கள் \"Trees\".pptx")
        val started = viewer()
        assertEquals("மரங்கள் \"Trees\".pptx", started.name())
        assertEquals("application/vnd.openxmlformats-officedocument.presentationml.presentation", started.type)
    }

    @Test
    fun `a Class File opens from Activity, and one that is erased has no button`() {
        openActivity()
        assertEquals(1, screen.onAllNodes(hasText("Open file") and hasClickAction()).fetchSemanticsNodes().size)
        server.sendFile(bytes)
        tap("Open file")
        val started = viewer()
        assertEquals("Example dates.pdf", started.name())
        assertArrayEquals(bytes, started.read())
    }

    @Test
    fun `the photo a listed message was read from opens, and other messages have no button`() {
        val reason = "\"reason\": \"The month isn't written\","
        val example = example("activity")
        assertTrue(reason in example)
        openHome()
        val id = CLASS_FILE.removePrefix("/api/v1/class-files/").removeSuffix("/file")
        server.pages[PretendServer.activity("all")] = server.page(200, example.replace(reason, "$reason \"fileId\": \"$id\", \"fileName\": \"Photo.jpg\","))
        tab("Activity")
        waitFor("Open photo")
        assertEquals(1, screen.onAllNodes(hasText("Open photo") and hasClickAction()).fetchSemanticsNodes().size)
        server.sendFile(bytes)
        tap("Open photo")
        val started = viewer()
        assertEquals("Photo.jpg", started.name())
        assertEquals("image/jpeg", started.type)
        assertArrayEquals(bytes, started.read())
    }

    @Test
    fun `a double tap opens it once`() {
        openNote()
        server.sendFile(bytes) { bodyDelay(300, TimeUnit.MILLISECONDS) }
        tap("Trees, part 1.pdf")
        tap("Trees, part 1.pdf")
        viewer()
        screen.waitForIdle()
        noViewer()
        assertEquals(1, asked(attachment(PDF)))
        assertEquals(1, server.other.requestCount)
    }

    @Test
    fun `another tap wins, and the first is stopped`() {
        openNote()
        server.sendFile(bytes) { throttleBody(10, 100, TimeUnit.MILLISECONDS) }
        tap("Trees, part 1.pdf")
        untilFiles { isNotEmpty() && server.other.requestCount == 1 }
        server.sendFile(bytes)
        tap("மரங்கள் \"Trees\".pptx")
        assertEquals("மரங்கள் \"Trees\".pptx", viewer().name())
        untilFiles { map { it.name } == listOf("$tamil.pptx") }
        noViewer()
    }

    @Test
    fun `how far it is shows, and TalkBack hears it once`() {
        openNote()
        server.sendFile(ByteArray(1_000_000)) { throttleBody(150_000, 300, TimeUnit.MILLISECONDS) }
        tap("Trees, part 1.pdf")
        val said = { screen.onNodeWithContentDescription("Opening…").fetchSemanticsNode().config }
        waitForOpening()
        assertEquals(LiveRegionMode.Polite, said()[SemanticsProperties.LiveRegion])
        assertFalse(SemanticsProperties.Text in said())
        viewer()
    }

    @Test
    fun `a file that arrives while the app is behind another opens when it is back`() {
        openNote()
        server.sendFile(bytes) { bodyDelay(300, TimeUnit.MILLISECONDS) }
        tap("Trees, part 1.pdf")
        goAway()
        untilFiles { any { it.name == "$PDF.pdf" } }
        screen.waitForIdle()
        noViewer()
        comeBack()
        assertEquals("Trees, part 1.pdf", viewer().name())
    }

    @Test
    fun `a file that went before the viewer started is fetched again`() {
        openNote()
        server.sendFile(bytes) { bodyDelay(300, TimeUnit.MILLISECONDS) }
        tap("Trees, part 1.pdf")
        goAway()
        untilFiles { any { it.name == "$PDF.pdf" } }
        screen.waitForIdle()
        server.openedFiles.forEach(File::delete)
        server.sendFile(bytes)
        comeBack()
        assertArrayEquals(bytes, viewer().read())
        assertEquals(2, server.other.requestCount)
    }

    @Test
    fun `leaving the Note, or Activity, stops it`() {
        openNote()
        server.sendFile(bytes) { throttleBody(10, 100, TimeUnit.MILLISECONDS) }
        tap("Trees, part 1.pdf")
        untilFiles { isNotEmpty() }
        back()
        waitForScreen(COURSE)
        untilFiles { isEmpty() }
        noViewer()

        back()
        back()
        tab("Activity")
        waitFor("Read Example dates.pdf")
        server.sendFile(bytes) { throttleBody(10, 100, TimeUnit.MILLISECONDS) }
        tap("Open file")
        untilFiles { isNotEmpty() }
        tab("Deadlines")
        untilFiles { isEmpty() }
        noViewer()
    }

    @Test
    fun `a missing file says so, whether our server or the storage misses it`() {
        openNote()
        server.other.enqueue(server.page(404))
        tap("Trees, part 1.pdf")
        waitFor("Trees, part 1.pdf isn't there any more.")
        server.pages[attachment(tamil)] = server.page(404, """{"error":{"code":"NOT_FOUND","message":"x"}}""")
        tap("மரங்கள் \"Trees\".pptx")
        waitFor("மரங்கள் \"Trees\".pptx isn't there any more.")
        assertFalse("only under the last one", there("Trees, part 1.pdf isn't there"))
        noViewer()
    }

    @Test
    fun `a full phone says so, and a second tap works once there is space`() {
        openNote()
        server.free = 100
        server.sendFile(bytes)
        tap("Trees, part 1.pdf")
        waitFor("There isn't enough space on this phone for Trees, part 1.pdf. Free some space and try again.")
        server.free = Long.MAX_VALUE
        server.sendFile(bytes)
        tap("Trees, part 1.pdf")
        assertNotNull(viewer())
        assertFalse(there("There isn't enough space"))
    }

    @Test
    fun `no app for that type says so, and the file stays`() {
        openNote()
        val app = shadowOf(RuntimeEnvironment.getApplication())
        app.checkActivities(true)
        server.sendFile(bytes)
        tap("Trees, part 1.pdf")
        waitFor("No app on this phone can open Trees, part 1.pdf. Install one that can, or open it on the website.")
        app.checkActivities(false) // the Student installed one
        tap("Trees, part 1.pdf")
        viewer()
        assertEquals(1, server.other.requestCount)
    }

    @Test
    fun `no connection has its own sentence, read out, and a second tap works`() {
        openNote()
        server.pages[attachment(PDF)] = server.lostConnection()
        tap("Trees, part 1.pdf")
        val problem = "Couldn't get Trees, part 1.pdf. Check your connection and try again."
        waitFor(problem)
        assertEquals(LiveRegionMode.Assertive, screen.onNodeWithText(problem).fetchSemanticsNode().config[SemanticsProperties.LiveRegion])
        server.pages[attachment(PDF)] = server.page(500)
        tap("Trees, part 1.pdf")
        waitFor("Couldn't open Trees, part 1.pdf. Try again.")
        server.pages[attachment(PDF)] = server.link()
        server.sendFile(bytes)
        tap("Trees, part 1.pdf")
        assertNotNull(viewer())
    }

    @Test
    fun `sign out erases what was opened`() {
        openNote()
        server.sendFile(bytes)
        tap("Trees, part 1.pdf")
        viewer()
        assertTrue(server.openedFiles.isNotEmpty())
        server.parts.sessions.signedOut(checkNotNull(server.parts.sessions.session))
        waitFor("Sign in")
        assertEquals(emptyList<File>(), server.openedFiles)
    }
}
