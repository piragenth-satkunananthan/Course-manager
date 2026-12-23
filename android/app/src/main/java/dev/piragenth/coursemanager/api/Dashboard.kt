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
    val todaySessions: List<ClassToday>,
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
) {
    /** With [item] as the server has it now. */
    fun with(item: DeadlineItem): Dashboard {
        fun List<Deadline>.updated() = map { if (it.item.id == item.id) it.copy(item = item) else it }
        return copy(overdue = overdue.updated(), upcoming = upcoming.updated())
    }
}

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
    val courseCode: String,
    val courseColour: String,
    val title: String,
    @Serializable(DateText::class) val dueDate: LocalDate? = null,
    @Serializable(TimeText::class) val dueTime: LocalTime? = null,
    @Serializable(DateText::class) val date: LocalDate? = null,
    @Serializable(TimeText::class) val startTime: LocalTime? = null,
    @Serializable(InstantText::class) val dueAt: Instant? = null,
    val status: String? = null,
) {
    val submitted get() = status == SUBMITTED

    companion object {
        const val SUBMITTED = "submitted"
    }
}

@Serializable
data class ClassToday(
    val classSessionId: String?,
    val sessionChangeId: String?,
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
) {
    val cancelled get() = status == "cancelled"
}

@Serializable
data class OffDay(val kind: String, val name: String?)

@Serializable
data class AttendanceToday(val unmarked: Int, val red: List<LowAttendance>)

@Serializable
data class LowAttendance(val courseId: String, val courseCode: String, val minPercent: Int, val ratePercent: Int?)

@Serializable
data class AutoChange(
    val id: String,
    val summary: String,
    val risk: String,
    @Serializable(InstantText::class) val undoneAt: Instant?,
    val sources: List<SourceMessage>,
)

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

/** The body of `PUT /assignments/:id/status`. "unsubmitted" gives back the status from before it was submitted. */
@Serializable
data class StatusChange(val status: String)

/** `GET /settings`: the one setting Home needs. */
@Serializable
data class Settings(val defaults: Defaults) {
    @Serializable
    data class Defaults(val timeFormat: String)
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
