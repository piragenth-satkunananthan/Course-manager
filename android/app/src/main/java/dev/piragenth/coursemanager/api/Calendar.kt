package dev.piragenth.coursemanager.api

import java.time.LocalDate
import kotlinx.serialization.Serializable

/** `GET /calendar?month=` (src/shared/schemas/calendar.ts): the 6 weeks that show a month, so some days of the months beside it. */
@Serializable
data class CalendarMonth(val days: List<CalendarDay>)

@Serializable
data class CalendarDay(
    @Serializable(DateText::class) val date: LocalDate,
    val occurrences: List<Occurrence>,
    val deadlines: List<Deadline>,
    val offDay: OffDay?,
)

/**
 * Whose an Attendance mark is, as the website has it (src/lib/occurrence-key.ts): a weekly class's by its id and ORIGINAL
 * date, so a moved class keeps its mark; an extra session's by its Session Change.
 */
data class AttendanceKey(val classSessionId: String? = null, val date: LocalDate? = null, val sessionChangeId: String? = null) {
    /** For `DELETE /attendance`. */
    val query get() = if (classSessionId != null) "classSessionId=$classSessionId&date=$date" else "sessionChangeId=$sessionChangeId"

    override fun toString() = if (classSessionId != null) "$classSessionId|$date" else "x|$sessionChangeId"
}

/** The body of `PUT /attendance`. The server refuses a field too many, so what isn't set is left out. */
@Serializable
data class AttendancePut(
    val status: String,
    val classSessionId: String? = null,
    @Serializable(DateText::class) val date: LocalDate? = null,
    val sessionChangeId: String? = null,
)

/** What the server saved. */
@Serializable
data class Attendance(val status: String)
