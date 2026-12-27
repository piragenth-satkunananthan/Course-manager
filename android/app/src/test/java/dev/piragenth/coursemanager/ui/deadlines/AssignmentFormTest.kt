package dev.piragenth.coursemanager.ui.deadlines

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isNotEnabled
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.SETTINGS
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.util.TimeZone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import mockwebserver3.RecordedRequest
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

/** Adding, editing and deleting an Assignment. The bodies and replies are the ones the server's own tests use. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h2000dp-mdpi")
class AssignmentFormTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private val phoneZone = TimeZone.getDefault()

    /** Behind Colombo: a date read in the phone's own time zone would be a day off. */
    @Before
    fun elsewhere() = TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))

    @After
    fun home() = TimeZone.setDefault(phoneZone)

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun waitForNo(text: String) = screen.waitUntil("\"$text\" has gone", WAIT) { !there(text) }

    private fun open() {
        server.signedIn()
        server.fullAccount()
        screen.setContent { AppTheme { App(server.parts) } }
        waitFor("Overdue (2)")
    }

    private fun openNew() {
        open()
        screen.onNodeWithContentDescription("Add").performClick()
        tap("Add Assignment")
        waitFor("Course (required)")
    }

    private fun openEdit() {
        open()
        screen.onAllNodesWithText("Group report")[0].performClick()
        waitFor("Edit")
        screen.onNodeWithText("Edit").performClick()
        waitFor("Edit Assignment")
    }

    private fun field(label: String) = screen.onNode(hasText(label) and hasSetTextAction())

    private fun tap(text: String) = screen.onNode(hasText(text) and hasClickAction()).performClick()

    /** As in assignment-new-request.json. */
    private fun fillIn() {
        tap("Course (required)")
        tap("EX2010")
        field("Title (required)").performTextInput("Lab sheet 5")
        tap("Due date (required)")
        waitFor("Cancel")
        screen.onNode(hasText("Friday, November 27, 2026", substring = true)).performClick()
        tap("OK")
        waitFor("Fri 27 Nov 2026")
        field("Where to submit").performTextInput("The lab office")
        screen.onNode(hasText("Group work") and isToggleable()).performClick()
        field("Description").performTextInput("Questions 5 to 8")
    }

    private fun save() = tap("Save Assignment")

    private fun RecordedRequest.isFor(what: String, body: String?) {
        assertEquals(what, "$method $target")
        assertEquals(body?.let { Json.parseToJsonElement(example(it)) }, this.body?.utf8()?.ifEmpty { null }?.let(Json::parseToJsonElement))
    }

    /** The lists from now on, with the new Assignment. */
    private fun addToLists() {
        val lists = Json.parseToJsonElement(example("assignments")).jsonArray + Json.parseToJsonElement(example("assignment-new"))
        server.pages[ASSIGNMENTS] = server.page(200, JsonArray(lists).toString())
    }

    /** The next request arrives, and the connection breaks before the answer. */
    private fun breakOff() = server.answer(server.page(201).newBuilder().onRequestBody(SocketEffect.CloseSocket()).build())

    @Test
    fun `adding one sends what was typed, and shows it`() {
        openNew()
        fillIn()
        server.answer(201, example("assignment-new"))
        addToLists()
        save()
        waitFor("Saved")
        server.request().isFor("POST $ASSIGNMENTS", "assignment-new-request")
        screen.onNodeWithText("Course (required)").assertDoesNotExist()
        screen.onNodeWithText("Deadlines").performClick()
        waitFor("Lab sheet 5")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `the website's message is under each field, and what was typed stays`() {
        openNew()
        server.answer(400, example("assignment-empty"))
        save()
        for (text in listOf("Check the highlighted fields", "Choose a Course", "Enter a title", "Use the format YYYY-MM-DD")) waitFor(text)
        server.request().isFor("POST $ASSIGNMENTS", "assignment-empty-request")
        fillIn()
        server.answer(500, "oops")
        save()
        waitFor("Something went wrong. Try again.")
        waitForNo("Enter a title")
        field("Title (required)").assertTextContains("Lab sheet 5")
    }

    @Test
    fun `a time can be set, and taken away again`() {
        openNew()
        waitFor("None")
        tap("Due time")
        waitFor("Cancel")
        tap("OK")
        waitFor("12:00")
        tap("Remove the time")
        waitFor("None")
    }

    @Test
    fun `the Student's own default time is named`() {
        server.pages[SETTINGS] = server.page(200, example("settings").replace("23:59", "17:00"))
        openNew()
        waitFor("Leave empty to use your default, 5:00 pm")
    }

    @Test
    fun `editing starts from what there is, and sends its version`() {
        openEdit()
        field("Title (required)").assertTextContains("Group report")
        screen.onNode(hasText("Group work") and isToggleable()).assertIsOn()
        waitFor("16:30")
        field("Title (required)").performTextReplacement("Group report, final")
        tap("Remove the time")
        server.answer(200, example("assignment-edit"))
        save()
        waitFor("Saved")
        server.request().isFor("PATCH $ASSIGNMENTS/$REPORT", "assignment-edit-request")
    }

    @Test
    fun `one that changed meanwhile is loaded again, says so, and can then be saved`() {
        openEdit()
        field("Title (required)").performTextReplacement("Mine")
        val conflict = Json.parseToJsonElement(example("error")).let { (it as JsonObject).getValue("409").toString() }
        server.answer(409, conflict.replace("\"title\":\"Group report\"", "\"title\":\"Theirs\"").replace("\"version\":2", "\"version\":7"))
        save()
        waitFor("This item just changed. It has been reloaded with the latest values.")
        field("Title (required)").assertTextContains("Theirs")
        server.request()
        server.answer(200, example("assignment-edit"))
        save()
        waitFor("Saved")
        assertTrue(server.request().body!!.utf8().contains("\"expectedVersion\":7"))
    }

    @Test
    fun `with no answer what was typed stays, and one that was saved all the same isn't added twice`() {
        openNew()
        fillIn()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        assertEquals("POST", server.request().method)
        field("Title (required)").assertTextContains("Lab sheet 5")
        addToLists() // the server had saved it
        save()
        waitFor("Saved")
        assertTrue("it was sent again", server.noMoreRequests())
    }

    @Test
    fun `with no answer, and changed before the next try, the saved one is changed`() {
        openNew()
        fillIn()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        server.request()
        addToLists()
        field("Title (required)").performTextReplacement("Lab sheet 6")
        server.answer(200, example("assignment-new"))
        save()
        waitFor("Saved")
        val request = server.request()
        assertEquals("PATCH $ASSIGNMENTS/$NEW", "${request.method} ${request.target}")
        assertTrue(request.body!!.utf8().contains("Lab sheet 6"))
    }

    private fun signInAgain() {
        waitFor("You were signed out. Sign in again.")
        screen.onNodeWithText("Course (required)").assertDoesNotExist()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
    }

    @Test
    fun `signed out while the form is open, it is back after signing in, and never on the disk`() {
        openNew()
        fillIn()
        server.answer(401, "{}")
        save()
        signInAgain()
        waitFor("Course (required)")
        field("Title (required)").assertTextContains("Lab sheet 5")
        field("Description").assertTextContains("Questions 5 to 8")
        assertFalse(server.savedFiles.any { "Questions 5 to 8" in it.readBytes().decodeToString() })
        while (!server.noMoreRequests()) server.request()
        server.answer(201, example("assignment-new"))
        save()
        waitFor("Saved")
    }

    @Test
    fun `another account doesn't see it`() {
        openNew()
        fillIn()
        server.answer(401, "{}")
        save()
        server.pages[SETTINGS] = server.page(200, example("settings").replace(EMAIL, "another@example.com"))
        signInAgain()
        waitFor("Overdue (2)")
        screen.onNodeWithText("Course (required)").assertDoesNotExist()
        assertFalse(there("Lab sheet 5"))
    }

    @Test
    fun `closing asks only when something was typed`() {
        openNew()
        screen.onNodeWithContentDescription("Close").performClick()
        waitForNo("Course (required)")
        screen.onNodeWithContentDescription("Add").performClick()
        tap("Add Assignment")
        waitFor("Course (required)")
        screen.onNode(hasText("Group work") and isToggleable()).assertIsOff()
        field("Title (required)").performTextInput("L")
        screen.onNodeWithContentDescription("Close").performClick()
        waitFor("Discard what you typed?")
        tap("Keep editing")
        field("Title (required)").assertTextContains("L")
        screen.onNodeWithContentDescription("Close").performClick()
        tap("Discard")
        waitForNo("Course (required)")
        assertTrue(server.noMoreRequests())
    }

    private fun askToDelete() {
        open()
        screen.onAllNodesWithText("Group report")[0].performClick()
        waitFor("Delete")
        tap("Delete")
        waitFor("Its reminders stop. This can't be undone.")
    }

    @Test
    fun `deleting asks first`() {
        askToDelete()
        tap("Cancel")
        waitForNo("Its reminders stop.")
        assertTrue(server.noMoreRequests())
        tap("Delete")
        server.answer(server.page(204, ""))
        for (page in listOf(PretendServer.DASHBOARD, ASSIGNMENTS)) server.pages[page] = server.page(500)
        tap("Delete Assignment")
        waitFor("Deleted Group report")
        server.request().isFor("DELETE $ASSIGNMENTS/$REPORT?expectedVersion=2", null)
        assertEquals(0, screen.onAllNodesWithText("Group report").fetchSemanticsNodes().size)
    }

    @Test
    fun `one that is gone already is deleted, one that changed is not`() {
        askToDelete()
        server.answer(409, (Json.parseToJsonElement(example("error")) as JsonObject).getValue("409").toString())
        tap("Delete Assignment")
        waitFor("This item just changed.")
        assertTrue(there("Group report"))
        waitForNo("This item just changed.")
        screen.onAllNodesWithText("Group report")[0].performClick()
        tap("Delete")
        server.answer(404, (Json.parseToJsonElement(example("error")) as JsonObject).getValue("404").toString())
        tap("Delete Assignment")
        waitFor("Deleted Group report")
    }

    @Test
    fun `offline nothing can be added, edited or deleted`() {
        open()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        screen.onNodeWithContentDescription("Add").assertDoesNotExist()
        screen.onNodeWithTag(HOME_LIST).performScrollToNode(hasText("Group report")) // under tomorrow's classes and the notice
        screen.onAllNodesWithText("Group report")[0].performClick()
        waitFor("Changes are off until you're connected.")
        for (button in listOf("Edit", "Delete")) screen.onNodeWithText(button).assert(isNotEnabled())
    }

    private companion object {
        const val WAIT = 10_000L
        const val ASSIGNMENTS = "/api/v1/assignments"
        const val REPORT = "00000000-0000-4000-8000-000000000303"
        const val NEW = "00000000-0000-4000-8000-000000000399"
    }
}
