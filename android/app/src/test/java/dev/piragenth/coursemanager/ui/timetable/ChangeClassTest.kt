package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.example
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Cancelling, moving and restoring one class, and extra classes. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class ChangeClassTest : ChangingClasses() {
    private fun pickTime(label: String, hour: String) {
        press(label)
        waitFor("OK")
        screen.onAllNodes(hasSetTextAction() and hasAnyAncestor(isDialog()) and hasText("1", substring = true))[0].performTextReplacement(hour)
        press("OK")
        waitFor("$hour:00")
    }

    private fun pickDate(date: String, shown: String) {
        press("Date (required)")
        waitFor("Cancel")
        screen.onNode(hasText(date, substring = true)).performClick()
        press("OK")
        waitFor(shown)
    }

    private fun openMove() {
        openTomorrow()
        press("Reschedule")
        waitFor("Reschedule EX2010 Tutorial")
    }

    /** As in class-move-request.json. */
    private fun move() {
        pickDate("Saturday, November 21, 2026", "Sat 21 Nov 2026")
        pickTime("Start (required)", "14")
        pickTime("End (required)", "15")
        field("Location").performTextReplacement("Hall 5")
    }

    private fun openExtra() {
        openTimetable()
        press("Add extra class")
        waitFor("Kind (required)")
    }

    /** As in class-extra-request.json. */
    private fun fillIn() {
        press("Course (required)")
        press("EX2010")
        press("Kind (required)")
        press("Lab")
        pickDate("Saturday, November 21, 2026", "Sat 21 Nov 2026")
        pickTime("Start (required)", "10")
        // The picker starts at 12:00.
        press("End (required)")
        waitFor("OK")
        press("OK")
        waitFor("12:00")
        field("Location").performTextReplacement("Lab 3")
    }

    /** The button under the form has the same word as the one that opens it, which is behind the form. */
    private fun saveExtra() = screen.onNode(hasText("Add extra class") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()

    @Test
    fun `cancelling sends the class and its day, and says so`() {
        openTomorrow()
        server.answer(201, example("class-cancel"))
        nowIs("status" to "cancelled", "sessionChangeId" to NEW, "sessionChangeVersion" to 1)
        press("Cancel this class")
        waitFor("EX2010 Tutorial cancelled on Fri 20 Nov")
        server.request().isFor("POST $CHANGES", json("class-cancel-request"))
        waitFor("Cancelled")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `a cancelled, a moved and an extra class can be restored or removed, each in the website's words`() {
        openTimetable()
        for ((name, button, id, says) in listOf(
            listOf("EX2040 Lab", "Restore class", "221", "EX2040 Lab is back on"),
            listOf("EX2050 Lecture", "Restore usual time", "222", "EX2050 Lecture is back at its usual time"),
            listOf("EX2070 Tutorial", "Remove extra session", "223", "Extra session removed"),
        )) {
            openClass(name)
            server.answer(server.page(204, ""))
            waitToTap(button)
            waitFor(says)
            server.request().isFor("DELETE $CHANGES/00000000-0000-4000-8000-000000000$id?expectedVersion=1", null)
        }
    }

    @Test
    fun `the buttons are the website's for each status, and none for one the app doesn't know`() {
        openTimetable { it.replace("\"status\": \"rescheduled\"", "\"status\": \"paused\"") }
        val all = listOf("Cancel this class", "Reschedule", "Restore class", "Reschedule instead", "Restore usual time", "Change new time", "Remove extra session", "Edit")
        for ((name, buttons) in mapOf(
            "EX2020 Tutorial" to listOf("Cancel this class", "Reschedule"),
            "EX2040 Lab" to listOf("Restore class", "Reschedule instead"),
            "EX2070 Tutorial" to listOf("Remove extra session", "Edit"),
            "EX2050 Lecture" to emptyList(),
        )) {
            openClass(name)
            assertEquals(name, buttons, all.filter { screen.onAllNodes(hasText(it)).fetchSemanticsNodes().isNotEmpty() })
            back()
            waitForNo("Edit on the website")
        }
    }

    @Test
    fun `rescheduling starts from the times now, and sends what was chosen`() {
        openMove()
        for (text in listOf("Fri 20 Nov, 11:00 to 12:00 · Hall 4", "Fri 20 Nov 2026", "11:00", "12:00")) assertTrue(text, there(text))
        field("Location").assertTextContains("Hall 4")
        move()
        server.answer(201, example("class-move"))
        nowIs(
            "status" to "rescheduled", "sessionChangeId" to NEW, "sessionChangeVersion" to 1, "originalDate" to "2026-11-20", "originalStartTime" to "11:00",
            "date" to "2026-11-21", "startTime" to "14:00", "endTime" to "15:00", "location" to "Hall 5",
        )
        press("Save")
        waitFor("Saved")
        server.request().isFor("POST $CHANGES", json("class-move-request"))
        waitFor("No classes on Fri 20 Nov")
        screen.onNodeWithContentDescription("Next day").performClick()
        waitFor("Moved from Fri 20 Nov, 11:00")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `a class that was moved already is changed with its version, and a cancelled one is moved instead`() {
        openTimetable()
        for ((name, button, id) in listOf(listOf("EX2050 Lecture", "Change new time", "222"), listOf("EX2040 Lab", "Reschedule instead", "221"))) {
            openClass(name)
            waitToTap(button)
            waitFor("Reschedule $name")
            field("Location").performTextReplacement("Hall 9")
            server.answer(200, example("class-move-edit"))
            press("Save")
            waitForNo("Reschedule $name")
            val request = server.request()
            assertEquals("PATCH $CHANGES/00000000-0000-4000-8000-000000000$id", "${request.method} ${request.target}")
            val body = request.body!!.utf8()
            for (part in listOf("\"kind\":\"reschedule\"", "\"expectedVersion\":1", "\"newLocation\":\"Hall 9\"", "\"newDate\":\"2026-11-19\"")) assertTrue(part, part in body)
            for (part in listOf("classSessionId", "\"date\"")) assertFalse(part, part in body)
        }
    }

    @Test
    fun `an extra class starts on the day that shows, and has the website's messages`() {
        openExtra()
        assertTrue(there("Thu 19 Nov 2026"))
        server.answer(400, example("class-extra-empty"))
        saveExtra()
        for (text in listOf("Check the highlighted fields", "Choose a Course", "Choose Lecture, Tutorial or Lab", "Use the format HH:mm")) waitFor(text)
        assertTrue("\"kind\":\"extra\"" in server.request().body!!.utf8())
        fillIn()
        server.answer(201, example("class-extra"))
        nowHasExtra(NEW)
        saveExtra()
        waitFor("Saved")
        server.request().isFor("POST $CHANGES", json("class-extra-request"))
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `with no answer, an extra class that was saved isn't added twice`() {
        openExtra()
        fillIn()
        breakOff()
        saveExtra()
        waitFor("What you typed is still here.")
        server.request()
        nowHasExtra(NEW)
        saveExtra()
        waitFor("Saved")
        assertTrue("it was sent again", server.noMoreRequests())
    }

    @Test
    fun `one like it that was there before isn't taken for the new one`() {
        openExtra()
        fillIn()
        nowHasExtra(TUTORIAL)
        breakOff()
        saveExtra()
        waitFor("What you typed is still here.")
        server.request()
        server.answer(201, example("class-extra"))
        saveExtra()
        waitFor("Saved")
        server.request().isFor("POST $CHANGES", json("class-extra-request"))
    }

    @Test
    fun `with no answer, and changed before the next try, the form edits the one that was added`() {
        openExtra()
        fillIn()
        breakOff()
        saveExtra()
        waitFor("What you typed is still here.")
        server.request()
        nowHasExtra(NEW)
        field("Location").performTextReplacement("Lab 9")
        saveExtra()
        waitFor("The extra class was added the first time you saved.")
        assertTrue(server.noMoreRequests())
        field("Location").assertTextContains("Lab 9")
        server.answer(200, example("class-extra"))
        press("Save")
        waitFor("Saved")
        val request = server.request()
        assertEquals("PATCH $CHANGES/$NEW", "${request.method} ${request.target}")
        assertTrue("\"newLocation\":\"Lab 9\"" in request.body!!.utf8())
    }

    @Test
    fun `with no answer, a move that was saved isn't sent over it, and a different one then changes it`() {
        openMove()
        move()
        breakOff()
        press("Save")
        waitFor("What you typed is still here.")
        server.request()
        field("Location").performTextReplacement("Hall 6")
        server.answer(409, taken(json("class-move"))) // the server had saved the first
        server.answer(500, "oops") // no answer that says whether it was saved
        press("Save")
        waitFor("Something went wrong. Try again.")
        assertEquals("POST", server.request().method)
        assertEquals("PATCH $CHANGES/$NEW", server.request().let { "${it.method} ${it.target}" })
        server.answer(409, taken(json("class-move").with("newLocation" to "Hall 6", "version" to 2))) // and the second
        press("Save")
        waitFor("Saved")
    }

    @Test
    fun `a change that arrived meanwhile is loaded into the form, and only a second Save replaces it`() {
        openMove()
        move()
        server.answer(409, taken(json("class-move").with("newDate" to "2026-11-23", "newStartTime" to "16:00", "newEndTime" to "17:00", "newLocation" to "Hall 7", "version" to 4)))
        press("Save")
        waitFor("This class already has a change. Edit that one instead.")
        for (text in listOf("Mon 23 Nov 2026", "16:00", "17:00", "Hall 7")) assertTrue(text, there(text))
        server.request()
        assertTrue(server.noMoreRequests())
        server.answer(200, example("class-move-edit"))
        press("Save")
        waitFor("Saved")
        assertTrue("\"expectedVersion\":4" in server.request().body!!.utf8())
    }

    @Test
    fun `a class that was cancelled meanwhile says so, and what was typed stays`() {
        openMove()
        move()
        server.answer(409, example("class-already-changed"))
        nowIs("status" to "cancelled", "sessionChangeId" to NEW, "sessionChangeVersion" to 1)
        press("Save")
        waitFor("This class already has a change. Edit that one instead.")
        waitFor("Cancelled")
        field("Location").assertTextContains("Hall 5")
        assertTrue(there("Sat 21 Nov 2026"))
    }

    @Test
    fun `a change that was taken away meanwhile is made again by the next Save`() {
        openTimetable()
        openClass("EX2050 Lecture")
        press("Change new time")
        waitFor("Reschedule EX2050 Lecture")
        server.answer(404, gone())
        press("Save")
        waitFor("This class just changed. Check it, then save again.")
        server.request()
        server.answer(201, example("class-move"))
        press("Save")
        waitFor("Saved")
        val request = server.request()
        assertEquals("POST $CHANGES", "${request.method} ${request.target}")
        assertTrue("\"date\":\"2026-11-18\"" in request.body!!.utf8()) // its usual day
    }

    @Test
    fun `a class that is gone says so`() {
        openMove()
        server.answer(404, gone())
        press("Save")
        waitFor("This class isn't on Fri 20 Nov any more.")
    }

    @Test
    fun `cancelling one that was moved meanwhile leaves it, and one that is cancelled already is done`() {
        openTomorrow()
        server.answer(409, taken(json("class-move")))
        press("Cancel this class")
        waitFor("This class already has a change. Edit that one instead.")
        openClass("EX2010 Tutorial")
        server.answer(409, taken(json("class-cancel")))
        waitToTap("Cancel this class")
        waitFor("EX2010 Tutorial cancelled on Fri 20 Nov")
    }

    @Test
    fun `restoring one that is restored already is done, and one that changed since is not`() {
        openTimetable()
        openClass("EX2040 Lab")
        server.answer(409, json("error").getValue("409").toString())
        press("Restore class")
        waitFor("This item just changed.")
        openClass("EX2040 Lab")
        server.answer(404, gone())
        waitToTap("Restore class")
        waitFor("EX2040 Lab is back on")
    }

    @Test
    fun `with no answer it says that it may not have changed`() {
        openTomorrow()
        breakOff()
        press("Cancel this class")
        waitFor("No answer from the server, so this class may not have changed.")
    }

    @Test
    fun `while a change is on its way the class can't be changed again`() {
        openTomorrow()
        server.answer(201, example("class-cancel"), delayMs = 3_000)
        press("Cancel this class")
        openClass("EX2010 Tutorial")
        for (name in listOf("Cancel this class", "Reschedule", "Add link")) button(name).assertIsNotEnabled()
        waitFor("EX2010 Tutorial cancelled on Fri 20 Nov")
        server.request()
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `offline the buttons are off, with the reason once, and nothing is said about a link`() {
        openTimetable()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        assertFalse(there("Add extra class"))
        openClass("EX2060 Lab")
        assertEquals(1, screen.onAllNodes(hasText("Changes are off until you're connected.") and hasAnyAncestor(isDialog())).fetchSemanticsNodes().size)
        for (name in listOf("Cancel this class", "Reschedule")) button(name).assertIsNotEnabled()
    }

    @Test
    fun `the phone's own copy doesn't say that there is no link`() {
        openOffline()
        tab("Timetable")
        waitForScreen(TIMETABLE_LIST)
        openClass("EX2060 Lab")
        assertTrue(there("aren't kept on this phone"))
        assertFalse(there("No online class link"))
        assertEquals(1, screen.onAllNodes(hasText("Changes are off until you're connected.") and hasAnyAncestor(isDialog())).fetchSemanticsNodes().size)
        button("Cancel this class").assertIsNotEnabled()
    }

    @Test
    fun `closing asks only when something was typed`() {
        openMove()
        screen.onNodeWithContentDescription("Close").performClick()
        waitForNo("Reschedule EX2010 Tutorial")
        openClass("EX2010 Tutorial")
        press("Reschedule")
        waitFor("Reschedule EX2010 Tutorial")
        field("Location").performTextReplacement("Hall 5")
        screen.onNodeWithContentDescription("Close").performClick()
        waitFor("Discard what you typed?")
        press("Keep editing")
        field("Location").assertTextContains("Hall 5")
        screen.onNodeWithContentDescription("Close").performClick()
        press("Discard")
        waitForNo("Reschedule EX2010 Tutorial")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `an extra class whose day was cleared can be sent again after no answer`() = runBlocking {
        server.signedIn()
        val changes = ClassChanges(server.parts.api)
        val draft = TimesDraft("", null, LocalDate.parse("2026-11-21")).apply { date = null }
        server.answer(server.lostConnection())
        assertEquals(ApiResult.NoConnection, changes.save(draft))
        server.answer(400, example("class-extra-empty"))
        assertEquals(400, (changes.save(draft) as ApiResult.Refused).status)
    }
}
