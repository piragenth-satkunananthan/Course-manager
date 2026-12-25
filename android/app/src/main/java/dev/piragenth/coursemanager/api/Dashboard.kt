package dev.piragenth.coursemanager.api

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

/**
 * `GET /dashboard` (src/shared/schemas/dashboard.ts): the fields Home shows. A field the server always sends has no
 * default, so a reply without it is an error and never looks like "nothing due". Kinds, statuses and colours stay text,
 * so a new one isn't a crash.
 */
@Serializable
data class Dashboard(
    val overdue: List<Deadline>,
    val todaySessions: List<Occurrence>,
    val todayOffDay: OffDay?,
    val attendance: AttendanceToday,
    val upcoming: List<Deadline>,
    val tbaExams: List<DeadlineItem>,
    val highlightedChanges: List<AutoChange>,
    val recentAutoChanges: List<AutoChange>,
    val banners: List<Banner>,
    val dueSoonDays: Int,
    /** What to show, in the Student's order. */
    val sections: List<String>,
)

@Serializable
data class Deadline(val type: String, val item: DeadlineItem) {
    val isAssignment get() = type == ASSIGNMENT

    companion object {
        const val ASSIGNMENT = "assignment"
        const val EXAM = "exam"
    }
}

/** An Assignment has a due date and time; an Exam a date and start time, either of which may be to be announced. */
@Serializable
data class DeadlineItem(
    val id: String,
    val courseId: String,
    val courseCode: String,
    val courseColour: String,
    val title: String,
    @Serializable(DateText::class) val dueDate: LocalDate? = null,
    @Serializable(TimeText::class) val dueTime: LocalTime? = null,
    @Serializable(DateText::class) val date: LocalDate? = null,
    @Serializable(TimeText::class) val startTime: LocalTime? = null,
    @Serializable(InstantText::class) val dueAt: Instant? = null,
    val status: String? = null,
    val location: String? = null,
    val kindLabel: String? = null,
    val topics: String? = null,
    val description: String? = null,
    val submitWhere: String? = null,
    val isGroupWork: Boolean = false,
    /** Sent back with a change, so one made on top of old values is refused. */
    val version: Int = 0,
) {
    val submitted get() = status == SUBMITTED

    companion object {
        const val TODO = "todo"
        const val IN_PROGRESS = "in_progress"
        const val SUBMITTED = "submitted"

        /** Only sent: gives back the status from before it was submitted. */
        const val UNSUBMITTED = "unsubmitted"
    }
}

/** One class on one day. Its Zoom link, and the message it came from, are shown and never saved or logged. */
@Serializable
data class Occurrence(
    val classSessionId: String?,
    val courseId: String,
    val sessionChangeId: String?,
    /** Sent back with a change to the change. */
    val sessionChangeVersion: Int?,
    val kind: String,
    @Serializable(DateText::class) val date: LocalDate,
    @Serializable(TimeText::class) val startTime: LocalTime,
    @Serializable(TimeText::class) val endTime: LocalTime,
    val location: String?,
    @Serializable(DateText::class) val originalDate: LocalDate?,
    @Serializable(TimeText::class) val originalStartTime: LocalTime?,
    val status: String,
    val courseCode: String,
    val colour: String,
    val sessionGroupName: String?,
    val attendance: String?,
    val onlineLink: String?,
    /** The link is its class's of every week, not this day's own. */
    val onlineLinkEvery: Boolean,
    val onlineLinkFrom: SourceMessage?,
    val recordingLink: String?,
    /** Why it wasn't recorded, or not all of it. */
    val recordingError: String?,
) {
    val cancelled get() = status == "cancelled"

    override fun toString() = "Occurrence"
}

@Serializable
data class OffDay(val kind: String, val name: String?)

@Serializable
data class AttendanceToday(val unmarked: Int, val red: List<CourseAttendance>)

/** The server's numbers for one Course, also of `GET /attendance`. The phone never works them out. */
@Serializable
data class CourseAttendance(
    val courseId: String,
    val courseCode: String,
    val colour: String,
    val minPercent: Int,
    /** Null without any mark. */
    val ratePercent: Int?,
    /** Below 0 the minimum can't be reached. */
    val canMiss: Int?,
    val state: String,
    val needsGroupPick: Boolean,
)

/** On Home and in Activity. [batchOpen]: how many changes of its batch are still in place. */
@Serializable
data class AutoChange(
    val id: String,
    val summary: String,
    val risk: String,
    @Serializable(InstantText::class) val undoneAt: Instant?,
    val batchId: String,
    val batchOpen: Int,
    val canUndo: Boolean,
    val undoBlockedReason: String?,
    val sources: List<SourceMessage>,
) : ActivityItem {
    override val key get() = id

    override fun toString() = "AutoChange"
}

