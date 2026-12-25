package dev.piragenth.coursemanager.ui.notes.edit

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.api.NoteChange
import java.time.Clock
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonElement

sealed interface SaveStatus {
    data object Idle : SaveStatus

    data object Saving : SaveStatus

    data class Saved(val at: Instant) : SaveStatus

    /** No answer, or none that says anything: it is sent again by itself. */
    data object Retrying : SaveStatus

    /** The Note was changed elsewhere meanwhile: the Student chooses. */
    class Conflict(val other: Note) : SaveStatus

    /** The server won't take this text. The next change tries again. */
    data class Refused(val why: String?) : SaveStatus

    /** The Note was deleted elsewhere. */
    data object Gone : SaveStatus
}

/**
 * Saves a Note by itself, as the website does (src/lib/autosave.ts): 1.5 seconds after the last change, one save at a time,
 * and again after 2, 4, 8 and then every 30 seconds when no answer comes.
 */
class NoteSaver(
    var version: Int,
    private val scope: CoroutineScope,
    private val clock: Clock,
    private val send: suspend (NoteChange) -> ApiResult<Note>,
) {
    var status by mutableStateOf<SaveStatus>(SaveStatus.Idle)
        private set
    private var title: String? = null
    private var body: JsonElement? = null
    private var sending = false
    private var timer: Job? = null
    private var failures = 0
    private var closed = false

    /** Sent without an answer. One of them may be what the server has now, and then nothing was changed elsewhere. */
    private val unsure = ArrayDeque<NoteChange>()

    /** Something isn't on the server yet, or it isn't known to be. */
    val unsaved get() = sending || title != null || body != null

    fun change(title: String? = null, body: JsonElement? = null) {
        if (title != null) this.title = title
        if (body != null) this.body = body
        if (!stopped) after(WAIT)
    }

    /** The Student leaves the app or the Note, or is back: without waiting. */
    fun now() {
        timer?.cancel()
        scope.launch { run() }
    }

    /** Over the other version ("Keep mine"), or from it on ("Load the other version"). */
    fun resume(from: Note, mine: NoteChange?) {
        version = from.version
        title = mine?.title
        body = mine?.body
        failures = 0
        unsure.clear()
        status = SaveStatus.Idle
        if (mine != null) now()
    }

    /** What isn't saved is given up. One that is on its way may still arrive, but isn't sent again. */
    fun stop() {
        closed = true
        timer?.cancel()
        title = null
        body = null
    }

    private val stopped get() = closed || status is SaveStatus.Conflict || status == SaveStatus.Gone

    /** The save is a job of its own: a change that starts the wait again must not cut it off. */
    private fun after(milliseconds: Long) {
        timer?.cancel()
        timer = scope.launch {
            delay(milliseconds)
            scope.launch { run() }
        }
    }

    private suspend fun run() {
        if (stopped || sending || !unsaved) return
        timer?.cancel()
        val change = NoteChange(version, title, body)
        title = null
        body = null
        sending = true
        status = SaveStatus.Saving
        val reply = send(change)
        sending = false
        if (closed) return
        when (reply) {
            is ApiResult.Ok -> saved(reply.value.version)
            is ApiResult.Refused -> refused(reply, change)
            ApiResult.NoConnection -> again(change)
            ApiResult.SignedOut -> { // Sign in is showing; [now] goes on after it
                putBack(change)
                status = SaveStatus.Retrying
            }
        }
    }

    private suspend fun saved(new: Int) {
        version = new
        failures = 0
        unsure.clear()
        if (unsaved) run() else status = SaveStatus.Saved(clock.instant())
    }

    private suspend fun refused(reply: ApiResult.Refused, change: NoteChange) {
        val other = if (reply.status == 409) reply.error?.current?.let(::note) else null
        if (other != null) {
            val mine = (unsure + change).lastOrNull { it.isIn(other) }
            if (mine != null) {
                if (mine !== change) putBack(change)
                saved(other.version)
                return
            }
        }
        if (other == null && reply.status != 400 && reply.status != 404) return again(change)
        putBack(change)
        status = when {
            other != null -> SaveStatus.Conflict(other)
            reply.status == 404 -> SaveStatus.Gone
            else -> SaveStatus.Refused(reply.error?.run { fieldErrors["body"] ?: fieldErrors["title"] ?: message })
        }
    }

    private fun again(change: NoteChange) {
        unsure += change
        if (unsure.size > MOST_UNSURE) unsure.removeFirst()
        putBack(change)
        status = SaveStatus.Retrying
        after(RETRIES.getOrElse(failures++) { RETRIES.last() })
    }

    /** What was typed meanwhile is newer. */
    private fun putBack(change: NoteChange) {
        title = title ?: change.title
        body = body ?: change.body
    }

    private fun NoteChange.isIn(note: Note) = note.version == expectedVersion + 1 && (title == null || title == note.title) && (body == null || body == note.body)

    private fun note(current: JsonElement): Note? = try {
        ApiJson.decodeFromJsonElement(Note.serializer(), current)
    } catch (_: SerializationException) {
        null
    }

    private companion object {
        const val WAIT = 1_500L
        val RETRIES = listOf(2_000L, 4_000L, 8_000L, 30_000L)
        const val MOST_UNSURE = 5
    }
}
