package dev.piragenth.coursemanager.ui.courses

import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The list of Courses. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class CoursesTest : OpenedApp() {
    private fun open(change: (String) -> String = { it }) {
        openHome(change = change)
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
    }

    @Test
    fun `Courses stand under their Semester, the current one first`() {
        open { it.replace("\"isCurrent\": true", "\"isCurrent\": was").replace("\"isCurrent\": false", "\"isCurrent\": true").replace("\"isCurrent\": was", "\"isCurrent\": false") }
        assertEquals(listOf("Courses", "Short course", "Semester 1", "Archived (2)"), headings())
        assertEquals(listOf("EX2011 Example Course 1 Practical", "Practical of EX2010", "Dr Example"), sentence("EX2011 Example Course 1 Practical"))
        assertEquals(listOf("EX2070 Example Course 7"), sentence("EX2070 Example Course 7"))
    }

    @Test
    fun `Archived opens and closes, with archived Courses and those of an archived Semester`() {
        open()
        assertFalse(there("EX2080"))
        tap("Archived (2)")
        waitFor("EX2080")
        assertEquals(listOf("EX2080 Example Course 8", "Semester 1"), sentence("EX2080 Example Course 8"))
        assertEquals(listOf("EX1090 Example Course 9", "Last Semester"), sentence("EX1090 Example Course 9"))
        tap("Archived (2)")
        screen.waitUntil(WAIT) { !there("EX2080") }
    }

    @Test
    fun `an empty account, and one with only archived Courses`() {
        server.signedIn()
        show()
        waitFor("Nothing due")
        screen.openFromMore("Courses")
        waitFor("No Courses yet.")
        assertFalse(there("Archived"))
        screen.onNodeWithText("Add a Course on the website").performClick()
        assertEquals("/courses", openedPage())
    }

    @Test
    fun `with only archived Courses it says so, and has them`() {
        server.fullAccount { it.replace("\"archivedAt\": null", "\"archivedAt\": \"2026-10-30T03:30:00.000Z\"") }
        server.signedIn()
        show()
        waitFor("Overdue")
        screen.openFromMore("Courses")
        waitFor("No Courses yet.")
        assertTrue(there("Archived (10)"))
    }

    @Test
    fun `offline from the saved copy it asks for a connection`() {
        openOffline()
        screen.openFromMore("Courses")
        waitFor("Connect to see your Courses.")
        assertFalse(there("EX2010"))
    }

    @Test
    fun `an unknown colour and a new field don't matter`() {
        open { it.replace("\"colour\": \"cyan\"", "\"colour\": \"gold\", \"credits\": 3") }
        assertTrue(there("EX2011 Example Course 1 Practical"))
    }
}
