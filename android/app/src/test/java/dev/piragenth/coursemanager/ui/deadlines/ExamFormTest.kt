package dev.piragenth.coursemanager.ui.deadlines

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isNotEnabled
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
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.util.TimeZone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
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

/**
 * Adding, editing and deleting an Exam, by the rules of [AssignmentFormTest]. The bodies and replies are the ones the server's
 * own tests use.
 */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class ExamFormTest {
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
        screen.onNodeWithContentDescription("Add").performClick()
        tap("Add Exam")
        waitFor("Course (required)")
    }

    private fun openDetails() {
        open()
        screen.onNode(hasText("CA test 1") and hasClickAction()).performClick()
        waitFor("Weeks 1 to 6")
    }

    private fun openEdit() {
        openDetails()
        tap("Edit")
        waitFor("Edit Exam")
    }

    private fun field(label: String) = screen.onNode(hasText(label) and hasSetTextAction())

    private fun tap(text: String) = screen.onNode(hasText(text) and hasClickAction()).performClick()

    /** Without a date. */
    private fun fillIn() {
        tap("Course (required)")
        tap("EX2020")
        field("Title (required)").performTextInput("CA test 2")
        field("Kind").performTextInput("Quiz")
        field("Location").performTextInput("Hall 4")
        field("Topics").performTextInput("Weeks 7 to 10")
    }

    private fun pickDate() {
        tap("Date")
        waitFor("Cancel")
        screen.onNode(hasText("Friday, November 27, 2026", substring = true)).performClick()
        tap("OK")
        waitFor("Fri 27 Nov 2026")
    }

    private fun save() = tap("Save Exam")

    private fun json(name: String) = Json.parseToJsonElement(example(name)) as JsonObject

    private fun RecordedRequest.isFor(what: String, body: JsonObject?) {
        assertEquals(what, "$method $target")
        assertEquals(body, this.body?.utf8()?.ifEmpty { null }?.let(Json::parseToJsonElement))
    }

    /** The lists from now on, with [exam]; Home gets it when it has no date. */
    private fun addToLists(exam: JsonObject) {
        server.pages[EXAMS] = server.page(200, JsonArray(Json.parseToJsonElement(example("exams")).jsonArray + exam).toString())
        if (exam["date"] != JsonNull) return
        val home = json("dashboard")
        server.pages[DASHBOARD] = server.page(200, JsonObject(home + ("tbaExams" to JsonArray(home.getValue("tbaExams").jsonArray + exam))).toString())
    }

    /** The timetable from now on. */
    private fun addToItsDay(exam: JsonObject) {
        val month = json("calendar-2026-11")
        val deadline = JsonObject(mapOf("type" to JsonPrimitive("exam"), "item" to exam))
        val days = month.getValue("days").jsonArray.map { it as JsonObject }
            .map { if (it["date"] == exam["date"]) JsonObject(it + ("deadlines" to JsonArray(listOf(deadline)))) else it }
        server.pages[PretendServer.calendar("2026-11")] = server.page(200, JsonObject(month + ("days" to JsonArray(days))).toString())
    }

    /** The next request arrives, and the connection breaks before the answer. */
    private fun breakOff() = server.answer(server.page(201).newBuilder().onRequestBody(SocketEffect.CloseSocket()).build())

    /** The same as [json], to be announced. */
    private fun undated(json: JsonObject, vararg names: String, empty: JsonElement) = JsonObject(json + names.associateWith { empty })

    private val tbaBody get() = undated(json("exam-new-request"), "date", "startTime", empty = JsonPrimitive(""))
    private val tbaReply get() = undated(json("exam-new"), "date", "startTime", "dueAt", empty = JsonNull)

    @Test
    fun `adding an Exam sends what was typed, and shows it on Deadlines and its day`() {
        open()
        openNew()
        fillIn()
        pickDate()
        tap("Start time")
        waitFor("Cancel")
        screen.onAllNodes(hasSetTextAction() and hasAnyAncestor(isDialog()) and hasText("12"))[0].performTextReplacement("14")
        tap("OK")
        waitFor("14:00")
        server.answer(201, example("exam-new"))
        addToLists(json("exam-new"))
        addToItsDay(json("exam-new"))
        save()
        waitFor("Saved")
        server.request().isFor("POST $EXAMS", json("exam-new-request"))
        tap("Deadlines")
        tap("Exams")
        waitFor("CA test 2")
        assertTrue(there("On Fri 27 Nov, 14:00 · in 8 days"))
        tap("Timetable")
        repeat(8) { screen.onNodeWithContentDescription("Next day").performClick() }
        waitFor("Fri 27 Nov")
        waitFor("CA test 2")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `an Exam can be saved with no date and no time`() {
        open()
        openNew()
        fillIn()
        assertEquals(2, screen.onAllNodesWithText("None").fetchSemanticsNodes().size)
        server.answer(201, tbaReply.toString())
        addToLists(tbaReply)
        save()
        waitFor("Exams with date TBA (2)")
        server.request().isFor("POST $EXAMS", tbaBody)
        tap("Exams with date TBA (2)")
        waitFor("CA test 2")
        assertTrue(there("Date TBA"))
    }

    @Test
    fun `its date can be taken away, and Home then has it under TBA`() {
        openEdit()
        field("Topics").assertTextContains("Weeks 1 to 6")
        waitFor("Mon 23 Nov 2026")
        tap("Remove the date")
        tap("Remove the time")
        waitForNo("Remove the")
        server.answer(200, example("exam-edit"))
        for (page in listOf(DASHBOARD, EXAMS)) server.pages[page] = server.page(500) // so it is the app's own doing
        save()
        waitFor("Exams with date TBA (2)")
        server.request().isFor("PATCH $EXAMS/$CA_TEST", json("exam-edit-request"))
        assertFalse(there("On Mon 23 Nov"))
        tap("Exams with date TBA (2)")
        waitFor("CA test 1")
    }

    @Test
    fun `an Exam that gets a date leaves the TBA list`() {
        open()
        tap("Exams with date TBA (1)")
        screen.onNode(hasText("Viva") and hasClickAction()).performClick()
        tap("Edit")
        waitFor("Edit Exam")
        pickDate()
        val viva = Json.parseToJsonElement(example("exams")).jsonArray.map { it as JsonObject }.single { it["title"] == JsonPrimitive("Viva") }
        server.answer(200, JsonObject(viva + ("date" to JsonPrimitive("2026-11-27"))).toString())
        for (page in listOf(DASHBOARD, EXAMS)) server.pages[page] = server.page(500)
        save()
        waitForNo("Exams with date TBA")
        tap("Deadlines")
        tap("Exams")
        waitFor("On Fri 27 Nov · time TBA")
    }

    @Test
    fun `an Exam that moved isn't shown on its old day`() {
        openEdit()
        pickDate()
        server.answer(200, example("exam-changed").let { Json.parseToJsonElement(it) as JsonObject }.let { it.getValue("error") as JsonObject }.getValue("current").toString())
        for (page in listOf(DASHBOARD, EXAMS)) server.pages[page] = server.page(500)
        save()
        waitFor("On Tue 24 Nov")
        tap("Timetable")
        repeat(4) { screen.onNodeWithContentDescription("Next day").performClick() }
        waitFor("Mon 23 Nov")
        assertFalse(there("CA test 1"))
    }

    @Test
    fun `a time without a date gets the website's message, and what was typed stays`() {
        openEdit()
        tap("Remove the date")
        server.answer(400, example("exam-no-date"))
        save()
        waitFor("Add the date too, or leave the time empty while it's TBA")
        server.request().isFor("PATCH $EXAMS/$CA_TEST", json("exam-no-date-request"))
        assertTrue(there("09:00"))
        field("Title (required)").assertTextContains("CA test 1")
    }

    @Test
    fun `one that changed meanwhile is loaded again, says so, and can then be saved`() {
        openEdit()
        tap("Remove the date")
        tap("Remove the time")
        server.answer(409, example("exam-changed"))
        save()
        waitFor("This item just changed. It has been reloaded with the latest values.")
        waitFor("Tue 24 Nov 2026")
        field("Location").assertTextContains("Hall 4")
        server.request().isFor("PATCH $EXAMS/$CA_TEST", json("exam-edit-request"))
        server.answer(200, example("exam-edit"))
        save()
        waitFor("Saved")
        assertTrue(server.request().body!!.utf8().contains("\"expectedVersion\":2"))
    }

    private fun savedAllTheSame(exam: JsonObject, dated: Boolean) {
        open()
        openNew()
        fillIn()
        if (dated) pickDate()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        assertEquals("POST", server.request().method)
        addToLists(exam) // the server had saved it
        save()
        waitFor("Saved")
        assertTrue("it was sent again", server.noMoreRequests())
    }

    @Test
    fun `with no answer, a TBA one that was saved all the same isn't added twice`() = savedAllTheSame(tbaReply, dated = false)

    @Test
    fun `with no answer, a dated one that was saved all the same isn't added twice`() =
        savedAllTheSame(undated(json("exam-new"), "startTime", empty = JsonNull), dated = true)

    /** One with a time isn't what was sent without: an empty time stays empty. */
    @Test
    fun `with no answer, another Exam that is new isn't taken for it`() {
        open()
        openNew()
        fillIn()
        pickDate()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        server.request()
        addToLists(json("exam-new")) // at 14:00
        server.answer(201, example("exam-new"))
        save()
        waitFor("Saved")
        assertEquals("POST", server.request().method)
    }

    @Test
    fun `a refusal after an unanswered try still looks the first one up`() {
        open()
        openNew()
        fillIn()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        server.request()
        // Not in the list yet: it is sent again, changed, and refused.
        field("Title (required)").performTextReplacement(" ")
        server.answer(400, example("assignment-empty"))
        save()
        waitFor("Enter a title")
        server.request()
        addToLists(tbaReply)
        field("Title (required)").performTextReplacement("CA test 2")
        save()
        waitFor("Saved")
        assertTrue("it was sent again", server.noMoreRequests())
    }

    @Test
    fun `closed after no answer, it is listed without a refresh`() {
        open()
        openNew()
        fillIn()
        breakOff()
        save()
        waitFor("What you typed is still here.")
        addToLists(tbaReply)
        screen.onNodeWithContentDescription("Close").performClick()
        tap("Discard")
        waitFor("Exams with date TBA (2)")
    }

    @Test
    fun `signed out while the form is open, it is back after signing in, and never on the disk`() {
        open()
        openNew()
        fillIn()
        pickDate()
        server.answer(401, "{}")
        save()
        waitFor("You were signed out. Sign in again.")
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
        waitFor("Add Exam")
        waitFor("Fri 27 Nov 2026")
        field("Title (required)").assertTextContains("CA test 2")
        field("Topics").assertTextContains("Weeks 7 to 10")
        assertFalse(server.savedFiles.any { "Weeks 7 to 10" in it.readBytes().decodeToString() })
    }

    @Test
    fun `deleting asks first`() {
        openDetails()
        tap("Delete")
        waitFor("Delete CA test 1?")
        assertTrue(there("Its reminders stop. This can't be undone."))
        assertTrue(server.noMoreRequests())
        server.answer(server.page(204, ""))
        for (page in listOf(DASHBOARD, EXAMS)) server.pages[page] = server.page(500)
        tap("Delete Exam")
        waitFor("Deleted CA test 1")
        server.request().isFor("DELETE $EXAMS/$CA_TEST?expectedVersion=1", null)
        screen.onNode(hasText("CA test 1") and hasClickAction()).assertDoesNotExist()
    }

    @Test
    fun `one that is gone already counts as deleted`() {
        openDetails()
        tap("Delete")
        server.answer(404, json("error").getValue("404").toString())
        tap("Delete Exam")
        waitFor("Deleted CA test 1")
    }

    @Test
    fun `offline nothing can be added, edited or deleted, and it says why`() {
        open()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        screen.onNodeWithContentDescription("Add").assertDoesNotExist()
        screen.onNode(hasText("CA test 1") and hasClickAction()).performClick()
        waitFor("Delete")
        screen.onNodeWithText("Changes are off until you're connected.").assertExists() // in the details: Home's says more
        for (button in listOf("Edit", "Delete")) screen.onNodeWithText(button).assert(isNotEnabled())
    }

    private companion object {
        const val WAIT = 10_000L
        const val EXAMS = "/api/v1/exams"
        const val CA_TEST = "00000000-0000-4000-8000-000000000311"
    }
}
