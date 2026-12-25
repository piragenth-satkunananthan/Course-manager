package dev.piragenth.coursemanager.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.AssignmentBody
import dev.piragenth.coursemanager.api.Attendance
import dev.piragenth.coursemanager.api.AttendanceBulk
import dev.piragenth.coursemanager.api.AttendanceKey
import dev.piragenth.coursemanager.api.AttendancePage
import dev.piragenth.coursemanager.api.AttendancePut
import dev.piragenth.coursemanager.api.AutoChange
import dev.piragenth.coursemanager.api.BatchUndone
import dev.piragenth.coursemanager.api.CalendarMonth
import dev.piragenth.coursemanager.api.ChatChange
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineBody
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.Decided
import dev.piragenth.coursemanager.api.ExamBody
import dev.piragenth.coursemanager.api.Marked
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.api.NoteCreate
import dev.piragenth.coursemanager.api.NoteSummary
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.api.PauseChange
import dev.piragenth.coursemanager.api.PossiblyMissed
import dev.piragenth.coursemanager.api.Proposal
import dev.piragenth.coursemanager.api.Resolve
import dev.piragenth.coursemanager.api.Resolved
import dev.piragenth.coursemanager.api.Semester
import dev.piragenth.coursemanager.api.Settings
import dev.piragenth.coursemanager.api.StatusChange
import dev.piragenth.coursemanager.api.UnknownCourse
import dev.piragenth.coursemanager.api.WeeklyClass
import dev.piragenth.coursemanager.files.FileOpener
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.session.DeadlineRef
import dev.piragenth.coursemanager.ui.Message.ClassDone.What
import dev.piragenth.coursemanager.ui.activity.ActivityLog
import dev.piragenth.coursemanager.ui.ask.Chat
import dev.piragenth.coursemanager.ui.deadlines.DeadlineDraft
import dev.piragenth.coursemanager.ui.deadlines.Drafts
import dev.piragenth.coursemanager.ui.deadlines.localDate
import dev.piragenth.coursemanager.ui.notes.NewNote
import dev.piragenth.coursemanager.ui.search.Search
import dev.piragenth.coursemanager.ui.timetable.ChangedMeanwhile
import dev.piragenth.coursemanager.ui.timetable.ClassChanges
import dev.piragenth.coursemanager.ui.timetable.ClassDraft
import dev.piragenth.coursemanager.ui.timetable.LinkDraft
import dev.piragenth.coursemanager.ui.timetable.TimesDraft
import dev.piragenth.coursemanager.ui.timetable.currentChange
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

    /** How many classes the server marked Present, which can be more or fewer than the phone knew of. */
    data class AllMarked(val count: Int) : Message

    /** The same as [MarkUnsure], for all of them. */
    data object MarksUnsure : Message

    data class Undone(val summary: String) : Message {
        override fun toString() = "Undone"
    }

    data object Dismissed : Message

    data class BatchUndone(val undone: Int, val skipped: Int) : Message

    data class Resolved(val applied: Int, val toCheck: Int) : Message

    data class Ignored(val name: String) : Message {
        override fun toString() = "Ignored"
    }

    data object ChatCleared : Message

    data class ClassDone(val what: What, val o: Occurrence) : Message {
        enum class What { Cancelled, Restored, UsualTime, ExtraRemoved, LinkRemoved, EveryLinkRemoved }
    }

    data object LinkSaved : Message

    /** The class wasn't what the Student was looking at any more, so nothing was sent. */
    data object ClassChanged : Message

    /** The same as [MarkUnsure], for a change to one class. */
    data object ClassUnsure : Message

    /** The same as [MarkUnsure], for Undo and Dismiss. */
    data object Unsure : Message
}

/**
 * What every screen behind the sign-in shows, loaded together so they always agree and are all there offline. It lives as
 * long as the sign-in.
 */
