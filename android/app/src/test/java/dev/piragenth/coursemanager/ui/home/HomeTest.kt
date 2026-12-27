package dev.piragenth.coursemanager.ui.home

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.EXAMPLE_NOW
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.PretendServer.Companion.SETTINGS
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Home against the replies the server's own tests prove it sends. The screen is tall enough to show all of it. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class HomeTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun shows(name: String, change: (String) -> String = { it }) {
        server.pages[DASHBOARD] = server.page(200, change(example(name)))
    }

    private fun open() {
        server.signedIn()
        screen.setContent { AppTheme { App(server.parts) } }
    }

    private fun openExample(change: (String) -> String = { it }) {
        server.fullAccount()
        shows("dashboard", change)
        open()
        waitFor("Overdue (2)")
    }

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun tick(title: String) = screen.onNodeWithContentDescription("Mark $title submitted")

    private fun isTicked(title: String) =
        tick(title).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ToggleableState) == ToggleableState.On

    private fun refresh() = screen.onNodeWithContentDescription("Refresh").performClick()

    /** What TalkBack reads for the row that has [text]. */
    private fun sentence(text: String): List<String> =
        screen.onNode(hasText(text) and SemanticsMatcher("a row") { it.config.isMergingSemanticsOfDescendants }).fetchSemanticsNode().config.let { row ->
            row.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + row.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        }

    @Test
    fun `the sections come in the Student's own order, with the website's words`() {
        openExample()
        val headings = screen.onAllNodes(isHeading()).fetchSemanticsNodes().sortedBy { it.boundsInRoot.top }.map { it.config[SemanticsProperties.Text].single().text }
        assertEquals(
            listOf(
                "Home", "Today · Thu 19 Nov", "Tomorrow · Fri 20 Nov", "Attendance", "Overdue (2)", "Due soon (next 10 days)", "Today", "Tomorrow", "Mon 23 Nov", "Thu 26 Nov",
                "Check these (4)", "Exams with date TBA (1)", "Recent changes (48 h)",
            ),
            headings,
        )
        listOf(
            "WhatsApp disconnected since 09:45. New announcements aren't being read.",
            "Reminders may be delayed. We've been alerted.",
            "Auto Changes are delayed. Messages are queued and will be processed.",
            "Auto Changes are paused.",
            "Example Holiday (Holiday). No other classes.",
            "EX2030 attendance: 44% (min 80%). You can't reach 80% even if you attend every class left.",
            "3 classes to mark",
        ).forEach { screen.onNodeWithText(it).assertExists() }
    }

    @Test
    fun `each row is one sentence, and says its status in words`() {
        openExample()
        assertEquals(listOf("EX2010 · Assignment", "Lab sheet 3", "Due Tue 17 Nov, 16:30 · 2 days ago", "Overdue"), sentence("Lab sheet 3"))
        assertEquals(listOf("EX2020 · Assignment", "Reading summary", "Due Wed 18 Nov · time not announced · yesterday", "Overdue"), sentence("Reading summary"))
        assertEquals(listOf("EX2020 · Assignment", "Group report", "Due Thu 19 Nov, 16:30 · today", "Due today"), sentence("Group report"))
        assertEquals(listOf("EX2040 · Assignment", "Lab sheet 4", "Due Fri 20 Nov · time not announced · tomorrow", "Due tomorrow"), sentence("Lab sheet 4"))
        assertEquals(listOf("EX2010 · Exam", "CA test 1", "On Mon 23 Nov, 09:00 · in 4 days"), sentence("CA test 1"))
        assertEquals(listOf("EX2070 · Exam", "Presentation", "On Thu 26 Nov · time TBA · in 7 days"), sentence("Presentation"))
        assertEquals(listOf("07:00 to 08:00", "EX2060 Lab", "Lab 1", "Online", "Absent"), sentence("EX2060 Lab"))
        assertEquals(listOf("09:00 to 10:00", "EX2070 Tutorial", "Extra session", "Online", "Excused"), sentence("EX2070 Tutorial"))
        assertEquals(listOf("10:00 to 11:00", "EX2020 Tutorial", "Group B", "Now", "Online"), sentence("EX2020 Tutorial"))
        assertEquals(listOf("13:00 to 15:00", "EX2040 Lab", "Lab 2", "Cancelled"), sentence("EX2040 Lab"))
        assertEquals(listOf("15:00 to 17:00", "EX2050 Lecture", "Hall 3", "Moved from Wed 18 Nov, 09:00"), sentence("EX2050 Lecture"))
        assertEquals(listOf("Semester 1: ends Fri 5 Feb", "Undone"), sentence("Semester 1: ends Fri 5 Feb"))
    }

    @Test
    fun `tomorrow's classes, and what is due then until it is submitted, which opens that day`() {
        openExample()
        assertEquals(listOf("11:00 to 12:00", "EX2010 Tutorial", "Hall 4"), sentence("EX2010 Tutorial"))
        screen.onNodeWithText("Due tomorrow: Lab sheet 4").performClick()
        waitFor("Timetable")
        assertEquals(1, screen.onAllNodes(isHeading() and hasText("Fri 20 Nov")).fetchSemanticsNodes().size)
    }

    @Test
    fun `a class moved to tomorrow while the app was loading may be in both days`() {
        openExample { page ->
            page.replace("00000000-0000-4000-8000-000000000205", "00000000-0000-4000-8000-000000000207")
                .replace("\"originalDate\": \"2026-11-18\"", "\"originalDate\": \"2026-11-20\"")
        }
        assertEquals("EX2050 Lecture", sentence("EX2050 Lecture")[1]) // today's
        assertEquals("EX2010 Tutorial", sentence("EX2010 Tutorial")[1]) // tomorrow's, of the same key
    }

    @Test
    fun `Exams with no date open and close`() {
        openExample()
        screen.onNodeWithText("Viva").assertDoesNotExist()
        screen.onNodeWithText("Exams with date TBA (1)").performClick()
        assertEquals(listOf("EX2050 · Exam", "Viva", "Date TBA", "TBA"), sentence("Viva"))
        screen.onNodeWithText("Exams with date TBA (1)").performClick()
        screen.onNodeWithText("Viva").assertDoesNotExist()
    }

    @Test
    fun `an empty account, and a Break Week with sections hidden`() {
        open()
        waitFor("No classes today.")
        screen.onNodeWithText("Nothing due in the next 14 days.").assertExists()
        shows("dashboard-break-week")
        refresh()
        waitFor("No classes.")
        waitFor("Break Week")
    }

    @Test
    fun `the Student's 12-hour setting is followed`() {
        server.pages[SETTINGS] = server.page(200, example("settings"))
        openExample()
        assertEquals("Due Thu 19 Nov, 4:30 pm · today", sentence("Group report")[2])
    }

    @Test
    fun `a tick shows at once, is sent once, and can be taken back in its place`() {
        openExample()
        server.answer(200, example("assignment-status"), delayMs = 700)
        tick("Group report").performClick()
        tick("Group report").assertIsOn()
        tick("Group report").performClick() // a second tap while it is on its way
        waitFor("Marked Group report submitted")
        server.request().let {
            assertEquals("PUT /api/v1/assignments/$REPORT/status", "${it.method} ${it.target}")
            assertEquals("""{"status":"submitted"}""", it.body?.utf8())
        }
        assertTrue(server.noMoreRequests())
        assertEquals("Submitted", sentence("Group report").last())

        server.answer(200, example("assignment-status").replace("\"submitted\"", "\"todo\""))
        tick("Group report").performClick()
        assertEquals("""{"status":"unsubmitted"}""", server.request().body?.utf8())
        screen.waitUntil(WAIT) { !isTicked("Group report") && sentence("Group report").last() == "Due today" }
    }

    @Test
    fun `a ticked overdue Assignment no longer counts`() {
        openExample()
        server.answer(200, example("assignment-status").replace(REPORT, "00000000-0000-4000-8000-000000000301"))
        tick("Lab sheet 3").performClick()
        waitFor("Overdue (1)")
    }

    @Test
    fun `a tick the server never got goes back and says so`() {
        openExample()
        server.disconnect()
        tick("Group report").performClick()
        waitFor("Couldn't reach the server, so nothing was changed. Try again.")
        tick("Group report").assertIsOff().assertIsNotEnabled()
    }

    @Test
    fun `a tick the server refuses goes back, gives its reason, and Home shows what is true now`() {
        openExample()
        shows("dashboard-empty") // it was deleted on the website
        server.answer(404, """{"error":{"code":"NOT_FOUND","message":"Assignment not found","requestId":"1"}}""")
        tick("Group report").performClick()
        waitFor("Assignment not found")
        waitFor("No classes today.")
        screen.onNodeWithText("Group report").assertDoesNotExist()
    }

    @Test
    fun `a mark brings the warning and the number to mark up to date`() {
        openExample { it.replace("\"unmarked\": 3", "\"unmarked\": 4").replace("\"red\": [", "\"none\": [], \"red\": [], \"before\": [") }
        screen.onNodeWithText("4 classes to mark").assertExists()
        assertFalse(there("EX2030 attendance"))
        shows("dashboard")
        server.answer(200, example("attendance-weekly").replace("\"present\"", "\"absent\""))
        screen.onNodeWithContentDescription("Mark EX2020 Tutorial Absent").performClick()
        waitFor("EX2030 attendance: 44% (min 80%). You can't reach 80% even if you attend every class left.")
        screen.onNodeWithText("3 classes to mark").assertExists()
    }

    @Test
    fun `a reply asked for before a tick doesn't take the tick away`() {
        openExample()
        server.pages[DASHBOARD] = server.page(200, example("dashboard"), delayMs = 1500)
        refresh()
        server.answer(200, example("assignment-status"))
        tick("Group report").performClick()
        waitFor("Marked Group report submitted")
        shows("dashboard") { it.replaceFirst("\"dueTime\": \"16:30\",\n        \"timeAnnounced\": true,\n        \"dueAt\": \"2026-11-19T11:00:00.000Z\",\n        \"status\": \"todo\"", "\"dueTime\": \"16:30\",\n        \"timeAnnounced\": true,\n        \"dueAt\": \"2026-11-19T11:00:00.000Z\",\n        \"status\": \"submitted\"") }
        waitForLoads(3)
        repeat(20) {
            screen.waitForIdle()
            assertTrue(isTicked("Group report"))
            Thread.sleep(20)
        }
    }

    @Test
    fun `a session that has ended shows Sign in`() {
        server.pages[DASHBOARD] = server.page(401, example("error"))
        open()
        waitFor("You were signed out. Sign in again.")
    }

    @Test
    fun `with no connection it says so, and Try again works`() {
        server.pages[DASHBOARD] = server.page(500, "<html>")
        open()
        waitFor("Something went wrong. Try again.")
        shows("dashboard")
        screen.onNodeWithText("Try again").performClick()
        waitFor("Overdue (2)")

        server.disconnect()
        refresh()
        waitFor("Offline. Last updated 10:30. Changes are off until you're connected.")
        screen.onNodeWithText("Group report").assertExists() // what was loaded stays
        tick("Group report").assertIsNotEnabled()
    }

    @Test
    fun `a reply without a list, or with a date that isn't one, is an error and never nothing due`() {
        shows("dashboard-empty") { it.replace("\"overdue\": [],", "") }
        open()
        waitFor("Something went wrong. Try again.")
        shows("dashboard") { it.replace("2026-11-17\"", "soon\"") }
        screen.onNodeWithText("Try again").performClick()
        waitForLoads(2)
        waitFor("Something went wrong. Try again.")
    }

    @Test
    fun `what a newer server adds is left out or shown as text`() {
        openExample {
            it.replace("\"sections\": [", "\"sections\": [\n    \"weather\",")
                .replaceFirst("\"kind\": \"worker_unhealthy\"", "\"kind\": \"new_banner\"")
                .replaceFirst("\"kind\": \"lab\"", "\"kind\": \"guest_talk\"")
                .replaceFirst("\"status\": \"cancelled\"", "\"status\": \"postponed\"")
                .replaceFirst("\"courseColour\": \"blue\"", "\"courseColour\": \"gold\", \"added\": {\"more\": [1]}")
                .replaceFirst("\"type\": \"exam\"", "\"type\": \"field_trip\"")
                .replaceFirst("\"risk\": \"moved_later\"", "\"risk\": \"strange\"")
                .replaceFirst("\"status\": \"in_progress\"", "\"status\": \"half_done\"")
        }
        assertEquals("EX2060 Guest talk", sentence("EX2060 Guest talk")[1])
        assertEquals(listOf("EX2010 · Field trip", "CA test 1", "On Mon 23 Nov, 09:00 · in 4 days"), sentence("CA test 1"))
        tick("Lab sheet 3").assertIsOff()
    }

    @Test
    fun `Resume turns Auto Changes back on`() {
        openExample()
        shows("dashboard") { it.replace("\"auto_changes_paused\"", "\"resumed\"") }
        server.answer(200, example("settings-resumed"))
        screen.onNodeWithText("Resume").performClick()
        waitFor("Auto Changes resumed")
        server.request().let {
            assertEquals("PATCH /api/v1/settings", "${it.method} ${it.target}")
            assertEquals("""{"autoChangesPaused":false}""", it.body?.utf8())
        }
        screen.onNodeWithText("Auto Changes are paused.").assertDoesNotExist()
    }

    @Test
    fun `a reply asked for before Resume doesn't bring the banner back`() {
        openExample()
        server.pages[DASHBOARD] = server.page(200, example("dashboard"), delayMs = 1500)
        refresh()
        server.answer(200, example("settings-resumed"))
        screen.onNodeWithText("Resume").performClick()
        waitFor("Auto Changes resumed")
        shows("dashboard") { it.replace("\"auto_changes_paused\"", "\"resumed\"") }
        repeat(2) {
            waitForLoads(3)
            screen.onNodeWithText("Auto Changes are paused.").assertDoesNotExist()
            Thread.sleep(300)
        }
    }

    @Test
    fun `what the app can't do yet opens on the website`() {
        openExample()
        screen.onNodeWithText("Re-link on the website").performClick()
        assertEquals("https://course-manager.piragenth.dev/settings#whatsapp", shadowOf(screen.activity).nextStartedActivity.dataString)
        screen.onNode(hasContentDescription("Mark CA test 1 submitted")).assertDoesNotExist() // an Exam isn't handed in
    }

    @Test
    fun `classes to mark opens Attendance in the app`() {
        openExample()
        screen.onNodeWithText("3 classes to mark").performClick()
        waitFor("This assumes you attend every class left.")
    }

    @Test
    fun `both links to Activity open its tab`() {
        openExample()
        for (link in 0..1) {
            assertEquals(2, screen.onAllNodesWithText("Open Activity").fetchSemanticsNodes().size)
            screen.onAllNodesWithText("Open Activity")[link].performClick()
            waitFor("Needs attention")
            screen.onNodeWithText("Home").performClick()
            waitFor("Overdue (2)")
        }
    }

    private fun loads() = server.pagesRead.count { it == DASHBOARD }

    /** Idles the app too: it can't ask again until it has handled the reply before. */
    private fun waitForLoads(count: Int) = screen.waitUntil(WAIT) {
        screen.waitForIdle()
        loads() == count
    }

    private fun leaveFor(seconds: Long) {
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        server.clock.now = server.clock.now.plusSeconds(seconds)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        screen.waitForIdle()
    }

    @Test
    fun `coming back after a while loads again, and a quick look away doesn't`() {
        openExample()
        assertEquals(1, loads())
        leaveFor(seconds = 30)
        assertEquals(1, loads())
        shows("dashboard-empty")
        leaveFor(seconds = 60)
        waitFor("No classes today.")
        assertEquals(2, loads())
    }

    @Test
    fun `yesterday's page is never shown as today's`() {
        openExample()
        server.disconnect()
        server.clock.now = EXAMPLE_NOW.plusSeconds(13 * 3600 + 29 * 60) // 23:59 in Colombo
        leaveFor(seconds = 0)
        waitFor("Offline. Last updated 10:30. Changes are off until you're connected.")
        screen.onNodeWithText("Overdue (3)").assertExists() // the report's time has passed meanwhile
        screen.onNodeWithText("EX2020 Tutorial").assertExists()
        leaveFor(seconds = 60) // midnight
        waitFor("Offline. Last updated Thu 19 Nov, 10:30. Changes are off until you're connected.")
        screen.onNodeWithText("Today · Fri 20 Nov").assertExists()
        screen.onNodeWithText("Tomorrow · Sat 21 Nov").assertExists()
        screen.onNodeWithText("No classes tomorrow.").assertExists()
        assertEquals(listOf("11:00 to 12:00", "EX2010 Tutorial", "Hall 4"), sentence("EX2010 Tutorial")) // the new day's
        screen.onNodeWithText("EX2020 Tutorial").assertDoesNotExist()
        assertEquals("Due today", sentence("Lab sheet 4").last())
        leaveFor(seconds = 30 * 24 * 3600) // past what was loaded
        waitFor("Connect to see today's classes.")
        screen.onNodeWithText("EX2010 Tutorial").assertDoesNotExist()
    }

    @Test
    fun `a page asked for before midnight is yesterday's, though it came after`() {
        server.clock.now = EXAMPLE_NOW.plusSeconds(13 * 3600 + 29 * 60 + 59) // 23:59:59 in Colombo
        server.pages[DASHBOARD] = server.page(200, example("dashboard"), delayMs = 700)
        open()
        screen.waitUntil(WAIT) { server.pagesRead.contains(DASHBOARD) }
        server.clock.now = server.clock.now.plusSeconds(2)
        waitFor("Overdue (3)")
        shows("dashboard-empty")
        leaveFor(seconds = 0)
        waitForLoads(2)
        waitFor("Nothing due in the next 14 days.") // the second page's
        screen.onNodeWithText("No classes today.").assertExists()
    }

    private companion object {
        const val WAIT = 10_000L
        const val REPORT = "00000000-0000-4000-8000-000000000303"
    }
}
