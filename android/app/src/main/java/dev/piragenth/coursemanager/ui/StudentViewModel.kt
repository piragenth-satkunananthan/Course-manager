package dev.piragenth.coursemanager.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.PauseChange
import dev.piragenth.coursemanager.api.Semester
import dev.piragenth.coursemanager.api.Settings
import dev.piragenth.coursemanager.api.StatusChange
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the bar at the bottom says once. */
sealed interface Message {
    /** [asked]: the status the Student asked for. */
    data class StatusSaved(val title: String, val asked: String) : Message

    data object Resumed : Message

    /** Nothing was changed: [reason] is the server's own sentence, or null when there was no answer to read. */
    data class NotSaved(val reason: String?, val noConnection: Boolean) : Message
}

/**
 * What every screen behind the sign-in shows, loaded together so they always agree and are all there offline. It lives as
 * long as the sign-in.
 */
class StudentViewModel(parts: AppParts) : ViewModel() {
    private val api = parts.api
    private val sessions = parts.sessions
    private val clock = parts.clock
    private val session = sessions.session

    /** So the newest copy is the last one written. */
    private val oneByOne = Dispatchers.IO.limitedParallelism(1)

    /** Moves on each minute, and when the app comes back to the front. */
    var now: Instant by mutableStateOf(clock.instant())
        private set
    var loaded by mutableStateOf<Loaded?>(null)
        private set
    var loading by mutableStateOf(false)
        private set

    /** Why the last load failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    var resuming by mutableStateOf(false)
        private set
    var message by mutableStateOf<Message?>(null)
        private set

    /** Nothing is changed offline, or on top of an old copy: a tick that never reached the server is worse than none. */
    val canChange get() = loaded?.saved == false && problem != ApiResult.NoConnection

    /** Statuses on their way to the server, by Assignment: whether each will be Submitted. */
    private val changing = mutableStateMapOf<String, Boolean>()

    /** Counts the start and the end of every change, so a reply asked for before one isn't shown after it. */
    private var changes = 0

    private val readingCopy = viewModelScope.launch {
        loaded = withContext(Dispatchers.IO) { sessions.savedCopy() }?.toLoaded()
    }

    fun isChanging(item: DeadlineItem) = item.id in changing

    fun isSubmitted(item: DeadlineItem) = changing[item.id] ?: item.submitted

    fun load() {
        if (loading) return
        loading = true
        viewModelScope.launch {
            readingCopy.join()
            var changesBefore: Int
            var reply: ApiResult<Loaded>
            do {
                changesBefore = changes
                reply = ask()
            } while (reply is ApiResult.Ok && changesBefore != changes)
            now = clock.instant()
            when (val got = reply) {
                is ApiResult.Ok -> {
                    show(got.value)
                    problem = null
                }
                is ApiResult.Refused -> problem = got
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
            loading = false
        }
    }

    private suspend fun ask(): ApiResult<Loaded> = coroutineScope {
        val at = clock.instant()
        val dashboard = async { api.get<Dashboard>("/dashboard") }
        val settings = async { api.get<Settings>("/settings") }
        val assignments = async { api.get<List<DeadlineItem>>("/assignments") }
        val exams = async { api.get<List<DeadlineItem>>("/exams") }
        val courses = async { api.get<List<Course>>("/courses") }
        val semesters = async { api.get<List<Semester>>("/semesters") }
        for (reply in awaitAll(dashboard, settings, assignments, exams, courses, semesters)) {
            when (reply) {
                is ApiResult.Ok -> Unit
                is ApiResult.Refused -> return@coroutineScope reply
                ApiResult.NoConnection -> return@coroutineScope ApiResult.NoConnection
                ApiResult.SignedOut -> return@coroutineScope ApiResult.SignedOut
            }
        }
        val open = semesters.await().value().filter { it.archivedAt == null }.map { it.id }.toSet()
        val active = courses.await().value().filter { it.archivedAt == null && it.semesterId in open }
        val ids = active.map { it.id }.toSet()
        ApiResult.Ok(
            Loaded(
                at,
                dashboard.await().value(),
                assignments.await().value().filter { it.courseId in ids },
                exams.await().value().filter { it.courseId in ids },
                active,
                settings.await().value(),
            ),
        )
    }

    private fun <T> ApiResult<T>.value() = (this as ApiResult.Ok).value

    /** Shows it, and keeps it for when there is no connection. Nothing waits for the disk: a refresh meanwhile must work. */
    private fun show(new: Loaded) {
        loaded = new
        if (session != null) viewModelScope.launch(oneByOne) { sessions.keep(session, new.toSaved()) }
    }

    /** The app is in front (again): what it shows may be old. */
    fun inFront() {
        now = clock.instant()
        val shown = loaded
        val age = shown?.let { Duration.between(it.at, now) }
        if (shown == null || shown.saved || age == null || age.isNegative || age >= STALE || !shown.isFromToday(now)) load()
    }

    fun minute() {
        val newDay = loaded?.isFromToday(now) == true
        now = clock.instant()
        if (newDay && loaded?.isFromToday(now) == false) load()
    }

    /** The Submitted tick. Unticking gives back the status from before. */
    fun tick(item: DeadlineItem) = setStatus(item, if (item.submitted) DeadlineItem.UNSUBMITTED else DeadlineItem.SUBMITTED)

    /**
     * The tick shows at once and goes back if the server doesn't agree. On Home the Assignment stays in its place until the
     * next load, so a wrong tap can be undone where it was made.
     */
    fun setStatus(item: DeadlineItem, status: String) {
        if (isChanging(item) || !canChange) return
        changing[item.id] = status == DeadlineItem.SUBMITTED
        changes++
        viewModelScope.launch {
            val reply = api.put<StatusChange, DeadlineItem>("/assignments/${item.id}/status", StatusChange(status))
            changes++
            when (reply) {
                is ApiResult.Ok -> {
                    loaded?.with(reply.value)?.let { show(it) }
                    message = Message.StatusSaved(item.title, status)
                }
                is ApiResult.Refused -> {
                    message = Message.NotSaved(reply.error?.message, noConnection = false)
                    load() // it may have been deleted elsewhere: show what is true now
                }
                ApiResult.NoConnection -> notReached()
                ApiResult.SignedOut -> Unit
            }
            changing.remove(item.id)
        }
    }

    /** Resume on the paused banner. */
    fun resumeAutoChanges() {
        if (resuming || !canChange) return
        resuming = true
        changes++
        viewModelScope.launch {
            val reply = api.patch<PauseChange, Settings>("/settings", PauseChange(autoChangesPaused = false))
            changes++
            when (reply) {
                is ApiResult.Ok -> {
                    loaded = loaded?.run { copy(dashboard = dashboard.copy(banners = dashboard.banners.filter { it.kind != PAUSED })) }
                    message = Message.Resumed
                    load()
                }
                is ApiResult.Refused -> message = Message.NotSaved(reply.error?.message, noConnection = false)
                ApiResult.NoConnection -> notReached()
                ApiResult.SignedOut -> Unit
            }
            resuming = false
        }
    }

    private fun notReached() {
        message = Message.NotSaved(null, noConnection = true)
        problem = ApiResult.NoConnection
    }

    fun shown(shown: Message) {
        if (message == shown) message = null
    }

    companion object {
        const val PAUSED = "auto_changes_paused"
        private val STALE = Duration.ofMinutes(1)
    }
}
