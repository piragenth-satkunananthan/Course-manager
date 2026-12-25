package dev.piragenth.coursemanager.ui.notes.edit

import dev.piragenth.coursemanager.api.ApiError
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.api.NoteChange
import java.time.Clock
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class NoteSaverTest {
    private val sent = mutableListOf<NoteChange>()
    private val replies = ArrayDeque<CompletableDeferred<ApiResult<Note>>>()

    private fun TestScope.saver() = NoteSaver(3, backgroundScope, Clock.systemUTC()) {
        sent += it
        replies.removeFirst().await()
    }

    private fun note(version: Int, title: String = "T", body: String = "a") = Note("n", "c", "EX", title, JsonPrimitive(body), version, emptyList())

    private fun answer(result: ApiResult<Note>) = replies.addLast(CompletableDeferred(result))

    private fun saved(version: Int) = answer(ApiResult.Ok(note(version)))

    private fun conflict(version: Int, body: String) {
        val now = """{"id":"n","courseId":"c","courseCode":"EX","title":"T","body":"$body","version":$version,"attachments":[]}"""
        answer(ApiResult.Refused(409, ApiError("CONFLICT", "x", current = ApiJson.parseToJsonElement(now))))
    }

    private fun NoteSaver.type(text: String) = change(body = JsonPrimitive(text))

    private fun wait(test: TestScope, milliseconds: Long) = test.run {
        advanceTimeBy(milliseconds)
        runCurrent()
    }

    private fun bodies() = sent.map { it.expectedVersion to (it.body as JsonPrimitive).content }

    @Test
    fun `it saves a moment after the last change, with only what changed`() = runTest {
        val saver = saver()
        saved(4)
        saver.type("a")
        wait(this, 1_000)
        saver.type("ab")
        wait(this, 1_400)
        assertTrue(sent.isEmpty() && saver.unsaved)
        wait(this, 100)
        assertEquals(listOf(3 to "ab"), bodies())
        assertEquals(null, sent.single().title)
        assertTrue(saver.status is SaveStatus.Saved && !saver.unsaved)
    }

    @Test
    fun `what is typed during a save follows it, with the new version`() = runTest {
        val saver = saver()
        val slow = CompletableDeferred<ApiResult<Note>>().also(replies::addLast)
        saver.type("a")
        wait(this, 1_500)
        saver.type("ab")
        wait(this, 5_000)
        assertEquals(1, sent.size) // never two at once, and the change didn't cut the first one off
        saved(5)
        slow.complete(ApiResult.Ok(note(4)))
        runCurrent()
        assertEquals(listOf(3 to "a", 4 to "ab"), bodies())
    }

    @Test
    fun `without an answer it tries again after 2, 4, 8 and then every 30 seconds`() = runTest {
        val saver = saver()
        repeat(6) { answer(ApiResult.NoConnection) }
        saver.type("a")
        wait(this, 1_500)
        for ((n, pause) in listOf(2, 4, 8, 30, 30).withIndex()) {
            assertEquals(SaveStatus.Retrying, saver.status)
            wait(this, pause * 1000L - 1)
            assertEquals(n + 1, sent.size)
            wait(this, 1)
            assertEquals(n + 2, sent.size)
        }
    }

    @Test
    fun `only the answer was lost, so there is nothing to choose`() = runTest {
        val saver = saver()
        answer(ApiResult.NoConnection)
        saver.type("a")
        wait(this, 1_500)
        saver.type("ab")
        conflict(4, "a") // the first one did arrive
        saved(5)
        wait(this, 1_500)
        assertEquals(listOf(3 to "a", 3 to "ab", 4 to "ab"), bodies())
        assertTrue(saver.status is SaveStatus.Saved && !saver.unsaved)
    }

    @Test
    fun `a change made elsewhere stops it, and either version can be kept`() = runTest {
        for (mine in listOf(true, false)) {
            sent.clear()
            val saver = saver()
            conflict(9, "other")
            saver.type("a")
            wait(this, 1_500)
            saver.type("ab")
            wait(this, 60_000)
            assertEquals(1, sent.size)
            val other = (saver.status as SaveStatus.Conflict).other
            if (mine) saved(10)
            saver.resume(other, if (mine) NoteChange(9, "T", JsonPrimitive("ab")) else null)
            wait(this, 60_000)
            assertEquals(if (mine) listOf(3 to "a", 9 to "ab") else listOf(3 to "a"), bodies())
            assertFalse(saver.unsaved)
        }
    }

    @Test
    fun `refused text waits for the next change, and a deleted Note for nothing`() = runTest {
        val saver = saver()
        answer(ApiResult.Refused(400, ApiError("VALIDATION", "x", fieldErrors = mapOf("body" to "This Note is too long to save"))))
        saver.type("long")
        wait(this, 60_000)
        assertEquals(SaveStatus.Refused("This Note is too long to save"), saver.status)
        answer(ApiResult.Refused(404, null))
        saver.type("short")
        wait(this, 60_000)
        saver.type("more")
        wait(this, 60_000)
        assertEquals(2, sent.size)
        assertTrue(saver.status == SaveStatus.Gone && saver.unsaved)
    }

    @Test
    fun `after Discard, one that was on its way isn't sent again`() = runTest {
        val saver = saver()
        val slow = CompletableDeferred<ApiResult<Note>>().also(replies::addLast)
        saver.type("a")
        wait(this, 1_500)
        saver.stop()
        slow.complete(ApiResult.NoConnection)
        wait(this, 90_000)
        assertEquals(1, sent.size)
    }

    @Test
    fun `signed out, it keeps the text and goes on when asked`() = runTest {
        val saver = saver()
        answer(ApiResult.SignedOut)
        saver.type("a")
        wait(this, 90_000)
        assertTrue(sent.size == 1 && saver.unsaved)
        saved(4)
        saver.now()
        runCurrent()
        assertFalse(saver.unsaved)
    }
}
