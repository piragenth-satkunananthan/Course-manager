package dev.piragenth.coursemanager.ui.search

import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.text.font.FontWeight
import dev.piragenth.coursemanager.PretendServer.Companion.search
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.courses.COURSE
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class SearchTest : OpenedApp() {
    private val box get() = screen.onNode(hasSetTextAction())

    private fun find(words: String = "se") {
        openHome()
        screen.openFromMore("Search")
        waitForScreen(SEARCH_LIST)
        box.performTextInput(words)
    }

    @Test
    fun `four kinds with their counts, and what each result is`() {
        find()
        waitFor("Courses (10)")
        assertEquals(listOf("Search", "Courses (10)", "Assignments (2)", "Exams (2)", "Notes (1)"), headings())
        assertTrue(there("Course · Last Semester · Archived"))
        assertTrue(there("Note · EX2011 · 18 Nov"))
        assertTrue(there("Used by most databases."))
        assertTrue(there("Exam · "))
        assertTrue(there("Assignment · "))
    }

    @Test
    fun `it asks once the typing stops, and not for one letter`() {
        openHome()
        screen.openFromMore("Search")
        waitForScreen(SEARCH_LIST)
        box.performTextInput("s")
        waitFor("Type at least 2 characters.")
        box.performTextInput("e")
        waitFor("Courses (10)")
        assertEquals(listOf(search("se")), server.pagesRead.filter { "/search" in it })
        screen.onNodeWithContentDescription("Clear").performClick()
        screen.waitUntil(WAIT) { !there("Courses (10)") }
    }

    @Test
    fun `words are sent as they were typed`() {
        server.pages[search("lab+%26+%E0%AE%AE%3F")] = server.page(200, example("search-none"))
        find("lab & ம?")
        waitFor("No results for “lab & ம?”. Search looks at titles and Note text, not inside Attachments.")
    }

    @Test
    fun `results open in the app, and Back shows them again`() {
        find()
        waitFor("Notes (1)")
        tap("Week 5: Trees")
        waitFor("What a tree is")
        back()
        waitFor("Notes (1)")
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        back()
        waitFor("Notes (1)")
        assertEquals(1, server.pagesRead.count { "/search" in it })
    }

    @Test
    fun `it fails, and tries again`() {
        server.pages[search("zz")] = server.page(500)
        find("zz")
        waitFor("Something went wrong")
        server.pages[search("zz")] = server.page(200, example("search-none"))
        tap("Try again")
        waitFor("No results for “zz”")
    }

    @Test
    fun `offline it says that it needs a connection`() {
        openOffline()
        screen.openFromMore("Search")
        waitForScreen(SEARCH_LIST)
        box.performTextInput("se")
        waitFor("Search needs a connection.")
    }

    @Test
    fun `the last words win`() {
        server.pages[search("slow")] = server.page(200, example("search"), delayMs = 1500)
        server.pages[search("fast")] = server.page(200, example("search-none"))
        find("slow")
        screen.waitUntil(WAIT) {
            screen.waitForIdle()
            asked(search("slow")) == 1
        }
        box.performTextReplacement("fast")
        waitFor("No results for “fast”")
        Thread.sleep(1600)
        screen.waitForIdle()
        assertFalse(there("Courses (10)"))
    }

    @Test
    fun `the words that were looked for are bold`() {
        val text = matches("tree a.b")("Trees, A.B and axb")
        assertEquals(listOf("Tree", "A.B"), text.spanStyles.filter { it.item.fontWeight == FontWeight.Bold }.map { text.substring(it.start, it.end) })
    }
}
