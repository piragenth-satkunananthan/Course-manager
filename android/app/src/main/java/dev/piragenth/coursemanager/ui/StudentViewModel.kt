package dev.piragenth.coursemanager.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.AssignmentBody
import dev.piragenth.coursemanager.api.Attendance
import dev.piragenth.coursemanager.api.AttendanceKey
import dev.piragenth.coursemanager.api.AttendancePut
import dev.piragenth.coursemanager.api.CalendarMonth
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.api.PauseChange
import dev.piragenth.coursemanager.api.Semester
import dev.piragenth.coursemanager.api.Settings
import dev.piragenth.coursemanager.api.StatusChange
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.session.DeadlineRef
import dev.piragenth.coursemanager.ui.deadlines.AssignmentDraft
import dev.piragenth.coursemanager.ui.deadlines.Drafts
import dev.piragenth.coursemanager.ui.deadlines.FormNotice
import dev.piragenth.coursemanager.ui.timetable.key
import dev.piragenth.coursemanager.ui.timetable.nextMark
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.decodeFromJsonElement

/** What the bar at the bottom says once. */
sealed interface Message {
    /** [asked]: the status the Student asked for. */
    data class StatusSaved(val title: String, val asked: String) : Message

    data object Resumed : Message

    data object Saved : Message

    data class Deleted(val title: String) : Message

    /** What a reminder was about has been deleted, or its Course archived. */
    data object ReminderGone : Message

    /** Nothing was changed: [reason] is the server's own sentence, or null when there was no answer to read. */
    data class NotSaved(val reason: String?, val noConnection: Boolean) : Message

    /** An Attendance mark was sent and no answer came: the server may have it all the same. */
    data object MarkUnsure : Message
}

/**
 * What every screen behind the sign-in shows, loaded together so they always agree and are all there offline. It lives as
 * long as the sign-in.
 */
class StudentViewModel(parts: AppParts, private val drafts: Drafts = Drafts()) : ViewModel() {
    private val api = parts.api
    private val sessions = parts.sessions
    private val clock = parts.clock
    private val reminders = parts.reminders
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

    /** The day the timetable was moved to. Null is today, whatever day that becomes. */
    private var chosenDay by mutableStateOf<LocalDate?>(null)
    val today: LocalDate get() = now.inColombo().toLocalDate()
    val day: LocalDate get() = chosenDay ?: today

    /** Puts the chosen day back when Android ended the app in the background: open details may be of a class in its month. */
    val daySaver = Saver<StudentViewModel, LocalDate>(
        save = { chosenDay },
        restore = {
            chosenDay = it
            this
        },
    )

    private var loadJob: Job? = null

    /** Counts the loads that worked. */
    private val goodLoads = MutableStateFlow(0)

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

    /** Attendance marks on their way to the server. Null is one being cleared, so ask with `in`. */
    private val marking = mutableStateMapOf<AttendanceKey, String?>()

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
        loadJob = viewModelScope.launch {
            readingCopy.join()
            var changesBefore: Int
            var dayBefore: LocalDate?
            var reply: ApiResult<Loaded>
            do {
                changesBefore = changes
                dayBefore = chosenDay
                reply = ask(dayBefore)
                // Moved on meanwhile, to a day that wasn't asked for. A day the server leaves out isn't asked for again.
                val missed = reply is ApiResult.Ok && chosenDay != dayBefore && day !in reply.value.days
            } while (reply is ApiResult.Ok && (changesBefore != changes || missed))
            now = clock.instant()
            when (val got = reply) {
                is ApiResult.Ok -> {
                    show(got.value)
                    problem = null
                    goodLoads.value++
                }
                is ApiResult.Refused -> problem = got
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
            loading = false
        }
    }

