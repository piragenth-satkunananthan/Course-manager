package dev.piragenth.coursemanager.ui.timetable

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.PretendServer.Companion.calendar
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import mockwebserver3.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Marking Attendance, on Home and in a class's details. The bodies and replies are the ones the server's own tests use. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class AttendanceTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun open(now: String = AFTERNOON) {
        server.clock.now = Instant.parse(now)
        server.signedIn()
        server.fullAccount()
        screen.setContent { AppTheme { App(server.parts) } }
        waitFor("EX2050 Lecture")
    }

    /** From now on the server has [marks], by Course code, on the classes of Thursday 19 November. Null is none. */
    private fun serverHas(vararg marks: Pair<String, String?>) {
        fun JsonElement.marked(): JsonElement = when (this) {
            is JsonArray -> JsonArray(map { it.marked() })
            is JsonObject -> {
                val mark = marks.find { (code, _) -> this["courseCode"] == JsonPrimitive(code) && this["date"] == JsonPrimitive("2026-11-19") && "attendance" in this }
                JsonObject(mapValues { (name, value) -> if (mark != null && name == "attendance") JsonPrimitive(mark.second) else value.marked() })
            }
            else -> this
        }
        for ((page, name) in listOf(DASHBOARD to "dashboard", calendar("2026-11") to "calendar-2026-11")) {
            server.pages[page] = server.page(200, Json.parseToJsonElement(example(name)).marked().toString())
        }
    }

    private fun chip(of: String, mark: String) = screen.onNodeWithContentDescription("Mark $of $mark")

    private fun chipInDetails(of: String, mark: String) = screen.onNode(hasContentDescription("Mark $of $mark") and hasAnyAncestor(isDialog()))

    private fun noChips(of: String) = screen.onNodeWithContentDescription("Mark $of Present").assertDoesNotExist()

    /** What TalkBack reads for the row that has [text]. */
    private fun sentence(text: String): List<String> =
        screen.onNode(hasText(text) and SemanticsMatcher("a row") { it.config.isMergingSemanticsOfDescendants }).fetchSemanticsNode().config.let { row ->
            row.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        }

    private fun loads() = server.pagesRead.count { it == DASHBOARD }

    private fun waitForLoads(count: Int) = screen.waitUntil("$count loads", WAIT) {
        screen.waitForIdle()
        loads() >= count
    }

    private fun RecordedRequest.isFor(what: String, body: String?) {
        assertEquals(what, "$method $target")
        assertEquals(body?.let { Json.parseToJsonElement(example(it)) }, this.body?.utf8()?.ifEmpty { null }?.let(Json::parseToJsonElement))
    }

    @Test
    fun `a mark shows at once, is sent once and stays`() {
        open()
        serverHas("EX2050" to "present")
        server.answer(200, example("attendance-weekly"), delayMs = 700)
        chip("EX2050 Lecture", "Present").assertIsNotSelected().performClick()
        chip("EX2050 Lecture", "Present").assertIsSelected().assertIsNotEnabled()
        assertEquals("Present", sentence("EX2050 Lecture").last())
        waitForLoads(2)
        chip("EX2050 Lecture", "Present").assertIsSelected().assertIsEnabled()
        server.request().isFor("PUT /api/v1/attendance", "attendance-weekly-request") // the day it was moved from
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `it can be changed in the details, which stay open`() {
        open()
        screen.onNodeWithText("EX2070 Tutorial").performClick()
        chipInDetails("EX2070 Tutorial", "Excused").assertIsSelected()
        serverHas("EX2070" to "absent")
        server.answer(200, example("attendance-extra"))
        chipInDetails("EX2070 Tutorial", "Absent").performClick()
        waitForLoads(2)
        server.request().isFor("PUT /api/v1/attendance", "attendance-extra-request") // an extra session is its Session Change
        chipInDetails("EX2070 Tutorial", "Absent").assertIsSelected()
        chipInDetails("EX2070 Tutorial", "Excused").assertIsNotSelected()
    }

    @Test
    fun `tapping it again clears it`() {
        open()
        serverHas("EX2050" to "present")
        server.answer(200, example("attendance-weekly"))
        chip("EX2050 Lecture", "Present").performClick()
        waitForLoads(2)
        server.request()

        for ((title, mark, key) in listOf(
            Triple("EX2050 Lecture", "Present", "classSessionId=00000000-0000-4000-8000-000000000205&date=2026-11-18"),
            Triple("EX2070 Tutorial", "Excused", "sessionChangeId=00000000-0000-4000-8000-000000000223"),
        )) {
            val before = loads()
            serverHas("EX2050" to null, *(if (title == "EX2070 Tutorial") arrayOf("EX2070" to null) else emptyArray<Pair<String, String?>>()))
            server.answer(server.page(204, ""))
            chip(title, mark).assertIsSelected().performClick()
            chip(title, mark).assertIsNotSelected()
            waitForLoads(before + 1)
            server.request().isFor("DELETE /api/v1/attendance?$key", null)
            chip(title, mark).assertIsNotSelected()
            assertFalse(mark in sentence(title))
        }
    }

    @Test
    fun `two quick taps send one request`() {
        open()
        serverHas("EX2050" to "present")
        server.answer(200, example("attendance-weekly"), delayMs = 300)
        val tap = checkNotNull(chip("EX2050 Lecture", "Present").fetchSemanticsNode().config[SemanticsActions.OnClick].action)
        val taps = mutableListOf<Boolean>()
        screen.runOnUiThread { repeat(2) { taps += tap() } } // before the screen can switch it off
        assertEquals(listOf(true, true), taps)
        waitForLoads(2)
        assertEquals("PUT", server.request().method)
        assertTrue(server.noMoreRequests())
        chip("EX2050 Lecture", "Present").assertIsSelected()
    }

    @Test
    fun `the buttons come when the class starts, with the screen and the details already open`() {
        open(now = "2026-11-19T04:29:00Z") // 09:59 in Colombo
        chip("EX2070 Tutorial", "Present").assertExists()
        for (later in listOf("EX2020 Tutorial", "EX2050 Lecture")) noChips(later)
        noChips("EX2040 Lab")
        screen.onNodeWithText("EX2020 Tutorial").performClick()
        waitFor("Edit on the website")
        chipInDetails("EX2020 Tutorial", "Present").assertDoesNotExist()
        server.clock.now = Instant.parse("2026-11-19T04:30:00Z")
        screen.activity.sendBroadcast(Intent(Intent.ACTION_TIME_TICK))
        screen.waitForIdle()
        chipInDetails("EX2020 Tutorial", "Present").assertExists()
        assertEquals(2, screen.onAllNodes(hasContentDescription("Mark EX2020 Tutorial Present")).fetchSemanticsNodes().size) // the row behind has them too
    }

    @Test
    fun `a cancelled class can never be marked`() {
        open(now = "2026-11-19T12:00:00Z")
        noChips("EX2040 Lab")
        screen.onNodeWithText("EX2040 Lab").performClick()
        waitFor("Edit on the website")
        noChips("EX2040 Lab")
    }

    @Test
    fun `a refused mark goes back and gives the server's reason, inside the open details too`() {
        open()
        screen.onNodeWithText("EX2050 Lecture").performClick()
        server.answer(400, example("attendance-not-started"))
        chipInDetails("EX2050 Lecture", "Present").performClick()
        screen.waitUntil(WAIT) {
            screen.onAllNodes(hasText("This class hasn't started yet") and hasAnyAncestor(isDialog())).fetchSemanticsNodes().isNotEmpty()
        }
        waitForLoads(2)
        chipInDetails("EX2050 Lecture", "Present").assertIsNotSelected().assertIsEnabled()
    }

    @Test
    fun `a mark with no answer says it may not be saved, then shows what the server has`() {
        open()
        serverHas("EX2050" to "present") // it arrived, and only the answer was lost
        server.answer(server.lostConnection())
        chip("EX2050 Lecture", "Present").performClick()
        waitFor("No answer from the server, so this mark may not be saved. Check it once you're connected.")
        assertFalse(there("nothing was changed"))
        waitForLoads(2)
        screen.waitUntil(WAIT) { "Present" in sentence("EX2050 Lecture") }
        chip("EX2050 Lecture", "Present").assertIsSelected().assertIsEnabled()
    }

    @Test
    fun `without a connection the true mark shows, and can't be changed`() {
        open()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        chip("EX2070 Tutorial", "Excused").assertIsSelected().assertIsNotEnabled()
        screen.onNodeWithText("EX2070 Tutorial").performClick()
        waitFor("Changes are off until you're connected.")
        chipInDetails("EX2070 Tutorial", "Present").assertIsNotEnabled()
    }

    @Test
    fun `a reply asked for before a mark doesn't take it away`() {
        open()
        server.pages[DASHBOARD] = server.page(200, example("dashboard"), delayMs = 1500)
        screen.onNodeWithContentDescription("Refresh").performClick()
        screen.waitUntil(WAIT) { loads() == 2 }
        server.answer(200, example("attendance-weekly"))
        chip("EX2050 Lecture", "Present").performClick()
        server.request()
        serverHas("EX2050" to "present")
        waitForLoads(3)
        repeat(20) {
            screen.waitForIdle()
            chip("EX2050 Lecture", "Present").assertIsSelected()
            Thread.sleep(20)
        }
    }

    @Test
    fun `a moved class keeps its mark on its new day, and Timetable has the marks of Home`() {
        open()
        serverHas("EX2050" to "present")
        server.answer(200, example("attendance-weekly"))
        chip("EX2050 Lecture", "Present").performClick()
        waitForLoads(2)
        screen.onNode(hasText("Timetable") and hasClickAction()).performClick()
        screen.waitUntil(WAIT) { screen.onAllNodes(hasTestTag(HOME_LIST)).fetchSemanticsNodes().isEmpty() }
        assertEquals(listOf("EX2050 Lecture", "Hall 3", "Now", "Moved from Wed 18 Nov, 09:00", "Present"), sentence("EX2050 Lecture"))
        screen.onNodeWithContentDescription("Previous day").performClick()
        screen.onNodeWithText("EX2050 Lecture").assertDoesNotExist()
        screen.onNodeWithText("No classes on Wed 18 Nov.").assertExists()
    }

    private companion object {
        const val WAIT = 10_000L

        /** 15:30 on Thursday 19 November in Colombo: the class moved from yesterday to 15:00 is on. */
        const val AFTERNOON = "2026-11-19T10:00:00Z"
    }
}
