package dev.piragenth.coursemanager.ui.settings

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.RecordingChange
import dev.piragenth.coursemanager.api.RecordingSettings
import dev.piragenth.coursemanager.ui.FormNotice
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Recording settings: each choice is saved at once, as on the website, and the typed name with its button. In memory only (A9). */
class RecordingSettingsViewModel(private val api: ApiClient) : ViewModel() {
    /** What the server has. Null until it is read. */
    var picture by mutableStateOf<RecordingSettings.Picture?>(null)
        private set
    /** The name being typed: the server's until it is changed. */
    val name = TextFieldState()
    val nameChanged get() = picture.let { it != null && name.text.trim().toString() != it.name }

    var saving by mutableStateOf(false)
        private set

    /** Why the last read failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set

    /** Why the last save failed. */
    var notice by mutableStateOf<FormNotice?>(null)
        private set

    /** Said once, in the bar at the bottom. */
    var saved by mutableStateOf(false)
        private set

    val canChange get() = picture != null && problem == null && !saving

    private var reading: Job? = null

    fun load() {
        if (reading?.isActive == true || saving) return
        reading = viewModelScope.launch {
            when (val reply = api.get<RecordingSettings>("/settings")) {
                is ApiResult.Ok -> {
                    show(reply.value.recording, keepTyped = nameChanged)
                    problem = null
                }
                is ApiResult.Refused -> problem = reply
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
        }
    }

    private fun show(now: RecordingSettings.Picture, keepTyped: Boolean) {
        picture = now
        if (!keepTyped) name.setTextAndPlaceCursorAtEnd(now.name)
    }

    fun saveName() = save(RecordingChange.Part(name = name.text.toString()))

    fun save(change: RecordingChange.Part) {
        if (!canChange) return
        reading?.cancel() // its answer could be from before the save
        saving = true
        notice = null
        saved = false
        viewModelScope.launch {
            val reply = withContext(NonCancellable) { api.patch<RecordingChange, RecordingSettings>("/settings", RecordingChange(change)) }
            saving = false
            when (reply) {
                is ApiResult.Ok -> {
                    show(reply.value.recording, keepTyped = nameChanged && change.name == null)
                    saved = true
                }
                is ApiResult.Refused -> notice = FormNotice.Refused(reply.error?.fieldErrors?.values?.firstOrNull() ?: reply.error?.message)
                ApiResult.NoConnection -> notice = FormNotice.NoConnection
                ApiResult.SignedOut -> Unit
            }
        }
    }

    fun shown() {
        saved = false
    }
}
