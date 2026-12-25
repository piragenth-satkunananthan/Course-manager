package dev.piragenth.coursemanager.ui.deadlines

import android.os.Bundle
import android.os.Parcel
import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.platform.app.InstrumentationRegistry
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.PretendServer.Companion.OLDER
import dev.piragenth.coursemanager.PretendServer.Companion.SETTINGS
import dev.piragenth.coursemanager.PretendServer.Companion.activity
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openAppSettings
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Deadlines, and both screens with no connection. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class DeadlinesTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun show(parts: AppParts = server.parts) = screen.setContent { AppTheme { App(parts) } }

    private fun openDeadlines() {
        server.signedIn()
        server.fullAccount()
        show()
        waitFor("Overdue (2)")
        screen.onNodeWithText("Deadlines").performClick()
        waitFor("This week (2)")
    }

    /** The app started again with no connection, on what the last run saved. */
    private fun openOffline() {
        val before = server.copyFile.readText()
        server.disconnect()
        show(server.newParts().apply { sessions.load() })
        waitFor("Offline.")
        assertEquals(before, server.copyFile.readText())
    }

    /** Saves a copy by loading everything once, as the app does. */
    private fun loadOnce(change: (String) -> String = { it }) {
        server.signedIn()
        server.fullAccount(change)
        val model = dev.piragenth.coursemanager.ui.StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        screen.waitUntil(WAIT) {
            screen.waitForIdle()
            server.copyFile.exists() && !model.loading
        }
    }

    private fun choose(chip: String) = screen.onNode(hasText(chip) and isSelectable()).performClick()

    private fun headings() = screen.onAllNodes(isHeading()).fetchSemanticsNodes().sortedBy { it.boundsInRoot.top }.map { it.config[SemanticsProperties.Text].single().text }

    /** Titles, from the top. */
    private fun rows(): List<String> = screen
        .onAllNodes(hasAnyAncestor(hasTestTag(DEADLINES_LIST)) and hasClickAction() and SemanticsMatcher("a row") { node -> node.config.getOrElseNullable(SemanticsProperties.Text) { null }?.any { " · " in it.text } == true })
        .fetchSemanticsNodes().sortedBy { it.boundsInRoot.top }.map { it.config[SemanticsProperties.Text][1].text }

    @Test
    fun `the website's groups, without archived Courses and Semesters`() {
        openDeadlines()
        assertEquals(listOf("Deadlines", "Overdue (2)", "This week (2)"), headings())
        assertEquals(listOf("Lab sheet 3", "Reading summary", "Group report", "Lab sheet 4"), rows())
        choose("Submitted")
        waitFor("Earlier (1)")
        assertEquals(listOf("Lab sheet 2"), rows())
        choose("Exams")
        waitFor("Later (2)")
        assertEquals(listOf("Deadlines", "Later (2)", "Date TBA (1)", "Earlier (1)"), headings())
        assertEquals(listOf("CA test 1", "Presentation", "Viva", "CA test 0"), rows())
    }

    @Test
    fun `one Course's, and the website's words when there are none`() {
        openDeadlines()
        screen.onNodeWithText("All Courses").performClick()
        screen.onNode(hasText("EX2020") and hasClickAction()).performClick()
        waitFor("Overdue (1)")
        assertEquals(listOf("Reading summary", "Group report"), rows())
        choose("Submitted")
        waitFor("No submitted Assignments for EX2020. Assignments you mark Submitted show here.")
        choose("Exams")
        waitFor("Earlier (1)")
        assertEquals(listOf("CA test 0"), rows())
    }

    @Test
    fun `the week ends on the Student's own last day`() {
        server.clock.now = Instant.parse("2026-11-22T05:00:00Z") // a Sunday
        server.pages[SETTINGS] = server.page(200, example("settings").replace("\"monday\"", "\"sunday\""))
        server.signedIn()
        server.fullAccount()
        show()
        waitFor("Overdue")
        screen.onNodeWithText("Deadlines").performClick()
        choose("Exams")
        waitFor("This week (2)")
    }

    @Test
    fun `details say everything, and the status can be set`() {
        openDeadlines()
        screen.onNodeWithText("Lab sheet 3").performClick()
        for (text in listOf("Questions 1 to 4", "The course page")) screen.onNodeWithText(text).assertExists()
        screen.onNode(hasText("In progress") and isSelectable()).assertIsSelected()
        val report = example("assignment-status").replace(REPORT, LAB_SHEET_3).replace("\"submitted\"", "\"todo\"")
        server.answer(200, report)
        screen.onAllNodesWithText("To do")[1].performClick() // the first is the list's filter
        waitFor("Lab sheet 3 is to do")
        server.request().let {
            assertEquals("PUT /api/v1/assignments/$LAB_SHEET_3/status", "${it.method} ${it.target}")
            assertEquals("""{"status":"todo"}""", it.body?.utf8())
        }
    }

    @Test
    fun `an Exam's details have its place and topics, Edit and Delete, and no status`() {
        openDeadlines()
        choose("Exams")
        waitFor("Later (2)")
        screen.onNodeWithText("CA test 1").performClick()
        for (text in listOf("Hall 2", "Weeks 1 to 6", "CA test")) screen.onNodeWithText(text).assertExists()
        screen.onNodeWithText("Status").assertDoesNotExist()
        for (button in listOf("Edit", "Delete")) screen.onNodeWithText(button).assertIsEnabled()
    }

    @Test
    fun `unticking gives back the status from before, here and on Home`() {
        openDeadlines()
        choose("Submitted")
        waitFor("Earlier (1)")
        screen.onNodeWithContentDescription("Mark Lab sheet 2 submitted").assertIsOn()
        val before = example("assignments").let { all -> Json.parseToJsonElement(all) as JsonArray }.map { it as JsonObject }.first { it["title"] == JsonPrimitive("Lab sheet 2") }
        server.answer(200, JsonObject(before + ("status" to JsonPrimitive("in_progress"))).toString())
        screen.onNodeWithContentDescription("Mark Lab sheet 2 submitted").performClick()
        waitFor("Lab sheet 2 is no longer submitted")
        assertEquals("""{"status":"unsubmitted"}""", server.request().body?.utf8())
        choose("To do")
        waitFor("Overdue (3)")
        screen.onNodeWithText("Lab sheet 2").performClick()
        screen.onNode(hasText("In progress") and isSelectable()).assertIsSelected()
    }

    @Test
    fun `offline, both screens open from the saved copy and nothing can be changed`() {
        loadOnce()
        openOffline()
        waitFor("Offline. Last updated 10:30. Changes are off until you're connected.")
        screen.onNodeWithText("Overdue (2)").assertExists()
        screen.onNodeWithText("EX2020 Tutorial").assertExists()
        for (left in listOf("Check these", "Recent changes", "Auto Changes are paused.")) assertFalse(left, there(left))
        screen.onNodeWithContentDescription("Mark Group report submitted").assertIsNotEnabled()

        screen.onNodeWithText("Deadlines").performClick()
        waitFor("This week (2)")
        assertTrue(there("Offline. Last updated 10:30."))
        screen.onNodeWithText("Lab sheet 3").performClick()
        waitFor("The description and other details aren't kept on this phone. Connect to see them.")
        waitFor("Changes are off until you're connected.")
        screen.onNode(hasText("In progress") and isSelectable()).assertIsNotEnabled()
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `offline the next day, Overdue and Due today come from the time now`() {
        loadOnce()
        server.clock.now = Instant.parse("2026-11-20T05:00:00Z")
        openOffline()
        waitFor("Offline. Last updated Thu 19 Nov, 10:30.")
        screen.onNodeWithText("Overdue (3)").assertExists()
        screen.onNodeWithText("Due today").assertExists()
        screen.onNodeWithText("EX2010 Tutorial").assertExists() // the new day's class
        assertFalse(there("EX2020 Tutorial"))
        assertFalse(there("Connect to see today's classes."))
    }

    @Test
    fun `offline weeks later, today's classes need a connection`() {
        loadOnce()
        server.clock.now = Instant.parse("2027-01-20T05:00:00Z")
        openOffline()
        screen.onNodeWithText("Connect to see today's classes.").assertExists()
    }

    @Test
    fun `connected again, Try again brings everything back`() {
        loadOnce()
        server.pages[DASHBOARD] = server.page(500)
        show(server.newParts().apply { sessions.load() })
        waitFor("Couldn't refresh. Last updated 10:30. Changes are off until this works.")
        server.fullAccount()
        screen.onNodeWithText("Try again").performClick()
        waitFor("Check these (4)")
        screen.onNodeWithContentDescription("Mark Group report submitted").assertIsEnabled()
    }

    /** Puts [MARKER] in every text the app may not save, whether the server sends it now or not. An object that isn't there stays so. */
    private fun marked(json: JsonElement): JsonElement = when (json) {
        is JsonArray -> JsonArray(json.map(::marked))
        is JsonObject -> JsonObject(
            json.mapValues { (name, value) ->
                when {
                    name in MAY_BE_SAVED || name in READ_AS_A_DATE -> value
                    (name in OBJECTS || name == "sessionChangeVersion") && value is JsonNull -> value // a version is a number
                    value is JsonPrimitive && (value.isString || value is JsonNull) -> JsonPrimitive(MARKER)
                    else -> marked(value)
                }
            } + ("addedLater" to JsonPrimitive(MARKER)),
        )
        else -> json
    }

    @Test
    fun `only the approved fields are saved`() {
        loadOnce { marked(Json.parseToJsonElement(it)).toString() }
        assertEquals(setOf("session", "copy", "phone"), server.savedFiles.map { it.name }.toSet())
        val copy = server.copyFile.readText()
        assertTrue("Group report" in copy && "Hall 2" in copy)
        assertTrue("2026-11-20" in copy && "Hall 4" in copy) // tomorrow's class, from the calendar
        for (file in server.savedFiles) assertFalse(file.name, MARKER in file.readText(Charsets.ISO_8859_1))
        // And the marker did reach the app: it shows it.
        show()
        waitFor("From $MARKER")
        assertFalse(MARKER in server.copyFile.readText())
    }

    /** Every entry's texts, names and links say [MARKER]. */
    private fun markedActivity(name: String) = example(name).replace(ACTIVITY_TEXTS, "$1\"$MARKER\"")

    @Test
    @Config(qualifiers = "w360dp-h9000dp-mdpi")
    fun `nothing from Activity is saved`() {
        server.signedIn()
        server.fullAccount()
        server.pages[activity("all")] = server.page(200, markedActivity("activity"))
        server.pages[OLDER] = server.page(200, markedActivity("activity-older"))
        show()
        waitFor("Overdue (2)")
        screen.onNodeWithText("Activity").performClick()
        for (text in listOf("Message mentions $MARKER", "Read $MARKER", "From $MARKER")) waitFor(text)
        fun shown() = screen.onAllNodesWithText(MARKER, substring = true).fetchSemanticsNodes().size
        val first = shown()
        screen.onNodeWithText("Show older").performClick()
        screen.waitUntil("older entries show", WAIT) { shown() > first }
        fun press(text: String) {
            val buttons = screen.onAllNodes(hasText(text) and hasClickAction() and isEnabled())
            screen.waitUntil("\"$text\" can be pressed", WAIT) { buttons.fetchSemanticsNodes().isNotEmpty() } // a reload may bring it
            buttons[0].performClick()
        }

        press("Add Assignment")
        waitFor("Description")
        screen.onNode(hasText("Title (required)") and hasSetTextAction()).performTextInput("Lab sheet 5")
        val added = example("assignment-from-message").replace(Regex("(\"description\": )\"[^\"]*\""), "$1\"$MARKER\"")
        server.pages["/api/v1/assignments"] = server.page(200, example("assignments").trim().removeSuffix("]") + ",$added]")
        server.answer(201, added)
        press("Save Assignment")
        waitFor("Saved")
        server.answer(200, markedActivity("auto-change-undone"))
        press("Undo")
        waitFor("Undone: $MARKER")
        server.answer(server.page(204, ""))
        press("Dismiss")
        waitFor("Dismissed")
        screen.waitUntil("the copy has the new Assignment", WAIT) {
            screen.waitForIdle()
            "Lab sheet 5" in server.copyFile.readText()
        }
        press("Add Assignment")
        waitFor("Description") // the form is open over the list, both with the marker
        assertTrue(shown() > 1)
        for (file in server.savedFiles) assertFalse(file.name, MARKER in file.readText(Charsets.ISO_8859_1))
        // Nor by Android, when it ends the app in the background.
        val saved = Bundle()
        screen.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(screen.activity, saved) }
        val parcel = Parcel.obtain().apply { writeBundle(saved) }
        for (charset in listOf(Charsets.UTF_8, Charsets.UTF_16LE)) assertFalse("in Android's state", MARKER in parcel.marshall().toString(charset))
        parcel.recycle()
    }

    @Test
    fun `sign out erases the copy`() {
        openDeadlines()
        screen.waitUntil(WAIT) { server.copyFile.exists() }
        screen.openAppSettings()
        server.answer(200, """{"success":true}""")
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Sign in to see what's due.")
        assertEquals(emptyList<String>(), server.savedFiles.map { it.name })
    }

    @Test
    fun `a session the server ended erases the copy`() {
        openDeadlines()
        screen.waitUntil(WAIT) { server.copyFile.exists() }
        server.pages[DASHBOARD] = server.page(401, example("error"))
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("You were signed out. Sign in again.")
        assertEquals(emptyList<String>(), server.savedFiles.map { it.name })
    }

    @Test
    fun `a copy that can't be read, or is from another version, is dropped`() {
        loadOnce()
        val good = server.copyFile.readText()
        for (bad in listOf("", "{", "{}", good.replaceFirst("\"version\":2", "\"version\":1"), good.replace("2026-11-19", "soon"))) {
            server.copyFile.writeText(bad)
            assertEquals(null, server.newParts().sessions.apply { load() }.savedCopy())
            assertFalse(server.copyFile.exists())
        }
    }

    @Test
    fun `another sign-in never sees the copy of the one before`() {
        loadOnce()
        server.parts.sessions.signedIn(mapOf("name" to "someone else's"))
        assertFalse(server.copyFile.exists())
    }

    private companion object {
        const val WAIT = 10_000L
        const val REPORT = "00000000-0000-4000-8000-000000000303"
        const val LAB_SHEET_3 = "00000000-0000-4000-8000-000000000301"
        const val MARKER = "NOT-TO-BE-SAVED"
        val ACTIVITY_TEXTS =
            Regex("""("(?:summary|reason|text|senderName|groupSubject|fileName|name|what|result|driveLink|courseCode)": )(?:null|"(?:[^"\\]|\\.)*")""")

        /** Title, Course, time, place and status of Deadlines and classes (A9), and what is needed to put them in their places. */
        val MAY_BE_SAVED = setOf(
            "id", "courseId", "semesterId", "classSessionId", "sessionChangeId", "type", "kind", "status", "title", "location",
            "courseCode", "courseColour", "code", "colour",
            "date", "dueDate", "dueTime", "dueAt", "startTime", "endTime", "originalDate", "originalStartTime",
        )
        val OBJECTS = setOf("offDay", "onlineLinkFrom")
        val READ_AS_A_DATE = setOf("archivedAt", "undoneAt", "sentAt", "since")
    }
}
