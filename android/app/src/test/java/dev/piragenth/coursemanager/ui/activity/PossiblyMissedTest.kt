package dev.piragenth.coursemanager.ui.activity

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnySibling
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.FILTERS
import dev.piragenth.coursemanager.PretendServer.Companion.activity
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.util.TimeZone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import mockwebserver3.SocketEffect
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A message the AI wasn't sure about: added as a Deadline, or dismissed. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h9000dp-mdpi")
class PossiblyMissedTest {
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

    private val phoneZone = TimeZone.getDefault()

    /** Behind Colombo: a date read in the phone's own time zone would be a day off. */
    @Before
    fun elsewhere() = TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))

    @After
    fun home() = TimeZone.setDefault(phoneZone)

    private fun field(label: String) = screen.onNode(hasText(label) and hasSetTextAction())

    /** On the first message, which names no month. */
    private fun press(button: String) = screen.onAllNodes(hasText(button) and hasClickAction())[0].performClick()

    private fun openForm(type: String = "Assignment") {
        press("Add $type")
        waitFor("Course (required)")
    }

    private fun pickDate() {
        screen.onNode(hasText("Due date (required)") and hasClickAction()).performClick()
        waitFor("Cancel")
        screen.onNode(hasText("Friday, November 27, 2026", substring = true)).performClick()
        screen.onNode(hasText("OK") and hasClickAction()).performClick()
        waitFor("Fri 27 Nov 2026")
    }

    private fun fillIn() {
        field("Title (required)").performTextInput("Lab sheet 5")
        pickDate()
    }

    private fun save(type: String = "Assignment") = screen.onNodeWithText("Save $type").performClick()

    private fun json(text: String) = Json.parseToJsonElement(text) as JsonObject

    private fun breakOff() = server.answer(server.page(201).newBuilder().onRequestBody(SocketEffect.CloseSocket()).build())

    /** The server dealt with it: it is in no list any more, and [ASSIGNMENTS] has what was made of it. */
    private fun handledOnServer(added: Boolean = true) {
        for (filter in FILTERS) {
            val page = json(example(if (filter == "all") "activity" else "activity-$filter"))
            val rest = page.getValue("items").jsonArray.filter { (it as JsonObject)["inboxMessageId"] != JsonPrimitive(MESSAGE) }
            server.pages[activity(filter)] = server.page(200, JsonObject(page + ("items" to JsonArray(rest))).toString())
        }
        if (!added) return
        val all = JsonArray(Json.parseToJsonElement(example("assignments")).jsonArray + json(example("assignment-from-message")))
        server.pages[ASSIGNMENTS] = server.page(200, all.toString())
    }

    @Test
    fun `Add Assignment fills in the Course and the message, and saving it resolves the message`() {
        openActivity()
        openForm()
        field("Description").assertTextContains(TEXT)
        assertTrue(there("EX2020"))
        fillIn()
        server.answer(201, example("assignment-from-message"))
        for (page in listOf(activity("all"), PretendServer.DASHBOARD)) server.pages[page] = server.page(500) // so it is the app's own doing
        save()
        waitFor("Saved")
        server.request().let {
            assertEquals("POST $ASSIGNMENTS", "${it.method} ${it.target}")
            assertEquals(json(example("assignment-from-message-request")), json(it.body!!.utf8()))
        }
        waitForNo(TEXT)
        assertEquals(1, count("This might be a deadline")) // the other one stays
    }

    @Test
    fun `Add Exam fills in the Course only`() {
        openActivity()
        openForm("Exam")
        waitFor("Add Exam")
        assertEquals(1, screen.onAllNodes(hasText("EX2020", substring = true) and hasAnyAncestor(isDialog())).fetchSemanticsNodes().size)
        field("Topics").assert(hasText(TEXT).not())
        field("Title (required)").performTextInput("CA test 2")
        server.answer(201, example("exam-new"))
        save("Exam")
        waitFor("Saved")
        val body = json(server.request().body!!.utf8())
        assertEquals(JsonPrimitive(MESSAGE), body["possiblyMissedId"])
        assertEquals(JsonPrimitive(""), body["topics"])
    }

    @Test
    fun `a Course that is archived isn't filled in`() {
        openActivity { it.replace(Regex("(\"reason\": \"The month isn't written\",\\s+\"courseId\": )\"[^\"]*\""), "$1\"$ARCHIVED\"") }
        openForm()
        fillIn()
        server.answer(400, example("assignment-empty"))
        save()
        waitFor("Choose a Course")
        assertEquals(JsonPrimitive(""), json(server.request().body!!.utf8())["courseId"])
    }

    @Test
    fun `closing the form untouched asks nothing, and the message stays`() {
        openActivity()
        openForm()
        screen.onNodeWithContentDescription("Close").performClick()
        waitForNo("Course (required)")
        assertFalse(there("Discard"))
        assertTrue(there(TEXT))
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `with no answer, one that was saved all the same isn't added twice`() {
        openActivity()
        openForm()
        fillIn()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        server.request()
        handledOnServer()
        save()
        waitFor("Saved")
        assertTrue("it was sent again", server.noMoreRequests())
        waitForNo(TEXT)
    }

    @Test
    fun `closed after no answer, the message that was saved is gone and its Assignment is there`() {
        openActivity()
        openForm()
        fillIn()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        handledOnServer()
        screen.onNodeWithContentDescription("Close").performClick()
        screen.onNodeWithText("Discard").performClick()
        waitForNo(TEXT)
        tab("Deadlines")
        waitFor("Lab sheet 5")
    }

    @Test
    fun `one dealt with on the website meanwhile says so, keeps what was typed, and can still be added on purpose`() {
        openActivity()
        openForm()
        fillIn()
        server.answer(409, example("message-already-added"))
        handledOnServer(added = false)
        save()
        waitFor("This message was already added or dismissed.")
        assertEquals(JsonPrimitive(MESSAGE), json(server.request().body!!.utf8())["possiblyMissedId"])
        field("Title (required)").assertTextContains("Lab sheet 5")
        server.answer(201, example("assignment-new"))
        save()
        waitFor("Saved")
        assertFalse("possiblyMissedId" in server.request().body!!.utf8())
    }

    @Test
    fun `signed out in the form, it is back after signing in and still resolves the message`() {
        openActivity()
        openForm()
        fillIn()
        server.answer(401, "{}")
        save()
        waitFor("You were signed out. Sign in again.")
        server.request()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        field("Email (required)").performTextInput(EMAIL)
        field("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
        waitFor("Save Assignment")
        server.request()
        server.answer(201, example("assignment-from-message"))
        save()
        waitFor("Saved")
        assertEquals(json(example("assignment-from-message-request")), json(server.request().body!!.utf8()))
    }

    @Test
    fun `Dismiss is sent once and takes the message away`() {
        openActivity()
        server.answer(server.page(204, "", delayMs = 700))
        server.pages[activity("all")] = server.page(500)
        press("Dismiss")
        for (button in listOf("Add Assignment", "Add Exam", "Dismiss")) screen.onAllNodes(hasText(button) and hasClickAction())[0].assertIsNotEnabled()
        press("Dismiss")
        waitFor("Dismissed")
        server.request().let { assertEquals("POST /api/v1/possibly-missed/$MESSAGE/dismiss", "${it.method} ${it.target}") }
        assertTrue(server.noMoreRequests())
        assertFalse(there(TEXT))
    }

    @Test
    fun `one that is gone already counts as dismissed`() {
        openActivity()
        server.answer(404, json(example("error")).getValue("404").toString())
        handledOnServer(added = false)
        press("Dismiss")
        waitFor("Dismissed")
        assertFalse(there(TEXT))
    }

    @Test
    fun `Dismiss with no answer says it isn't sure, and the next load tells`() {
        openActivity()
        breakOff()
        handledOnServer(added = false)
        press("Dismiss")
        waitFor("No answer from the server, so this may not be done.")
        waitForNo(TEXT)
    }

    @Test
    fun `offline the message can be read, and its buttons are off`() {
        openActivity()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        assertTrue(there(TEXT))
        for (button in listOf("Add Assignment", "Add Exam", "Dismiss")) screen.onAllNodes(hasText(button) and hasClickAction())[0].assertIsNotEnabled()
    }

    private companion object {
        const val WAIT = 10_000L
        const val ASSIGNMENTS = "/api/v1/assignments"
        const val MESSAGE = "00000000-0000-4000-8000-000000000044"
        const val ARCHIVED = "00000000-0000-4000-8000-000000000108"
        const val TEXT = "Lab sheet 5 is up. Hand it in by the 27th."
    }
}
