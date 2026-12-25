package dev.piragenth.coursemanager.ui.activity

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnySibling
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.OLDER
import dev.piragenth.coursemanager.PretendServer.Companion.activity
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.api.ActivityPage
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import kotlinx.serialization.json.Json
import mockwebserver3.SocketEffect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The Activity Log against the replies the server's own tests prove it sends. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h9000dp-mdpi")
class ActivityTest {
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

    private fun choose(filter: String) = screen.onNode(hasText(filter) and hasClickAction()).performClick()

    private fun tap(text: String) = screen.onNodeWithText(text).performClick()

    private fun refresh() = screen.onNodeWithContentDescription("Refresh").performClick()

    /** What TalkBack reads for the entry that has [text]. */
    private fun sentence(text: String): List<String> =
        screen.onNode(hasText(text) and SemanticsMatcher("an entry") { it.config.isMergingSemanticsOfDescendants }).fetchSemanticsNode()
            .config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }

    /** A page with these [items] only. */
    private fun shows(vararg items: String, cursor: String = "null") {
        server.pages[activity("all")] = server.page(200, """{"items":[${items.joinToString()}],"nextCursor":$cursor}""")
    }

    private fun event(id: Int, more: String) =
        """{"type":"event","id":"00000000-0000-4000-8000-000000009$id","createdAt":"2026-11-19T04:00:00.000Z",$more}"""

    private fun leaveFor(seconds: Long) {
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        server.clock.now = server.clock.now.plusSeconds(seconds)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        screen.waitForIdle()
    }

    @Test
    fun `every kind of entry has the website's words`() {
        openActivity()
        assertEquals(listOf("This might be a deadline", "The month isn't written"), sentence("The month isn't written"))
        assertTrue(there("Lab sheet 5 is up. Hand it in by the 27th."))
        assertEquals(listOf("Message mentions EXTRA, which isn't one of your Courses", "1 change waiting"), sentence("1 change waiting"))
        for ((name, status) in mapOf("EX3010" to "Added as a Course", "Course one" to "Linked to a Course", "Sports" to "Ignored")) {
            assertEquals(listOf("Message mentions $name, which isn't one of your Courses", status), sentence(status))
        }
        val long = "The file is long, so only its first part was read. Check the rest yourself."
        assertEquals(listOf("Read Example dates.pdf: 2 changes, 2 rows for other Courses", long), sentence(long))
        assertTrue(there("Read Example rules.pdf: nothing to change"))
        assertEquals(listOf("Lab sheet 4: due Thu 19 Nov → Fri 20 Nov", "You, in chat · Thu 19 Nov, 09:54"), sentence("Lab sheet 4: due Thu 19 Nov → Fri 20 Nov"))
        assertTrue(there("This can't be undone")) // under its Undo, as for every other change
        assertEquals("Undone", sentence("EX2010 Lecture on Thu 19 Nov: Present").last())
        val again = sentence("Read the message of Thu 19 Nov 09:45 in Example class group again")
        assertEquals(listOf("You, in chat · Thu 19 Nov, 09:51", "Read again: nothing to change."), again.drop(1))
        assertEquals("Undone", sentence("Semester 1: ends Fri 5 Feb").last())
        listOf(
            "The message of Thu 19 Nov 09:45 in Example class group. Read again: nothing to change.",
            "The AI couldn't read a batch of messages. They're flagged for you to check.",
            "One batch asked for 3 more changes than allowed; those weren't applied and are flagged.",
            "Alert emailed: wa logged out.",
            "2 messages waited too long for the AI. They're retried, and flagged if they can't be read.",
            "\"Example video.mp4\" is over 20 MB, so it wasn't saved. Get it from the group.",
            "A message was deleted, but \"CA test 1: on Mon 23 Nov, 09:00\" was kept: you edited this after the change.",
            "Saved Example slides 0.pdf to EX2010",
            "Couldn't save \"Example sheet.xlsx\". Get it from the group.",
            "Attachments are full (3 GB), so files from groups aren't being saved.",
            "Couldn't read Example photo.jpg. Check it yourself.",
            "Recorded EX2010 lecture (55 min) to Drive",
            "Couldn't record EX2010 class on Thu 19 Nov: overlapped",
        ).forEach { screen.onNodeWithText(it).assertExists() }
        // Only what is still in place has Undo, and a file's changes don't repeat its message.
        assertEquals(5, count("Undo batch (5)"))
        assertEquals(1, count("Undo all (2)"))
    }

    @Test
    fun `each filter shows its own, and its own sentence when there is nothing`() {
        openActivity()
        choose("Changes")
        waitForNo("This might be a deadline")
        waitFor("Essay cancelled")
        assertFalse(there("Show older"))
        choose("Needs attention")
        waitForNo("Essay cancelled")
        waitFor("Alert emailed: wa logged out.")
        assertFalse(there("Saved Example slides 0.pdf to EX2010"))
        for (filter in PretendServer.FILTERS) server.pages[activity(filter)] = server.page(200, """{"items":[],"nextCursor":null}""")
        refresh()
        waitFor("Nothing needs your attention. Possibly missed messages, Unknown Courses and problems show here.")
        choose("Changes")
        waitFor("No Auto Changes yet. Changes the AI makes from your WhatsApp groups show here, each with Undo.")
        choose("All")
        waitFor("Changes the AI makes from your WhatsApp groups will show here, each with Undo.")
    }

    @Test
    fun `Show older adds the next page, and a refresh keeps it`() {
        openActivity()
        assertFalse(there("Essay cancelled"))
        screen.onNodeWithText("Show older").performClick()
        waitFor("Essay cancelled")
        assertFalse(there("Show older"))
        refresh()
        screen.waitUntil("both pages were read again", WAIT) {
            screen.waitForIdle() // or the app never sees the first reply
            server.pagesRead.count { it == OLDER } == 2
        }
        screen.waitForIdle()
        assertTrue(there("Essay cancelled"))
        assertEquals(2, count("This might be a deadline"))
    }

    @Test
    fun `what is new while older entries load is neither lost nor shown twice`() {
        openActivity()
        val older = example("activity-older")
        server.pages[OLDER] = server.page(200, older, delayMs = 700)
        screen.onNodeWithText("Show older").performClick()
        screen.waitUntil("it was asked for", WAIT) { OLDER in server.pagesRead }
        server.pages[activity("all")] = server.page(200, example("activity").replaceFirst("\"items\": [", "\"items\": [${event(1, """"kind":"alert","text":"Brand new"""")},"))
        refresh()
        waitFor("Essay cancelled")
        assertEquals(1, count("Essay cancelled"))
        assertEquals(1, count("Brand new"))
        assertEquals(1, count("Alert emailed: wa logged out."))
    }

    @Test
    fun `an entry on both pages is shown once`() {
        openActivity()
        val first = example("activity").substringAfter("\"items\": [").substringBefore("\n    },\n") + "\n    },"
        server.pages[OLDER] = server.page(200, example("activity-older").replaceFirst("\"items\": [", "\"items\": [$first"))
        screen.onNodeWithText("Show older").performClick()
        waitFor("Essay cancelled")
        assertEquals(2, count("This might be a deadline"))
    }

    @Test
    fun `older entries that fail say so in their place, and can be tried again`() {
        openActivity()
        server.pages[OLDER] = server.page(500)
        screen.onNodeWithText("Show older").performClick()
        waitFor("Something went wrong. Try again.")
        assertTrue(there("Alert emailed: wa logged out."))
        server.pages[OLDER] = server.page(200, example("activity-older"))
        screen.onNodeWithText("Show older").performClick()
        waitFor("Essay cancelled")
        assertFalse(there("Something went wrong"))
    }

    @Test
    fun `what a newer server adds is shown as text`() {
        open()
        shows(
            event(1, """"kind":"new_kind","text":"A sentence from the server""""),
            event(2, """"kind":"no_text_yet""""),
            """{"type":"weather","id":"1","createdAt":"2026-11-19T04:00:00.000Z","text":"It rains","more":{"a":[1]}}""",
            """{"type":"strange_type"}""",
        )
        tab("Activity")
        for (text in listOf("A sentence from the server", "No text yet", "It rains", "Strange type")) waitFor(text)
    }

    @Test
    fun `something that isn't an entry is an error, not a crash`() {
        open()
        for (item in listOf("5", "null", "[]", """{"type":{"a":1},"id":5}""", """{"type":"auto_change","id":"1"}""", """{}""")) {
            shows(item)
            val before = server.pagesRead.count { it == activity("all") }
            if (item == "5") tab("Activity") else screen.onNodeWithText("Try again").performClick()
            screen.waitUntil("it was read", WAIT) { server.pagesRead.count { it == activity("all") } > before }
            waitFor("The Activity Log couldn't be loaded. Try again.")
        }
        tab("Home")
        waitFor("Overdue (2)")
        assertFalse(there("Something went wrong"))
        tab("Activity")
        server.pages[activity("all")] = server.page(200, example("activity"))
        screen.onNodeWithText("Try again").performClick()
        waitFor("Show older")
        assertFalse(there("couldn't be loaded"))
    }

    @Test
    fun `offline what was loaded stays, and the saved copy has none of it`() {
        openActivity()
        server.disconnect()
        refresh()
        waitFor("Offline.")
        assertTrue(there("Alert emailed: wa logged out."))
        choose("Changes")
        waitFor("The Activity Log isn't kept on this phone. Connect to see it.")
    }

    @Test
    fun `when only Activity gets no answer, it says that what it shows is old`() {
        openActivity()
        // Only this answer: a broken connection takes the others on it along, and then everything is offline.
        server.pages[activity("all")] = server.page(200).newBuilder().onResponseBody(SocketEffect.CloseStream()).build()
        refresh()
        waitFor("The Activity Log couldn't be loaded. Try again.")
        assertFalse(there("Offline."))
        assertTrue(there("Alert emailed: wa logged out."))
        shows(event(1, """"kind":"alert","text":"Brand new""""))
        screen.onNode(hasText("Try again") and hasClickAction()).performClick()
        waitFor("Brand new")
        assertFalse(there("couldn't be loaded"))
    }

    @Test
    fun `started without a connection it says why there is nothing`() {
        open()
        server.disconnect()
        val again = server.newParts()
        again.sessions.load()
        screen.activityRule.scenario.recreate()
        screen.setContent { AppTheme { App(again) } }
        waitFor("Offline.")
        tab("Activity")
        waitFor("The Activity Log isn't kept on this phone. Connect to see it.")
        assertEquals(1, count("Try again"))
    }

    @Test
    fun `signed out while it loads, and the next account sees none of it`() {
        openActivity()
        server.pages[activity("all")] = server.page(401, example("error"))
        refresh()
        waitFor("You were signed out. Sign in again.")
        shows(event(1, """"kind":"alert","text":"The other account's""""))
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
        waitFor("Overdue (2)")
        tab("Activity")
        repeat(20) {
            screen.waitForIdle()
            assertFalse(there("Alert emailed: wa logged out."))
            Thread.sleep(20)
        }
        waitFor("The other account's")
    }

    @Test
    fun `Back goes to Home`() {
        openActivity()
        screen.runOnUiThread { screen.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor("Overdue (2)")
    }

    @Test
    fun `it isn't loaded before it is opened`() {
        open()
        refresh()
        screen.waitForIdle()
        assertFalse(server.pagesRead.any { "/activity" in it })
    }

    @Test
    fun `what only the website can do opens there, and coming back shows what was done`() {
        openActivity()
        val links = mapOf(
            "Add it as a Course on the website" to "attention",
        )
        for ((text, filter) in links) {
            screen.onAllNodesWithText(text)[0].performClick()
            assertEquals("https://course-manager.piragenth.dev/activity?filter=$filter", shadowOf(screen.activity).nextStartedActivity.dataString)
        }
        shows(event(1, """"kind":"alert","text":"Done on the website""""))
        leaveFor(seconds = 5) // a quick look away loads nothing by itself
        waitFor("Done on the website")
        shows()
        leaveFor(seconds = 5)
        repeat(20) {
            screen.waitForIdle()
            assertTrue(there("Done on the website"))
            Thread.sleep(20)
        }
    }

    @Test
    fun `an Unknown Course becomes a Nickname of one of this Semester's Courses`() {
        openActivity()
        tap("Nickname of…")
        waitFor("Which Course is “EXTRA”?")
        screen.onNodeWithText("Save").assertIsNotEnabled()
        assertFalse(there("EX2080 ")) // an archived one
        screen.onNode(hasText("EX2020 Example Course 2") and hasAnyAncestor(isDialog())).performClick()
        server.answer(200, example("unknown-nickname").replace("\"applied\": 0", "\"applied\": 1").replace("\"possiblyMissed\": 0", "\"possiblyMissed\": 2"))
        tap("Save")
        waitFor("1 change applied. 2 flagged to check.")
        server.request().let {
            assertEquals("POST /api/v1/unknown-courses/$EXTRA/resolve", "${it.method} ${it.target}")
            assertEquals(Json.parseToJsonElement(example("unknown-nickname-request")), Json.parseToJsonElement(checkNotNull(it.body).utf8()))
        }
    }

    @Test
    fun `an Unknown Course is ignored, and one that was dealt with elsewhere says so`() {
        openActivity()
        server.answer(200, example("unknown-ignore"))
        tap("Ignore")
        waitFor("“EXTRA” will be ignored")
        assertEquals(Json.parseToJsonElement(example("unknown-ignore-request")), Json.parseToJsonElement(checkNotNull(server.request().body).utf8()))
        server.answer(409, example("unknown-resolved"))
        screen.waitUntil("it can be pressed", WAIT) { screen.onAllNodes(hasText("Ignore") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        tap("Ignore")
        waitFor("This Unknown Course was already resolved")
    }

    @Test
    fun `a batch is undone after a question, and says what was skipped`() {
        openActivity()
        tap("Undo all (2)")
        waitFor("Undo all 2 changes from this file?")
        tap("Cancel")
        assertTrue(server.noMoreRequests())
        tap("Undo all (2)")
        server.answer(200, example("batch-undone"))
        tap("Undo 2 changes")
        waitFor("Undid 1 change; skipped 1")
        assertEquals("/api/v1/ai-batches/00000000-0000-4000-8000-000000000403/undo", server.request().target)
        screen.onAllNodesWithText("Undo batch (5)")[0].performClick()
        waitFor("Undo all 5 changes from this batch?")
    }

    @Test
    fun `a change from the chat can be undone here`() {
        openActivity()
        server.answer(200, example("chat-undone"))
        screen.onNodeWithContentDescription("Undo: Lab sheet 4: due Thu 19 Nov → Fri 20 Nov").performClick()
        waitFor("Undone: Lab sheet 4")
        assertEquals("/api/v1/assistant/actions/00000000-0000-4000-8000-000000000701/undo", server.request().target)
    }

    /** They could end up in a log. */
    @Test
    fun `no entry prints its text`() {
        for (item in ApiJson.decodeFromString<ActivityPage>(example("activity")).items) {
            assertFalse("$item", listOf("Example", "EX", "Lab", "Group").any { it in "$item" })
        }
    }

    private companion object {
        const val WAIT = 10_000L
        const val EXTRA = "00000000-0000-4000-8000-000000000601"
    }
}
