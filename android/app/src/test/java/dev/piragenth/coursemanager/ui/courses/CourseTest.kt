package dev.piragenth.coursemanager.ui.courses

import android.os.Bundle
import android.os.Parcel
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.test.platform.app.InstrumentationRegistry
import dev.piragenth.coursemanager.PretendServer.Companion.PRACTICAL
import dev.piragenth.coursemanager.PretendServer.Companion.classes
import dev.piragenth.coursemanager.PretendServer.Companion.notes
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** One Course's page. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class CourseTest : OpenedApp() {
    private fun open(name: String = "EX2011 Example Course 1 Practical", change: (String) -> String = { it }) {
        openHome(change = change)
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        if (!there(name)) screen.onNode(hasText("Archived", substring = true) and hasClickAction()).performClick()
        waitFor(name)
        tap(name)
        waitForScreen(COURSE)
    }

    @Test
    fun `details, weekly classes, Deadlines and Notes, in the website's words`() {
        open()
        waitFor("Week 5: Trees")
        assertEquals(listOf("Course", "EX2011 Example Course 1 Practical", "Weekly classes", "Deadlines", "Notes"), headings())
        assertEquals(listOf("Lecturer", "Dr Example"), sentence("Lecturer"))
        assertEquals(listOf("Session Group", "Group A"), sentence("Session Group"))
        assertEquals(listOf("Nicknames", "example lab, practical 1"), sentence("Nicknames"))
        assertEquals(listOf("Monday 14:00 to 15:00 Tutorial", "until 11 Sept"), sentence("Monday 14:00 to 15:00 Tutorial"))
        assertEquals(
            listOf("Tuesday 13:00 to 15:00 Lab", "Every 2 weeks from week 2 · from 14 Sept until 2 Oct · Lab 3 · Group A"),
            sentence("Tuesday 13:00 to 15:00 Lab"),
        )
        assertEquals(listOf("Wednesday 13:00 to 15:00 Lab", "Group C", "Other Session Group"), sentence("Wednesday 13:00 to 15:00 Lab"))
        assertTrue(there("No Deadlines for EX2011."))
        assertEquals(listOf("From WhatsApp", "WhatsApp · 9 Nov"), sentence("From WhatsApp"))
        assertEquals(listOf("Week 5: Trees", "5 Attachments · 18 Nov"), sentence("Week 5: Trees"))
    }

    @Test
    fun `what else a weekly class and a Note can say`() {
        open {
            it.replace("\"effectiveUntil\": \"2026-10-02\"", "\"effectiveUntil\": \"2026-09-01\"")
                .replace("\"repeatEveryWeeks\": 2,\n    \"startsWeek\": 2", "\"repeatEveryWeeks\": 1,\n    \"startsWeek\": 3")
                .replace("\"attachmentCount\": 5", "\"attachmentCount\": 1")
        }
        waitFor("Week 5: Trees")
        assertEquals("From week 3 · replaced before it started · Lab 3 · Group A", sentence("Tuesday 13:00 to 15:00 Lab")[1])
        assertEquals(listOf("Week 5: Trees", "1 Attachment · 18 Nov"), sentence("Week 5: Trees"))
    }

    @Test
    fun `a weekday or a kind the app doesn't know is no crash`() {
        open { it.replace("\"weekday\": 3", "\"weekday\": 8").replace("\"kind\": \"tutorial\"", "\"kind\": \"guest_talk\"") }
        waitFor("Week 5: Trees")
        assertEquals("13:00 to 15:00 Lab", sentence("Other Session Group").first())
        assertTrue(there("Monday 14:00 to 15:00 Guest talk"))
    }

    @Test
    fun `the links open that Course's pages of the website`() {
        open()
        waitFor("Week 5: Trees")
        tap("Edit on the website")
        assertEquals("/courses/$PRACTICAL", openedPage())
        tap("Open Notes on the website")
        assertEquals("/courses/$PRACTICAL/notes", openedPage())
    }

    @Test
    fun `its Deadlines open and tick as everywhere, and a submitted one goes`() {
        open("EX2020 Example Course 2")
        waitFor("Group report")
        assertTrue(there("Reading summary"))
        assertFalse(there("CA test 0")) // held already
        server.answer(200, example("assignment-status"))
        // The page may still be loading: then the app asks again, and the server knows of the tick.
        val all = Json.parseToJsonElement(example("assignments")).jsonArray
        val ticked = Json.parseToJsonElement(example("assignment-status")).jsonObject
        server.pages["/api/v1/assignments"] = server.page(200, JsonArray(all.map { if (it.jsonObject["id"] == ticked["id"]) ticked else it }).toString())
        screen.onNodeWithContentDescription("Mark Group report submitted").performClick()
        waitFor("Marked Group report submitted")
        screen.waitUntil(WAIT) { screen.onAllNodes(hasText("Group report")).fetchSemanticsNodes().isEmpty() }
        tap("Reading summary")
        waitFor("Status")
    }

    @Test
    fun `an archived Course shows everything, with nothing to tick`() {
        open("EX1090 Example Course 9")
        waitFor("Of an archived Semester")
        assertTrue(there("Archived"))
        assertEquals(listOf("Exam of an archived Semester", "Exam · Date TBA"), sentence("Exam of an archived Semester"))
        assertEquals(listOf("Of an archived Semester", "Assignment · Wed 10 Jun 2026"), sentence("Of an archived Semester"))
        assertFalse(there("Overdue"))
        screen.onNodeWithContentDescription("Mark Of an archived Semester submitted").assertDoesNotExist()
    }

    @Test
    fun `while classes and Notes load, it doesn't say there are none`() {
        openHome()
        for (path in listOf(classes(PRACTICAL), notes(PRACTICAL))) server.pages[path] = server.page(200, "[]", delayMs = 1000)
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        assertFalse(there("No weekly classes yet.") || there("No Notes yet."))
        assertTrue(there("Loading"))
        waitFor("No weekly classes yet.")
        assertTrue(there("No Notes yet."))
    }

    @Test
    fun `one that failed keeps the Deadlines and says what is missing`() {
        val id = "00000000-0000-4000-8000-000000000102"
        server.pages[notes(id)] = server.page(500)
        open("EX2020 Example Course 2")
        waitFor("This couldn't be loaded. Try again.")
        assertTrue(there("Reading summary"))
        assertFalse(there("No Notes yet."))
    }

    @Test
    fun `names, lecturers, Nicknames and Note titles are nowhere on the phone's disk`() {
        open()
        waitFor("Week 5: Trees")
        screen.waitUntil(WAIT) { server.copyFile.exists() }
        val state = Bundle()
        screen.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(screen.activity, state) }
        val parcel = Parcel.obtain().apply { writeBundle(state) }
        val bytes = parcel.marshall()
        parcel.recycle()
        assertTrue("the open Course isn't in it", listOf(Charsets.UTF_8, Charsets.UTF_16LE).any { PRACTICAL in bytes.toString(it) })
        val saved = server.savedFiles.map { it.readText() } + bytes.toString(Charsets.UTF_8) + bytes.toString(Charsets.UTF_16LE)
        assertTrue(saved.any { it.contains("EX2011") })
        for (secret in listOf("Example Course 1", "Dr Example", "example lab", "Week 5: Trees", "Group C")) for (text in saved) assertFalse(secret, text.contains(secret))
    }
}
