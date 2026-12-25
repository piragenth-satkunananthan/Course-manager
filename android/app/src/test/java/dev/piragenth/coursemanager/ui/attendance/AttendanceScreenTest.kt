package dev.piragenth.coursemanager.ui.attendance

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.PretendServer.Companion.ATTENDANCE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Attendance: the rates, the classes to mark, and marking all of them at once. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class AttendanceScreenTest : OpenedApp() {
    private fun open(change: (String) -> String = { it }) {
        openHome(change = change)
        screen.openFromMore("Attendance")
        waitForScreen(ATTENDANCE_LIST)
    }

    private fun page(change: (String) -> String) {
        server.pages[ATTENDANCE] = server.page(200, change(example("attendance-all")))
    }

    /** As the server sends it once the classes to mark of these dates are marked. */
    private fun String.marked(vararg dates: String, status: String = "present"): String {
        val toMark = listOf("2026-11-19", "2026-11-16", "2026-11-09").iterator() // in the example's order
        return replace(Regex("\"attendance\": null")) { if (toMark.next() in dates) "\"attendance\": \"$status\"" else it.value }
    }

    private fun days() = headings().filter { Regex("^(Today|\\w{3} \\d+ \\w+)$").matches(it) }

    private fun choose(course: String) {
        screen.onNode(hasText("All Courses") and hasClickAction()).performClick()
        screen.onAllNodes(hasText(course) and hasClickAction()).onFirst().performClick()
        screen.waitForIdle()
    }

    private fun askToMark() {
        screen.onNodeWithText("Mark all shown as Present").performClick()
        waitFor("as Present?")
    }

    @Test
    fun `each Course's rate stands next to its minimum, in the website's words`() {
        open()
        assertEquals(listOf("EX2010", "Attendance: 100% · min 80% · You can miss 4 more"), sentence("Attendance: 100% · min 80% · You can miss 4 more"))
        assertEquals(listOf("EX2011", "Attendance: No marks yet · min 80%"), sentence("Attendance: No marks yet · min 80%"))
        assertEquals(listOf("EX2060", "Attendance: 0% · min 80% · You can miss 1 more", "Close"), sentence("Attendance: 0% · min 80% · You can miss 1 more"))
        val red = "Attendance: 44% · min 80% · The minimum can't be reached"
        assertEquals(listOf("EX2030", red, "Below the minimum"), sentence(red))
        screen.onNodeWithText("Pick your Session Group on the website so only your classes count.").performClick()
        assertEquals("/courses/00000000-0000-4000-8000-000000000102", openedPage())
    }

    @Test
    fun `To mark has what has no mark, All has every class so far, both newest first`() {
        open()
        assertEquals(listOf("Today", "Mon 16 Nov", "Mon 9 Nov"), days())
        tap("All")
        waitFor("Mon 2 Nov")
        assertEquals(listOf("Today", "Mon 16 Nov", "Mon 9 Nov", "Mon 2 Nov", "Mon 26 Oct"), days().take(5))
        assertFalse(there("Mark all shown as Present"))
        tap("To mark")
        waitFor("Mark all shown as Present")
        assertEquals(3, days().size)
    }

    @Test
    fun `one Course's classes and card`() {
        open()
        choose("EX2030")
        assertEquals(listOf("Mon 16 Nov", "Mon 9 Nov"), days())
        assertTrue(there("Attendance: 44%"))
        assertFalse(there("Attendance: 100%"))
    }

    @Test
    fun `a mark leaves To mark once the server has it, and can be changed under All`() {
        open()
        server.answer(200, example("attendance-weekly"))
        page { it.marked("2026-11-19") }
        screen.onNodeWithContentDescription("Mark EX2020 Tutorial Present").performClick()
        screen.waitUntil(WAIT) { days() == listOf("Mon 16 Nov", "Mon 9 Nov") }
        assertEquals("PUT", server.request().method)
        tap("All")
        waitFor("EX2020 Tutorial")
        server.answer(200, example("attendance-weekly").replace("present", "absent"))
        page { it.marked("2026-11-19", status = "absent") }
        screen.onNodeWithContentDescription("Mark EX2020 Tutorial Absent").performClick()
        assertTrue(server.request().body!!.utf8().contains("absent"))
        screen.waitUntil(WAIT) { "Absent" in sentence("EX2020 Tutorial") }
    }

    @Test
    fun `a refused mark stays in To mark and says why`() {
        open()
        server.answer(400, example("attendance-not-started"))
        screen.onNodeWithContentDescription("Mark EX2020 Tutorial Present").performClick()
        val reason = Regex("\"message\": \"([^\"]*)\"").find(example("attendance-not-started"))!!.groupValues[1]
        waitFor(reason)
        assertEquals(3, days().size)
    }

    @Test
    fun `a class of September opens its details`() {
        open()
        choose("EX2011")
        tap("All")
        waitFor("Tue 29 Sept")
        screen.onAllNodes(hasText("EX2011 Lab") and hasClickAction()).onFirst().performClick()
        waitFor("Session Group")
        assertTrue(there("Group A"))
    }

    @Test
    fun `Mark all shown as Present asks first, sends one request and says how many the server marked`() {
        open()
        choose("EX2030")
        askToMark()
        assertTrue(there("Mark 2 classes in EX2030 as Present?"))
        assertTrue(there("Classes you've already marked stay as they are. You can change any mark afterwards."))
        assertTrue(server.noMoreRequests())
        server.answer(200, example("attendance-bulk"))
        page { it.marked("2026-11-16", "2026-11-09") }
        tap("Mark as Present")
        waitFor("2 classes marked Present")
        val sent = server.request()
        assertEquals("POST /api/v1/attendance/bulk", "${sent.method} ${sent.target}")
        assertEquals(Json.parseToJsonElement(example("attendance-bulk-request")), Json.parseToJsonElement(sent.body!!.utf8()))
        waitFor("All caught up: every class so far is marked.")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `with every Course the body is empty`() {
        open()
        askToMark()
        assertTrue(there("Mark 3 classes in all Courses as Present?"))
        server.answer(200, """{"marked":3}""")
        tap("Mark as Present")
        waitFor("3 classes marked Present")
        assertEquals("{}", server.request().body!!.utf8())
    }

    @Test
    fun `it loads before it asks, so a class marked on the website meanwhile isn't counted`() {
        open()
        page { it.marked("2026-11-19", status = "absent") }
        askToMark()
        assertTrue(there("Mark 2 classes in all Courses as Present?"))
    }

    @Test
    fun `with nothing left after that load it doesn't ask`() {
        open()
        page { it.marked("2026-11-19", "2026-11-16", "2026-11-09") }
        screen.onNodeWithText("Mark all shown as Present").performClick()
        waitFor("All caught up: every class so far is marked.")
        assertFalse(there("as Present?"))
    }

    @Test
    fun `Cancel sends nothing`() {
        open()
        askToMark()
        tap("Cancel")
        screen.waitForIdle()
        assertFalse(there("as Present?"))
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `no answer says the marks may not be saved, sends nothing again, and shows what the server has`() {
        open()
        askToMark()
        page { it.marked("2026-11-19", "2026-11-16", "2026-11-09") } // it arrived; only the answer was lost
        server.answer(server.lostConnection())
        tap("Mark as Present")
        waitFor("No answer from the server, so these marks may not be saved. Check them once you're connected.")
        server.request()
        waitFor("All caught up: every class so far is marked.")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `a refused Mark all gives the server's reason and marks nothing`() {
        open()
        askToMark()
        server.answer(400, example("attendance-not-started").replace(Regex("\"message\": \"[^\"]*\""), "\"message\": \"Not today\""))
        tap("Mark as Present")
        waitFor("Not today")
        assertEquals(3, days().size)
    }

    @Test
    fun `it can't be tapped while it is on its way`() {
        open()
        askToMark()
        server.answer(200, """{"marked":3}""", delayMs = 1500)
        tap("Mark as Present")
        screen.waitForIdle()
        screen.onNodeWithText("Mark all shown as Present").assertIsNotEnabled()
        screen.onNodeWithContentDescription("Mark EX2020 Tutorial Present").assertIsNotEnabled()
        waitFor("3 classes marked Present")
        screen.waitUntil(WAIT) { screen.onAllNodes(hasText("Mark all shown as Present") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun `the question goes when its Course is archived meanwhile`() {
        open()
        choose("EX2030")
        askToMark()
        server.pages["/api/v1/courses"] = server.page(200, example("courses").replace(Regex("(\"code\": \"EX2030\"[\\s\\S]*?\"archivedAt\": )null"), "$1\"2026-11-19T05:00:00.000Z\""))
        // Away for over a minute, so the app loads when it is in front again. The question is still open until then.
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        server.clock.now = server.clock.now.plusSeconds(61)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        screen.waitUntil(WAIT) { !there("as Present?") }
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `the three empty lists, each in the website's words`() {
        val course = Regex("\\{[^{}]*\"courseCode\": \"EX2010\"[^{}]*\\}").find(example("attendance-all"))!!.value
        open()
        for ((reply, words) in listOf(
            """{"courses":[],"occurrences":[]}""" to "No Courses in your current Semester yet.",
            """{"courses":[$course],"occurrences":[]}""" to "All caught up: every class so far is marked.",
        )) {
            server.pages[ATTENDANCE] = server.page(200, reply)
            screen.onNodeWithContentDescription("Refresh").performClick()
            waitFor(words)
        }
        tap("All")
        waitFor("No classes have started yet.")
    }

    @Test
    fun `an unknown state has no badge, and a page without its Courses is an error`() {
        open { it.replace("\"state\": \"red\"", "\"state\": \"purple\"") }
        assertTrue(there("Attendance: 44%"))
        assertFalse(there("Below the minimum"))
        server.pages[ATTENDANCE] = server.page(200, """{"occurrences":[]}""")
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Couldn't refresh. Last updated")
        assertFalse(there("All caught up"))
    }

    @Test
    fun `offline it says Connect to see your Attendance, and nothing of it was saved`() {
        openOffline()
        for (word in listOf("ratePercent", "canMiss", "unmarked", "\"excused\"")) assertFalse(word, server.copyFile.readText().contains(word))
        screen.openFromMore("Attendance")
        waitFor("Connect to see your Attendance.")
        assertFalse(there("Mark all shown as Present"))
    }

    @Test
    fun `without a connection the marks and the button are off`() {
        open()
        screen.onNodeWithText("Mark all shown as Present").assertIsEnabled()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline. Last updated")
        screen.onNodeWithText("Mark all shown as Present").assertIsNotEnabled()
        screen.onNode(hasContentDescription("Mark EX2020 Tutorial Present")).assertIsNotEnabled()
    }
}
