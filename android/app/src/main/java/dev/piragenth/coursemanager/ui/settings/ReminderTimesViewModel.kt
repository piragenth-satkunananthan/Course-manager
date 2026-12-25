package dev.piragenth.coursemanager.ui.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.ReminderField
import dev.piragenth.coursemanager.api.ReminderSettings
import dev.piragenth.coursemanager.api.ReminderTimes
import dev.piragenth.coursemanager.ui.FormNotice
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/** Reminder settings. In memory only: they aren't on the list of what may be saved (A9). */
class ReminderTimesViewModel(private val api: ApiClient) : ViewModel() {
    /** The server's, with what the Student chose since. Null until they are read. */
    var settings by mutableStateOf<ReminderSettings?>(null)
        private set

    /** Chosen, and not yet confirmed by the server. */
    var chosen by mutableStateOf(emptySet<ReminderField>())
        private set
    var saving by mutableStateOf(false)
        private set

    /** Why the last read failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set

    /** Why the last save failed. */
    var notice by mutableStateOf<FormNotice?>(null)
        private set

    /** The server's message for each field, by its name in the API. */
    var errors by mutableStateOf<Map<String, String>>(emptyMap())
        private set

    /** Said once, in the bar at the bottom. */
    var saved by mutableStateOf(false)
        private set

    val canChange get() = settings != null && problem == null && !saving

    private var reading: Job? = null

    /** What was chosen stays; everything else becomes what the server has. */
    fun load() {
        if (reading?.isActive == true || saving) return
        reading = viewModelScope.launch {
            when (val reply = api.get<ReminderSettings>("/settings")) {
                is ApiResult.Ok -> {
                    val mine = settings?.notify
                    settings = if (mine == null) reply.value else reply.value.copy(notify = reply.value.notify.with(mine, chosen))
                    problem = null
                }
                is ApiResult.Refused -> problem = reply
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
        }
    }

    fun choose(field: ReminderField, change: (ReminderTimes) -> ReminderTimes) {
        val now = settings ?: return
        val times = change(now.notify)
        if (!canChange || times == now.notify) return
        settings = now.copy(notify = times)
        chosen += field // even if it is the old value again: a save without an answer may have reached the server
    }

    /** Sends what was chosen and nothing else, so a change made on the website meanwhile stays. */
    fun save() {
        val times = settings?.notify ?: return
        if (!canChange || chosen.isEmpty()) return
        reading?.cancel() // its answer could be from before the save
        saving = true
        notice = null
        errors = emptyMap()
        viewModelScope.launch {
            val reply = withContext(NonCancellable) { api.patch<JsonObject, ReminderSettings>("/settings", times.body(chosen)) }
            saving = false
            when (reply) {
                is ApiResult.Ok -> {
                    settings = reply.value
                    chosen = emptySet()
                    saved = true
                }
                is ApiResult.Refused -> {
                    errors = reply.error?.fieldErrors.orEmpty()
                    notice = FormNotice.Refused(errors["notify"] ?: reply.error?.message)
                    load() // it may be refused because of something changed on the website
                }
                ApiResult.NoConnection -> notice = FormNotice.NoConnection
                ApiResult.SignedOut -> Unit
            }
        }
    }

    fun shown() {
        saved = false
    }
}
