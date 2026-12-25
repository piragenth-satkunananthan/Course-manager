package dev.piragenth.coursemanager.ui.notes

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.files.FileOpener
import dev.piragenth.coursemanager.files.StoredFiles
import java.time.Clock
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** One Note, in memory only (A9). */
class NoteViewModel(private val api: ApiClient, files: StoredFiles, private val id: String, private val clock: Clock) : ViewModel() {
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

    /** The screen is in front again. A Note that is a minute old may have been changed on the website. */
    fun inFront() {
        val at = shown?.at
        if (at == null || Duration.between(at, clock.instant()) >= Duration.ofMinutes(1)) load()
    }

    fun load() {
        if (loading) return
        loading = true
        viewModelScope.launch {
            when (val reply = api.get<Note>("/notes/$id")) {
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
}
