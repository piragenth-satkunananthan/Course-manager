package dev.piragenth.coursemanager.ui.home

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.PauseChange
import dev.piragenth.coursemanager.api.Settings
import dev.piragenth.coursemanager.api.StatusChange
import dev.piragenth.coursemanager.ui.inColombo
import java.time.Clock
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/** What the bar at the bottom says once. */
sealed interface HomeMessage {
    data class Ticked(val title: String, val submitted: Boolean) : HomeMessage

    data object Resumed : HomeMessage

    /** Nothing was changed: [reason] is the server's own sentence, or null when there was no answer to read. */
    data class NotSaved(val reason: String?, val noConnection: Boolean) : HomeMessage
}

class HomeViewModel(private val api: ApiClient, private val clock: Clock) : ViewModel() {
    /** Moves on each minute, and when the app comes back to the front. */
    var now: Instant by mutableStateOf(clock.instant())
        private set
    var dashboard by mutableStateOf<Dashboard?>(null)
        private set

    /** When [dashboard] was asked for. */
    var loadedAt by mutableStateOf<Instant?>(null)
        private set
    var loading by mutableStateOf(false)
        private set

    /** Why the last load failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    var twelveHour by mutableStateOf(false)
        private set
    var resuming by mutableStateOf(false)
        private set
    var message by mutableStateOf<HomeMessage?>(null)
        private set

    /** Ticks on their way to the server, by Assignment: what each is being set to. */
    private val ticking = mutableStateMapOf<String, Boolean>()

    /** Counts the start and the end of every tick and Resume, so a reply asked for before one isn't shown after it. */
    private var changes = 0

    fun isTicking(item: DeadlineItem) = item.id in ticking

    fun isSubmitted(item: DeadlineItem) = ticking[item.id] ?: item.submitted

    fun load() {
        if (loading) return
        loading = true
        viewModelScope.launch {
            val settings = async { api.get<Settings>("/settings") }
            var changesBefore: Int
            var askedAt: Instant
            var reply: ApiResult<Dashboard>
            do {
                changesBefore = changes
                askedAt = clock.instant()
                reply = api.get("/dashboard")
            } while (reply is ApiResult.Ok && changesBefore != changes)
            (settings.await() as? ApiResult.Ok)?.let { twelveHour = it.value.defaults.timeFormat == "12h" }
            now = clock.instant()
            when (val got = reply) {
                is ApiResult.Ok -> {
                    dashboard = got.value
                    loadedAt = askedAt
                    problem = null
                }
                is ApiResult.Refused -> problem = got
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
            loading = false
        }
    }

    /** The app is in front (again): what it shows may be old. */
    fun inFront() {
        minute()
        val age = loadedAt?.let { Duration.between(it, now) }
        if (age == null || age.isNegative || age >= STALE) load()
    }

    /** Yesterday's page would call yesterday's classes today's, so it goes. */
    fun minute() {
        now = clock.instant()
        val loaded = loadedAt ?: return
        if (loaded.inColombo().toLocalDate() == now.inColombo().toLocalDate()) return
        dashboard = null
        loadedAt = null
        load()
    }

    /**
     * Ticks or unticks Submitted. The tick shows at once and goes back if the server doesn't agree. The Assignment stays in
     * its place until the next load, so a wrong tap can be undone where it was made.
     */
    fun tick(item: DeadlineItem) {
        if (isTicking(item)) return
        val submit = !item.submitted
        ticking[item.id] = submit
        changes++
        viewModelScope.launch {
            val reply = api.put<StatusChange, DeadlineItem>("/assignments/${item.id}/status", StatusChange(if (submit) DeadlineItem.SUBMITTED else "unsubmitted"))
            changes++
            when (reply) {
                is ApiResult.Ok -> {
                    dashboard = dashboard?.with(reply.value)
                    message = HomeMessage.Ticked(item.title, reply.value.submitted)
                }
                is ApiResult.Refused -> {
                    message = HomeMessage.NotSaved(reply.error?.message, noConnection = false)
                    load() // it may have been deleted elsewhere: show what is true now
                }
                ApiResult.NoConnection -> message = HomeMessage.NotSaved(null, noConnection = true)
                ApiResult.SignedOut -> Unit
            }
            ticking.remove(item.id)
        }
    }

    /** Resume on the paused banner. */
    fun resumeAutoChanges() {
        if (resuming) return
        resuming = true
        changes++
        viewModelScope.launch {
            val reply = api.patch<PauseChange, Settings>("/settings", PauseChange(autoChangesPaused = false))
            changes++
            when (reply) {
                is ApiResult.Ok -> {
                    dashboard = dashboard?.run { copy(banners = banners.filter { it.kind != PAUSED }) }
                    message = HomeMessage.Resumed
                    load()
                }
                is ApiResult.Refused -> message = HomeMessage.NotSaved(reply.error?.message, noConnection = false)
                ApiResult.NoConnection -> message = HomeMessage.NotSaved(null, noConnection = true)
                ApiResult.SignedOut -> Unit
            }
            resuming = false
        }
    }

    fun shown(shown: HomeMessage) {
        if (message == shown) message = null
    }

    companion object {
        const val PAUSED = "auto_changes_paused"
        private val STALE = Duration.ofMinutes(1)
    }
}
