package dev.piragenth.coursemanager.api

import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import kotlinx.serialization.Serializable

/** `GET /attendance?show=all`: the current Semester's Courses, and every class that has started, newest first. Never saved. */
@Serializable
data class AttendancePage(val courses: List<CourseAttendance>, val occurrences: List<Occurrence>)

/** The body of `POST /attendance/bulk`. Without a Course it is every Course. */
@Serializable
data class AttendanceBulk(val courseId: String? = null)

/** How many classes the server marked. */
@Serializable
data class Marked(val marked: Int)

/** Of `GET /courses/:id/class-sessions`: a class of every week, or of every few. */
@Serializable
data class WeeklyClass(
    val id: String,
    val kind: String,
    /** 1 is Monday. */
    val weekday: Int,
    @Serializable(TimeText::class) val startTime: LocalTime,
    @Serializable(TimeText::class) val endTime: LocalTime,
    val location: String?,
    val repeatEveryWeeks: Int,
    val startsWeek: Int,
    val sessionGroupName: String?,
    val otherSessionGroup: Boolean,
    @Serializable(DateText::class) val effectiveFrom: LocalDate?,
    @Serializable(DateText::class) val effectiveUntil: LocalDate?,
)

/** Of `GET /courses/:id/notes`. Its title is shown, and never saved or logged. */
@Serializable
data class NoteSummary(
    val id: String,
    val title: String,
    val attachmentCount: Int,
    val fromWhatsApp: Boolean,
    @Serializable(InstantText::class) val updatedAt: Instant,
) {
    override fun toString() = "NoteSummary"
}
