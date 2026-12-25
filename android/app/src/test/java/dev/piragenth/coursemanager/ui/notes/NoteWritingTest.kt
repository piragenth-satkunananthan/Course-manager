package dev.piragenth.coursemanager.ui.notes

import android.os.Looper
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.text.TextRange
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.NOTE as ID
import dev.piragenth.coursemanager.PretendServer.Companion.note
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.courses.COURSE
import dev.piragenth.coursemanager.ui.courses.COURSES_LIST
import dev.piragenth.coursemanager.ui.notes.edit.NoteWriting
import dev.piragenth.coursemanager.ui.notes.edit.WRITING
import java.time.Duration
import kotlinx.coroutines.MainScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Writing a Note: the page around the editor, whose own tests are in `edit`. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class NoteWritingTest : OpenedApp() {
    private val simple = """{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]},{"type":"paragraph","content":[{"type":"text","text":"Second line"}]}]}"""

    /** The example's Note with another title, text or version. */
    private fun reply(body: String = simple, version: Int = 1, title: String = "Week 5: Trees"): String {
        val note = Json.parseToJsonElement(example("note")).jsonObject
        val new = mapOf("body" to body, "version" to "$version", "title" to "\"$title\"").mapValues { Json.parseToJsonElement(it.value) }
        return JsonObject(note + new).toString()
    }

    private fun open(body: String = simple) {
        openHome()
        server.pages[note(ID)] = server.page(200, reply(body))
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        waitFor("Week 5: Trees")
        tap("Week 5: Trees")
        waitForScreen(NOTE)
    }

    private fun write(body: String = simple) {
        open(body)
        press("Edit")
        waitForScreen(WRITING)
    }

    private fun press(button: String) = screen.onNodeWithContentDescription(button).performClick()

    private fun line(text: String) = screen.onNode(hasText(text, substring = true) and hasSetTextAction())

    private fun select(text: String, from: Int, to: Int = from) {
        line(text).performClick()
        line(text).performTextInputSelection(TextRange(from + 1, to + 1)) // behind the invisible character
        screen.waitForIdle()
    }

    /** As a keyboard types it. */
    private fun type(text: String) {
        screen.runOnUiThread {
            val keyboard: InputConnection = checkNotNull(screen.activity.window.decorView.findFocus().onCreateInputConnection(EditorInfo()))
            keyboard.commitText(text, 1)
        }
        screen.waitForIdle()
    }

    private fun later(seconds: Long) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))
        screen.waitForIdle()
    }

    private fun saved() = server.request().let { asked ->
        assertEquals("PATCH ${note(ID)}", "${asked.method} ${asked.target}")
        Json.parseToJsonElement(asked.body!!.utf8()).jsonObject
    }

    private fun JsonObject.version() = getValue("expectedVersion").jsonPrimitive.content.toInt()

    private fun conflict(body: String) = server.answer(409, """{"error":{"code":"CONFLICT","message":"x","requestId":"r","current":${reply(body, version = 7, title = "Their title")}}}""")

    @Test
    fun `what is typed is saved by itself, and shows when going back`() {
        write()
        select("First line", 10)
        val typed = simple.replace("First line", "First line and more")
        server.answer(200, reply(typed, 2))
        type(" and more")
        later(2)
        waitFor("Saved ")
        val sent = saved()
        assertEquals(1, sent.version())
        assertEquals(Json.parseToJsonElement(typed), sent["body"])
        assertNull(sent["title"])

        server.answer(200, reply(typed, 3, "Trees"))
        server.pages[note(ID)] = server.page(200, reply(typed, 3, "Trees"))
        screen.onNode(hasText("Note title") and hasSetTextAction()).performTextReplacement("Trees ")
        press("Back") // doesn't wait
        waitForScreen(NOTE)
        assertEquals("""{"expectedVersion":2,"title":"Trees"}""", saved().toString())
        waitFor("First line and more")
        assertTrue(there("Trees"))
    }

    @Test
    fun `an empty title isn't saved`() {
        write()
        screen.onNode(hasText("Note title") and hasSetTextAction()).performTextReplacement(" ")
        waitFor("Enter a title. The last saved title is kept until you do.")
        later(5)
        press("Back")
        waitForScreen(NOTE)
        assertTrue(server.noMoreRequests())
        assertTrue(there("Week 5: Trees"))
    }

    @Test
    fun `the buttons, and Undo`() {
        write()
        screen.onNodeWithContentDescription("Bold").assertIsNotEnabled() // no cursor anywhere
        select("First line", 0, 5)
        press("Bold")
        screen.onNodeWithContentDescription("Bold").assertIsOn()
        press("Italic")
        press("List")
        screen.onNodeWithContentDescription("List").assertIsOn()
        select("Second line", 3)
        screen.onNodeWithContentDescription("Bold").assertIsOff()
        press("Heading")
        server.answer(200, reply(version = 2))
        later(2)
        val first = """{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"First","marks":[{"type":"bold"},{"type":"italic"}]},{"type":"text","text":" line"}]}]}]}"""
        val second = """{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Second line"}]}"""
        waitFor("Saved ")
        assertEquals(Json.parseToJsonElement("""{"type":"doc","content":[$first,$second]}"""), saved()["body"])
        repeat(4) { press("Undo") }
        screen.onNodeWithContentDescription("Undo").assertIsNotEnabled()
        server.answer(200, reply(version = 3))
        later(2)
        assertEquals(Json.parseToJsonElement(simple), saved()["body"])
    }

    @Test
    fun `bold without a selection is for what is typed next`() {
        write()
        select("First line", 10)
        press("Bold")
        type(" bold")
        press("Bold")
        type(" plain")
        server.answer(200, reply(version = 2))
        later(2)
        val typed = """{"type":"text","text":"First line"},{"type":"text","text":" bold","marks":[{"type":"bold"}]},{"type":"text","text":" plain"}"""
        assertEquals(Json.parseToJsonElement(simple.replace("""{"type":"text","text":"First line"}""", typed)), saved()["body"])
    }

    @Test
    fun `a link needs a real address, and can be removed`() {
        write()
        select("First line", 0, 5)
        press("Link")
        screen.onNode(hasText("Address") and hasSetTextAction()).performTextInput("javascript:x")
        tap("Save link")
        waitFor("Start the address with https://, http:// or mailto:")
        screen.onNode(hasText("Address") and hasSetTextAction()).performTextReplacement("https://a.example")
        tap("Save link")
        server.answer(200, reply(version = 2))
        later(2)
        val link = """{"type":"text","text":"First","marks":[{"type":"link","attrs":{"href":"https://a.example"}}]},{"type":"text","text":" line"}"""
        assertEquals(Json.parseToJsonElement(simple.replace("""{"type":"text","text":"First line"}""", link)), saved()["body"])
        select("First line", 2)
        press("Link")
        screen.onNode(hasText("https://a.example") and hasSetTextAction()).performTextReplacement("")
        tap("Save link")
        server.answer(200, reply(version = 3))
        later(2)
        assertEquals(Json.parseToJsonElement(simple), saved()["body"])
    }

    @Test
    fun `changed on another device, mine is kept`() {
        write()
        select("First line", 10)
        type(" mine")
        conflict(simple.replace("First", "Their first"))
        later(2)
        waitFor("This Note was changed on another device.")
        saved()
        server.answer(200, reply(simple.replace("First line", "First line mine"), 8))
        tap("Keep mine")
        waitFor("Saved ")
        val sent = saved()
        assertEquals(7, sent.version())
        assertEquals("Week 5: Trees", sent.getValue("title").jsonPrimitive.content)
        assertEquals(Json.parseToJsonElement(simple.replace("First line", "First line mine")), sent["body"])
    }

    @Test
    fun `changed on another device, the other version is loaded after a question`() {
        write()
        select("First line", 10)
        type(" mine")
        conflict(simple.replace("First line", "Their line"))
        later(2)
        waitFor("This Note was changed on another device.")
        tap("Load the other version")
        waitFor("Replace your text with the other version?")
        tap("Replace")
        waitFor("Their line")
        assertTrue(there("Their title"))
        assertFalse(there("mine") || there("This Note was changed on another device."))
        saved()
        select("Their line", 10)
        type("!")
        server.answer(200, reply(version = 8))
        later(2)
        assertEquals(7, saved().version())
    }

    @Test
    fun `without a connection it says so, goes on trying, and asks before leaving`() {
        write()
        select("First line", 10)
        type("!")
        repeat(2) { server.answer(500, "oops") }
        later(2)
        waitFor("Couldn't save. Retrying…")
        press("Back")
        waitFor("Discard what isn't saved?")
        tap("Keep editing")
        repeat(2) { saved() }
        server.answer(200, reply(version = 2))
        later(10)
        waitFor("Saved ")
        assertEquals(1, saved().version())
    }

    @Test
    fun `leaving the app saves at once`() {
        write()
        select("First line", 10)
        type("!")
        server.answer(200, reply(version = 2))
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        assertEquals(1, saved().version())
    }

    @Test
    fun `signed out while writing, the text is back after signing in, and never on the disk`() {
        write()
        select("First line", 10)
        type(" kept safe")
        server.answer(401)
        later(2)
        waitFor("You were signed out. Sign in again.")
        saved()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        server.answer(200, reply(version = 2))
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
        waitForScreen(WRITING)
        waitFor("First line kept safe")
        waitFor("Saved ")
        assertFalse(server.savedFiles.any { "kept safe" in it.readBytes().decodeToString() })
    }

    @Test
    fun `turning the phone loses nothing`() {
        write()
        select("First line", 10)
        type(" typed")
        screen.activityRule.scenario.recreate()
        show()
        waitForScreen(WRITING)
        waitFor("First line typed")
    }

    @Test
    fun `closed by the phone, what isn't saved comes back, and a saved Note keeps nothing`() {
        openHome()
        val scope = MainScope()
        val loaded = ApiJson.decodeFromString<Note>(reply())
        val writing = NoteWriting(loaded, EMAIL, server.parts.api, scope, server.clock)
        assertNull(writing.kept())
        writing.title.edit { append(" and more") }
        writing.titleTyped()
        val back = NoteWriting.from(checkNotNull(writing.kept()), server.parts.api, scope, server.clock)
        assertEquals("Week 5: Trees and more", back.title.text.toString())
        assertEquals(listOf(ID, EMAIL, 1), listOf(back.id, back.owner, back.saver.version))
        assertEquals(loaded.body, back.editor.doc)
        assertTrue(back.saver.unsaved)
        listOf(writing, back).forEach { it.saver.stop() }
    }

    @Test
    fun `Tamil and Sinhala`() {
        write()
        select("First line", 10)
        for (letters in listOf(" ", "ம", "ர", "ம்", " ", "ශ්", "රී")) type(letters)
        server.answer(200, reply(version = 2))
        later(2)
        assertEquals(Json.parseToJsonElement(simple.replace("First line", "First line மரம் ශ්රී")), saved()["body"])
    }

    @Test
    fun `a Note the app could harm is only shown`() {
        open("""{"type":"doc","content":[{"type":"table"},{"type":"paragraph"}]}""")
        assertTrue(there("Edit on the website"))
        screen.onNodeWithContentDescription("Edit").assertDoesNotExist()
    }

    private fun course() {
        openHome()
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        waitFor("Week 5: Trees")
    }

    private fun title() = screen.onNode(hasText("Note title") and hasSetTextAction())

    @Test
    fun `a new Note opens ready to be written`() {
        course()
        tap("Add Note")
        waitFor("Add a Note to EX2011")
        confirm("Add Note")
        waitFor("Enter a title")
        assertTrue(server.noMoreRequests())
        title().performTextInput(" Week 7: Graphs ")
        server.answer(400, """{"error":{"code":"VALIDATION","message":"x","requestId":"r","fieldErrors":{"title":"Not this one"}}}""")
        confirm("Add Note")
        waitFor("Not this one")
        assertEquals(Json.parseToJsonElement(example("note-new-request")), Json.parseToJsonElement(server.request().body!!.utf8()))
        server.answer(201, example("note-new"))
        confirm("Add Note")
        waitForScreen(WRITING)
        assertEquals("POST /api/v1/courses/${PretendServer.PRACTICAL}/notes", server.request().let { "${it.method} ${it.target}" })
        assertTrue(there("Week 7: Graphs") && there("Write here"))
        assertFalse(there("Add a Note to EX2011"))
        press("Back")
        waitForScreen(NOTE)
        press("Back")
        waitForScreen(COURSE)
    }

    @Test
    fun `a new Note without an answer may be there already, and says so`() {
        course()
        tap("Add Note")
        title().performTextInput("Week 7: Graphs")
        server.answer(server.lostConnection())
        confirm("Add Note")
        waitFor("No answer from the server, so the Note may have been added all the same.")
        server.request()
        assertTrue("not sent again by itself", server.noMoreRequests())
        tap("Cancel")
        assertFalse(there("Add a Note to EX2011"))
    }

    private fun signInAgain() {
        waitFor("You were signed out. Sign in again.")
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
    }

    private fun typedAndSignedOut() {
        course()
        tap("Add Note")
        title().performTextInput("Week 7: Graphs")
        server.answer(401, "{}")
        confirm("Add Note")
        waitFor("Email (required)")
    }

    @Test
    fun `the title of a new Note is still there after signing in again`() {
        typedAndSignedOut()
        signInAgain()
        waitFor("Add a Note to EX2011")
        assertTrue(there("Week 7: Graphs"))
    }

    @Test
    fun `another account doesn't see the title of a new Note`() {
        typedAndSignedOut()
        server.pages[PretendServer.SETTINGS] = server.page(200, example("settings").replace(EMAIL, "another@example.com"))
        signInAgain()
        waitFor("Overdue (2)")
        assertFalse(there("Add a Note to EX2011") || there("Week 7: Graphs"))
    }

    private fun confirm(button: String) = screen.onNode(hasText(button) and hasClickAction() and hasAnyAncestor(isDialog())).performClick()

    @Test
    fun `a Note is deleted after a question`() {
        open()
        press("Actions for this Note")
        tap("Delete Note")
        waitFor("Delete Week 5: Trees?")
        assertTrue(there("The Note and its 5 Attachments are deleted. It can't be undone."))
        tap("Cancel")
        assertTrue(server.noMoreRequests())
        server.answer(500, """{"error":{"code":"INTERNAL","message":"Couldn't delete the Note: some Attachments couldn't be erased. Try again.","requestId":"r"}}""")
        press("Actions for this Note")
        tap("Delete Note")
        confirm("Delete")
        waitFor("some Attachments couldn't be erased")
        assertEquals("DELETE ${note(ID)}", server.request().let { "${it.method} ${it.target}" })
        server.pages[PretendServer.notes(PretendServer.PRACTICAL)] = server.page(200, "[]")
        server.answer(204, "")
        press("Actions for this Note")
        tap("Delete Note")
        confirm("Delete")
        waitForScreen(COURSE)
        waitFor("Deleted Week 5: Trees")
        waitFor("No Notes yet.")
    }
}