class StudentViewModel(private val parts: AppParts, private val drafts: Drafts = Drafts()) : ViewModel() {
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

    /** What the open screens need besides what every load brings. */
    private data class Wanted(val day: LocalDate?, val attendance: Boolean, val courseId: String?)

    private var attendanceOpen = false
    private var courseOpen: String? = null
    private val wanted get() = Wanted(chosenDay, attendanceOpen, courseOpen)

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

    /** "Mark all shown as Present" is on its way to the server. */
    private var markingAll by mutableStateOf(false)

    /** Classes with a change on its way to the server. */
    private val changingClasses = mutableStateMapOf<AttendanceKey, Unit>()
    private val classes = ClassChanges(api)

    /** Counts the start and the end of every change, so a reply asked for before one isn't shown after it. */
    private var changes = 0

    /** Undos and dismissed messages on their way to the server, by id. */
    private val pressed = mutableStateMapOf<String, Unit>()

    /** Opens the Class Files of Activity. */
    val opener = FileOpener(parts.files, viewModelScope)
    val activity = ActivityLog(api, viewModelScope)
    val search = Search(api, viewModelScope)
    val chat = Chat(api, viewModelScope, parts.lookEvery, ::load)

    /** The Student is on the website, to do what the app can't: whatever was loaded may be old when they are back. */
    private var onWebsite = false

    private val readingCopy = viewModelScope.launch {
        loaded = withContext(Dispatchers.IO) { sessions.savedCopy() }?.toLoaded()
    }

    fun isChanging(item: DeadlineItem) = item.id in changing

    fun isSubmitted(item: DeadlineItem) = changing[item.id] ?: item.submitted

