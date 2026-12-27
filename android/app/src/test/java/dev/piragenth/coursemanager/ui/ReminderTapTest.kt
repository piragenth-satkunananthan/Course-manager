package dev.piragenth.coursemanager.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.ViewModelProvider
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openAppSettings
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.reminders.Taps
import dev.piragenth.coursemanager.ui.theme.AppTheme
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What happens in the app after a reminder, or its Mark submitted button, was tapped. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class ReminderTapTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()
    private lateinit var model: StudentViewModel
    private val taps get() = ViewModelProvider(screen.activity)[Taps::class.java]

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun waitUntil(what: String, done: () -> Boolean) = screen.waitUntil(what, WAIT) {
        screen.waitForIdle()
        done()
    }

    private fun waitForHandled() = waitUntil("the tap is handled") { taps.open == null }

    private fun show(parts: AppParts = server.parts) = screen.setContent { AppTheme { App(parts) } }

    private fun signedInWithEverything() {
        server.signedIn()
        server.fullAccount()
    }

    private fun openHome() {
        signedInWithEverything()
        show()
        waitFor("Overdue (2)")
    }

    private fun id(title: String, list: String = "assignments") = Json.parseToJsonElement(example(list)).jsonArray.map { it.jsonObject }
        .single { it.getValue("title").jsonPrimitive.content == title }.getValue("id").jsonPrimitive.content

    private fun tap(title: String, submit: Boolean = false, list: String = "assignments") =
        tap(ReminderTap(list.removeSuffix("s"), id(title, list), submit))

    private fun tap(tap: ReminderTap) {
        screen.runOnUiThread { taps.add(tap) }
        screen.waitForIdle()
    }

    private fun saved(title: String, status: String) = JsonObject(
        Json.parseToJsonElement(example("assignment-status")).jsonObject +
            mapOf("id" to id(title), "title" to title, "status" to status).mapValues { JsonPrimitive(it.value) },
    ).toString()

    private fun signIn() {
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
        assertEquals("/api/auth/sign-in/email", server.request().target)
    }

    @Test
    fun `a tap opens the item, an Assignment or an Exam, from whichever screen`() {
        openHome()
        screen.onNodeWithText("Deadlines").performClick()
        tap("Lab sheet 3")
        waitFor("Questions 1 to 4")
        waitForHandled()
        tap("CA test 1", list = "exams")
        waitFor("Weeks 1 to 6")
        waitForHandled()
        screen.onNodeWithText("Questions 1 to 4").assertDoesNotExist()
    }

    @Test
    fun `a tap opens an item that isn't in the saved copy yet`() {
        server.signedIn()
        show()
        waitFor("No classes today.")
        server.fullAccount()
        tap("Lab sheet 3")
        waitFor("Questions 1 to 4")
        waitForHandled()
    }

    @Test
    fun `a tap closes another item's details first, and Mark submitted leaves none open`() {
        openHome()
        tap("Reading summary")
        waitFor("Edit")
        waitForHandled()
        server.answer(200, saved("Lab sheet 3", "submitted"))
        tap("Lab sheet 3", submit = true)
        waitFor("Marked Lab sheet 3 submitted")
        assertEquals(0, screen.onAllNodes(isDialog()).fetchSemanticsNodes().size)
    }

    @Test
    fun `Mark submitted says Submitted only after the server agrees, and then clears the reminder`() {
        openHome()
        server.answer(200, saved("Lab sheet 3", "submitted"), delayMs = 500)
        tap("Lab sheet 3", submit = true)
        val request = server.request()
        assertEquals("PUT /api/v1/assignments/${id("Lab sheet 3")}/status", "${request.method} ${request.target}")
        assertEquals("""{"status":"submitted"}""", request.body?.utf8())
        assertTrue(!there("Marked Lab sheet 3 submitted"))
        assertEquals(emptyList<String>(), server.phone.cancelled)
        waitFor("Marked Lab sheet 3 submitted")
        assertEquals(listOf("assignment ${id("Lab sheet 3")}"), server.phone.cancelled)
        waitForHandled()
    }

    @Test
    fun `a newer tap doesn't cancel a Mark submitted that is still loading`() {
        signedInWithEverything()
        server.pages[PretendServer.DASHBOARD] = server.page(200, example("dashboard"), delayMs = 1_000)
        val titles = listOf("Lab sheet 3", "Reading summary")
        for (title in titles) server.answer(200, saved(title, "submitted"))
        show()
        for (title in titles) tap(title, submit = true)
        tap("CA test 1", list = "exams")
        assertTrue(server.noMoreRequests())
        waitFor("Weeks 1 to 6")
        waitForHandled()
        assertEquals(titles.map { "PUT /api/v1/assignments/${id(it)}/status" }, List(2) { server.request() }.map { "${it.method} ${it.target}" })
        assertEquals(titles.map { "assignment ${id(it)}" }, server.phone.cancelled)
    }

    @Test
    fun `Mark submitted on one that was deleted elsewhere says so and clears its reminder`() {
        openHome()
        server.answer(404, Json.parseToJsonElement(example("error")).jsonObject.getValue("404").toString())
        server.pages["/api/v1/assignments"] = server.page(200, "[]")
        server.pages[PretendServer.DASHBOARD] = server.page(200, example("dashboard-empty"))
        tap("Lab sheet 3", submit = true)
        waitFor("That Assignment or Exam isn't there any more.")
        waitForHandled()
        assertEquals(listOf("assignment ${id("Lab sheet 3")}"), server.phone.cancelled)
    }

    @Test
    fun `a tick in the app clears the reminder too, and taking it back doesn't`() {
        openHome()
        server.answer(200, saved("Lab sheet 3", "in_progress"))
        tap("Lab sheet 3")
        waitFor("Questions 1 to 4")
        screen.onNode(hasText("To do") and isSelectable()).performClick()
        waitFor("is to do")
        assertEquals(emptyList<String>(), server.phone.cancelled)
        server.answer(200, saved("Lab sheet 3", "submitted"))
        screen.onNode(hasText("Submitted") and isSelectable()).performClick()
        waitFor("Marked Lab sheet 3 submitted")
        assertEquals(listOf("assignment ${id("Lab sheet 3")}"), server.phone.cancelled)
    }

    @Test
    fun `Mark submitted, refused, says nothing was changed and keeps the reminder`() {
        openHome()
        server.answer(500)
        tap("Lab sheet 3", submit = true)
        waitFor("Something went wrong. Try again.")
        waitForHandled()
        assertEquals(emptyList<String>(), server.phone.cancelled)
    }

    @Test
    fun `Mark submitted without a connection says nothing was changed and keeps the reminder`() {
        openHome()
        server.disconnect()
        tap("Lab sheet 3", submit = true)
        waitFor("Couldn't reach the server, so nothing was changed. Try again.")
        waitForHandled()
        assertEquals(emptyList<String>(), server.phone.cancelled)
    }

    @Test
    fun `Mark submitted on the saved copy isn't sent before a load, nor later when that load failed`() {
        openHome()
        waitUntil("a copy is saved") { server.copyFile.exists() }
        server.pages[PretendServer.DASHBOARD] = server.page(500)
        val restarted = server.newParts().apply { sessions.load() }
        screen.runOnUiThread { model = StudentViewModel(restarted) }
        val opens = screen.runOnUiThread<Deferred<Boolean>> { MainScope().async { model.follow(ReminderTap("assignment", id("Lab sheet 3"), submit = true)) } }
        waitUntil("it is followed") { opens.isCompleted }
        assertEquals(Message.NotSaved(null, noConnection = false), model.message)
        server.fullAccount()
        screen.runOnUiThread { model.load() }
        waitUntil("it is loaded") { model.loaded?.saved == false }
        assertTrue(server.noMoreRequests())
        assertEquals(emptyList<String>(), server.phone.cancelled)
    }

    @Test
    fun `an already submitted one stays submitted, nothing is sent, and the reminder goes`() {
        openHome()
        tap("Lab sheet 2", submit = true)
        waitFor("Marked Lab sheet 2 submitted")
        assertTrue(server.noMoreRequests())
        assertEquals(listOf("assignment ${id("Lab sheet 2")}"), server.phone.cancelled)
    }

    @Test
    fun `an item that is gone says so, and Mark submitted clears its reminder`() {
        openHome()
        val gone = "00000000-0000-4000-8000-00000000dead"
        tap(ReminderTap("exam", gone, submit = false))
        waitFor("That Assignment or Exam isn't there any more.")
        waitForHandled()
        assertEquals(emptyList<String>(), server.phone.cancelled)
        tap(ReminderTap("assignment", gone, submit = true))
        waitUntil("the reminder is cleared") { server.phone.cancelled.toList() == listOf("assignment $gone") }
        waitForHandled()
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `a tap without a connection opens the item once it loads`() {
        server.signedIn()
        server.pages[PretendServer.DASHBOARD] = server.page(500)
        show()
        waitFor("Something went wrong. Try again.")
        tap("Reading summary")
        screen.waitForIdle()
        tap("Lab sheet 3") // the newer one counts
        waitFor("Something went wrong. Try again.")
        assertEquals("the tap is kept", id("Lab sheet 3"), taps.open?.id)
        server.fullAccount()
        screen.waitUntil(WAIT) {
            if (there("Try again")) screen.onNodeWithText("Try again").performClick()
            there("Questions 1 to 4")
        }
        waitForHandled()
    }

    @Test
    fun `a tap waits for the next sign-in when the server ended the session`() {
        openHome()
        server.answer(401)
        tap("Lab sheet 3", submit = true)
        assertEquals("PUT", server.request().method)
        waitFor("You were signed out. Sign in again.")
        assertEquals(id("Lab sheet 3"), taps.open?.id)
        signIn()
        server.answer(200, saved("Lab sheet 3", "submitted"))
        waitFor("Marked Lab sheet 3 submitted")
        assertEquals("PUT", server.request().method)
        waitForHandled()
    }

    @Test
    fun `a tap while signed out waits, and one that waited is dropped when the Student signs out`() {
        server.parts.sessions.load()
        server.fullAccount()
        show()
        tap("Lab sheet 3")
        waitFor("Sign in to see what's due.")
        signIn()
        waitFor("Questions 1 to 4")
        waitForHandled()

        server.pages[PretendServer.DASHBOARD] = server.page(500)
        tap(ReminderTap("assignment", "00000000-0000-4000-8000-00000000dead", submit = false))
        screen.waitForIdle()
        assertTrue(taps.open != null)
        runBlocking { server.parts.api.signOutHere() }
        waitFor("Sign in to see what's due.")
        assertNull(taps.open)
    }

    @Test
    fun `a tap with the Assignment form open waits until the form closes`() {
        openHome()
        screen.onNodeWithContentDescription("Add").performClick()
        screen.onNodeWithText("Add Assignment").performClick()
        waitFor("Title (required)")
        screen.onNodeWithText("Title (required)").performTextInput("Typed so far")
        tap("Lab sheet 3")
        screen.waitForIdle()
        screen.onNodeWithText("Typed so far").assertExists()
        assertTrue(!there("Questions 1 to 4"))
        screen.onNodeWithContentDescription("Close").performClick()
        screen.onNodeWithText("Discard").performClick()
        waitFor("Questions 1 to 4")
        screen.onNode(hasText("In progress") and isSelectable()).assertIsSelected()
    }

    @Test
    fun `a tap with a typed name in Zoom waits until it is discarded`() {
        openHome()
        server.pages[PretendServer.SETTINGS] = server.page(200, example("settings-resumed"))
        screen.openAppSettings()
        waitFor("Recording settings")
        screen.onNodeWithText("Recording settings").performClick()
        waitFor("joins each class as")
        screen.onNode(hasSetTextAction()).performTextReplacement("Typed so far")
        screen.waitForIdle() // the app knows of it before anyone can tap
        tap("Lab sheet 3")
        screen.onNodeWithText("Typed so far").assertExists()
        assertTrue(!there("Questions 1 to 4"))
        screen.onNodeWithContentDescription("Back").performClick()
        screen.onNodeWithText("Discard").performClick()
        waitFor("Questions 1 to 4")
        waitForHandled()
    }

    private companion object {
        const val WAIT = 10_000L
    }
}
