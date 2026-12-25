package dev.piragenth.coursemanager.ui.activity

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnySibling
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.PretendServer.Companion.activity
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import mockwebserver3.SocketEffect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Undo of an Auto Change, on Activity and on Home. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h9000dp-mdpi")
class UndoTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun count(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().size

    private fun there(text: String) = count(text) > 0

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun waitForNo(text: String) = screen.waitUntil("\"$text\" has gone", WAIT) { !there(text) }

    private fun tab(name: String) = screen.onNode(hasText(name) and hasAnySibling(hasText("Timetable"))).performClick()

    private fun open(change: (String) -> String = { it }) {
        server.signedIn()
        server.fullAccount(change)
        screen.setContent { AppTheme { App(server.parts) } }
        waitFor("Overdue (2)")
    }

    private fun openActivity(change: (String) -> String = { it }) {
        open(change)
        tab("Activity")
        waitFor("Show older")
    }

    private fun undo(what: String = REPORT) = screen.onNodeWithContentDescription("Undo: $what")

    /** What the server says once [REPORT] is undone. */
    private fun undoneOnServer() {
        val done = """$1"undoneAt": "2026-11-19T05:00:00.000Z""""
        val report = Regex("""("summary": "$REPORT",\s+"risk": "[^"]*",\s+)"undoneAt": null""")
        server.pages[DASHBOARD] = server.page(200, example("dashboard").replace(report, done))
        server.pages[activity("all")] = server.page(200, example("activity").replace(report, done))
    }

    private fun shownAsUndone(): Boolean = !there("Undo: ") &&
        screen.onAllNodesWithContentDescription("Undo: $REPORT").fetchSemanticsNodes().isEmpty()

    @Test
    fun `two taps send one Undo, and it shows on Activity and Home`() {
        openActivity()
        undo().assertIsEnabled()
        server.answer(200, example("auto-change-undone"), delayMs = 700)
        for (page in listOf(DASHBOARD, activity("all"))) server.pages[page] = server.page(500) // so it is the app's own doing
        undo().performClick()
        undo().assertIsNotEnabled().performClick()
        waitFor("Undone: $REPORT")
        server.request().let {
            assertEquals("POST /api/v1/auto-changes/$REPORT_CHANGE/undo", "${it.method} ${it.target}")
            assertEquals("{}", it.body?.utf8())
        }
        assertTrue(server.noMoreRequests())
        assertTrue(shownAsUndone())
        tab("Home")
        waitFor("Overdue (2)")
        assertTrue(shownAsUndone())
    }

    @Test
    fun `it works on Home too`() {
        open()
        undoneOnServer()
        server.answer(200, example("auto-change-undone"))
        screen.onAllNodesWithContentDescription("Undo: $REPORT")[0].performClick()
        waitFor("Undone: $REPORT")
        assertTrue(shownAsUndone())
        assertFalse(there("Undo batch"))
        tab("Activity")
        waitFor("Show older")
        assertTrue(shownAsUndone())
    }

    @Test
    fun `one inside a Class File is updated there`() {
        openActivity()
        server.answer(200, example("auto-change-undone").replace(REPORT_CHANGE, "00000000-0000-4000-8000-000000000422").replace(REPORT, "Viva: date TBA"))
        for (page in listOf(DASHBOARD, activity("all"))) server.pages[page] = server.page(500)
        waitFor("Undo all (2) on the website")
        undo("Viva: date TBA").performClick()
        waitFor("Undone: Viva: date TBA")
        undo("Viva: date TBA").assertDoesNotExist()
        assertFalse(there("Undo all"))
    }

    @Test
    fun `one that can't be undone says why`() {
        openActivity()
        undo("EX2020 Tutorial: now Thursday 10:00–11:00").assertIsNotEnabled()
        assertEquals(1, count("You edited this after the change"))
    }

    @Test
    fun `refused because of an edit meanwhile, it says so and shows it under the entry`() {
        openActivity()
        server.answer(409, example("undo-blocked"))
        val now = example("activity").replace(Regex("""("batchOpen": 5,\s+)"canUndo": true,\s+"undoBlockedReason": null"""), """$1"canUndo": false, "undoBlockedReason": "You edited this after the change"""")
        server.pages[activity("all")] = server.page(200, now)
        undo().performClick()
        screen.waitUntil("the reason shows under every one", WAIT) { count("You edited this after the change") >= 5 }
        undo().assertIsNotEnabled()
    }

    @Test
    fun `no answer, it says it isn't sure, and the next load tells`() {
        openActivity()
        undoneOnServer()
        server.answer(server.page(200).newBuilder().onRequestBody(SocketEffect.CloseSocket()).build())
        undo().performClick()
        waitFor("No answer from the server, so this may not be done.")
        screen.waitUntil("it shows as undone", WAIT) { shownAsUndone() }
    }

    @Test
    fun `a page asked for before an Undo doesn't bring the old state back`() {
        openActivity()
        for (page in listOf(DASHBOARD, activity("all"))) {
            server.pages[page] = server.page(200, example(if (page == DASHBOARD) "dashboard" else "activity"), delayMs = 1500)
        }
        screen.onNodeWithContentDescription("Refresh").performClick()
        screen.waitUntil("both were asked for", WAIT) { listOf(DASHBOARD, activity("all")).all { page -> server.pagesRead.count { it == page } == 2 } }
        undoneOnServer()
        server.answer(200, example("auto-change-undone"))
        undo().performClick()
        waitFor("Undone: $REPORT")
        repeat(100) {
            screen.waitForIdle()
            assertTrue(shownAsUndone())
            Thread.sleep(20)
        }
        tab("Home")
        assertTrue(shownAsUndone())
    }

    /** The website can undo while the app has the item's form open. */
    @Test
    fun `an item changed by an Undo elsewhere is loaded again in its form`() {
        openActivity()
        tab("Deadlines")
        screen.onNode(hasText("Group report") and hasClickAction()).performClick()
        waitFor("Edit")
        screen.onNodeWithText("Edit").performClick()
        waitFor("Edit Assignment")
        val title = screen.onNode(hasText("Title (required)") and hasSetTextAction())
        title.performTextReplacement("My own title")
        server.answer(409, (Json.parseToJsonElement(example("error")) as JsonObject).getValue("409").toString())
        screen.onNodeWithText("Save Assignment").performClick()
        waitFor("This item just changed. It has been reloaded with the latest values.")
        title.assertTextContains("Group report")
    }

    @Test
    fun `an item removed by an Undo elsewhere keeps what was typed`() {
        openActivity()
        tab("Deadlines")
        screen.onNode(hasText("Group report") and hasClickAction()).performClick()
        waitFor("Edit")
        screen.onNodeWithText("Edit").performClick()
        waitFor("Edit Assignment")
        val title = screen.onNode(hasText("Title (required)") and hasSetTextAction())
        title.performTextReplacement("My own title")
        server.answer(404, """{"error":{"code":"NOT_FOUND","message":"Assignment not found","requestId":"1"}}""")
        screen.onNodeWithText("Save Assignment").performClick()
        waitFor("Assignment not found")
        title.assertTextContains("My own title")
    }

    @Test
    fun `offline nothing can be undone`() {
        openActivity()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        undo().assertIsNotEnabled()
        assertTrue(there("CA test 1: on Mon 23 Nov, 09:00")) // what was loaded can still be read
    }

    private companion object {
        const val WAIT = 10_000L
        const val REPORT = "Group report: due Wed 18 Nov → Thu 19 Nov, 16:30"
        const val REPORT_CHANGE = "00000000-0000-4000-8000-000000000411"
    }
}
