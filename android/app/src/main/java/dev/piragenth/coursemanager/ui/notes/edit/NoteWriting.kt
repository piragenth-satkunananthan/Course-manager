package dev.piragenth.coursemanager.ui.notes.edit

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.api.NoteChange
import java.time.Clock
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** Can the app change this Note without harming it? If not, it is only shown. */
fun canWrite(note: Note) = (note.body as? JsonObject)?.let(::canEdit) == true

/**
 * The Note that is being written. It outlives the sign-in, as an open form does. In memory only: a Note's text may not be
 * written to the phone (A9). [owner] is whose it is: another account signing in must not see it.
 */
class NoteWriting private constructor(
    val id: String,
    val owner: String,
    val courseCode: String,
    version: Int,
    title: String,
    body: JsonObject,
    private val api: ApiClient,
    scope: CoroutineScope,
    clock: Clock,
) {
    constructor(note: Note, owner: String, api: ApiClient, scope: CoroutineScope, clock: Clock) :
        this(note.id, owner, note.courseCode, note.version, note.title, note.body as JsonObject, api, scope, clock)

    val saver = NoteSaver(version, scope, clock) { api.patch<NoteChange, Note>("/notes/$id", it) }
    val title = TextFieldState(title)

    /** The last title that isn't empty: it is the one that is saved. */
    var goodTitle = title
        private set
    var editor by mutableStateOf(open(body))
        private set

    private fun open(body: JsonObject) = NoteEditor(body).also { new -> new.onChange = { saver.change(body = new.doc) } }

    fun titleTyped() {
        val new = title.text.trim().toString()
        if (new.isEmpty() || new == goodTitle) return
        goodTitle = new
        saver.change(title = new)
    }

    fun keepMine(other: Note) = saver.resume(other, NoteChange(other.version, goodTitle, editor.doc))

    /** False when the app can't write in the other version. */
    fun loadOther(other: Note): Boolean {
        saver.resume(other, null)
        if (!canWrite(other)) return false
        goodTitle = other.title
        title.edit { replace(0, length, other.title) }
        editor = open(other.body as JsonObject)
        return true
    }

    /**
     * For when the phone closes the app in the background: Android keeps this in memory and gives it back. It takes little, so
     * a long Note isn't in it. That one is only lost if it couldn't be sent either when the app left the screen.
     */
    fun kept(): String? {
        if (!saver.unsaved) return null
        return ApiJson.encodeToString(Kept(id, owner, courseCode, saver.version, title.text.toString(), goodTitle, editor.doc)).takeIf { it.length <= MOST_KEPT }
    }

    @Serializable
    private class Kept(val id: String, val owner: String, val courseCode: String, val version: Int, val typed: String, val title: String, val body: JsonElement)

    companion object {
        private const val MOST_KEPT = 100_000

        fun from(kept: String, api: ApiClient, scope: CoroutineScope, clock: Clock): NoteWriting {
            val it = ApiJson.decodeFromString<Kept>(kept)
            return NoteWriting(it.id, it.owner, it.courseCode, it.version, it.title, it.body as JsonObject, api, scope, clock).apply {
                title.edit { replace(0, length, it.typed) }
                saver.change(it.title, it.body)
            }
        }
    }
}