    /** Asks for everything, with the month of [day] too. */
    private suspend fun ask(day: LocalDate?): ApiResult<Loaded> = coroutineScope {
        val at = clock.instant()
        val months = setOfNotNull(at.inColombo().toLocalDate(), day).map(YearMonth::from).distinct()
            .map { async { api.get<CalendarMonth>("/calendar?month=$it") } }
        val dashboard = async { api.get<Dashboard>("/dashboard") }
        val settings = async { api.get<Settings>("/settings") }
        val assignments = async { api.get<List<DeadlineItem>>("/assignments") }
        val exams = async { api.get<List<DeadlineItem>>("/exams") }
        val courses = async { api.get<List<Course>>("/courses") }
        val semesters = async { api.get<List<Semester>>("/semesters") }
        for (reply in awaitAll(dashboard, settings, assignments, exams, courses, semesters, *months.toTypedArray())) {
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
                months.awaitAll().flatMap { it.value().days }.associate { day ->
                    day.date to Day(day.occurrences, day.offDay, day.deadlines.map { DeadlineRef(it.type, it.item.id) })
                },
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

    /** Moves the timetable to [date]. */
    fun goTo(date: LocalDate) {
        chosenDay = date.takeIf { it != today }
        if (loaded?.days?.containsKey(date) == false) load()
    }

    /** The Submitted tick. Unticking gives back the status from before. */
    fun tick(item: DeadlineItem) = setStatus(item, if (item.submitted) DeadlineItem.UNSUBMITTED else DeadlineItem.SUBMITTED)

    /**
     * The tick shows at once and goes back if the server doesn't agree. On Home the Assignment stays in its place until the
     * next load, so a wrong tap can be undone where it was made.
     */
    fun setStatus(item: DeadlineItem, status: String) {
        changeStatus(item, status)
    }

    private fun changeStatus(item: DeadlineItem, status: String): Job? {
        if (isChanging(item) || !canChange) return null
        changing[item.id] = status == DeadlineItem.SUBMITTED
        changes++
        return viewModelScope.launch {
            val reply = api.put<StatusChange, DeadlineItem>("/assignments/${item.id}/status", StatusChange(status))
            changes++
            when (reply) {
                is ApiResult.Ok -> {
                    loaded?.with(reply.value)?.let { show(it) }
                    message = Message.StatusSaved(item.title, status)
                    if (status == DeadlineItem.SUBMITTED) reminders.submitted(item.id)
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

    fun isMarking(o: Occurrence) = o.key in marking

    fun markOf(o: Occurrence) = if (isMarking(o)) marking[o.key] else o.attendance

    /** Present, Absent or Excused shows at once, and goes back if the server doesn't agree. Tapping the chosen one clears it. */
    fun mark(o: Occurrence, tapped: String) {
        if (isMarking(o) || !canChange) return
        val key = o.key
        val next = nextMark(o.attendance, tapped)
        marking[key] = next
        changes++
        viewModelScope.launch {
            val reply = if (next == null) api.delete("/attendance?${key.query}")
            else api.put<AttendancePut, Attendance>("/attendance", AttendancePut(next, key.classSessionId, key.date, key.sessionChangeId))
            changes++
            when (reply) {
                is ApiResult.Ok -> loaded = loaded?.marked(key, (reply.value as? Attendance)?.status)
                is ApiResult.Refused -> message = Message.NotSaved(reply.error?.message, noConnection = false)
                ApiResult.NoConnection -> {
                    message = Message.MarkUnsure
                    problem = ApiResult.NoConnection
                }
                ApiResult.SignedOut -> Unit
            }
            if (reply != ApiResult.SignedOut) load() // the warning and the number to mark, or what the server really has
            marking.remove(key)
        }
    }

    /** Does what a tapped reminder asks for. True when its details are to be opened; otherwise a message says what happened. */
    suspend fun follow(tap: ReminderTap): Boolean {
        readingCopy.join()
        if (!tap.submit) {
            // Without a connection it waits: Home says so meanwhile, and the item opens after the next load that works.
            if (loaded?.find(tap.type, tap.id) == null) {
                val before = goodLoads.value
                loadNow()
                goodLoads.first { it != before }
            }
            return (loaded?.find(tap.type, tap.id) != null).also { if (!it) message = Message.ReminderGone }
        }
        var item = loaded?.find(tap.type, tap.id)
        if (item == null || item.submitted || !canChange) {
            if (!loadNow()) {
                stayIfSignedOut()
                val refused = problem as? ApiResult.Refused
                message = Message.NotSaved(refused?.error?.message, noConnection = refused == null)
                return false
            }
            item = loaded?.find(tap.type, tap.id)
        }
        when {
            item == null -> message = Message.ReminderGone
            item.submitted -> message = Message.StatusSaved(item.title, DeadlineItem.SUBMITTED)
            else -> {
                val before = goodLoads.value
                changeStatus(item, DeadlineItem.SUBMITTED)?.join()
                stayIfSignedOut()
                loadJob?.join() // when it was refused: the item may have been deleted elsewhere
                if (goodLoads.value == before || loaded?.find(tap.type, tap.id) != null) return false
                message = Message.ReminderGone
            }
        }
        reminders.submitted(tap.id)
        return false
    }

    /** True once what the server has now is shown. */
    private suspend fun loadNow(): Boolean {
        val before = goodLoads.value
        load()
        loadJob?.join()
        return goodLoads.value != before
    }

    /** The server ended the session: the tap is kept for after the next sign-in, and this goes with the screen. */
    private suspend fun stayIfSignedOut() {
        if (sessions.session == null) awaitCancellation()
    }

    /** The open Assignment form, once it is known to be this Student's. */
    val draft get() = drafts.open?.takeIf { loaded?.saved == false && it.owner == owner }

    private val owner get() = loaded?.settings?.email?.loginEmail.orEmpty()

    fun addAssignment() = openForm(null)

    fun editAssignment(item: DeadlineItem) = openForm(item)

    private fun openForm(item: DeadlineItem?) {
        if (canChange) drafts.open = AssignmentDraft(owner, item, loaded?.assignments.orEmpty().map { it.id }.toSet())
    }

    fun closeForm() {
        drafts.open = null
    }

    /** Saves the form. Whatever happens but a save, it stays open with what was typed. */
    fun save(draft: AssignmentDraft) {
        if (draft.saving) return
        draft.saving = true
        draft.notice = null
        draft.errors = emptyMap()
        changes++
        viewModelScope.launch {
            try {
                val reply = send(draft)
                changes++
                when (reply) {
                    is ApiResult.Ok -> {
                        closeForm()
                        loaded?.with(reply.value)?.let { show(it) }
                        message = Message.Saved
                        load()
                    }
                    is ApiResult.Refused -> refused(draft, reply)
                    ApiResult.NoConnection -> draft.notice = FormNotice.NoConnection
                    ApiResult.SignedOut -> Unit // the form is back after the next sign-in
                }
            } finally {
                draft.saving = false
            }
        }
    }

    private suspend fun send(draft: AssignmentDraft): ApiResult<DeadlineItem> {
        val body = draft.body
        val before = draft.unanswered
        if (before != null) {
            // The last try may have been saved and only its answer lost. Sending it again would add it twice.
            when (val now = api.get<List<DeadlineItem>>("/assignments")) {
                is ApiResult.Ok -> now.value.find { it.id !in draft.known && before.made(it) }?.let {
                    draft.existing = it
                    draft.unanswered = null
                    if (body == before) return ApiResult.Ok(it)
                }
                is ApiResult.Refused -> return now
                ApiResult.NoConnection -> return ApiResult.NoConnection
                ApiResult.SignedOut -> return ApiResult.SignedOut
            }
        }
        draft.existing?.let { return api.patch("/assignments/${it.id}", body.copy(expectedVersion = it.version)) }
        draft.unanswered = body
        val reply = api.post<AssignmentBody, DeadlineItem>("/assignments", body)
        if (reply is ApiResult.Ok || reply is ApiResult.Refused && reply.status < 500) draft.unanswered = null
        return reply
    }

    private fun refused(draft: AssignmentDraft, reply: ApiResult.Refused) {
        val latest = reply.latest()
        if (latest != null) {
            draft.reload(latest)
            draft.notice = FormNotice.Reloaded(checkNotNull(reply.error).message)
            loaded?.with(latest)?.let { show(it) }
        } else {
            draft.errors = reply.error?.fieldErrors.orEmpty()
            draft.notice = FormNotice.Refused(reply.error?.message)
        }
        if (reply.status == 404) load() // deleted elsewhere
    }

    /** The item as it is now, when it changed meanwhile (409). */
    private fun ApiResult.Refused.latest(): DeadlineItem? = try {
        error?.current?.takeIf { status == 409 }?.let { ApiJson.decodeFromJsonElement<DeadlineItem>(it) }
    } catch (_: SerializationException) {
        null
    }

    fun delete(item: DeadlineItem) {
        if (isChanging(item) || !canChange) return
        changing[item.id] = item.submitted
        changes++
        viewModelScope.launch {
            val reply = api.delete("/assignments/${item.id}?expectedVersion=${item.version}")
            changes++
            when {
                // 404: it was deleted already, or an earlier try's answer was lost.
                reply is ApiResult.Ok || reply is ApiResult.Refused && reply.status == 404 -> {
                    loaded?.without(item.id)?.let { show(it) }
                    message = Message.Deleted(item.title)
                    load()
                }
                reply is ApiResult.Refused -> {
                    message = Message.NotSaved(reply.error?.message, noConnection = false)
                    load() // it may have changed: show what is true now
                }
                reply == ApiResult.NoConnection -> notReached()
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