/** WhatsApp text: shown, and never saved or logged. */
@Serializable
data class SourceMessage(
    val senderName: String?,
    @Serializable(InstantText::class) val sentAt: Instant,
    val text: String?,
    val groupSubject: String,
) {
    override fun toString() = "SourceMessage"
}

@Serializable
data class Banner(val kind: String, @Serializable(InstantText::class) val since: Instant?)

/** Of `GET /courses`, which sends archived ones too. Its name, people and Nicknames are shown, and never saved or logged. */
@Serializable
data class Course(
    val id: String,
    val semesterId: String,
    val code: String,
    val name: String,
    val lecturerName: String?,
    val colour: String,
    val practicalOfCourseId: String?,
    val archivedAt: String?,
    val nicknames: List<Nickname>,
    val sessionGroups: List<SessionGroup>,
    val mySessionGroupId: String?,
) {
    override fun toString() = "Course"
}

@Serializable
data class Nickname(val nickname: String)

@Serializable
data class SessionGroup(val id: String, val name: String)

/** Of `GET /semesters`. A Course in an archived one counts as archived, though it doesn't say so itself. */
@Serializable
data class Semester(val id: String, val name: String, val isCurrent: Boolean, val archivedAt: String?)

/** The body of `PUT /assignments/:id/status`. */
@Serializable
data class StatusChange(val status: String)

/** What the form sends. */
sealed interface DeadlineBody {
    /** Is [item] what the server made of this? It trims texts. */
    fun made(item: DeadlineItem): Boolean
}

/**
 * The body of `POST /assignments`, and with [expectedVersion] of `PATCH /assignments/:id`. As typed: the server checks it and
 * has the message for each field, so they are always the website's.
 */
@Serializable
data class AssignmentBody(
    val courseId: String,
    val title: String,
    val dueDate: String,
    val dueTime: String,
    val submitWhere: String,
    val isGroupWork: Boolean,
    val description: String,
    val expectedVersion: Int? = null,
    /** Only with `POST`: the message it is added from, which that resolves. */
    val possiblyMissedId: String? = null,
) : DeadlineBody {
    /** An empty time gets the Student's default. */
    override fun made(item: DeadlineItem) = item.courseId == courseId && item.title == title.trim() && item.dueDate.toString() == dueDate &&
        (dueTime.isEmpty() || item.dueTime.toString() == dueTime) && item.submitWhere.orEmpty() == submitWhere.trim() &&
        item.isGroupWork == isGroupWork && item.description.orEmpty() == description.trim()

    override fun toString() = "AssignmentBody"
}

/** The same for `/exams`. An empty date or time is to be announced. */
@Serializable
data class ExamBody(
    val courseId: String,
    val title: String,
    val kindLabel: String,
    val date: String,
    val startTime: String,
    val location: String,
    val topics: String,
    val expectedVersion: Int? = null,
    val possiblyMissedId: String? = null,
) : DeadlineBody {
    override fun made(item: DeadlineItem) = item.courseId == courseId && item.title == title.trim() &&
        item.date?.toString().orEmpty() == date && item.startTime?.toString().orEmpty() == startTime &&
        item.kindLabel.orEmpty() == kindLabel.trim() && item.location.orEmpty() == location.trim() && item.topics.orEmpty() == topics.trim()

    override fun toString() = "ExamBody"
}

/** `GET /settings`: how to write times, which day ends "This week", and whose they are. */
@Serializable
data class Settings(val defaults: Defaults, val email: Email = Email()) {
    @Serializable
    data class Defaults(
        val timeFormat: String,
        val weekStart: String,
        /** What an Assignment added without a time gets. */
        @Serializable(TimeText::class) val dueTime: LocalTime = LocalTime.of(23, 59),
    ) {
        val twelveHour get() = timeFormat == "12h"
    }

    @Serializable
    data class Email(val loginEmail: String = "")
}

/** `PATCH /settings` for Resume. */
@Serializable
data class PauseChange(val autoChangesPaused: Boolean)

/** A text the app can't read is a reply it can't read, not a crash. */
internal abstract class AsText<T>(name: String, private val parse: (String) -> T) : KSerializer<T> {
    override val descriptor = PrimitiveSerialDescriptor(name, PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: T) = encoder.encodeString(value.toString())

    override fun deserialize(decoder: Decoder): T =
        try {
            parse(decoder.decodeString())
        } catch (_: DateTimeException) {
            throw SerializationException("not a ${descriptor.serialName}")
        }
}

/** Dates and times of day are Asia/Colombo's, as written. */
internal object DateText : AsText<LocalDate>("date", LocalDate::parse)

internal object TimeText : AsText<LocalTime>("time", LocalTime::parse)

internal object InstantText : AsText<Instant>("instant", Instant::parse)
