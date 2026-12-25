package dev.piragenth.coursemanager.ui.search

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.SearchResults
import java.net.URLEncoder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the Student looks for and what was found, in memory only (A9). */
class Search(private val api: ApiClient, private val scope: CoroutineScope) {
    class Found(val words: String, val results: SearchResults)

    val box = TextFieldState()
    var found by mutableStateOf<Found?>(null)
        private set

    /** Why the last search failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    var searching by mutableStateOf(false)
        private set
    private var job: Job? = null

    /** For what a link asks for. */
    fun look(words: String) = box.setTextAndPlaceCursorAtEnd(words.take(MAX))

    /** The box holds [text] now. It searches once the typing stops. */
    fun typed(text: String) {
        val words = text.trim()
        if (words == found?.words && problem == null) {
            stop()
            return
        }
        find(words, wait = PAUSE)
    }

    /** What was found may have changed. */
    fun again() = find(box.text.trim().toString(), wait = 0)

    private fun stop() {
        job?.cancel()
        searching = false
    }

    private fun find(words: String, wait: Long) {
        stop()
        problem = null
        if (words.length < MIN) {
            found = null
            return
        }
        searching = true
        job = scope.launch {
            delay(wait)
            when (val reply = api.get<SearchResults>("/search?q=${URLEncoder.encode(words, Charsets.UTF_8)}")) {
                is ApiResult.Ok -> found = Found(words, reply.value)
                is ApiResult.Refused -> problem = reply
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
            searching = false
        }
    }

    companion object {
        const val MIN = 2
        const val MAX = 100
        private const val PAUSE = 300L
    }
}
