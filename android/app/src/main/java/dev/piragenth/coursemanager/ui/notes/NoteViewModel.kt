package dev.piragenth.coursemanager.ui.notes

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Attachment
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.files.FileKind
import dev.piragenth.coursemanager.files.FileOpener
import dev.piragenth.coursemanager.files.StoredFile
import dev.piragenth.coursemanager.files.StoredFiles
import dev.piragenth.coursemanager.files.Uploader
import java.time.Clock
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement

/** One Note, in memory only (A9). */
class NoteViewModel(private val api: ApiClient, private val files: StoredFiles, private val id: String, private val clock: Clock) : ViewModel() {
    class Shown(val note: Note, val rows: List<NoteRow>, val at: Instant)

    var shown by mutableStateOf<Shown?>(null)
        private set

    /** Why the last load failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    val gone get() = (problem as? ApiResult.Refused)?.status == 404
    val opener = FileOpener(files, viewModelScope)
    val uploader = Uploader(api, files, id, viewModelScope, onGone = ::load) { new -> change { all -> all.filter { it.id != new.id } + new } }

    /** What came of deleting an Attachment, for the bar at the bottom. */
    var deleted by mutableStateOf<Deleted?>(null)
        private set

    /** [name] is null when it couldn't be deleted; then [why] is the server's own sentence, if it gave one. */
    class Deleted(val name: String?, val why: String? = null)

    /** The whole Note was deleted here. */
    var noteDeleted by mutableStateOf(false)
        private set
    var deletingNote by mutableStateOf(false)
        private set

    fun deleteNote() {
        val note = shown?.note
        if (note == null || deletingNote || uploader.busy) return
        deletingNote = true
        viewModelScope.launch {
            val reply = api.delete("/notes/$id")
            if (reply is ApiResult.Ok || reply is ApiResult.Refused && reply.status == 404) {
                for (it in note.attachments) files.forget(StoredFile(FileKind.Attachment, it.id, it.fileName))
                noteDeleted = true
            } else if (reply != ApiResult.SignedOut) {
                deleted = Deleted(null, (reply as? ApiResult.Refused)?.error?.message)
            }
            deletingNote = false
        }
    }

    private var deleting = emptySet<String>()

    /** Counts the changes made here: an answer from before one of them doesn't know it yet. */
    private var changes = 0

    /** The screen is in front again. A Note that is a minute old may have been changed on the website. */
    fun inFront() {
        val at = shown?.at
        if (at == null || Duration.between(at, clock.instant()) >= Duration.ofMinutes(1)) load()
    }

    fun load() {
        if (loading) return
        loading = true
        viewModelScope.launch {
            var reply: ApiResult<Note>
            do {
                val before = changes
                reply = api.get("/notes/$id")
            } while (before != changes)
            when (reply) {
                is ApiResult.Ok -> {
                    val rows = withContext(Dispatchers.Default) { noteRows(reply.value.body) }
                    shown = Shown(reply.value, rows, clock.instant())
                    problem = null
                }
                is ApiResult.Refused -> {
                    problem = reply
                    if (gone) shown = null // it was deleted: its text may not stay
                }
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
            loading = false
        }
    }

    private fun change(attachments: (List<Attachment>) -> List<Attachment>) {
        changes++
        shown = shown?.run { Shown(note.with(attachments(note.attachments)), rows, at) }
    }

    /** It was written here: that shows at once, and the rest is asked for again. */
    fun wrote(title: String, body: JsonElement, version: Int) {
        changes++
        shown = shown?.run { Shown(note.with(title, body, version), noteRows(body), at) }
        load()
    }

    fun delete(attachment: Attachment) {
        if (attachment.id in deleting) return
        deleting += attachment.id
        viewModelScope.launch {
            val reply = api.delete("/attachments/${attachment.id}")
            if (reply is ApiResult.Ok || reply is ApiResult.Refused && reply.status == 404) { // gone already is as good
                change { all -> all.filter { it.id != attachment.id } }
                files.forget(StoredFile(FileKind.Attachment, attachment.id, attachment.fileName))
                deleted = Deleted(attachment.fileName)
            } else if (reply != ApiResult.SignedOut) {
                deleted = Deleted(null)
            }
            deleting -= attachment.id
        }
    }

    fun toldDeleted(told: Deleted) {
        if (deleted === told) deleted = null
    }
}