    fun load() {
        activity.again()
        chat.again()
        if (loading) return
        loading = true
        loadJob = viewModelScope.launch {
            readingCopy.join()
            var changesBefore: Int
            var before: Wanted
            var reply: ApiResult<Loaded>
            do {
                changesBefore = changes
                before = wanted
                reply = ask(before)
                // Something else was opened meanwhile, which wasn't asked for. What the server leaves out isn't asked for again.
                val missed = reply is ApiResult.Ok && wanted != before && !reply.value.hasAllWanted()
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

    private fun Loaded.hasAllWanted() =
        hasMonth(YearMonth.from(day)) && (attendance != null || !attendanceOpen) && (courseOpen == null || course?.id == courseOpen)

    /** Asks for everything, and for what is [wanted] too. */
    private suspend fun ask(wanted: Wanted): ApiResult<Loaded> = coroutineScope {
        val at = clock.instant()
        val months = setOfNotNull(at.inColombo().toLocalDate(), wanted.day).map(YearMonth::from).distinct()
            .map { async { api.get<CalendarMonth>("/calendar?month=$it") } }
        val dashboard = async { api.get<Dashboard>("/dashboard") }
        val settings = async { api.get<Settings>("/settings") }
        val assignments = async { api.get<List<DeadlineItem>>("/assignments") }
        val exams = async { api.get<List<DeadlineItem>>("/exams") }
        val courses = async { api.get<List<Course>>("/courses") }
        val semesters = async { api.get<List<Semester>>("/semesters") }
        val attendance = if (wanted.attendance) async { api.get<AttendancePage>("/attendance?show=all") } else null
        val classes = wanted.courseId?.let { async { api.get<List<WeeklyClass>>("/courses/$it/class-sessions") } }
        val notes = wanted.courseId?.let { async { api.get<List<NoteSummary>>("/courses/$it/notes") } }
        awaitAll(dashboard, settings, assignments, exams, courses, semesters, *listOfNotNull(attendance).toTypedArray(), *months.toTypedArray())
            .firstNotNullOfOrNull { it.failure() }?.let { return@coroutineScope it }
        // A Course that was deleted elsewhere is refused by its own two. That must not keep everything else from loading.
        val opened = courses.await().value().find { it.id == wanted.courseId }
        if (opened != null) listOfNotNull(classes, notes).awaitAll().firstNotNullOfOrNull { it.failure() }?.let { return@coroutineScope it }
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
                everyCourse = courses.await().value(),
                semesters = semesters.await().value(),
                attendance = attendance?.await()?.value(),
                course = if (opened == null || classes == null || notes == null) null else CoursePage(
                    opened.id,
                    classes.await().value(),
                    notes.await().value(),
                    archived = if (opened.id in ids) emptyList() else
                        (assignments.await().value().map { Deadline(Deadline.ASSIGNMENT, it) } + exams.await().value().map { Deadline(Deadline.EXAM, it) })
                            .filter { it.item.courseId == opened.id }.sortedByDescending { it.item.localDate },
                ),
            ),
        )
    }

    private fun ApiResult<*>.failure(): ApiResult<Nothing>? = when (this) {
        is ApiResult.Ok -> null
        is ApiResult.Refused -> this
        ApiResult.NoConnection -> ApiResult.NoConnection
        ApiResult.SignedOut -> ApiResult.SignedOut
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
        val back = onWebsite.also { onWebsite = false }
        if (back || shown == null || shown.saved || age == null || age.isNegative || age >= STALE || !shown.isFromToday(now)) load()
    }

    fun toWebsite() {
        onWebsite = true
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

    /** The month view, at [month]: it needs all its days, where the day view needs one. */
    fun showMonth(month: YearMonth = YearMonth.from(day)) {
        if (month != YearMonth.from(day)) chosenDay = month.atDay(1).takeIf { month != YearMonth.from(today) }
        if (loaded?.hasMonth(month) != true) load()
    }

    fun openAttendance() {
        attendanceOpen = true
        if (loaded?.attendance == null) load()
    }

    fun closeAttendance() {
        attendanceOpen = false
        loadWithoutIt()
    }

    fun openCourse(id: String) {
        courseOpen = id
        if (loaded?.course?.id != id) load()
    }

    /** Only if it is still the open one: the next Course opens before this one closes. */
    fun closeCourse(id: String) {
        if (courseOpen != id) return
        courseOpen = null
        loadWithoutIt()
    }

    /** What a closed screen couldn't load must not leave the others saying "Couldn't refresh". */
    private fun loadWithoutIt() {
        if (problem is ApiResult.Refused) load()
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
                    loaded?.with(Deadline.ASSIGNMENT, reply.value)?.let { show(it) }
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

    fun isMarking(o: Occurrence) = markingAll || o.key in marking

    fun markOf(o: Occurrence) = if (o.key in marking) marking[o.key] else o.attendance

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

    val canMarkAll get() = canChange && !loading && !markingAll && marking.isEmpty()

    /**
     * Every class that has started and has no mark, in one Course or in all. The server knows them: a mark made elsewhere
     * stays, and asking twice changes nothing.
     */
    fun markAllPresent(courseId: String?) {
        if (markingAll || marking.isNotEmpty() || !canChange) return
        markingAll = true
        changes++
        viewModelScope.launch {
            val reply = api.post<AttendanceBulk, Marked>("/attendance/bulk", AttendanceBulk(courseId))
            changes++
            when (reply) {
                is ApiResult.Ok -> message = Message.AllMarked(reply.value.marked)
                is ApiResult.Refused -> message = Message.NotSaved(reply.error?.message, noConnection = false)
                ApiResult.NoConnection -> {
                    message = Message.MarksUnsure
                    problem = ApiResult.NoConnection
                }
                ApiResult.SignedOut -> Unit
            }
            if (reply != ApiResult.SignedOut) load()
            markingAll = false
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

    /** Is it there to show? If not, it may have been added a moment ago. */
    suspend fun has(type: String, id: String) = loaded?.find(type, id) != null || (loadNow() && loaded?.find(type, id) != null)

    /** True once what the server has now is shown. */
    suspend fun loadNow(): Boolean {
        val before = goodLoads.value
        load()
        loadJob?.join()
        return goodLoads.value != before
    }

    /** The server ended the session: the tap is kept for after the next sign-in, and this goes with the screen. */
    private suspend fun stayIfSignedOut() {
        if (sessions.session == null) awaitCancellation()
    }

    /** The open form, once it is known to be this Student's. */
    val draft get() = drafts.open?.takeIf { loaded?.saved == false && it.owner == owner }

    /** The Note that is being written, once it is known to be this Student's. */
    val writing get() = drafts.note?.takeIf { it.owner == owner }

    val newNote get() = drafts.newNote?.takeIf { loaded?.saved == false && it.owner == owner }

    fun addNote(course: Course) {
        if (canChange) drafts.newNote = NewNote(owner, course.id, course.code)
    }

    fun closeNewNote() {
        drafts.newNote = null
    }

    /** Then the new Note opens, ready to be written. */
    fun saveNewNote() {
        val new = newNote ?: return
        if (new.saving) return
        val title = new.title.text.trim().toString()
        if (title.isEmpty()) {
            new.problem = NewNote.Problem.NoTitle
            return
        }
        new.saving = true
        new.problem = null
        viewModelScope.launch {
            when (val reply = api.post<NoteCreate, Note>("/courses/${new.courseId}/notes", NoteCreate(title))) {
                is ApiResult.Ok -> {
                    drafts.newNote = null
                    drafts.write(reply.value, new.owner, parts)
                    load()
                }
                is ApiResult.Refused -> new.problem = NewNote.Problem.Refused(reply.error?.run { fieldErrors["title"] ?: message })
                ApiResult.NoConnection -> {
                    new.problem = NewNote.Problem.NoAnswer
                    load() // is it in the list?
                }
                ApiResult.SignedOut -> Unit // Sign in is showing; the title is still there after it
            }
            new.saving = false
        }
    }

    fun noteDeleted(title: String) {
        message = Message.Deleted(title)
        load()
    }

    val owner get() = loaded?.settings?.email?.loginEmail.orEmpty()

    fun add(type: String) = openForm(type, null)

    /** With what the message says: its group's Course, and for an Assignment its text. Saving it resolves the message. */
    fun addFrom(missed: PossiblyMissed, type: String) {
        val courseId = missed.courseId.takeIf { id -> loaded?.courses.orEmpty().any { it.id == id } }
        openForm(type, null, courseId.orEmpty(), if (type == Deadline.ASSIGNMENT) missed.text.orEmpty() else "", missed.inboxMessageId)
    }

    fun edit(deadline: Deadline) = openForm(deadline.type, deadline.item)

    private fun openForm(type: String, item: DeadlineItem?, courseId: String = "", description: String = "", from: String? = null) {
        val now = loaded
        if (!canChange || now == null) return
        val known = (if (type == Deadline.ASSIGNMENT) now.assignments else now.exams).map { it.id }.toSet()
        drafts.open = DeadlineDraft(type, owner, item, known, courseId, description, from)
    }

    /** After a try that got no answer the item may be on the server: it is shown before the Student adds it again. */
    fun closeForm() {
        val draft = drafts.open
        drafts.open = null
        if (draft?.unanswered != null || draft?.notice == FormNotice.NoConnection) load()
    }

    /** Saves the form. Whatever happens but a save, it stays open with what was typed. */
    fun save(draft: DeadlineDraft) {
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
                        drafts.open = null
                        loaded?.with(draft.type, reply.value)?.let { show(it) }
                        draft.from?.let(activity::remove)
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

    private suspend fun send(draft: DeadlineDraft): ApiResult<DeadlineItem> {
        val body = draft.body
        val before = draft.unanswered
        if (before != null) {
            // The last try may have been saved and only its answer lost. Sending it again would add it twice.
            when (val now = if (draft.isAssignment) api.get<List<DeadlineItem>>("/assignments") else api.get<List<DeadlineItem>>("/exams")) {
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
        draft.existing?.let { return change(it, body) }
        draft.unanswered = body
        val reply = when (body) {
            is AssignmentBody -> api.post<AssignmentBody, DeadlineItem>("/assignments", body.copy(possiblyMissedId = draft.from))
            is ExamBody -> api.post<ExamBody, DeadlineItem>("/exams", body.copy(possiblyMissedId = draft.from))
        }
        // A refusal says nothing about an earlier try that got no answer: that one is still looked up.
        if (reply is ApiResult.Refused && reply.status < 500) draft.unanswered = before
        return reply
    }

    private suspend fun change(item: DeadlineItem, body: DeadlineBody): ApiResult<DeadlineItem> = when (body) {
        is AssignmentBody -> api.patch<AssignmentBody, DeadlineItem>("/assignments/${item.id}", body.copy(expectedVersion = item.version))
        is ExamBody -> api.patch<ExamBody, DeadlineItem>("/exams/${item.id}", body.copy(expectedVersion = item.version))
    }

    private fun refused(draft: DeadlineDraft, reply: ApiResult.Refused) {
        val latest = reply.latest()
        if (latest != null) {
            draft.reload(latest)
            draft.notice = FormNotice.Reloaded(checkNotNull(reply.error).message)
            loaded?.with(draft.type, latest)?.let { show(it) }
        } else {
            draft.errors = reply.error?.fieldErrors.orEmpty()
            draft.notice = FormNotice.Refused(reply.error?.message)
        }
        // Its message was dealt with already, perhaps by a try that got no answer. Saving again adds another on purpose.
        val handled = reply.status == 409 && latest == null && draft.from != null
        if (handled) draft.from = null
        if (handled || reply.status == 404) load() // 404: deleted elsewhere
    }

    /** The item as it is now, when it changed meanwhile (409). */
    private fun ApiResult.Refused.latest(): DeadlineItem? = try {
        error?.current?.takeIf { status == 409 }?.let { ApiJson.decodeFromJsonElement<DeadlineItem>(it) }
    } catch (_: SerializationException) {
        null
    }

    /** The open form for one class, once it is known to be this Student's. */
    val classDraft get() = drafts.ofClass?.takeIf { loaded?.saved == false && it.owner == owner }

    fun isChanging(o: Occurrence) = o.key in changingClasses

    fun cancelClass(o: Occurrence) = changeClass(o, What.Cancelled) { classes.cancel(o) }

    /** Takes its change away. */
    fun restoreClass(o: Occurrence) {
        val what = when (o.status) {
            "extra" -> What.ExtraRemoved
            "cancelled" -> What.Restored
            else -> What.UsualTime
        }
        changeClass(o, what) { classes.restore(o) }
    }

    fun removeLink(o: Occurrence, every: Boolean) =
        changeClass(o, if (every) What.EveryLinkRemoved else What.LinkRemoved) { classes.setLink(o, link = null, every) }

    /** The phone doesn't work out the new timetable: whatever comes back, everything is loaded again before the class can be changed again. */
    private fun changeClass(o: Occurrence, done: What, send: suspend () -> ApiResult<Unit>) {
        if (isChanging(o) || !canChange) return
        changingClasses[o.key] = Unit
        changes++
        viewModelScope.launch {
            val reply = send()
            changes++
            when (reply) {
                is ApiResult.Ok -> message = Message.ClassDone(done, o)
                ChangedMeanwhile -> message = Message.ClassChanged
                is ApiResult.Refused -> message = Message.NotSaved(reply.error?.message, noConnection = false)
                ApiResult.NoConnection -> {
                    message = Message.ClassUnsure
                    problem = ApiResult.NoConnection
                }
                ApiResult.SignedOut -> Unit
            }
            if (reply != ApiResult.SignedOut) loadNow()
            changingClasses.remove(o.key)
        }
    }

    fun reschedule(o: Occurrence) = openForm(TimesDraft(owner, o, o.date))

    fun addExtraClass() = openForm(TimesDraft(owner, null, day))

    fun editLink(o: Occurrence) = openForm(LinkDraft(owner, o))

    private fun openForm(draft: ClassDraft) {
        if (canChange) drafts.ofClass = draft
    }

    fun closeClassForm() {
        val draft = drafts.ofClass
        drafts.ofClass = null
        if (draft?.notice == FormNotice.NoConnection || (draft as? TimesDraft)?.unanswered != null) load() // it may be on the server
    }

    /** Saves the form. Whatever happens but a save, it stays open. */
    fun save(draft: ClassDraft) {
        if (draft.saving) return
        val key = draft.o?.key
        draft.saving = true
        draft.notice = null
        draft.errors = emptyMap()
        if (key != null) changingClasses[key] = Unit
        changes++
        viewModelScope.launch {
            try {
                val reply = when (draft) {
                    is TimesDraft -> classes.save(draft)
                    is LinkDraft -> classes.setLink(checkNotNull(draft.o), draft.link.text.toString(), draft.every)
                }
                changes++
                when (reply) {
                    is ApiResult.Ok -> {
                        drafts.ofClass = null
                        message = if (draft is LinkDraft) Message.LinkSaved else Message.Saved
                        loadNow()
                    }
                    ChangedMeanwhile -> changedMeanwhile(draft)
                    is ApiResult.Refused -> refused(draft, reply)
                    ApiResult.NoConnection -> draft.notice = FormNotice.NoConnection
                    ApiResult.SignedOut -> Unit // the form is back after the next sign-in
                }
            } finally {
                draft.saving = false
                if (key != null) changingClasses.remove(key)
            }
        }
    }

    /** What was typed stays, for the class as it is now. */
    private suspend fun changedMeanwhile(draft: ClassDraft) {
        loadNow()
        if (draft is TimesDraft) {
            draft.notice = FormNotice.Own(R.string.extra_was_added)
            return
        }
        val old = checkNotNull(draft.o)
        val now = loaded?.occurrence(old.key.toString())
        if (now != null) draft.o = now
        draft.notice = if (now == null || now.cancelled) FormNotice.Own(R.string.class_not_there, old.date) else FormNotice.Own(R.string.class_changed_form)
    }

    private fun refused(draft: ClassDraft, reply: ApiResult.Refused) {
        val now = reply.currentChange()
        val o = draft.o
        when {
            draft is TimesDraft && now != null -> {
                draft.reload(now)
                draft.notice = FormNotice.Reloaded(checkNotNull(reply.error).message)
            }
            // Its change was taken away elsewhere, but the class is still there: saving again makes a new change.
            draft is TimesDraft && reply.status == 404 && draft.changeId != null && o?.classSessionId != null -> {
                draft.over(null, null)
                draft.notice = FormNotice.Own(R.string.class_changed_form)
            }
            reply.status == 404 && o != null -> draft.notice = FormNotice.Own(R.string.class_not_there, o.date)
            else -> {
                draft.errors = reply.error?.fieldErrors.orEmpty()
                draft.notice = FormNotice.Refused(reply.error?.message)
            }
        }
        if (reply.status == 404 || reply.status == 409) load()
    }

    fun delete(deadline: Deadline) {
        val item = deadline.item
        if (isChanging(item) || !canChange) return
        changing[item.id] = item.submitted
        changes++
        viewModelScope.launch {
            val reply = if (deadline.isAssignment) api.delete("/assignments/${item.id}?expectedVersion=${item.version}")
            else api.delete("/exams/${item.id}?expectedVersion=${item.version}")
            changes++
            when {
                // 404: it was deleted already, or an earlier try's answer was lost.
                reply is ApiResult.Ok || reply is ApiResult.Refused && reply.status == 404 -> {
                    loaded?.without(deadline.type, item.id)?.let { show(it) }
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

    fun isPressed(id: String) = id in pressed

    fun undo(change: AutoChange) = press(change.id, { api.post<Unit, AutoChange>("/auto-changes/${change.id}/undo", Unit) }) {
        loaded = loaded?.changed(it)
        activity.replace(it)
        Message.Undone(change.summary)
    }

    /** Everything a batch changed, newest first, but for what changed since. */
    fun undoBatch(batchId: String) = press(batchId, { api.post<Unit, BatchUndone>("/ai-batches/$batchId/undo", Unit) }) {
        Message.BatchUndone(it.undone.size, it.skipped.size)
    }

    fun undo(change: ChatChange) = press(change.id, { api.post<Unit, ChatChange>("/assistant/actions/${change.id}/undo", Unit) }) {
        activity.replace(it)
        chat.replace(it)
        Message.Undone(change.summary)
    }

    /** Apply on the chat's card: the only way its risky changes happen. */
    fun apply(proposal: Proposal) = press(proposal.id, { api.post<Unit, Decided>("/assistant/proposals/${proposal.id}/apply", Unit) }, ::decided)

    fun cancel(proposal: Proposal) = press(proposal.id, { api.post<Unit, Decided>("/assistant/proposals/${proposal.id}/cancel", Unit) }, ::decided)

    /** The card says what came of it, unless something stopped it halfway. */
    private fun decided(now: Decided): Message? {
        now.message?.let(chat::replace)
        return now.problem?.let { Message.NotSaved(it, noConnection = false) }
    }

    fun clearChat() = press(CHAT, { api.delete("/assistant/messages") }) {
        chat.cleared()
        Message.ChatCleared
    }

    /** [course] is what the message calls [unknown]: what waited for it is done now. */
    fun nicknameOf(unknown: UnknownCourse, course: Course) =
        press(unknown.id, { api.post<Resolve, Resolved>("/unknown-courses/${unknown.id}/resolve", Resolve("nickname", course.id)) }) {
            Message.Resolved(it.applied, it.possiblyMissed)
        }

    fun ignore(unknown: UnknownCourse) =
        press(unknown.id, { api.post<Resolve, Resolved>("/unknown-courses/${unknown.id}/resolve", Resolve("ignore")) }) { Message.Ignored(unknown.name) }

    fun dismiss(missed: PossiblyMissed) = press(
        missed.inboxMessageId,
        {
            val reply = api.post<Unit, Unit>("/possibly-missed/${missed.inboxMessageId}/dismiss", Unit)
            // 404: it was dealt with on the website, or an earlier try's answer was lost.
            if (reply is ApiResult.Refused && reply.status == 404) ApiResult.Ok(Unit) else reply
        },
    ) {
        activity.remove(missed.inboxMessageId)
        Message.Dismissed
    }

    /** Sends it once. Whatever comes back, everything is loaded again: an Undo shows on every screen, a refusal under its entry. */
    private fun <T> press(id: String, send: suspend () -> ApiResult<T>, done: (T) -> Message?) {
        if (isPressed(id) || !canChange) return
        pressed[id] = Unit
        changes++
        viewModelScope.launch {
            val reply = send()
            changes++
            when (reply) {
                is ApiResult.Ok -> message = done(reply.value)
                is ApiResult.Refused -> message = Message.NotSaved(reply.error?.message, noConnection = false)
                ApiResult.NoConnection -> {
                    message = Message.Unsure
                    problem = ApiResult.NoConnection
                }
                ApiResult.SignedOut -> Unit
            }
            if (reply != ApiResult.SignedOut) load()
            pressed.remove(id)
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

        /** What [isPressed] knows "Clear chat" by. */
        const val CHAT = "chat"
        private val STALE = Duration.ofMinutes(1)
    }
}
