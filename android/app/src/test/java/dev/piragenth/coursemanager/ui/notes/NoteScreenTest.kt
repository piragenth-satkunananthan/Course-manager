package dev.piragenth.coursemanager.ui.notes

import android.content.Intent
import android.os.Bundle
import android.os.Parcel
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performFirstLinkClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.style.TextDecoration
import androidx.lifecycle.Lifecycle
import androidx.test.platform.app.InstrumentationRegistry
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.PRACTICAL
import dev.piragenth.coursemanager.PretendServer.Companion.note
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.courses.COURSE
import dev.piragenth.coursemanager.ui.courses.COURSES_LIST
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowToast

/** Reading one Note, from its Course's page. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class NoteScreenTest : OpenedApp() {
    private fun openCourse(change: (String) -> String = { it }) {
        openHome(change = change)
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        waitFor("Week 5: Trees")
    }

    private fun open(change: (String) -> String = { it }) {
        openCourse(change)
        tap("Week 5: Trees")
        waitForScreen(NOTE)
    }

    private fun refresh() = screen.onNodeWithContentDescription("Refresh").performClick()

    private fun withBody(blocks: String) = { reply: String ->
        val from = reply.indexOf("\"body\": {")
        if (from < 0) reply else reply.replaceRange(from, reply.indexOf("\"version\"", from), "\"body\": {\"type\":\"doc\",\"content\":[$blocks]},\n  ")
    }

    @Test
    fun `a Course's Note shows its title, text and Attachments`() {
        open()
        assertEquals(listOf("EX2011", "Week 5: Trees", "What a tree is", "Kinds", "Attachments"), headings())
        for (text in listOf("A tree has nodes and edges.", "மரம் is Tamil for tree 🌳", "Used by most databases.", "def depth(node):", "Exam: old rule", "Edit on the website")) assertTrue(text, there(text))
        assertEquals(listOf("1.", "Height"), sentence("Height"))
        assertEquals(listOf("Binary"), sentence("Binary")) // no "bullet" for TalkBack
        assertEquals(listOf("Trees, part 1.pdf", "PDF · 2.1 MB · 19 Nov · from Example Sender"), sentence("Trees, part 1.pdf"))
        assertEquals(listOf("Lab answers.docx", "Word · 18 KB · 19 Nov"), sentence("Lab answers.docx"))
        assertEquals(listOf("Marks.xlsx", "Excel · 1 KB · 19 Nov"), sentence("Marks.xlsx"))
        assertEquals(listOf("மரங்கள் \"Trees\".pptx", "PowerPoint · 20.0 MB · 19 Nov"), sentence("மரங்கள் \"Trees\".pptx"))
        assertEquals(listOf("Whiteboard.PNG", "Photo · 1 KB · 19 Nov"), sentence("Whiteboard.PNG"))
    }

    @Test
    fun `a type the app doesn't know gets no word`() {
        open { it.replace("\"image/png\"", "\"image/webp\"") }
        assertEquals(listOf("Whiteboard.PNG", "1 KB · 19 Nov"), sentence("Whiteboard.PNG"))
    }

    @Test
    fun `a struck link is both struck and underlined`() {
        open()
        val text = screen.onNodeWithText("Exam: old rule").fetchSemanticsNode().config[SemanticsProperties.Text].single()
        val lines = text.spanStyles.filter { it.start == 6 }.mapNotNull { it.item.textDecoration }
        assertEquals(listOf(TextDecoration.combine(listOf(TextDecoration.Underline, TextDecoration.LineThrough))), lines.distinct())
    }

    @Test
    fun `a link opens exactly its address, and one to write to opens the mail app`() {
        open()
        val row = screen.onNodeWithText("Read the chapter", substring = true)
        row.performFirstLinkClick()
        shadowOf(screen.activity).nextStartedActivity.let { assertEquals(Intent.ACTION_VIEW to "https://example.com/trees?part=1&all=yes", it.action to it.dataString) }
        assertEquals("one link, though a part of it is bold", 2, row.fetchSemanticsNode().config[SemanticsProperties.Text].single().let { it.getLinkAnnotations(0, it.length).size })
        row.performFirstLinkClick { (it.item as LinkAnnotation.Url).url.startsWith("mailto") }
        shadowOf(screen.activity).nextStartedActivity.let { assertEquals(Intent.ACTION_SENDTO to "mailto:lecturer@example.com", it.action to it.dataString) }
    }

    @Test
    fun `with no app for a link it says so`() {
        open()
        shadowOf(RuntimeEnvironment.getApplication()).checkActivities(true)
        screen.onNodeWithText("Read the chapter", substring = true).performFirstLinkClick()
        assertEquals("No app on this phone can open this link", ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun `nothing in a Note can be edited here, and the website opens that Note`() {
        open()
        assertEquals(0, screen.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.SetText)).fetchSemanticsNodes().size)
        tap("Edit on the website")
        assertEquals("/courses/$PRACTICAL/notes/${PretendServer.NOTE}", openedPage())
    }

    @Test
    fun `an empty Note says so, and one without Attachments`() {
        open { withBody("""{"type":"paragraph"}""")(it).replace(Regex("\"attachments\": \\[[\\s\\S]*]"), "\"attachments\": []") }
        assertTrue(there("This Note is empty."))
        assertTrue(there("No Attachments yet."))
    }

    @Test
    fun `a block of a later version says that something is missing`() {
        open(withBody("""{"type":"paragraph","content":[{"type":"text","text":"before"}]},{"type":"image","attrs":{"src":"x"}}"""))
        assertTrue(there("before"))
        assertTrue(there("The app can't show something here. Open this Note on the website to see it."))
    }

    @Test
    fun `without a connection it says that Notes aren't kept, and can try again`() {
        openCourse()
        server.pages[note(PretendServer.NOTE)] = server.lostConnection()
        tap("Week 5: Trees")
        waitFor("Notes aren't kept on this phone. Connect to read them.")
        server.pages[note(PretendServer.NOTE)] = server.page(200, example("note"))
        tap("Try again")
        waitFor("What a tree is")
    }

    @Test
    fun `an error of the server, and an answer it can't read`() {
        openCourse()
        server.pages[note(PretendServer.NOTE)] = server.page(500)
        tap("Week 5: Trees")
        waitFor("Something went wrong. Try again.")
        server.pages[note(PretendServer.NOTE)] = server.page(200, example("note").replace("\"attachments\"", "\"files\""))
        tap("Try again")
        screen.waitForIdle()
        waitFor("Something went wrong. Try again.")
        assertFalse(there("No Attachments yet."))
    }

    @Test
    fun `one that couldn't refresh stays and says so, and one deleted meanwhile goes`() {
        open()
        server.pages[note(PretendServer.NOTE)] = server.page(500)
        refresh()
        waitFor("Couldn't refresh. Last updated Thu 19 Nov, 10:30.")
        assertTrue(there("What a tree is"))
        server.pages[note(PretendServer.NOTE)] = server.page(404, """{"error":{"code":"NOT_FOUND","message":"x"}}""")
        refresh()
        waitFor("This Note isn't there any more.")
        assertFalse(there("What a tree is"))
        assertFalse(there("Try again"))
    }

    @Test
    fun `it is read again when the app is back after a minute, and not before`() {
        open()
        fun leaveFor(seconds: Long) {
            screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
            server.clock.now = server.clock.now.plusSeconds(seconds)
            screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
            screen.waitForIdle()
        }
        leaveFor(30)
        assertEquals(1, asked(note(PretendServer.NOTE)))
        server.pages[note(PretendServer.NOTE)] = server.page(200, example("note").replace("What a tree is", "What a forest is"))
        leaveFor(31)
        waitFor("What a forest is")
        assertEquals(2, asked(note(PretendServer.NOTE)))
    }

    @Test
    fun `Back goes to the Course`() {
        open()
        screen.onNodeWithContentDescription("Back").performClick()
        waitForScreen(COURSE)
        assertFalse(shows(NOTE))
    }

    @Test
    fun `the biggest Note opens and scrolls to its end`() {
        val much = "word ".repeat(100_000)
        openHome(change = withBody("""{"type":"paragraph","content":[{"type":"text","text":"$much"}]}"""))
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        waitFor("Week 5: Trees")
        tap("Week 5: Trees")
        waitForScreen(NOTE)
        screen.onNode(hasTestTag(NOTE) and hasScrollToNodeAction()).performScrollToIndex(200)
        screen.waitForIdle()
        assertTrue(there("word word"))
        screen.onNodeWithTag(NOTE).performScrollToNode(hasText("Whiteboard.PNG"))
    }

    @Test
    fun `nothing of a Note is on the phone's disk or in what Android saves of the screen`() {
        open()
        screen.waitUntil(WAIT) { server.copyFile.exists() }
        val state = Bundle()
        screen.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(screen.activity, state) }
        val parcel = Parcel.obtain().apply { writeBundle(state) }
        val bytes = parcel.marshall()
        parcel.recycle()
        assertTrue("the open Note isn't in it", listOf(Charsets.UTF_8, Charsets.UTF_16LE).any { PretendServer.NOTE in bytes.toString(it) })
        val saved = server.savedFiles.map { it.readText() } + bytes.toString(Charsets.UTF_8) + bytes.toString(Charsets.UTF_16LE)
        for (secret in listOf("Week 5", "tree", "Trees", "example.com", "Example Sender", "Lab answers")) for (text in saved) assertFalse(secret, text.contains(secret))
        assertNull(shadowOf(screen.activity).nextStartedActivity)
        assertEquals(emptyList<File>(), server.openedFiles)
    }
}
